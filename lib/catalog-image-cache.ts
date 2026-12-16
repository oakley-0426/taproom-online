import {allowedCatalogImage,catalogPageImages} from './catalog-source-policy';
import {createHash,randomUUID} from 'node:crypto';
import type {prepareBeerImage} from './beer-image-storage';
import type {SearchOutcome} from './catalog-search';
import type {MediaCandidate} from './catalog-media';

// Short-lived, process-local snapshots of decoded public images. A browser
// cannot submit a URL or a digest to this cache to initiate a network read.
type Image=Awaited<ReturnType<typeof prepareBeerImage>>;
type Reference=Pick<MediaCandidate,'url'|'sourceUrl'|'contentHash'>;
type Entry={image:Image;expires:number;views:Map<string,string>};
const maxBytes=32*1024*1024,maxEntries=96,ttl=10*60*1000;
const globals=globalThis as typeof globalThis & {taproomReviewImages?:Map<string,Entry>};
const entries=globals.taproomReviewImages??=new Map<string,Entry>();
const key=(m:Reference)=>createHash('sha256').update(JSON.stringify([m.url,m.sourceUrl,m.contentHash])).digest('hex');
function prune(){
 const now=Date.now();let size=0;
 for(const [id,entry] of entries){
  if(now>=entry.expires)entries.delete(id);
  else size+=entry.image.size;
 }
 for(const [id,entry] of entries){
  if(entries.size<=maxEntries&&size<=maxBytes)break;
  entries.delete(id);size-=entry.image.size;
 }
}
export function rememberReviewedImage(m:Reference,image:Image){
 if(!m.contentHash||image.size>maxBytes||createHash('sha256').update(image.bytes).digest('hex')!==m.contentHash)return;
 prune();
 const id=key(m);if(entries.has(id))return;
 entries.set(id,{image,expires:Date.now()+ttl,views:new Map()});
 prune();
 setTimeout(prune,ttl+10).unref();
}
export function cachedReviewedImage(m:Reference){
 if(!m.contentHash)return;
 prune();return entries.get(key(m))?.image;
}
// Issue view IDs after the search route has checked the user's session and
// permissions. These IDs never become persistent draft or catalog fields.
export function withImagePreviews(outcome:SearchOutcome,userId:string,scope:string){
 const {review,searchPro}=outcome;
 // Filter on read as well, including drafts saved before source exclusions.
 const view={...outcome,
  ...(review?.images?{review:{...review,images:review.images.filter(allowedCatalogImage)}}:{}),
  ...(searchPro?.pages?{searchPro:{...searchPro,pages:searchPro.pages.map(page=>({...page,images:catalogPageImages(page)}))}}:{}),
 };
 if(!outcome.mediaCandidates?.length)return view;
 prune();
 const viewer=JSON.stringify([userId,scope]);
 const mediaCandidates=outcome.mediaCandidates.filter(allowedCatalogImage).map(m=>{
  const entry=m.contentHash&&entries.get(key(m));if(!entry)return m;
  const id=entry.views.get(viewer)||randomUUID();
  if(!entry.views.has(viewer)&&entry.views.size>=16)entry.views.delete(entry.views.keys().next().value!);
  entry.views.set(viewer,id);
  return {...m,previewId:id};
 });
 return {...view,mediaCandidates};
}
export function reviewedImagePreview(id:string,userId:string,scope:string){
 if(!/^[a-f0-9-]{36}$/.test(id))return;
 prune();
 const viewer=JSON.stringify([userId,scope]);
 for(const entry of entries.values())if(entry.views.get(viewer)===id)return entry.image;
}
