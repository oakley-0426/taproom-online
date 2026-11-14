import {fixedYouzanWindow} from './store-business-hours';
import type { Db, MongoClient } from 'mongodb';
import type {LineEvidenceRecord} from './youzan-line-evidence';
import { getClient, getDb } from '../scripts/mongo.mjs';
import type { Beer, Keg, Event, Session } from './domain';
import type { MappingRecord } from './youzan-sales-mappings';
import type { YouzanRefund } from './youzan-client';
import { type CupHistory, type SaleVersion, type SalesWindow, asTime, projectYouzanSales } from './youzan-sales-projection';
import { storeCupIds, type StoreCupId } from './pricing';

export async function readSalesAnalysis(day:string,canViewCosts:boolean) {
  const db:Db=await getDb();
  const now=Date.now(), window=fixedYouzanWindow(day,now);
  const client:MongoClient=await getClient();
  const session=client.startSession();
  try {
    return await session.withTransaction(async()=>{
      const records=db.collection('youzan_sales_records');
      const windows=await records.find({kind:'window',policy:window.policy},{session}).toArray() as unknown as SalesWindow[];
      // During service the newest complete window may end before this request. Show its exact cutoff.
      const saved=windows.find(w=>w.day===day&&w.start===window.start&&w.end<=window.end&&w.ordersAt);
      const ongoing=window.phase==='open';
      const end=ongoing&&saved?saved.end:window.end;
      const beers=await db.collection<Beer>('beers').find({},{session,projection:{id:1,name:1,style:1,tags:1,operatingRole:1,styleLabel:1}}).toArray();
      const kegs=await db.collection<Keg>('kegs').find({},{session,projection:{id:1,beerId:1,purchaseId:1,liters:1,status:1,firstAt:1,arrived:1,...(canViewCosts?{purchasePrice:1}:{})}}).toArray();
      const sessions=await db.collection<Session>('tap_sessions').find({},{session}).toArray();
      const events=await db.collection<Event>('keg_events').find({type:{$in:['mount','finish','temporary','abnormal','pause','resume','assign','inventoryHold','dispose','receive']}},{session,projection:{type:1,kegId:1,slot:1,summary:1,occurredAt:1,day:1}}).toArray();
      // Only records overlapping the day or a keg that finished that day can affect this view.
      const finished=new Set(sessions.filter(s=>s.endKind==='finish'&&s.end&&Date.parse(s.end)>=asTime(window.start)&&Date.parse(s.end)<asTime(end)+1000).map(s=>s.kegId));
      const lower=sessions.filter(s=>finished.has(s.kegId)).reduce((min,s)=>Math.min(min,Number.isFinite(Date.parse(s.start))?Date.parse(s.start):min),asTime(window.start));
      const lowText=new Date(lower+8*3600_000).toISOString().slice(0,19).replace('T',' ');
      const orders=await records.find({kind:'order','order.shopId':'45713492','order.updatedAt':{$gte:lowText},$or:[{'order.createdAt':{$lte:end}},{'order.createdAt':null}]},{session}).toArray() as unknown as SaleVersion[];
      const tids=orders.map(r=>r.order.tid);
      const refunds=(await records.find({kind:'refund','refund.tid':{$in:tids}},{session,projection:{refund:1}}).toArray()).map(r=>r.refund as YouzanRefund);
      const evidence=await db.collection<LineEvidenceRecord>('youzan_sales_records').find({kind:'lineEvidence',orderId:{$in:tids}},{session}).toArray();
      const mappings=await db.collection<MappingRecord>('youzan_sales_records').find({kind:'mapping'},{session}).toArray();
      const history=await db.collection('lifecycle_versions').find({action:'save-pricing'},{session,projection:{createdAt:1,'plan.beerId':1,'plan.purchaseId':1,'plan.cup.pricingCupId':1}}).toArray();
      const cupHistory:CupHistory[]=history.flatMap(h=>{
        const cupId=h.plan?.cup?.pricingCupId as StoreCupId;
        return storeCupIds.includes(cupId)?[{at:new Date(h.createdAt).getTime(),beerId:h.plan.beerId,purchaseId:h.plan.purchaseId,cupId}]:[];
      });
      const cursor=await records.find({kind:'changes'},{session,projection:{syncedAt:1}}).sort({syncedAt:1}).limit(1).next();
      return projectYouzanSales({day,start:window.start,end,now,inventory:{beers,kegs,sessions,events},windows,orders,refunds,mappings,evidence,cupHistory,canViewCosts,changeAt:cursor?.syncedAt??saved?.ordersAt??null});
    },{readConcern:{level:'snapshot'}});
  } finally {await session.endSession();}
}
