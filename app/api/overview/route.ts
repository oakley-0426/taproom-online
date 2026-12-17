import {actor} from '@/lib/auth';
import {canNavigateTo} from '@/lib/system-navigation';
import {InvalidRange} from '@/lib/overview';
import {readOverview} from '@/lib/overview-db';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}});

export async function GET(request:Request) {
  try {
    const user=await actor(request);
    if(!user) return reply({message:'请先登录'},401);
    if(!canNavigateTo(user,'overview')) return reply({message:'无权查看经营概况'},403);
    const data=await readOverview(user.id,new URL(request.url).searchParams);
    const fresh=await actor(request);
    if(!fresh || fresh.id!==user.id || user.authSessionId!==fresh.authSessionId ||
      user.permissionVersion!==fresh.permissionVersion || !canNavigateTo(fresh,'overview'))
      return reply({message:'登录状态或查看权限已变化'},403);
    return reply(data);
  } catch(error) {
    if(error instanceof InvalidRange) return reply({message:error.message},400);
    return reply({message:'暂时无法读取经营概况，请稍后重试'},503);
  }
}
