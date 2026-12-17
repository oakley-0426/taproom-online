import type {ClientSession,Db} from 'mongodb';
import type {Session} from './domain';
import {asTime, type CupHistory,type SaleVersion} from './youzan-sales-projection';
import {salesSourceWindow,type SalesWindow} from './youzan-sales-window';
import {fixedYouzanWindow,YOUZAN_WINDOW_POLICY,defaultReportDay} from './store-business-hours';
import type {MappingRecord} from './youzan-sales-mappings';
import type {LineEvidenceRecord} from './youzan-line-evidence';
import type {YouzanOrder,YouzanRefund} from './youzan-client';
import {storeCupIds,type StoreCupId} from './pricing';

export async function readSalesSource(db:Db,session:ClientSession,sessions:Session[],first:string,now:number) {
  // Read once, at one snapshot. Extend the source window to the FIRST
  // mount of every relevant keg (including earlier positions and remounts).
  const earliest=asTime(first+' 18:00:00');
  const needed=new Set(sessions.filter(s=>!s.end||Date.parse(s.end)>=earliest).map(s=>s.kegId));
  const from=sessions.reduce((ms,s)=>{
    const at=Date.parse(s.start);
    return needed.has(s.kegId)&&Number.isFinite(at)?Math.min(ms,at):ms;
  },earliest);
  const low=defaultReportDay(from);
  const through=defaultReportDay(now)>first?defaultReportDay(now):first;
  const records=db.collection('youzan_sales_records');
  const windows=await records.find({kind:'window',policy:YOUZAN_WINDOW_POLICY,day:{$gte:low,$lte:through}},
    {session}).toArray() as unknown as SalesWindow[];
  const headers=await db.collection<{_id:string;window:{start:string;end:string}}>('youzan_report_days')
    .find({_id:{$gte:low,$lte:through},'window.policy':YOUZAN_WINDOW_POLICY},{session,projection:{window:1}}).toArray();
  const paymentEnds=new Map<string,string>();
  const paymentDays:string[]=[];
  function record(day:string,range:{start:string;end:string}|null) {
    const expected=fixedYouzanWindow(day,now);
    if(!range||range.start!==expected.start||range.end<range.start||range.end>expected.end) return false;
    if(range.end>(paymentEnds.get(day)??'')) paymentEnds.set(day,range.end);
    return true;
  }
  for(const h of headers) if(record(h._id,h.window)) paymentDays.push(h._id);
  for(const w of windows) record(w.day,salesSourceWindow(w,'orders'));
  const paymentOrders=await db.collection<{order:YouzanOrder}>('youzan_report_orders')
    .find({day:{$in:paymentDays},'order.shopId':'45713492'},{session,projection:{order:1}}).toArray();
  // A later canonical revision can move or void a snapshotted payment.
  const orders=await records.find({kind:'order','order.shopId':'45713492',$or:[
    {'order.paidAt':{$gte:low+' 02:00:00'}},
    {'order.paidAt':null,'order.createdAt':{$gte:low+' 02:00:00'}},
    {'order.tid':{$in:paymentOrders.map(x=>x.order.tid)}}
  ]},
    {session,projection:{order:1,refundCoverage:1}}).toArray() as unknown as SaleVersion[];
  const tids=[...new Set([...paymentOrders,...orders].map(x=>x.order.tid))];
  const refunds=(await records.find({kind:'refund','refund.tid':{$in:tids}},
    {session,projection:{refund:1}}).toArray()).map(r=>r.refund as YouzanRefund);
  const evidence=await db.collection<LineEvidenceRecord>('youzan_sales_records')
    .find({kind:'lineEvidence',orderId:{$in:tids}},{session}).toArray();
  const mappings=await db.collection<MappingRecord>('youzan_sales_records').find({kind:'mapping'},{session}).toArray();
  const history=await db.collection('lifecycle_versions').find({action:'save-pricing'},
    {session,projection:{createdAt:1,'plan.beerId':1,'plan.purchaseId':1,'plan.cup.pricingCupId':1}}).toArray();
  const cupHistory:CupHistory[]=history.flatMap(h=>{
    const cupId=h.plan?.cup?.pricingCupId as StoreCupId;
    return storeCupIds.includes(cupId)?[{at:new Date(h.createdAt).getTime(),beerId:h.plan.beerId,purchaseId:h.plan.purchaseId,cupId}]:[];
  });
  // Some imported plans have only a current cup. Do not backdate them.
  const plans=await db.collection('lifecycle_plans').find({'cup.pricingCupId':{$in:[...storeCupIds]}},
    {session,projection:{updatedAt:1,beerId:1,purchaseId:1,'cup.pricingCupId':1}}).toArray();
  for(const p of plans) {
    if(!cupHistory.some(c=>c.purchaseId===p.purchaseId && c.beerId===p.beerId))
      cupHistory.push({at:Date.parse(p.updatedAt)||now,purchaseId:p.purchaseId,beerId:p.beerId,cupId:p.cup.pricingCupId});
  }
  return {windows,orders:[...paymentOrders,...orders],refunds,mappings,evidence,cupHistory,paymentEnds};
}
