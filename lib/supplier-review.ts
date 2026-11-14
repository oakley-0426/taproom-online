import {createHash} from 'node:crypto';
import type {ClientSession,Db} from 'mongodb';
import {getDb,getClient} from '../scripts/mongo.mjs';
import {actor,sameOrigin} from './auth';
import {audit,PermissionError,type AuthorizedActor,requireOrderPermissions,authorizeOrderCommit} from './authorization';
import {readStore,saveStore} from '../db/store';
import {command,styles} from './domain';
import {lifecycleBeerVersion} from './lifecycle';
import {visibleCatalogBeerCandidates,catalogBeerCandidateAvailable} from './catalog-candidates-db';
import {validateLocalImageReferences} from './image-reference-db';
import {readPurchaseImportBody,insertPurchaseImportSource} from './purchase-import-db';
import {purchaseDocumentImport} from './purchase-document-import';
import {supplierReply,SupplierIntakeError,supplierFailure} from './supplier-intake';
import {SUPPLIER_ALLOWED_FIELDS} from './supplier-intake-contract.mjs';

const required=['supplier.view','supplier.contacts','beer.view','beer.edit','purchase.view','purchase.edit'] as const;
const selectedAllowed=['beerName','brewery','abv','description','englishName'];
const sha=(text:string)=>createHash('sha256').update(text).digest('hex');
const orderLink=(id:string,submissionId:string)=>'/orders?supplierImport='+id+'&supplierSubmission='+submissionId;
async function reviewer(request:Request){const user=await actor(request);if(!user)throw new SupplierIntakeError('请先登录内部账号',401);requireOrderPermissions(user,required);return user;}
function safeFile(file:any){return {id:file._id,name:file.name,type:file.type,size:file.size,kind:file.kind,url:'/api/supplier-submissions/files/'+file._id};}
function reviewFailure(error:unknown){if(error instanceof PermissionError)return supplierReply({message:error.message},403);if(error instanceof Error&&/版本|变化|重复采纳/.test(error.message))return supplierReply({message:error.message},409);return supplierFailure(error);}
const validSubmissionId=(id:string)=>/^supplier-submission-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id);
const scalar=(value:unknown)=>typeof value==='string'||typeof value==='number'?value:'';
const publicFields=new Set(SUPPLIER_ALLOWED_FIELDS.filter((field:string)=>field!=='attachments'));
/** Explicit DTO: internal idempotency, fingerprints and future persisted fields stay server-side. */
async function submissionView(db:Db,source:any){
 const items=(Array.isArray(source.items)?source.items:[]).map((item:any)=>({id:item.id,status:item.status,purchaseId:item.purchaseId,beerId:item.beerId,libraryId:item.libraryId,libraryVersion:item.libraryVersion,currentLibraryVersion:(item as any).currentLibraryVersion,preparationTaskId:item.preparationTaskId,fields:Object.fromEntries(Object.entries(item.fields||{}).filter(([key])=>publicFields.has(key)).map(([key,value])=>[key,scalar(value)])),attachments:Array.isArray(item.fields?.attachments)?item.fields.attachments:[],materialPermissionConfirmed:item.materialPermissionConfirmed===true}));
 const catalogs=await db.collection('supplier_library').find({_id:{$in:items.map((item:any)=>item.libraryId).filter(Boolean)},supplierId:source.supplierId},{projection:{version:1}}).toArray();for(const item of items)(item as any).currentLibraryVersion=catalogs.find(row=>row._id===item.libraryId)?.version??null;
 const documentIds=Array.isArray(source.documentIds)?source.documentIds:[],ids=[...new Set([...documentIds,...items.flatMap((item:any)=>item.attachments.map((a:any)=>a.id))])];
 const files=await db.collection('supplier_intake_files').find({_id:{$in:ids},supplierId:source.supplierId},{projection:{_id:1,name:1,type:1,size:1,kind:1}}).toArray();
 const review=source.review?{by:source.review.by,at:source.review.at,decision:source.review.decision,message:source.review.message,adoptedItems:(source.review.adoptedItems||[]).map((item:any)=>({index:item.index,beerId:item.beerId,fields:item.fields})),purchaseSourceIds:source.review.purchaseSourceIds||[]}:undefined;
 return {_id:String(source._id),supplierId:source.supplierId,supplierNameSnapshot:source.supplierNameSnapshot,version:source.version,status:source.status,documentNumber:source.documentNumber||'',createdAt:source.createdAt,updatedAt:source.updatedAt,items:items.map((item:any)=>({id:item.id,status:item.status,purchaseId:item.purchaseId,beerId:item.beerId,libraryId:item.libraryId,libraryVersion:item.libraryVersion,currentLibraryVersion:(item as any).currentLibraryVersion,preparationTaskId:item.preparationTaskId,fields:{...item.fields,attachments:item.attachments.map((file:any)=>({id:file.id,name:file.name,type:file.type,size:file.size}))},materialPermissionConfirmed:item.materialPermissionConfirmed})),documentIds,recognitionSnapshots:(source.recognitionSnapshots||[]).map((snapshot:any)=>({fileId:snapshot.fileId,recognizedAt:snapshot.recognizedAt,result:{purchaseDocument:snapshot.result?.purchaseDocument,text:snapshot.result?.text,reviewSource:snapshot.result?.reviewSource}})),files:files.map(safeFile),review};
}
async function reviewSnapshot(db:Db,snap:Awaited<ReturnType<typeof readStore>>){return {beers:(await visibleCatalogBeerCandidates(db,snap.state.beers)).map(beer=>({...beer,description:beer.catalog?.['2']||'',englishName:beer.catalog?.['5']||'',hash:lifecycleBeerVersion(beer)})),revision:snap.revision,styles,origins:['中国','日本','欧洲','美洲','其他','未知']};}
async function sameReviewer(request:Request,user:AuthorizedActor){const fresh=await reviewer(request);if(user.id!==fresh.id||user.authSessionId!==fresh.authSessionId)throw new PermissionError('账号已变化');}
export async function listSupplierSubmissions(request:Request){
 try{
  const user=await reviewer(request),params=new URL(request.url).searchParams,page=Number(params.get('page')||1),pageSize=Number(params.get('pageSize')||20),q=(params.get('q')||'').trim(),status=params.get('status')||'',selectedId=params.get('submission')||'';
  if(!Number.isSafeInteger(page)||page<1||page>100000||!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>50||q.length>200||status&&!['pending_review','partially_confirmed','accepted','rejected','changes_requested','open'].includes(status)||selectedId&&!validSubmissionId(selectedId))throw new SupplierIntakeError('请核对分页、搜索或来源编号');
  const db:Db=await getDb(),snap=await readStore(user.id),filter:any={realm:'supplier',...(status?{status:status==='open'?{$in:['pending_review','changes_requested','partially_confirmed']}:status}:{})};
  if(q){const pattern=q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');filter.$or=[{supplierNameSnapshot:{$regex:pattern,$options:'i'}},{'items.fields.beerName':{$regex:pattern,$options:'i'}},{documentNumber:{$regex:pattern,$options:'i'}}];}
  const collection=db.collection('supplier_intake_submissions'),total=await collection.countDocuments(filter),pages=Math.max(1,Math.ceil(total/pageSize)),currentPage=Math.min(page,pages),sources=await collection.find(filter).sort({createdAt:-1,_id:-1}).skip((currentPage-1)*pageSize).limit(pageSize).toArray();
  const submissions=[];for(const source of sources)submissions.push(await submissionView(db,source));
  const selected=selectedId?(sources.find(source=>String(source._id)===selectedId)||await collection.findOne({_id:selectedId as any,realm:'supplier'})):null;
  if(selectedId&&!selected)throw new SupplierIntakeError('来源不存在',404);
  const selectedSubmission=selected?submissions.find(source=>source._id===selectedId)||await submissionView(db,selected):null;
  await sameReviewer(request,user);
  return supplierReply({submissions,...await reviewSnapshot(db,snap),pagination:{page:currentPage,pageSize,total,pages},selectedSubmission});
 }catch(error){return reviewFailure(error);}
}
export async function getSupplierSubmission(request:Request,id:string){
 try{const user=await reviewer(request);if(!validSubmissionId(id))throw new SupplierIntakeError('来源不存在',404);const db:Db=await getDb(),source=await db.collection('supplier_intake_submissions').findOne({_id:id as any,realm:'supplier'});if(!source)throw new SupplierIntakeError('来源不存在',404);const snap=await readStore(user.id),submission=await submissionView(db,source);await sameReviewer(request,user);return supplierReply({submission,...await reviewSnapshot(db,snap)});}catch(error){return reviewFailure(error);}
}
export async function internalSupplierFile(request:Request,id:string){
 try{await reviewer(request);if(!/^supplier-file-[a-f0-9]{64}$/.test(id))throw new SupplierIntakeError('文件不存在',404);const db:Db=await getDb(),file=await db.collection('supplier_intake_files').findOne({_id:id as any});if(!file)throw new SupplierIntakeError('文件不存在',404);await reviewer(request);const bytes=Buffer.from(file.dataBase64,'base64');if(bytes.length!==file.size||createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw new SupplierIntakeError('文件完整性校验失败',409);return new Response(bytes,{headers:{'Content-Type':file.type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':"inline; filename*=UTF-8''"+encodeURIComponent(file.name),'Content-Security-Policy':"default-src 'none'; sandbox"}});}catch(error){return reviewFailure(error);}
}
export async function reviewSupplierSubmission(request:Request){
 if(!sameOrigin(request))return supplierReply({message:'来源不匹配'},403);
 try{
  const user=await reviewer(request);if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))throw new SupplierIntakeError('请提交JSON资料',415);
  const input=JSON.parse((await readPurchaseImportBody(request,30000)).toString('utf8')),key=request.headers.get('Idempotency-Key');
  if(['confirm_order','correct_item','correct_order_item'].includes(input?.action)){const {mutateSupplierOrder}=await import('./supplier-order-flow');return await mutateSupplierOrder(user,input,key||'');}
  if(!key||!key.trim()||key.length>120||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['action','id','version','revision','message','adoptions'].includes(k))||!['accept','reject','changes_requested'].includes(input.action)||typeof input.id!=='string'||!/^supplier-submission-[a-f0-9-]{36}$/.test(input.id)||!Number.isSafeInteger(input.version)||!Number.isSafeInteger(input.revision)||typeof input.message!=='string'||input.message.length>2000||!Array.isArray(input.adoptions)||input.adoptions.length>20)throw new SupplierIntakeError('审核资料格式错误');
  if(input.action==='changes_requested'&&!input.message.trim())throw new SupplierIntakeError('请填写退回原因，供应商将据此补充资料');
  if(input.action!=='accept'&&input.adoptions.length)throw new SupplierIntakeError('退回或拒绝时不能同时采纳主档');
  const db:Db=await getDb(),source=await db.collection('supplier_intake_submissions').findOne({_id:input.id as any,realm:'supplier'});if(!source)throw new SupplierIntakeError('来源不存在',404);
  if(source.schemaVersion==='supplier-intake.v2'&&input.action==='accept')throw new SupplierIntakeError('请到订购单逐款确认；确认所选明细即为正式订购，不再单独接受资料');
  const reviewKey=sha(user.id+':'+key),reviewFingerprint=sha(JSON.stringify(input));
  if(source.review?.keyHash===reviewKey){if(source.review.fingerprint!==reviewFingerprint)throw new SupplierIntakeError('同一请求标识不能提交不同审核内容',409);return supplierReply({ok:true,reused:true,status:source.status,purchaseSourceIds:source.review.purchaseSourceIds||[],orderLinks:(source.review.purchaseSourceIds||[]).map((id:string)=>orderLink(id,String(source._id)))});}
  if(source.version!==input.version||!['pending_review','changes_requested','partially_confirmed'].includes(source.status))throw new SupplierIntakeError('来源版本已变化，请刷新后核对',409);
  const snapshot=await readStore(user.id);if(snapshot.revision!==input.revision)throw new SupplierIntakeError('主系统版本已变化，请刷新后核对',409);
  let state=snapshot.state;const adoptedItems:any[]=[],indices=new Set<number>(),targets=new Set<string>();
  for(const adoption of input.adoptions){
   if(!adoption||typeof adoption!=='object'||Array.isArray(adoption)||Object.keys(adoption).some(k=>!['index','beerId','beerSnapshotHash','fields'].includes(k))||!Number.isSafeInteger(adoption.index)||adoption.index<0||adoption.index>=source.items.length||indices.has(adoption.index)||typeof adoption.beerId!=='string'||targets.has(adoption.beerId)||!Array.isArray(adoption.fields)||adoption.fields.length<1||adoption.fields.some((field:unknown)=>!selectedAllowed.includes(field as string)))throw new SupplierIntakeError('请逐款选择唯一酒款及明确采纳字段');
   const beer=state.beers.find(b=>b.id===adoption.beerId);if(!beer||!await catalogBeerCandidateAvailable(db,beer.id)||lifecycleBeerVersion(beer)!==adoption.beerSnapshotHash)throw new SupplierIntakeError('酒款主档已变化，请重新核对',409);
   indices.add(adoption.index);targets.add(adoption.beerId);
   const fields=source.items[adoption.index].fields,payload:any={...beer,catalog:{...(beer.catalog||{})}};
   for(const field of [...new Set<string>(adoption.fields)]){const value=fields[field];if(typeof value!=='string'||!value.trim())continue;if(field==='beerName')payload.name=value;else if(field==='description')payload.catalog['2']=value;else if(field==='englishName')payload.catalog['5']=value;else payload[field]=value;}
   // Supplier updates are staged; the preparation review applies them after order confirmation.
   adoptedItems.push({index:adoption.index,beerId:beer.id,fields:[...new Set(adoption.fields)]});
  }
  const purchaseSourceIds:string[]=[];
  const applyReview=async(tx:Db,session:ClientSession,fresh:AuthorizedActor)=>{
   for(const adopted of adoptedItems)if(!await catalogBeerCandidateAvailable(tx,adopted.beerId,session))throw new SupplierIntakeError('关联酒款主档已删除，请保留输入并重新选择',409);
   const current=await tx.collection('supplier_intake_submissions').findOne({_id:source._id,version:input.version,status:{$in:['pending_review','changes_requested','partially_confirmed']}},{session});if(!current)throw new SupplierIntakeError('来源版本已变化，请刷新后核对',409);
   if(input.action==='accept')for(const fileId of source.documentIds){
    const file=await tx.collection('supplier_intake_files').findOne({_id:fileId,supplierId:source.supplierId,kind:'purchase-order'},{session});if(!file)throw new SupplierIntakeError('原单归属或完整性发生变化',409);
    const bytes=Buffer.from(file.dataBase64,'base64');if(bytes.length!==file.size||createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw new SupplierIntakeError('原单完整性校验失败',409);
    const candidate=source.recognitionSnapshots.find((snapshot:any)=>snapshot.fileId===fileId),text=candidate?purchaseDocumentImport(candidate.result.purchaseDocument).text:'';
    const archived=await insertPurchaseImportSource(tx,session,fresh,{bytes,mimeType:file.type,name:file.name,sha256:file.sha256,text});purchaseSourceIds.push(archived._id);
   }
   const status=input.action==='accept'?'accepted':input.action==='reject'&&source.schemaVersion!=='supplier-intake.v2'?'rejected':'changes_requested',now=new Date();
   await tx.collection('supplier_intake_submissions').updateOne({_id:source._id,version:input.version},{$set:{status,updatedAt:now,review:{by:fresh.id,at:now,decision:input.action,message:input.message,adoptedItems,purchaseSourceIds:[...new Set(purchaseSourceIds)],keyHash:reviewKey,fingerprint:reviewFingerprint}},$inc:{version:1},$push:{reviewHistory:{by:fresh.id,at:now,decision:input.action,message:input.message,sourceVersion:input.version},history:{version:source.version,items:source.items,status:source.status,at:now,by:fresh.id}}} as any,{session});
   await audit(tx,session,fresh,'supplierSubmission.'+input.action,String(source._id),{sourceVersion:input.version,adoptedItems,purchaseSourceIds:[...new Set(purchaseSourceIds)],storeRevision:snapshot.revision});
   return status;
  };
  let status:string;
  if(adoptedItems.length){
   let committed='';const saved=await saveStore(state,snapshot.revision,async(tx,session)=>{const fresh=await authorizeOrderCommit(tx,session,user,required);await validateLocalImageReferences(tx,state.beers.flatMap(beer=>[beer.imageUrl,...Object.values(beer.catalog||{}).filter(v=>typeof v==='string'&&v.startsWith('/api/beer-images/'))]),session);committed=await applyReview(tx,session,fresh);});if(!saved)throw new SupplierIntakeError('主系统版本已变化，请刷新后核对',409);status=committed;
  }else{
   const session=(await getClient()).startSession();try{status=(await session.withTransaction(async()=>{purchaseSourceIds.length=0;const fresh=await authorizeOrderCommit(db,session,user,required);return applyReview(db,session,fresh);},{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}}))!;}finally{await session.endSession();}
  }
  const ids=[...new Set(purchaseSourceIds)];return supplierReply({ok:true,status,purchaseSourceIds:ids,orderLinks:ids.map(id=>orderLink(id,String(source._id)))});
 }catch(error){return reviewFailure(error);}
}
