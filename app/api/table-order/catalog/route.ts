import {actor,sameOrigin} from '@/lib/auth';
import {isDeveloper} from '@/lib/permissions';
import {authorizedTransaction,PermissionError} from '@/lib/authorization';
import {MenuIssue,queryMenu,menuCommand,saveMenuProduct} from '@/lib/table-order-catalog';
import {PurchaseImportError,readPurchaseImportBody} from '@/lib/purchase-import-db';
import {getDb} from '@/scripts/mongo.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}});
async function developer(request:Request) {
  const user=await actor(request);
  if(!user)throw new MenuIssue('请先登录',401);
  if(!isDeveloper(user))throw new PermissionError('仅开发人员可使用点单');
  return user;
}
function failure(error:unknown){
  if(error instanceof MenuIssue||error instanceof PermissionError||error instanceof PurchaseImportError) return reply({message:error.message},error.status);
  if(error instanceof SyntaxError)return reply({message:'商品数据格式无效'},400);
  return reply({message:'商品目录暂不可用，请重试'},503);
}
export async function GET(request:Request){
  try{
    const user=await developer(request);
    const result=await queryMenu(await getDb(),new URL(request.url).searchParams);
    const fresh=await developer(request);
    if(fresh.authSessionId!==user.authSessionId||fresh.permissionVersion!==user.permissionVersion)throw new PermissionError();
    return reply(result);
  }catch(error){return failure(error);}
}
export async function POST(request:Request){
  try{
    if(!sameOrigin(request))throw new PermissionError('来源不匹配');
    const user=await developer(request);
    const cmd=menuCommand(JSON.parse((await readPurchaseImportBody(request,128*1024)).toString('utf8')));
    const product=await authorizedTransaction(user,[],'tableOrder.product',cmd.id,{version:cmd.version},async(db,session,fresh)=>{
      if(!isDeveloper(fresh))throw new PermissionError();
      return saveMenuProduct(db,session,cmd);
    });
    return reply({product});
  }catch(error){return failure(error);}
}
