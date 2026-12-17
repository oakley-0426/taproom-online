import {fixedYouzanWindow} from './store-business-hours';
import type {Db,MongoClient} from 'mongodb';
import {getClient,getDb} from '../scripts/mongo.mjs';
import type {Beer,Keg,Event,Session} from './domain';
import type {Purchase} from './procurement';
import {prepareYouzanSales,projectYouzanSales} from './youzan-sales-projection';
import {readSalesSource} from './youzan-sales-source';
import {salesSourceWindow} from './youzan-sales-window';
import {projectKegs,summarize} from './overview-kegs';

export async function readSalesAnalysis(day:string,canViewCosts:boolean) {
  const db:Db=await getDb();
  const now=Date.now(), window=fixedYouzanWindow(day,now);
  const client:MongoClient=await getClient();
  const session=client.startSession();
  try {
    return await session.withTransaction(async()=>{
      const records=db.collection('youzan_sales_records');
      const beers=await db.collection<Beer>('beers').find({},{session,projection:{id:1,name:1,brewery:1,style:1,tags:1,operatingRole:1,styleLabel:1}}).toArray();
      const kegs=await db.collection<Keg>('kegs').find({},{session,projection:{id:1,beerId:1,purchaseId:1,liters:1,status:1,firstAt:1,arrived:1,...(canViewCosts?{purchasePrice:1}:{})}}).toArray();
      const sessions=await db.collection<Session>('tap_sessions').find({},{session}).toArray();
      const events=await db.collection<Event>('keg_events').find({type:{$in:['mount','finish','temporary','abnormal','pause','resume','assign','inventoryHold','dispose','receive']}},{session,projection:{type:1,kegId:1,slot:1,summary:1,occurredAt:1,day:1}}).toArray();
      const purchases=canViewCosts?await db.collection<Purchase>('purchases').find(
        {id:{$in:kegs.flatMap(k=>k.purchaseId?[k.purchaseId]:[])}},
        {session,projection:{id:1,receiptIds:1,beerId:1,liters:1,purchasePrice:1,orderRef:1,sourceItem:1,
          createdBy:1,booking:1,count:1,paymentStatus:1,paymentRecords:1,paymentOpeningBalanceCents:1}}).toArray():[];
      const inventory={beers,kegs,sessions,events,purchases};
      const related=await readSalesSource(db,session,sessions,day,now);
      const latest=(source:'orders'|'refunds')=>related.windows.filter(w=>w.day===day)
        .flatMap(w=>salesSourceWindow(w,source)??[])
        .filter(w=>w.start===window.start&&w.end>=w.start&&w.end<=window.end)
        .sort((a,b)=>b.end.localeCompare(a.end))[0];
      const saved=latest('orders'),refunds=latest('refunds');
      const cursor=await records.find({kind:'changes'},{session,projection:{syncedAt:1}}).sort({syncedAt:1}).limit(1).next();
      const input={...related,day,start:window.start,end:window.end,now,inventory,canViewCosts,
        cutoffs:{payments:related.paymentEnds.get(day)??null,items:saved?.end??null,refunds:refunds?.end??null},
        changeAt:cursor?.syncedAt??saved?.observedAt??null};
      const prepared=prepareYouzanSales(input);
      const sales=projectYouzanSales(input,prepared);
      // Shared daily ledger includes the whole life of a sold-out keg. A
      // public handover snapshot must never include cost or margin details.
      if(!canViewCosts) return sales;
      const daily=projectKegs({...related,now,state:inventory},day,prepared).days.get(day);
      return {...sales,profit:daily?summarize([daily]):undefined};
    },{readConcern:{level:'snapshot'}});
  } finally {await session.endSession();}
}
