import {actor,sameOrigin} from '@/lib/auth';
import {PermissionError} from '@/lib/authorization';
import {OBSERVATION_BATCH_LIMIT,OBSERVATION_BODY_LIMIT} from '@/lib/operations-observation';
import {ObservationError,enforceObservationRate,ingestObservationEvents,observationDashboard,observationStatus,readObservationSettings,updateObservationSettings} from '@/lib/operations-observation-db';
import {getDb} from '@/scripts/mongo.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie',...(status===429?{'Retry-After':'60'}:{})}});
async function readBody(request:Request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))throw new ObservationError('请使用JSON提交',415);
 const reader=request.body?.getReader();if(!reader)throw new ObservationError('提交内容为空');let size=0;const chunks:Uint8Array[]=[];
 try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.byteLength;if(size>OBSERVATION_BODY_LIMIT){await reader.cancel();throw new ObservationError('采集批次过大',413);}chunks.push(next.value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new ObservationError('提交内容格式不正确');}
}
function failure(error:unknown){if(error instanceof PermissionError)return reply({message:error.message},403);if(error instanceof ObservationError)return reply({message:error.message},error.status);return reply({message:'运营观察暂不可用，原业务可继续办理'},503);}
export async function GET(request:Request){
 try{
  const user=await actor(request);if(!user)return reply({message:'请先登录'},401);if(user.mustChangePassword)throw new PermissionError('请先修改初始密码');
  const query=new URL(request.url).searchParams;
  if(query.get('view')==='status'){
   if([...query.keys()].some(key=>key!=='view')||query.getAll('view').length!==1)throw new ObservationError('查询参数无效');enforceObservationRate(user.id,'status');return reply(observationStatus(user,await readObservationSettings(await getDb(),true)));
  }
  if(!user.isOwner&&!user.isDeveloper)throw new PermissionError('仅所有者或开发人员可查看运营观察');enforceObservationRate(user.id,'dashboard');
  const result=await observationDashboard(user,query),fresh=await actor(request);
  if(!fresh||fresh.id!==user.id||fresh.authSessionId!==user.authSessionId||fresh.permissionVersion!==user.permissionVersion||fresh.isOwner!==user.isOwner||fresh.isDeveloper!==user.isDeveloper)throw new PermissionError('账号或权限已变化，请重新读取');
  return reply(result);
 }catch(error){return failure(error);}
}
export async function POST(request:Request){
 try{
  if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
  const user=await actor(request);if(!user)return reply({message:'请先登录'},401);if(user.mustChangePassword)throw new PermissionError('请先修改初始密码');enforceObservationRate(user.id,'ingest');
  const body=await readBody(request);
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>key!=='events')||!Array.isArray(body.events)||body.events.length<1||body.events.length>OBSERVATION_BATCH_LIMIT)throw new ObservationError('采集批次须为1—20条事件');
  return reply(await ingestObservationEvents(user,body.events,request),202);
 }catch(error){return failure(error);}
}
export async function PATCH(request:Request){
 try{
  if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
  const user=await actor(request);if(!user)return reply({message:'请先登录'},401);if(!user.isOwner||user.isDeveloper||user.mustChangePassword)throw new PermissionError('仅门店所有者可设置运营采集');enforceObservationRate(user.id,'dashboard');
  await updateObservationSettings(user,await readBody(request));return reply(await observationDashboard(user,new URLSearchParams()));
 }catch(error){return failure(error);}
}
