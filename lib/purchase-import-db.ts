import {withProviderBudget,ProviderBudgetError} from './provider-budget';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type {Db,ClientSession} from 'mongodb';
import {actor} from './auth';
import {authorizeCommit,authorizedTransaction,audit,PermissionError,requirePermissions,type AuthorizedActor} from './authorization';
import {readStore,readStoreWithRelated,saveStore} from '@/db/store';
import {getDb} from '../scripts/mongo.mjs';
import {command} from './domain';
import {bindConfirmedPurchaseSupply,resolvePurchaseSupplier,verifyPurchaseSupplier} from './procurement-db';
import {visibleStore} from './visibility';
import {analyzePurchaseImport,PURCHASE_IMPORT_MAX_ROWS} from './purchase-import';
import {extractMaterialFile,MaterialExtractionError} from './material-extraction';
import {purchaseDocumentImport} from './purchase-document-import';
import {recognizeManualBeerImage,recognizeSystemAssistantImage,systemAssistantMediaStatus,SystemAssistantModelError} from './system-assistant-tencent';
import {TapRecognitionError,type TapImageInput} from './tap-control-recognition';
import {can,requiredCommandPermissions,type Permission} from './permissions';
import {purchaseCorrection,purchaseCorrectionKeys} from './purchase-correction';
import {prepareReviewedPurchaseOrder,applyReviewedPurchaseBeers,insertReviewedPurchaseSuppliers,type ReviewedPurchaseOrderPayload} from './purchase-document-order-db';
import {PurchaseDocumentError} from './purchase-document';
import {PurchaseOrderConflict} from './purchase-orders-db';
import type {AssistantSupplier} from './system-assistant-tools';

export const PURCHASE_IMPORT_IMAGE_LIMIT=5*1024*1024;
export const purchaseImportPermissions=['purchase.view','purchase.edit','supplier.view','beer.view'] as const;
const recognitionPermissions=[...purchaseImportPermissions,'model.call'] as const;
export class PurchaseImportError extends Error {constructor(message:string,public status=400,public details?:{registered:unknown}|{code:'MODEL_PERMISSION_REQUIRED'}){super(message);}}
export type PurchaseImportSourceKind='local-image'|'feishu-approval';
export type PurchaseImportRegistration={purchaseIds:string[];sourceId:string;message:string;at:string;by:string;fingerprint:string;createdBeerIds?:string[];createdSupplierIds?:string[]};
export type PurchaseImportSource={
 _id:string;kind:'local-image';name:string;mimeType:'image/png'|'image/jpeg'|'image/webp';
 size:number;sha256:string;imageBase64:string;text:string;createdAt:Date;createdBy:string;
 registered:PurchaseImportRegistration|null;
};
export type PurchaseImportConfirmedRow={sourceRowId:string;beerId:string;supplierId:string;supplierVersion:number;liters:number;count:number;purchasePrice:string;logistics:'reserved'|'transit';settlementTerms:''|'cash'|'monthly';settlementOverrideConfirmed:boolean;identityConfirmed:true;packagingConfirmed:true;priceBasisConfirmed:true;newBeer?:{name:string;brewery:string};newSupplier?:{name:string}};
let extracting=false;
export const purchaseImportResponse=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export function purchaseImportFailure(error:unknown){
 if(error instanceof ProviderBudgetError)return purchaseImportResponse({message:error.message},429);
 if(error instanceof PurchaseImportError)return purchaseImportResponse({message:error.message,...error.details},error.status);
 if(error instanceof SystemAssistantModelError)return purchaseImportResponse({message:error.message},error.status);
 if(error instanceof TapRecognitionError)return purchaseImportResponse({message:error.message},error.code==='invalid_input'?400:503);
 if(error instanceof PermissionError)return purchaseImportResponse({message:error.message},403);
 if(error instanceof PurchaseDocumentError)return purchaseImportResponse({message:error.message},400);
 if(error instanceof PurchaseOrderConflict)return purchaseImportResponse({message:error.message},409);
 if(error instanceof Error&&error.name==='AbortError')return purchaseImportResponse({message:'图片识别已取消，未办理任何订购'},499);
 if(error instanceof SyntaxError)return purchaseImportResponse({message:'请求格式错误'},400);
 const message=error instanceof Error?error.message:'';
 if(/供应商.*(?:版本|停用|不存在)/.test(message))return purchaseImportResponse({message},409);
 // Domain validation errors are safe user-facing messages; database diagnostics stay private.
 if(/Mongo|database|replica|transaction|ECONN|connect|timed? ?out/i.test(message))return purchaseImportResponse({message:'保存暂不可用，请保留输入，查询登记结果后重试'},503);
 return purchaseImportResponse({message:'处理暂不可用，请保留输入，查询登记结果后重试'},503);
}
export async function purchaseImportActor(request:Request):Promise<AuthorizedActor>{
 const user=await actor(request);if(!user)throw new PurchaseImportError('请先登录',401);
 requirePermissions(user,purchaseImportPermissions);return user;
}
export function purchaseImportSourceView(source:PurchaseImportSource){return {id:source._id,kind:source.kind,name:source.name,imageUrl:'/api/procurement/imports/'+source._id,sha256:source.sha256};}
export function purchaseImportRegisteredView(source:PurchaseImportSource){if(!source.registered)return null;const {fingerprint:_,...result}=source.registered;return result;}
export function assertPurchaseImportId(id:string){if(!/^[a-f0-9]{64}$/.test(id))throw new PurchaseImportError('图片来源不存在',404);}
export async function getPurchaseImportSource(id:string,db?:Db){assertPurchaseImportId(id);const source=await((db||await getDb()) as Db).collection<PurchaseImportSource>('purchase_import_sources').findOne({_id:id});if(!source)throw new PurchaseImportError('图片来源不存在',404);return source;}
/** Bounded streamed reads apply even if Content-Length is missing or dishonest. */
export async function readPurchaseImportBody(request:Request,limit:number,timeoutMs=15000){
 const length=request.headers.get('content-length');if(length&&(!/^\d+$/.test(length)||Number(length)>limit))throw new PurchaseImportError('请求或文件过大',413);
 const reader=request.body?.getReader();if(!reader)throw new PurchaseImportError('请求内容为空');
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  const read=async()=>{const chunks:Uint8Array[]=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw new PurchaseImportError('请求或文件过大',413);chunks.push(value);}return Buffer.concat(chunks);};
  return await Promise.race([read(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new PurchaseImportError('上传超时，请重试',408)),timeoutMs);})]);
 }finally{clearTimeout(timer);await reader.cancel().catch(()=>{});}
}
export async function validatePurchaseImportImage(file:File){
 if(!file.size||file.size>PURCHASE_IMPORT_IMAGE_LIMIT)throw new PurchaseImportError('请选择5MiB以内的PNG、JPEG或WebP图片',413);
 const allowed={'image/png':'png','image/jpeg':'jpeg','image/webp':'webp'} as const;
 if(!Object.hasOwn(allowed,file.type))throw new PurchaseImportError('仅支持静态PNG、JPEG、WebP图片');
 const bytes=Buffer.from(await file.arrayBuffer());
 try{
  const image=sharp(bytes,{limitInputPixels:16000000,animated:true,failOn:'warning'}),meta=await image.metadata();
  if(meta.format!==allowed[file.type as keyof typeof allowed]||!meta.width||!meta.height||(meta.pages||1)!==1)throw Error('format');
  // Decode all pixels before handing an untrusted original to the local OCR process.
  await image.raw().toBuffer();
 }catch{throw new PurchaseImportError('图片内容与格式不符、损坏、超过1600万像素或包含动画');}
 const name=file.name.normalize('NFKC').replace(/[\u0000-\u001f\u007f/\\]/g,'').trim().slice(0,120)||'订购图片';
 return {bytes,mimeType:file.type as PurchaseImportSource['mimeType'],name,sha256:createHash('sha256').update(bytes).digest('hex')};
}
/** Both supported platforms use the same local extraction adapter; no URL or model provider is accepted. */
export async function extractPurchaseImportImage(bytes:Buffer,mimeType:PurchaseImportSource['mimeType'],signal?:AbortSignal){
 signal?.throwIfAborted();
 let directory='';
 try{
  directory=await mkdtemp(path.join(tmpdir(),'taproom-purchase-ocr-'));
  const filename=path.join(directory,'order.'+(mimeType==='image/jpeg'?'jpg':mimeType==='image/png'?'png':'webp'));
  await writeFile(filename,bytes,{mode:0o600});
  const result=await extractMaterialFile(filename,undefined,signal);
  signal?.throwIfAborted();
  return result.text!;
 }catch(error){
  if(signal?.aborted)throw signal.reason;
  if(error instanceof PurchaseImportError)throw error;
  if(error instanceof MaterialExtractionError&&error.status===503)throw new PurchaseImportError(error.message,503);
  throw new PurchaseImportError('本机图片识别失败或超时，请裁剪或更换图片重试',422);
 }finally{if(directory)await rm(directory,{recursive:true,force:true});}
}
export async function savePurchaseImportSource(user:AuthorizedActor,input:{bytes:Buffer;mimeType:PurchaseImportSource['mimeType'];name:string;sha256:string;text:string},permissions:readonly Permission[]=purchaseImportPermissions){
 return authorizedTransaction(user,permissions,'purchaseImportUpload',input.sha256,{sourceKind:'local-image',sha256:input.sha256,size:input.bytes.length},async(db,session)=>insertPurchaseImportSource(db,session,user,input));
}
/** The shared archive writer; callers must establish the internal authorization fence in this transaction. */
export async function insertPurchaseImportSource(db:Db,session:ClientSession,user:AuthorizedActor,input:{bytes:Buffer;mimeType:PurchaseImportSource['mimeType'];name:string;sha256:string;text:string}){
 const source:PurchaseImportSource={_id:input.sha256,kind:'local-image',name:input.name,mimeType:input.mimeType,size:input.bytes.length,sha256:input.sha256,imageBase64:input.bytes.toString('base64'),text:input.text,createdAt:new Date(),createdBy:user.id,registered:null};
  await db.collection<PurchaseImportSource>('purchase_import_sources').updateOne({_id:source._id},{$setOnInsert:source},{upsert:true,session});
  return (await db.collection<PurchaseImportSource>('purchase_import_sources').findOne({_id:source._id},{session}))!;
}
type PurchaseImportDependencies={recognize?:typeof recognizeSystemAssistantImage;recognitionTimeoutMs?:number};
const actorIdentity=(user:AuthorizedActor)=>JSON.stringify([user.id,user.authSessionId||'',user.permissionVersion,user.passwordVersion,user.templateId,user.mustChangePassword,[...user.permissions].sort()]);
async function currentPurchaseImportActor(request:Request,previous:AuthorizedActor,recognizing=false){
 const user=await purchaseImportActor(request);
 const sameIdentity=actorIdentity(user)===actorIdentity(previous);
 if(recognizing&&!can(user,'model.call')){
  if(!sameIdentity)throw new PermissionError();
  throw new PurchaseImportError('当前账号未获图片识别权限。请联系管理员开通模型调用权限，或使用单款登记。',403,{code:'MODEL_PERMISSION_REQUIRED'});
 }
 if(!sameIdentity)throw new PurchaseImportError('账号或权限已变化，请重新核对图片',409);
 return user;
}
function registeredPurchaseImportResponse(source:PurchaseImportSource){
 return purchaseImportResponse({source:purchaseImportSourceView(source),text:'',analysis:{rows:[],unassigned:[]},registered:purchaseImportRegisteredView(source),reviewSource:'registered_receipt'});
}
function assertPurchaseImportActive(request:Request){if(request.signal.aborted)throw new PurchaseImportError('图片识别已取消，未办理任何订购',499);}
/** Both upload entries use the same image model. Archived OCR text is never a recognition cache. */
async function recognizeBeforeDeadline<T>(request:Request,recognize:(signal:AbortSignal)=>Promise<T>,timeoutMs=45000){
 const controller=new AbortController(),signal=AbortSignal.any([request.signal,controller.signal]);
 const timer=setTimeout(()=>controller.abort(new PurchaseImportError('图片识别超时，请重试；未办理任何订购',504)),timeoutMs);
 let cancel:(()=>void)|undefined;
 try{
  const cancelled=new Promise<never>((_,reject)=>{
   cancel=()=>reject(request.signal.aborted?new PurchaseImportError('图片识别已取消，未办理任何订购',499):controller.signal.reason);
   if(signal.aborted)cancel();else signal.addEventListener('abort',cancel,{once:true});
  });
  if(signal.aborted)return await cancelled;
  return await Promise.race([recognize(signal),cancelled]);
 }finally{clearTimeout(timer);if(cancel)signal.removeEventListener('abort',cancel);}
}
export async function recognizePurchaseImport(input:TapImageInput,request:Request,dependencies:PurchaseImportDependencies){
 return recognizeBeforeDeadline(request,signal=>(dependencies.recognize??recognizeSystemAssistantImage)(input,{signal}),dependencies.recognitionTimeoutMs);
}
async function readPurchaseImage(request:Request){
  const contentType=request.headers.get('content-type')||'';
  if(!/^multipart\/form-data;.*boundary=/i.test(contentType))throw new PurchaseImportError('请使用图片上传表单');
  const raw=await readPurchaseImportBody(request,PURCHASE_IMPORT_IMAGE_LIMIT+64*1024);
  let data:FormData;try{data=await new Response(raw,{headers:{'Content-Type':contentType}}).formData();}catch{throw new PurchaseImportError('图片上传格式错误');}
  const entries=[...data.entries()];if(entries.length!==1||entries[0][0]!=='file'||!(entries[0][1] instanceof File))throw new PurchaseImportError('每次只能上传一张图片，不接受其他来源字段');
  return validatePurchaseImportImage(entries[0][1]);
}
/** Use the same upload gate and provider budget as order import. Preview never archives or registers an order. */
export async function previewManualBeerImage(request:Request){
 const user=await purchaseImportActor(request);
 requirePermissions(user,['model.call']);
 if(extracting)throw new PurchaseImportError('已有订购图片正在识别，请稍后重试',429);
 extracting=true;
 try{
  const input=await readPurchaseImage(request);
  await currentPurchaseImportActor(request,user,true);
  assertPurchaseImportActive(request);
  if(!systemAssistantMediaStatus().image)throw new PurchaseImportError('图片识别尚未启用，可继续手动填写',503);
  const result=await withProviderBudget(request,'employee:'+user.id,()=>recognizeBeforeDeadline(request,signal=>
   recognizeManualBeerImage({data:input.bytes,mimeType:input.mimeType},{signal})));
  await currentPurchaseImportActor(request,user,true);
  assertPurchaseImportActive(request);
  if(!result.rows.length)throw new PurchaseImportError('未读到可核对的酒款，请裁剪至清晰的酒标或订购明细后重试',422);
  return purchaseImportResponse(result);
 }finally{extracting=false;}
}
export async function uploadPurchaseImport(request:Request,dependencies:PurchaseImportDependencies={}){
 const user=await purchaseImportActor(request);
 if(extracting)throw new PurchaseImportError('已有订购图片正在识别，请稍后重试',429);
 extracting=true;
 try{
  const input=await readPurchaseImage(request);
  assertPurchaseImportActive(request);
  const existing=await((await getDb()) as Db).collection<PurchaseImportSource>('purchase_import_sources').findOne({_id:input.sha256});
  if(existing?.registered){await currentPurchaseImportActor(request,user);return registeredPurchaseImportResponse(existing);}
  await currentPurchaseImportActor(request,user,true);
  if(!dependencies.recognize&&!systemAssistantMediaStatus().image)throw new PurchaseImportError('图片理解尚未启用，请使用订购页面人工录入',503);
  const result=await withProviderBudget(request,'employee:'+user.id,()=>recognizePurchaseImport({data:input.bytes,mimeType:input.mimeType},request,dependencies));
  const fresh=await currentPurchaseImportActor(request,user,true);assertPurchaseImportActive(request);
  const mapped=purchaseDocumentImport(result.purchaseDocument);
  // Preserve original bytes and first archived text, including historical OCR. Only the response uses new candidates.
  const source=existing?await getPurchaseImportSource(input.sha256):await savePurchaseImportSource(fresh,{...input,text:mapped.text},recognitionPermissions);
  await currentPurchaseImportActor(request,user,true);assertPurchaseImportActive(request);
  if(source.registered)return registeredPurchaseImportResponse(source);
  return purchaseImportResponse({source:purchaseImportSourceView(source),...mapped,purchaseDocument:result.purchaseDocument,provider:result.provider,reviewSource:'structured_candidate'});
 }finally{extracting=false;}
}
function safePurchaseImportAnalysis(text:string){try{return {analysis:analyzePurchaseImport(text)};}catch(error){const warning=error instanceof Error?error.message:'识别明细未能整理，请人工核对';return {analysis:{rows:[],unassigned:[warning,text]},analysisWarning:warning};}}
function textId(value:unknown,label:string,max=120){if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f\u007f]/.test(value))throw new PurchaseImportError(label+'无效');return value;}
function masterDraft(value:unknown,fields:Record<string,number>){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==Object.keys(fields).length||Object.keys(value).some(key=>!Object.hasOwn(fields,key)))throw new PurchaseImportError('新增资料格式错误');
 const data=value as Record<string,unknown>,result:Record<string,string>={};
 for(const [key,max]of Object.entries(fields)){
  const text=data[key];if(typeof text!=='string'||text.length>max||/[\u0000-\u001f\u007f]/.test(text)||key==='name'&&!text.trim())throw new PurchaseImportError('请核对新增资料名称与酒厂');
  result[key]=text.trim();
 }
 return result;
}
export function validatePurchaseImportConfirmation(input:any){
 if(!input||Array.isArray(input)||typeof input!=='object'||Object.keys(input).some(key=>!['revision','confirmed','rows',...purchaseCorrectionKeys].includes(key))||!Number.isSafeInteger(input.revision)||input.revision<0||input.confirmed!==true)throw new PurchaseImportError('请核对明细并明确确认采购登记');
 if(!Array.isArray(input.rows)||input.rows.length<1||input.rows.length>PURCHASE_IMPORT_MAX_ROWS)throw new PurchaseImportError('每次请确认1至'+PURCHASE_IMPORT_MAX_ROWS+'条桶装酒明细');
 const seen=new Set<string>();
 const rows:PurchaseImportConfirmedRow[]=input.rows.map((row:any)=>{
  const keys=['sourceRowId','beerId','supplierId','supplierVersion','liters','count','purchasePrice','logistics','settlementTerms','settlementOverrideConfirmed','identityConfirmed','packagingConfirmed','priceBasisConfirmed','newBeer','newSupplier'];
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(key=>!keys.includes(key)))throw new PurchaseImportError('明细格式错误；图片登记不接受付款、入库或外部来源字段');
  const sourceRowId=textId(row.sourceRowId,'明细行编号',80);if(seen.has(sourceRowId))throw new PurchaseImportError('同一明细行不能重复登记');seen.add(sourceRowId);
  if(row.identityConfirmed!==true||row.packagingConfirmed!==true||row.priceBasisConfirmed!==true)throw new PurchaseImportError('请逐行确认酒款身份、桶装规格及每桶实付价');
  if(typeof row.liters!=='number'||!Number.isFinite(row.liters)||row.liters<=0||row.liters>1000||typeof row.count!=='number'||!Number.isInteger(row.count)||row.count<1||row.count>100)throw new PurchaseImportError('容量须为正数，桶数须为1至100整数');
  if(typeof row.purchasePrice!=='string'||row.purchasePrice.trim()!==''&&!/^\d{1,8}(?:\.\d{1,2})?$/.test(row.purchasePrice.trim()))throw new PurchaseImportError('请核对每桶实付价，最多两位小数，也可留空');
  if(!Number.isSafeInteger(row.supplierVersion)||row.supplierVersion<0)throw new PurchaseImportError('供应商版本无效，请刷新供应商资料');
  if(!['reserved','transit'].includes(row.logistics)||!['','cash','monthly'].includes(row.settlementTerms)||typeof row.settlementOverrideConfirmed!=='boolean')throw new PurchaseImportError('请核对采购物流及结算方式');
  const newBeer=Object.hasOwn(row,'newBeer')?masterDraft(row.newBeer,{name:240,brewery:120}) as {name:string;brewery:string}:undefined;
  const newSupplier=Object.hasOwn(row,'newSupplier')?masterDraft(row.newSupplier,{name:200}) as {name:string}:undefined;
  if(newBeer&&row.beerId!==''||newSupplier&&(row.supplierId!==''||row.supplierVersion!==0))throw new PurchaseImportError('请选择已有资料或明确新增，新增供应商版本须为0');
  return {sourceRowId,beerId:newBeer?'':textId(row.beerId,'酒款'),supplierId:newSupplier?'':textId(row.supplierId,'供应商'),supplierVersion:row.supplierVersion,liters:row.liters,count:row.count,purchasePrice:row.purchasePrice.trim(),logistics:row.logistics,settlementTerms:row.settlementTerms,settlementOverrideConfirmed:row.settlementOverrideConfirmed,identityConfirmed:true,packagingConfirmed:true,priceBasisConfirmed:true,...(newBeer?{newBeer}:{}),...(newSupplier?{newSupplier}:{})};
 });
 return {revision:input.revision as number,rows,correction:purchaseCorrection(input)};
}
async function deliverPurchaseImport(request:Request,state:Awaited<ReturnType<typeof readStore>>['state'],revision:number,source:PurchaseImportSource,repeated=false){
 const user=await purchaseImportActor(request);return purchaseImportResponse({state:visibleStore(state,user),revision,me:user,result:{...purchaseImportRegisteredView(source),...(repeated?{registered:true}:{})}});
}
export async function confirmPurchaseImport(request:Request,id:string){
 const user=await purchaseImportActor(request);assertPurchaseImportId(id);
 const key=request.headers.get('Idempotency-Key');if(!key||key.length>120||/[\u0000-\u001f\u007f]/.test(key))throw new PurchaseImportError('请提供有效的请求标识');
 const raw=await readPurchaseImportBody(request,30000),{revision,rows,correction}=validatePurchaseImportConfirmation(JSON.parse(raw.toString('utf8')));
 const normalized=[...rows].sort((a,b)=>a.sourceRowId.localeCompare(b.sourceRowId));
 const fingerprint=createHash('sha256').update(JSON.stringify({sourceId:id,rows:normalized,...correction})).digest('hex'),token=user.id+':'+key;
 const snap=await readStoreWithRelated(user.id,async(db,session)=>{const source=await db.collection<PurchaseImportSource>('purchase_import_sources').findOne({_id:id},{session});if(!source)throw new PurchaseImportError('图片来源不存在',404);return {source,suppliers:rows.some(row=>row.newBeer||row.newSupplier)?await db.collection('suppliers').find({},{session}).toArray() as AssistantSupplier[]:[]};}),source=snap.related.source,previous=snap.state.processed.find(item=>item.key===token);
 if(previous&&previous.hash!==fingerprint)throw new PurchaseImportError('同一请求标识不能提交不同内容',409);
 if(source.registered){await purchaseImportActor(request);if(source.registered.fingerprint!==fingerprint)throw new PurchaseImportError('此图片已登记，不能修改内容或再次创建采购；请查看原登记结果',409,{registered:purchaseImportRegisteredView(source)});return deliverPurchaseImport(request,snap.state,snap.revision,source,true);}
 if(previous)throw new PurchaseImportError('请求记录与图片来源不一致，请查询登记结果',409);
 if(revision!==snap.revision)throw new PurchaseImportError('数据已更新，请刷新后核对再提交',409);
 const {analysis}=safePurchaseImportAnalysis(source.text);
 if(rows.some(row=>analysis.rows.some(draft=>draft.id===row.sourceRowId&&draft.packaging==='unsupported')))throw new PurchaseImportError('识别行包含瓶、罐或箱装信息；仅可登记确认的桶装酒',422);
 const permissions:Permission[]=[...purchaseImportPermissions,...requiredCommandPermissions('purchaseCreate',correction,snap.state,user),...(rows.some(row=>row.newBeer)?['beer.edit' as const]:[]),...(rows.some(row=>row.newSupplier)?['supplier.edit' as const]:[])];
 requirePermissions(user,permissions);
 const number='图片补录 · '+source.name.slice(0,108);
 let masters:ReviewedPurchaseOrderPayload|undefined;
 if(rows.some(row=>row.newBeer||row.newSupplier)){
  for(const row of rows){if(!row.newBeer&&!snap.state.beers.some(beer=>beer.id===row.beerId))throw new PurchaseImportError('酒款不存在，请重新选择');if(!row.newSupplier&&!snap.related.suppliers.some(supplier=>String(supplier.id??supplier._id)===row.supplierId))throw new PurchaseImportError('供应商已停用或不存在，请重新选择',409);}
  masters=prepareReviewedPurchaseOrder(user,{documentKey:'purchase-import-'+id,number,...correction,lines:rows.map(row=>({id:row.sourceRowId,beer:row.beerId,supplier:row.supplierId,count:row.count,liters:row.liters,purchasePrice:row.purchasePrice,...(row.newBeer?{newBeer:row.newBeer}:{}),...(row.newSupplier?{newSupplier:row.newSupplier}:{})}))},snap.state,snap.related.suppliers).command.payload;
 }
 const db=await getDb(),payloads:any[]=[],purchaseIds:string[]=[],orderId='order-'+randomUUID();
 let next=masters?applyReviewedPurchaseBeers(user,snap.state,masters.documentReview.newBeers,new Date().toISOString(),correction):snap.state;
 for(const [index,row]of rows.entries()){
  const resolved=masters?.lines[index],newSupplier=masters?.documentReview.newSuppliers.find(supplier=>supplier.id===resolved?.supplierId);
  const input={...correction,orderRef:{id:orderId,number,lineId:row.sourceRowId},beerId:resolved?.beerId??row.beerId,supplierId:resolved?.supplierId??row.supplierId,supplierVersion:row.newSupplier?resolved!.supplierVersion:row.supplierVersion,liters:row.liters,count:row.count,purchasePrice:row.purchasePrice,logistics:row.logistics,settlementTerms:row.settlementTerms,settlementOverrideConfirmed:row.settlementOverrideConfirmed,paymentStatus:'unpaid',produced:'',expires:'',arrived:'',batch:'',notes:'订购图片核对登记；来源 '+id+'；行 '+row.sourceRowId,futures:false};
  const payload=newSupplier?{...input,supplierName:newSupplier.name,defaultSettlementTerms:''}:await resolvePurchaseSupplier(db,input);
  let outcome:ReturnType<typeof command>;try{outcome=command(next,'purchaseCreate',payload,user);}catch(error){throw new PurchaseImportError(error instanceof Error?error.message:'采购明细无效');}
  next=outcome.state;purchaseIds.push(outcome.result.purchaseId);payloads.push(payload);
 }
 const registration:PurchaseImportRegistration={purchaseIds,sourceId:id,message:'采购已登记为未付，尚未计入店内实物；实际到货及付款请分别确认',at:new Date().toISOString(),by:user.id,fingerprint,...(masters?{createdBeerIds:masters.documentReview.newBeers.map(beer=>beer.id),createdSupplierIds:masters.documentReview.newSuppliers.map(supplier=>supplier.id)}:{})};
 next.processed.push({key:token,hash:fingerprint,result:{...registration}});
 const saved=await saveStore(next,snap.revision,async(transactionDb,session)=>{
  const fresh=await authorizeCommit(transactionDb,session,user,permissions);
  if(masters)await insertReviewedPurchaseSuppliers(transactionDb,session,masters.documentReview.newSuppliers,fresh,payloads);
  for(const payload of payloads)await verifyPurchaseSupplier(transactionDb,session,payload);
  await bindConfirmedPurchaseSupply(transactionDb,session,payloads,fresh.id);
  const marked=await transactionDb.collection<PurchaseImportSource>('purchase_import_sources').updateOne({_id:id,registered:null},{$set:{registered:registration}},{session});
  if(marked.modifiedCount!==1)throw new PurchaseImportError('此图片登记状态已变化，请查询登记结果',409);
  await audit(transactionDb,session,fresh,'purchaseImportConfirm',id,{sourceKind:'local-image',sha256:source.sha256,rows,...correction,revision:snap.revision,result:{purchaseIds},events:next.events.slice(snap.state.events.length)});
 });
 if(!saved){const latest=await readStoreWithRelated(user.id,async(db,session)=>db.collection<PurchaseImportSource>('purchase_import_sources').findOne({_id:id},{session})),current=latest.related;if(current?.registered?.fingerprint===fingerprint)return deliverPurchaseImport(request,latest.state,latest.revision,current,true);throw new PurchaseImportError('另一项操作已先完成，请刷新后核对',409);}
 return deliverPurchaseImport(request,next,saved.revision,{...source,registered:registration});
}
