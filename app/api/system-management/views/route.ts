import {hasAdministratorAccess} from '@/lib/permissions';
import {createHash} from 'node:crypto';
import {actor,sameOrigin} from '@/lib/auth';
import {authorizeCommit,audit,PermissionError,requirePermissions} from '@/lib/authorization';
import {getClient,getDb} from '@/scripts/mongo.mjs';
import {AnalyticsWorkspaceError,analyticsWorkspaceLimits,applyAnalyticsWorkspaceMutation,parseAnalyticsWorkspaceMutation,storedAnalyticsWorkspace,type AnalyticsWorkspaceMutation} from '@/lib/analytics-workspace';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const required=['inventory.view','beer.view','purchase.view','supplier.view','employee.view'] as const;
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}});
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
async function owner(request:Request){const user=await actor(request);if(!user)return null;if(!hasAdministratorAccess(user)||user.mustChangePassword)throw new PermissionError('仅完成改密的主管理员可配置数据看板');requirePermissions(user,required);return user;}
const failure=(error:unknown)=>error instanceof PermissionError?reply({message:error.message},403):error instanceof AnalyticsWorkspaceError?reply({message:error.message},error.status):reply({message:'看板配置暂时无法读取或保存，请保留当前编辑并重试'},503);

type MutationReceipt={keyHash:string;fingerprint:string;action:AnalyticsWorkspaceMutation['action'];version:number;viewId:string;at:string};
function receipts(value:unknown):MutationReceipt[]{
 if(value===undefined)return [];
 if(!Array.isArray(value)||value.length>analyticsWorkspaceLimits.replayEntries||value.some(row=>!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(key=>!['keyHash','fingerprint','action','version','viewId','at'].includes(key))||!/^[a-f0-9]{64}$/.test(row.keyHash)||!/^[a-f0-9]{64}$/.test(row.fingerprint)||!['save','create','duplicate','rename','delete','set-default'].includes(row.action)||!Number.isSafeInteger(row.version)||row.version<1||typeof row.viewId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(row.viewId)||typeof row.at!=='string'||!Number.isFinite(Date.parse(row.at))||new Date(row.at).toISOString()!==row.at))throw new AnalyticsWorkspaceError('看板保存回执不完整，请保留现有资料并联系管理员核对',409);
 return value as MutationReceipt[];
}
async function body(request:Request):Promise<unknown>{
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))throw new AnalyticsWorkspaceError('请使用JSON提交看板配置',415);
 const length=request.headers.get('Content-Length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>analyticsWorkspaceLimits.requestBytes))throw new AnalyticsWorkspaceError('看板保存内容过大',413);
 const reader=request.body?.getReader();if(!reader)throw new AnalyticsWorkspaceError('看板保存内容为空');let size=0;const chunks:Uint8Array[]=[];
 try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>analyticsWorkspaceLimits.requestBytes){await reader.cancel();throw new AnalyticsWorkspaceError('看板保存内容过大',413);}chunks.push(part.value);}}finally{reader.releaseLock();}
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}catch{throw new AnalyticsWorkspaceError('看板保存内容不是有效JSON');}
}
export async function GET(request:Request){
 try{
  const user=await owner(request);if(!user)return reply({message:'请先登录主管理员账号'},401);
  const db=await getDb(),document=await db.collection('users').findOne({_id:user.id as any},{projection:{analyticsWorkspace:1}});if(!document)throw new PermissionError('账号已失效，请重新登录');
  const workspace=storedAnalyticsWorkspace(document.analyticsWorkspace),fresh=await owner(request);
  if(!fresh||fresh.id!==user.id||fresh.authSessionId!==user.authSessionId||fresh.permissionVersion!==user.permissionVersion)throw new PermissionError('账号或权限已变化，请重新读取');
  return reply({workspace});
 }catch(error){return failure(error);}
}
async function mutate(request:Request){
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 try{
  const user=await owner(request);if(!user)return reply({message:'请先登录主管理员账号'},401);
  const key=request.headers.get('Idempotency-Key');if(!key||!key.trim()||key.length>120||/[\u0000-\u001f\u007f]/.test(key))throw new AnalyticsWorkspaceError('请保留同一保存请求标识后重试');
  const mutation=parseAnalyticsWorkspaceMutation(await body(request)),keyHash=digest(user.id+':'+key),fingerprint=digest(JSON.stringify(mutation)),db=await getDb(),session=(await getClient()).startSession();
  try{
   const result=await session.withTransaction(async()=>{
    const fresh=await authorizeCommit(db,session,user,required);if(!hasAdministratorAccess(fresh)||fresh.mustChangePassword)throw new PermissionError('主管理员权限已变化');
    const document=await db.collection('users').findOne({_id:fresh.id as any},{session,projection:{analyticsWorkspace:1,analyticsWorkspaceMutations:1}});if(!document)throw new PermissionError('账号已失效');
    const current=storedAnalyticsWorkspace(document.analyticsWorkspace),previous=receipts(document.analyticsWorkspaceMutations),replay=previous.find(row=>row.keyHash===keyHash);
    if(replay){if(replay.fingerprint!==fingerprint)throw new AnalyticsWorkspaceError('同一保存请求标识不能用于不同配置',409);return {ok:true,reused:true,workspace:current,receipt:{action:replay.action,version:replay.version,viewId:replay.viewId}};}
    const {workspace,viewId}=applyAnalyticsWorkspaceMutation(current,mutation),receipt:MutationReceipt={keyHash,fingerprint,action:mutation.action,version:workspace.version,viewId,at:workspace.updatedAt!};
    const expected=Object.hasOwn(document,'analyticsWorkspace')?{'analyticsWorkspace.version':current.version}:{analyticsWorkspace:{$exists:false}};
    const updated=await db.collection('users').updateOne({_id:fresh.id as any,...expected},{$set:{analyticsWorkspace:workspace,analyticsWorkspaceMutations:[...previous.slice(-(analyticsWorkspaceLimits.replayEntries-1)),receipt]}},{session});
    if(updated.matchedCount!==1)throw new AnalyticsWorkspaceError('看板已在其他页面更新，请重新读取并核对',409);
    await audit(db,session,fresh,'analyticsWorkspace.'+mutation.action,viewId,{workspaceVersion:workspace.version,previousVersion:current.version,viewId,viewCount:workspace.views.length,widgetCount:workspace.views.find(view=>view.id===viewId)?.widgets.length??0});
    return {ok:true,reused:false,workspace,receipt:{action:receipt.action,version:receipt.version,viewId}};
   },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
   return reply(result);
  }finally{await session.endSession();}
 }catch(error){return failure(error);}
}
export async function POST(request:Request){return mutate(request);}
export async function PATCH(request:Request){return mutate(request);}
