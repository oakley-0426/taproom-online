import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {actor,sameOrigin} from './auth';
import {authorizeCommit,PermissionError} from './authorization';
import {getClient,getDb} from '../scripts/mongo.mjs';
import {readSupplierJson,supplierActor,authorizeSupplierCommit,SupplierAuthError} from './supplier-auth';
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const failure=(error:unknown)=>reply({message:error instanceof SupplierAuthError||error instanceof PermissionError?error.message:'图片操作未完成，请保留图片后重试'},error instanceof SupplierAuthError?error.status:error instanceof PermissionError?403:503);
export async function normalizedIdentityImage(input:Record<string,unknown>){
 if(Object.keys(input).some(k=>!['type','dataBase64','version'].includes(k))||!['image/png','image/jpeg','image/webp'].includes(String(input.type))||typeof input.dataBase64!=='string'||input.dataBase64.length>2800000||!Number.isSafeInteger(input.version)||(input.version as number)<0)throw new SupplierAuthError('请上传2MB以内的PNG、JPEG或WebP图片及有效版本',400);
 const bytes=Buffer.from(input.dataBase64,'base64');if(bytes.length>2*1024*1024||bytes.toString('base64')!==input.dataBase64)throw new SupplierAuthError('图片编码或大小不正确',400);
 try{const image=sharp(bytes,{limitInputPixels:16000000,animated:true,failOn:'warning'}),meta=await image.metadata();if(meta.format!==({'image/png':'png','image/jpeg':'jpeg','image/webp':'webp'} as any)[String(input.type)]||!meta.width||!meta.height||(meta.pages??1)!==1)throw Error();const normalized=await image.rotate().resize(256,256,{fit:'inside',withoutEnlargement:true}).png().toBuffer();return {type:'image/png',dataBase64:normalized.toString('base64'),sha256:sha(normalized),size:normalized.length};}catch{throw new SupplierAuthError('图片损坏、实际类型不符、包含动画或尺寸过大',400);}
}
function imageResponse(image:any){if(!image)return reply({message:'尚未上传图片'},404);const bytes=Buffer.from(image.dataBase64,'base64');if(bytes.length!==image.size||sha(bytes)!==image.sha256)return reply({message:'图片完整性校验失败'},409);return new Response(bytes,{headers:{'Content-Type':'image/png','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});}
export async function supplierMediaMetadata(request:Request){try{const me=await supplierActor(request);if(!me)throw new SupplierAuthError('请先登录供应商账号');const db=await getDb(),member=await db.collection('supplier_accounts').findOne({_id:me.memberId as any,supplierId:me.supplierId},{projection:{avatar:1}}),supplier=await db.collection('suppliers').findOne({_id:me.supplierId as any},{projection:{logo:1}});const fresh=await supplierActor(request);if(!fresh||fresh.authSessionId!==me.authSessionId||fresh.accountVersion!==me.accountVersion)throw new SupplierAuthError('登录已变化');return reply({avatar:member?.avatar?{url:'/api/supplier/media/avatar',version:member.avatar.version}:null,logo:supplier?.logo?{url:'/api/supplier/media/logo',version:supplier.logo.version}:null});}catch(error){return failure(error);}}
export async function supplierMedia(request:Request,kind:string){try{
 if(!['avatar','logo'].includes(kind))throw new SupplierAuthError('图片不存在',404);
 const me=await supplierActor(request);if(!me)throw new SupplierAuthError('请先登录供应商账号');if(request.method==='PUT'&&kind==='logo'&&me.supplierRole!=='admin')throw new SupplierAuthError('仅供应商管理员可更换企业Logo',403);
 const db=await getDb(),collection=db.collection(kind==='avatar'?'supplier_accounts':'suppliers'),id=kind==='avatar'?me.memberId:me.supplierId,filter={_id:id as any,...(kind==='avatar'?{supplierId:me.supplierId}:{})};
 if(request.method==='GET'){const document=await collection.findOne(filter,{projection:{[kind]:1}}),fresh=await supplierActor(request);if(!fresh||fresh.authSessionId!==me.authSessionId||fresh.accountVersion!==me.accountVersion)throw new SupplierAuthError('登录已变化');return imageResponse(document?.[kind]);}
 const input=await readSupplierJson(request,2801000),image=await normalizedIdentityImage(input),session=(await getClient()).startSession();try{const result=await session.withTransaction(async()=>{
  await authorizeSupplierCommit(db,session,me,kind==='logo'?{role:'admin'}:{});const document=await collection.findOne(filter,{session}),previous=document?.[kind];if(previous?.sha256===image.sha256)return {ok:true,reused:true,version:previous.version,url:'/api/supplier/media/'+kind};if((previous?.version??0)!==input.version)throw new SupplierAuthError('图片版本已变化，请刷新后重试',409);
  const version=(previous?.version??0)+1;await collection.updateOne(filter,{$set:{[kind]:{...image,version,updatedAt:new Date()}}},{session});return {ok:true,version,url:'/api/supplier/media/'+kind};
 });return reply(result);}finally{await session.endSession();}
 }catch(error){return failure(error);}}
export async function internalAvatar(request:Request){try{
 const me=await actor(request);if(!me)throw new SupplierAuthError('请先登录内部账号');const db=await getDb();
 if(request.method==='GET'){const user=await db.collection('users').findOne({_id:me.id as any},{projection:{avatar:1}}),fresh=await actor(request);if(!fresh||fresh.authSessionId!==me.authSessionId)throw new SupplierAuthError('登录已变化');if(new URL(request.url).searchParams.get('metadata')==='1')return reply({version:user?.avatar?.version??0,url:user?.avatar?'/api/account/avatar':null});return imageResponse(user?.avatar);}
 if(!sameOrigin(request))throw new SupplierAuthError('来源不匹配',403);const input=await readSupplierJson(request,2801000),image=await normalizedIdentityImage(input),session=(await getClient()).startSession();try{const result=await session.withTransaction(async()=>{
  await authorizeCommit(db,session,me,[]);const user=await db.collection('users').findOne({_id:me.id as any},{session}),previous=user?.avatar;if(previous?.sha256===image.sha256)return {ok:true,reused:true,version:previous.version,url:'/api/account/avatar'};if((previous?.version??0)!==input.version)throw new SupplierAuthError('头像版本已变化，请刷新后重试',409);const version=(previous?.version??0)+1;await db.collection('users').updateOne({_id:me.id as any},{$set:{avatar:{...image,version,updatedAt:new Date()}}},{session});return {ok:true,version,url:'/api/account/avatar'};
 });return reply(result);}finally{await session.endSession();}
 }catch(error){return failure(error);}}
