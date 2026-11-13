import {createHash} from 'node:crypto';
import type {ClientSession,Db} from 'mongodb';
import {getDb} from '../scripts/mongo.mjs';
import type {FeishuApprovalSource,FeishuApprovalStoredFile,FeishuApprovalVersion} from './feishu-approval-store-types';
import {identity} from './supplier-settlement-db';
import {PermissionError} from './authorization';
import {SupplierIntakeError,supplierFailure,supplierReply} from './supplier-intake';

export type FeishuPaymentReceiptRef={sourceId:string;versionId:string;fileId:string;sha256:string;sourceRevision:number};
export type FeishuPaymentReceipt=FeishuPaymentReceiptRef & {
  name:string;mimeType:string;size:number;url:string;needsReview:boolean;
  orderLinks:{orderId:string;orderNumber:string;purchaseIds:string[];versionId:string}[];
};
const sources='feishu_approval_sources',versions='feishu_approval_versions';
const digestPattern=/^[a-f0-9]{64}$/;
const unavailable=()=>new SupplierIntakeError('审批水单或订单关联已变化，请刷新并重新核对',409);

function view(source:FeishuApprovalSource,file:FeishuApprovalStoredFile,purchaseId:string):FeishuPaymentReceipt {
  const params=new URLSearchParams({sourceId:source._id,versionId:source.latestVersionId,fileId:file.id,purchaseId});
  return {sourceId:source._id,versionId:source.latestVersionId,fileId:file.id,sha256:file.sha256,sourceRevision:source.sourceRevision,
    name:file.name,mimeType:file.mimeType,size:file.size,url:'/api/procurement/order-payments/feishu-receipt?'+params,
    needsReview:source.links.some(link=>link.versionId!==source.latestVersionId),
    orderLinks:source.links.map(({orderId,orderNumber,purchaseIds,versionId})=>({orderId,orderNumber,purchaseIds,versionId}))};
}

/** Caller authorizes payment-proof access. The query uses the saved purchase IDs, including orders outside the archive's first page. */
export async function listFeishuPaymentReceipts(db:Db,purchaseId:string|string[],session?:ClientSession):Promise<FeishuPaymentReceipt[]>{
  const ids=Array.isArray(purchaseId)?purchaseId:[purchaseId];
  if(!ids.length)return [];
  const heads=await db.collection<FeishuApprovalSource>(sources).find({kind:'payment',status:'APPROVED','links.purchaseIds':{$in:ids}},{session}).sort({completedAt:-1,_id:1}).toArray();
  if(!heads.length)return [];
  const snapshots=await db.collection<FeishuApprovalVersion>(versions).find({_id:{$in:heads.map(head=>head.latestVersionId)}},{session,projection:{'files.dataBase64':0,fields:0}}).toArray();
  const byId=new Map(snapshots.map(version=>[version._id,version]));
  return heads.flatMap(source=>{
    const version=byId.get(source.latestVersionId);
    if(!version||version.sourceId!==source._id)throw unavailable();
    const matched=ids.find(id=>source.links.some(link=>link.purchaseIds.includes(id)))!;
    const seen=new Set<string>();
    return version.files.filter(file=>{
      if(file.status!=='saved'||file.paymentComment!==true||seen.has(file.sha256))return false;
      seen.add(file.sha256);return true;
    }).map(file=>view(source,file,matched));
  });
}
async function original(db:Db,source:FeishuApprovalSource,fileId:string,session?:ClientSession){
  const version=await db.collection<FeishuApprovalVersion>(versions).findOne({_id:source.latestVersionId,sourceId:source._id},{session,projection:{files:{$elemMatch:{id:fileId,status:'saved',paymentComment:true}}}});
  const file=version?.files?.[0];
  if(!file?.dataBase64)throw unavailable();
  const bytes=Buffer.from(file.dataBase64,'base64');
  if(bytes.length!==file.size||createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw new SupplierIntakeError('水单原件校验失败，请重读审批后核对',409);
  return {file,bytes,dataBase64:file.dataBase64};
}

/** Fence concurrent re-link, refresh or revoke against the caller's payment transaction. */
export async function resolveFeishuPaymentReceipt(db:Db,purchaseId:string|string[],ref:FeishuPaymentReceiptRef,session:ClientSession){
  const ids=Array.isArray(purchaseId)?purchaseId:[purchaseId];
  if(!session.inTransaction()||!ids.length||!ref||![ref.sourceId,ref.versionId,ref.fileId,ref.sha256].every(value=>typeof value==='string'&&digestPattern.test(value))||!Number.isSafeInteger(ref.sourceRevision))throw unavailable();
  const source=await db.collection<FeishuApprovalSource>(sources).findOne({_id:ref.sourceId,kind:'payment',status:'APPROVED',latestVersionId:ref.versionId,sourceRevision:ref.sourceRevision},{session});
  if(!source||!ids.every(id=>source.links.some(link=>link.versionId===ref.versionId&&link.purchaseIds.includes(id))))throw unavailable();
  const {file,dataBase64}=await original(db,source,ref.fileId,session);
  if(file.sha256!==ref.sha256)throw unavailable();
  const changed=await db.collection<FeishuApprovalSource>(sources).updateOne({_id:source._id,sourceRevision:ref.sourceRevision},{$inc:{paymentReadFence:1}},{session});
  if(!changed.modifiedCount)throw unavailable();
  return {receipt:view(source,file,ids[0]),dataBase64};
}

export async function readFeishuPaymentReceipt(request:Request){
  try{
    const who=await identity(request,true),db:Db=await getDb(),q=new URL(request.url).searchParams;
    const sourceId=q.get('sourceId'),versionId=q.get('versionId'),fileId=q.get('fileId'),purchaseId=q.get('purchaseId');
    if(!sourceId||!versionId||!fileId||![sourceId,versionId,fileId].every(id=>digestPattern.test(id))||!purchaseId||purchaseId.length>200)throw new SupplierIntakeError('水单不存在',404);
    const query={_id:sourceId,latestVersionId:versionId,kind:'payment' as const,status:'APPROVED' as const,'links.purchaseIds':purchaseId};
    const head=await db.collection<FeishuApprovalSource>(sources).findOne(query);
    if(!head)throw unavailable();
    const {file,bytes}=await original(db,head,fileId);
    const current=await identity(request,true);
    if(current.authSessionId!==who.authSessionId)throw new SupplierIntakeError('登录已变化',401);
    if(!await db.collection<FeishuApprovalSource>(sources).findOne({...query,sourceRevision:head.sourceRevision},{projection:{_id:1}}))throw unavailable();
    return new Response(new Uint8Array(bytes),{headers:{'Content-Type':file.mimeType,'Content-Length':String(file.size),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':"inline; filename*=UTF-8''"+encodeURIComponent(file.name),'Content-Security-Policy':"default-src 'none'; sandbox"}});
  }catch(error){return error instanceof PermissionError?supplierReply({message:error.message},403):supplierFailure(error);}
}
