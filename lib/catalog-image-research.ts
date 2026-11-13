import {imageCandidates} from './catalog-image-confirmation';
import {discoverSearchMedia,discoverSearchMediaReport,canCollectProductSource,type MediaCandidate} from './catalog-media';
import {createProductDataCollector} from './catalog-product-collection';
import {imageResearchQueries} from './catalog-research-plan';
import type {SearchProResult} from './tencent-searchpro';
import {catalogWebQuery,catalogSearchProvider} from './catalog-web-search';
import type {SearchProgressHandler} from './catalog-search-stream';

// Both categories belong to one search. A successful label search never ends the photo search.
// The caller owns the pages, request IDs and request-local page collector.
export async function researchBeerImages(name:string,brewery:string,pages:SearchProResult['pages'],runs:NonNullable<SearchProResult['runs']>,collect:ReturnType<typeof createProductDataCollector>,existing:MediaCandidate[]=[],signal?:AbortSignal,onProgress?:SearchProgressHandler,providerUnavailable=''){
 const failures:{url:string;message:string}[]=[];
 const queries:{field:6|7;pages:number;failed:boolean;attempts?:number}[]=[];
 const provider=catalogSearchProvider('images');
 const candidates=()=>imageCandidates([...existing,...discoverSearchMedia(pages,name,brewery,true)],name);
 for(const [index,plan] of imageResearchQueries(name,brewery).entries()){
  const field=index===0?6:7;let count=0,failed=false;
  signal?.throwIfAborted();
  if(providerUnavailable){
   queries.push({field,pages:0,failed:true,attempts:0});
   if(!failures.length)failures.push({url:'',message:providerUnavailable});
   continue;
  }
  onProgress?.({stage:'images',message:`正在搜索${plan.purpose}…`,mediaCandidates:candidates()});
  try{
   const result=await catalogWebQuery(plan.query,signal,'images');count=result.pages.length;
   runs.push({purpose:plan.purpose,provider,query:result.query,requestId:result.requestId,pages:count});
   for(const page of result.pages){
    const previous=pages.find(p=>p.url===page.url);
    if(previous){previous.images=[...previous.images,...page.images].filter((m,i,a)=>a.findIndex(x=>x.url===m.url)===i).slice(0,60);if(page.snippet.length>previous.snippet.length)previous.snippet=page.snippet;}
    else pages.push(page);
   }
   const mediaCandidates=candidates();
   onProgress?.({stage:'images',message:mediaCandidates.some(m=>m.field===field)?'已取得图片候选，可查看并人工确认。':'本次未取得这一类的可用候选。',mediaCandidates});
  }catch(error){
   signal?.throwIfAborted();failed=true;
   runs.push({purpose:plan.purpose,provider,query:plan.query,requestId:'',pages:0});
   failures.push({url:'',message:`${plan.purpose}检索暂时失败，已取得的其他资料保留`});
  }
  queries.push({field,pages:count,failed});
 }
 // Reuse this search's published product pages; neither category gets paid retries.
 const collected=await collect(pages.map(p=>p.url),name,brewery,signal,true);
 failures.push(...collected.pageFailures);
 const discovered=discoverSearchMediaReport(pages,name,brewery,true),hints=discovered.mediaCandidates;
 const mediaCandidates=imageCandidates([...existing,...collected.mediaCandidates,...hints],name).map(m=>({...m,manualConfirmation:true}));
 const labels=mediaCandidates.filter(m=>m.field===6).length,photos=mediaCandidates.filter(m=>m.field===7).length;
 const message=`已搜集酒标／Logo ${labels} 张、酒体图 ${photos} 张（每类最多10张）；${labels?'':'暂未取得本款酒标候选；'}${photos?'':'暂未取得本款罐瓶实拍候选；'}${labels||photos?'请查看原图后确认。':'本次未取得可展示图片，请展开搜集情况查看原因。'}`;
 const rawHints=[...new Set(pages.flatMap(p=>p.images.map(m=>m.url)))],acceptedUrls=new Set(hints.map(m=>m.url));
 const details={queries,sourcePages:pages.length,imageHints:rawHints.length,filteredHints:rawHints.filter(url=>!acceptedUrls.has(url)).length,rejectedHints:discovered.rejectedHints,unsupportedSources:pages.filter(p=>!canCollectProductSource(p,name,brewery)).map(p=>p.url),readFailures:collected.pageFailures.length};
 onProgress?.({stage:'images',message,mediaCandidates});
 return {mediaCandidates,mediaSearch:{message,failures,details}};
}
