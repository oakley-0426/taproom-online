import {fillMissingClassifications} from './catalog-classifications';
import {catalogFields,type CatalogRow} from './catalog';
import type {NameQuery} from './catalog-name-input';
import type {SearchOutcome} from './catalog-search';
import {catalogSearchState,type CatalogSearchExecution} from './catalog-search-state';
import type {CatalogNameAdoptions} from './catalog-name-adoption';
export type SearchDraftRow=CatalogRow&{autoSearch?:boolean;searchComposing?:boolean;searchDraftKey?:string;searchFilled?:Record<number,string>;searchBrewery?:string;searchStyle?:string;searchOrigin?:string;searchBreweryEnglishName?:string;reason?:string;nameAdoptions?:CatalogNameAdoptions};
// Only human input becomes a hint. Search-generated text must never reinforce itself as evidence.
export function draftSearchInput(row:SearchDraftRow):NameQuery{
 const value=(i:number)=>row.searchFilled?.[i]===row.values[i]?'':row.values[i]?.trim()||'';
 const meaningful=(v:string|undefined)=>v&&v!=='未知'&&v!=='待分类'?v:'';
 return {name:row.values[0].trim(),...(Number.isInteger(row.quantity)&&row.quantity!>=1&&row.quantity!<=10000?{quantity:row.quantity}:{}),hints:{
  english:value(5).slice(0,500),breweryEnglish:(row.searchBreweryEnglishName===row.breweryEnglishName?'':row.breweryEnglishName||'').slice(0,500),brewery:(row.searchBrewery===row.brewery?'':row.brewery||'').slice(0,500),
  style:meaningful(row.searchStyle===(row.styleLabel||row.style)?undefined:row.styleLabel||row.style),origin:meaningful(row.searchOrigin===(row.originLabel||row.origin)?undefined:row.originLabel||row.origin)||meaningful(value(4)),abv:value(1),
  notes:[row.reason?`填写原因：${row.reason}`:'',row.quantity?`计划订购数量：${row.quantity}`:'',...Object.entries(row.referenceLabels||{}).filter(([,value])=>value).map(([field,value])=>`${catalogFields[Number(field)]}资料标签：${value}`)].filter(Boolean).join('；').slice(0,500),
  context:row.values.flatMap((_,i)=>i>0&&i<=27&&![6,7,8,19,20,21,22,23].includes(i)&&value(i)&&!(i===4&&value(i)==='未知')?[{field:i,value:value(i).slice(0,500)}]:[]),
 }};
}
export const draftSearchFingerprint=(row:SearchDraftRow)=>JSON.stringify(draftSearchInput(row));
export type FocusedSearchAttempt={rowId:string;body:string;key:string};
/** Manual focused searches request fresh results; an unresolved receipt keeps its exact request. */
export function focusedDraftSearchAttempt(row:SearchDraftRow,pending:FocusedSearchAttempt|null,createKey=()=>crypto.randomUUID()):FocusedSearchAttempt{
 if(pending)return pending;
 return {rowId:row.id,body:JSON.stringify({...draftSearchInput(row),preview:true,refresh:true}),key:createKey()};
}
export function clearDraftResearch<T extends SearchDraftRow>(row:T):T&SearchDraftRow{
 const values=row.values.map((v,i)=>row.searchFilled?.[i]===v?'':v);
 return {...row,values,...(row.searchStyle&&row.searchStyle===(row.styleLabel||row.style)?{style:"待分类",styleLabel:""}:{}),...(row.searchOrigin&&row.searchOrigin===(row.originLabel||row.origin)?{origin:"未知",originLabel:""}:{}),searchStyle:undefined,searchOrigin:undefined,brewery:row.searchBrewery===row.brewery?'':row.brewery,breweryEnglishName:row.searchBreweryEnglishName===row.breweryEnglishName?'':row.breweryEnglishName,searchBreweryEnglishName:undefined,searchFilled:{},searchBrewery:undefined,searchDraftKey:undefined,nameAdoptions:undefined,review:undefined,sources:[],searchPro:undefined,mediaCandidates:[]};
}
export function mergeDraftResearch<T extends SearchDraftRow>(row:T,outcome:SearchOutcome,draftKey:string):T&SearchDraftRow{
 const state=catalogSearchState(outcome),execution:CatalogSearchExecution|undefined=outcome.execution||outcome.review?.search||(state.kind!=='unknown'?{kind:state.kind,checkedAt:outcome.review?.testedAt||'',message:outcome.message||state.message}:undefined);
 const review={...(outcome.nameEvidence?{nameEvidence:outcome.nameEvidence}:{}),...(outcome.review||{testedAt:execution?.checkedAt||'',identity:'missing',warning:'本次结果尚未完成酒款身份核验，请核对来源与版本后逐项确认。',evidence:outcome.evidence||[]}),...(execution?{search:execution}:{})};
 // Only verified, registered tags can fill unassigned fields on a linked draft.
 if(row.beerId){
  const tags=fillMissingClassifications(row,outcome.classifications||[]),values=[...row.values];
  if(tags.origin)values[4]=tags.origin;
  return {...row,...tags,values,searchDraftKey:draftKey,nameAdoptions:undefined,sources:outcome.sources,mediaCandidates:outcome.mediaCandidates||[],review,searchPro:outcome.searchPro};
 }
 const clean=clearDraftResearch(row),values=[...clean.values],filled:Record<number,string>={};
 for(const i of [1,2,3,5,6,7,8,26])if(!values[i]&&outcome.values[i]){values[i]=outcome.values[i];filled[i]=values[i];}
 const tags=fillMissingClassifications(clean,outcome.classifications||[]);
 if(tags.origin){values[4]=tags.origin;filled[4]=tags.origin;}
 const note=[outcome.values[4]?`检索原产地：${outcome.values[4]}（请确认产地分类）`:'',outcome.values[27]].filter(Boolean).join('\n').slice(0,4000);
 if(!values[27]&&note){values[27]=note;filled[27]=note;}
 const identityBrewery=outcome.identity?.brewery||'',brewery=clean.brewery||outcome.nameEvidence?.find(item=>item.field==='brewery')?.value||(!/[A-Za-z]/.test(identityBrewery)||/[\u4e00-\u9fff]/.test(identityBrewery)?identityBrewery:''),breweryEnglishName=clean.breweryEnglishName||outcome.nameEvidence?.find(item=>item.field==='breweryEnglishName')?.value||'';
 return {...clean,...tags,searchStyle:tags.styleLabel||tags.style,searchOrigin:tags.originLabel||tags.origin,values,brewery,breweryEnglishName,searchBreweryEnglishName:!clean.breweryEnglishName&&breweryEnglishName?breweryEnglishName:undefined,searchBrewery:!clean.brewery&&brewery?brewery:undefined,searchFilled:filled,searchDraftKey:draftKey,
  sources:outcome.sources,mediaCandidates:outcome.mediaCandidates||[],review,searchPro:outcome.searchPro};
}
export function hintSummary(row:SearchDraftRow){const {hints}=draftSearchInput(row);return [hints?.brewery,hints?.breweryEnglish,hints?.english,hints?.style,hints?.origin,hints?.abv?`${hints.abv}% ABV`:'',hints?.notes,...(hints?.context||[]).filter(v=>![1,4,5].includes(v.field)).map(v=>`${catalogFields[v.field]}：${v.value}`)].filter(Boolean);}
