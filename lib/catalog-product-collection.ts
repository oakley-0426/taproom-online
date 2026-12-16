import {createPublicPageReader} from './public-product-page';
import {reviewedPageHosts as hosts,breweryOfficialHosts} from './catalog-media-sources';
import {ratingResearchSources} from './catalog-rating';
import {conflictingImageEdition} from './catalog-image-identity';
import {imageNameCore,primaryResearchName} from './catalog-research-plan';
import {mediaUrl,imageNameMatches,productTextMatches,productPageExcerpt,discoverMedia,discoverProductFacts,canCollectProductSource,
 decodeMediaText as decode,decodedPath,productPath,type MediaCandidate,type ProductPageFact,type ProductSourceEvidence,type PublicPageReader} from './catalog-media';

// Known publishers receive the same DNS pinning and public-address checks as new publishers.
export const reviewedProductPage=createPublicPageReader({acceptUrl:(value,initial)=>{
 const url=new URL(value),source=new URL(initial);
 return hosts.has(url.hostname)&&!!mediaUrl(value)&&!url.port&&url.hostname.replace(/^www\./,'')===source.hostname.replace(/^www\./,'');
}});
type ProductCollectionSession={pages:Map<string,ReturnType<typeof reviewedProductPage>>;retryPages:Set<string>;linked:Set<string>;sitemapAttempted:boolean;publicReader?:PublicPageReader;evidence?:ProductSourceEvidence[]};
// Share page reads and fallback budgets within one beer search, never across users or requests.
export function createProductDataCollector(publicReader?:PublicPageReader,evidence?:ProductSourceEvidence[]){
 const session:ProductCollectionSession={pages:new Map(),retryPages:new Set(),linked:new Set(),sitemapAttempted:false,publicReader,evidence};
 return (urls:string[],name:string,brewery='',signal?:AbortSignal,manualReview=false)=>collectProductData(urls,name,brewery,signal,manualReview,session);
}
export async function collectProductData(sourceUrls:string[],productName:string,brewery='',signal?:AbortSignal,manualReview=false,session?:ProductCollectionSession){
 const candidates:MediaCandidate[]=[],facts:ProductPageFact[]=[];
 const pageSources:{url:string;snippet:string}[]=[],pageFailures:{url:string;message:string}[]=[];
 const seen=new Set<string>();
 const linked=session?.linked||new Set<string>();
 const core=imageNameCore(productName);
 const readPage=(url:string,format:'html'|'sitemap'='html')=>{
  const key=format+':'+url,cached=session?.pages.get(key);if(cached)return cached;
  const target=new URL(url);
  const request=hosts.has(target.hostname)?reviewedProductPage(url,signal,format):session?.publicReader?session.publicReader(url,signal,format):Promise.reject(Error('不支持的产品页'));
  if(!session)return request;
  const pending=request.catch(error=>{
   // A transient failure in the text stage must not hide a product's images.
   // A later stage may re-read at most two exact pages once per search.
   const interrupted=error?.name==='TimeoutError'||['ETIMEDOUT','ECONNRESET','ERR_STREAM_PREMATURE_CLOSE'].includes(error?.code);
   const path=decodedPath(target.pathname);
   if(interrupted&&format==='html'&&!signal?.aborted&&!session.retryPages.has(key)&&session.retryPages.size<2&&
    imageNameMatches(path,core)&&!conflictingImageEdition(path,productName)){
    session.retryPages.add(key);
    session.pages.delete(key);
   }
   throw error;
  });
  session.pages.set(key,pending);
  return pending;
 };
 const supported=[...new Set(sourceUrls)].filter(value=>{try{const url=new URL(value),evidence=session?.evidence?.find(p=>p.url===value);if(!mediaUrl(value)||url.port||!hosts.has(url.hostname)&&!(session?.publicReader&&evidence&&canCollectProductSource(evidence,productName,brewery)))return false;const bid=url.hostname.replace(/^www\./,'')==='untappd.com'?url.pathname.match(/^\/b\/[^/]+\/(\d+)/)?.[1]:null;const key=bid?'untappd:'+bid:url.href;if(seen.has(key))return false;seen.add(key);return true;}catch{return false;}});
 const officialHosts=breweryOfficialHosts(brewery);
 const priority=(value:string)=>{
  const u=new URL(value),host=u.hostname.replace(/^www\./,''),path=decodedPath(u.pathname);
  const title=session?.evidence?.find(page=>page.url===value)?.label||'';
  if(conflictingImageEdition(path+' '+title,productName))return -20;
  const exact=imageNameMatches(path,core),named=imageNameMatches(title,productName);
  return (officialHosts.includes(host)?exact||named?10:3:0)+(exact?6:0)+(named?4:0)+
   (/\/(?:products?|product-page)\//.test(u.pathname)?4:productPath.test(u.pathname)?2:0)-(host==='untappd.com'?1:0);
 };
 await Promise.all(ratingResearchSources(supported.sort((a,b)=>priority(b)-priority(a)).map(url=>({url})),8).map(({url:sourceUrl})=>sourceUrl).map(async sourceUrl=>{
  signal?.throwIfAborted();
  let url:URL;try{url=new URL(sourceUrl);}catch{return;}
  // URLs were admitted from server-owned search evidence above; new publishers
  // use the public reader, which pins DNS and revalidates every redirect.
  if(url.protocol!=='https:'||url.port||url.username||url.password)return;
  try{
   const {html,url:finalUrl}=await readPage(sourceUrl);candidates.push(...discoverMedia(html,finalUrl,productName,manualReview,brewery));facts.push(...discoverProductFacts(html,finalUrl,productName,brewery));
   const snippet=productPageExcerpt(html,productName);if(snippet)pageSources.push({url:finalUrl,snippet});
   // Follow at most two published exact-product links from menus/listings. Never invent paths or CDN variants.
   for(const anchor of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
    let next:URL;try{next=new URL(decode(anchor[1]),finalUrl);}catch{continue;}next.hash='';
    if(linked.size>=2||supported.includes(next.href)||linked.has(next.href)||next.hostname!==new URL(finalUrl).hostname||!mediaUrl(next.href)||!productPath.test(next.pathname)||!productTextMatches(decodedPath(next.pathname),primaryResearchName(productName)))continue;
    linked.add(next.href);
    try{const page=await readPage(next.href);candidates.push(...discoverMedia(page.html,page.url,productName,manualReview,brewery));const text=productPageExcerpt(page.html,productName);if(text)pageSources.push({url:page.url,snippet:text});}catch{signal?.throwIfAborted();pageFailures.push({url:next.href,message:'产品图片来源暂时无法读取'});}
   }
  }catch(error){signal?.throwIfAborted();pageFailures.push({url:sourceUrl,message:error instanceof Error&&error.message.startsWith('来源网站')?'来源网站限制访问':error instanceof Error&&error.name==='TimeoutError'?'来源网页读取超时':'来源网页暂时无法读取'});}
 }));
 // Some search providers ignore site: or omit the exact product page. Consult one
 // reviewed publisher's public sitemap, then follow at most two published product URLs.
 if(manualReview){
  const publishers=new Set(['hudsonvalleybrewery.com','halfwaycrooks.beer','hkbeerco.com']);
  const breweryKey=primaryResearchName(brewery).toLowerCase().replace(/(?:brewery|brewing|company|beer|co\b)|[^a-z0-9]/g,'');
  const publisher=supported.map(value=>new URL(value)).find(u=>publishers.has(u.hostname.replace(/^www\./,''))&&(!breweryKey||u.hostname.replace(/[^a-z0-9]/g,'').includes(breweryKey))&&!candidates.some(m=>new URL(m.sourceUrl).hostname.replace(/^www\./,'')===u.hostname.replace(/^www\./,'')));
  if(publisher&&linked.size<2&&!session?.sitemapAttempted){
   if(session)session.sitemapAttempted=true;
   const sitemap=publisher.origin+'/sitemap.xml';
   try{const {html:xml}=await readPage(sitemap,'sitemap');
    const urls=(xml.match(/<loc>[^<]+<\/loc>/gi)||[]).flatMap(tag=>{const value=decode(tag.slice(5,-6).trim());try{const u=new URL(value);return mediaUrl(value)&&hosts.has(u.hostname)&&u.hostname.replace(/^www\./,'')===publisher.hostname.replace(/^www\./,'')&&/\/(?:products|beers?|beer-ordering|craftbeer|blog)\//.test(u.pathname)&&productTextMatches(decodedPath(u.pathname),primaryResearchName(productName))?[u.href]:[];}catch{return [];}}).sort().reverse();
    for(const url of [...new Set(urls)]){if(linked.size>=2)break;if(linked.has(url)||supported.includes(url))continue;linked.add(url);
     try{const page=await readPage(url);candidates.push(...discoverMedia(page.html,page.url,productName,true,brewery));const text=productPageExcerpt(page.html,productName);if(text)pageSources.push({url:page.url,snippet:text});}catch{signal?.throwIfAborted();pageFailures.push({url,message:'官网产品图片暂时无法读取'});}
    }
   }catch{signal?.throwIfAborted();pageFailures.push({url:sitemap,message:'官网站点地图暂时无法读取'});}
  }
 }
 return {mediaCandidates:candidates.filter((m,i)=>candidates.findIndex(x=>x.field===m.field&&x.url===m.url)===i).slice(0,manualReview?60:8),facts,pageSources,pageFailures};
}

export async function collectMedia(sourceUrls:string[],productName:string){return (await collectProductData(sourceUrls,productName)).mediaCandidates;}

