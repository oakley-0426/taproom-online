import {changeSupplierPassword,readSupplierJson,supplierCookie,SupplierAuthError} from '@/lib/supplier-auth';
export const runtime='nodejs';export const dynamic='force-dynamic';
const reply=(data:unknown,status=200,headers:Record<string,string>={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});
export async function PATCH(request:Request){
  try{const token=await changeSupplierPassword(request,await readSupplierJson(request));return reply({ok:true},200,{'Set-Cookie':supplierCookie(token,request)});}catch(error){
    if(error instanceof SupplierAuthError)return reply({message:error.message},error.status,{...(error.status===401?{'Set-Cookie':supplierCookie('',request,0)}:{}),...(error.status===429?{'Retry-After':'900'}:{})});
    return reply({message:'密码修改暂时失败，请保留页面后重试'},503);
  }
}
