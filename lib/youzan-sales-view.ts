import {fixedYouzanWindow, YOUZAN_WINDOW_POLICY} from './store-business-hours';
import type { Db, MongoClient } from 'mongodb';
import type {LineEvidenceRecord} from './youzan-line-evidence';
import { getClient, getDb } from '../scripts/mongo.mjs';
import type { Beer, Keg, Event, Session } from './domain';
import type { MappingRecord } from './youzan-sales-mappings';
import type { YouzanOrder, YouzanRefund } from './youzan-client';
import { type CupHistory, type SaleVersion, asTime, projectYouzanSales } from './youzan-sales-projection';
import { salesSourceWindow, type SalesWindow } from './youzan-sales-window';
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
      const latest=(source:'orders'|'refunds')=>windows.filter(w=>w.day===day)
        .flatMap(w=>salesSourceWindow(w,source)??[])
        .filter(w=>w.start===window.start&&w.end<=window.end).sort((a,b)=>b.end.localeCompare(a.end))[0];
      const saved=latest('orders');
      const refundWindow=latest('refunds');
      const header=await db.collection<{_id:string;window?:{start:string;end:string;policy:string}}>('youzan_report_days')
        .findOne({_id:day},{session,projection:{window:1}});
      const paymentWindow=header?.window?.policy===YOUZAN_WINDOW_POLICY&&header.window.start===window.start&&header.window.end<=window.end
        ? header.window : null;
      const paymentEnd=[paymentWindow?.end,saved?.end].filter((value):value is string=>!!value).sort().at(-1)??null;
      const end=window.end;
      const paymentOrders=paymentWindow?await db.collection<{day:string;order:YouzanOrder}>('youzan_report_orders')
        .find({day},{session,projection:{order:1}}).toArray():[];
      const beers=await db.collection<Beer>('beers').find({},{session,projection:{id:1,name:1,style:1,tags:1,operatingRole:1,styleLabel:1}}).toArray();
      const kegs=await db.collection<Keg>('kegs').find({},{session,projection:{id:1,beerId:1,purchaseId:1,liters:1,status:1,firstAt:1,arrived:1,...(canViewCosts?{purchasePrice:1}:{})}}).toArray();
      const sessions=await db.collection<Session>('tap_sessions').find({},{session}).toArray();
      const events=await db.collection<Event>('keg_events').find({type:{$in:['mount','finish','temporary','abnormal','pause','resume','assign','inventoryHold','dispose','receive']}},{session,projection:{type:1,kegId:1,slot:1,summary:1,occurredAt:1,day:1}}).toArray();
      // Only records overlapping the day or a keg that finished that day can affect this view.
      const finished=new Set(sessions.filter(s=>s.endKind==='finish'&&s.end&&Date.parse(s.end)>=asTime(window.start)&&Date.parse(s.end)<asTime(end)+1000).map(s=>s.kegId));
      const lower=sessions.filter(s=>finished.has(s.kegId)).reduce((min,s)=>Math.min(min,Number.isFinite(Date.parse(s.start))?Date.parse(s.start):min),asTime(window.start));
      const lowText=new Date(lower+8*3600_000).toISOString().slice(0,19).replace('T',' ');
      const orders=await records.find({kind:'order','order.shopId':'45713492','order.updatedAt':{$gte:lowText},$or:[{'order.createdAt':{$lte:end}},{'order.createdAt':null}]},{session}).toArray() as unknown as SaleVersion[];
      const tids=[...new Set([...paymentOrders,...orders].map(r=>r.order.tid))];
      const refunds=(await records.find({kind:'refund','refund.tid':{$in:tids}},{session,projection:{refund:1}}).toArray()).map(r=>r.refund as YouzanRefund);
      const evidence=await db.collection<LineEvidenceRecord>('youzan_sales_records').find({kind:'lineEvidence',orderId:{$in:tids}},{session}).toArray();
      const mappings=await db.collection<MappingRecord>('youzan_sales_records').find({kind:'mapping'},{session}).toArray();
      const history=await db.collection('lifecycle_versions').find({action:'save-pricing'},{session,projection:{createdAt:1,'plan.beerId':1,'plan.purchaseId':1,'plan.cup.pricingCupId':1}}).toArray();
      const cupHistory:CupHistory[]=history.flatMap(h=>{
        const cupId=h.plan?.cup?.pricingCupId as StoreCupId;
        return storeCupIds.includes(cupId)?[{at:new Date(h.createdAt).getTime(),beerId:h.plan.beerId,purchaseId:h.plan.purchaseId,cupId}]:[];
      });
      const cursor=await records.find({kind:'changes'},{session,projection:{syncedAt:1}}).sort({syncedAt:1}).limit(1).next();
      return projectYouzanSales({day,start:window.start,end,now,inventory:{beers,kegs,sessions,events},windows,
        orders:[...paymentOrders,...orders],refunds,mappings,evidence,cupHistory,canViewCosts,
        cutoffs:{payments:paymentEnd, items:saved?.end??null, refunds:refundWindow?.end??null},
        changeAt:cursor?.syncedAt??saved?.observedAt??null});
    },{readConcern:{level:'snapshot'}});
  } finally {await session.endSession();}
}
