import type {ClientSession,Db} from 'mongodb';
import type {Purchase} from './procurement';
import {DIRECT_LOGISTICS_COLLECTION} from './supplier-direct-logistics';

/** Batch the same intake and direct-order shipment facts for catalog and boards.
 * Do not read original files, messages, or complete submission histories. */
export async function inventoryShipmentSources(db:Db,session:ClientSession,purchases:Purchase[],includeReceiptLinks=false) {
 if(!purchases.length)return [];
 const sources=await db.collection('supplier_intake_submissions').find({
  realm:'supplier','items.purchaseId':{$in:purchases.map(p=>p.id)},
 },{session,projection:{realm:1,supplierId:1,'items.id':1,'items.status':1,'items.purchaseId':1,shipments:1,logisticDecisions:1,...(includeReceiptLinks?{'receiptLinks.purchaseId':1,'receiptLinks.shipmentId':1,'receiptLinks.kegIds':1}:{})}}).toArray();
 const original=new Set(sources.flatMap(source=>(source.items||[]).map((item:{purchaseId?:string})=>JSON.stringify([source.supplierId,item.purchaseId]))));
 const grouped=new Map<string,Purchase[]>();
 const groupKey=(supplier:string,key:string)=>JSON.stringify([supplier,key]);
 for(const purchase of purchases){
  const key=groupKey(purchase.supplierId,purchase.orderRef?.id||purchase.id);
  const peers=grouped.get(key);if(peers)peers.push(purchase);else grouped.set(key,[purchase]);
 }
 const eligible=[...grouped.values()].filter(peers=>!peers.some(p=>p.sourceItem?.submissionId||original.has(groupKey(p.supplierId,p.id))));
 if(!eligible.length)return sources;
 const ledgers=await db.collection(DIRECT_LOGISTICS_COLLECTION).find({
  orderKey:{$in:eligible.map(([p])=>p.orderRef?.id||p.id)},
 },{session,projection:{orderKey:1,supplierId:1,shipments:1}}).toArray();
 const byOrder=new Map(ledgers.map(row=>[groupKey(row.supplierId,row.orderKey),row]));
 const direct=eligible.map(peers=>{
  const purchase=peers[0],key=purchase.orderRef?.id||purchase.id;
  return {_id:'store-order-'+key,realm:'supplier',supplierId:purchase.supplierId,
   items:peers.map(p=>({id:p.id,purchaseId:p.id,status:'confirmed'})),
   shipments:byOrder.get(groupKey(purchase.supplierId,key))?.shipments||[],logisticDecisions:[]};
 });
 return [...sources,...direct];
}
