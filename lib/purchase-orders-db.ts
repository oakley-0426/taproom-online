import {lineUnitPrice} from './paid-unit-price';
import {emitObservation} from './operations-observation-server';
import {createHash,randomUUID} from 'node:crypto';
import {readStore,readStoreWithRelated,saveStore} from '../db/store';
import {getDb} from '../scripts/mongo.mjs';
import {invoiceBalances,type InvoiceLedger} from './booking-invoice-lines';
import {newBooking} from './booking-lines';
import {command} from './domain';
import {authorizeCommit,audit,requirePermissions,type AuthorizedActor} from './authorization';
import {bindConfirmedPurchaseSupply,resolvePurchaseSupplier,verifyPurchaseSupplier} from './procurement-db';
import {arrivalRangeLabel,purchaseOrders,type PurchaseOrderImport} from './purchase-orders';
import {requiredCommandPermissions,type Permission} from './permissions';
import {purchaseCorrection,purchaseCorrectionKeys} from './purchase-correction';
import {preparePurchaseMasterDrafts} from './purchase-master-data';
import {applyReviewedPurchaseBeers,insertReviewedPurchaseSuppliers} from './purchase-document-order-db';
import type {AssistantSupplier} from './system-assistant-tools';
export const orderReadPermissions:Permission[]=['purchase.view','beer.view','supplier.view'];
export const orderWritePermissions:Permission[]=[...orderReadPermissions,'purchase.edit'];
export class PurchaseOrderConflict extends Error{}
export type PendingReservation={
 id:string;beerName:string;supplierName:string;quantity:number;arrivalNote:string;orderNote:string;expectedArrival:string;arrivalRange?:string;
};
export async function readPurchaseOrders(user:AuthorizedActor){
 requirePermissions(user,orderReadPermissions);
 const snapshot=await readStoreWithRelated(user.id,async(db,session,{state})=>{
  const rows=await db.collection('purchase_import_sources').find({'registered.purchaseIds':{$exists:true}},{session,projection:{_id:1,name:1,'registered.purchaseIds':1}}).toArray();
  const invoices=await db.collection<InvoiceLedger>('booking_payment_invoices').find({status:{$ne:'draft'}},{session,projection:{rows:1,status:1,payments:1}}).toArray();
  const reserved=await db.collection('catalog_research').aggregate<PendingReservation&{sourceHash:string;sourceRow:number}>([
   {$match:{'seasonalReservation.status':'pending','seasonalReservation.quantity':1}},
   {$sort:{'seasonalReservation.sourceHash':1,'seasonalReservation.row':1,_id:1}},
   {$project:{_id:0,id:{$toString:'$_id'},beerName:{$arrayElemAt:['$values',0]},supplierName:{$arrayElemAt:['$values',9]},
    quantity:'$seasonalReservation.quantity',sourceHash:'$seasonalReservation.sourceHash',sourceRow:'$seasonalReservation.row',
    arrivalNote:'$seasonalReservation.arrivalNote',arrivalRange:'$seasonalReservation.arrivalRange',orderNote:'$seasonalReservation.orderNote',expectedArrival:'$seasonalReservation.expectedArrival'}}
  ],{session}).toArray();
  const archived=await db.collection('purchase_order_trash').find({status:'deleted'},{session,projection:{'purchases.booking.sourceHash':1,'purchases.booking.sourceRow':1}}).toArray();
  const knownPurchases=[...state.purchases,...archived.flatMap(item=>item.purchases||[])];
  const sourceKeys=new Set(knownPurchases.filter(p=>p.booking?.sourceHash&&p.booking.sourceRow).map(p=>p.booking!.sourceHash+':'+p.booking!.sourceRow));
  const pendingReservations:PendingReservation[]=[];
  const text=(value:unknown)=>typeof value==='string'?value:'';
  for(const item of reserved){
   if(typeof item.sourceHash!=='string'||!/^[a-f0-9]{64}$/.test(item.sourceHash)||!Number.isSafeInteger(item.sourceRow)||item.sourceRow<1)continue;
   const sourceKey=item.sourceHash+':'+item.sourceRow;
   if(sourceKeys.has(sourceKey))continue;
   sourceKeys.add(sourceKey);
   pendingReservations.push({id:item.id,beerName:text(item.beerName),supplierName:text(item.supplierName),quantity:item.quantity,
    arrivalNote:text(item.arrivalNote),orderNote:text(item.orderNote),expectedArrival:text(item.expectedArrival),
    ...(arrivalRangeLabel(item.arrivalRange)?{arrivalRange:item.arrivalRange}:{})});
  }
  return {pendingReservations,invoices,imports:rows.map(row=>({id:String(row._id),name:String(row.name),registered:row.registered})) as PurchaseOrderImport[]};
 });
 const orders=purchaseOrders(snapshot.state,{imports:snapshot.related.imports});
 const byId=new Map(orders.flatMap(order=>order.lines.map(line=>[line.purchaseId,line] as const)));
 for(const doc of snapshot.related.invoices){
  for(const allocation of invoiceBalances(doc)){
   const line=byId.get(allocation.purchaseId);
   if(!line)continue;
   line.actualBalanceCents=(line.actualBalanceCents??0)+allocation.amountCents-allocation.paidCents;
   line.checkedAmountCents=(line.checkedAmountCents??0)+allocation.amountCents;
   line.approvals.push({id:String(doc._id),status:doc.status});
  }
 }
 return {revision:snapshot.revision,orders,pendingReservations:snapshot.related.pendingReservations};
}
/** One explicitly confirmed order header, many independently identified beer lines, one existing store transaction. */
export async function createPurchaseOrder(user:AuthorizedActor,input:any,key:string,files:{source:string;bytes:Buffer;mimeType:string;name:string;sha256:string}[]=[]){
 requirePermissions(user,orderWritePermissions);
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['number','lines','revision','confirmed','orderDate','orderNote',...purchaseCorrectionKeys].includes(k)))throw Error('订购单参数无效');
 if(input.confirmed!==true||!Number.isSafeInteger(input.revision)||input.revision<0)throw Error('请核对并确认订购单');
 if(typeof input.number!=='string'||!input.number.trim()||input.number.length>120||/[\u0000-\u001f\u007f]/.test(input.number))throw Error('请填写明确订购单号或内部识别名');
 if(!Array.isArray(input.lines)||input.lines.length<1||input.lines.length>20)throw Error('每张订购单须有1–20条酒款明细');
 if(typeof key!=='string'||!key||key.length>120)throw Error('请求标识无效');
 const correction=purchaseCorrection(input);
 const fingerprint=createHash('sha256').update(JSON.stringify(files.length?[input,files.map(f=>[f.source,f.sha256])]:input)).digest('hex'),token=user.id+':purchase-order:'+key,snap=await readStoreWithRelated(user.id,async(db,session)=>(input.lines.some((line:any)=>line?.newBeer||line?.newSupplier)?await db.collection('suppliers').find({},{session}).toArray():[]) as AssistantSupplier[]);
 const prior=snap.state.processed.find(item=>item.key===token);
 if(prior){if(prior.hash!==fingerprint)throw new PurchaseOrderConflict('同一请求标识不能提交不同订购单');return {result:prior.result,revision:snap.revision,reused:true};}
 if(input.revision!==snap.revision)throw new PurchaseOrderConflict('系统资料已更新，请刷新后核对');
 const permissions:Permission[]=[...orderWritePermissions,...requiredCommandPermissions('purchaseCreate',correction,snap.state,user),...(input.lines.some((line:any)=>line?.newBeer)?['beer.edit' as const]:[]),...(input.lines.some((line:any)=>line?.newSupplier)?['supplier.edit' as const]:[])];requirePermissions(user,permissions);
 // Preserve the original request fingerprint for retries. Old confirmed preorder
 // clients supplied only labelPrice; normalize once before validating any new masters.
 const lines=input.lines.map((line:any)=>{
  if(!line||typeof line!=='object'||Array.isArray(line))throw Error('订购明细无效');
  const planned=input.orderDate!==undefined||line.labelPrice!==undefined||line.expectedArrival!==undefined;
  if(!planned)return line;
  const purchasePrice=(line.purchasePrice===undefined||line.purchasePrice==='')?line.labelPrice:line.purchasePrice;
  return {...line,purchasePrice:line.lineAmountCents===undefined?purchasePrice:lineUnitPrice(line.lineAmountCents,line.count)};
 });
 if(lines.some((line:any)=>line.lineAmountCents!==undefined)&&lines.some((line:any)=>line.expectedArrival!==lines[0].expectedArrival))throw Error('请为整张订购单填写同一预计到货时间');
 const masters=preparePurchaseMasterDrafts(user,snap.state,snap.related,lines,'manual-order-'+fingerprint,input.number.trim(),correction);
 const db=await getDb(),orderId='order-'+randomUUID(),purchaseIds:string[]=[],payloads:any[]=[];let next=masters?applyReviewedPurchaseBeers(user,snap.state,masters.documentReview.newBeers,new Date().toISOString(),correction):snap.state;
 for(const [index,line] of lines.entries()){
  if(!line||typeof line!=='object'||Array.isArray(line)||Object.keys(line).some(k=>!['beerId','supplierId','supplierVersion','liters','count','purchasePrice','logistics','settlementTerms','settlementOverrideConfirmed','produced','expires','arrived','batch','notes','futures','newBeer','newSupplier','labelPrice','expectedArrival','lineAmountCents'].includes(k)))throw Error('订购明细包含未开放字段');
  const resolved=masters?.lines[index],newSupplier=masters?.documentReview.newSuppliers.find(supplier=>supplier.id===resolved?.supplierId);
  const booking=input.orderDate!==undefined||line.labelPrice!==undefined||line.expectedArrival!==undefined?newBooking(input,line):undefined;
  const {newBeer:_,newSupplier:__,labelPrice:___,expectedArrival:____,lineAmountCents:_amount,...fields}=line;
  const incoming={...fields,...correction,beerId:resolved?.beerId??line.beerId,supplierId:resolved?.supplierId??line.supplierId,supplierVersion:line.newSupplier?resolved!.supplierVersion:line.supplierVersion,orderRef:{id:orderId,number:input.number.trim(),lineId:String(index+1)},paymentStatus:'unpaid'};
  const payload=newSupplier?{...incoming,supplierName:newSupplier.name,defaultSettlementTerms:''}:await resolvePurchaseSupplier(db,incoming);
  const outcome=command(next,'purchaseCreate',payload,user);next=outcome.state;
  if(booking){
   if(index&&payloads[0].supplierId!==payload.supplierId)throw Error('同一预订单只能选择一家供应商');
   next.purchases.find(p=>p.id===outcome.result.purchaseId)!.booking=booking;
  }
  purchaseIds.push(outcome.result.purchaseId);payloads.push(payload);
 }
 const result={...(masters?{createdBeerIds:masters.documentReview.newBeers.map(beer=>beer.id),createdSupplierIds:masters.documentReview.newSuppliers.map(supplier=>supplier.id)}:{}),orderId,orderNumber:input.number.trim(),purchaseIds,message:`订购单已保存，共 ${purchaseIds.length} 条酒款明细；尚未增加实物库存，付款单独记录`};
 next.processed.push({key:token,hash:fingerprint,result});
 const saved=await saveStore(next,snap.revision,async(db,session)=>{const fresh=await authorizeCommit(db,session,user,permissions);for(const file of files)await db.collection('purchase_order_originals').insertOne({_id:(orderId+':'+file.source) as any,orderId,source:file.source,mimeType:file.mimeType,name:file.name,sha256:file.sha256,dataBase64:file.bytes.toString('base64')},{session});if(masters)await insertReviewedPurchaseSuppliers(db,session,masters.documentReview.newSuppliers,fresh,payloads);for(const payload of payloads)await verifyPurchaseSupplier(db,session,payload);await bindConfirmedPurchaseSupply(db,session,payloads,fresh.id);await audit(db,session,fresh,'purchaseOrderCreate',orderId,{purchaseIds,number:input.number.trim(),original:{orderDate:input.orderDate,orderNote:input.orderNote,lines:structuredClone(input.lines),files:files.map(({source,name,sha256})=>({source,name,sha256}))},...correction,revision:snap.revision});});
 if(!saved){const latest=await readStore(user.id),existing=latest.state.processed.find(item=>item.key===token);if(existing?.hash===fingerprint)return {result:existing.result,revision:latest.revision,reused:true};throw new PurchaseOrderConflict('另一项操作已先保存，请刷新核对');}
 emitObservation(user,{module:'procurement',type:'committed',action:'purchaseOrderCreate',entity:{type:'order',id:orderId},businessKey:token});
 return {result,revision:saved.revision};
}
