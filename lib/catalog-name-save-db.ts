import {createHash} from 'node:crypto';
import type {Db,ClientSession} from 'mongodb';
import {audit,type AuthorizedActor} from './authorization';
import {validCatalogNameAdoptions} from './catalog-name-adoption';
import type {NameEvidence} from './catalog-identity';
import {catalogSourceUrl} from './catalog-source-url';
import {searchDraftId} from './catalog-search-draft-db';
import {researchMatchScope} from './catalog-match-db';
import {librarySignature} from './catalog-library';
import {assertFeedbackText} from './feedback';
import type {Beer} from './domain';

const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fields=['beerName','beerEnglishName','brewery','breweryEnglishName'] as const;
export class CatalogNameSaveError extends Error{constructor(message:string,public status=400){super(message);}}
export function catalogSaveReason(value:unknown):string|undefined{
 if(value===undefined)return undefined;
 if(typeof value!=='string'||value.length>500||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))throw new CatalogNameSaveError('修改／补录原因须为不超过500字的有效文字');
 assertFeedbackText(value);return value.trim();
}
function fieldValues(values:string[],details:any){return {beerName:values[0]||'',beerEnglishName:values[5]||'',brewery:typeof details?.brewery==='string'?details.brewery.trim():'',breweryEnglishName:typeof details?.breweryEnglishName==='string'?details.breweryEnglishName.trim():''};}
function sourceEvidence(value:unknown):NameEvidence[]{
 // Preserve the server candidate indexes. Filtering an invalid predecessor would
 // silently remap a client's index to another otherwise valid name candidate.
 return Array.isArray(value)&&value.length<=20&&value.every((item:any)=>item&&fields.includes(item.field)&&typeof item.value==='string'&&item.value.trim()&&item.value.length<=500&&typeof item.url==='string'&&catalogSourceUrl(item.url)&&typeof item.quote==='string'&&item.quote.trim()&&item.quote.length<=2000)?value:[];
}

/** Runs inside the catalog save transaction. A click remains an editor-only intent;
 * the one successful row save records server-owned provenance and final values. */
export async function saveCatalogNameProvenance(db:Db,session:ClientSession,user:AuthorizedActor,input:{rowId:string;version:number;operationKey:string;nameAdoptions:unknown;searchDraftKey:unknown;beerId:unknown;values:string[];details:any;old:any;baseline:string[];baselineDetails:any;researchDocument:any;reason:string|undefined}){
 const explicit=input.nameAdoptions!==undefined;
 if(explicit&&!validCatalogNameAdoptions(input.nameAdoptions))throw new CatalogNameSaveError('名称采用来源或字段标识无效');
 const pending=explicit&&validCatalogNameAdoptions(input.nameAdoptions)?input.nameAdoptions:undefined;
 const source=pending?.source||(typeof input.searchDraftKey==='string'?{kind:'draft' as const,draftKey:input.searchDraftKey}:input.old?.review?.nameEvidence?.length?{kind:'row' as const,rowId:input.rowId,version:input.version}:undefined);
 if(!source)return {document:{},changes:undefined};
 let stored:any,outcome:any,query:any,sourceId:string;
 const draftSource=source.kind==='draft'||source.kind==='saved-draft';
 if(draftSource){
  if(input.searchDraftKey!==undefined&&(source.kind!=='draft'||input.searchDraftKey!==source.draftKey))throw new CatalogNameSaveError('名称采用与当前检索来源不一致',409);
  sourceId=source.kind==='draft'?searchDraftId(user.id,source.draftKey):source.draftId;
  stored=await db.collection('catalog_search_drafts').findOne({_id:sourceId as any,createdBy:user.id},{session});
  const createdAt=new Date(stored?.createdAt).getTime();
  if(!stored||!Number.isFinite(createdAt)||createdAt<Date.now()-604800000||stored.permissionScope!==JSON.stringify(user.permissions))throw new CatalogNameSaveError('名称检索来源或权限已变化，请重新选择可用来源',409);
  if(explicit&&(!stored.matchScope||!stored.matchQuery))throw new CatalogNameSaveError('名称检索来源缺少稳定条件，请重新选择可用来源',409);
  if(stored.matchBeerId&&stored.matchBeerId!==input.beerId)throw new CatalogNameSaveError('名称检索与当前酒款不一致，请重新选择来源',409);
  query=stored.matchQuery||{name:stored.name};
  if(typeof query.name!=='string'||!query.name.trim())throw new CatalogNameSaveError('名称检索原始条件不存在，请重新选择来源',409);
  if(stored.matchScope){
   const beer=stored.matchBeerId?await db.collection('beers').findOne({_id:stored.matchBeerId},{session}) as unknown as Beer:undefined;
   if(stored.matchBeerId&&!beer||researchMatchScope(query,user.permissions,await librarySignature(db,session),beer)!==stored.matchScope)throw new CatalogNameSaveError('名称检索的酒款、资料版本或权限已变化，请重新选择来源',409);
  }
  outcome=stored.outcome;
 }else{
  if(source.rowId!==input.rowId||source.version!==input.version)throw new CatalogNameSaveError('名称采用行或版本不一致，请重新载入',409);
  stored=await db.collection('catalog_research').findOne({_id:source.rowId as any},{session});
  if(!stored||(stored.version||0)!==source.version)throw new CatalogNameSaveError('名称采用行已发生版本冲突，请重新载入',409);
  sourceId=stored.nameSource?.sourceId||`${source.rowId}@${source.version}`;
  query={name:stored.nameSource?.query||stored.originalDescription||stored.values?.[0]};outcome=stored;
 }
 const review=outcome?.review||{},evidence=sourceEvidence(outcome?.nameEvidence||review.nameEvidence);
 if(explicit&&!evidence.length)throw new CatalogNameSaveError('名称候选来源已不存在，请重新选择来源',409);
 // No naming candidate means this remains an ordinary catalog save. Its reason
 // is still persisted by the caller without inventing a research adoption.
 if(!evidence.length)return {document:{},changes:undefined};
 const originalDescription=draftSource?(query.hints?.originalDescription||query.name):(stored.originalDescription||query.name);
 if(typeof originalDescription!=='string'||!originalDescription.trim()||originalDescription.length>500)throw new CatalogNameSaveError('名称原始描述无效，请核对来源',409);
 assertFeedbackText(originalDescription);
 const fingerprint=source.kind==='row'&&typeof stored.nameSource?.fingerprint==='string'?stored.nameSource.fingerprint:digest({sourceId,query,identity:review.identity||'missing',warning:review.warning||'',nameEvidence:evidence});
 const final=fieldValues(input.values,input.details),previous=fieldValues(input.baseline,input.baselineDetails),at=new Date().toISOString();
 const chosen=pending?.selections.map(selection=>{
  const choice=evidence[selection.index];
  if(!choice||choice.field!==selection.field)throw new CatalogNameSaveError('名称候选已变化，请重新选择',409);
  if(review.identity!=='matched'&&!selection.acknowledged)throw new CatalogNameSaveError('请先人工核对名称候选与酒款版本',409);
  return {choice,acknowledged:selection.acknowledged};
 })||[];
 for(const field of fields){if(final[field].length>500||/[\u0000-\u001f\u007f]/.test(final[field]))throw new CatalogNameSaveError('名称采用结果格式无效');assertFeedbackText(final[field]);}
 const provenance={sourceId,fingerprint,query:query.name,originalDescription,identity:source.kind==='row'?stored.nameSource?.identity||review.identity||'missing':review.identity||'missing',warning:source.kind==='row'?stored.nameSource?.warning||review.warning||'':review.warning||'',testedAt:typeof review.testedAt==='string'?review.testedAt:'',...(source.kind==='draft'?{searchDraftKey:source.draftKey}:source.kind==='saved-draft'?{savedDraftId:source.draftId}:{rowId:source.rowId,version:source.version})};
 const events=chosen.map(({choice,acknowledged})=>({event:final[choice.field]===choice.value?'adopted':'corrected',field:choice.field,value:final[choice.field],previous:previous[choice.field],sourceValue:choice.value,sourceUrl:choice.url,candidateFingerprint:digest(choice),acknowledged,manual:true}));
 // A later manual correction is attributable to the saved source, while an
 // automatically prefilled fresh search remains explicitly unverified feedback.
 if(!pending&&source.kind==='row')for(const field of fields){if(final[field]!==previous[field]){const choice=evidence.find(item=>item.field===field&&item.value===previous[field])||evidence.find(item=>item.field===field);events.push({event:'corrected',field,value:final[field],previous:previous[field],sourceValue:choice?.value||'',sourceUrl:choice?.url||'',candidateFingerprint:choice?digest(choice):'',acknowledged:false,manual:true});}}
 const applied=events.map(event=>({field:event.field==='beerName'?0:event.field==='beerEnglishName'?5:-1,nameField:event.field,value:event.value,previous:event.previous,sourceValue:event.sourceValue,sourceUrl:event.sourceUrl,at,by:user.name,rowVersion:input.version+1,action:event.previous===event.value?'confirmed':'updated',manual:true,reviewState:event.event==='corrected'?'manual_correction':'name_manual',sourceFingerprint:fingerprint,candidateFingerprint:event.candidateFingerprint,acknowledged:event.acknowledged}));
 const changedIdentity=events.some(event=>event.event==='corrected')||!pending&&source.kind==='row'&&fields.some(field=>final[field]!==previous[field]);
 const mergedReview={...review,...(input.researchDocument.review||{}),...(review.identity==='matched'&&changedIdentity?{identity:'missing',warning:[review.warning,'名称或厂牌经人工修改，最终身份与版本待重新核对。'].filter(Boolean).join('；')}:{}),nameEvidence:evidence,applied:[...(input.researchDocument.review?.applied||input.old?.review?.applied||review.applied||[]),...applied].slice(-100)};
 const snapshot={operationKey:input.operationKey,rowId:input.rowId,rowVersion:input.version+1,originalDescription,source:provenance,final,note:input.reason??input.old?.reason??''};
 if(events.length)for(const event of events)await audit(db,session,user,'catalog.search-feedback',input.rowId,{...snapshot,...event});
 else await audit(db,session,user,'catalog.search-feedback',input.rowId,{...snapshot,event:'feedback',manual:false,reviewState:'unverified_saved'});
 return {document:{sources:outcome.sources||[],candidates:outcome.candidates||[],...(outcome.researchMode?{researchMode:outcome.researchMode}:outcome.mode?{researchMode:outcome.mode}:{}),evidence:outcome.evidence||review.evidence||[],mediaCandidates:outcome.mediaCandidates||[],searchPro:outcome.searchPro||null,review:mergedReview,originalDescription,nameSource:provenance},changes:{source:provenance,final,events:events.map(({field,event})=>({field,event}))}};
}
