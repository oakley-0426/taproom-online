import {authorizedTransaction} from '@/lib/authorization';
import {can} from '@/lib/permissions';
import {actor,sameOrigin} from '@/lib/auth';
import {getDb} from '@/scripts/mongo.mjs';
import {storeBeerImage} from '@/lib/beer-image-db';
import {prepareBeerImage,imageFilename} from '@/lib/beer-image-storage';
export const runtime='nodejs';
export async function POST(r:Request){
 if(!sameOrigin(r))return Response.json({message:'来源不匹配'},{status:403});const user=await actor(r);if(user&&!can(user,'beer.image'))return Response.json({message:'未获此操作授权'},{status:403});if(!user)return Response.json({message:'请先登录'},{status:403});
 if(Number(r.headers.get('content-length')||0)>21*1024*1024)return Response.json({message:'上传图片不能超过20MB'},{status:413});
 try{const reader=r.body?.getReader();if(!reader)return Response.json({message:'请选择图片'},{status:400});
  const chunks:Uint8Array[]=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>21*1024*1024){await reader.cancel();return Response.json({message:'上传图片不能超过20MB'},{status:413});}chunks.push(value);}
  const data=await new Response(Buffer.concat(chunks),{headers:{'Content-Type':r.headers.get('content-type')||''}}).formData(),file=data.get('image');if(!(file instanceof File)||!file.size||file.size>20*1024*1024)return Response.json({message:'请选择不超过20MB的图片'},{status:400});
  const image=await prepareBeerImage(Buffer.from(await file.arrayBuffer()),data.get('purpose')==='poster-label');
  if(data.get('purpose')==='poster-label'&&(image.width<800||image.height<800))return Response.json({message:'酒标原图宽和高都需至少800像素；不会放大低清图片'},{status:400});
  const saved=await storeBeerImage(await getDb(),image,{filename:imageFilename(file.name.replace(/\.[^.]+$/,''),image.mime),createdAt:new Date(),createdBy:user.id},async()=>{r.signal.throwIfAborted();if(!can(await actor(r),'beer.image'))throw Error('登录已失效，请重新登录');},async(document)=>{await authorizedTransaction(user,['beer.image'],'beer.image-upload',String(document._id),{size:document.size},async(db,session)=>{await db.collection('beer_images').insertOne(document,{session});});});
  return Response.json({...saved,width:image.width,height:image.height});
 }catch(error){if(error instanceof Error&&error.message==='登录已失效，请重新登录')return Response.json({message:error.message},{status:401});return Response.json({message:'图片无法读取，请选择静态JPG、PNG或WebP图片'}, {status:400});}
}
