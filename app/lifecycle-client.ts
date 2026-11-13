'use client';
import {useEffect,useRef,useState} from 'react';
import type {LifecycleResponse} from '@/lib/lifecycle-types';
import {observationFetch,observationId} from './operations-observation-client';

export type LifecycleData=LifecycleResponse;
/** Account/permission changes unmount the consumer. Never retain a previous request after cleanup. */
export function useLifecycle(query:string,identity:string,revision:number){
 const [data,setData]=useState<LifecycleData|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0);
 const generation=useRef(0),observationTask=useRef('');if(!observationTask.current)observationTask.current=observationId();
 useEffect(()=>{const controller=new AbortController(),ticket=++generation.current;setLoading(true);setData(null);setError('');
  observationFetch('/api/lifecycle'+(query?'?'+query:''),{cache:'no-store',signal:controller.signal},{taskId:observationTask.current,module:'preparation',action:'load_preparation'}).then(async response=>{const value=await response.json();if(!response.ok)throw Error(value.message||'准备记录读取失败');if(ticket===generation.current)setData(value);}).catch(error=>{if(!controller.signal.aborted&&ticket===generation.current)setError(error.message||'准备记录读取失败');}).finally(()=>{if(ticket===generation.current)setLoading(false);});
  return()=>{generation.current++;controller.abort();};
 },[query,identity,revision,refresh]);
 return {data,error,loading,reload:()=>setRefresh(value=>value+1)};
}
export function lifecycleHref(page:'pricing'|'posters',purchaseId:string,beerId:string,planId?:string){
 const query=new URLSearchParams({purchaseId,beerId});if(planId)query.set('planId',planId);return '/'+page+'?'+query.toString();
}
