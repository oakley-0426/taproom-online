import {actor,sameOrigin} from '@/lib/auth';
import {PermissionError,type AuthorizedActor} from '@/lib/authorization';
import {bindFeishuIdentity,FeishuIdentityError,readFeishuIdentityWorkspace,requireFeishuIdentityAdministrator} from '@/lib/feishu-identity';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});
async function freshActor(request:Request,before:AuthorizedActor){
 const fresh=await actor(request);
 if(!fresh||fresh.id!==before.id||fresh.authSessionId!==before.authSessionId||fresh.passwordVersion!==before.passwordVersion)throw new PermissionError('登录已变化，请重新载入');
 requireFeishuIdentityAdministrator(fresh);
}
const error=(e:unknown)=>reply({message:e instanceof Error?e.message:'飞书账号关联暂不可用'},e instanceof PermissionError?403:e instanceof FeishuIdentityError?e.status:503);
export async function GET(request:Request){
 try{
  const user=await actor(request);if(!user)return reply({message:'请先登录'},401);
  requireFeishuIdentityAdministrator(user);
  const data=await readFeishuIdentityWorkspace(user,{directory:new URL(request.url).searchParams.get('directory')==='1'});
  await freshActor(request,user);return reply(data);
 }catch(e){return error(e);}
}
export async function POST(request:Request){
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 let committed=false;
 try{
  const user=await actor(request);if(!user)return reply({message:'请先登录'},401);
  requireFeishuIdentityAdministrator(user);
  const raw=await request.text();if(raw.length>3000)return reply({message:'请求过大'},413);
  let input:unknown;try{input=JSON.parse(raw);}catch{return reply({message:'请求格式无效'},400);}
  const result=await bindFeishuIdentity(user,input);committed=true;
  await freshActor(request,user);return reply(result);
 }catch(e){
  if(committed)return reply({message:'关联已保存，请重新读取核对；当前登录或权限已变化',committed:true,outcomeUnknown:true},409);
  if(e instanceof FeishuIdentityError||e instanceof PermissionError)return error(e);
  return reply({message:'尚未取得确定的保存结果，请先重新读取核对',outcomeUnknown:true},503);
 }
}
