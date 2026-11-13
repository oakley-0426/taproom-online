import {observeSupplierServerEvent} from './operations-observation-db';
import {createHash,randomUUID} from 'node:crypto';
import type {Db,ClientSession} from 'mongodb';
import {getDb,getClient} from '../scripts/mongo.mjs';
import {supplierActor,authorizeSupplierCommit,readSupplierJson,SupplierAuthError} from './supplier-auth';
import {supplierReply,supplierFailure} from './supplier-intake';
import {checkedShipment,logisticsView,SupplierLogisticsError,type SupplierReceiptLink} from './supplier-logistics';
import {checkedEstimate,deliveryDay,supplierDeliveryAnalysis} from './supplier-delivery';
import type {Store} from './domain';
import {actor,sameOrigin} from './auth';
import {authorizeCommit,requirePermissions,PermissionError,audit} from './authorization';
export const DIRECT_LOGISTICS_COLLECTION='supplier_direct_logistics';
export const isDirectStoreOrder=(id:unknown):id is string=>typeof id==='string'&&id.startsWith('store-order-');
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail=(error:unknown)=>error instanceof SupplierLogisticsError?supplierReply({message:error.message},error.status):error instanceof PermissionError?supplierReply({message:error.message},403):supplierFailure(error);
function orderKey(id:unknown){if(!isDirectStoreOrder(id)||id.length>212||/[\u0000-\u001f\u007f]/.test(id)||id.length<=12)throw new SupplierLogisticsError('门店订单引用不正确');return id.slice('store-order-'.length);}
const ledgerId=(supplierId:string,key:string)=>'direct-logistics-'+hash([supplierId,key]);
const day=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
function mutationKey(request:Request,actorId:string){const key=request.headers.get('Idempotency-Key');if(!key||!key.trim()||key.length>120)throw new SupplierLogisticsError('请保留本次操作请求标识');return hash([actorId,key]);}
/** Only shipment facts are persisted. Quantities, names, prices and receipt IDs always come from purchases. */
export async function directStoreOrderSource(db:Db,supplierId:string,key:string,session?:ClientSession){
 if(!key||key.length>200)return null;
 const purchases=await db.collection('purchases').find({supplierId,$or:[{'orderRef.id':key},{_id:key as any,'orderRef.id':{$exists:false}}]},{session}).sort({_id:1}).toArray();
 if(!purchases.length||purchases.some(p=>p.sourceItem?.submissionId))return null;
 // Legacy supplier-created purchases can lack sourceItem; their original references remain authoritative.
 const existing=await db.collection('supplier_intake_submissions').findOne({supplierId,realm:'supplier','items.purchaseId':{$in:purchases.map(p=>p._id)}},{session,projection:{_id:1}});if(existing)return null;
 const meta=await db.collection('store_meta').findOne({_id:'main' as any},{session,projection:{revision:1}});if(!meta||!Number.isSafeInteger(meta.revision)||meta.revision<0)throw new SupplierLogisticsError('门店版本暂不可用',409);
 const ledger=await db.collection(DIRECT_LOGISTICS_COLLECTION).findOne({_id:ledgerId(supplierId,key) as any,supplierId,orderKey:key},{session});
 const beers=await db.collection('beers').find({_id:{$in:purchases.map(p=>p.beerId)}},{session,projection:{name:1}}).toArray();
 const source={_id:'store-order-'+key,supplierId,version:meta.revision+1,createdAt:purchases[0].createdAt,documentNumber:purchases[0].orderRef?.number||key,items:purchases.map(p=>({id:String(p._id),purchaseId:String(p._id),status:'confirmed',fields:{beerName:beers.find(b=>b._id===p.beerId)?.name||'酒款资料待核对',orderedCount:String(p.count)}})),shipments:ledger?.shipments||[],receiptLinks:ledger?.receiptLinks||[],logisticDecisions:[],logisticMutations:ledger?.logisticMutations||[]};
 return {source,purchases,ledgerId:ledgerId(supplierId,key),revision:meta.revision};
}
export async function directStoreOrderView(db:Db,supplierId:string,key:string,session:ClientSession){const loaded=await directStoreOrderSource(db,supplierId,key,session);if(!loaded)return null;const kegIds=loaded.purchases.flatMap(p=>p.receiptIds||[]),kegs=await db.collection('kegs').find({_id:{$in:kegIds}},{session}).toArray(),events=await db.collection('keg_events').find({kegId:{$in:kegIds},type:'receive'},{session}).toArray();return {...logisticsView(loaded.source,loaded.purchases,kegs,events),source:'store'};}
export async function directStoreOrderSources(db:Db,supplierId:string,session:ClientSession){const rows=await db.collection('purchases').find({supplierId,'sourceItem.submissionId':{$exists:false}},{session,projection:{orderRef:1}}).toArray(),keys=[...new Set(rows.map(p=>p.orderRef?.id||String(p._id)))],sources=[];for(const key of keys){const loaded=await directStoreOrderSource(db,supplierId,key,session);if(loaded)sources.push(loaded.source);}return sources;}
export async function readDirectSupplierLogistics(request:Request){try{const who=await supplierActor(request);if(!who)throw new SupplierAuthError('请先登录供应商账号');const key=orderKey(new URL(request.url).searchParams.get('submissionId')),db:Db=await getDb(),session=(await getClient()).startSession();try{const result=await session.withTransaction(async()=>{const result=await directStoreOrderView(db,who.supplierId,key,session);if(!result)throw new SupplierLogisticsError('订单不存在',404);return {...result,supplierDelivery:await directSupplierDeliverySummary(db,who.supplierId,session)};},{readConcern:{level:'snapshot'}});const fresh=await supplierActor(request);if(!fresh||fresh.authSessionId!==who.authSessionId||fresh.accountVersion!==who.accountVersion||fresh.supplierRole!==who.supplierRole)throw new SupplierAuthError('登录或权限已变化');return supplierReply(result);}finally{await session.endSession();}}catch(error){return fail(error);}}
export async function registerDirectSupplierShipment(request:Request){try{
 const who=await supplierActor(request);if(!who)throw new SupplierAuthError('请先登录供应商账号');const input:any=await readSupplierJson(request,30000),key=orderKey(input.submissionId);if(!Number.isSafeInteger(input.version)||input.version<1)throw new SupplierLogisticsError('订单版本不正确');const operationKey=mutationKey(request,who.memberId),fingerprint=hash(input),db:Db=await getDb(),session=(await getClient()).startSession();
 try{const result=await session.withTransaction(async()=>{
  await authorizeSupplierCommit(db,session,who);const loaded=await directStoreOrderSource(db,who.supplierId,key,session);if(!loaded)throw new SupplierLogisticsError('订单不存在',404);const {source,purchases}=loaded;
  const previous=source.logisticMutations.find((row:any)=>row.key===operationKey);if(previous){if(previous.fingerprint!==fingerprint)throw new SupplierLogisticsError('同一请求不能修改已确认发货内容',409);return {...previous.result,reused:true};}
  if(source.version!==input.version)throw new SupplierLogisticsError('门店订单或库存版本已变化，请刷新核对；原输入已保留',409);
  const at=new Date().toISOString();let shipment:any,update:any,message='本批发货已登记；实收、库存和付款保持独立';
  if(input.action==='revise_shipment'){
   if(Object.keys(input).some(k=>!['action','submissionId','version','shipmentId','shippedOn','expectedMinDays','expectedMaxDays','reason'].includes(k))||typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>1000||/[\u0000-\u001f\u007f]/.test(input.reason))throw new SupplierLogisticsError('请明确批次、更正原因及新预计');
   let estimate;try{estimate=checkedEstimate(input.expectedMinDays,input.expectedMaxDays);}catch(error){throw new SupplierLogisticsError((error as Error).message);}
   const shippedOn=deliveryDay(input.shippedOn);if(!shippedOn||shippedOn!==input.shippedOn||shippedOn>day())throw new SupplierLogisticsError('请填写不晚于今天的实际发货日期');
   const index=source.shipments.findIndex((row:any)=>row.id===input.shipmentId);if(index<0)throw new SupplierLogisticsError('发货批次不存在',404);shipment=source.shipments[index];const original=shipment.estimateRevisions?.at(-1)||shipment.originalEstimate,revision={...estimate,shippedOn,at,by:who.memberId,reason:input.reason.trim(),previous:{shippedOn:shipment.shippedOn,minDays:original?.minDays??null,maxDays:original?.maxDays??null}};
   update={$set:{['shipments.'+index+'.shippedOn']:shippedOn,updatedAt:at},$push:{['shipments.'+index+'.estimateRevisions']:revision}};message='本批修订已保存，原实际发货日及预计历史继续保留';
  }else{
   const checked=checkedShipment(input,source,day());for(const file of checked.attachments){const saved=await db.collection('supplier_intake_files').findOne({_id:file.id as any,supplierId:who.supplierId},{session});if(!saved||saved.kind!=='purchase-order'||saved.name!==file.name||saved.size!==file.size||saved.type!==file.type)throw new SupplierLogisticsError('发货凭证不属于本供应商或引用已变化',403);}
   const {expectedMinDays,expectedMaxDays,...facts}=checked;shipment={id:'supplier-shipment-'+randomUUID(),...facts,originalEstimate:{minDays:expectedMinDays,maxDays:expectedMaxDays,shippedOn:checked.shippedOn,at,by:who.memberId},estimateRevisions:[],at,by:who.memberId};
   update={$set:{updatedAt:at},$push:{shipments:shipment}};
   for(const line of checked.items){const p=purchases.find(p=>String(p._id)===line.itemId)!;if(p.logistics==='reserved'&&(p.receiptIds||[]).length<p.count)await db.collection('purchases').updateOne({_id:p._id,supplierId:who.supplierId},{$set:{logistics:'transit',updatedAt:at}},{session});}
  }
  const result={ok:true,shipmentId:shipment.id,message};update.$push.logisticMutations={key:operationKey,fingerprint,result};update.$setOnInsert={supplierId:who.supplierId,orderKey:key,createdAt:at};
  const meta=await db.collection('store_meta').updateOne({_id:'main' as any,revision:loaded.revision},{$inc:{revision:1},$set:{updatedAt:new Date(at)}},{session});if(!meta.matchedCount)throw new SupplierLogisticsError('门店版本已变化，请刷新核对',409);
  await db.collection(DIRECT_LOGISTICS_COLLECTION).updateOne({_id:loaded.ledgerId as any},update,{session,upsert:true});return result;
 },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});observeSupplierServerEvent(who,{module:'supplier',type:'committed',action:'supplier.direct-shipment',businessKey:operationKey},request);return supplierReply(result);}finally{await session.endSession();}
}catch(error){return fail(error);}}
/** Link only existing physical receipts; never receive stock through the logistics endpoint. */
export async function linkDirectInternalReceipts(request:Request){try{
 if(!sameOrigin(request))throw new SupplierLogisticsError('来源不匹配',403);const user=await actor(request);if(!user)return supplierReply({message:'请先登录'},401);const permissions=['purchase.view','supplier.view','purchase.receive','inventory.receive'] as const;requirePermissions(user,permissions);
 const input:any=await readSupplierJson(request,30000),key=orderKey(input.submissionId);if(input.action!=='link_receipts'||Object.keys(input).some(k=>!['action','submissionId','version','revision','purchaseId','shipmentId','kegIds'].includes(k))||!Number.isSafeInteger(input.version)||input.version<1||!Number.isSafeInteger(input.revision)||input.revision<0||typeof input.purchaseId!=='string'||typeof input.shipmentId!=='string'||!Array.isArray(input.kegIds)||!input.kegIds.length||input.kegIds.length>100||input.kegIds.some((id:any)=>typeof id!=='string')||new Set(input.kegIds).size!==input.kegIds.length)throw new SupplierLogisticsError('请选择实际已收货的唯一桶号及合法版本');
 const operationKey=mutationKey(request,user.id),fingerprint=hash(input),db:Db=await getDb(),session=(await getClient()).startSession();try{const result=await session.withTransaction(async()=>{
  const fresh=await authorizeCommit(db,session,user,permissions),purchase=await db.collection('purchases').findOne({_id:input.purchaseId as any},{session});if(!purchase?.supplierId)throw new SupplierLogisticsError('采购明细不存在',404);const loaded=await directStoreOrderSource(db,purchase.supplierId,key,session);if(!loaded||!loaded.purchases.some(p=>String(p._id)===input.purchaseId))throw new SupplierLogisticsError('采购明细不属于本订单',404);
  const prior=loaded.source.logisticMutations.find((row:any)=>row.key===operationKey);if(prior){if(prior.fingerprint!==fingerprint)throw new SupplierLogisticsError('同一请求不能修改已确认关联',409);return {...prior.result,reused:true};}
  if(input.version!==loaded.source.version||input.revision!==loaded.revision)throw new SupplierLogisticsError('订单或库存版本已变化，请刷新核对',409);const batch=loaded.source.shipments.find((s:any)=>s.id===input.shipmentId),line=batch?.items.find((i:any)=>i.itemId===input.purchaseId);if(!line)throw new SupplierLogisticsError('发货批次不属于本款',404);
  const links:SupplierReceiptLink[]=loaded.source.receiptLinks;if(input.kegIds.some((id:string)=>!(purchase.receiptIds||[]).includes(id)))throw new SupplierLogisticsError('只能关联本款已经实际收货的桶号',409);if(input.kegIds.some((id:string)=>links.some(link=>link.kegIds.includes(id))))throw new SupplierLogisticsError('实收桶号已经关联发货，不能重复分配',409);const used=links.filter(link=>link.shipmentId===input.shipmentId&&link.itemId===input.purchaseId).reduce((sum,link)=>sum+link.kegIds.length,0);if(used+input.kegIds.length>line.count)throw new SupplierLogisticsError('关联实收数量超过本批发货数量',409);
  const at=new Date().toISOString(),link={id:'supplier-receipt-link-'+randomUUID(),purchaseId:input.purchaseId,itemId:input.purchaseId,shipmentId:input.shipmentId,kegIds:input.kegIds,at,by:fresh.id},result={ok:true,message:'已关联原实收与发货批次；未新增酒桶或重复收货'};
  const meta=await db.collection('store_meta').updateOne({_id:'main' as any,revision:loaded.revision},{$inc:{revision:1},$set:{updatedAt:new Date(at)}},{session});if(!meta.matchedCount)throw new SupplierLogisticsError('库存版本已变化',409);await db.collection(DIRECT_LOGISTICS_COLLECTION).updateOne({_id:loaded.ledgerId as any},{$push:{receiptLinks:link,logisticMutations:{key:operationKey,fingerprint,result}} as any,$set:{updatedAt:at}},{session});await audit(db,session,fresh,'supplierLogistics.link_receipts',input.submissionId,{purchaseId:input.purchaseId,receiptLinks:link});return result;
 },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});return supplierReply(result);}finally{await session.endSession();}
}catch(error){return fail(error);}}

export async function directSupplierDeliverySummary(db:Db,supplierId:string,session:ClientSession){
 const original=await db.collection('supplier_intake_submissions').find({realm:'supplier',supplierId},{session}).toArray(),direct=await directStoreOrderSources(db,supplierId,session),purchases=await db.collection('purchases').find({supplierId},{session}).toArray(),ids=purchases.flatMap(row=>row.receiptIds||[]),kegs=await db.collection('kegs').find({_id:{$in:ids}},{session}).toArray(),supplier=await db.collection('suppliers').findOne({_id:supplierId as any},{session,projection:{leadMin:1,leadMax:1}});
 return {manualReference:{min:supplier?.leadMin??null,max:supplier?.leadMax??null},...supplierDeliveryAnalysis([...original,...direct],purchases,kegs)};
}

/** Existing stock commands must not rewrite identities or erase quantities already shipped. */
export async function verifyDirectPurchaseEdits(db:Db,session:ClientSession,before:Store,after:Store){
 for(const previous of before.purchases){if(previous.sourceItem?.submissionId)continue;const next=after.purchases.find(p=>p.id===previous.id);if(!next)continue;
  const changed=next.beerId!==previous.beerId||next.supplierId!==previous.supplierId||next.liters!==previous.liters||next.count!==previous.count||next.receiptIds.length!==previous.receiptIds.length;if(!changed)continue;
  const id=ledgerId(previous.supplierId,previous.orderRef?.id||previous.id),ledger=await db.collection(DIRECT_LOGISTICS_COLLECTION).findOne({_id:id as any},{session});if(!ledger)continue;
  const shipped=(ledger.shipments||[]).reduce((sum:number,batch:any)=>sum+batch.items.filter((line:any)=>line.itemId===previous.id).reduce((n:number,line:any)=>n+line.count,0),0);
  if(shipped&&(next.beerId!==previous.beerId||next.supplierId!==previous.supplierId||next.liters!==previous.liters||next.count<shipped))throw new SupplierLogisticsError('本款已有发货事实，不能改写酒款、供应商或规格，也不能将订购数量改为少于已发数量',409);
  await db.collection(DIRECT_LOGISTICS_COLLECTION).updateOne({_id:id as any},{$inc:{receiptAuthorizationFence:1}},{session});
 }
}
