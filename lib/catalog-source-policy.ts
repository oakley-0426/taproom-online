import type {MediaCandidate} from './catalog-media';
import type {SearchProPage} from './tencent-searchpro';

/** SearchPro can return excluded hosts even with a negative site operator.
 * Enforce this independently on source pages, embedded images and redirects. */
export function excludedCatalogUrl(value:string){
 try{
  const url=new URL(value);
  if(/(?:^|\.)jiuhuar\.com$/i.test(url.hostname.replace(/\.+$/,'')))return true;
  // Image optimizers can wrap the original CDN URL in a path or query.
  let wrapped=url.pathname+url.search;
  for(let i=0;i<3;i++){
   if(/(?:^|[/.=])jiuhuar\.com\.*(?:[/:?#&]|$)/i.test(wrapped))return true;
   if(!wrapped.includes('%'))break;
   wrapped=wrapped.replace(/%([0-9A-F]{2})/ig,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
  }
  return false;
 }catch{return false;}
}
export function catalogProviderQuery(query:string){
 const suffix=' -site:jiuhuar.com';
 return query.replace(/(?:^|\s)-?site:(?:[a-z0-9-]+\.)*jiuhuar\.com\S*/gi,'').slice(0,500-suffix.length).trimEnd()+suffix;
}
export function allowedCatalogImage(m:Pick<MediaCandidate,'url'|'sourceUrl'>){
 return !excludedCatalogUrl(m.url)&&!excludedCatalogUrl(m.sourceUrl);
}
// Previous drafts can contain excluded CDN links. Retain text citations and
// never mutate stored evidence or re-expose rejected hints after review.
export function catalogPageImages(page:SearchProPage,finalized=false){
 if(finalized||excludedCatalogUrl(page.url))return [];
 return (page.images||[]).filter(pic=>!excludedCatalogUrl(pic.url));
}
