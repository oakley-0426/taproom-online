import {createHash} from 'node:crypto';
import type {Db,ClientSession} from 'mongodb';
import type {NameQuery} from './catalog-name-input';
import type {Beer} from './domain';
import type {SearchOutcome} from './catalog-search';
import {approximateResearchCandidates,withApproximateCandidates,type ResearchMatchCandidate,type ResearchMatchDecision,researchSourceUrl} from './catalog-match';
import {authorizedTransaction,PermissionError,type AuthorizedActor} from './authorization';
import {searchDraftReferenceId} from './catalog-search-draft-db';
import {librarySignature} from './catalog-library';

const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export class MatchDecisionError extends Error{constructor(message:string,public status=400){super(message);}}
/** Exact conditions only: a different master, version/spec hint, evidence, permission or library state requires a fresh decision. */
export function researchMatchScope(query:NameQuery,permissions:readonly string[],library:string,beer?:Beer){
 const hints=Object.fromEntries(Object.entries(query.hints||{}).sort(([a],[b])=>a.localeCompare(b)));
 return digest({rules:'2026-10-23-human-candidate-v1',name:query.name.trim(),hints,permissions:[...permissions].sort(),library,beer:beer?{id:beer.id,name:beer.name,brewery:beer.brewery,breweryEnglishName:beer.breweryEnglishName||'',style:beer.style,styleLabel:beer.styleLabel||'',origin:beer.origin,originLabel:beer.originLabel||'',abv:beer.abv,english:beer.catalog?.['5']||''}:null});
}
export function researchCandidateFingerprint(candidate:ResearchMatchCandidate){return digest({name:candidate.name,chineseName:candidate.chineseName,brewery:candidate.brewery,version:candidate.version,specification:candidate.specification,evidence:candidate.evidence,sources:candidate.sources,nameEvidence:candidate.nameEvidence||[]});}
const targetFor=(scope:string,candidate:ResearchMatchCandidate)=>scope+':'+researchCandidateFingerprint(candidate);
async function latest(db:Db,userId:string,target:string,session?:ClientSession){return db.collection('permission_audit').findOne({actorId:userId,action:'catalog.match-decision',target},{session,sort:{'changes.version':-1,at:-1}});}
export async function rememberedResearchMatches(db:Db,outcome:SearchOutcome,userId:string,scope:string):Promise<SearchOutcome>{
 const normalized=withApproximateCandidates(outcome),candidates=approximateResearchCandidates(normalized);
 const remembered=await Promise.all(candidates.map(async candidate=>{const event=await latest(db,userId,targetFor(scope,candidate));return {...candidate,decision:event?.changes?.decision||'pending',decisionVersion:event?.changes?.version||0,...(event?{reusedDecision:true}:{})} as ResearchMatchCandidate;}));
 remembered.sort((a,b)=>({matched:0,pending:1,different:2}[a.decision]-{matched:0,pending:1,different:2}[b.decision]));
 return normalized.review&&remembered.length?{...normalized,review:{...normalized.review,approximateCandidates:remembered}}:normalized;
}
export async function saveResearchMatchDecision(user:AuthorizedActor,raw:string,operationKey:string){
 if(!operationKey||operationKey.length>120)throw new MatchDecisionError('判定请求标识无效');
 const payload=JSON.parse(raw);
 if(typeof payload.candidateKey!=='string'||!/^candidate:\d$/.test(payload.candidateKey)||!Number.isInteger(payload.version)||payload.version<0||!['pending','matched','different'].includes(payload.decision))throw new MatchDecisionError('请选择有效的候选判定');
 const needed=['catalog.view','catalog.edit'] as const,changes:Record<string,unknown>={};
 const requestHash=digest(payload),draftId=searchDraftReferenceId(user.id,{draftKey:payload.draftKey,savedDraftId:payload.savedDraftId});
 return authorizedTransaction(user,needed,'catalog.match-decision-request',draftId,{operationKey},async(transactionDb,session,fresh)=>{
  if(fresh.permissionVersion!==user.permissionVersion||JSON.stringify(fresh.permissions)!==JSON.stringify(user.permissions))throw new PermissionError('搜索授权范围已变化，请重新读取');
  const draft=await transactionDb.collection('catalog_search_drafts').findOne({_id:draftId as any,createdBy:user.id},{session});
  if(!draft||new Date(draft.createdAt).getTime()<Date.now()-604800000||draft.permissionScope!==JSON.stringify(user.permissions)||!draft.matchScope||!draft.matchQuery)throw new MatchDecisionError('搜索条件或权限已变化，请重新检索后判定',409);
  const beer=draft.matchBeerId?await transactionDb.collection('beers').findOne({_id:draft.matchBeerId},{session}) as unknown as Beer:undefined;
  if(draft.matchBeerId&&!beer)throw new MatchDecisionError('关联酒款已不存在，请重新检索',409);
  const scope=researchMatchScope(draft.matchQuery,user.permissions,await librarySignature(transactionDb,session),beer);
  if(scope!==draft.matchScope)throw new MatchDecisionError('酒款、版本、规格或资料来源已更新，请重新检索后判定',409);
  const candidate=approximateResearchCandidates(draft.outcome as SearchOutcome).find(item=>item.key===payload.candidateKey);
  if(!candidate)throw new MatchDecisionError('候选资料已变化，请重新检索',409);
  const target=targetFor(scope,candidate),previous=await latest(transactionDb,user.id,target,session),version=previous?.changes?.version||0;
  // Retry has no business side effect; decisions never adopt a field or modify a master.
  const duplicate=await transactionDb.collection('permission_audit').findOne({actorId:user.id,action:'catalog.match-decision','changes.operationKey':operationKey},{session});
  if(duplicate){if(duplicate.changes.requestHash!==requestHash)throw new MatchDecisionError('判定请求标识已被使用',409);return {ok:true,candidate:{...candidate,decision:duplicate.changes.decision as ResearchMatchDecision,decisionVersion:duplicate.changes.version}};}
  if(version!==payload.version)throw new MatchDecisionError('该候选判定已被其他操作更新，请重新检索后核对',409);
  const decisionVersion=version+1;
  Object.assign(changes,{scope,candidateFingerprint:researchCandidateFingerprint(candidate),candidateKey:candidate.key,beerId:draft.matchBeerId||'',chineseName:candidate.chineseName,name:candidate.name,brewery:candidate.brewery,candidateVersion:candidate.version,specification:candidate.specification,sources:candidate.sources.flatMap(item=>researchSourceUrl(item.url)?[{...item,url:researchSourceUrl(item.url)}]:[]),decision:payload.decision,version:decisionVersion,operationKey,requestHash});
  // authorizedTransaction appends its own event; this specific target makes lookup deterministic.
  await import('./authorization').then(({audit})=>audit(transactionDb,session,user,'catalog.match-decision',target,changes));
  return {ok:true,candidate:{...candidate,decision:payload.decision as ResearchMatchDecision,decisionVersion}};
 });
}

/** Personal summaries for the global table; never expose another user's query or judgment. */
export async function readBeerMatchDecisions(db:Db,userId:string,beerIds:string[],session?:ClientSession){
 if(!beerIds.length)return [];
 const events=await db.collection('permission_audit').find({actorId:userId,action:'catalog.match-decision','changes.beerId':{$in:beerIds}},{session}).sort({at:-1,'changes.version':-1}).limit(100).toArray();
 const seen=new Set<string>();
 return events.flatMap(event=>{const item=event.changes,key=item.beerId+':'+item.candidateFingerprint;if(seen.has(key))return [];seen.add(key);return [{beerId:item.beerId,candidateFingerprint:item.candidateFingerprint,chineseName:item.chineseName,name:item.name,brewery:item.brewery,version:item.candidateVersion||'',specification:item.specification||'',sources:item.sources||[],decision:item.decision as ResearchMatchDecision,decisionVersion:item.version,at:new Date(event.at).toISOString()}];});
}
