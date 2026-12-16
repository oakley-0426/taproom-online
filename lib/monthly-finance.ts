import { paidUnitPrice } from './paid-unit-price';
import type { Store, Keg, Session, Event } from './domain';
import type { MonthlyPeriod } from './monthly-period';
import { sourceMarkedPaid } from './booking-lines';
import { purchaseAmountCents } from './procurement';

export type MonthlyShortageDecision = { purchaseId: string; decision: string; cancelCount: number; at: string };
type FinanceStore = Pick<Store, 'beers' | 'purchases' | 'kegs' | 'sessions' | 'events'>;
type StockState = '未开桶' | '供应中' | '余酒待用' | '异常待处理' | '已离库' | '待核对';
type Order = {
  id: string; orderNumber: string; supplierId: string; supplierName: string; beerName: string; liters: number;
  count: number | null; unitCents: number | null; orderedCents: number | null; orderedInMonth: boolean;
  receivedInMonth: number; receivedByCutoff: number; pendingKegs: number | null;
  paidCents: number; reversedCents: number; outstandingCents: number | null; issues: string[];
};
type StockRow = { id: string; beerName: string; liters: number; status: StockState; remainingLiters: number | null; costCents: number | null; issue: string };
type Replenishment = { beerName: string; liters: number; reserveKegs: number; pendingKegs: number; leadDays: number[]; waitingDays: number[]; replacementHours: number[] };
const dayMs = 86400000;
const dateMs = (s?: string | null) => s ? Date.parse(s) : NaN;
const localDay = (ms: number) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
function group<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const list = groups.get(id);
    if (list) list.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}
const stockNames: Record<Keg['status'],StockState> = {
  ready:'未开桶', active:'供应中', partial:'余酒待用', hold:'异常待处理',
  empty:'已离库', discarded:'已离库', returned:'已离库', voided:'已离库'
};

function historicalState(keg: Keg, sessions: Session[], events: Event[], cutoff: number, received: boolean): StockState {
  if (events.some(e => (e.type === 'dispose' || e.type==='sourceAdjust'&&e.sourceAdjustment?.mode==='void') && dateMs(e.occurredAt) < cutoff)) return '已离库';
  const bindings = sessions.filter(s => dateMs(s.start) < cutoff).sort((a,b) => dateMs(b.start) - dateMs(a.start));
  const latest = bindings[0];
  if (latest?.endKind === 'finish' && dateMs(latest.end) < cutoff) return '已离库';
  const held = events.some(e => e.type === 'inventoryHold' && dateMs(e.occurredAt) < cutoff);
  if (held) return '异常待处理';
  if (latest) {
    if (!latest.end || dateMs(latest.end) >= cutoff) return '供应中';
    if (latest.endKind === 'temporary') return '余酒待用';
    if (latest.endKind === 'abnormal') return '异常待处理';
    return '待核对';
  }
  if (dateMs(keg.firstAt) < cutoff || !received) return '待核对';
  if (keg.status === 'hold' && !events.some(e => e.type === 'inventoryHold') && !sessions.length) return '待核对';
  if (['returned','discarded'].includes(keg.status) && !events.some(e => e.type === 'dispose')) return '待核对';
  if (keg.status === 'empty' && !sessions.some(s => s.endKind === 'finish')) return '待核对';
  return '未开桶';
}

function remainingLiters(keg: Keg) {
  const m = /^(\d+(?:\.\d+)?)\s*[Ll升](?:\s*[（(]人工估计[）)])?$/.exec(keg.remaining.trim());
  const liters = m ? Number(m[1]) : NaN;
  return Number.isFinite(liters) && liters <= keg.liters ? liters : null;
}

export function monthlyFinance(state: FinanceStore, period: MonthlyPeriod, decisions: MonthlyShortageDecision[] = []) {
  const {start,cutoff,now,month} = period;
  const live = cutoff === now && period.endVerified;
  const inPeriod = (ms: number) => ms >= start && ms < cutoff;
  const notes = [
    '采购按登记对应营业日统计，旧记录缺少对应事件时采用本期时间边界。付款及冲回按实际发生时间归月，仅合计订单行分摊；期初付款和旧付款状态仅用于有依据的余额。',
    '原采购记录按原订单金额与累计实付核算余额。预订按未取消且未结清的桶数乘以每桶实付价估算期末待付，只有订金的明细仍保留预估。季节预订导入时已结清的桶数从待付中扣除，实付按付款记录另列。采购金额与库存成本按已知实付价计算。',
    '供货周期和等待时间按上海日期的天数差计算；缺实际到货日时不推算。接回间隔按同款同规格的下一桶首次上枪计算。备用仅含适售的未开桶与余酒待用桶。'
  ];
  if (!period.endVerified) notes.unshift('历史月末边界待核对。待付、库存与备用均为截至可定位时刻的已知小计；月末余额仍待核对。');
  const summary = {
    orderedCents:0, paidCents:0, reversedCents:0, netPaidCents:0, outstandingCents:0,
    unopenedCostCents:0, openedEstimateCents:0, unopenedKnownKegs:0, openedEstimatedKegs:0,
    missingPriceLines:0, unknownBalanceLines:0, missingCostKegs:0, missingRemainingKegs:0,
    unknownStockKegs:0, receivedKegs:0, orderedPendingKegs:0, reserveKegs:0
  };
  const orders: Order[] = [];
  const suppliers = new Map<string,{id:string;name:string;outstandingCents:number;unknownBalanceLines:number}>();
  const stock: StockRow[] = [];
  const groups = new Map<string,Replenishment>();
  const beers = new Map(state.beers.map(b => [b.id,b.name]));
  const purchasesById = new Map(state.purchases.map(p => [p.id,p]));
  const kegs = new Map(state.kegs.map(k => [k.id,k]));
  const sessionsByKeg = group(state.sessions, s => s.kegId);
  const eventsByKeg = group(state.events.filter(e => e.kegId), e => e.kegId!);
  const creates = group(state.events.filter(e => e.type === 'purchaseCreate'), e => e.recordedAt);
  const paymentEvents = group(state.events.filter(e => ['purchasePayment','purchasePaymentRecord'].includes(e.type)), e => e.recordedAt + '/' + e.occurredAt);
  const laterOrderEdit = state.events.some(e => e.type === 'purchaseUpdate' && dateMs(e.recordedAt) >= cutoff);
  const cancellations = group(decisions.filter(d => d.decision === 'cancel' && dateMs(d.at) < cutoff), d => d.purchaseId);
  function replenishment(beerId: string, liters: number, name: string) {
    const key = JSON.stringify([beerId,liters]);
    let row = groups.get(key);
    if (!row) {
      row = {beerName:name,liters,reserveKegs:0,pendingKegs:0,leadDays:[],waitingDays:[],replacementHours:[]};
      groups.set(key,row);
    }
    return row;
  }
  // A receive operation is timestamped; an actual arrival date without a time can
  // decide which side of the boundary only when the entire date is on one side.
  const lastDay = localDay(cutoff - 1);
  function receiptEvidence(kegId: string) {
    const keg = kegs.get(kegId), event = eventsByKeg.get(kegId)?.find(e => e.type === 'receive');
    const assigned = event?.day?.slice(0,7), time = dateMs(event?.occurredAt);
    const duringEvent = assigned ? assigned === month && (!live || time < cutoff) : inPeriod(time);
    const byEvent = assigned ? assigned < month || duringEvent : time < cutoff;
    const arrivalDay = keg?.arrived;
    // Prefer an actual arrival date even if the operator registered it days
    // later. A date at a boundary has no exact time unless verified by its event.
    if (arrivalDay && (!event || !Number.isFinite(time) || localDay(time) !== arrivalDay)) {
      const from = dateMs(arrivalDay + 'T00:00:00+08:00'), until = from + dayMs;
      if (Number.isFinite(from)) {
        const by = live && keg ? true : until <= cutoff ? true : from >= cutoff ? false : null;
        const during = from >= start && until <= cutoff;
        return {by,during,at:time};
      }
    }
    if (event) return {by:byEvent,during:duringEvent,at:time};
    return {by:live && keg ? true : null,during:false,at:NaN};
  }
  const receiptsById = new Map(state.kegs.map(k => [k.id,receiptEvidence(k.id)]));
  const receipt = (id: string) => receiptsById.get(id) || {by:null,during:false,at:NaN};
  for (const purchase of state.purchases) {
    const matches = creates.get(purchase.createdAt) || [];
    const days = new Set(matches.map(e => e.day.slice(0,7)));
    const eventMonth = days.size === 1 ? [...days][0] : '';
    const createdAt = dateMs(purchase.createdAt);
    const issuedAt = matches.length && new Set(matches.map(e => e.occurredAt)).size === 1 ? dateMs(matches[0].occurredAt) : createdAt;
    if (eventMonth ? eventMonth > month || live && issuedAt >= cutoff && eventMonth === month : createdAt >= cutoff) continue;
    const orderedInMonth = eventMonth ? eventMonth === month : inPeriod(createdAt);
    const receipts = purchase.receiptIds.map(receipt);
    const receivedByCutoff = receipts.filter(r => r.by === true).length;
    const receivedInMonth = receipts.filter(r => r.during).length;
    const receiptUnknown = receipts.some(r => r.by === null);
    const issues: string[] = [];
    // Received lines cannot be edited via purchaseUpdate. Before the first
    // receipt a later edit may have changed both the price and ordered count.
    const factsKnown = !!purchase.booking || live || dateMs(purchase.updatedAt) < cutoff || receipts.some(r => r.at < cutoff)
      || (!laterOrderEdit
          && (purchase.paymentRecords || []).some(p => p.recordedAt === purchase.updatedAt));
    const unitCents = factsKnown ? purchaseAmountCents(paidUnitPrice(purchase)) : null;
    const amount = unitCents === null ? null : unitCents * purchase.count;
    if (!factsKnown) issues.push('历史订购数量与单价待核对');
    else if (amount === null) issues.push('缺少单价');
    if (receiptUnknown) issues.push('部分实收日期待核对');
    if (orderedInMonth) {
      if (amount !== null) summary.orderedCents += amount;
      else summary.missingPriceLines++;
    }
    let paidCents = 0, reversedCents = 0, cumulative = 0;
    // A settlement quantity is explicit in the booking event. Use the matching
    // payment record only to locate its actual business period, including backfills.
    const settlementPeriods = new Map<string,Set<boolean>>();
    const paymentKey = (at:string,by:string,cents:number|undefined) => JSON.stringify([at,by,cents]);
    for (const record of purchase.paymentRecords || []) {
      const time = dateMs(record.occurredAt);
      const assigned = new Set((paymentEvents.get(record.recordedAt + '/' + record.occurredAt) || []).map(e => e.day.slice(0,7)));
      const actualMonth = assigned.size === 1 ? [...assigned][0] : '';
      const before = actualMonth ? actualMonth <= month && (!live || time < cutoff) : time < cutoff;
      if (purchase.booking && record.kind === 'payment') {
        const key = paymentKey(record.recordedAt, record.recordedBy, record.amountCents);
        const periods = settlementPeriods.get(key) || new Set<boolean>();
        periods.add(before);
        settlementPeriods.set(key, periods);
      }
      if (before) cumulative += record.amountCents;
      const included = actualMonth ? actualMonth === month && (!live || time < cutoff) : inPeriod(time);
      if (included && record.amountCents >= 0) paidCents += record.amountCents;
      if (included && record.amountCents < 0) reversedCents -= record.amountCents;
    }
    let outstandingCents: number | null = null;
    let canceled = (cancellations.get(purchase.id) || []).reduce((sum,d) => sum + d.cancelCount,0);
    if (purchase.booking) {
      const plan = purchase.booking;
      canceled = plan.history.filter(e => e.kind === 'cancel' && dateMs(e.at) < cutoff).reduce((sum,e) => sum + e.quantity, 0);
      // Seasonal rows marked paid were already settled when imported. The
      // paid-source guard prevents later payment entries for these rows.
      let settled = sourceMarkedPaid(plan) ? plan.settled : 0;
      let ambiguous = false;
      for (const event of plan.history) {
        if (event.kind !== 'payment' || !event.quantity) continue;
        const periods = settlementPeriods.get(paymentKey(event.at,event.by,event.amountCents));
        if (!periods || periods.size !== 1) ambiguous = true;
        else if (periods.has(true)) settled += event.quantity;
      }
      const open = plan.originalQuantity - canceled - settled;
      if (!ambiguous && open >= 0) outstandingCents = open === 0 ? 0 : unitCents === null ? null : unitCents * open;
    } else if (purchase.paymentRecords) {
      const opening = purchase.paymentOpeningBalanceCents || 0;
      const openingKnown = !opening || live || dateMs(purchase.updatedAt) < cutoff || purchase.paymentRecords.some(r => dateMs(r.recordedAt) < cutoff);
      const balance = amount === null || !openingKnown ? null : amount - opening - cumulative;
      if (balance !== null && balance >= 0) outstandingCents = balance;
    } else if (amount !== null && (live || dateMs(purchase.updatedAt) < cutoff)) {
      outstandingCents = purchase.paymentStatus === 'paid' ? 0 : amount;
    }
    if (outstandingCents === null) issues.push('待付款余额待核对');
    const pendingKegs = factsKnown && !receiptUnknown ? Math.max(0,purchase.count - receivedByCutoff - canceled) : null;
    const beerName = beers.get(purchase.beerId) || purchase.sourceItem?.beerName || '酒款待关联';
    const supply = replenishment(purchase.beerId || purchase.sourceItem?.libraryId || purchase.id,purchase.liters,beerName);
    supply.pendingKegs += pendingKegs || 0;
    for (const id of purchase.receiptIds) {
      const keg = kegs.get(id);
      if (!keg?.arrived || !receipt(id).during || !Number.isFinite(issuedAt)) continue;
      const days = (dateMs(keg.arrived) - dateMs(localDay(issuedAt))) / dayMs;
      if (days >= 0) supply.leadDays.push(days);
    }
    summary.paidCents += paidCents;
    summary.reversedCents += reversedCents;
    summary.orderedPendingKegs += pendingKegs || 0;
    summary.receivedKegs += receivedInMonth;
    if (outstandingCents === null) summary.unknownBalanceLines++;
    else summary.outstandingCents += outstandingCents;
    const supplier = suppliers.get(purchase.supplierId) || {id:purchase.supplierId,name:purchase.supplierName,outstandingCents:0,unknownBalanceLines:0};
    supplier.outstandingCents += outstandingCents || 0;
    if (outstandingCents === null) supplier.unknownBalanceLines++;
    suppliers.set(purchase.supplierId,supplier);
    if (orderedInMonth || receivedInMonth || paidCents || reversedCents || outstandingCents !== 0 || pendingKegs !== 0) {
      orders.push({id:purchase.id,supplierId:purchase.supplierId,orderNumber:purchase.orderRef?.number || purchase.id,supplierName:purchase.supplierName,beerName,
        liters:purchase.liters,count:factsKnown ? purchase.count : null,unitCents,orderedCents:amount,orderedInMonth,receivedInMonth,receivedByCutoff,pendingKegs,
        paidCents,reversedCents,outstandingCents,issues});
    }
  }
  summary.netPaidCents = summary.paidCents - summary.reversedCents;
  const groupsOfKegs = group(state.kegs, k => JSON.stringify([k.beerId,k.liters]));
  for (const beerKegs of groupsOfKegs.values()) {
    const first = beerKegs[0], beerName = beers.get(first.beerId) || '酒款待关联';
    const supply = replenishment(first.beerId,first.liters,beerName);
    const mounts = beerKegs.filter(k => Number.isFinite(dateMs(k.firstAt))).sort((a,b) => dateMs(a.firstAt) - dateMs(b.firstAt));
    for (const keg of beerKegs) {
      const sessions = sessionsByKeg.get(keg.id) || [], events = eventsByKeg.get(keg.id) || [];
      const firstAt = dateMs(keg.firstAt);
      if (keg.arrived && inPeriod(firstAt)) {
        const days = (dateMs(localDay(firstAt)) - dateMs(keg.arrived)) / dayMs;
        if (days >= 0) supply.waitingDays.push(days);
      }
      const finish = sessions.find(s => s.endKind === 'finish' && s.end);
      if (finish) {
        const ended = dateMs(finish.end);
        const next = mounts.find(k => k.id !== keg.id && dateMs(k.firstAt) >= ended);
        if (next && inPeriod(dateMs(next.firstAt))) supply.replacementHours.push((dateMs(next.firstAt)-ended)/3600000);
      }
      const received = receipt(keg.id);
      if (!live && received.by === false) continue;
      const status = live ? stockNames[keg.status] : historicalState(keg,sessions,events,cutoff,received.by === true);
      if (status === '已离库') continue;
      const opened = firstAt < cutoff || sessions.some(s => dateMs(s.start) < cutoff) || status === '供应中' || status === '余酒待用';
      const futureChange = sessions.some(s => dateMs(s.start) >= cutoff || dateMs(s.end) >= cutoff);
      // Remaining quantity belongs to the last temporary dismount only. Once the
      // keg is reconnected that old estimate is no longer a closing quantity.
      const lastEnded = sessions.filter(s => s.end).sort((a,b) => dateMs(b.end) - dateMs(a.end))[0];
      const storedAfterDismount = status === '余酒待用' || status === '异常待处理' && lastEnded?.endKind === 'temporary';
      const liters = storedAfterDismount && ['hold','partial'].includes(keg.status) && !futureChange ? remainingLiters(keg) : null;
      // The domain freezes quantity, specification and unit price after even
      // one receipt. Recover cost only across the bidirectional physical link.
      const source = keg.purchaseId ? purchasesById.get(keg.purchaseId) : undefined;
      const linkedCost = source?.receiptIds.includes(keg.id) && source.beerId === keg.beerId &&
        source.liters === keg.liters ? purchaseAmountCents(paidUnitPrice(source)) : null;
      const unit = purchaseAmountCents(keg.purchasePrice) ?? linkedCost;
      let costCents: number | null = null;
      const issues: string[] = [];
      if (status === '待核对') { summary.unknownStockKegs++; issues.push('历史库存状态待核对'); }
      else {
        if (unit === null) { summary.missingCostKegs++; issues.push('缺进价'); }
        if (opened && liters === null) { summary.missingRemainingKegs++; issues.push('缺期末余量'); }
        if (unit !== null && opened && liters !== null) {
          costCents = Math.round(unit * liters / keg.liters);
          summary.openedEstimateCents += costCents; summary.openedEstimatedKegs++;
        } else if (unit !== null && !opened) {
          costCents = unit; summary.unopenedCostCents += unit; summary.unopenedKnownKegs++;
        }
        if ((status === '未开桶' || status === '余酒待用') && (!keg.expires || keg.expires >= lastDay)) { supply.reserveKegs++; summary.reserveKegs++; }
      }
      stock.push({id:keg.id,beerName,liters:keg.liters,status,remainingLiters:liters,costCents,issue:issues.join('、')});
    }
  }
  return {summary,orders,suppliers:[...suppliers.values()],stock,
    replenishment:[...groups.values()].filter(r => r.reserveKegs || r.pendingKegs || r.leadDays.length || r.waitingDays.length || r.replacementHours.length),notes};
}
