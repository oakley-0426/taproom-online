import {authorizedTransaction,PermissionError,requirePermissions} from '@/lib/authorization';
import {can} from '@/lib/permissions';
import {Readable} from 'node:stream';
import {actor,sameOrigin} from '@/lib/auth';
import {getDb} from '@/scripts/mongo.mjs';
import {catalogFileStream,ensureCatalogFileIndex} from '@/lib/catalog-library';
export const runtime='nodejs';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 const viewer=await actor(request);if(!viewer)return Response.json({message:'请先登录'},{status:401});if(!can(viewer,'files.read'))return Response.json({message:'未获资料原件权限'},{status:403});
 const {id}=await params;if(!/^[a-f0-9]{64}$/.test(id))return Response.json({message:'文件不存在'},{status:404});
 const file=await(await getDb()).collection('catalog_files').findOne({_id:id as any});
 if(!file)return Response.json({message:'文件不存在'},{status:404});
 return new Response(Readable.toWeb(Readable.from((async function*(){for await(const chunk of catalogFileStream(await getDb(),file)){if(!can(await actor(request),'files.read'))throw Error('权限已撤销');yield chunk;}})())) as ReadableStream<Uint8Array>,{headers:{'Content-Type':file.mime,'Content-Length':String(file.size),'Content-Disposition':`attachment; filename="material.${file.name.split('.').at(-1).replace(/[^a-z0-9]/gi,'')}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
 if(!sameOrigin(request))return Response.json({message:'来源不匹配'},{status:403});
 try{
 const user=await actor(request);if(user&&!can(user,'files.write'))return Response.json({message:'未获此操作授权'},{status:403});if(!user)return Response.json({message:'请先登录'},{status:401});
 if(!can(user,'files.write'))return Response.json({message:'仅管理员可建立资料索引'},{status:403});
 const {id}=await params,db=await getDb();if(!/^[a-f0-9]{64}$/.test(id))return Response.json({message:'文件不存在'},{status:404});
 const file=await db.collection('catalog_files').findOne({_id:id as any});if(!file)return Response.json({message:'文件不存在'},{status:404});
 await authorizedTransaction(user,['files.write'],'files.index',id,{name:file.name},async()=>{});
 const indexed=await ensureCatalogFileIndex(db,file,async()=>requirePermissions(await actor(request),['files.write']),write=>authorizedTransaction(user,['files.write'],'files.index-write',String(file!._id),{},async(_db,session)=>write(session)));
 requirePermissions(await actor(request),['files.write']);return Response.json(indexed);
 }catch(error){return Response.json({message:error instanceof PermissionError?error.message:'资料索引失败，请重试'},{status:error instanceof PermissionError?403:503});}
}
