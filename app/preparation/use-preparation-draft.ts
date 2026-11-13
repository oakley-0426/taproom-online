'use client';
import {useCallback,useEffect,useRef,useState,type SetStateAction} from 'react';
import type {PreparationDraft,PreparationDraftPayload,PreparationSyncStatus} from '@/lib/preparation-types';
import {observe,observationFetch,observationId} from '../operations-observation-client';

// Server validation canonicalizes field order; key order is not a draft change.
const payloadSignature=(value:PreparationDraftPayload)=>JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))):item);

export type PreparationDraftConflict={remote:PreparationDraft;local:PreparationDraftPayload};
type PendingSave={body:string;key:string;payload:PreparationDraftPayload;override:boolean;beforePayload:string};

export function usePreparationDraft(key:string,initial:PreparationDraftPayload,identity:string){
 const scope=JSON.stringify([key,identity]),activeScope=useRef(scope);activeScope.current=scope;
 const observationTask=useRef('');if(!observationTask.current)observationTask.current=observationId();
 const [stateScope,setStateScope]=useState(scope),[payload,setPayloadState]=useState(initial),[version,setVersion]=useState(0),[ready,setReady]=useState(false),[saving,setSaving]=useState(false),[unknown,setUnknown]=useState(false),[error,setError]=useState(''),[savedAt,setSavedAt]=useState(''),[sync,setSync]=useState<PreparationSyncStatus|null>(null),[baseline,setBaseline]=useState('');
 const [conflict,setConflict]=useState<PreparationDraftConflict|null>(null),[conflictRequired,setConflictRequired]=useState(false),[conflictLoading,setConflictLoading]=useState(false),[loadError,setLoadError]=useState('');
 const initialRef=useRef(initial);initialRef.current=initial;
 const generation=useRef(0),currentPayload=useRef(payload),versionRef=useRef(0),readyRef=useRef(false),baselineRef=useRef(''),lock=useRef(false),pending=useRef<PendingSave|null>(null),conflictRef=useRef<PreparationDraftConflict|null>(null),needsResolution=useRef(false);
 const loadController=useRef<AbortController|null>(null),conflictController=useRef<AbortController|null>(null),loadSequence=useRef(0),conflictSequence=useRef(0);
 const current=useCallback((ticket:number)=>activeScope.current===scope&&generation.current===ticket,[scope]);

 const setPayload=useCallback((value:SetStateAction<PreparationDraftPayload>)=>{
  if(activeScope.current!==scope)return;
  const next=typeof value==='function'?value(currentPayload.current):value;currentPayload.current=next;setPayloadState(next);
  if(conflictRef.current){const updated={...conflictRef.current,local:next};conflictRef.current=updated;setConflict(updated);}
 },[scope]);
 const establishBaseline=useCallback((value:PreparationDraftPayload)=>{const encoded=payloadSignature(value);baselineRef.current=encoded;setBaseline(encoded);},[]);

 const readRemote=useCallback(async(signal:AbortSignal)=>{
  const response=await observationFetch('/api/preparation/drafts?key='+encodeURIComponent(key),{cache:'no-store',signal},{taskId:observationTask.current,module:'preparation',action:'read_draft'}),data=await response.json();
  if(!response.ok)throw Error(data.message||'草稿读取失败');
  const draft=data.draft as PreparationDraft|null;
  if(draft&&(!Number.isSafeInteger(draft.version)||draft.version<1||draft.key!==key||!draft.payload))throw Error('草稿读取回执不完整，请重新读取');
  return {draft,sync:data.sync as PreparationSyncStatus|undefined};
 },[key]);

 const loadDraft=useCallback(async()=>{
  if(activeScope.current!==scope||!key)return false;
  if(readyRef.current&&payloadSignature(currentPayload.current)!==baselineRef.current){setLoadError('当前内容有未保存修改，请先保留草稿再重新读取。');return false;}
  loadController.current?.abort();const controller=new AbortController();loadController.current=controller;const ticket=generation.current,sequence=++loadSequence.current;
  readyRef.current=false;setReady(false);setLoadError('');setError('');
  try{
   const result=await readRemote(controller.signal);if(!current(ticket)||controller.signal.aborted||sequence!==loadSequence.current)return false;
   if(result.draft)observe({taskId:observationTask.current,module:'preparation',type:'restore',action:'preparation_draft'});
   const value=result.draft?.payload||initialRef.current;currentPayload.current=value;setPayloadState(value);establishBaseline(value);
   versionRef.current=result.draft?.version||0;setVersion(versionRef.current);setSavedAt(result.draft?.updatedAt||'');setSync(result.sync||null);readyRef.current=true;setReady(true);return true;
  }catch(error){if(current(ticket)&&!controller.signal.aborted&&sequence===loadSequence.current){const message=error instanceof Error?error.message:'草稿读取失败，请刷新后重试；未覆盖原稿。';setLoadError(message);setError(message);}return false;}
 },[scope,key,current,readRemote,establishBaseline]);

 const readConflict=useCallback(async()=>{
  if(activeScope.current!==scope||!needsResolution.current)return false;
  conflictController.current?.abort();const controller=new AbortController();conflictController.current=controller;const ticket=generation.current,sequence=++conflictSequence.current;
  setConflictLoading(true);setLoadError('');
  try{
   const result=await readRemote(controller.signal);if(!current(ticket)||controller.signal.aborted||sequence!==conflictSequence.current)return false;
   if(!result.draft)throw Error('服务器未返回可恢复的草稿，请重新读取冲突版本。');
   const next={remote:result.draft,local:currentPayload.current};conflictRef.current=next;setConflict(next);setSync(result.sync||null);return true;
  }catch(error){if(current(ticket)&&!controller.signal.aborted&&sequence===conflictSequence.current)setLoadError(error instanceof Error?error.message:'最新草稿读取失败，当前内容已保留。');return false;}
  finally{if(current(ticket)&&sequence===conflictSequence.current)setConflictLoading(false);}
 },[scope,current,readRemote]);

 useEffect(()=>{
  observationTask.current=observationId();++generation.current;setStateScope(scope);loadController.current?.abort();conflictController.current?.abort();
  readyRef.current=false;setReady(false);setError('');setLoadError('');versionRef.current=0;setVersion(0);setSavedAt('');setSync(null);setUnknown(false);pending.current=null;lock.current=false;setSaving(false);conflictRef.current=null;setConflict(null);needsResolution.current=false;setConflictRequired(false);setConflictLoading(false);
  currentPayload.current=initialRef.current;setPayloadState(initialRef.current);establishBaseline(initialRef.current);
  if(!key){readyRef.current=true;setReady(true);}else void loadDraft();
  return()=>{++generation.current;loadController.current?.abort();conflictController.current?.abort();};
 },[scope,key,loadDraft,establishBaseline]);

 const save=useCallback(async(override?:PreparationDraftPayload)=>{
  if(activeScope.current!==scope||!key||!readyRef.current||lock.current||needsResolution.current)return false;
  const retrying=!!pending.current;
  if(!pending.current){
   const snapshot=JSON.parse(JSON.stringify(override||currentPayload.current)) as PreparationDraftPayload;
   pending.current={body:JSON.stringify({key,expectedVersion:versionRef.current,payload:snapshot}),key:crypto.randomUUID(),payload:snapshot,override:override!==undefined,beforePayload:payloadSignature(currentPayload.current)};
  }
  const attempt=pending.current,ticket=generation.current;lock.current=true;setSaving(true);setError('');
  try{
   const response=await observationFetch('/api/preparation/drafts',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':attempt.key},body:attempt.body},{taskId:observationTask.current,module:'preparation',action:'save_draft',retry:retrying}),data=await response.json();
   if(!current(ticket))return false;
   if(!response.ok){
    if(response.status<500&&!data.outcomeUnknown&&data.executionStatus!=='unknown'){
     pending.current=null;setUnknown(false);
     if(response.status===409){needsResolution.current=true;setConflictRequired(true);setError(data.message||'草稿已在另一页面更新，请核对服务器草稿。');await readConflict();return false;}
    }else setUnknown(true);
    throw Error(data.message||'草稿尚未确认保存');
   }
   const draft=data.draft as PreparationDraft;
   if(!draft||!Number.isSafeInteger(draft.version)||draft.version<1||draft.key!==key||!draft.payload)throw Error('保存回执不完整，请重试原保存');
   versionRef.current=draft.version;setVersion(draft.version);setSavedAt(draft.updatedAt);establishBaseline(draft.payload);
   // A retry completes the original stage transition. Later edits stay local
   // and dirty rather than being replaced by the delayed confirmation.
   if(attempt.override&&payloadSignature(currentPayload.current)===attempt.beforePayload){currentPayload.current=draft.payload;setPayloadState(draft.payload);}
   observe({taskId:observationTask.current,module:'preparation',type:'draft_saved',action:'preparation_draft'});pending.current=null;setUnknown(false);setLoadError('');return true;
  }catch(error){if(current(ticket)){if(pending.current)setUnknown(true);setError(error instanceof Error?error.message:'草稿尚未确认保存');}return false;}
  finally{if(current(ticket)){lock.current=false;setSaving(false);}}
 },[scope,key,current,readConflict,establishBaseline]);

 const resolveConflict=useCallback((restore:boolean)=>{
  if(activeScope.current!==scope||lock.current||conflictLoading||!conflictRef.current)return false;
  const remote=conflictRef.current.remote;
  versionRef.current=remote.version;setVersion(remote.version);setSavedAt(remote.updatedAt);establishBaseline(remote.payload);
  observe({taskId:observationTask.current,module:'preparation',type:restore?'restore':'correction',action:'draft_conflict',changes:[{field:'draftRows',reason:'unknown'}]});if(restore){currentPayload.current=remote.payload;setPayloadState(remote.payload);}
  conflictRef.current=null;setConflict(null);needsResolution.current=false;setConflictRequired(false);pending.current=null;setUnknown(false);setError('');setLoadError('');return true;
 },[scope,conflictLoading,establishBaseline]);
 const restoreRemote=useCallback(()=>resolveConflict(true),[resolveConflict]);
 const keepLocal=useCallback(()=>resolveConflict(false),[resolveConflict]);
 const reloadConflict=useCallback(async()=>{if(lock.current)return false;return readConflict();},[readConflict]);
 const reload=useCallback(async()=>{if(lock.current||pending.current||needsResolution.current)return false;return loadDraft();},[loadDraft]);
 const sameScope=stateScope===scope;
 return {payload,setPayload,version,ready:sameScope&&ready,saving:sameScope&&saving,unknown:sameScope&&unknown,error:sameScope?error:'',savedAt:sameScope?savedAt:'',sync:sameScope?sync:null,save,dirty:sameScope&&ready&&payloadSignature(payload)!==baseline,conflict:sameScope?conflict:null,conflictRequired:sameScope&&conflictRequired,conflictLoading:sameScope&&conflictLoading,loadError:sameScope?loadError:'',restoreRemote,keepLocal,reloadConflict,reload};
}
