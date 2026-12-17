import {actor,sameOrigin} from '@/lib/auth';
import {can} from '@/lib/permissions';
import {PermissionError} from '@/lib/authorization';
import {readYouzanDay,syncYouzanDay,SyncProblem,validReportDay} from '@/lib/youzan-sync';
import {YouzanClientError} from '@/lib/youzan-client';
import {getDb} from '@/scripts/mongo.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const response=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}});
async function handle(request:Request, sync:boolean) {
  try {
    const user=await actor(request);
    if(!user) return response({error:'请先登录'},401);
    if(!can(user,'report.view') || (sync && (!sameOrigin(request)||!can(user,'report.update')))) throw new PermissionError();
    const params=new URL(request.url).searchParams;
    const day=params.get('day')??'';
    if(params.size!==1 || !validReportDay(day)) return response({error:'请选择有效且已开始的日期。'},400);
    const db=await getDb();
    const salesSync=sync?await syncYouzanDay(db,day,user):undefined;
    const employees=can(user,'employee.view');
    const data=await readYouzanDay(db,day,employees);
    const fresh=await actor(request);
    if(!fresh||can(fresh,'employee.view')!==employees||!can(fresh,'report.view')||fresh.id!==user.id||fresh.authSessionId!==user.authSessionId||
      fresh.permissionVersion!==user.permissionVersion) throw new PermissionError('登录或权限已变化，请重新读取。');
    return response(salesSync?{...data,salesSync}:data);
  } catch(error) {
    if(error instanceof PermissionError) return response({error:error.message},403);
    if(error instanceof SyncProblem) return response({error:error.message},error.status);
    if(error instanceof YouzanClientError) return response({error:error.message},502);
    return response({error:'暂时无法处理有赞订单，请稍后重试。'},503);
  }
}
export function GET(request:Request){return handle(request,false);}
export function POST(request:Request){return handle(request,true);}
