import {observeSupplierServerEvent} from './operations-observation-db';
import {reserveProviderWork,ProviderBudgetError} from './provider-budget';
import {supplierSourceIdentityMatches} from './supplier-source-identity';
import {supplierOrderCompletion} from './supplier-order-completion';
import type {Settlement} from './supplier-settlement';
import {createHash,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import type {ClientSession,Db} from 'mongodb';
import {getDb,getClient} from '../scripts/mongo.mjs';
import {supplierActor,authorizeSupplierCommit,readSupplierJson,reserveSupplierAttempt,SupplierAuthError,type SupplierActor} from './supplier-auth';
import {normalizeSupplierFields,validateSupplierFields,validateSupplierOrderFields,duplicateSupplierItems,validateOrderMaterialPermission} from './supplier-intake-contract.mjs';
import {validatePurchaseImportImage,PURCHASE_IMPORT_IMAGE_LIMIT,PurchaseImportError,recognizePurchaseImport} from './purchase-import-db';
import {recognizeSystemAssistantImage,systemAssistantMediaStatus,SystemAssistantModelError} from './system-assistant-tencent';
import {normalizeTencentImageData} from './tap-control-tencent-tokenhub';
import {parsePurchaseDocumentDraft,purchaseDocumentSummary} from './purchase-document';
import {purchaseDocumentImport} from './purchase-document-import';
import {reserveTapRecognitionRequest,TapRecognitionRequestError} from './tap-control-tencent-runtime';
import {logisticsView} from './supplier-logistics';
import {supplierOrderConfirmationNotifications,supplierOrderPaymentStatus} from './supplier-order-status';
import type {Purchase} from './procurement';

export const supplierReply=(data:unknown,status=200,headers:Record<string,string>={})=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',...headers}});
export class SupplierIntakeError extends Error{constructor(message:string,public status=400){super(message);}}
export class SupplierFileReferenceError extends SupplierIntakeError{constructor(message:string,status:number,public fileId:unknown,public fileKind?:string,public code='supplier_file_unavailable'){super(message,status);}}
export function supplierFailure(error:unknown){
 if(error instanceof SupplierFileReferenceError)return supplierReply({message:error.message,fileId:error.fileId,fileKind:error.fileKind,code:error.code},error.status);
 if(error instanceof SupplierAuthError||error instanceof SupplierIntakeError||error instanceof PurchaseImportError||error instanceof SystemAssistantModelError||error instanceof TapRecognitionRequestError||error instanceof ProviderBudgetError)return supplierReply({message:error.message},error.status);
 if(error instanceof Error&&error.name==='AbortError')return supplierReply({message:'操作已取消，资料未登记为订单'},499);
 return supplierReply({message:'操作暂未完成，请保留当前内容后重试'},503);
}
const sha=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const validFileId=(value:unknown):value is string=>typeof value==='string'&&/^supplier-file-[a-f0-9]{64}$/.test(value);
const fileView=(f:any)=>({id:f._id,name:f.name,type:f.type,size:f.size,url:'/api/supplier/uploads/'+f._id,kind:f.kind});
const receipt=(s:any)=>({receiptId:s._id,createdAt:s.createdAt.toISOString(),status:s.status,version:s.version,submissions:s.items.map((item:any,index:number)=>({index,id:item.id||String(index),status:item.status||'pending',fields:item.fields,libraryId:item.libraryId,libraryVersion:item.libraryVersion}))});
async function identity(request:Request){const who=await supplierActor(request);if(!who)throw new SupplierAuthError('请登录供应商账号并完成初始密码修改',401);return who;}
async function supplierTransaction<T>(who:SupplierActor,work:(db:Db,session:ClientSession)=>Promise<T>){
 const db:Db=await getDb(),session=(await getClient()).startSession();
 try{return(await session.withTransaction(async()=>{await authorizeSupplierCommit(db,session,who);return work(db,session);},{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}}))!;}finally{await session.endSession();}
}
async function ownedFile(db:Db,id:unknown,who:SupplierActor,session?:ClientSession){
 if(!validFileId(id))throw new SupplierFileReferenceError('文件不存在或当前账号不可读取，请重新上传或解除本次关联',404,id);
 const file=await db.collection('supplier_intake_files').findOne({_id:id as any,supplierId:who.supplierId},{session});if(!file)throw new SupplierFileReferenceError('文件不存在或当前账号不可读取，请重新上传或解除本次关联',404,id);return file;
}
export async function supplierUpload(request:Request){
 try{
  const who=await identity(request),input=await readSupplierJson(request,Math.ceil(8*1024*1024/3)*4+4096);
  if(Object.keys(input).some(k=>!['kind','name','type','dataBase64'].includes(k))||!['purchase-order','product-image'].includes(input.kind as string)||typeof input.name!=='string'||!input.name.trim()||input.name.length>240||/[\u0000-\u001f\u007f/\\]/.test(input.name)||!['image/png','image/jpeg','image/webp'].includes(input.type as string)||typeof input.dataBase64!=='string')throw new SupplierIntakeError('请选择有效的静态JPG、PNG或WebP图片');
  const bytes=Buffer.from(input.dataBase64,'base64'),limit=input.kind==='purchase-order'?PURCHASE_IMPORT_IMAGE_LIMIT:8*1024*1024;
  if(bytes.length<1||bytes.length>limit||bytes.toString('base64')!==input.dataBase64)throw new SupplierIntakeError(input.kind==='purchase-order'?'订购单图片需在5MiB以内':'产品图需在8MiB以内',413);
  const db:Db=await getDb();await reserveSupplierAttempt(db,'supplier:upload:'+sha(who.supplierId),{limit:100,windowMs:3600000});
  if(input.kind==='purchase-order')await validatePurchaseImportImage(new File([new Uint8Array(bytes)],input.name,{type:input.type as string}));
  else{
   try{const image=sharp(bytes,{limitInputPixels:40000000,animated:true,failOn:'warning'}),meta=await image.metadata();if(meta.format!==({'image/png':'png','image/jpeg':'jpeg','image/webp':'webp'} as any)[input.type as string]||!meta.width||!meta.height||(meta.pages||1)!==1)throw Error();await image.raw().toBuffer();}catch{throw new SupplierIntakeError('产品图格式不符、损坏、过大或包含动画');}
  }
  const digest=sha(bytes),id='supplier-file-'+sha(who.supplierId+':'+input.kind+':'+digest);
  const saved=await supplierTransaction(who,async(tx,session)=>{
   const previous=await tx.collection('supplier_intake_files').findOne({_id:id as any,supplierId:who.supplierId},{session});if(previous){if(previous.supplierId!==who.supplierId||previous.sha256!==digest)throw new SupplierIntakeError('文件引用冲突',409);return previous;}
   const value={_id:id as any,supplierId:who.supplierId,kind:input.kind,name:input.name,type:input.type,size:bytes.length,sha256:digest,dataBase64:input.dataBase64,createdAt:new Date(),createdBy:who.supplierId,uploadedBy:who.memberId};
   await tx.collection('supplier_intake_files').insertOne(value,{session});return value;
  });
  return supplierReply({ok:true,file:fileView(saved)});
 }catch(error){return supplierFailure(error);}
}
export async function supplierFile(request:Request,id:string){
 try{const who=await identity(request),db:Db=await getDb(),file=await ownedFile(db,id,who);const fresh=await identity(request);if(fresh.authSessionId!==who.authSessionId)throw new SupplierAuthError('登录已变化，请重试');const bytes=Buffer.from(file.dataBase64,'base64');if(bytes.length!==file.size||sha(bytes)!==file.sha256)throw new SupplierFileReferenceError('附件完整性校验失败，请重新上传',409,id,file.kind,'supplier_file_integrity');const params=new URL(request.url).searchParams;if(params.get('metadata')==='1'){const kind=params.get('kind');if(kind&&file.kind!==kind)throw new SupplierFileReferenceError('附件类型与当前用途不符，请重新上传对应的原单或酒标',409,id,kind,'supplier_file_kind');return supplierReply({file:fileView(file)});}return new Response(bytes,{headers:{'Content-Type':file.type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':"inline; filename*=UTF-8''"+encodeURIComponent(file.name),'Content-Security-Policy':"default-src 'none'; sandbox"}});}catch(error){return supplierFailure(error);}
}
type RecognitionDependencies={recognize?:typeof recognizeSystemAssistantImage;recognitionTimeoutMs?:number};
/** Exactly the same provider, prompt, parser and candidate mapping as the internal image entries. */
export function createSupplierRecognitionHandler(dependencies:RecognitionDependencies={}){
 return async function POST(request:Request){
  let release:(()=>void)|undefined,releaseBudget:(()=>Promise<void>)|undefined;
  try{
   const who=await identity(request),input=await readSupplierJson(request,1000);if(Object.keys(input).length!==1||!validFileId(input.fileId))throw new SupplierIntakeError('请选择已上传的订购单');
   const db:Db=await getDb(),file=await ownedFile(db,input.fileId,who);if(file.kind!=='purchase-order')throw new SupplierFileReferenceError('此附件不是订购原单，请重新上传原单图片',400,file._id,'purchase-order','supplier_file_kind');
   await reserveSupplierAttempt(db,'supplier:recognize:'+sha(who.supplierId),{limit:20,windowMs:3600000});
   if(!dependencies.recognize&&!systemAssistantMediaStatus().image)throw new SupplierIntakeError('门店图片识别暂未启用，原单已保留；可先手工填写，稍后由门店核对',503);
   release=reserveTapRecognitionRequest('supplier:'+sha(who.supplierId),randomUUID());
   releaseBudget=await reserveProviderWork(request,'supplier:'+who.supplierId);
   const image={data:Buffer.from(file.dataBase64,'base64'),mimeType:file.type};if(image.data.length!==file.size||sha(image.data)!==file.sha256)throw new SupplierIntakeError('原单完整性校验失败',409);
   await normalizeTencentImageData(image,{signal:request.signal});request.signal.throwIfAborted();
   const result=await recognizePurchaseImport(image,request,dependencies);request.signal.throwIfAborted();
   const document=result.purchaseDocument,purchaseDocument=parsePurchaseDocumentDraft({...document,rows:document.rows.map(({id,...row})=>row)}),mapped=purchaseDocumentImport(purchaseDocument);
   const recognition={purchaseDocument,text:purchaseDocumentSummary(purchaseDocument),reviewSource:'structured_candidate' as const,recognizedAt:new Date()};
   await supplierTransaction(who,async(tx,session)=>{const original=await ownedFile(tx,file._id,who,session);if(original.sha256!==file.sha256)throw new SupplierIntakeError('原单已变化',409);await tx.collection('supplier_intake_files').updateOne({_id:file._id},{$set:{recognition}},{session});});
   return supplierReply({recognition:{...recognition,analysis:mapped.analysis},file:{id:file._id,name:file.name}});
  }catch(error){return supplierFailure(error);}finally{release?.();await releaseBudget?.().catch(()=>{});}
 };
}
/** Shared strict order-source validation; supplier identity is always server-owned. */
export function prepareSupplierSubmission(who:SupplierActor,input:Record<string,any>,key:string|null){
  if(!key||!key.trim()||key.length>120||Object.keys(input).some(k=>!['items','documentIds','documentNumber','submissionId','version','materialPermission','submissionConfirmed'].includes(k))||!Array.isArray(input.items)||input.items.length<1||input.items.length>20||!Array.isArray(input.documentIds)||input.documentIds.length>10||input.documentIds.some(id=>!validFileId(id))||new Set(input.documentIds).size!==input.documentIds.length||typeof input.documentNumber!=='string'||input.documentNumber.length>120||/[\u0000-\u001f\u007f]/.test(input.documentNumber))throw new SupplierIntakeError('请核对本次提交的酒款与原单');
  if(input.submissionConfirmed!==undefined&&input.submissionConfirmed!==true)throw new SupplierIntakeError('请确认资料真实性、联系及本单素材授权');
  if(input.submissionId!==undefined&&(typeof input.submissionId!=='string'||!/^supplier-submission-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(input.submissionId)||!Number.isSafeInteger(input.version)||Number(input.version)<1))throw new SupplierIntakeError('退回资料引用无效');
  const items=input.items.map((item:any)=>{
   if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).some(k=>!['id','fields','materialPermissionConfirmed','libraryId','libraryVersion'].includes(k))||typeof item.materialPermissionConfirmed!=='boolean')throw new SupplierIntakeError('酒款资料格式错误');
   const checked=validateSupplierOrderFields(item.fields);if(!checked.ok)throw new SupplierIntakeError(checked.errors[0]?.message||'请完善酒款资料');
   const fields=checked.fields as Record<string,any>;
   if(fields.supplierName!==who.name)throw new SupplierIntakeError('供应商身份以当前登录为准，不能替换',403);
   if(item.id!==undefined&&(typeof item.id!=='string'||!(/^(?:supplier-item-[a-f0-9-]{36}|legacy-item-\d{1,2})$/.test(item.id))))throw new SupplierIntakeError('明细编号无效');
   if(item.libraryId!==undefined&&(typeof item.libraryId!=='string'||item.libraryId.length>150||!Number.isSafeInteger(item.libraryVersion)))throw new SupplierIntakeError('资料库引用无效');
   return {...(item.id?{id:item.id}:{}),fields,materialPermissionConfirmed:item.materialPermissionConfirmed,...(item.libraryId?{libraryId:item.libraryId,libraryVersion:item.libraryVersion}:{})};
  });
  if(input.materialPermission!==undefined){
   if(!validateOrderMaterialPermission(input.materialPermission,items))throw new SupplierIntakeError('请在整单末尾重新确认当前图片素材授权');
   for(const item of items)item.materialPermissionConfirmed=item.fields.attachments.length>0&&input.materialPermission.confirmed===true;
  }else if(items.some((item:any)=>item.fields.attachments.length&&!item.materialPermissionConfirmed))throw new SupplierIntakeError('请先确认图片素材提供权限');
  if(new Set(items.filter((item:any)=>item.id).map((item:any)=>item.id)).size!==items.filter((item:any)=>item.id).length)throw new SupplierIntakeError('本次明细编号重复，请重新核对');
  if(duplicateSupplierItems(items).length)throw new SupplierIntakeError('本次订单已添加相同酒款、容量、桶型及版本，请保留一项并核对数量');
  const content={...(input.submissionConfirmed===true?{submissionConfirmed:true}:{}),...(input.submissionId?{submissionId:input.submissionId,version:input.version}:{}),items,...(input.materialPermission!==undefined?{materialPermission:input.materialPermission}:{}),documentIds:input.documentIds,documentNumber:input.documentNumber.trim()},fingerprint=sha(JSON.stringify(content));
  return {input,items,content,fingerprint,key:key!};
}
/** Caller must authorizeSupplierCommit inside the same transaction before using this helper. */
export async function persistSupplierSubmission(tx:Db,session:ClientSession,who:SupplierActor,prepared:ReturnType<typeof prepareSupplierSubmission>){
 const {input,items,content,fingerprint,key}=prepared;
   const collection=tx.collection('supplier_intake_submissions'),previous=await collection.findOne({supplierId:who.supplierId,$or:[{idempotencyKey:key},{'submissionMutations.key':key}]},{session});
   if(previous){const savedFingerprint=(previous.submissionMutations||[]).find((entry:any)=>entry.key===key)?.fingerprint||previous.fingerprint;if(savedFingerprint!==fingerprint)throw new SupplierIntakeError('同一请求标识不能提交不同内容',409);return previous;}
   const original=input.submissionId?await collection.findOne({_id:input.submissionId as any,supplierId:who.supplierId},{session}):null;
   if(input.submissionId&&(!original||!Number.isSafeInteger(input.version)||original.version!==input.version||!['changes_requested','partially_confirmed'].includes(original.status)))throw new SupplierIntakeError('退回资料版本已变化，请刷新后核对',409);
   const {supplierLibraryReference}=await import('./supplier-library');
   for(const item of items)if(item.libraryId){const library=await supplierLibraryReference(tx,who,item.libraryId,session);if(!library||library.version!==item.libraryVersion)throw new SupplierIntakeError('酒款库引用不存在或版本已变化，请重新选酒',409);if(library.beerId&&supplierSourceIdentityMatches(library,item.fields))(item as any).beerId=library.beerId;}
   const documentIds=[...new Set([...(original?.documentIds||[]),...content.documentIds])];if(documentIds.length>20)throw new SupplierIntakeError('本次来源累计最多保留20份原单，请由门店核对后分开提交');
   const snapshots=[];
   for(const id of documentIds){const file=await ownedFile(tx,id,who,session);if(file.kind!=='purchase-order')throw new SupplierFileReferenceError('订购原单类型不符，请重新上传对应原单',409,id,'purchase-order','supplier_file_kind');if(file.recognition)snapshots.push({fileId:id,result:{purchaseDocument:file.recognition.purchaseDocument,text:file.recognition.text,reviewSource:'structured_candidate'},recognizedAt:file.recognition.recognizedAt});}
   for(const item of items)for(const attachment of item.fields.attachments){const file=await ownedFile(tx,attachment.id,who,session);if(file.kind!=='product-image'||file.type!==attachment.type||file.size!==attachment.size||file.name!==attachment.name)throw new SupplierFileReferenceError('酒标 / 产品图引用已变化，请重新上传或解除本次关联',409,attachment.id,'product-image','supplier_file_changed');}
   for(const item of items)if(item.id&&(!original||!(original.items||[]).some((line:any,index:number)=>(line.id||'legacy-item-'+index)===item.id)))throw new SupplierIntakeError('明细编号不属于本次退回资料',403);
   const confirmed=(original?.items||[]).filter((item:any)=>item.status==='confirmed');
   if(confirmed.some((item:any)=>items.some((incoming:any)=>incoming.id===item.id)))throw new SupplierIntakeError('已确认明细不能通过供应商补交覆盖',409);
   const nextIndex=(original?.items||[]).reduce((value:number,line:any,index:number)=>Math.max(value,Number.isSafeInteger(line.sourceIndex)?line.sourceIndex:index),-1)+1;
   let addedIndex=nextIndex;const replacements=new Map(items.filter((item:any)=>item.id).map((item:any)=>[item.id,item]));const savedItems=original?(original.items||[]).map((line:any,index:number)=>{const id=line.id||'legacy-item-'+index,replacement:any=replacements.get(id);return line.status==='confirmed'||!replacement?{...line,id,sourceIndex:line.sourceIndex??index}:{...line,...replacement,id,sourceIndex:line.sourceIndex??index,status:'pending'};}):[];for(const item of items)if(!item.id)savedItems.push({...item,id:'supplier-item-'+randomUUID(),sourceIndex:addedIndex++,status:'pending'});
   const materialPermissionItems=input.materialPermission?items.map((item:any)=>({itemId:savedItems.find((saved:any)=>item.id?saved.id===item.id:saved.fields===item.fields)?.id,fields:item.fields})):null;
   const materialEvidence={materialPermission:input.materialPermission??null,materialPermissionItems};
   if(duplicateSupplierItems(savedItems).length)throw new SupplierIntakeError('本订单已包含相同酒款、容量、桶型及版本；已确认和其余待办均保留，请核对本次新增项');
   if(savedItems.length>20)throw new SupplierIntakeError('订单明细不能超过20款');
   const now=new Date();for(const item of savedItems)if(!item.libraryId){const fields={...item.fields,attachments:[...(item.fields.attachments||[])]};for(const key of ['orderedCount','quotedPrice','expectedArrivalDate','quoteValidUntil','leadDays'])fields[key]='';item.libraryId='supplier-library-'+randomUUID();item.libraryVersion=1;await tx.collection('supplier_library').insertOne({_id:item.libraryId,supplierId:who.supplierId,fields,version:1,createdAt:now,createdBy:who.memberId,updatedAt:now},{session});}
   const value={_id:('supplier-submission-'+randomUUID()) as any,realm:'supplier',supplierId:who.supplierId,supplierNameSnapshot:who.name,version:1,status:'pending_review',...content,...materialEvidence,recognitionSnapshots:snapshots,idempotencyKey:key,fingerprint,createdAt:now,firstSubmittedAt:now,updatedAt:now,createdBy:(who as any).memberId||who.supplierId,documentIds,schemaVersion:'supplier-intake.v2',submissionMutations:[{key,fingerprint}],items:savedItems};
   if(original){const {submissionId:_,version:__,...savedContent}=content;const updated={...original,...savedContent,...materialEvidence,documentIds,items:savedItems,version:original.version+1,status:confirmed.length?'partially_confirmed':'pending_review',recognitionSnapshots:snapshots,updatedAt:now,idempotencyKey:key,fingerprint,submissionMutations:[...(original.submissionMutations||[{key:original.idempotencyKey,fingerprint:original.fingerprint}]),{key,fingerprint}],history:[...(original.history||[]),{version:original.version,items:original.items,materialPermission:original.materialPermission??null,materialPermissionItems:original.materialPermissionItems??null,documentIds:original.documentIds,recognitionSnapshots:original.recognitionSnapshots,status:original.status,at:now,by:(who as any).memberId||who.supplierId}]};await collection.replaceOne({_id:original._id,version:original.version,supplierId:who.supplierId},updated,{session});return updated;}
   await collection.insertOne(value,{session});return value;
}
export async function supplierSubmit(request:Request){
 try{
  const who=await identity(request),input=await readSupplierJson(request,200000),key=request.headers.get('Idempotency-Key'),prepared=prepareSupplierSubmission(who,input,key),db:Db=await getDb();
  await reserveSupplierAttempt(db,'supplier:submit:'+sha(who.supplierId),{limit:30,windowMs:3600000});
  const result=await supplierTransaction(who,(tx,session)=>persistSupplierSubmission(tx,session,who,prepared));
  observeSupplierServerEvent(who,{module:'supplier',type:'committed',action:'supplier.submit',businessKey:request.headers.get('Idempotency-Key')||undefined},request);
  return supplierReply({ok:true,receipt:receipt(result)});
 }catch(error){return supplierFailure(error);}
}
export async function supplierOwnSubmissions(request:Request){
 try{
  const who=await identity(request),db:Db=await getDb(),session=(await getClient()).startSession();
  try{
   const result=await session.withTransaction(async()=>{
    const items=await db.collection('supplier_intake_submissions').find({supplierId:who.supplierId,realm:'supplier'},{session}).sort({createdAt:-1}).toArray();
    const purchaseIds=items.flatMap(source=>(source.items||[]).map((item:any)=>item.purchaseId).filter(Boolean));
    const purchaseRows=await db.collection('purchases').find({_id:{$in:purchaseIds},supplierId:who.supplierId},{session}).toArray(),purchases=purchaseRows.map(row=>({...row,id:String(row._id)})) as unknown as Purchase[];
    const kegIds=purchaseRows.flatMap(row=>row.receiptIds||[]),kegs=await db.collection('kegs').find({_id:{$in:kegIds}},{session}).toArray(),events=await db.collection('keg_events').find({kegId:{$in:kegIds},type:'receive'},{session}).toArray();
    const submissions=items.map((item:any)=>({receiptId:item._id,version:item.version,status:item.status,createdAt:item.createdAt,message:item.review?.message||'',documentNumber:item.documentNumber||'',documentIds:item.documentIds||[],items:(item.items||[]).map((line:any,index:number)=>({id:line.id||'legacy-item-'+index,status:line.status||'pending',fields:line.fields,materialPermissionConfirmed:line.materialPermissionConfirmed,libraryId:line.libraryId,libraryVersion:line.libraryVersion})),logistics:logisticsView(item,purchaseRows,kegs,events),...(who.supplierRole==='admin'?{payment:supplierOrderPaymentStatus(item,purchases)}:{}),notifications:supplierOrderConfirmationNotifications(item)}));
    // Store-created orders are projected from the same purchases, never copied into intake.
    const direct=await db.collection('purchases').find({supplierId:who.supplierId,'sourceItem.submissionId':{$exists:false},_id:{$nin:purchaseIds}},{session}).toArray(),groups=new Map<string,any[]>();
    for(const purchase of direct){const id=purchase.orderRef?.id||String(purchase._id);groups.set(id,[...(groups.get(id)||[]),purchase]);}
    const {directStoreOrderSource,directStoreOrderView}=await import('./supplier-direct-logistics');
    for(const [id,lines] of groups){const linked=await directStoreOrderSource(db,who.supplierId,id,session);if(!linked)continue;const logistics=await directStoreOrderView(db,who.supplierId,id,session);const beers=await db.collection('beers').find({_id:{$in:lines.map(p=>p.beerId)}},{session,projection:{name:1,brewery:1}}).toArray();const totals=lines.map(p=>({...p,id:String(p._id)})) as unknown as Purchase[];const progress=totals.map(p=>({ordered:p.count,received:(p.receiptIds||[]).length}));submissions.push({receiptId:'store-order-'+id,source:'store',version:linked.source.version,status:'accepted',createdAt:lines[0].createdAt||lines[0].updatedAt,message:'门店已保存订购；此处读取同一订单事实',documentNumber:lines[0].orderRef?.number||id,documentIds:[],items:lines.map(p=>({id:String(p._id),status:'confirmed',fields:normalizeSupplierFields({supplierName:who.name,beerName:beers.find(b=>String(b._id)===p.beerId)?.name||'酒款资料待核对',brewery:beers.find(b=>String(b._id)===p.beerId)?.brewery||'',liters:p.liters,orderedCount:p.count,quotedPrice:who.supplierRole==='admin'?p.purchasePrice:'',packageSpec:p.packageSpec||''}),materialPermissionConfirmed:false})),logistics,...(who.supplierRole==='admin'?{payment:supplierOrderPaymentStatus({supplierId:who.supplierId,items:lines.map(p=>({purchaseId:String(p._id),status:'confirmed'}))},totals)}:{}),notifications:[]} as any);}
    const allPurchases=[...purchases,...direct.map(row=>({...row,id:String(row._id)}))] as unknown as Purchase[];
    const statements=await db.collection<Settlement>('supplier_settlements').find({supplierId:who.supplierId},{session}).toArray();
    for(const row of submissions){const raw=items.find(item=>String(item._id)===String(row.receiptId));const source=raw||{supplierId:who.supplierId,status:row.status,items:row.items.map((item:any)=>({...item,purchaseId:item.id}))};(row as any).completion=supplierOrderCompletion(source,row.logistics,allPurchases,statements);}
    return {submissions,notifications:submissions.flatMap(source=>source.notifications).sort((a,b)=>b.at.localeCompare(a.at)||a.id.localeCompare(b.id))};
   },{readConcern:{level:'snapshot'}});
   const fresh=await identity(request);if(fresh.authSessionId!==who.authSessionId||fresh.memberId!==who.memberId||fresh.accountVersion!==who.accountVersion||fresh.supplierRole!==who.supplierRole)throw new SupplierAuthError('登录或权限已变化，请重试',401);
   return supplierReply(result);
  }finally{await session.endSession();}
 }catch(error){return supplierFailure(error);}
}
