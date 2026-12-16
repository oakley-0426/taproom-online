import type {CatalogRow} from './catalog';
import {imageResearchIdentity,researchQueries} from './catalog-research-plan';
import {productTextMatches} from './catalog-media';
import {catalogProviderQuery} from './catalog-source-policy';
import {publicSourceUrl} from './catalog-media-sources';

export type ImageDirection={kind:'untappd'|'official'|'source'|'search';label:string;url:string;note:string};
export function imageSearchDirections(row:CatalogRow):ImageDirection[]{
 const identity=imageResearchIdentity(row.values[0]||'',{english:row.values[5],brewery:row.brewery,breweryEnglishName:row.breweryEnglishName});
 if(!identity.name.trim())return [];
 const directions:ImageDirection[]=[],seen=new Set<string>();
 const add=(direction:ImageDirection)=>{if(!seen.has(direction.url)){seen.add(direction.url);directions.push(direction);}};
 const officialQuery=researchQueries(identity.name,{brewery:identity.brewery}).find(p=>p.purpose==='官网介绍与包装')?.query||'';
 const officialHost=officialQuery.match(/\bsite:([a-z0-9.-]+)/i)?.[1];
 // Use real search results. Never invent an Untappd product slug or ID.
 for(const page of row.searchPro?.pages||[]){
  const href=publicSourceUrl(page.url);if(!href||!productTextMatches(page.label+' '+page.snippet,identity.name))continue;
  const url=new URL(href),host=url.hostname.replace(/^www\./,'');
  if(host==='untappd.com'&&/^\/(?:b\/[^/]+\/\d+|beer\/\d+)\/?$/.test(url.pathname))add({kind:'untappd',label:'Untappd 酒款页',url:href,note:'查看酒款图片，并核对酒厂与版本。'});
  else if(officialHost&&host===officialHost.replace(/^www\./,''))add({kind:'official',label:'酒厂官网产品页',url:href,note:'查看官网已发布的酒标与包装图片。'});
  else if(page.images.length&&host!=='untappd.com')add({kind:'source',label:'含图片的产品来源',url:href,note:'来自本次检索，图片与版本仍需你核对。'});
 }
 const ranked=directions.sort((a,b)=>['untappd','official','source'].indexOf(a.kind)-['untappd','official','source'].indexOf(b.kind)).slice(0,6);
 const target=[`"${identity.name}"`,identity.brewery?`"${identity.brewery}"`:''].filter(Boolean).join(' ');
 const google=(query:string,images=false)=>{const url=new URL('https://www.google.com/search');url.searchParams.set('q',catalogProviderQuery(query));if(images)url.searchParams.set('udm','2');return url.href;};
 if(!ranked.some(d=>d.kind==='untappd'))ranked.push({kind:'search',label:'查找 Untappd 酒款页',url:google(`${target} site:untappd.com/b/`),note:'人工网页搜索；找到后再确认具体酒款。'});
 ranked.push({kind:'search',label:'Google 图片 · 酒标',url:google(`${target} beer label artwork`,true),note:'人工图片搜索，保留完整酒名与版本号。'},
  {kind:'search',label:'Google 图片 · 罐瓶实拍',url:google(`${target} beer can bottle photo`,true),note:'人工图片搜索，核对包装与清晰度。'});
 return ranked;
}
