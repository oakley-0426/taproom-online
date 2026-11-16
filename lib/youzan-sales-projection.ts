import {activeReportDay, fixedYouzanWindow} from './store-business-hours';
import {currentLineEvidence,lineEvidenceKey,type LineEvidenceRecord} from './youzan-line-evidence';
import { mappingOnDay, salesMappingKey, type MappingRecord } from './youzan-sales-mappings';
import type { Beer, Event, Keg, Session } from './domain';
import type { YouzanSalesOrder, YouzanRefund } from './youzan-client';
import { analyzeYouzanSales, type SalesLine } from './youzan-sales-analysis';
import { salesSupplyHistory } from './monthly-supply';
import { purchaseAmountCents } from './procurement';
import {explicitCupMl,saleCupSpec,uniqueBeerMatch} from './youzan-product-match';
import { pricingConfiguration, type StoreCupId } from './pricing';

export type SalesWindow = {day:string;start:string;end:string;dataStart?:string;dataEnd?:string;ordersAt?:string|null;refundsAt?:string|null};
export type SaleVersion = {order:YouzanSalesOrder;lineSeen?:{oid:string;quantity:number;latestAt:string}[];refundCoverage?:{orderUpdatedAt:string;complete:boolean;refundIds:string[];checkedAt?:string}};
export type CupHistory = {at:number;beerId:string;purchaseId:string;cupId:StoreCupId};
type Inventory = {beers:Beer[];kegs:Keg[];sessions:Session[];events:Event[]};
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
function historicCup(beerId:string,from:number,to:number,history:CupHistory[],purchaseIds:Set<string>) {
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
export function projectYouzanSales(input:{day:string;start:string;end:string;now:number;inventory:Inventory;windows:SalesWindow[];orders:SaleVersion[];
  refunds:YouzanRefund[];evidence?:LineEvidenceRecord[];mappings:MappingRecord[];cupHistory:CupHistory[];canViewCosts:boolean;changeAt:string|null}) {
  const {day,orders,inventory}=input;
  const startMs=asTime(input.start),endMs=asTime(input.end)+1000;
  const windows=input.windows.map(w=>({...w,left:asTime(w.start),right:asTime(w.end)+1000})).sort((a,b)=>a.left-b.left);
  const matching=windows.find(w=>w.day===day&&w.left===startMs&&w.right>=endMs);
  const orderCoverage=!!matching?.ordersAt,refundCoverage=!!matching?.refundsAt;
  const ranges=windows.filter(w=>w.ordersAt).map(w=>({start:w.dataStart?asTime(w.dataStart):w.left,end:w.dataEnd?asTime(w.dataEnd)+1000:w.right})).sort((a,b)=>a.start-b.start);
  const histories=salesSupplyHistory(inventory,input.now);
  const intervals=histories.flatMap(h=>h.intervals.map(s=>({kegId:s.kegId,beerId:s.beerId,startMs:s.start,endMs:s.end,complete:h.historyComplete})));
  const kegs=histories.map(h=>({kegId:h.keg.id,beerId:h.keg.beerId,beerName:inventory.beers.find(b=>b.id===h.keg.beerId)?.name??h.keg.beerId,
    capacityL:h.keg.liters,costFen:input.canViewCosts?purchaseAmountCents(h.keg.purchasePrice):null,soldOutAtMs:h.soldOutAtMs,historyComplete:h.historyComplete}));
  const refundRanges=windows.filter(w=>w.refundsAt).map(w=>({start:w.dataStart?asTime(w.dataStart):w.left,end:w.dataEnd?asTime(w.dataEnd)+1000:w.right})).sort((a,b)=>a.start-b.start);
  const refundCoveredKegs=new Set(histories.filter(h=>h.intervals.length&&h.intervals.every(s=>covered(s.start,s.end,refundRanges))).map(h=>h.keg.id));
  const coveredKegs=histories.filter(h=>h.intervals.length&&h.intervals.every(s=>covered(s.start,s.end,ranges))).map(h=>h.keg.id);
  const lines:SalesLine[]=[];
  const evidenceByKey=new Map((input.evidence??[]).map(e=>[e._id,e]));
  const mappingsByKey=new Map(input.mappings.map(m=>[m._id,m]));
  const refundsById=new Map(input.refunds.map(r=>[r.refundId,r]));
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
    const linked=input.refunds.filter(r=>r.tid===order.tid&&r.status==='SUCCESS');
    const allLinked=saved.refundCoverage?.orderUpdatedAt===order.updatedAt&&saved.refundCoverage.complete&&saved.refundCoverage.refundIds.every(id=>refundsById.has(id));
    // A zero-refund order from Youzan supplies the no-refund fact as of its latest revision.
    const hasMoneyEvidence=allLinked||(order.refundState===0&&linked.length===0);
    const uncertainRefund=(order.refundState===2||order.refundState===12)&&!allLinked;
    for(const item of order.items) {
      const confirmation=currentLineEvidence(evidenceByKey.get('evidence/'+lineEvidenceKey(order.tid,item.oid)),order,item,input.refunds.filter(r=>r.tid===order.tid),saved.refundCoverage);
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
      const beer=period?.kind==='beer'?inventory.beers.find(b=>b.id===period.beerId):!period?uniqueBeerMatch(inventory.beers,item.title):null;
      const nonDraft=!!period&&period.kind!=='beer';
      const sku=item.skuName??'';
      const sourceMl=saleCupSpec(sku)?.cupMl??explicitCupMl(sku)??explicitCupMl(item.title);
      const serving=beer?intervals.filter(s=>s.beerId===beer.id&&s.complete&&s.startMs<=latest&&s.endMs>earliest):[];
      const purchaseIds=new Set(serving.map(s=>inventory.kegs.find(k=>k.id===s.kegId)?.purchaseId??''));
      const mappedMl=period?.kind==='beer'?period.cupMl:null;
      const historic=!sourceMl&&!mappedMl&&beer?historicCup(beer.id,earliest,latest,input.cupHistory,purchaseIds):null;
      const cupMl=sourceMl??mappedMl??(historic?cups[historic].nominalMl:null);
      const cupName=Object.values(cups).find(c=>c.nominalMl===cupMl)?.name;
      const related=linked.flatMap(r=>r.lines.filter(l=>l.oid===item.oid));
      const verifiedAmount=hasMoneyEvidence&&linked.every(r=>r.complete)&&related.every(r=>r.refundFen!==null);
      const netFen=verifiedAmount?item.paymentFen-related.reduce((n,r)=>n+(r.refundFen??0),0):null;
      const uncertainPour=uncertainRefund||related.length>0||linked.some(r=>!r.complete)||['TRADE_CLOSED','TRADE_CLOSE'].includes(order.status);
      const quantity=nonDraft?0:uncertainPour?confirmation?.poured??null:(beer||cupMl)?item.quantity:null;
      if(maybeDay&&!nonDraft&&!beer)unmatchedLines++;
      lines.push({orderDayAtMs:hasOrderDay?orderDayAt:undefined,day:onDay,productKey:key,orderId:order.tid,lineId:item.oid,revisionMs:updated,beerId:beer?.id??null,beerName:beer?.name??item.title,
        quantity,cupMl,cupName,netFen,
        atMs:hasTime?precise:null,precisionMs:hasTime?precision:null,nonDraft,earliestMs:Number.isFinite(earliest)?earliest:undefined,latestMs:Number.isFinite(latest)?latest:undefined});
    }
  }
  const analysis=analyzeYouzanSales({day,startMs,endMs,coverage:{daily:orderCoverage,kegs:coveredKegs},lines,kegs,intervals});
  if (!refundCoverage) {
    analysis.totals.netFen=null;
    analysis.totals.partial=true;
    for(const beer of analysis.beers) {
      beer.netFen=null;
      beer.partial=true;
      beer.reasons.push('该营业日的退款记录尚未完整同步');
    }
  }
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
  return {day,analysis,canViewCosts:input.canViewCosts,source:{syncStart:input.start,syncEnd:input.end,orderCoverage,refundCoverage,unmatchedLines,changeAt:input.changeAt}};
}
