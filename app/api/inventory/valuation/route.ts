import {actor} from '@/lib/auth';
import {canReadInventoryValue} from '@/lib/inventory-value';
import {readInventoryValuation} from '@/lib/inventory-valuation-db';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}});

export async function GET(request:Request) {
  try {
    const user=await actor(request);
    if(!user)return reply({message:'请先登录'},401);
    if(!canReadInventoryValue(user))return reply({message:'需要库存和采购查看权限'},403);
    const result=await readInventoryValuation(user.id);
    const fresh=await actor(request);
    if(!fresh||fresh.id!==user.id||fresh.authSessionId!==user.authSessionId||
      fresh.permissionVersion!==user.permissionVersion||!canReadInventoryValue(fresh))
      return reply({message:'登录状态或查看权限已变化'},403);
    return reply(result);
  } catch {
    return reply({message:'暂时无法读取库存估值，请稍后刷新'},503);
  }
}
