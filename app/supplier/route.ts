import {supplierActor} from '@/lib/supplier-auth';
import {supplierHtml,supplierRedirect,supplierUnavailable} from './_html';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request:Request){try{const supplier=await supplierActor(request,{allowPasswordChange:true});if(!supplier)return supplierRedirect('/supplier/login');if(supplier.mustChangePassword)return supplierRedirect('/supplier/account');return await supplierHtml('intake');}catch{return supplierUnavailable();}}
