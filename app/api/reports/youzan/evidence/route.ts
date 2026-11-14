import {actor,sameOrigin} from '@/lib/auth';
import {PermissionError} from '@/lib/authorization';
import {can} from '@/lib/permissions';
import {mappingPermissions} from '@/lib/youzan-sales-mappings';
import {evidenceCommand,readLineEvidence,writeLineEvidence} from '@/lib/youzan-line-evidence';
import {SyncProblem,validReportDay} from '@/lib/youzan-sync';
import {getDb} from '@/scripts/mongo.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
function reply(value:unknown,status=200){
  return Response.json(value,{status,headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}});
}
async function handle(request:Request,write:boolean){
  try{
    const user=await actor(request);
    if(!user)return reply({error:'请先登录。'},401);
    if(!mappingPermissions.every(p=>can(user,p)) || (write&&!sameOrigin(request))) throw new PermissionError();
    const params=new URL(request.url).searchParams;
    let result;
    if(write){
      let body;
      try{body=await request.json();}catch{return reply({error:'请提交有效的明细核对依据。'},400);}
      const command=evidenceCommand(body);
      if(params.size && (params.size!==1 || params.get('day')!==command.day)) throw new SyncProblem(400,'营业日不一致，请重新核对。');
      result=await writeLineEvidence(user,command);
    }else{
      const day=params.get('day')??'';
      if(params.size!==1 || !validReportDay(day)) throw new SyncProblem(400,'请选择有效且已开始的营业日。');
      result=await readLineEvidence(await getDb(),day);
    }
    const fresh=await actor(request);
    if(!fresh || user.id!==fresh.id || user.authSessionId!==fresh.authSessionId || user.permissionVersion!==fresh.permissionVersion ||
      !mappingPermissions.every(p=>can(fresh,p))) throw new PermissionError('权限已变化，请重新读取。');
    return reply(result);
  }catch(error){
    if(error instanceof SyncProblem)return reply({error:error.message},error.status);
    if(error instanceof PermissionError)return reply({error:error.message},403);
    return reply({error:'暂时无法处理有赞订单核对记录，请稍后重试。'},503);
  }
}
export function GET(request:Request){return handle(request,false);}
export function POST(request:Request){return handle(request,true);}
