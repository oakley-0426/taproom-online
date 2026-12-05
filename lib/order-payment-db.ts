import {createHash,randomUUID} from 'node:crypto';
import type {Db,ClientSession} from 'mongodb';
import sharp from 'sharp';
import {listFeishuPaymentReceipts} from './feishu-payment-receipts';
import {withProviderBudget} from './provider-budget';
import {getDb} from '../scripts/mongo.mjs';
import {sameOrigin} from './auth';
import {identity,transaction} from './supplier-settlement-db';
import {audit,type AuthorizedActor} from './authorization';
import {readPurchaseImportBody,validatePurchaseImportImage,PURCHASE_IMPORT_IMAGE_LIMIT} from './purchase-import-db';
import {bookingApprovalProvider} from './booking-approval-client';
import {resolveFeishuApplicant} from './feishu-identity';
import {invoiceFail,type BookingInvoice} from './booking-invoice';
import {orderPaymentId,orderPaymentSnapshot,assertOrderPaymentDate} from './order-payment';
import type {Purchase} from './procurement';
import {submitBookingInvoice,syncBookingSubmission} from './booking-invoice-db';

const permissions=['purchase.view','purchase.pay','supplier.view'] as const;
const collection='booking_payment_invoices',fileCollection='booking_payment_files';
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const reply=(data:unknown)=>Response.json(data,{headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const validOrder=(id:unknown):id is string=>typeof id==='string'&&id.length>0&&id.length<=200&&!/[\u0000-\u001f\u007f]/.test(id);
type Dependencies={provider?:typeof bookingApprovalProvider;applicant?:typeof resolveFeishuApplicant};
type Attachment={key:string;name:string;mimeType:string;sha256:string;kind:'original'|'import'|'supplier'|'feishu';id:string;versionId?:string;fileId?:string};
async function context(db:Db,orderId:string,session?:ClientSession){
 if(!validOrder(orderId))invoiceFail('订购单编号无效');
 let purchases=await db.collection<Purchase>('purchases').find({'orderRef.id':orderId},{session}).toArray();
 if(!purchases.length&&orderId.startsWith('order-legacy:')){
  const source=await db.collection('purchase_import_sources').findOne({'registered.purchaseIds.0':orderId.slice('order-legacy:'.length)},{session,projection:{'registered.purchaseIds':1}});
  if(source)purchases=await db.collection<Purchase>('purchases').find({id:{$in:source.registered.purchaseIds},orderRef:{$exists:false}},{session}).toArray();
  if(source&&purchases.length!==source.registered.purchaseIds.length)invoiceFail('原图片订购单关联已变化，请先核对',409);
 }
 if(!purchases.length){
  const single=await db.collection<Purchase>('purchases').findOne({id:orderId,orderRef:{$exists:false}},{session});
  if(single){
   const grouped=await db.collection('purchase_import_sources').findOne({'registered.purchaseIds':single.id},{session,projection:{_id:1}});
   if(grouped)invoiceFail('请从完整订购单发起整单付款',409);
   purchases=[single];
  }
 }
 if(!purchases.length)invoiceFail('订购单不存在',404);
 purchases.sort((a,b)=>a.id.localeCompare(b.id));
 const beers=await db.collection('beers').find({id:{$in:purchases.map(p=>p.beerId)}},{session,projection:{id:1,name:1}}).toArray();
 const names=new Map<string,string>(beers.map(b=>[b.id,b.name]));
 const snapshot=orderPaymentSnapshot(purchases,names),supplierId=purchases[0].supplierId;
 const supplier=await db.collection('suppliers').findOne({_id:supplierId as any},{session,projection:{name:1,status:1}});
 if(!supplier||supplier.status!=='active')snapshot.blockers.push('供应商不存在或已停用，请先核对');
 const meta=await db.collection('store_meta').findOne({_id:'main' as any},{session,projection:{revision:1}});
 const invoice=await db.collection<BookingInvoice>(collection).findOne({_id:orderPaymentId(orderId)},{session});
 const ids=purchases.map(p=>p.id);
 if(snapshot.lines.some(line=>line.priceSource==='booking')&&(await listFeishuPaymentReceipts(db,ids,session)).length)
   snapshot.blockers.push('原订购单已关联飞书付款水单，请先查看原付款记录。');
 const other=await db.collection<BookingInvoice>(collection).findOne({_id:{$ne:orderPaymentId(orderId)},$and:[{status:{$ne:'draft'}},{$or:[{status:{$nin:['rejected','canceled']}},{'payments.0':{$exists:true}}]}],'rows.allocations.purchaseId':{$in:ids}},{session,projection:{_id:1}});
 if(other)snapshot.blockers.push('本单明细已有其他付款申请占用，请先核对原付款单');
 const settlements=await db.collection('supplier_settlements').find({'lines.purchaseId':{$in:ids}},{session,projection:{approvals:1,payments:1}}).toArray();
 if(settlements.some(s=>s.approvals?.some((a:any)=>['sending','pending','approved','unknown'].includes(a.status))))snapshot.blockers.push('本单已有结算审批，请先核对原审批，不能重复发起');
 const sourceIds=[...new Set(purchases.flatMap(p=>p.sourceItem?.submissionId?[p.sourceItem.submissionId]:[]))];
 if(sourceIds.length){
  const submissions=await db.collection('supplier_intake_submissions').find({_id:{$in:sourceIds} as any},{session,projection:{status:1}}).toArray();
  if(submissions.length!==sourceIds.length||submissions.some(s=>s.status!=='accepted'))snapshot.blockers.push('供应商订购单尚未整单核对完成');
 }
 return {orderId,purchases,ids,sourceIds,supplierId,supplierName:String(supplier?.name||purchases[0].supplierName||''),number:purchases[0].orderRef?.number||'订购单 '+orderId,revision:Number(meta?.revision??0),invoice,...snapshot};
}
type Context=Awaited<ReturnType<typeof context>>;
async function attachmentCandidates(db:Db,ctx:Context,session?:ClientSession){
 const result:Attachment[]=[];
 const originals=await db.collection('purchase_order_originals').find({orderId:ctx.orderId},{session,projection:{source:1,name:1,mimeType:1,sha256:1}}).limit(20).toArray();
 for(const f of originals)result.push({key:'original:'+f.source,kind:'original',id:f.source,name:f.name,mimeType:f.mimeType,sha256:f.sha256});
 const imports=await db.collection('purchase_import_sources').find({'registered.purchaseIds':{$in:ctx.ids}},{session,projection:{name:1,mimeType:1,sha256:1}}).limit(10).toArray();
 for(const f of imports)result.push({key:'import:'+f._id,kind:'import',id:String(f._id),name:f.name,mimeType:f.mimeType,sha256:f.sha256});
 if(ctx.sourceIds.length){
  const submissions=await db.collection('supplier_intake_submissions').find({_id:{$in:ctx.sourceIds} as any,supplierId:ctx.supplierId},{session,projection:{documentIds:1}}).toArray();
  const fileIds=[...new Set(submissions.flatMap(s=>s.documentIds||[]))];
  const files=await db.collection('supplier_intake_files').find({_id:{$in:fileIds} as any,supplierId:ctx.supplierId,kind:'purchase-order'},{session,projection:{name:1,type:1,sha256:1}}).limit(10).toArray();
  for(const f of files)result.push({key:'supplier:'+f._id,kind:'supplier',id:String(f._id),name:f.name,mimeType:f.type,sha256:f.sha256});
 }
 const sources=await db.collection('feishu_approval_sources').find({'links.orderId':ctx.orderId,status:'APPROVED'},{session,projection:{links:1}}).limit(10).toArray();
 for(const source of sources){
  const link=source.links?.find((l:any)=>l.orderId===ctx.orderId);
  if(!link?.versionId)continue;
  const version=await db.collection('feishu_approval_versions').findOne({_id:link.versionId,sourceId:source._id},{session,projection:{'files.dataBase64':0}});
  for(const f of version?.files||[])if(f.status==='saved'&&!f.paymentComment&&result.length<20)result.push({key:'feishu:'+source._id+':'+version!._id+':'+f.id,kind:'feishu',id:String(source._id),versionId:String(version!._id),fileId:f.id,name:f.name,mimeType:f.mimeType,sha256:f.sha256});
 }
 return result.slice(0,20);
}
async function readAttachment(db:Db,ctx:Context,key:string,session?:ClientSession){
 const source=(await attachmentCandidates(db,ctx,session)).find(a=>a.key===key);
 if(!source)invoiceFail('原单不属于当前订购单或关联已变化，请重新选择',409);
 let data:string|undefined;
 if(source.kind==='original')data=(await db.collection('purchase_order_originals').findOne({orderId:ctx.orderId,source:source.id},{session}))?.dataBase64;
 if(source.kind==='import')data=(await db.collection('purchase_import_sources').findOne({_id:source.id as any},{session,projection:{imageBase64:1}}))?.imageBase64;
 if(source.kind==='supplier')data=(await db.collection('supplier_intake_files').findOne({_id:source.id as any,supplierId:ctx.supplierId,kind:'purchase-order'},{session,projection:{dataBase64:1}}))?.dataBase64;
 if(source.kind==='feishu')data=(await db.collection('feishu_approval_versions').findOne({_id:source.versionId as any,sourceId:source.id},{session}))?.files?.find((f:any)=>f.id===source.fileId&&f.status==='saved')?.dataBase64;
 if(typeof data!=='string')invoiceFail('原件不可读取，请重新上传',409);
 const bytes=Buffer.from(data,'base64');
 if(!bytes.length||bytes.length>PURCHASE_IMPORT_IMAGE_LIMIT||hash(bytes)!==source.sha256)invoiceFail('原件完整性或大小检查未通过，请重新上传',409);
 return {bytes,mimeType:source.mimeType,name:source.name,sha256:source.sha256};
}
function invoiceView(doc:BookingInvoice|null){
 if(!doc)return null;
 const {requestId,sha256,_id,orderPaymentMutations,orderPaymentAttempts,...visible}=doc;
 const link=(pc:boolean)=>'https://applink.feishu.cn/client/mini_program/open?appId=cli_9cb844403dbb9108&path='+encodeURIComponent((pc?'pc/pages/in-process/index':'pages/detail/index')+'?instanceId='+doc.instanceCode);
 return {...visible,id:_id,attachmentUrl:'/api/procurement/booking-invoices/'+_id+'/file',...(doc.instanceCode?{approvalUrl:link(false),approvalDesktopUrl:link(true)}:{}),
  attempts:orderPaymentAttempts?.map(a=>({status:a.status,instanceCode:a.instanceCode,at:a.updatedAt,paymentDate:a.orderPayment.paymentDate,amountCents:a.rows.reduce((n,r)=>n+r.amountCents,0)}))||[]};
}
function providerFor(request:Request,user:AuthorizedActor,deps:Dependencies){
 const provider=(deps.provider||bookingApprovalProvider)(user.id);
 return {...provider,
  inspectOrderPayment:(...args:Parameters<typeof provider.inspectOrderPayment>)=>withProviderBudget(request,'employee:'+user.id,()=>provider.inspectOrderPayment(...args)),
  create:(...args:Parameters<typeof provider.create>)=>withProviderBudget(request,'employee:'+user.id,()=>provider.create(...args)),
  read:(...args:Parameters<typeof provider.read>)=>withProviderBudget(request,'employee:'+user.id,()=>provider.read(...args)),
 };
}
async function inspect(request:Request,user:AuthorizedActor,ctx:Context,deps:Dependencies){
 const applicant=await(deps.applicant||resolveFeishuApplicant)(user.id);
 try{return {applicant,capability:await providerFor(request,user,deps).inspectOrderPayment(applicant,{id:ctx.supplierId,name:ctx.supplierName})};}
 catch{return {applicant,capability:{ready:false,message:'暂时无法核对飞书配置，可保存核对资料后重试',blockingReasons:['暂时无法核对飞书配置'],applicantMapped:!!applicant,formFingerprint:undefined}};}
}
async function workspace(request:Request,user:AuthorizedActor,orderId:string,deps:Dependencies){
 const db:Db=await getDb(),ctx=await context(db,orderId),check=await inspect(request,user,ctx,deps),sources=await attachmentCandidates(db,ctx);
 const fresh=await identity(request,true);
 if(fresh.id!==user.id||fresh.authSessionId!==user.authSessionId||fresh.passwordVersion!==user.passwordVersion)invoiceFail('登录已变化，请重新载入',401);
 return {revision:ctx.revision,order:{id:ctx.orderId,number:ctx.number,supplierId:ctx.supplierId,supplierName:ctx.supplierName,totalCents:ctx.totalCents,settlementTerms:ctx.settlementTerms,lines:ctx.lines,paid:ctx.paid},
  invoice:invoiceView(ctx.invoice),attachments:sources.map(({key,name,mimeType})=>({key,name,mimeType,url:'/api/procurement/order-approvals?orderId='+encodeURIComponent(orderId)+'&attachment='+encodeURIComponent(key)})),
  capability:check.capability,blockingReasons:[...new Set(ctx.blockers)]};
}
export async function readOrderPayment(request:Request,deps:Dependencies={}){
 const user=await identity(request,true),params=new URL(request.url).searchParams,orderId=params.get('orderId')||'';
 if(!validOrder(orderId))invoiceFail('订购单编号无效');
 const attachment=params.get('attachment');
 if(attachment){
  const db:Db=await getDb(),ctx=await context(db,orderId),file=await readAttachment(db,ctx,attachment);
  const fresh=await identity(request,true);if(fresh.authSessionId!==user.authSessionId||fresh.passwordVersion!==user.passwordVersion||fresh.id!==user.id)invoiceFail('登录已变化',401);
  return new Response(file.bytes,{headers:{'Content-Type':file.mimeType,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",'Content-Disposition':"inline; filename*=UTF-8''"+encodeURIComponent(file.name)}});
 }
 return reply(await workspace(request,user,orderId,deps));
}
async function save(request:Request,user:AuthorizedActor,input:any,upload:Awaited<ReturnType<typeof validatePurchaseImportImage>>|undefined,deps:Dependencies){
 if(Object.keys(input).some(k=>!['action','orderId','revision','version','paymentDate','settlementTerms','attachmentKey','confirmed'].includes(k))||input.confirmed!==true||!Number.isSafeInteger(input.revision)||!Number.isSafeInteger(input.version)||input.version<0||!['cash','monthly'].includes(input.settlementTerms))invoiceFail('请核对整单金额、支付日期、结算方式和原件');
 assertOrderPaymentDate(input.paymentDate);
 const key=request.headers.get('Idempotency-Key');if(!key||key.length>120)invoiceFail('请求标识无效，请重新核对');
 if(!upload&&(typeof input.attachmentKey!=='string'||input.attachmentKey.length>600))invoiceFail('请选择原单或补传图片');
 const token=hash(JSON.stringify([user.id,key])),fingerprint=hash(JSON.stringify({...input,fileHash:upload?.sha256}));
 const db:Db=await getDb(),initial=await context(db,input.orderId),check=await inspect(request,user,initial,deps);
 return transaction(user,permissions,async(db,session)=>{
  const ctx=await context(db,input.orderId,session),doc=ctx.invoice;
  const previous=doc?.orderPaymentMutations?.find(m=>m.key===token);
  if(previous){if(previous.fingerprint!==fingerprint)invoiceFail('同一请求标识不能改变付款申请内容',409);return doc;}
  if(ctx.revision!==input.revision)invoiceFail('订购单已变化，请刷新后重新核对',409);
  if((doc?.version||0)!==input.version)invoiceFail('付款申请已变化，请刷新后重新核对',409);
  if(ctx.blockers.length)invoiceFail(ctx.blockers[0],409);
  if(doc&&(!['matched','failed','rejected','canceled','draft'].includes(doc.status)||doc.payments?.length))invoiceFail('已有审批正在办理或已有付款，请先查看原申请',409);
  if(doc?.orderPayment&&doc.orderPayment.applicantId!==user.id)invoiceFail('本次申请由其他员工准备，请原发起人继续办理',403);
  const bound=await(deps.applicant||resolveFeishuApplicant)(user.id,db,session);
  if(JSON.stringify(bound)!==JSON.stringify(check.applicant))invoiceFail('飞书账号关联已变化，请重新核对',409);
  let file;
  if(upload)file=upload;
  else if(input.attachmentKey==='saved'&&doc){
   const archived=await db.collection<{_id:string;dataBase64:string}>(fileCollection).findOne({_id:doc.sha256},{session});
   if(!archived)invoiceFail('已保存原件不可读取，请补传图片',409);
   const bytes=Buffer.from(archived.dataBase64,'base64');if(hash(bytes)!==doc.sha256)invoiceFail('已保存原件校验失败',409);
   file={bytes,name:doc.name,mimeType:doc.mimeType,sha256:doc.sha256};
  }else file=await readAttachment(db,ctx,input.attachmentKey,session);
  if(!['image/png','image/jpeg','image/webp'].includes(file.mimeType))invoiceFail('现有飞书付款表单只接受图片，请补传 PNG、JPG 或 WebP 原单图片');
  if(!file.bytes.length||file.bytes.length>PURCHASE_IMPORT_IMAGE_LIMIT)invoiceFail('原单图片须在5MiB以内',413);
  const sourceAttachment=!upload&&input.attachmentKey==='saved'&&doc?.orderPayment?.sourceAttachment?doc.orderPayment.sourceAttachment:{key:upload?'upload':input.attachmentKey,name:file.name,mimeType:file.mimeType,sha256:file.sha256};
  const originalFile=file;
  if(file.mimeType==='image/webp'){
   const bytes=await sharp(file.bytes,{limitInputPixels:16000000}).png().toBuffer();
   if(bytes.length>PURCHASE_IMPORT_IMAGE_LIMIT)invoiceFail('原单转为飞书支持的 PNG 后超过5MiB，请压缩后重新上传',413);
   file={bytes,name:file.name.replace(/\.webp$/i,'')+'.png',mimeType:'image/png',sha256:hash(bytes)};
  }
  const now=new Date().toISOString();
  const orderPayment={sourceAttachment,purchaseIds:ctx.ids,orderId:ctx.orderId,orderNumber:ctx.number,snapshotHash:ctx.snapshotHash,paymentDate:input.paymentDate,settlementTerms:input.settlementTerms as 'cash'|'monthly',applicantId:user.id,
   applicantOpenId:bound?.openId||'',appFingerprint:bound?.appFingerprint||'',definitionFingerprint:check.capability.formFingerprint||''};
  const attempts=doc?.orderPaymentAttempts||[];
  if(doc?.orderPayment&&['rejected','canceled','failed'].includes(doc.status))attempts.push({orderPayment:doc.orderPayment,rows:doc.rows,status:doc.status,instanceCode:doc.instanceCode,requestId:doc.requestId,sha256:doc.sha256,name:doc.name,mimeType:doc.mimeType,updatedAt:doc.updatedAt});
  const value:BookingInvoice={_id:orderPaymentId(ctx.orderId),supplierId:ctx.supplierId,supplierName:ctx.supplierName,name:file.name,mimeType:file.mimeType,sha256:file.sha256,rows:ctx.rows,version:(doc?.version||0)+1,status:'matched',createdAt:doc?.createdAt||now,createdBy:doc?.createdBy||user.id,updatedAt:now,requestId:randomUUID(),orderPayment,orderPaymentAttempts:attempts,
   orderPaymentMutations:[...(doc?.orderPaymentMutations||[]),{key:token,fingerprint}].slice(-100)};
  await db.collection<{_id:string;dataBase64:string}>(fileCollection).updateOne({_id:originalFile.sha256},{$setOnInsert:{dataBase64:originalFile.bytes.toString('base64')}},{upsert:true,session});
  await db.collection<{_id:string;dataBase64:string}>(fileCollection).updateOne({_id:file.sha256},{$setOnInsert:{dataBase64:file.bytes.toString('base64')}},{upsert:true,session});
  await db.collection<BookingInvoice>(collection).replaceOne({_id:value._id},value,{upsert:true,session});
  await audit(db,session,user,'orderPayment.save',ctx.orderId,{invoiceId:value._id,amountCents:ctx.totalCents,version:value.version});
  return value;
 });
}
/** Also called by the legacy submit route: an alternate endpoint cannot bypass the whole-order checks. */
export async function validateOrderPaymentSubmission(db:Db,session:ClientSession,user:AuthorizedActor,doc:BookingInvoice,resolve:typeof resolveFeishuApplicant=resolveFeishuApplicant){
 const snapshot=doc.orderPayment;if(!snapshot)return;
 if(snapshot.applicantId!==user.id)invoiceFail('请由本次付款申请的原发起人提交或重试',403);
 const ctx=await context(db,snapshot.orderId,session);
 if(ctx.blockers.length)invoiceFail(ctx.blockers[0],409);
 if(ctx.snapshotHash!==snapshot.snapshotHash||JSON.stringify(ctx.rows)!==JSON.stringify(doc.rows))invoiceFail('送审前订购明细、金额或酒款已变化，请重新保存核对',409);
 const bound=await resolve(user.id,db,session);
 if(!bound||bound.openId!==snapshot.applicantOpenId||bound.appFingerprint!==snapshot.appFingerprint||!snapshot.definitionFingerprint)invoiceFail('飞书发起人或表单关联已变化，请重新保存核对',409);
}
export async function mutateOrderPayment(request:Request,deps:Dependencies={}){
 if(!sameOrigin(request))invoiceFail('来源不匹配',403);
 const user=await identity(request,true);
 let input:any,upload:Awaited<ReturnType<typeof validatePurchaseImportImage>>|undefined;
 if(request.headers.get('content-type')?.startsWith('multipart/form-data;')){
  const raw=await readPurchaseImportBody(request,PURCHASE_IMPORT_IMAGE_LIMIT+65536),data=await new Response(raw,{headers:{'Content-Type':request.headers.get('content-type')!}}).formData();
  input={};
  for(const [key,value] of data){if(key==='file')continue;if(Object.hasOwn(input,key)||typeof value!=='string')invoiceFail('上传参数无效');input[key]=value;}
  if(data.getAll('file').length!==1||!(data.get('file') instanceof File))invoiceFail('请选择一张原单图片');
  input.revision=Number(input.revision);input.version=Number(input.version);input.confirmed=input.confirmed==='true';
  upload=await validatePurchaseImportImage(data.get('file') as File);
 }else input=JSON.parse((await readPurchaseImportBody(request,10000)).toString());
 if(!input||!validOrder(input.orderId))invoiceFail('订购单编号无效');
 if(input.action==='save')await save(request,user,input,upload,deps);
 else{
  if(Object.keys(input).some(k=>!['action','orderId','id','version','confirmed'].includes(k))||input.id!==orderPaymentId(input.orderId)||!Number.isSafeInteger(input.version)||input.version<1||input.confirmed!==true)invoiceFail('请重新读取并核对原付款申请');
  const db:Db=await getDb(),doc=await db.collection<BookingInvoice>(collection).findOne({_id:input.id});
  if(!doc?.orderPayment||doc.orderPayment.orderId!==input.orderId)invoiceFail('订单付款申请不存在',404);
  const provider=providerFor(request,user,deps);
  if(input.action==='submit')await submitBookingInvoice(user,input,provider,deps.applicant);
  else if(input.action==='refresh'){if(!['draft','matched','failed'].includes(doc.status))await syncBookingSubmission(user,doc,provider);}
  else invoiceFail('不支持的付款申请操作');
 }
 return reply(await workspace(request,user,input.orderId,deps));
}

