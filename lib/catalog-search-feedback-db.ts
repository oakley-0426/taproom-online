import {assertFeedbackText} from './feedback';
import {createHash} from 'node:crypto';
import {authorizedTransaction,PermissionError,type AuthorizedActor,audit} from './authorization';
import {searchDraftReferenceId} from './catalog-search-draft-db';
import {researchMatchScope,MatchDecisionError} from './catalog-match-db';
import {librarySignature} from './catalog-library';
import type {Beer} from './domain';
import {researchedBeerInfoResults} from './preparation-beer-search';
import type {SearchOutcome} from './catalog-search';
import {restoredSearchEvidence} from './catalog-saved-evidence';
const fields=['beerName','beerEnglishName','brewery','breweryEnglishName','rating','style','origin','abv','ibu','description'];
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function searchFeedbackInput(raw:string){
 const p=JSON.parse(raw);
 if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(key=>!['event','draftKey','savedDraftId','resultId','purchaseId','field','value','corrections','note'].includes(key))||!['adopted','corrected','feedback'].includes(p.event)||typeof p.resultId!=='string'||p.resultId.length>200)throw new MatchDecisionError('检索反馈标识无效');
 searchDraftReferenceId('validation',{draftKey:p.draftKey,savedDraftId:p.savedDraftId});
 if(p.purchaseId!==undefined&&(typeof p.purchaseId!=='string'||!p.purchaseId||p.purchaseId.length>200))throw new MatchDecisionError('反馈订单标识无效');
 if(p.note!==undefined&&(typeof p.note!=='string'||p.note.length>500||/[\u0000-\u001f\u007f]/.test(p.note)))throw new MatchDecisionError('反馈说明格式无效');
 if(p.event==='adopted'&&(!fields.includes(p.field)||typeof p.value!=='string'||!p.value.trim()||p.value.length>4000))throw new MatchDecisionError('采用字段无效');
 if(p.corrections!==undefined&&(!p.corrections||typeof p.corrections!=='object'||Array.isArray(p.corrections)||Object.entries(p.corrections).some(([field,value])=>!fields.includes(field)||typeof value!=='string'||value.length>(field==='description'?4000:500)||/[\u0000-\u001f\u007f]/.test(value))))throw new MatchDecisionError('反馈仅支持本款资料修正');
 for(const text of [p.note,p.value,...Object.values(p.corrections||{})])if(typeof text==='string')assertFeedbackText(text);
 return p as {event:'adopted'|'corrected'|'feedback';draftKey?:string;savedDraftId?:string;resultId:string;purchaseId?:string;field?:string;value?:string;corrections?:Record<string,string>;note?:string};
}
/** Reuse the search decision audit. It never edits a master or sends feedback externally. */
export async function saveSearchFeedback(user:AuthorizedActor,raw:string,operationKey:string){
 if(!operationKey||operationKey.length>120)throw new MatchDecisionError('反馈请求标识无效');
 const p=searchFeedbackInput(raw),hash=digest(p),draftId=searchDraftReferenceId(user.id,{draftKey:p.draftKey,savedDraftId:p.savedDraftId}),needed=['catalog.view','catalog.edit',...(p.purchaseId?['purchase.view']:[])] as any;
 return authorizedTransaction(user,needed,'catalog.search-feedback-request',draftId,{operationKey},async(db,session,fresh)=>{
  if(fresh.permissionVersion!==user.permissionVersion||JSON.stringify(fresh.permissions)!==JSON.stringify(user.permissions))throw new PermissionError('搜索授权范围已变化，请重新读取');
  const duplicate=await db.collection('permission_audit').findOne({actorId:user.id,action:'catalog.search-feedback','changes.operationKey':operationKey},{session});
  if(duplicate){if(duplicate.changes.requestHash!==hash)throw new MatchDecisionError('反馈请求标识已被使用',409);return {ok:true,reused:true};}
  const draft=await db.collection('catalog_search_drafts').findOne({_id:draftId as any,createdBy:user.id},{session});
  if(!draft||!draft.matchScope||!draft.matchQuery||new Date(draft.createdAt).getTime()<Date.now()-604800000||draft.permissionScope!==JSON.stringify(user.permissions))throw new MatchDecisionError('检索来源或权限已变化，请重新检索后记录反馈',409);
  const beer=draft.matchBeerId?await db.collection('beers').findOne({_id:draft.matchBeerId},{session}) as unknown as Beer:undefined;
  if(draft.matchBeerId&&!beer)throw new MatchDecisionError('关联酒款已不存在',409);
  if(researchMatchScope(draft.matchQuery,user.permissions,await librarySignature(db,session),beer)!==draft.matchScope)throw new MatchDecisionError('酒款或资料版本已更新，请重新检索后记录反馈',409);
  if(p.purchaseId){const purchase=await db.collection('purchases').findOne({_id:p.purchaseId as any},{session});if(!purchase||purchase.beerId!==draft.matchBeerId)throw new MatchDecisionError('反馈订单与检索酒款不一致',409);}
  const result=researchedBeerInfoResults(restoredSearchEvidence(draft.outcome as SearchOutcome)).find(item=>item.id===p.resultId);
  if(!result)throw new MatchDecisionError('反馈候选已变化，请重新检索',409);
  const choice=p.event==='adopted'?result.choices.find(item=>item.field===p.field&&item.value===p.value):undefined;
  if(p.event==='adopted'&&!choice)throw new MatchDecisionError('采用内容与服务端候选不一致',409);
  await audit(db,session,user,'catalog.search-feedback',draftId,{operationKey,requestHash:hash,event:p.event,beerId:draft.matchBeerId||'',purchaseId:p.purchaseId||'',...(p.draftKey?{searchDraftKey:p.draftKey}:{savedDraftId:p.savedDraftId}),resultId:p.resultId,originalDescription:draft.matchQuery.hints?.originalDescription||draft.matchQuery.name,query:draft.matchQuery.name,...(choice?{field:choice.field,value:choice.value,sourceUrl:choice.sourceUrl||''}:{}),...(p.corrections?{corrections:p.corrections}:{}),note:p.note||''});
  return {ok:true};
 });
}
