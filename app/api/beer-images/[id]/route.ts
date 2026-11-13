import {can} from '@/lib/permissions';
import {actor} from '@/lib/auth';
import {readBeerImageBytes} from '@/lib/beer-image-db';
import {getDb} from '@/scripts/mongo.mjs';
import {imageFilename} from '@/lib/beer-image-storage';
import sharp from 'sharp';
export const runtime='nodejs';
export async function GET(r:Request,{params}:{params:Promise<{id:string}>}){
 const user=await actor(r);if(!user)return new Response(null,{status:401});if(!can(user,'beer.view')&&!can(user,'catalog.view')&&!can(user,'inventory.view'))return new Response(null,{status:403});const {id}=await params;if(!/^[a-f0-9-]{36}$/.test(id))return new Response(null,{status:404});
 const permitted=async()=>{const fresh=await actor(r);return can(fresh,'beer.view')||can(fresh,'catalog.view')||can(fresh,'inventory.view');};
 const db=await getDb(),image=await db.collection('beer_images').findOne({_id:id as any});if(!image)return new Response(null,{status:404});
 const url=new URL(r.url),headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
 if(url.searchParams.get('info')==='1'){
  let width=image.width,height=image.height;if(!width||!height){const meta=await sharp(await readBeerImageBytes(db,image),{limitInputPixels:40000000}).metadata();width=meta.autoOrient?.width||meta.width;height=meta.autoOrient?.height||meta.height;}
  if(!await permitted())return new Response(null,{status:403});return Response.json({width,height,size:image.size,mime:image.mime,quality:Math.min(width,height)>=800?'original':'limited'},{headers});
 }
 if(url.searchParams.get('download')==='1'&&!can(await actor(r),'files.read'))return new Response(null,{status:403});
 const bytes=await readBeerImageBytes(db,image);
 if(url.searchParams.get('preview')==='1'||!can(await actor(r),'files.read')){const preview=await sharp(bytes,{limitInputPixels:40000000}).rotate().resize({width:360,height:200,fit:'inside',withoutEnlargement:true}).webp({quality:80}).toBuffer();if(!await permitted())return new Response(null,{status:403});return new Response(preview,{headers:{...headers,'Content-Type':'image/webp'}});}
 const filename=imageFilename(url.searchParams.get('name')||image.filename?.replace(/\.[^.]+$/,'')||'酒款图片',image.mime);
 if(!await permitted()||!can(await actor(r),'files.read'))return new Response(null,{status:403});return new Response(bytes,{headers:{...headers,'Content-Type':image.mime,'Content-Length':String(bytes.length),...(url.searchParams.get('download')==='1'?{'Content-Disposition':`attachment; filename="beer-${id}.${filename.split('.').at(-1)}"; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16))}`}:{})}});
}
