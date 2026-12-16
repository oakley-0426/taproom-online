import {reviewedImageHosts,additionalImageHosts,publicSourceUrl} from './catalog-media-sources';
import sharp from 'sharp';
import {cachedReviewedImage} from './catalog-image-cache';
import {createHash} from 'node:crypto';
import {readPublicImage} from './public-product-page';
export const IMAGE_STORAGE_TARGET=2*1024*1024;
export const IMAGE_STORAGE_LIMIT=20*1024*1024;
export const IMAGE_FETCH_LIMIT=IMAGE_STORAGE_LIMIT;
export async function prepareBeerImage(input:Buffer,preserveOriginal=false){
 if(input.length>IMAGE_STORAGE_LIMIT)throw Error('图片不能超过20MB');
 const meta=await sharp(input,{limitInputPixels:40000000}).metadata();
 if(!['jpeg','png','webp'].includes(meta.format||'')||!meta.width||!meta.height||(meta.pages||1)>1)throw Error('仅支持静态JPG、PNG、WebP图片');
 // Metadata alone accepts a valid header followed by truncated image data. Validate
 // the full encoded payload even when the caller needs the original bytes unchanged.
 if(preserveOriginal||input.length<=IMAGE_STORAGE_TARGET){
  await sharp(input,{limitInputPixels:40000000,failOn:'warning'}).timeout({seconds:15}).stats();
 }
 let bytes=input,format=meta.format!;
 // Small original files stay small. File size alone is not a measure of detail.
 if(!preserveOriginal&&bytes.length>IMAGE_STORAGE_TARGET){
  const outputFormat=meta.hasAlpha?'webp':'jpeg';
  for(const quality of [98,94,90,86,82]){
   const pipeline=sharp(input,{limitInputPixels:40000000}).rotate();
   const candidate=await (outputFormat==='webp'?pipeline.webp({quality}):pipeline.jpeg({quality,mozjpeg:true})).toBuffer();
   if(candidate.length<bytes.length){bytes=candidate;format=outputFormat;}
   if(bytes.length<=IMAGE_STORAGE_TARGET)break;
  }

 }
 if(bytes.length>IMAGE_STORAGE_LIMIT)throw Error('图片不能超过20MB');
 const saved=await sharp(bytes,{limitInputPixels:40000000}).metadata();
 const width=saved.autoOrient?.width||saved.width!,height=saved.autoOrient?.height||saved.height!;
 return {bytes,mime:'image/'+(format==='jpeg'?'jpeg':format),size:bytes.length,width,height,quality:Math.min(width,height)>=800?'original':'limited',originalSize:input.length};
}
export function imageFilename(label:string,mime:string){
 const name=label.normalize('NFKC').replace(/[\u0000-\u001f\u007f/\\:"<>|?*]/g,'').trim().slice(0,100)||'酒款图片';
 return name+'.'+(mime==='image/jpeg'?'jpg':mime==='image/png'?'png':'webp');
}
export function reviewedImageUrl(value:string,source:string){
 try{const url=new URL(value),page=new URL(source);return url.protocol==='https:'&&page.protocol==='https:'&&!url.username&&!url.password&&!url.port&&!page.port&&!page.username&&!page.password&&!!(reviewedImageHosts[page.hostname]||additionalImageHosts[page.hostname])?.includes(url.hostname);}catch{return false;}
}
export async function fetchReviewedImage(url:string,source:string,preserveOriginal=false,provenance?:{productScoped?:boolean;contentHash?:string;signal?:AbortSignal},readDynamic=readPublicImage){
 const reviewed=reviewedImageUrl(url,source);
 if(!reviewed){
  // Only a server-owned, product-scoped discovery record can authorize a dynamic publisher.
  if(provenance?.productScoped!==true||!publicSourceUrl(url)||!publicSourceUrl(source))throw Error('图片缺少已核对的产品来源，请重新检索或下载后上传');
 }
 // An allowlisted name is provenance, never permission to reach a private address.
 const originalHost=new URL(url).hostname;
 const allowed=(next:string)=>reviewedImageUrl(next,source)||!reviewed&&new URL(next).hostname===originalHost;
 provenance?.signal?.throwIfAborted();
 const snapshot=preserveOriginal&&cachedReviewedImage({url,sourceUrl:source,contentHash:provenance?.contentHash});
 if(snapshot)return snapshot;
 const bytes=await readDynamic(url,provenance?.signal,allowed);
 if(provenance?.contentHash&&createHash('sha256').update(bytes).digest('hex')!==provenance.contentHash)throw Error('来源图片已变化，请重新搜索并确认图片');
 return prepareBeerImage(bytes,preserveOriginal);
}
