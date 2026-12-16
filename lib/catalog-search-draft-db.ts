import {createHash} from 'node:crypto';
import type {Db} from 'mongodb';
import type {NameQuery} from './catalog-name-input';
import type {SearchOutcome} from './catalog-search';
export const PREVIEW_REUSE_MS=10*60*1000;
// Bump when retrieval/evidence rules change so an older result cannot bypass the new rules.
const previewVersion='2026-12-16-verified-labels-v3';
export function previewSearchSignature(query:NameQuery,configuration:unknown){
 return createHash('sha256').update(JSON.stringify({version:previewVersion,query,configuration})).digest('hex');
}
export function reusablePreview(outcome:SearchOutcome){
 return ['serpapi','searchpro','tencent','untappd'].includes(outcome.mode)&&outcome.review?.identity==='matched'&&!!outcome.sources.length&&!outcome.review?.mediaSearch?.details?.queries.some(q=>q.failed);
}
export const searchDraftId=(userId:string,key:string)=>createHash('sha256').update(userId+':catalog-preview:'+key).digest('hex');
/** Saved IDs and live idempotency keys are different identifiers; never hash an ID again. */
export function searchDraftReferenceId(userId:string,reference:{draftKey?:unknown;savedDraftId?:unknown}){
 const hasKey=reference.draftKey!==undefined,hasId=reference.savedDraftId!==undefined;
 if(hasKey===hasId)throw Error('请选择一份有效的搜索结果');
 if(hasId){if(typeof reference.savedDraftId!=='string'||!/^[a-f0-9]{64}$/i.test(reference.savedDraftId))throw Error('已保存搜索结果标识无效');return reference.savedDraftId.toLowerCase();}
 if(typeof reference.draftKey!=='string'||!reference.draftKey||reference.draftKey.length>120)throw Error('搜索草稿标识无效');
 return searchDraftId(userId,reference.draftKey);
}
export async function readSearchDraft(db:Db,userId:string,key:unknown,name:unknown,permissionScope?:string){
 if(typeof key!=='string'||!key||key.length>120)throw Error('搜索草稿标识无效');
 const draft=await db.collection('catalog_search_drafts').findOne({_id:searchDraftId(userId,key) as any,createdBy:userId});
 if(!draft||typeof name!=='string'||draft.name!==name.trim()||new Date(draft.createdAt).getTime()<Date.now()-604800000)throw Error('搜索结果已过期或酒名已改变，请重新搜索后保存');
 if(permissionScope!==undefined&&draft.permissionScope!==permissionScope)throw Error('搜索授权范围已变化，请重新搜索');
 return draft.outcome;
}
