import {activeReportDay, fixedYouzanWindow} from './store-business-hours';
import {currentLineEvidence,lineEvidenceKey,type LineEvidenceRecord} from './youzan-line-evidence';
import { mappingOnDay, salesMappingKey, type MappingRecord } from './youzan-sales-mappings';
import {paidUnitPrice} from './paid-unit-price';
import type { Beer, Event, Keg, Session, Store } from './domain';
import type { YouzanSalesOrder, YouzanRefund } from './youzan-client';
import { classifySale } from './youzan-product-match';
import { analyzeYouzanSales, type SalesLine } from './youzan-sales-analysis';
import { salesSupplyHistory } from './monthly-supply';
import { purchaseAmountCents } from './procurement';
import { pricingConfiguration, type StoreCupId } from './pricing';

import { salesSourceWindow, type SalesWindow } from './youzan-sales-window';
export type SaleVersion = {order:YouzanSalesOrder;lineSeen?:{oid:string;quantity:number;latestAt:string}[];refundCoverage?:{orderUpdatedAt:string;complete:boolean;refundIds:string[];checkedAt?:string}};
export type CupHistory = {at:number;beerId:string;purchaseId:string;cupId:StoreCupId};
type Inventory = {beers:Beer[];kegs:Keg[];sessions:Session[];events:Event[];purchases?:Store['purchases']};
export function purchaseCost(keg:Keg, purchases:Map<string,Store['purchases'][number]>) {
  const row = keg.purchaseId && purchases.get(keg.purchaseId);
  const linked = row && row.receiptIds?.includes(keg.id) && row.beerId===keg.beerId && row.liters===keg.liters;
  return purchaseAmountCents(keg.purchasePrice) ?? (linked && row ? purchaseAmountCents(paidUnitPrice(row)) : null);
}


export const asTime = (text:string|null|undefined) => text ? Date.parse(text.replace(' ','T')+'+08:00') : NaN;
const cups = pricingConfiguration().cups;
function covered(start:number,end:number,ranges:{start:number;end:number}[]) {
  let cursor=start;
  for (const range of ranges) {
    if (range.start>cursor) break;
    cursor=Math.max(cursor,range.end);
    if(cursor>=end) return true;
  }
  return false;
}
export function historicCup(beerId:string,from:number,to:number,history:CupHistory[],purchaseIds:Set<string>) {
  if(!Number.isFinite(from)||!Number.isFinite(to)||from>to)return null;
  const past=history.filter(row=>row.beerId===beerId&&purchaseIds.has(row.purchaseId)&&row.at<=to);
  const candidates=new Set<StoreCupId>();
  for(const id of purchaseIds) {
    const changes=past.filter(row=>row.purchaseId===id).sort((a,b)=>a.at-b.at);
    const first=changes.filter(x=>x.at<=from).at(-1);
    if(!first)return null;
    candidates.add(first.cupId);
    for(const c of changes)if(c.at>from)candidates.add(c.cupId);
  }
  return candidates.size===1?[...candidates][0]:null;
}
export type SalesProjectionInput = {day:string;start:string;end:string;now:number;inventory:Inventory;windows:SalesWindow[];orders:SaleVersion[];
  refunds:YouzanRefund[];evidence?:LineEvidenceRecord[];mappings:MappingRecord[];cupHistory:CupHistory[];canViewCosts:boolean;changeAt:string|null;cutoffs?:{payments:string|null;items:string|null;refunds:string|null}};

// Keep attribution inputs private. Both readers use the same paid order revisions,
// refund evidence, SKU history, and uninterrupted supply intervals.
export function prepareYouzanSales(input:SalesProjectionInput) {
  const {day,inventory}=input;
  const orderVersions=new Map<string,SaleVersion>();
  for(const row of input.orders){
    const prior=orderVersions.get(row.order.tid);
    if(!prior || row.order.updatedAt>=prior.order.updatedAt)orderVersions.set(row.order.tid,row);
  }
  const orders=[...orderVersions.values()];
  const startMs=asTime(input.start),endMs=asTime(input.end)+1000;
  const windows=input.windows.map(w=>({...w,left:asTime(w.start),right:asTime(w.end)+1000})).sort((a,b)=>a.left-b.left);
  const sourceRanges=(source:'orders'|'refunds')=>windows.flatMap(w=>{
    const range=salesSourceWindow(w,source);
    return range?[{day:w.day,start:asTime(range.dataStart??range.start),end:asTime(range.dataEnd??range.end)+1000,
      open:asTime(range.start),close:asTime(range.end)+1000}]:[];
  }).sort((a,b)=>a.start-b.start);
  const ranges=sourceRanges('orders'),refundRanges=sourceRanges('refunds');
  const coversDay=(ranges:ReturnType<typeof sourceRanges>)=>ranges.some(w=>w.day===day&&w.open===startMs&&w.close>=endMs);
  const orderCoverage=coversDay(ranges),refundCoverage=coversDay(refundRanges);
  const histories=salesSupplyHistory(inventory,input.now);
  const intervals=histories.flatMap(h=>h.intervals.map(s=>({kegId:s.kegId,beerId:s.beerId,startMs:s.start,endMs:s.end,complete:h.historyComplete})));
  const purchases=new Map((inventory.purchases??[]).map(p=>[p.id,p]));
  const kegs=histories.map(h=>({kegId:h.keg.id,beerId:h.keg.beerId,beerName:inventory.beers.find(b=>b.id===h.keg.beerId)?.name??h.keg.beerId,
    capacityL:h.keg.liters,costFen:input.canViewCosts?purchaseCost(h.keg,purchases):null,soldOutAtMs:h.soldOutAtMs,historyComplete:h.historyComplete}));
  const refundCoveredKegs=new Set(histories.filter(h=>h.intervals.length&&h.intervals.every(s=>covered(s.start,s.end,refundRanges))).map(h=>h.keg.id));
  const coveredKegs=histories.filter(h=>h.intervals.length&&h.intervals.every(s=>covered(s.start,s.end,ranges))).map(h=>h.keg.id);
  const lines:SalesLine[]=[];
  const evidenceByKey=new Map((input.evidence??[]).map(e=>[e._id,e]));
  const mappingsByKey=new Map(input.mappings.map(m=>[m._id,m]));
  const refundsById=new Map<string,YouzanRefund>();
  for(const refund of input.refunds){
    const prior=refundsById.get(refund.refundId);
    if(!prior || refund.updatedAt>=prior.updatedAt)refundsById.set(refund.refundId,refund);
  }
  const refundsByOrder=new Map<string,YouzanRefund[]>();
  for(const refund of refundsById.values()){
    const linked=refundsByOrder.get(refund.tid)??[];
    linked.push(refund);
    refundsByOrder.set(refund.tid,linked);
  }
  const payments=[];
  const unpaid=[];
  let packagedUnits=0;
  let unmatchedLines=0;
  for(const saved of orders) {
    const {order}=saved;
    const updated=asTime(order.updatedAt);
    const orderDayAt = asTime(order.paidAt ?? order.createdAt);
    const hasOrderDay = Number.isFinite(orderDayAt);
    const orderDay = hasOrderDay ? activeReportDay(orderDayAt) : null;
    // A POS trade may be created at payment. It cannot establish when the table opened.
    const service = orderDay ? fixedYouzanWindow(orderDay,input.now) : null;
    // The provider reports payment to the second. A switch in that same second remains ambiguous.
    const paymentEnd=order.paidAt && hasOrderDay ? orderDayAt+1000 : Infinity;
    const serviceEnd=service ? Math.min(input.now,service.closeMs,paymentEnd) : NaN;
    const orderRefunds=refundsByOrder.get(order.tid)??[];
    const linked=orderRefunds.filter(r=>r.status==='SUCCESS');
    const allLinked=saved.refundCoverage?.orderUpdatedAt===order.updatedAt&&saved.refundCoverage.complete&&saved.refundCoverage.refundIds.every(id=>refundsById.get(id)?.tid===order.tid)&&linked.every(r=>saved.refundCoverage!.refundIds.includes(r.refundId));
    // A zero-refund order from Youzan supplies the no-refund fact as of its latest revision.
    const hasMoneyEvidence=allLinked||(order.refundState===0&&linked.length===0);
    const uncertainRefund=(order.refundState===2||order.refundState===12)&&!allLinked;
    if(!order.paidAt){
      const at=asTime(order.createdAt);
      if(at>=startMs&&at<endMs&&(order.status==='WAIT_BUYER_PAY'||order.status==='WAIT_PAY'))unpaid.push({tid:order.tid,createdAt:order.createdAt});
      continue;
    }
    const refundRows=linked.map(r=>({
      id:r.refundId,
      amountFen:r.orderRefundFen===undefined
        ? r.complete&&r.lines.length&&r.lines.every(line=>line.refundFen!==null)
          ? r.lines.reduce((sum,line)=>sum+line.refundFen!,0)
          : null
        : r.orderRefundFen,
    }));
    const successfulRefundFen=refundRows.reduce((sum,r)=>sum+(r.amountFen??0),0);
    const orderNetFen=hasMoneyEvidence&&refundRows.every(r=>r.amountFen!==null)&&successfulRefundFen<=order.paymentFen
      ? order.paymentFen-successfulRefundFen : null;
    if(orderDayAt>=startMs&&orderDayAt<endMs){
      payments.push({tid:order.tid,paidAt:order.paidAt,paymentFen:order.paymentFen,successfulRefundFen,netFen:orderNetFen,refunds:refundRows,
        issues:[...(!order.items.length?['缺商品明细']:[]),...(orderNetFen===null?['成功退款金额或关联待核对']:[])]});
    }
    for(const item of order.items) {
      const confirmation=currentLineEvidence(evidenceByKey.get('evidence/'+lineEvidenceKey(order.tid,item.oid)),order,item,orderRefunds,saved.refundCoverage);
      const sourceTime=item.orderedAt&&item.timePrecision&&item.timePrecision!=='unknown';
      const precise=asTime(sourceTime?item.orderedAt:confirmation?.orderedAt),timePrecision=sourceTime?item.timePrecision:confirmation?.precision;
      const precision=timePrecision==='second'?1000:timePrecision==='minute'?60_000:0;
      const hasTime=Number.isFinite(precise)&&precision>0;
      const earliest=hasTime?precise:service?.openMs??NaN;
      const latest=hasTime?precise+precision-1:serviceEnd-1;
      const dayWindows=windows.filter(w=>earliest>=w.left&&latest<w.right);
      const within=earliest>=startMs&&latest<endMs;
      const onDay=hasOrderDay?orderDay:within?day:dayWindows.length===1?dayWindows[0].day:null;
      const maybeDay=hasOrderDay?orderDayAt>=startMs&&orderDayAt<endMs:within||(!Number.isFinite(earliest)||earliest<endMs)&&(!Number.isFinite(latest)||latest>=startMs);
      const refDay=onDay;
      const key=(!item.skuId&&item.skuName)?null:salesMappingKey(item.itemId,item.skuId);
      const period=refDay&&key?mappingOnDay(mappingsByKey.get('mapping/'+key),refDay):null;
      const sku=item.skuName??'';
      const product=classifySale(inventory.beers,item.title,sku,period);
      const {beer,nonDraft,packaged,ambiguous}=product;
      if(maybeDay&&packaged)packagedUnits+=item.quantity;
      const serving=beer && product.cupMl===null && product.allowPrepared?intervals.filter(s=>s.beerId===beer.id&&s.complete&&s.startMs<=latest&&s.endMs>earliest):[];
      const purchaseIds=new Set(serving.map(s=>inventory.kegs.find(k=>k.id===s.kegId)?.purchaseId??''));
      const historic=beer&&purchaseIds.size?historicCup(beer.id,earliest,latest,input.cupHistory,purchaseIds):null;
      const cupMl=product.cupMl??(historic?cups[historic].nominalMl:null);
      const cupName=product.cupName??(cupMl===null?sku||'规格未填':Object.values(cups).find(c=>c.nominalMl===cupMl&&c.selectable)?.name);
      const related=linked.flatMap(r=>r.lines.filter(l=>l.oid===item.oid));
      const verifiedAmount=hasMoneyEvidence&&linked.every(r=>r.complete)&&related.every(r=>r.refundFen!==null);
      const netFen=verifiedAmount?item.paymentFen-related.reduce((n,r)=>n+(r.refundFen??0),0):null;
      const uncertainPour=uncertainRefund||related.length>0||linked.some(r=>!r.complete)||['TRADE_CLOSED','TRADE_CLOSE'].includes(order.status);
      const quantity=nonDraft?0:uncertainPour?confirmation?.poured??null:(!ambiguous&&(beer||cupMl))?item.quantity:null;
      if(maybeDay&&!nonDraft&&!beer)unmatchedLines++;
      lines.push({orderDayAtMs:hasOrderDay?orderDayAt:undefined,day:onDay,productKey:key,skuName:sku,orderId:order.tid,lineId:item.oid,revisionMs:updated,beerId:beer?.id??null,beerName:beer?.name??item.title,
        quantity,cupMl,cupName,netFen,
        atMs:hasTime?precise:null,precisionMs:hasTime?precision:null,nonDraft,earliestMs:Number.isFinite(earliest)?earliest:undefined,latestMs:Number.isFinite(latest)?latest:undefined});
    }
  }
  return {startMs,endMs,orderCoverage,refundCoverage,coveredKegs,refundCoveredKegs,lines,kegs,intervals,
    payments,unpaid,packagedUnits,unmatchedLines};
}

export function projectYouzanSales(input:SalesProjectionInput,prepared=prepareYouzanSales(input)) {
  const {day}=input;
  const {startMs,endMs,orderCoverage,refundCoverage,coveredKegs,refundCoveredKegs,lines,kegs,intervals,
    payments,unpaid,packagedUnits,unmatchedLines}=prepared;
  const analysis=analyzeYouzanSales({day,startMs,endMs,coverage:{daily:orderCoverage,kegs:coveredKegs},lines,kegs,intervals});
  const reconciliation={
    orders:payments, unpaid,
    orderCount:payments.length,
    paymentFen:payments.reduce((sum,row)=>sum+row.paymentFen,0),
    refundFen:payments.reduce((sum,row)=>sum+row.successfulRefundFen,0),
    netFen:(!!input.cutoffs?.payments||orderCoverage)&&payments.every(row=>row.netFen!==null)
      ? payments.reduce((sum,row)=>sum+row.netFen!,0) : null,
  };
  if(payments.some(p=>p.issues.includes('缺商品明细'))) {
    analysis.totals.cups=null;
    analysis.totals.litres=null;
  }
  analysis.totals.netFen=reconciliation.netFen;
  analysis.totals.knownNetFen=payments.reduce((sum,row)=>sum+(row.netFen??0),0);
  analysis.totals.partial=analysis.totals.netFen===null||analysis.totals.cups===null||analysis.totals.litres===null;
  for (const keg of analysis.settlements) {
    if (!refundCoveredKegs.has(keg.kegId)) {
      keg.partial=true;
      keg.netFen=null;
      keg.grossFen=null;
      keg.marginPercent=null;
      keg.reasons.push('整桶售卖期间的退款记录尚未完整同步');
    }
  }
  if(!input.canViewCosts)for(const row of analysis.settlements) {
    row.costFen=null;row.grossFen=null;row.marginPercent=null;
    row.reasons=row.reasons.filter(reason=>!reason.includes('成本')&&!reason.includes('毛利'));
  }
  return {day,analysis,reconciliation,packagedUnits,canViewCosts:input.canViewCosts,source:{syncStart:input.start,syncEnd:input.end,cutoffs:input.cutoffs??{payments:orderCoverage?input.end:null,items:orderCoverage?input.end:null,refunds:refundCoverage?input.end:null},orderCoverage,refundCoverage,unmatchedLines,changeAt:input.changeAt}};
}
