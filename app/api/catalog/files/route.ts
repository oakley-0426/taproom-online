import {authorizedTransaction,PermissionError,requirePermissions} from '@/lib/authorization';
import {can} from '@/lib/permissions';
import {createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {actor,sameOrigin} from '@/lib/auth';
import {getDb} from '@/scripts/mongo.mjs';
import {catalogFileName,catalogFileHeader} from '@/lib/catalog-files';
import {catalogFileBucket,ensureCatalogFileIndex} from '@/lib/catalog-library';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(request:Request){
 const viewer=await actor(request);if(!viewer)return reply({message:'请先登录'},401);if(!can(viewer,'files.read'))return reply({message:'未获资料原件权限'},403);
 const offset=Number(new URL(request.url).searchParams.get('offset')||0);
 if(!Number.isSafeInteger(offset)||offset<0)return reply({message:'分页参数无效'},400);
 const db=await getDb(),documents=await db.collection('catalog_files').find({},{projection:{name:1,size:1,createdAt:1,textStatus:1,textError:1}}).sort({createdAt:-1,_id:1}).skip(offset).limit(101).toArray();
 if(!can(await actor(request),'files.read'))return reply({message:'权限已撤销'},403);
 return reply({files:documents.slice(0,100).map(({_id,...file}: {_id:unknown;[key:string]:unknown})=>({...file,id:_id})),more:documents.length>100});
}
export async function POST(request:Request){
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 const user=await actor(request);if(user&&!can(user,'files.write'))return Response.json({message:'未获此操作授权'},{status:403});if(!user)return reply({message:'请先登录'},401);
 if(!can(user,'files.write'))return reply({message:'仅管理员可上传资料'},403);
 const db=await getDb(),bucket=catalogFileBucket(db);let upload:ReturnType<typeof bucket.openUploadStream>|undefined,published=false;
 try{
  let name:string,body:ReadableStream<Uint8Array>;
  if(request.headers.has('X-Catalog-Filename')){name=decodeURIComponent(request.headers.get('X-Catalog-Filename')!);if(!request.body)throw Error('请选择文件');body=request.body;}
  else{const form=await request.formData(),file=form.get('file');if(!(file instanceof File))throw Error('请选择文件');name=file.name;body=file.stream();}
  const info=catalogFileName(name),digest=createHash('sha256');let size=0,header=Buffer.alloc(0);
  upload=bucket.openUploadStream(info.name);
  async function* parts(){const reader=body.getReader();try{while(true){request.signal.throwIfAborted();const part=await reader.read();if(part.done)break;const bytes=Buffer.from(part.value);size+=bytes.length;digest.update(bytes);if(header.length<1024)header=Buffer.concat([header,bytes.subarray(0,1024-header.length)]);yield bytes;}}finally{await reader.cancel().catch(()=>{});}}
  await pipeline(Readable.from(parts()),upload);catalogFileHeader(info.extension,header,size);
  request.signal.throwIfAborted();const current=await actor(request);if(current?.id!==user.id||!can(current,'files.write'))throw Error('登录已失效，请重新登录');
  const id=digest.digest('hex'),result=await authorizedTransaction(user,['files.write'],'files.upload',id,{name:info.name,size},async(transactionDb,session)=>transactionDb.collection('catalog_files').updateOne({_id:id as any},{$setOnInsert:{name:info.name,mime:info.mime,size,fileId:upload!.id,createdAt:new Date(),createdBy:user.id,textStatus:'pending'}},{upsert:true,session}));
  if(!result.upsertedCount)await bucket.delete(upload.id);published=true;
  const file=await db.collection('catalog_files').findOne({_id:id as any});
  const indexed=file!.textStatus==='ready'?{textStatus:'ready' as const}:await ensureCatalogFileIndex(db,file,async()=>requirePermissions(await actor(request),['files.write']),write=>authorizedTransaction(user,['files.write'],'files.index-write',String(file!._id),{},async(_db,session)=>write(session)));
  if(!can(await actor(request),'files.write'))return reply({message:'权限已撤销'},403);return reply({duplicate:result.upsertedCount===0,...(indexed as object)});
 }catch(e){
  if(upload&&!published){await upload.abort().catch(()=>{});await bucket.delete(upload.id).catch(()=>{});}
  const expired=e instanceof Error&&e.message==='登录已失效，请重新登录';
  return reply({message:e instanceof PermissionError||expired?e.message:'上传失败，请检查文件后重试'},e instanceof PermissionError?403:expired?401:400);
 }
}
