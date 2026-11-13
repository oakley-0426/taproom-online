import {createHash} from 'node:crypto';
import {reserveProviderWork,ProviderBudgetError} from './provider-budget';
import type {Db} from 'mongodb';
import {actor,sameOrigin} from './auth';
import {PermissionError,requirePermissions,type AuthorizedActor} from './authorization';
import {getDb} from '../scripts/mongo.mjs';
import {feishuApprovalPermissions} from './feishu-approval-db';
import type {FeishuApprovalSource,FeishuApprovalVersion} from './feishu-approval-store-types';
import {PurchaseImportError,readPurchaseImportBody} from './purchase-import-db';
import {recognizeSystemAssistantImage,systemAssistantMediaStatus,SystemAssistantModelError} from './system-assistant-tencent';
import {normalizeTencentImageData} from './tap-control-tencent-tokenhub';
import {TapRecognitionError,type TapImageInput} from './tap-control-recognition';
import {reserveTapRecognitionRequest,TapRecognitionRequestError} from './tap-control-tencent-runtime';

const required=[...feishuApprovalPermissions,'model.call'] as const;
const validId=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const imageMimes=['image/jpeg','image/png','image/webp'];
const imageLimit=5*1024*1024;
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
class FeishuPurchaseImageError extends Error{constructor(message:string,readonly status=400){super(message);}}
type Reference={sourceId:string;versionId:string;fileId:string};
type Dependencies={recognize?:typeof recognizeSystemAssistantImage};
const identity=(user:AuthorizedActor)=>JSON.stringify([user.id,user.authSessionId||'',user.permissionVersion,user.passwordVersion,user.templateId,[...user.permissions].sort()]);

async function currentActor(request:Request,previous?:AuthorizedActor){
 const user=await actor(request);if(!user)throw new FeishuPurchaseImageError('请先登录',401);
 requirePermissions(user,required);
 if(previous&&identity(previous)!==identity(user)||request.headers.has('X-System-Assistant-User-Id')&&request.headers.get('X-System-Assistant-User-Id')!==user.id)throw new FeishuPurchaseImageError('账号或权限已变化，请重新核对图片',409);
 return user;
}

async function archivedImage(reference:Reference){
 const db:Db=await getDb(),source=await db.collection<FeishuApprovalSource>('feishu_approval_sources').findOne({_id:reference.sourceId});
 if(!source)throw new FeishuPurchaseImageError('审批来源不存在',404);
 if(source.status!=='APPROVED'||source.latestVersionId!==reference.versionId||!Number.isSafeInteger(source.sourceRevision))throw new FeishuPurchaseImageError('来源已更新或不再通过，请重新读取后选择当前图片',409);
 const version=await db.collection<FeishuApprovalVersion>('feishu_approval_versions').findOne({_id:reference.versionId,sourceId:reference.sourceId});
 const file=version?.files.find(item=>item.id===reference.fileId);
 if(!file||file.status!=='saved'||!file.dataBase64)throw new FeishuPurchaseImageError('图片尚未保存，请重新同步补采',404);
 if(file.paymentComment)throw new FeishuPurchaseImageError('这是付款评论中的凭证，请在对应采购明细的付款与水单中核对',422);
 if(file.mimeType==='application/pdf')throw new FeishuPurchaseImageError('目前请先将 PDF 对应页转换为图片，再从助手图片入口识别',415);
 if(!imageMimes.includes(file.mimeType))throw new FeishuPurchaseImageError('仅支持已保存的静态 JPG、PNG 或 WebP 图片',415);
 if(!Number.isSafeInteger(file.size)||file.size<1||file.size>imageLimit||file.dataBase64.length>Math.ceil(imageLimit/3)*4)throw new FeishuPurchaseImageError('归档图片超过 5 MiB 或大小无效',413);
 const bytes=Buffer.from(file.dataBase64,'base64');
 if(bytes.length!==file.size||bytes.toString('base64')!==file.dataBase64||!validId(file.sha256)||createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw new FeishuPurchaseImageError('附件完整性校验失败，请核对归档或重新同步',409);
 return {sourceRevision:source.sourceRevision,sha256:file.sha256,image:{data:bytes,mimeType:file.mimeType} as TapImageInput,name:file.name,number:source.number};
}

/** Reads a chosen immutable local archive only. It never fetches Feishu or changes an order. */
export function createFeishuPurchaseImageHandler(dependencies:Dependencies={}){
 return async function POST(request:Request){
  if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
  try{
   const user=await currentActor(request),raw=await readPurchaseImportBody(request,1000),input=JSON.parse(raw.toString('utf8'));
   if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==3||Object.keys(input).some(key=>!['sourceId','versionId','fileId'].includes(key))||!validId(input.sourceId)||!validId(input.versionId)||!validId(input.fileId))throw new FeishuPurchaseImageError('请选择有效的审批来源、当前版本和已保存图片');
   const reference:Reference={sourceId:input.sourceId,versionId:input.versionId,fileId:input.fileId};
   if(!dependencies.recognize&&!systemAssistantMediaStatus().image)throw new FeishuPurchaseImageError('图片理解尚未启用，请使用原订购页面人工录入',503);
   const snapshot=await archivedImage(reference),release=reserveTapRecognitionRequest(user.id,request.headers.get('X-System-Assistant-Request-Id'));
   let releaseBudget:(()=>Promise<void>)|undefined;try{
    releaseBudget=await reserveProviderWork(request,'employee:'+user.id);
    // Shared decoding also rejects animations before either real or injected recognition.
    await normalizeTencentImageData(snapshot.image,{signal:request.signal});
    const checkSource=async()=>{const current=await archivedImage(reference);if(current.sourceRevision!==snapshot.sourceRevision||current.sha256!==snapshot.sha256||current.image.mimeType!==snapshot.image.mimeType)throw new FeishuPurchaseImageError('审批来源或图片已变化，请重新读取并核对',409);};
    await currentActor(request,user);await checkSource();request.signal.throwIfAborted();
    const result=await(dependencies.recognize??recognizeSystemAssistantImage)(snapshot.image,{signal:request.signal});
    await checkSource();const fresh=await currentActor(request,user);request.signal.throwIfAborted();
    return reply({me:fresh,...result,source:{...reference,name:snapshot.name,number:snapshot.number}});
   }finally{release();await releaseBudget?.().catch(()=>{});}
  }catch(error){
   if(error instanceof FeishuPurchaseImageError||error instanceof PurchaseImportError||error instanceof SystemAssistantModelError||error instanceof TapRecognitionRequestError||error instanceof ProviderBudgetError)return reply({message:error.message},error.status);
   if(error instanceof PermissionError)return reply({message:error.message},403);
   if(error instanceof TapRecognitionError)return reply({message:error.message},error.code==='invalid_input'?400:503);
   if(error instanceof SyntaxError)return reply({message:'请求格式错误'},400);
   if(error instanceof Error&&error.name==='AbortError')return reply({message:'图片识别已取消，未办理任何订购'},499);
   return reply({message:'归档图片识别暂不可用，请保留当前选择后重试'},503);
  }
 };
}
