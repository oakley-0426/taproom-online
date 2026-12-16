import {readPurchaseImportBody,validatePurchaseImportImage} from '@/lib/purchase-import-db';
import {observeRequestHandler} from '@/lib/operations-observation-server';
import {amendPurchaseOrder} from '@/lib/booking-change-db';
import {actor,sameOrigin} from '@/lib/auth';
import {PermissionError,requirePermissions} from '@/lib/authorization';
import {createPurchaseOrder,readPurchaseOrders,PurchaseOrderConflict,orderWritePermissions,orderReadPermissions} from '@/lib/purchase-orders-db';
export const runtime='nodejs';export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(request:Request){try{const user=await actor(request);if(!user)return reply({message:'请先登录'},401);const result=await readPurchaseOrders(user),fresh=await actor(request);if(!fresh||fresh.id!==user.id||fresh.passwordVersion!==user.passwordVersion||fresh.authSessionId!==user.authSessionId)return reply({message:'登录已变化，请重新载入'},401);requirePermissions(fresh,orderReadPermissions);return reply(result);}catch(error){return reply({message:error instanceof Error?error.message:'订购单暂不可用'},error instanceof PermissionError?403:400);}}
async function observedPOST(request:Request){
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 let committed=false;
 try{const user=await actor(request);if(!user)return reply({message:'请先登录'},401);requirePermissions(user,orderWritePermissions);
  const multipart=request.method==='POST'&&request.headers.get('content-type')?.startsWith('multipart/form-data');
  let raw:string;
  const files:(Awaited<ReturnType<typeof validatePurchaseImportImage>>&{source:string})[]=[];
  if(multipart){
   const bytes=await readPurchaseImportBody(request,24*1024*1024);
   const form=await new Response(new Uint8Array(bytes),{headers:{'Content-Type':request.headers.get('content-type')!}}).formData();
   raw=String(form.get('order')||'');
   for(const [key,value] of form.entries()){
    if(key==='order')continue;
    if(files.some(file=>file.source===key.slice(6))||!(value instanceof File)||!/^image:[a-zA-Z0-9-]{1,64}$/.test(key)||files.length>=20)throw Error('订购单原图字段无效');
    files.push({source:key.slice(6),...await validatePurchaseImportImage(value)});
   }
  }else raw=(await readPurchaseImportBody(request,30000)).toString('utf8');
  if(raw.length>30000)return reply({message:'请求过大'},413);
  const input=JSON.parse(raw),key=request.headers.get('Idempotency-Key')||'';
  const result=request.method==='PATCH'?await amendPurchaseOrder(user,input,key):await createPurchaseOrder(user,input,key,files);committed=true;
  const fresh=await actor(request);if(!fresh||fresh.id!==user.id||fresh.passwordVersion!==user.passwordVersion||fresh.authSessionId!==user.authSessionId)return reply({message:'订购单已提交，请核对最新列表；当前登录已变化',committed:true,outcomeUnknown:true},409);
  requirePermissions(fresh,orderReadPermissions);return reply(result);
 }catch(error){
  if(committed)return reply({message:'订购单已提交，当前权限已变化，请核对结果',committed:true,outcomeUnknown:true},409);
  if(error instanceof Error&&/Mongo|network|socket|connection|transaction/i.test(error.name+' '+error.message))return reply({message:'未取得确定保存回执，请保留原提交并核对',outcomeUnknown:true},503);
  return reply({message:error instanceof Error?error.message:'订购单未保存'},error instanceof PermissionError?403:error instanceof PurchaseOrderConflict?409:400);
 }
}

export const POST=observeRequestHandler('procurement','orders.request',observedPOST);

export const PATCH=observeRequestHandler('procurement','booking.change',observedPOST);
