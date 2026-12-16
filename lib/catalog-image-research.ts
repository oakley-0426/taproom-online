import {reviewCatalogImages,catalogImageReviewEnabled} from './catalog-image-review';
import {directoryImages} from './catalog-image-directories';
import {imageEditionName,shopLabel} from './catalog-shop-label';
import {archiveImages} from './catalog-label-archive';
import {corroboratedImageBrewery} from './catalog-image-identity';
import {imageCandidates,imageSearchSummary} from './catalog-image-confirmation';
import {bilingualImageIdentity,discoverSearchMediaReport,canCollectProductSource,type MediaCandidate} from './catalog-media';
import {createProductDataCollector} from './catalog-product-collection';
import {imageResearchQueries} from './catalog-research-plan';
import type {SearchProResult} from './tencent-searchpro';
import {catalogWebQuery,catalogSearchProvider} from './catalog-web-search';
import type {SearchProgressHandler} from './catalog-search-stream';

// Both categories belong to one search. A successful label search never ends the photo search.
// The caller owns the pages, request IDs and request-local page collector.
export async function researchBeerImages(name:string,brewery:string,pages:SearchProResult['pages'],runs:NonNullable<SearchProResult['runs']>,collect:ReturnType<typeof createProductDataCollector>,existing:MediaCandidate[]=[],signal?:AbortSignal,onProgress?:SearchProgressHandler,providerUnavailable='',modelLimited=false,imageStyle=''){
 const failures:{url:string;message:string}[]=[];
 const queries:{field:6|7;pages:number;failed:boolean;attempts?:number}[]=[];
 const provider=catalogSearchProvider('images');
 for(const [index,plan] of imageResearchQueries(name,brewery).entries()){
  const field=index===0?6:7;let count=0,failed=false;
  signal?.throwIfAborted();
  if(providerUnavailable){
   queries.push({field,pages:0,failed:true,attempts:0});
   if(!failures.length)failures.push({url:'',message:providerUnavailable});
   continue;
  }
  onProgress?.({stage:'images',message:`正在搜索${plan.purpose}…`});
  try{
   const result=await catalogWebQuery(plan.query,signal,'images');count=result.pages.length;
   runs.push({purpose:plan.purpose,provider,query:result.query,requestId:result.requestId,pages:count});
   for(const page of result.pages){
    const previous=pages.find(p=>p.url===page.url);
    if(previous){previous.images=[...previous.images,...page.images].filter((m,i,a)=>a.findIndex(x=>x.url===m.url)===i).slice(0,60);if(page.snippet.length>previous.snippet.length)previous.snippet=page.snippet;}
    else pages.push(page);
   }
   onProgress?.({stage:'images',message:'已检索本类来源，正在核对产品图片…'});
  }catch(error){
   signal?.throwIfAborted();failed=true;
   runs.push({purpose:plan.purpose,provider,query:plan.query,requestId:'',pages:0});
   failures.push({url:'',message:`${plan.purpose}检索暂时失败，已取得的其他资料保留`});
  }
  queries.push({field,pages:count,failed});
 }
 // Reuse this search's published product pages; neither category gets paid retries.
 brewery=brewery||corroboratedImageBrewery(pages,name);
 name=imageEditionName(name,imageStyle);
 const bilingual=bilingualImageIdentity(pages,name,brewery);
 if(bilingual){name=bilingual.name;brewery=bilingual.brewery;}
 const collected=await collect(pages.map(p=>p.url),name,brewery,signal,true);
 failures.push(...collected.pageFailures);
 const discovered=discoverSearchMediaReport(pages,name,brewery,true),hints=discovered.mediaCandidates;
 const candidates=imageCandidates([...existing,...collected.mediaCandidates,...hints],name).map(m=>({...m,manualConfirmation:true}));
 // A named publisher directory may fill a missing category. Keep both
 // the existing SearchPro budget and the single, bounded image review.
 const vision=!modelLimited&&catalogImageReviewEnabled();
 const until=Date.now()+16000;
 const chinese=/[\u4e00-\u9fff]/.test(name);
 // An existing package photo can be checked against the print archives
 // while the artwork directory loads. Share one total deadline and keep
 // a successful publisher result even when another one stalls.
 const early=vision&&!chinese&&!name.includes('&')&&candidates.some(m=>m.field===7)&&!candidates.some(m=>m.field===6)
  ?archiveImages(pages,name,brewery,candidates,signal).catch(()=>[]):undefined;
 const extra=modelLimited||vision?await directoryImages(pages,name,brewery,candidates,signal):[];
 const existingMedia=[...candidates,...extra];
 if(early){
  const labels=await early;
  if(!existingMedia.some(m=>m.field===6))extra.push(...labels);
 }else if(vision&&until>Date.now()&&[6,7].some(field=>!existingMedia.some(m=>m.field===field))){
  try{
   if(chinese){
    const budget=AbortSignal.timeout(Math.max(1,until-Date.now()));
    const label=!existingMedia.some(m=>m.field===6)&&await shopLabel(pages,name,brewery,signal?AbortSignal.any([signal,budget]):budget);
    if(label)extra.push(label);
   }else extra.push(...await archiveImages(pages,name,brewery,existingMedia,signal,undefined,until-Date.now()));
  }catch{signal?.throwIfAborted();} // Optional directories never discard successful results.
 }
 const reviewed=await reviewCatalogImages([...candidates,...extra],pages,name,brewery,signal,onProgress,modelLimited);
 const mediaCandidates=reviewed.mediaCandidates;
 failures.push(...reviewed.failures);
 const message=imageSearchSummary(mediaCandidates);
 const rawHints=[...new Set(pages.flatMap(p=>p.images.map(m=>m.url)))],acceptedUrls=new Set(mediaCandidates.map(m=>m.url));
 const details={queries,sourcePages:pages.length,imageHints:rawHints.length,filteredHints:rawHints.filter(url=>!acceptedUrls.has(url)).length,rejectedHints:discovered.rejectedHints.filter(item=>!acceptedUrls.has(item.url)),unsupportedSources:pages.filter(p=>!canCollectProductSource(p,name,brewery)).map(p=>p.url),readFailures:collected.pageFailures.length};
 onProgress?.({stage:'images',message,mediaCandidates});
 return {mediaCandidates,mediaSearch:{finalized:true,message,failures,details}};
}
