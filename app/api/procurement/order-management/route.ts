import {actor,sameOrigin} from '@/lib/auth';
import {PermissionError,requirePermissions} from '@/lib/authorization';
import {orderManagementPermissions} from '@/lib/order-management';
import {readOrderManagement,managePurchaseOrder,OrderManagementError} from '@/lib/order-management-db';
import {observeRequestHandler} from '@/lib/operations-observation-server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
function failure(error:unknown){
 if(error instanceof PermissionError)return reply({message:error.message},403);
 if(error instanceof OrderManagementError)return reply({message:error.message},error.status);
 if(error instanceof SyntaxError)return reply({message:'请求格式不正确'},400);
 return reply({message:'订单管理暂不可用，请保留输入并刷新核对；重试会沿用原请求',outcomeUnknown:true},503);
}
export async function GET(request:Request){
 try{
  const user=await actor(request);if(!user)return reply({message:'请先登录'},401);
  const result=await readOrderManagement(user),fresh=await actor(request);
  if(!fresh||fresh.id!==user.id||fresh.authSessionId!==user.authSessionId||fresh.passwordVersion!==user.passwordVersion)return reply({message:'登录已变化，请重新载入'},401);
  requirePermissions(fresh,orderManagementPermissions);
  return reply(result);
 }catch(error){return failure(error);}
}
async function post(request:Request){
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 let committed=false;
 try{
  const user=await actor(request);if(!user)return reply({message:'请先登录'},401);
  requirePermissions(user,orderManagementPermissions);
  const raw=await request.text();if(raw.length>4000)return reply({message:'请求过大'},413);
  const result=await managePurchaseOrder(user,JSON.parse(raw),request.headers.get('Idempotency-Key')||'');committed=true;
  const fresh=await actor(request);
  if(!fresh||fresh.id!==user.id||fresh.authSessionId!==user.authSessionId||fresh.passwordVersion!==user.passwordVersion)return reply({message:'操作已保存；登录已变化，请重新登录后核对订单管理',committed:true,outcomeUnknown:true},409);
  requirePermissions(fresh,orderManagementPermissions);
  return reply(result);
 }catch(error){if(committed)return reply({message:'操作已保存；当前权限已变化，请重新核对',committed:true,outcomeUnknown:true},409);return failure(error);}
}
export const POST=observeRequestHandler('procurement','orders.management',post);
