import {getDb} from '@/scripts/mongo.mjs';
import {loginSupplier,publicSupplierIdentity,readSupplierJson,supplierActor,supplierCookie,supplierSessionToken,SupplierAuthError} from '@/lib/supplier-auth';
import {createHash} from 'node:crypto';
export const runtime='nodejs';export const dynamic='force-dynamic';
const reply=(data:unknown,status=200,headers:Record<string,string>={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});
export async function GET(request:Request){
  try{const me=await supplierActor(request,{allowPasswordChange:true});return me?reply({authenticated:true,supplier:publicSupplierIdentity(me)}):reply({authenticated:false,message:'请先登录供应商账号'},401);}catch{return reply({message:'供应商登录服务暂时不可用'},503);}
}
export async function POST(request:Request){
  try{
    const input=await readSupplierJson(request);
    if(input.action==='logout'){
      if(Object.keys(input).some(key=>key!=='action'))return reply({message:'提交内容格式不正确'},400);
      const token=supplierSessionToken(request);if(token)await(await getDb()).collection('supplier_auth_sessions').deleteOne({_id:createHash('sha256').update(token).digest('hex') as any,realm:'supplier'});
      return reply({ok:true},200,{'Set-Cookie':supplierCookie('',request,0)});
    }
    if(input.action!=='login')return reply({message:'供应商账号由主管理员开通，请联系门店'},400);
    const result=await loginSupplier(request,input);
    return reply({ok:true,authenticated:true,supplier:publicSupplierIdentity(result.actor)},200,{'Set-Cookie':supplierCookie(result.token,request)});
  }catch(error){
    if(error instanceof SupplierAuthError)return reply({message:error.message},error.status,error.retryAfter?{'Retry-After':String(error.retryAfter)}:{});
    return reply({message:'供应商登录服务暂时不可用'},503);
  }
}
