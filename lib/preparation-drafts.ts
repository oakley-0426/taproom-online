import {createHash} from 'node:crypto';
import type {ClientSession,Db} from 'mongodb';
import {getClient,getDb} from '../scripts/mongo.mjs';
import {actor,sameOrigin} from './auth';
import {audit,authorizeCommit,PermissionError,requirePermissions,type AuthorizedActor} from './authorization';
import {PurchaseImportError,readPurchaseImportBody} from './purchase-import-db';
import {PreparationError,preparationKey,preparationSaveInput} from './preparation-validation';
import type {PreparationDraft} from './preparation-types';
import {readPreparationSyncStatus} from './preparation-sync';

export const preparationDraftReadPermissions=['purchase.view','beer.view','catalog.view','supplier.view'] as const;
export const preparationDraftPermissions=[...preparationDraftReadPermissions,'purchase.edit'] as const;
export const preparationDraftCollection='preparation_drafts';
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
export const preparationDraftId=(userId:string,key:string)=>hash(JSON.stringify(['preparation-draft',userId,key]));
type DraftDocument=PreparationDraft&{_id:string;createdBy:string;createdAt:string};
const view=(document:DraftDocument):PreparationDraft=>({key:document.key,version:document.version,payload:document.payload,updatedAt:document.updatedAt});
const response=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
async function requireActor(request:Request,write=false){const user=await actor(request);if(!user)throw new PreparationError('请先登录',401);requirePermissions(user,write?preparationDraftPermissions:preparationDraftReadPermissions);return user;}
async function transaction<T>(user:AuthorizedActor,work:(db:Db,session:ClientSession)=>Promise<T>,write=false){
  const db=await getDb(),session=(await getClient()).startSession();
  try{return (await session.withTransaction(async()=>{await authorizeCommit(db,session,user,write?preparationDraftPermissions:preparationDraftReadPermissions);return work(db,session);},{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}}))!;}
  finally{await session.endSession();}
}
export async function readPreparationDraft(user:AuthorizedActor,key:string){
  requirePermissions(user,preparationDraftReadPermissions);preparationKey(key);
  return transaction(user,async(db,session)=>{const document=await db.collection<DraftDocument>(preparationDraftCollection).findOne({_id:preparationDraftId(user.id,key),createdBy:user.id},{session});return document?view(document):null;});
}
export async function savePreparationDraft(user:AuthorizedActor,input:unknown,requestKey:string){
  requirePermissions(user,preparationDraftPermissions);preparationKey(requestKey,'请求标识');
  const {key,expectedVersion,payload}=preparationSaveInput(input),id=preparationDraftId(user.id,key);
  const token=`${user.id}:preparation-draft:${requestKey}`,fingerprint=hash(JSON.stringify({key,expectedVersion,payload}));
  try{return await transaction(user,async(db,session)=>{
    const prior=await db.collection('idempotency_requests').findOne({_id:token as any},{session});
    if(prior){if(prior.hash!==fingerprint)throw new PreparationError('同一请求标识不能保存不同草稿内容',409);return prior.result.draft as PreparationDraft;}
    const previous=await db.collection<DraftDocument>(preparationDraftCollection).findOne({_id:id,createdBy:user.id},{session});
    if((previous?.version||0)!==expectedVersion)throw new PreparationError('草稿已在另一页面更新，请先恢复最新草稿再保存',409);
    const now=new Date().toISOString(),draft:DraftDocument={_id:id,key,createdBy:user.id,createdAt:previous?.createdAt||now,version:expectedVersion+1,payload,updatedAt:now};
    if(previous){const result=await db.collection<DraftDocument>(preparationDraftCollection).replaceOne({_id:id,createdBy:user.id,version:expectedVersion},draft,{session});if(result.modifiedCount!==1)throw new PreparationError('草稿已更新，请重新读取',409);}
    else await db.collection<DraftDocument>(preparationDraftCollection).insertOne(draft,{session});
    const result=view(draft);
    await db.collection('idempotency_requests').insertOne({_id:token as any,key:token,hash:fingerprint,result:{draft:result}},{session});
    await audit(db,session,user,'preparationDraftSave',id,{version:draft.version,stage:payload.activeStage});
    return result;
  },true);}catch(error){if((error as any)?.code===11000)throw new PreparationError('草稿已由另一项操作保存，请重新读取',409);throw error;}
}
function failure(error:unknown){
  if(error instanceof PreparationError||error instanceof PurchaseImportError)return response({message:error.message},error.status);
  if(error instanceof PermissionError)return response({message:error.message,code:'permission_denied'},403);
  if(error instanceof SyntaxError)return response({message:'请求格式错误'},400);
  return response({message:'草稿保存状态暂时无法确认，请保留内容并使用原请求标识重试',outcomeUnknown:true},503);
}
export async function GET(request:Request){
  try{const user=await requireActor(request),key=preparationKey(new URL(request.url).searchParams.get('key'));return response({draft:await readPreparationDraft(user,key),sync:await readPreparationSyncStatus()});}catch(error){return failure(error);}
}
export async function POST(request:Request){
  if(!sameOrigin(request))return response({message:'来源不匹配'},403);
  try{const user=await requireActor(request,true),body=await readPurchaseImportBody(request,600000),input=JSON.parse(body.toString('utf8'));return response({draft:await savePreparationDraft(user,input,request.headers.get('Idempotency-Key')||'')});}catch(error){return failure(error);}
}
