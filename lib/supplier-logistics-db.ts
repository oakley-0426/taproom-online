import {observeSupplierServerEvent} from './operations-observation-db';
import {isDirectStoreOrder,verifyDirectPurchaseEdits,directStoreOrderSource,directStoreOrderSources,directSupplierDeliverySummary} from './supplier-direct-logistics';
import {checkedEstimate,deliveryDay,supplierDeliveryAnalysis} from './supplier-delivery';
import {createHash,randomUUID} from 'node:crypto';
import type {Db,ClientSession} from 'mongodb';
import {getClient,getDb} from '../scripts/mongo.mjs';
import {actor,sameOrigin} from './auth';
import {can} from './permissions';
import {syncSupplierLogisticCorrections} from './supplier-settlement-db';
import type {Store} from './domain';
import {supplierActor,authorizeSupplierCommit,readSupplierJson,SupplierAuthError} from './supplier-auth';
import {requirePermissions,authorizeCommit,audit,PermissionError} from './authorization';
import {supplierReply,supplierFailure} from './supplier-intake';
import {checkedShipment,logisticsView,supplierLogisticItemId,canceledLogisticCount,shipmentCount,SupplierLogisticsError,type SupplierReceiptLink} from './supplier-logistics';
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail=(error:unknown)=>error instanceof SupplierLogisticsError?supplierReply({message:error.message},error.status):error instanceof PermissionError?supplierReply({message:error.message},403):supplierFailure(error);
const readPermissions=['purchase.view','supplier.view'] as const;
const day=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
function ref(input:any){if(typeof input.submissionId!=='string'||!/^supplier-submission-[a-f0-9-]{36}$/.test(input.submissionId)||!Number.isSafeInteger(input.version)||input.version<1)throw new SupplierLogisticsError('订单引用或版本不正确');}
function requestKey(request:Request){const key=request.headers.get('Idempotency-Key');if(!key||key.length>120)throw new SupplierLogisticsError('请保留本次操作请求标识');return key;}
async function loadSource(db:Db,request:Request,supplierId?:string,session?:ClientSession){
 const url=new URL(request.url),submissionId=url.searchParams.get('submissionId'),purchaseId=url.searchParams.get('purchaseId');
 if(isDirectStoreOrder(submissionId)){
  const key=submissionId.slice('store-order-'.length);if(!key||key.length>200)throw new SupplierLogisticsError('订单引用不正确');
  let supplier=supplierId;if(!supplier){const rows=await db.collection('purchases').find(purchaseId?{_id:purchaseId as any}:{$or:[{'orderRef.id':key},{_id:key as any,'orderRef.id':{$exists:false}}]},{session,projection:{supplierId:1}}).toArray(),ids=[...new Set(rows.map(row=>row.supplierId))];if(ids.length!==1)throw new SupplierLogisticsError('请通过明确采购明细核对所属供应商',409);supplier=ids[0];}
  return (await directStoreOrderSource(db,supplier!,key,session))?.source||null;
 }
 if(submissionId&&!/^supplier-submission-[a-f0-9-]{36}$/.test(submissionId)||!submissionId&&(!purchaseId||purchaseId.length>180))throw new SupplierLogisticsError('请提供订单或采购明细引用');
 const source=await db.collection('supplier_intake_submissions').findOne({realm:'supplier',...(supplierId?{supplierId}:{}),...(submissionId?{_id:submissionId as any}:{'items.purchaseId':purchaseId})},{session});
 if(source||!purchaseId)return source;
 const purchase=await db.collection('purchases').findOne({_id:purchaseId as any,...(supplierId?{supplierId}:{})},{session});return purchase?.supplierId?(await directStoreOrderSource(db,purchase.supplierId,purchase.orderRef?.id||String(purchase._id),session))?.source||null:null;
}
async function view(db:Db,source:any,session:ClientSession){const purchaseIds=source.items.map((item:any)=>item.purchaseId).filter(Boolean),purchases=await db.collection('purchases').find({_id:{$in:purchaseIds}},{session}).toArray(),kegIds=purchases.flatMap(purchase=>purchase.receiptIds||[]),kegs=await db.collection('kegs').find({_id:{$in:kegIds}},{session}).toArray(),events=await db.collection('keg_events').find({kegId:{$in:kegIds},type:'receive'},{session}).toArray();return logisticsView(source,purchases,kegs,events);}
export async function readSupplierLogistics(request:Request){try{const who=await supplierActor(request);if(!who)throw new SupplierAuthError('请先登录供应商账号');const db:Db=await getDb(),session=(await getClient()).startSession();try{const result=await session.withTransaction(async()=>{const source=await loadSource(db,request,who.supplierId,session);if(!source)throw new SupplierLogisticsError('订单不存在',404);return {...await view(db,source,session),supplierDelivery:await fullDeliveryAnalysis(db,who.supplierId,session)};},{readConcern:{level:'snapshot'}});const fresh=await supplierActor(request);if(!fresh||fresh.authSessionId!==who.authSessionId||fresh.accountVersion!==who.accountVersion)throw new SupplierAuthError('登录或权限已变化');return supplierReply(result);}finally{await session.endSession();}}catch(error){return fail(error);}}
export async function registerSupplierShipment(request:Request){
 try{
  const who=await supplierActor(request);if(!who)throw new SupplierAuthError('请先登录供应商账号');
  const input:any=await readSupplierJson(request,30000);ref(input);
  if(input.action==='revise_shipment')return await reviseSupplierShipment(request,input,who);
  const key=hash([who.memberId,requestKey(request)]),fingerprint=hash(input),db:Db=await getDb(),session=(await getClient()).startSession();
  try{
   const result=await session.withTransaction(async()=>{
    await authorizeSupplierCommit(db,session,who);
    const source=await db.collection('supplier_intake_submissions').findOne({_id:input.submissionId,supplierId:who.supplierId,realm:'supplier'},{session});
    if(!source)throw new SupplierLogisticsError('订单不存在',404);
    const prior=(source.logisticMutations||[]).find((row:any)=>row.key===key);
    if(prior){if(prior.fingerprint!==fingerprint)throw new SupplierLogisticsError('同一请求不能提交不同发货内容',409);return {...prior.result,reused:true};}
    if(source.version!==input.version)throw new SupplierLogisticsError('订单版本已变化，请刷新核对',409);
    const checked=checkedShipment(input,source,day()),purchases=[];
    for(const line of checked.items){
     const item=source.items.find((_:any,index:number)=>supplierLogisticItemId(source,index)===line.itemId),purchase=await db.collection('purchases').findOne({_id:item.purchaseId,supplierId:who.supplierId},{session});
     if(!purchase||line.count>purchase.count-shipmentCount(source,line.itemId)-canceledLogisticCount(source,item.purchaseId))throw new SupplierLogisticsError('已确认采购或剩余发货数量已变化，请重新核对',409);
     purchases.push(purchase);
    }
    for(const file of checked.attachments){
     const stored=await db.collection('supplier_intake_files').findOne({_id:file.id as any,supplierId:who.supplierId},{session});
     if(!stored||stored.name!==file.name||stored.size!==file.size||stored.type!==file.type)throw new SupplierLogisticsError('发货凭证不存在或不属于本供应商',403);
    }
    const at=new Date().toISOString(),{expectedMinDays,expectedMaxDays,...facts}=checked,shipment={id:'supplier-shipment-'+randomUUID(),...facts,originalEstimate:{minDays:expectedMinDays,maxDays:expectedMaxDays,shippedOn:checked.shippedOn,at,by:who.memberId},estimateRevisions:[],at,by:who.memberId},result={ok:true,shipmentId:shipment.id,message:'本批发货已登记；实际收货、库存和付款保持各自独立记录'};
    const changed=await db.collection('supplier_intake_submissions').updateOne({_id:source._id,version:input.version},{$inc:{version:1},$set:{updatedAt:new Date(at)},$push:{shipments:shipment,logisticMutations:{key,fingerprint,result}}} as any,{session});
    if(!changed.matchedCount)throw new SupplierLogisticsError('订单版本已变化，请重试原操作',409);
    // The purchase label is shared by every store entry point. Commit it with
    // the shipment and revision fence so a stale whole-store write cannot undo it.
    // A late shipment record never reverses an already completed actual receipt.
    for(const purchase of purchases)if(purchase.logistics==='reserved'&&purchase.receiptIds.length<purchase.count){
     await db.collection('purchases').updateOne({_id:purchase._id,supplierId:who.supplierId},{$set:{logistics:'transit',updatedAt:at}},{session});
    }
    const meta=await db.collection('store_meta').updateOne({_id:'main' as any},{$inc:{revision:1},$set:{updatedAt:new Date(at)}},{session});
    if(!meta.matchedCount)throw new SupplierLogisticsError('门店采购状态暂不可用，请稍后重试原发货',409);
    return result;
   },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
   observeSupplierServerEvent(who,{module:'supplier',type:'committed',action:'supplier.shipment',entity:{type:'order',id:input.submissionId},businessKey:key},request);
   return supplierReply(result);
  }finally{await session.endSession();}
 }catch(error){return fail(error);}
}
export async function readInternalLogistics(request:Request){try{const user=await actor(request);if(!user)return supplierReply({message:'请先登录'},401);requirePermissions(user,readPermissions);const db:Db=await getDb(),session=(await getClient()).startSession();try{const result=await session.withTransaction(async()=>{const source=await loadSource(db,request,undefined,session);if(!source)return {available:false};const meta=await db.collection('store_meta').findOne({_id:'main' as any},{session});return {...await view(db,source,session),revision:meta?.revision,available:true};},{readConcern:{level:'snapshot'}});const fresh=await actor(request);if(!fresh||fresh.authSessionId!==user.authSessionId)return supplierReply({message:'登录已变化'},401);requirePermissions(fresh,readPermissions);return supplierReply({...result,canCorrectArrival:can(fresh,'inventory.dates'),canLinkReceipts:can(fresh,'purchase.receive')&&can(fresh,'inventory.receive'),canDecideShortage:can(fresh,'purchase.edit')&&!isDirectStoreOrder((result as any).submissionId)});}finally{await session.endSession();}}catch(error){return fail(error);}}
export async function mutateInternalLogistics(request:Request){try{if(!sameOrigin(request))throw new SupplierLogisticsError('来源不匹配',403);const user=await actor(request);if(!user)return supplierReply({message:'请先登录'},401);const input:any=await readSupplierJson(request,30000);ref(input);if(!['link_receipts','decide_shortage'].includes(input.action)||Object.keys(input).some(k=>!['action','submissionId','version','revision','purchaseId','shipmentId','kegIds','decision','cancelCount','shortageCount','reason'].includes(k))||!Number.isSafeInteger(input.revision)||input.revision<0||typeof input.purchaseId!=='string')throw new SupplierLogisticsError('物流核对参数不正确');const needed=input.action==='link_receipts'?[...readPermissions,'purchase.receive','inventory.receive'] as const:[...readPermissions,'purchase.edit'] as const;requirePermissions(user,needed);const key=hash([user.id,requestKey(request)]),fingerprint=hash(input),db:Db=await getDb(),session=(await getClient()).startSession();try{const result=await session.withTransaction(async()=>{const fresh=await authorizeCommit(db,session,user,needed),source=await db.collection('supplier_intake_submissions').findOne({_id:input.submissionId,realm:'supplier'},{session});if(!source)throw new SupplierLogisticsError('订单不存在',404);const prior=(source.logisticMutations||[]).find((row:any)=>row.key===key);if(prior){if(prior.fingerprint!==fingerprint)throw new SupplierLogisticsError('同一请求不能修改已确认内容',409);return {...prior.result,reused:true};}if(source.version!==input.version)throw new SupplierLogisticsError('订单版本已变化，请刷新核对',409);const meta=await db.collection('store_meta').findOneAndUpdate({_id:'main' as any,revision:input.revision},{$inc:{logisticsFence:1}},{session,returnDocument:'after'});if(!meta)throw new SupplierLogisticsError('库存版本已变化，请刷新核对',409);const purchase=await db.collection('purchases').findOne({_id:input.purchaseId,supplierId:source.supplierId},{session}),index=source.items.findIndex((item:any)=>item.purchaseId===input.purchaseId);if(!purchase||index<0)throw new SupplierLogisticsError('采购明细不属于本订单',404);const itemId=supplierLogisticItemId(source,index),at=new Date().toISOString();let pushed:any,result:any;
 if(input.action==='link_receipts'){if(typeof input.shipmentId!=='string'||!Array.isArray(input.kegIds)||!input.kegIds.length||input.kegIds.length>100||input.kegIds.some((id:any)=>typeof id!=='string'||!purchase.receiptIds.includes(id))||new Set(input.kegIds).size!==input.kegIds.length)throw new SupplierLogisticsError('请选择本款已实际收货的唯一桶号');const shipment=(source.shipments||[]).find((batch:any)=>batch.id===input.shipmentId),line=shipment?.items.find((line:any)=>line.itemId===itemId);if(!line)throw new SupplierLogisticsError('发货批次不属于本款',404);const links:SupplierReceiptLink[]=source.receiptLinks||[];if(input.kegIds.some((id:string)=>links.some(link=>link.kegIds.includes(id))))throw new SupplierLogisticsError('所选实收酒桶已关联发货，不能重复分配',409);const used=links.filter(link=>link.shipmentId===input.shipmentId&&link.itemId===itemId).reduce((sum,link)=>sum+link.kegIds.length,0);if(used+input.kegIds.length>line.count)throw new SupplierLogisticsError('关联实收数量超过本批本款发货数量',409);const link={id:'supplier-receipt-link-'+randomUUID(),purchaseId:input.purchaseId,itemId,shipmentId:input.shipmentId,kegIds:input.kegIds,at,by:fresh.id};pushed={receiptLinks:link};result={ok:true,message:'已关联原实收与发货批次；未新增酒桶或重复收货'};
 }else{const remaining=purchase.count-purchase.receiptIds.length-canceledLogisticCount(source,input.purchaseId);if(!['await_reship','cancel'].includes(input.decision)||typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>1000||/[\u0000-\u001f\u007f]/.test(input.reason)||!Number.isSafeInteger(input.shortageCount)||input.shortageCount<1||input.shortageCount>remaining||!Number.isSafeInteger(input.cancelCount)||input.cancelCount!==(input.decision==='cancel'?input.shortageCount:0))throw new SupplierLogisticsError('请核对未收数量，明确选择等待补发或取消，并填写处理原因');const decision={id:'supplier-logistic-decision-'+randomUUID(),purchaseId:input.purchaseId,itemId,decision:input.decision,cancelCount:input.cancelCount,shortageCount:input.shortageCount,reason:input.reason.trim(),at,by:fresh.id};pushed={logisticDecisions:decision};result={ok:true,message:input.decision==='cancel'?'已保留取消短缺数量的更正记录；结算据此核对差额，已付款须继续办理退款或抵扣事实':'已记录等待补发，原订单应付保留'};}
 const change=await db.collection('supplier_intake_submissions').updateOne({_id:source._id,version:input.version},{$inc:{version:1},$set:{updatedAt:new Date()},$push:{...pushed,logisticMutations:{key,fingerprint,result}}} as any,{session});if(!change.matchedCount)throw new SupplierLogisticsError('订单版本已变化',409);if(input.action==='decide_shortage')await syncSupplierLogisticCorrections(db,session,input.submissionId);await audit(db,session,fresh,'supplierLogistics.'+input.action,input.submissionId,{purchaseId:input.purchaseId,...pushed});return result;},{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});return supplierReply(result);}finally{await session.endSession();}}catch(error){return fail(error);}}

/** Called inside the original stock transaction by both assistant and standalone receipt commands. */
export async function verifySupplierReceiptLimits(db:Db,session:ClientSession,before:Store,after:Store){
 await verifyDirectPurchaseEdits(db,session,before,after);
 for(const purchase of after.purchases){const previous=before.purchases.find(row=>row.id===purchase.id);if(!previous||purchase.receiptIds.length<=previous.receiptIds.length)continue;
  const source=await db.collection('supplier_intake_submissions').findOne({realm:'supplier',supplierId:purchase.supplierId,'items.purchaseId':purchase.id},{session});if(!source)continue;
  const canceled=canceledLogisticCount(source,purchase.id);if(purchase.receiptIds.length>purchase.count-canceled)throw new SupplierLogisticsError('本次实收超过订单扣除已明确取消数量后的待收范围，请核对差异处理记录',409);
  // Supplier/order writers contend with the same source; no logistics fact is inferred from receipt.
  await db.collection('supplier_intake_submissions').updateOne({_id:source._id,version:source.version},{$inc:{receiptAuthorizationFence:1}},{session});
 }
}

/** Versioned amendments never overwrite the first promise, even when actual shipping is corrected. */
async function reviseSupplierShipment(request:Request,input:any,who:any){
 if(Object.keys(input).some(key=>!['action','submissionId','version','shipmentId','shippedOn','expectedMinDays','expectedMaxDays','reason'].includes(key))||typeof input.shipmentId!=='string'||typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>1000||/[\u0000-\u001f\u007f]/.test(input.reason))throw new SupplierLogisticsError('请明确批次、更正原因及新预计');
 let estimate;try{estimate=checkedEstimate(input.expectedMinDays,input.expectedMaxDays);}catch(error){throw new SupplierLogisticsError((error as Error).message);}
 const shippedOn=deliveryDay(input.shippedOn);if(!shippedOn||shippedOn!==input.shippedOn||shippedOn>day())throw new SupplierLogisticsError('请填写不晚于今天的实际发货日期');
 const db:Db=await getDb(),session=(await getClient()).startSession(),key=hash([who.memberId,requestKey(request)]),fingerprint=hash(input);
 try{const result=await session.withTransaction(async()=>{
  await authorizeSupplierCommit(db,session,who);
  const source=await db.collection('supplier_intake_submissions').findOne({_id:input.submissionId,supplierId:who.supplierId,realm:'supplier'},{session});if(!source)throw new SupplierLogisticsError('订单不存在',404);
  const prior=(source.logisticMutations||[]).find((row:any)=>row.key===key);if(prior){if(prior.fingerprint!==fingerprint)throw new SupplierLogisticsError('同一请求不能修改已确认内容',409);return {...prior.result,reused:true};}
  if(source.version!==input.version)throw new SupplierLogisticsError('订单版本已变化，请刷新核对；输入已保留',409);
  const index=(source.shipments||[]).findIndex((row:any)=>row.id===input.shipmentId);if(index<0)throw new SupplierLogisticsError('发货批次不存在',404);
  const batch=source.shipments[index],at=new Date().toISOString(),previous=batch.estimateRevisions?.at(-1)||batch.originalEstimate,revision={...estimate,shippedOn,at,by:who.memberId,reason:input.reason.trim(),previous:{shippedOn:batch.shippedOn,minDays:previous?.minDays??null,maxDays:previous?.maxDays??null}},result={ok:true,message:'已保存本次修订；原预计及原实际发货日快照继续保留'};
  const changed=await db.collection('supplier_intake_submissions').updateOne({_id:source._id,version:input.version},{$inc:{version:1},$set:{['shipments.'+index+'.shippedOn']:shippedOn,updatedAt:new Date(at)},$push:{['shipments.'+index+'.estimateRevisions']:revision,logisticMutations:{key,fingerprint,result}}} as any,{session});if(!changed.matchedCount)throw new SupplierLogisticsError('订单版本已变化',409);
  await db.collection('store_meta').updateOne({_id:'main' as any},{$inc:{revision:1},$set:{updatedAt:new Date(at)}},{session});return result;
 },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});return supplierReply(result);}finally{await session.endSession();}
}
/** Whole supplier history, unlike the paged order-history endpoint. No cost/contact payload is returned. */
export async function readInternalDelivery(request:Request){try{
 const user=await actor(request);if(!user)return supplierReply({message:'请先登录'},401);requirePermissions(user,readPermissions);
 const supplierId=new URL(request.url).searchParams.get('supplierId');if(!supplierId||supplierId.length>200)throw new SupplierLogisticsError('请提供供应商编号');
 const db:Db=await getDb(),session=(await getClient()).startSession();try{const result=await session.withTransaction(async()=>{
  const supplier=await db.collection('suppliers').findOne({_id:supplierId as any},{session,projection:{name:1,leadMin:1,leadMax:1}});if(!supplier)throw new SupplierLogisticsError('供应商不存在',404);
  const sources=await db.collection('supplier_intake_submissions').find({realm:'supplier',supplierId},{session}).toArray(),purchases=await db.collection('purchases').find({supplierId},{session}).toArray(),kegIds=purchases.flatMap(row=>row.receiptIds||[]),kegs=await db.collection('kegs').find({_id:{$in:kegIds}},{session}).toArray();
  return {supplierId,name:supplier.name,manualReference:{min:supplier.leadMin??null,max:supplier.leadMax??null},...supplierDeliveryAnalysis([...sources,...await directStoreOrderSources(db,supplierId,session)],purchases,kegs)};
 },{readConcern:{level:'snapshot'}});const fresh=await actor(request);if(!fresh||fresh.authSessionId!==user.authSessionId)throw new PermissionError('登录已变化');requirePermissions(fresh,readPermissions);return supplierReply(result);}finally{await session.endSession();}
 }catch(error){return fail(error);}}

async function fullDeliveryAnalysis(db:Db,supplierId:string,session:ClientSession){return directSupplierDeliverySummary(db,supplierId,session);}
