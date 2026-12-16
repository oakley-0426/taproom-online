import {sourceMarkedPaid} from './booking-lines';
import {approvalAttachmentName,validateApprovalAttachment} from './feishu-approval-download';
import {FeishuApprovalError} from './feishu-approval-client';
import {createHash,randomUUID} from 'node:crypto';
import type {Db,ClientSession} from 'mongodb';
import {getDb} from '../scripts/mongo.mjs';
import {audit,PermissionError,requirePermissions,type AuthorizedActor} from './authorization';
import {sameOrigin} from './auth';
import {identity,transaction} from './supplier-settlement-db';
import {SupplierIntakeError} from './supplier-intake';
import {readPurchaseImportBody,validatePurchaseImportImage,PURCHASE_IMPORT_IMAGE_LIMIT,recognizePurchaseImport,PurchaseImportError} from './purchase-import-db';
import {withProviderBudget,ProviderBudgetError} from './provider-budget';
import {can} from './permissions';
import {canReviewPurchaseDocument} from './purchase-document';
import {checkRows,invoiceTotals,invoiceFail,type BookingInvoice,type InvoiceRow} from './booking-invoice';
import {bookingApprovalProvider,SubmissionRejected} from './booking-approval-client';
import {resolveFeishuApplicant} from './feishu-identity';

const pay=['purchase.view','purchase.pay','supplier.view'] as const;
const updated=()=>new Date().toISOString();
const sha=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
const invoices=(db:Db)=>db.collection<BookingInvoice>('booking_payment_invoices');
type PrivateFile={_id:string;dataBase64:string};
const files=(db:Db)=>db.collection<PrivateFile>('booking_payment_files');
const isId=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function view(doc:BookingInvoice) {
  const {_id,requestId,sha256,orderPaymentMutations,orderPaymentAttempts,...rest}=doc;
  return {...rest,id:_id,attachmentUrl:'/api/procurement/booking-invoices/'+_id+'/file'};
}
async function get(db:Db,id:unknown,session?:ClientSession) {
  if(!isId(id))invoiceFail('付款单不存在',404);
  const doc=await invoices(db).findOne({_id:id},{session});
  if(!doc)invoiceFail('付款单不存在',404);
  return doc;
}
function parseSupplier(value:unknown):string {
  if(typeof value!=='string'||!value.trim()||value.length>200)invoiceFail('请选择一家供应商');
  return value;
}
const response=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
export function invoiceError(e:unknown) {
  if(e instanceof ProviderBudgetError)return response({message:e.message},429);
  if(e instanceof PermissionError)return response({message:e.message},403);
  if(e instanceof SupplierIntakeError||e instanceof PurchaseImportError||e instanceof FeishuApprovalError)return response({message:e.message},e.status);
  if(e instanceof SubmissionRejected)return response({message:e.message},502);
  if(e instanceof SyntaxError)return response({message:'请求格式错误'},400);
  return response({message:'付款单暂时无法处理，输入已保留，请重新读取后重试'},503);
}
export async function listBookingInvoices(request:Request) {
  const user=await identity(request,true),supplierId=parseSupplier(new URL(request.url).searchParams.get('supplierId'));
  const db:Db=await getDb(),docs=await invoices(db).find({supplierId}).sort({updatedAt:-1}).toArray();
  return response({invoices:docs.map(view),capability:bookingApprovalProvider(user.id).capability});
}
export async function bookingInvoiceFile(request:Request,id:string) {
  await identity(request,true);
  const db:Db=await getDb(),doc=await get(db,id),file=await files(db).findOne({_id:doc.sha256});
  if(!file)invoiceFail('原件不存在',404);
  const bytes=Buffer.from(file.dataBase64,'base64');
  if(sha(bytes)!==doc.sha256)invoiceFail('原件完整性检查未通过',409);
  return new Response(bytes,{headers:{'Content-Type':doc.mimeType,'Content-Disposition':"inline; filename*=UTF-8''"+encodeURIComponent(doc.name),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});
}

type Dependencies={recognize?:Parameters<typeof recognizePurchaseImport>[2]['recognize'];provider?:typeof bookingApprovalProvider};
async function upload(request:Request,user:AuthorizedActor,deps:Dependencies) {
  const raw=await readPurchaseImportBody(request,PURCHASE_IMPORT_IMAGE_LIMIT+64*1024);
  const data=await new Response(raw,{headers:{'Content-Type':request.headers.get('content-type')!}}).formData();
  const supplierId=parseSupplier(data.get('supplierId')),file=data.get('file');
  if(!(file instanceof File)||[...data.entries()].length!==2)invoiceFail('请选择一张付款单和对应供应商');
  const source=file.type==='application/pdf'?await (async()=>{
    const bytes=Buffer.from(await file.arrayBuffer());await validateApprovalAttachment(bytes,'application/pdf');
    return {bytes,mimeType:'application/pdf' as const,name:approvalAttachmentName(file.name,'application/pdf'),sha256:sha(bytes)};
  })():await validatePurchaseImportImage(file);
  const id=sha(JSON.stringify([supplierId,source.sha256]));
  const result=await transaction(user,pay,async(db,session)=>{
    const old=await invoices(db).findOne({_id:id},{session});if(old)return {doc:old,existing:true};
    const supplier=await db.collection<{_id:string;name:string;status:string}>('suppliers').findOne({_id:supplierId,status:'active'},{session});
    if(!supplier)invoiceFail('供应商已停用或不存在',409);
    await files(db).updateOne({_id:source.sha256},{$setOnInsert:{dataBase64:source.bytes.toString('base64')}},{upsert:true,session});
    const now=updated();
    const doc:BookingInvoice={_id:id,supplierId,supplierName:supplier.name,name:source.name,mimeType:source.mimeType,sha256:source.sha256,
      rows:[],version:1,status:'draft',requestId:randomUUID(),createdAt:now,updatedAt:now,createdBy:user.id};
    await invoices(db).insertOne(doc,{session});await audit(db,session,user,'bookingInvoice.upload',id,{supplierId});
    return {doc,existing:false};
  });
  if(result.existing)return response({invoice:view(result.doc),reused:true});
  let warning='';let doc=result.doc;
  if(source.mimeType==='application/pdf'){warning='PDF 原件已保存，请对照原件核对并填写单据明细';}
  else if(can(user,'model.call')){
    try{
      const fresh=await identity(request,true);requirePermissions(fresh,['model.call']);
      const result=await withProviderBudget(request,'employee:'+fresh.id,()=>recognizePurchaseImport({data:source.bytes,mimeType:source.mimeType},request,{recognize:deps.recognize}));
      const draft=result.purchaseDocument;
      const rows:InvoiceRow[]=canReviewPurchaseDocument(draft)?draft.rows.map(r=>{
        const quantity=Number(r.count)||0,price=Math.round(Number(r.purchasePrice)*100);
        const amountCents=r.priceBasis==='line-total'?price:r.priceBasis==='per-keg'&&r.packaging==='keg'?price*quantity:0;
        return {id:r.id,name:r.name,liters:Number(r.milliliters)/1000||0,quantity,amountCents:amountCents||0,allocations:[]};
      }):[];
      if(rows.length){
        const current=await identity(request,true);requirePermissions(current,['model.call']);
        doc=await transaction(current,pay,async(db,session)=>{
          const saved=await invoices(db).findOneAndUpdate({_id:id,status:'draft',version:1},{$set:{rows,updatedAt:updated()},$inc:{version:1}},{session,returnDocument:'after'});
          return saved??await get(db,id,session);
        });
      } else warning='原件已保存，未识别到可核对的酒款，请手填明细';
    } catch {warning='原件已保存，识别未完成，可对照原件手填明细';}
  }else warning='原件已保存，当前账号可人工核对';
  await identity(request,true);
  return response({invoice:view(doc),warning});
}
async function validateAllocations(db:Db,session:ClientSession,doc:BookingInvoice,rows:InvoiceRow[],complete:boolean){
  const sums=invoiceTotals(rows),ids=[...sums.keys()];
  const purchases=await db.collection('purchases').find({id:{$in:ids}},{session}).toArray();
  if(purchases.length!==ids.length||purchases.some(p=>p.supplierId!==doc.supplierId))invoiceFail('只能匹配所选供应商的具体订购明细',409);
  if(purchases.some(p=>sourceMarkedPaid(p.booking)))invoiceFail('源表已标记付款，请核对原实付凭证，不能重复匹配付款申请',409);
  const byId=new Map(purchases.map(p=>[p.id,p]));
  for(const row of rows)if(row.confirmAlias){
    const targets=row.allocations.map(a=>byId.get(a.purchaseId));
    if(!targets.length||!targets[0]?.beerId||new Set(targets.map(p=>p?.beerId)).size!==1||targets.some(p=>p?.liters!==row.liters))invoiceFail('确认别名前请核对同一酒款和桶规格');
  }
  if(complete){
    const others=await invoices(db).find({_id:{$ne:doc._id},supplierId:doc.supplierId,$and:[{status:{$ne:'draft'}},{$or:[{status:{$nin:['rejected','canceled']}},{'payments.0':{$exists:true}}]}],'rows.allocations.purchaseId':{$in:ids}},{session,projection:{rows:1}}).toArray();
    const reserved=invoiceTotals(others.flatMap(d=>d.rows));
    for(const p of purchases) {
      const requested=sums.get(p.id)!;
      if(!p.booking&&p.paymentStatus==='paid') invoiceFail('已付清的订购明细无法重复申请',409);
      if(requested.quantity+(reserved.get(p.id)?.quantity||0)>p.count-(p.booking?.cancelled||0))invoiceFail('本次分配超过剩余可匹配桶数，请核对已取消及已占用明细',409);
    }
  }
  return new Map<string,string>(purchases.map(p=>[p.id,p.orderRef?.number||p.id]));
}
async function saveMatch(user:AuthorizedActor,input:any,complete:boolean){
  const rows=checkRows(input.rows,complete);
  return transaction(user,pay,async(db,session)=>{
    const doc=await get(db,input.id,session),status=complete?'matched':'draft';
    if(doc.orderPayment)invoiceFail('整单付款申请请从原订购单核对，不能拆分或修改分配',409);
    if(doc.status===status&&JSON.stringify(rows)===JSON.stringify(doc.rows))return doc;
    if(input.version!==doc.version||!['draft','matched','failed'].includes(doc.status)||doc.payments?.length)invoiceFail('单据已变化或已有付款/审批，请重新核对',409);
    await validateAllocations(db,session,doc,rows,complete);
    const at=updated();
    await invoices(db).updateOne({_id:doc._id,version:doc.version},{$set:{rows,status,message:'',updatedAt:at},$inc:{version:1}},{session});
    await audit(db,session,user,'bookingInvoice.'+status,doc._id,{previous:doc.rows,rows});
    return get(db,doc._id,session);
  });
}
export async function syncBookingSubmission(user:AuthorizedActor,doc:BookingInvoice,provider:ReturnType<typeof bookingApprovalProvider>){
  const result=await provider.read(doc);
  return transaction(user,pay,async(db,session)=>{
    const current=await get(db,doc._id,session);
    if(current.version!==doc.version)return current;
    if(!result){
      // A missing instance can be caused by provider delay. Retry uses the same UUID after lookup.
      return current;
    }
    if(current.status===result.status&&current.instanceCode===result.instanceCode)return current;
    await invoices(db).updateOne({_id:current._id},{$set:{...result,message:'',updatedAt:updated()},$inc:{version:1}},{session});
    await audit(db,session,user,'bookingInvoice.refresh',current._id,{status:result.status,instanceCode:result.instanceCode});
    return get(db,current._id,session);
  });
}
export async function submitBookingInvoice(user:AuthorizedActor,input:any,provider:ReturnType<typeof bookingApprovalProvider>,resolve:typeof resolveFeishuApplicant=resolveFeishuApplicant){
  const db:Db=await getDb();let original=await get(db,input.id);
  const recoveringUnknown=['unknown','submitting'].includes(original.status);
  if(original.orderPayment&&input.confirmed!==true)invoiceFail('请核对并明确确认本次整单付款审批');
  if(original.orderPayment&&original.orderPayment.applicantId!==user.id)invoiceFail('请由原发起人提交或重试本次付款申请',403);
  if(['submitted','approved','rejected','canceled'].includes(original.status))return original;
  if(original.status==='submitting'&&Date.now()-Date.parse(original.updatedAt)<90000)return original;
  if(['submitting','unknown'].includes(original.status)){
    original=await syncBookingSubmission(user,original,provider);
    if(!['submitting','unknown'].includes(original.status))return original;
  }
  if(original.orderPayment){
    const applicant=await resolve(user.id);
    const preflight=await provider.inspectOrderPayment(applicant,{id:original.supplierId,name:original.supplierName});
    if(!preflight.ready)invoiceFail(preflight.message,503);
    if(preflight.formFingerprint!==original.orderPayment.definitionFingerprint)invoiceFail('付款表单已变化，请重新保存核对',409);
  }else if(!provider.capability.ready)invoiceFail(provider.capability.message,503);
  const locked=await transaction(user,pay,async(db,session)=>{
    const doc=await get(db,input.id,session);
    if(doc.version!==original.version)return {doc};
    if(doc.version!==input.version)invoiceFail('单据版本已变化，请刷新后核对',409);
    if(!['matched','failed','unknown','submitting'].includes(doc.status)||doc.payments?.length)invoiceFail('请先保存完整匹配，核对后提交付款审批',409);
    if(doc.orderPayment){
      const {validateOrderPaymentSubmission}=await import('./order-payment-db');
      await validateOrderPaymentSubmission(db,session,user,doc,resolve);
    }
    const numbers=await validateAllocations(db,session,doc,checkRows(doc.rows,true),true);
    const file=await files(db).findOne({_id:doc.sha256},{session});
    if(!file)invoiceFail('申请原件不存在',409);
    const bytes=Buffer.from(file.dataBase64,'base64');
    if(sha(bytes)!==doc.sha256)invoiceFail('申请原件校验失败',409);
    await invoices(db).updateOne({_id:doc._id},{$set:{status:'submitting',message:'',updatedAt:updated()},$inc:{version:1}},{session});
    await audit(db,session,user,'bookingInvoice.submit',doc._id,{requestId:doc.requestId,amountCents:doc.rows.reduce((n,r)=>n+r.amountCents,0)});
    return {doc:await get(db,doc._id,session),bytes,numbers};
  });
  if(!locked.bytes||!locked.numbers)return locked.doc;
  let next:Partial<BookingInvoice>;
  try{
    const instanceCode=await provider.create(locked.doc,locked.bytes,locked.numbers);
    next={status:'submitted',instanceCode,message:''};
  }catch(error){next=error instanceof SubmissionRejected&&!recoveringUnknown?{status:'failed',message:error.message}:{status:'unknown',message:'发起结果待查询，请刷新原申请后重试'};}
  // Persist the external outcome even if the initiating session expired during the call.
  await invoices(db).updateOne({_id:locked.doc._id,requestId:locked.doc.requestId,status:'submitting'},{$set:{...next,updatedAt:updated()},$inc:{version:1}});
  return get(db,locked.doc._id);
}
export async function mutateBookingInvoice(request:Request,deps:Dependencies={}) {
  if(!sameOrigin(request))invoiceFail('来源不匹配',403);
  const user=await identity(request,true);
  if(request.headers.get('content-type')?.startsWith('multipart/form-data;'))return upload(request,user,deps);
  const input=JSON.parse((await readPurchaseImportBody(request,256*1024)).toString());
  if(input?.action==='inspectDefinition'&&Object.keys(input).length===1){
    const p=(deps.provider||bookingApprovalProvider)(user.id);
    return response({definition:await withProviderBudget(request,'employee:'+user.id,async()=>p.inspectDefinition(await resolveFeishuApplicant(user.id)))});
  }
  if(!input||!isId(input.id)||!Number.isSafeInteger(input.version)||input.version<1)invoiceFail('请重新读取付款单后操作');
  if(input.action==='save'||input.action==='saveDraft')return response({invoice:view(await saveMatch(user,input,input.action==='save'))});
  let provider=(deps.provider||bookingApprovalProvider)(user.id);
  const currentInvoice=await get(await getDb(),input.id);
  if(currentInvoice.orderPayment){
    const raw=provider;
    provider={...raw,
      inspectOrderPayment:(...args:Parameters<typeof raw.inspectOrderPayment>)=>withProviderBudget(request,'employee:'+user.id,()=>raw.inspectOrderPayment(...args)),
      create:(...args:Parameters<typeof raw.create>)=>withProviderBudget(request,'employee:'+user.id,()=>raw.create(...args)),
      read:(...args:Parameters<typeof raw.read>)=>withProviderBudget(request,'employee:'+user.id,()=>raw.read(...args)),
    };
  }
  if(input.action==='submit')return response({invoice:view(await submitBookingInvoice(user,input,provider))});
  if(input.action==='refresh'){
    const doc=await get(await getDb(),input.id);
    if(['draft','matched','failed'].includes(doc.status))return response({invoice:view(doc)});
    return response({invoice:view(await syncBookingSubmission(user,doc,provider))});
  }
  invoiceFail('不支持的付款单操作');
}

