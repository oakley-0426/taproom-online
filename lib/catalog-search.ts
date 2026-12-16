import type {SearchProgressHandler} from './catalog-search-stream';
import type {MediaCandidate} from './catalog-media';
import {researchBeerFocused,type Evidence,type IbuEvidence} from './catalog-research';
import {searchProKey,type SearchProResult} from './tencent-searchpro';
import type {NameQuery} from './catalog-name-input';
import type {ResearchTarget} from './catalog-research-plan';
import type {LibraryPassage} from './catalog-library';
import type {CatalogSearchExecution} from './catalog-search-state';
export {parseNames} from './catalog-name-input';
export type BeerCandidate={id:number;name:string;brewery:string;style:string;abv:string;description:string;image:string;rating:string;ratingCount?:number;country:string;url:string};
export type ImageSearchReport={finalized?:boolean;message:string;failures:{url:string;message:string}[];details?:{queries:{field:6|7;pages:number;failed:boolean;attempts?:number}[];sourcePages:number;imageHints:number;filteredHints:number;rejectedHints?:import('./catalog-media').RejectedImageHint[];unsupportedSources:string[];readFailures:number}};
export type ResearchReview={nameEvidence?:import('./catalog-identity').NameEvidence[];search?:CatalogSearchExecution;approximateCandidates?:import('./catalog-match').ResearchMatchCandidate[];testedAt:string;identity:string;warning:string;mediaSearch?:ImageSearchReport;evidence:Evidence[];ibuEvidence?:IbuEvidence[];images?:MediaCandidate[];applied?:{field:number;nameField?:import('./catalog-identity').NameEvidence['field'];rowVersion?:number;value:string;previous:string;sourceValue?:string;sourceUrl:string;at:string;by:string;manual?:boolean;action?:'confirmed'|'updated';reviewState?:string}[]};
export type SearchOutcome={classifications?:import('./catalog-classifications').ClassificationOption[];styleEvidence?:Evidence[];nameEvidence?:import('./catalog-identity').NameEvidence[];execution?:CatalogSearchExecution;status:string;values:string[];sources:{label:string;url:string}[];candidates:BeerCandidate[];mode:'untappd'|'local'|'unconfigured'|'tencent'|'searchpro'|'serpapi';identity?:{name:string;brewery:string};candidateIdentity?:{name:string;brewery:string};evidence?:Evidence[];ibuEvidence?:IbuEvidence[];mediaCandidates?:MediaCandidate[];searchPro?:SearchProResult;review?:ResearchReview;message:string};
export function searchConfiguration(){
 const configured=!!searchProKey();
 return {provider:'腾讯SearchPro',configured,imageConfigured:configured,modelConfigured:!!process.env.TENCENT_TOKENHUB_API_KEY,configurationOnly:true,providerVerified:false};
}
export function searchConfigured(){return searchConfiguration().configured;}
const key=(s:string)=>s.toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
const text=(v:unknown)=>typeof v==='string'?v.slice(0,4000):'';
const numeric=(v:unknown,min=0,max=100)=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=min&&Number(v)<=max?String(v):'';
export function mapCandidate(item:any):BeerCandidate|null{
 const b=item?.beer||item,brewery=item?.brewery||b?.brewery||{};if(!Number.isInteger(b?.bid)||b.bid<=0||!text(b.beer_name))return null;
 return {id:b.bid,name:text(b.beer_name),brewery:text(brewery.brewery_name),style:text(b.beer_style),abv:numeric(b.beer_abv),description:text(b.beer_description),image:typeof b.beer_label==='string'&&b.beer_label.startsWith('https://')?b.beer_label:'',rating:numeric(b.rating_score,0,5),ratingCount:Number.isInteger(b.rating_count)?b.rating_count:undefined,country:text(brewery.country_name||brewery.location?.country_name),url:`https://untappd.com/beer/${b.bid}`};
}
export async function searchBeer(query:NameQuery,local:{values:string[];sources?:{label:string;url:string}[];status?:string;brewery?:string;researchTarget?:ResearchTarget}[],signal?:AbortSignal,onProgress?:SearchProgressHandler,library:Promise<LibraryPassage[]>=Promise.resolve([])):Promise<SearchOutcome>{
 signal?.throwIfAborted();
 onProgress?.({stage:'search',message:'正在按酒名和辅助条件检索来源…'});
 const found=local.filter(r=>key(r.values[0]||'')===key(query.name));
 let onlineFailure='';
 // All online lookups use SearchPro, including obsolete provider settings.
 if(searchConfigured()||process.env.BEER_SEARCH_PROVIDER){
  const match=found.length===1?found[0]:undefined;
  try{const outcome=await researchBeerFocused(query.name,{...(match?.researchTarget||{english:match?.values[5],brewery:match?.brewery}),hints:query.hints},signal,onProgress,library);
   const execution:CatalogSearchExecution={kind:'online',checkedAt:new Date().toISOString(),message:outcome.message};
   return {...outcome,execution,review:{...(outcome.review||{testedAt:execution.checkedAt,identity:'missing',warning:'尚未完成酒款身份核验，请核对来源与版本。',evidence:outcome.evidence||[]}),search:execution}};
  }
  catch(error){signal?.throwIfAborted();if(found.length!==1&&!(await library).length)throw error;onlineFailure=error instanceof Error?error.message:'互联网检索失败';}
 }
 const values=Array(30).fill('');values[0]=query.name;
 // Offline reference copies shared data only, never stock, supplier or order fields.
 if(found.length===1)for(const i of [1,2,3,4,5,6,7,8,26])values[i]=found[0].values[i]||'';
 const passages=await library;
 const message=(onlineFailure?'互联网检索未完成：'+onlineFailure:found.length===1?'已参考本地同名资料，尚未联网核实；请检查酒款版本':'未配置腾讯SearchPro联网检索，已新增待检索记录')+(passages.length?`；本地资料库找到 ${passages.length} 个相关片段`:'' );
 values[27]=[message,found.length===1?found[0].values[27]:''].filter(Boolean).join('\n').slice(0,4000);
 const evidence:Evidence[]=passages.map(p=>({field:2,value:p.snippet,url:p.url,quote:p.snippet.slice(0,1500),state:'needs_review'}));
 const hasLocal=found.length===1||passages.length>0,execution:CatalogSearchExecution={kind:onlineFailure?'failed':hasLocal?'local':'pending',checkedAt:new Date().toISOString(),message};
 return {execution,values,status:onlineFailure?'联网检索失败 · 本地参考保留':hasLocal?'本地参考 · 待联网核实':'待联网检索',sources:[...(found.length===1?found[0].sources||[]:[]),...passages.map(({url,label})=>({url,label}))],candidates:[],mode:hasLocal?'local':'unconfigured',message,evidence,review:{search:execution,testedAt:execution.checkedAt,identity:'missing',warning:[onlineFailure?'互联网检索未完成：'+onlineFailure:'',hasLocal?'本地内容尚未自动核对，请核对酒款、版本与来源后人工确认。':'联网搜索尚未启用；当前填写内容已保留，启用服务后可重新搜索。'].filter(Boolean).join('；'),evidence}};
}
