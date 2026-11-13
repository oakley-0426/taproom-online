import type {ClientSession,Db} from 'mongodb';
import type {AuthorizedActor} from './authorization';
import type {NameQuery} from './catalog-name-input';
import type {SearchOutcome} from './catalog-search';
import type {Beer} from './domain';
import {researchMatchScope} from './catalog-match-db';
import {librarySignature} from './catalog-library';

export type StoredSearchDraft={_id:unknown;name?:unknown;createdBy?:unknown;createdAt?:unknown;permissionScope?:unknown;matchScope?:unknown;matchQuery?:unknown;matchBeerId?:unknown;outcome?:unknown};
export type SavedSearchSummary={id:string;query:string;createdAt:string;identity:string;english?:string;breweryEnglish?:string};
export type ScopedSearchDraft={document:StoredSearchDraft;query:NameQuery;scope:string;summary:SavedSearchSummary};

/** One ownership, age, permission, master and source-scope guard for read and image adoption. */
export async function scopedSavedSearch(db:Db,document:StoredSearchDraft,user:AuthorizedActor,library:string,now:number,session?:ClientSession):Promise<ScopedSearchDraft|null>{
 const id=String(document._id),query=document.matchQuery as NameQuery|undefined,createdAt=new Date(document.createdAt as string|Date).getTime();
 if(!query||typeof query!=='object'||Array.isArray(query)||typeof query.name!=='string'||!query.name.trim()||query.name.length>300||document.name!==query.name)return null;
 if(query.hints!==undefined&&(!query.hints||typeof query.hints!=='object'||Array.isArray(query.hints)))return null;
 if(!/^[a-f0-9]{64}$/.test(id)||document.createdBy!==user.id||document.permissionScope!==JSON.stringify(user.permissions)||!Number.isFinite(createdAt)||createdAt<now-7*24*60*60*1000||createdAt>now||typeof document.matchScope!=='string'||!document.matchScope)return null;
 if(document.matchBeerId!==undefined&&typeof document.matchBeerId!=='string')return null;
 const beer=document.matchBeerId?await db.collection('beers').findOne({_id:document.matchBeerId as any},{session}) as unknown as Beer|null:undefined;
 if(document.matchBeerId&&!beer)return null;
 const scope=researchMatchScope(query,user.permissions,library,beer||undefined);if(scope!==document.matchScope)return null;
 const compact=(value:unknown)=>typeof value==='string'?value.trim().slice(0,160):'';
 const english=compact(query.hints?.english),breweryEnglish=compact(query.hints?.breweryEnglish),outcome=document.outcome as SearchOutcome|undefined;
 return {document,query,scope,summary:{id,query:query.name,createdAt:new Date(createdAt).toISOString(),identity:compact(outcome?.review?.identity)||'missing',...(english?{english}:{}),...(breweryEnglish?{breweryEnglish}:{})}};
}
export async function readScopedSavedSearch(db:Db,id:string,user:AuthorizedActor,session?:ClientSession){
 if(!/^[a-f0-9]{64}$/.test(id))throw Error('已保存搜索结果标识无效');
 const document=await db.collection('catalog_search_drafts').findOne({_id:id as any,createdBy:user.id},{session});
 const scoped=document&&await scopedSavedSearch(db,document,user,await librarySignature(db,session),Date.now(),session);
 if(!scoped)throw Error('保存的检索结果已过期、来源或授权范围已变化，请保留当前编辑稿。');
 return scoped;
}
