import {createHash} from 'node:crypto';
import type {ClientSession,Db} from 'mongodb';
import {getDb,getClient} from '../scripts/mongo.mjs';
import {actor} from './auth';
import {authorizeCommit,audit,requirePermissions,PermissionError,type AuthorizedActor} from './authorization';
import {supplierActor,authorizeSupplierCommit,readSupplierJson,SupplierAuthError,type SupplierActor} from './supplier-auth';
import {supplierReply,supplierFailure,SupplierIntakeError,prepareSupplierSubmission,persistSupplierSubmission} from './supplier-intake';
import {supplierCatalogReference,catalogProductFields,SUPPLIER_CATALOG_COLLECTION} from './supplier-catalog-store';
import {normalizeSupplierFields,missingSupplierBeerFields,supplierItemIdentity} from './supplier-intake-contract.mjs';
import {PURCHASE_DEMAND_SCHEMA,purchaseDemandDate,purchaseDemandPrice} from './purchase-demands-contract.mjs';

export const PURCHASE_DEMAND_COLLECTION='supplier_purchase_demands';
const readPermissions=['supplier.view','beer.view','purchase.view'] as const;
const writePermissions=[...readPermissions,'purchase.edit'] as const;
const sha=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validId=(value:unknown):value is string=>typeof value==='string'&&/^purchase-demand-[a-f0-9]{64}$/.test(value);
const isObject=(value:unknown):value is Record<string,any>=>!!value&&typeof value==='object'&&!Array.isArray(value);
class RejectedDemandError extends SupplierIntakeError{}
const unknownCommit=(error:any)=>typeof error?.hasErrorLabel==='function'&&error.hasErrorLabel('UnknownTransactionCommitResult')||Array.isArray(error?.errorLabels)&&error.errorLabels.includes('UnknownTransactionCommitResult');
function fail(error:unknown){if(unknownCommit(error))return supplierReply({message:'操作结果待确认，请保留本次请求标识后重试'},503);if(error instanceof RejectedDemandError)return supplierReply({message:error.message,definitiveRejection:true},error.status);return error instanceof PermissionError?supplierReply({message:error.message},403):supplierFailure(error);}
/** Only call after transactional authority and successful-mutation lookup have passed.
 * Driver/commit uncertainty and existing-key conflicts must preserve the retry key. */
async function rejectUncommittedDemand<T>(work:()=>Promise<T>):Promise<T>{
 try{return await work();}catch(error){
  if(error instanceof SupplierIntakeError&&[400,404,409].includes(error.status)&&!error.message.startsWith('同一请求标识')&&!unknownCommit(error))throw new RejectedDemandError(error.message,error.status);
  throw error;
 }
}
function text(value:unknown,label:string,max=2000){if(typeof value!=='string'||value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))throw new SupplierIntakeError(label+'格式无效');return value.normalize('NFC').trim();}
function mutationKey(request:Request){const key=request.headers.get('Idempotency-Key');if(!key||!key.trim()||key.length>120)throw new SupplierIntakeError('请保留本次请求标识后重试');return key;}
async function internal(request:Request,write=false){const user=await actor(request);if(!user)throw new SupplierIntakeError('请先登录主软件',401);requirePermissions(user,write?writePermissions:readPermissions);return user;}
async function supplier(request:Request){const who=await supplierActor(request);if(!who)throw new SupplierAuthError('请先登录供应商账号并完成初始密码修改');return who;}
async function recheckInternal(request:Request,user:AuthorizedActor){const fresh=await internal(request);if(fresh.id!==user.id||fresh.authSessionId!==user.authSessionId||fresh.permissionVersion!==user.permissionVersion||fresh.passwordVersion!==user.passwordVersion)throw new SupplierIntakeError('登录或权限已变化，请重新读取',401);}
async function recheckSupplier(request:Request,who:SupplierActor){const fresh=await supplier(request);if(fresh.authSessionId!==who.authSessionId||fresh.memberId!==who.memberId||fresh.supplierId!==who.supplierId||fresh.accountVersion!==who.accountVersion||fresh.supplierRole!==who.supplierRole)throw new SupplierAuthError('登录或权限已变化，请重新读取');}
async function transaction<T>(work:(db:Db,session:ClientSession)=>Promise<T>){const db:Db=await getDb(),session=(await getClient()).startSession();try{return(await session.withTransaction(()=>work(db,session),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}}))!;}finally{await session.endSession();}}
function view(row:any,source?:any){return {id:String(row._id),number:row.number,version:row.version,status:row.status,supplierId:row.supplierId,supplierName:row.supplierNameSnapshot,createdAt:row.createdAt,updatedAt:row.updatedAt,expectedArrivalDate:row.expectedArrivalDate,notes:row.notes,items:row.items.map((item:any)=>({...item,fields:catalogProductFields(item.fields)})),...(row.reply?{reply:{at:row.reply.at,notes:row.reply.notes,items:row.reply.items.map((item:any)=>({...item,fields:catalogProductFields(item.fields)}))}}:{}),...(row.submissionId?{submissionId:row.submissionId,orderHref:'/orders?supplierOrder='+encodeURIComponent(row.submissionId),...(source?{orderStatus:source.status}:{})}:{})};}

async function list(request:Request,scope?:SupplierActor){
 const params=new URL(request.url).searchParams,allowed=['page','pageSize','status','id',...(scope?[]:['supplierId','q'])];
 if([...params.keys()].some(key=>!allowed.includes(key)||params.getAll(key).length!==1))throw new SupplierIntakeError('查询条件无效');
 const integer=(name:string,fallback:number,max:number)=>{const raw=params.get(name);if(raw===null)return fallback;if(!/^[1-9]\d*$/.test(raw)||Number(raw)>max)throw new SupplierIntakeError('分页条件无效');return Number(raw);};
 const page=integer('page',1,1000000),pageSize=integer('pageSize',20,50),status=params.get('status'),id=params.get('id'),supplierId=scope?.supplierId||params.get('supplierId');
 if(status&&!['sent','replied'].includes(status)||id&&!validId(id)||supplierId&&supplierId.length>200)throw new SupplierIntakeError('查询条件无效');
 const filter:any={...(supplierId?{supplierId}:{}),...(status?{status}:{}),...(id?{_id:id}:{})},q=params.get('q');
 if(q){if(q.length>200)throw new SupplierIntakeError('搜索内容过长');const pattern=q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');filter.$or=[{number:{$regex:pattern,$options:'i'}},{supplierNameSnapshot:{$regex:pattern,$options:'i'}},{'items.fields.beerName':{$regex:pattern,$options:'i'}}];}
 return transaction(async(db,session)=>{
  const collection=db.collection(PURCHASE_DEMAND_COLLECTION),total=await collection.countDocuments(filter,{session}),pages=Math.max(1,Math.ceil(total/pageSize)),currentPage=Math.min(page,pages),rows=await collection.find(filter,{session}).sort({createdAt:-1,_id:-1}).skip((currentPage-1)*pageSize).limit(pageSize).toArray();
  const sources=await db.collection('supplier_intake_submissions').find({_id:{$in:rows.map(row=>row.submissionId).filter(Boolean)},...(scope?{supplierId:scope.supplierId}:{}),realm:'supplier'},{session,projection:{status:1,supplierId:1}}).toArray();
  return {items:rows.map(row=>view(row,sources.find(source=>source._id===row.submissionId&&source.supplierId===row.supplierId))),pagination:{page:currentPage,pageSize,total,pages}};
 });
}
export async function listPurchaseDemands(request:Request){try{const user=await internal(request),result=await list(request);await recheckInternal(request,user);return supplierReply(result);}catch(error){return fail(error);}}
export async function listSupplierDemands(request:Request){try{const who=await supplier(request),result=await list(request,who);await recheckSupplier(request,who);return supplierReply(result);}catch(error){return fail(error);}}

export async function sendPurchaseDemands(request:Request){
 try{
  const user=await internal(request,true),input=await readSupplierJson(request,20000),key=mutationKey(request);
  if(Object.keys(input).some(key=>!['action','items','expectedArrivalDate','notes'].includes(key))||input.action!=='send'||!Array.isArray(input.items)||!input.items.length||input.items.length>20||!purchaseDemandDate(input.expectedArrivalDate))throw new SupplierIntakeError('请核对选品、数量及期望到货日期');
  const notes=text(input.notes,'需求备注'),seen=new Set(),items=input.items.map((item:any,index:number)=>{
   if(!isObject(item)||Object.keys(item).some(key=>!['libraryId','libraryVersion','supplierId','count'].includes(key))||typeof item.libraryId!=='string'||!/^(?:supplier-library-[a-f0-9-]{36}|supplier-library-(?:history|import)-[a-f0-9]{64})$/.test(item.libraryId)||typeof item.supplierId!=='string'||!item.supplierId||item.supplierId.length>200||!Number.isSafeInteger(item.libraryVersion)||item.libraryVersion<1||!Number.isSafeInteger(item.count)||item.count<1||item.count>100||seen.has(item.libraryId))throw new SupplierIntakeError('请选择不重复的供应商酒款，数量须为1—100桶');
   seen.add(item.libraryId);return {id:'demand-item-'+index,libraryId:item.libraryId,libraryVersion:item.libraryVersion,supplierId:item.supplierId,count:item.count};
  }),content={items,expectedArrivalDate:input.expectedArrivalDate,notes},requestKey=sha([user.id,key]),requestFingerprint=sha(content);
  const result=await transaction(async(db,session)=>{
   const fresh=await authorizeCommit(db,session,user,writePermissions),collection=db.collection(PURCHASE_DEMAND_COLLECTION),previous=await collection.find({requestKey},{session}).toArray();
   if(previous.length){if(previous.some(row=>row.requestFingerprint!==requestFingerprint))throw new SupplierIntakeError('同一请求标识不能发送不同需求',409);return {ok:true,reused:true,items:previous.map(row=>view(row))};}
   return rejectUncommittedDemand(async()=>{
   const groups=new Map<string,any[]>(),names=new Map<string,string>(),identities=new Set<string>();
   for(const item of items){
    const master=await db.collection('suppliers').findOne({_id:item.supplierId as any,status:'active'},{session});if(!master)throw new SupplierIntakeError('供应商已停用或不存在，请重新选品',409);
    const product=await supplierCatalogReference(db,item.supplierId,item.libraryId,session);if(!product||product.version!==item.libraryVersion)throw new SupplierIntakeError('酒品库资料或归属已变化，请刷新后重新选品',409);
    if(!product.fields?.beerName)throw new SupplierIntakeError('酒品尚缺酒名，请供应商先补齐资料');
    const identity=supplierItemIdentity(product.fields),scopedIdentity=identity===null?null:JSON.stringify([item.supplierId,identity]);
    if(scopedIdentity!==null){if(identities.has(scopedIdentity))throw new SupplierIntakeError('同一供应商的相同酒款、容量、包装及版本已重复选入，请合并数量后发送');identities.add(scopedIdentity);}
    // A write fence makes concurrent catalog edits and supplier deactivation contend.
    const fenced=await db.collection(SUPPLIER_CATALOG_COLLECTION).updateOne({_id:product._id,supplierId:item.supplierId,version:item.libraryVersion},{$inc:{selectionFence:1}},{session});
    const active=await db.collection('suppliers').updateOne({_id:master._id,status:'active'},{$inc:{authorizationFence:1}},{session});if(!fenced.matchedCount||!active.matchedCount)throw new SupplierIntakeError('供应商或酒品已变化，请刷新后重试',409);
    const {supplierId,...line}=item;groups.set(supplierId,[...(groups.get(supplierId)||[]),{...line,fields:catalogProductFields(product.fields)}]);names.set(supplierId,master.name);
   }
   const now=new Date(),saved=[];
   for(const [supplierId,lines] of groups){const digest=sha([user.id,key,supplierId]),value={_id:('purchase-demand-'+digest) as any,schemaVersion:PURCHASE_DEMAND_SCHEMA,number:'PD-'+now.toISOString().slice(0,10).replaceAll('-','')+'-'+digest.slice(0,8).toUpperCase(),supplierId,supplierNameSnapshot:names.get(supplierId),version:1,status:'sent',createdBy:fresh.id,createdAt:now,updatedAt:now,requestKey,requestFingerprint,expectedArrivalDate:content.expectedArrivalDate,notes,items:lines};await collection.insertOne(value,{session});await audit(db,session,fresh,'purchaseDemand.send',value._id,{supplierId,libraryIds:lines.map(line=>line.libraryId)});saved.push(value);}
   return {ok:true,reused:false,items:saved.map(row=>view(row))};
   });
  });return supplierReply(result);
 }catch(error){return fail(error);}
}

export async function replySupplierDemand(request:Request){
 try{
  const who=await supplier(request),input=await readSupplierJson(request,20000),key=mutationKey(request);
  if(Object.keys(input).some(key=>!['action','id','version','items','notes'].includes(key))||input.action!=='reply'||!validId(input.id)||!Number.isSafeInteger(input.version)||Number(input.version)<1||!Array.isArray(input.items)||!input.items.length||input.items.length>20)throw new SupplierIntakeError('请核对采购需求及回复内容');
  const notes=text(input.notes,'回复备注'),seen=new Set(),items=input.items.map((item:any)=>{
   if(!isObject(item)||Object.keys(item).some(key=>!['id','quotedPrice','availableCount','expectedArrivalDate'].includes(key))||typeof item.id!=='string'||!/^demand-item-\d{1,2}$/.test(item.id)||seen.has(item.id)||!Number.isSafeInteger(item.availableCount)||item.availableCount<0||item.availableCount>100||typeof item.quotedPrice!=='string'||!(item.availableCount>0?purchaseDemandPrice(item.quotedPrice):item.quotedPrice==='')||!purchaseDemandDate(item.expectedArrivalDate))throw new SupplierIntakeError('请填写每款可供数量、有效报价及预计到货日期；无法供货可填0桶');
   seen.add(item.id);return {id:item.id,availableCount:item.availableCount,quotedPrice:item.quotedPrice,expectedArrivalDate:item.expectedArrivalDate};
  }),fingerprint=sha({id:input.id,version:input.version,items,notes}),token=sha([who.supplierId,key]);
  const result=await transaction(async(db,session)=>{
   const fresh=await authorizeSupplierCommit(db,session,who),collection=db.collection(PURCHASE_DEMAND_COLLECTION),demand=await collection.findOne({_id:input.id as any,supplierId:fresh.supplierId},{session});
   if(!demand)throw new SupplierIntakeError('采购需求不存在',404);
   if(demand.replyMutation?.key===token){if(demand.replyMutation.fingerprint!==fingerprint)throw new SupplierIntakeError('同一请求标识不能回复不同内容',409);return {ok:true,reused:true,item:view(demand)};}
   return rejectUncommittedDemand(async()=>{
   if(demand.version!==input.version||demand.status!=='sent')throw new SupplierIntakeError('采购需求已回复或版本已变化，请重新读取',409);
   if(items.length!==demand.items.length)throw new SupplierIntakeError('请逐款回复本次需求');
   const replies:any[]=[],submissionItems:any[]=[];
   for(const requested of demand.items){
    const response=items.find(item=>item.id===requested.id);if(!response||response.availableCount>requested.count)throw new SupplierIntakeError('可供数量不能超过本次需求，且须逐款回复');
    const product=await supplierCatalogReference(db,fresh.supplierId,requested.libraryId,session);
    if(!product)throw new SupplierIntakeError('本供应商酒品资料已不可用，请联系门店重新选品',409);
    const productFields=catalogProductFields(product.fields);
    if(response.availableCount>0){
     for(const identity of ['beerName','brewery','liters','packageSpec','productVersion'])if(String(productFields[identity]||'')!==String(requested.fields[identity]||''))throw new SupplierIntakeError('酒款名称、版本或规格已变化，请联系门店重新选品',409);
     const fields=normalizeSupplierFields({...product.fields,supplierName:fresh.name,quotedPrice:response.quotedPrice,orderedCount:String(response.availableCount),expectedArrivalDate:response.expectedArrivalDate,attachments:[]});
     const missing=missingSupplierBeerFields(fields);if(missing.length)throw new SupplierIntakeError('请先在本供应商酒品库补齐 '+fields.beerName+' 的必填资料，再刷新需求回复');
     // Demand replies carry catalog text only; private images remain under the original consent flow.
     submissionItems.push({fields,libraryId:requested.libraryId,libraryVersion:product.version,materialPermissionConfirmed:false});
     const fenced=await db.collection(SUPPLIER_CATALOG_COLLECTION).updateOne({_id:product._id,supplierId:fresh.supplierId,version:product.version},{$inc:{selectionFence:1}},{session});if(!fenced.matchedCount)throw new SupplierIntakeError('酒品资料已变化，请刷新重试',409);
    }
    replies.push({...response,libraryVersion:product.version,fields:productFields});
   }
   let submissionId:string|undefined;
   if(submissionItems.length){const prepared=prepareSupplierSubmission(fresh,{items:submissionItems,documentIds:[],documentNumber:demand.number},'demand-response-'+sha(String(demand._id)));const source=await persistSupplierSubmission(db,session,fresh,prepared);submissionId=String(source._id);await db.collection('supplier_intake_submissions').updateOne({_id:source._id,supplierId:fresh.supplierId},{$set:{purchaseDemandId:demand._id}},{session});}
   const now=new Date(),reply={by:fresh.memberId,at:now,notes,items:replies},changed=await collection.updateOne({_id:demand._id,supplierId:fresh.supplierId,version:input.version,status:'sent'},{$set:{reply,status:'replied',updatedAt:now,replyMutation:{key:token,fingerprint},...(submissionId?{submissionId}:{})},$inc:{version:1}},{session});if(!changed.matchedCount)throw new SupplierIntakeError('采购需求版本已变化，请重新读取',409);
   return {ok:true,reused:false,item:view({...demand,reply,status:'replied',version:demand.version+1,updatedAt:now,...(submissionId?{submissionId}:{})})};
   });
  });return supplierReply(result);
 }catch(error){return fail(error);}
}
