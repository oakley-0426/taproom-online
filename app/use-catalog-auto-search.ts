"use client";
import {readSearchResponse,type SearchProgress} from '@/lib/catalog-search-stream';
import {useEffect,useRef,useState,type Dispatch,type SetStateAction} from 'react';
import {draftSearchFingerprint,draftSearchInput,mergeDraftResearch,type SearchDraftRow} from '@/lib/catalog-search-draft';
import {catalogSearchState} from '@/lib/catalog-search-state';
import {observe,observationFetch} from './operations-observation-client';
export type DraftSearchState={phase:'waiting'|'searching'|'done'|'error';message:string;fingerprint:string;progress?:SearchProgress};
export default function useCatalogAutoSearch<T extends SearchDraftRow&{dirty?:boolean;status?:string}>(rows:T[],setRows:Dispatch<SetStateAction<T[]>>,paused:boolean,scopeKey='',onClassifications?:(items:import('@/lib/catalog-classifications').ClassificationOption[])=>void){
 const [states,setStates]=useState<Record<string,DraftSearchState&{scopeKey:string}>>({}),[tick,setTick]=useState(0),[manual,setManual]=useState<Record<string,{fingerprint:string;beerId?:string;scopeKey:string}>>({});
 const latestRows=useRef(rows),activeScope=useRef(scopeKey);latestRows.current=rows;activeScope.current=scopeKey;
 const rowKey=(id:string)=>JSON.stringify([scopeKey,id]);
 const activeJob=useRef<{id:string;controller:AbortController}|null>(null);
 const handled=useRef(new Map<string,string>()),keys=useRef(new Map<string,string>()),urgent=useRef<string|null>(null);
 const inputs=rows.filter(row=>!row.searchComposing&&row.status!=='choosing-existing'&&row.values[0].trim()&&(manual[row.id]?.scopeKey===scopeKey&&manual[row.id]?.fingerprint===draftSearchFingerprint(row)&&manual[row.id]?.beerId===row.beerId||row.autoSearch&&row.dirty&&!row.beerId)).map(row=>({id:row.id,beerId:row.beerId,input:draftSearchInput(row),fingerprint:draftSearchFingerprint(row)}));
 const signature=JSON.stringify([scopeKey,inputs]);
 useEffect(()=>{
  if(paused)return;
  const next=inputs.find(input=>input.id===urgent.current&&handled.current.get(rowKey(input.id))!==input.fingerprint)||inputs.find(input=>handled.current.get(rowKey(input.id))!==input.fingerprint);
  if(!next)return;
  const job=next;
  const controller=new AbortController();let retryTimer:ReturnType<typeof setTimeout>|undefined;
  activeJob.current={id:job.id,controller};
  const status=(phase:DraftSearchState['phase'],message:string)=>{if(activeScope.current===scopeKey)setStates(old=>({...old,[job.id]:{phase,message,fingerprint:job.fingerprint,scopeKey}}));};
  status('waiting','准备按酒名和已填写的信息搜索…');
  const immediate=urgent.current===job.id;if(immediate)urgent.current=null;
  async function run(attempt=0){
   if(controller.signal.aborted||activeScope.current!==scopeKey)return;
   status('searching','正在查询资料；联网能力启用时继续检索网页、核对酒款与图片线索…');
   const cacheKey=rowKey(job.id)+':'+job.fingerprint;let key=keys.current.get(cacheKey);if(!key){key=crypto.randomUUID();keys.current.set(cacheKey,key);}
   try{
    const response=await observationFetch('/api/catalog/search',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/x-ndjson','Idempotency-Key':key},body:JSON.stringify({...job.input,preview:true,...(immediate?{refresh:true}:{})}),signal:controller.signal},{taskId:key,module:'catalog',action:'catalog_research',retry:attempt>0});
    const result=await readSearchResponse(response,progress=>{if(!controller.signal.aborted&&activeScope.current===scopeKey)setStates(old=>({...old,[job.id]:{phase:'searching',message:progress.message,fingerprint:job.fingerprint,scopeKey,progress:{...old[job.id]?.progress,...progress}}}));}),data=result.data;
    if(controller.signal.aborted||activeScope.current!==scopeKey)return;
    // The previous, cancelled request can take a moment to release its server lock. This is
    // a retry of an unstarted request, never a retry of a paid provider failure (which is 502).
    if(result.status===429&&attempt<3){retryTimer=setTimeout(()=>void run(attempt+1),1000);return;}
    if(result.status<200||result.status>=300)throw Error(data.message||'搜索失败');
    if(!data.outcome||!data.draftKey)throw Error('未取得完整搜集回执，当前资料已保留；请主动重试。');
    if(data.outcome.classifications?.length)onClassifications?.(data.outcome.classifications);
    handled.current.set(rowKey(job.id),job.fingerprint);
    setRows(old=>old.map(row=>activeScope.current===scopeKey&&row.id===job.id&&row.beerId===job.beerId&&draftSearchFingerprint(row)===job.fingerprint?{...mergeDraftResearch(row,data.outcome!,data.draftKey!),dirty:true}:row));
    const count=[1,2,3,4,5,26].filter(i=>data.outcome!.values[i]).length;
    if(!count&&!data.outcome!.mediaCandidates?.length)observe({taskId:key,module:'catalog',type:'search_empty',action:'catalog_research'});
    const resultState=catalogSearchState(data.outcome!);
    status(resultState.kind==='failed'?'error':'done',resultState.kind==='online'?`${data.reused?'已复用联网搜索回执':'联网检索已完成'} · ${count} 项文字资料、${data.outcome!.mediaCandidates?.length||0} 张图片候选 · 请核对后保存`:`${resultState.label}。${resultState.message}`);
   }catch(error){if(controller.signal.aborted||activeScope.current!==scopeKey)return;handled.current.set(rowKey(job.id),job.fingerprint);status('error',error instanceof Error?error.message:'搜索失败，填写内容已保留。');}
   if(!controller.signal.aborted)setTick(v=>v+1);
  }
  const timer=setTimeout(()=>void run(),immediate?0:1200);
  return()=>{clearTimeout(timer);if(retryTimer)clearTimeout(retryTimer);controller.abort();if(activeJob.current?.controller===controller)activeJob.current=null;};
 // A stable serialized input prevents search-generated fields and unrelated UI changes
 // from firing another paid search. Each new name/condition cancels the previous job.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[signature,paused,tick]);
 const stateFor=(row:T):DraftSearchState|undefined=>{
  if(paused)return;
  const input=inputs.find(input=>input.id===row.id);if(!input)return;
  const state=states[row.id];return state?.scopeKey===scopeKey&&state.fingerprint===input.fingerprint?state:{phase:'waiting',message:'输入停顿后自动搜索；无需先选齐标签。',fingerprint:input.fingerprint};
 };
 return {stateFor,running:!paused&&inputs.some(input=>{const phase=states[input.id]?.scopeKey===scopeKey&&states[input.id]?.fingerprint===input.fingerprint?states[input.id].phase:'waiting';return phase==='waiting'||phase==='searching';}),cancelSearch:(id:string)=>{const input=inputs.find(input=>input.id===id);if(!input)return;if(activeJob.current?.id===id)activeJob.current.controller.abort();handled.current.set(rowKey(id),input.fingerprint);setStates(before=>({...before,[id]:{phase:'done',message:'检索已取消，已填写资料和已有候选保留。',fingerprint:input.fingerprint,scopeKey}}));setTick(value=>value+1);},searchNow:(id:string)=>{const row=latestRows.current.find(row=>row.id===id);if(!row?.values[0].trim()||row.searchComposing||row.status==='choosing-existing')return;const fingerprint=draftSearchFingerprint(row);keys.current.delete(rowKey(id)+':'+fingerprint);handled.current.delete(rowKey(id));urgent.current=id;setManual(before=>({...before,[id]:{fingerprint,beerId:row.beerId,scopeKey}}));setTick(v=>v+1);}};
}
