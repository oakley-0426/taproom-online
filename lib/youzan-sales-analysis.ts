export type SalesRefund = { id: string; fen: number; revisionMs?: number };
export type SalesLine = {
  orderId: string; lineId: string; revisionMs: number; day: string | null;
  beerId: string | null; beerName: string; quantity: number | null;
  productKey?: string | null;
  cupMl: number | null; cupName?: string; atMs: number | null; precisionMs: number | null;
  orderDayAtMs?: number; nonDraft?: boolean; earliestMs?: number | null; latestMs?: number | null;
  netFen: number | null; grossFen?: number | null; refunds?: SalesRefund[];
};
export type SupplyInterval = { beerId: string; kegId: string; startMs: number; endMs: number; complete: boolean };
export type SalesKeg = {
  kegId: string; beerId: string; beerName: string; capacityL: number | null; costFen: number | null;
  soldOutAtMs: number | null; historyComplete: boolean;
};
export type SalesAnalysisInput = {
  day: string; startMs: number; endMs: number; coverage: { daily: boolean; kegs: string[] };
  lines: SalesLine[]; intervals: SupplyInterval[]; kegs: SalesKeg[];
  dailyNetFen?: number | null; settlementScope?: 'day' | 'all';
};
export type SalesTotals = {
  cups: number | null; litres: number | null; netFen: number | null;
  knownCups: number; knownLitres: number; knownNetFen: number; partial: boolean;
};
export type BeerSales = SalesTotals & {
  beerId: string | null; beerName: string; hours: number | null; cupsPerHour: number | null;
  litresPerHour: number | null; reasons: string[];
};
export type KegSettlement = SalesTotals & {
  kegId: string; beerId: string; beerName: string; soldOutAtMs: number; capacityL: number | null;
  costFen: number | null; cupSizes: {name: string; ml: number | null; cups: number}[];
  lossL: number | null; lossPercent: number | null; grossFen: number | null; marginPercent: number | null;
  reasons: string[];
};
export type SalesIssue = {
  orderId: string; lineId: string; reason: string; beerName: string; beerId: string | null;
  kegIds: string[]; productKey: string | null; review: 'product' | 'evidence' | 'source';
};
export type SalesAnalysis = {day: string; totals: SalesTotals; beers: BeerSales[]; settlements: KegSettlement[]; issues: SalesIssue[]};

type Accumulator = {
  cups: number; ml: number; fen: number;
  cupsKnown: boolean; mlKnown: boolean; fenKnown: boolean;
  reasons: Set<string>; sizes: Map<string, {name: string; ml: number | null; cups: number}>;
};
function empty(): Accumulator {
  return {cups: 0, ml: 0, fen: 0, cupsKnown: true, mlKnown: true, fenKnown: true, reasons: new Set(), sizes: new Map()};
}
const whole = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n);
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
const overlaps = (a: number, b: number, c: number, d: number) => a < d && c < b;
function incomplete(a: Accumulator, reason: string) {
  a.reasons.add(reason); a.cupsKnown = false; a.mlKnown = false; a.fenKnown = false;
}
function paid(line: SalesLine) {
  if (line.netFen !== null && line.netFen !== undefined) return whole(line.netFen) ? line.netFen : null;
  if (!whole(line.grossFen) || !Array.isArray(line.refunds)) return null;
  const refunded = new Map<string, SalesRefund>();
  for (const refund of line.refunds) {
    if (!refund.id || !whole(refund.fen) || refund.fen < 0) return null;
    const old = refunded.get(refund.id);
    if (old && (refund.revisionMs ?? 0) < (old.revisionMs ?? 0)) continue;
    if (old && (refund.revisionMs ?? 0) === (old.revisionMs ?? 0) && old.fen !== refund.fen) return null;
    refunded.set(refund.id, refund);
  }
  return [...refunded.values()].reduce((net, r) => net - r.fen, line.grossFen);
}
function add(a: Accumulator, line: SalesLine) {
  const q = line.quantity, ml = line.cupMl, fen = paid(line);
  if (whole(q) && q >= 0) {
    a.cups += q;
    if (q > 0) {
      if (positive(ml)) a.ml += ml * q;
      else { a.mlKnown = false; a.reasons.add('售卖时杯型容量待核对'); }
      const name = line.cupName || (positive(ml) ? ml + ' mL' : '杯型待核对');
      const key = JSON.stringify([name, ml]);
      const size = a.sizes.get(key) ?? {name, ml, cups: 0};
      size.cups += q; a.sizes.set(key, size);
    }
  } else {
    a.cupsKnown = false; a.mlKnown = false; a.reasons.add('已出杯数待核对');
  }
  if (fen === null) { a.fenKnown = false; a.reasons.add('商品行折后金额或关联退款待核对'); }
  else a.fen += fen;
}
// Unresolved attribution can change an aggregate only in the dimensions in which
// the line has a nonzero or unknown value. A money-only correction adds no beer.
function uncertainLine(a: Accumulator, line: SalesLine, reason: string) {
  a.reasons.add(reason);
  if (line.quantity !== 0) { a.cupsKnown = false; a.mlKnown = false; }
  if (paid(line) !== 0) a.fenKnown = false;
}
function totals(a: Accumulator): SalesTotals {
  return {knownCups: a.cups, knownLitres: a.ml / 1000, knownNetFen: a.fen,
    cups: a.cupsKnown ? a.cups : null, litres: a.mlKnown ? a.ml / 1000 : null,
    netFen: a.fenKnown ? a.fen : null, partial: !(a.cupsKnown && a.mlKnown && a.fenKnown)};
}
function mergedDuration(spans: {startMs: number; endMs: number}[]) {
  let duration = 0, end = -Infinity;
  for (const s of spans.sort((a,b) => a.startMs - b.startMs)) {
    duration += Math.max(0, s.endMs - Math.max(end, s.startMs));
    end = Math.max(end, s.endMs);
  }
  return duration;
}
function latestLines(lines: SalesLine[]) {
  const latest = new Map<string, SalesLine>();
  for (const line of lines) {
    const key = JSON.stringify([line.orderId, line.lineId]);
    if (!latest.has(key) || line.revisionMs >= latest.get(key)!.revisionMs) latest.set(key, line);
  }
  return [...latest.values()];
}

export function analyzeYouzanSales(input: SalesAnalysisInput): SalesAnalysis {
  const {day, startMs, endMs} = input, issues: SalesIssue[] = [];
  const store = empty(), byBeer = new Map<string, {beerId: string | null; name: string; acc: Accumulator}>();
  const byKeg = new Map(input.kegs.map(k => [k.kegId, {keg: k, acc: empty()}]));
  const covered = new Set(input.coverage.kegs);
  const intervals = input.intervals.filter(s => Number.isFinite(s.startMs) && Number.isFinite(s.endMs) && s.endMs > s.startMs);
  const dailyIntervals = intervals.filter(s => overlaps(startMs, endMs, s.startMs, s.endMs));
  function beer(beerId: string | null, name: string) {
    const key = JSON.stringify([beerId, beerId ? null : name]);
    let group = byBeer.get(key);
    if (!group) { group = {beerId, name, acc: empty()}; byBeer.set(key, group); }
    return group;
  }
  for (const span of dailyIntervals) {
    const keg = byKeg.get(span.kegId)?.keg;
    if (keg) beer(keg.beerId, keg.beerName);
  }
  for (const line of latestLines(input.lines)) {
    const time = line.atMs;
    const hasTime = time !== null && Number.isFinite(time) && positive(line.precisionMs);
    const stop = hasTime ? time! + line.precisionMs! : NaN;
    const dayTime = line.orderDayAtMs;
    const inDay = dayTime !== undefined ? dayTime >= startMs && dayTime < endMs : hasTime ? (line.day===null||line.day===day)&&time!>=startMs&&stop<=endMs : line.day===day;
    // Bounds for unknown order-line times narrow the set of possibly affected buckets.
    let lower = whole(line.earliestMs) ? line.earliestMs : -Infinity;
    let upper = whole(line.latestMs) ? line.latestMs + 1 : Infinity;
    if (upper <= lower) { lower = -Infinity; upper = Infinity; }
    const maybeDay = dayTime === undefined && !inDay && (line.day===null || (line.day===day&&hasTime)) &&
      overlaps(hasTime ? time! : lower, hasTime ? stop : upper, startMs, endMs);
    if (line.nonDraft) {
      // Packaged or non-beer products contribute sales, never poured volume.
      const moneyOnly = {...line, quantity: 0};
      if (inDay) add(store, moneyOnly);
      else if (maybeDay) uncertainLine(store, moneyOnly, '存在营业日归属待核对的非杯装明细');
      continue;
    }
    if (inDay) {
      add(store, line); add(beer(line.beerId, line.beerName).acc, line);
    } else if (maybeDay) {
      uncertainLine(store, line, '存在营业日归属待核对的明细');
      uncertainLine(beer(line.beerId, line.beerName).acc, line, '点酒时间或营业日待核对');
    }
    const from = hasTime ? time! : lower, to = hasTime ? stop : upper;
    const match = intervals.filter(s => (!line.beerId || s.beerId === line.beerId) &&
      overlaps(from, to, s.startMs, s.endMs));
    const ids = [...new Set(match.map(s => s.kegId))];
    const competingHistory = !hasTime && input.kegs.some(k => k.beerId === line.beerId &&
      !k.historyComplete && (k.soldOutAtMs === null || k.soldOutAtMs >= from));
    const uniquelyCovered = Number.isFinite(from) && Number.isFinite(to) &&
      line.beerId && ids.length === 1 && byKeg.has(ids[0]) && !competingHistory &&
      match.every(s => s.complete) && mergedDuration(match.map(s => ({
        startMs: Math.max(from, s.startMs), endMs: Math.min(to, s.endMs)
      }))) === to - from;
    function issue(reason: string, kegIds: string[], review: SalesIssue['review']) {
      issues.push({orderId: line.orderId, lineId: line.lineId, beerName: line.beerName,
        beerId: line.beerId, productKey: line.productKey ?? null, reason, kegIds, review});
    }
    if (uniquelyCovered) {
      add(byKeg.get(ids[0])!.acc, line);
    } else {
      const reason = !line.beerId ? '酒款映射待核对' : ids.length > 1 ? '待确认出酒桶（涉及多个桶）' : '待确认出酒桶（供应记录未完整覆盖）';
      // Include a keg with missing history even if its missing segment yielded no match.
      const candidates = new Set(ids);
      for (const {keg} of byKeg.values()) {
        if (!keg.historyComplete && (!line.beerId || keg.beerId === line.beerId) &&
            (keg.soldOutAtMs === null || (hasTime ? time! : lower) <= keg.soldOutAtMs)) candidates.add(keg.kegId);
      }
      for (const id of candidates) {
        const target = byKeg.get(id);
        if (target) uncertainLine(target.acc, line, reason);
      }
      if (inDay || maybeDay || [...candidates].some(id => {
        const t = byKeg.get(id)?.keg.soldOutAtMs;
        return t != null && (input.settlementScope === 'all' || (t>=startMs&&t<endMs));
      })) issue(reason, [...candidates], !line.beerId ? (line.productKey ? 'product' : 'source') : 'source');
    }
    if (inDay) {
      const detail = empty(); add(detail, line);
      for (const reason of detail.reasons) {
        if (reason === '售卖时杯型容量待核对') issue(reason, ids, line.productKey ? 'product' : 'source');
        else if (reason === '已出杯数待核对') issue(reason, ids, !line.beerId && line.productKey ? 'product' : 'evidence');
        else issue(reason, ids, 'source');
      }
    }
  }
  if (!input.coverage.daily) incomplete(store, '营业日订单覆盖不完整');
  const summary = totals(store);
  if (whole(input.dailyNetFen) && input.coverage.daily) {
    summary.netFen = summary.knownNetFen = input.dailyNetFen;
    summary.partial = summary.cups === null || summary.litres === null;
  }
  const beers: BeerSales[] = [...byBeer.values()].map(({beerId, name, acc}) => {
    if (!input.coverage.daily) incomplete(acc, '营业日订单覆盖不完整');
    const spans = dailyIntervals.filter(s => s.beerId === beerId);
    const ambiguous = spans.some((s,i) => spans.slice(i+1).some(t =>
      s.kegId !== t.kegId && overlaps(s.startMs,s.endMs,t.startMs,t.endMs)));
    const uncertainHistory = spans.some(s => !s.complete || !byKeg.get(s.kegId)?.keg.historyComplete);
    let hours: number | null = null;
    if (!spans.length || uncertainHistory || ambiguous) acc.reasons.add('有效在售时长待核对');
    else hours = mergedDuration(spans.map(s => ({startMs: Math.max(startMs,s.startMs), endMs: Math.min(endMs,s.endMs)}))) / 3600000;
    const t = totals(acc);
    return {...t, beerId, beerName: name, hours,
      cupsPerHour: hours && t.cups !== null ? t.cups / hours : null,
      litresPerHour: hours && t.litres !== null ? t.litres / hours : null, reasons: [...acc.reasons]};
  }).sort((a,b) => b.knownCups-a.knownCups || a.beerName.localeCompare(b.beerName,'zh-CN'));
  const settlements: KegSettlement[] = [];
  for (const {keg,acc} of byKeg.values()) {
    if (keg.soldOutAtMs === null || (input.settlementScope !== 'all' && !(keg.soldOutAtMs>=startMs&&keg.soldOutAtMs<endMs))) continue;
    if (!covered.has(keg.kegId)) incomplete(acc, '整桶销售明细覆盖不完整');
    if (!keg.historyComplete || !intervals.some(s => s.kegId === keg.kegId) ||
        intervals.some(s => s.kegId === keg.kegId && !s.complete)) incomplete(acc,'整桶在枪历史待核对');
    const t = totals(acc);
    const lossL = t.litres !== null && positive(keg.capacityL) ? (keg.capacityL * 1000 - acc.ml) / 1000 : null;
    if (!positive(keg.capacityL)) acc.reasons.add('桶标称容量待核对');
    if (lossL !== null && lossL < 0) acc.reasons.add('折算升数超过桶容量，请核对杯型、杯数和桶号');
    const validCost = whole(keg.costFen) && keg.costFen >= 0;
    if (!validCost) acc.reasons.add('整桶进货成本待核对');
    const grossFen = t.netFen !== null && validCost ? t.netFen - keg.costFen! : null;
    settlements.push({...keg, ...t, soldOutAtMs:keg.soldOutAtMs, cupSizes:[...acc.sizes.values()], lossL,
      lossPercent:lossL !== null ? 100 * lossL / keg.capacityL! : null, grossFen,
      marginPercent:grossFen !== null && t.netFen !== null && t.netFen !== 0 ? 100 * grossFen / t.netFen : null,
      reasons:[...acc.reasons]});
  }
  settlements.sort((a,b) => b.soldOutAtMs-a.soldOutAtMs || a.kegId.localeCompare(b.kegId));
  return {day, totals:summary, beers, settlements, issues};
}
