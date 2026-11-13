import {can} from '@/lib/permissions';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {actor,sameOrigin} from '@/lib/auth';
import {extractMaterialFile,MaterialExtractionError} from '@/lib/material-extraction';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
let extracting=false;
export async function POST(request:Request){
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 const user=await actor(request);if(user&&!can(user,'catalog.edit'))return Response.json({message:'未获此操作授权'},{status:403});if(!user)return reply({message:'请先登录'},401);
 if(!can(user,'catalog.edit'))return reply({message:'仅管理员可导入资料'},403);
 if(extracting)return reply({message:'已有资料正在识别，请稍后重试'},429);
 extracting=true;
 let directory='';
 try{
  if(Number(request.headers.get('content-length'))>11*1024*1024)return reply({message:'文件不能超过10MB'},413);
  const reader=request.body?.getReader();if(!reader)throw Error('请选择资料文件');
  const chunks:Uint8Array[]=[];let bytes=0;
  while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>11*1024*1024){await reader.cancel();return reply({message:'文件不能超过10MB'},413);}chunks.push(value);}
  const data=await new Response(Buffer.concat(chunks),{headers:{'Content-Type':request.headers.get('content-type')||''}}).formData(),file=data.get('file');
  if(!(file instanceof File)||!file.size||file.size>10*1024*1024)return reply({message:'请选择10MB以内的文件'},400);
  const extension=path.extname(file.name).toLowerCase();
  if(!['.txt','.csv','.tsv','.xlsx','.pdf','.png','.jpg','.jpeg','.webp'].includes(extension))return reply({message:'支持TXT、CSV、TSV、XLSX、PDF、PNG、JPG、WebP；Numbers和旧版XLS请先导出为XLSX或CSV'},400);
  if(['.txt','.csv','.tsv'].includes(extension)){
   const text=await file.text();if(text.length>120000)throw Error('文字过多，请拆分资料');if(!can(await actor(request),'catalog.edit'))return reply({message:'权限已撤销'},403);return reply({text,mode:'文字读取'});
  }
  directory=await mkdtemp(path.join(tmpdir(),'taproom-material-'));
  const filename=path.join(directory,'material'+extension);await writeFile(filename,Buffer.from(await file.arrayBuffer()),{mode:0o600});
  try{
   const result=await extractMaterialFile(filename,undefined,request.signal);
   if(!can(await actor(request),'catalog.edit'))return reply({message:'权限已撤销'},403);
   return reply(result);
  }catch(e){
   if(request.signal.aborted)return reply({message:'资料识别已取消'},499);
   return reply({message:e instanceof Error?e.message:'资料识别失败或超时，请拆分文件或粘贴文字'},e instanceof MaterialExtractionError?e.status:422);
  }
 }catch(e){return reply({message:e instanceof Error?e.message:'上传资料失败'},400);}
 finally{if(directory)await rm(directory,{recursive:true,force:true});extracting=false;}
}
