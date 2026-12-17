import {actor} from '@/lib/auth';
import {can} from '@/lib/permissions';
import {validReportDay,SyncProblem} from '@/lib/youzan-sync';
import {readYouzanOffHours} from '@/lib/youzan-sync';
import {getDb} from '@/scripts/mongo.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}});
export async function GET(request:Request) {
  try {
    const user=await actor(request);
    if(!user)return reply({error:'请先登录'},401);
    if(!can(user,'report.view'))return reply({error:'未获日报查看权限'},403);
    const query=new URL(request.url).searchParams,day=query.get('day')??'';
    if(query.size!==1||!validReportDay(day))return reply({error:'请选择有效且已开始的营业日。'},400);
    const employees=can(user,'employee.view');
    const data=await readYouzanOffHours(await getDb(),day,employees);
    const fresh=await actor(request);
    if(!fresh||can(fresh,'employee.view')!==employees||user.id!==fresh.id||user.authSessionId!==fresh.authSessionId||user.permissionVersion!==fresh.permissionVersion||
       !can(fresh,'report.view'))return reply({error:'权限已发生变化，请重新登录。'},403);
    return reply(data);
  } catch(error) {
    if(error instanceof SyncProblem)return reply({error:error.message},error.status);
    return reply({error:'暂时无法读取营业时间外付款，请稍后重试。'},503);
  }
}
