import {authorizedTransaction,requirePermissions,type AuthorizedActor} from './authorization';
import {getDb} from '../scripts/mongo.mjs';
import {searchDraftReferenceId} from './catalog-search-draft-db';
import {readScopedSavedSearch} from './catalog-saved-search-db';
import {MatchDecisionError} from './catalog-match-db';
import {imageCandidates} from './catalog-image-confirmation';
import type {SearchOutcome} from './catalog-search';
import {randomUUID} from 'node:crypto';
const permissions=['catalog.view','catalog.edit'] as const;
export function satisfactionInput(raw:string){
 const p=JSON.parse(raw);
 if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!['event','draftKey','savedDraftId','satisfied'].includes(k))||p.event!=='image-satisfaction'||typeof p.satisfied!=='boolean')throw new MatchDecisionError('请选择是或否');
 searchDraftReferenceId('validation',p);return p as {event:'image-satisfaction';draftKey?:string;savedDraftId?:string;satisfied:boolean};
}
/** Durable permission_audit has no TTL and is included in full and streaming backups. */
export async function saveImageSatisfaction(user:AuthorizedActor,raw:string,key:string){
 if(!key||key.length>120)throw new MatchDecisionError('反馈请求标识无效');
 const p=satisfactionInput(raw),id=searchDraftReferenceId(user.id,p);
 return authorizedTransaction(user,permissions,'catalog.image-satisfaction-request',id,{operationKey:key},async(db,session,fresh)=>{
  const collection=db.collection('permission_audit'),existing=await collection.findOne({actorId:user.id,action:'catalog.image-satisfaction',target:id},{session});
  if(existing?.changes.operationKey===key){if(existing.changes.satisfied!==p.satisfied)throw new MatchDecisionError('同一请求不能更改评价',409);return {ok:true,satisfied:p.satisfied,savedAt:new Date(existing.changes.updatedAt||existing.at).toISOString(),reused:true};}
  const prior=await collection.findOne({actorId:fresh.id,action:'catalog.image-satisfaction-request',target:id,'changes.operationKey':key},{session});
  if(prior)throw new MatchDecisionError('此评价请求已被更新，请重新读取本次选择',409);
  const saved=await readScopedSavedSearch(db,id,fresh,session),outcome=saved.document.outcome as SearchOutcome;
  const now=new Date(),changes={satisfied:p.satisfied,operationKey:key,searchId:id,beerId:saved.document.matchBeerId||'',query:saved.query,searchCreatedAt:saved.document.createdAt,identity:outcome.review?.identity||'unknown',candidates:imageCandidates(outcome.mediaCandidates||[],saved.query.name).map(({field,url,sourceUrl,label,kind})=>({field,url,sourceUrl,label,kind})),updatedAt:now};
  if(existing)await collection.updateOne({_id:existing._id},{$set:{changes}},{session});
  else await collection.insertOne({_id:randomUUID() as any,actorId:user.id,actorName:user.name,action:'catalog.image-satisfaction',target:id,at:now,changes},{session});
  return {ok:true,satisfied:p.satisfied,savedAt:now.toISOString()};
 });
}
export async function readImageSatisfaction(user:AuthorizedActor,reference:{draftKey?:string;savedDraftId?:string}){
 requirePermissions(user,permissions);const id=searchDraftReferenceId(user.id,reference),db=await getDb();
 const record=await db.collection('permission_audit').findOne({actorId:user.id,action:'catalog.image-satisfaction',target:id});
 // Ownership of the durable record remains verifiable after the temporary search expires.
 if(!record)return {satisfied:null};return {satisfied:record.changes.satisfied,savedAt:new Date(record.changes.updatedAt||record.at).toISOString()};
}
