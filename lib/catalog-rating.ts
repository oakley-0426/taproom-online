import type {Evidence} from './catalog-research';
/** Provider relevance scores and unattributed legacy scores are never Untappd ratings. */
export function untappdRatingEvidence(item:Evidence|undefined){
 if(!item||item.field!==3||item.platform!=='Untappd'||!Number.isSafeInteger(item.ratingCount)||(item.ratingCount||0)<=0||item.state==='rejected'&&item.sourceValidated!==true)return false;
 const numbers=[item.quote,...(item.citations||[]).map(c=>c.quote)].join(' ').match(/\b\d+(?:,\d{3})*(?:\.\d+)?\b/g)?.map(value=>Number(value.replaceAll(',','')))||[];
 try{return untappdBeerUrl(item.url)&&!!item.quote.trim()&&/^\d+(?:\.\d+)?$/.test(item.value)&&Number(item.value)<=5&&numbers.includes(Number(item.value))&&numbers.includes(item.ratingCount!);}catch{return false;}
}

/** Reserve a small part of the existing bounded source budget for beer ratings. */
export function ratingResearchSources<T extends {url:string}>(sources:T[],limit:number):T[]{
 const unique=sources.filter((source,index,all)=>all.findIndex(other=>other.url===source.url)===index);
 const ratings=unique.filter(source=>untappdBeerUrl(source.url)).slice(0,2);
 const selected=unique.slice(0,limit);
 for(const rating of ratings){if(selected.some(source=>source.url===rating.url))continue;const replace=selected.findLastIndex(source=>!ratings.some(item=>item.url===source.url));if(replace>=0)selected.splice(replace,1,rating);else if(selected.length<limit)selected.push(rating);}
 return selected;
}
export function untappdBeerUrl(value:string){
 try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&url.hostname.replace(/^www\./,'')==='untappd.com'&&/^\/(?:b\/[^/]+\/\d+|beer\/\d+)(?:\/|$)/.test(url.pathname);}catch{return false;}
}

/** Only the product summary before activity/check-ins can supply the aggregate score.
 * The caller must first verify the exact product identity against this source. */
export function untappdSummaryRating(source:{url:string;snippet:string}):Evidence|undefined{
 if(!untappdBeerUrl(source.url))return undefined;
 if(!/^\/(?:b\/[^/]+\/\d+|beer\/\d+)\/?$/.test(new URL(source.url).pathname))return undefined;
 const summary=source.snippet.split(/(?:Global\s+)?Recent\s+Activity|is\s+drinking|View\s+Detailed\s+Check-in/i)[0];
 const matches=[...summary.matchAll(/\((\d(?:\.\d{1,4})?)\)\s*([1-9]\d*(?:,\d{3})*)\s+Ratings?\b/gi)];
 if(new Set(matches.map(match=>Number(match[1])+':'+Number(match[2].replaceAll(',','')))).size!==1)return undefined;
 const match=matches[0];if(!match||Number(match[1])>5)return undefined;
 const count=Number(match[2].replaceAll(',',''));if(!Number.isSafeInteger(count)||count<=0)return undefined;
 return {field:3,value:match[1],url:source.url,quote:match[0],platform:'Untappd',ratingCount:count,sourceValidated:true,state:'needs_review'};
}
