'use client';
import {useEffect,useState} from 'react';
import {can,type PermissionSubject} from '@/lib/permissions';
import {StoreResponseGate} from '@/lib/client-response-gate';
import {physicalStockCount} from '@/lib/inventory-display';

/** Standalone account/team pages use the same authorized store and count policy. */
export function useStockCount(user:PermissionSubject&{id?:string},provided?:number|null) {
  const [result,setResult]=useState<{identity:string;count:number|null;failed:boolean}>({identity:'',count:null,failed:false});
  const allowed=can(user,'inventory.view'),id=user.id||'';
  const identity=JSON.stringify([id,allowed]);
  useEffect(()=>{
    if(!allowed||provided!==undefined)return;
    const gate=new StoreResponseGate(),requests=new Set<AbortController>();let active=true;
    setResult({identity,count:null,failed:false});
    const refresh=async()=>{
      if(document.hidden)return;
      const controller=new AbortController(),ticket=gate.begin();requests.add(controller);
      try{
        const response=await fetch('/api/store',{cache:'no-store',signal:controller.signal}),data=await response.json();
        if(!active||controller.signal.aborted)return;
        if(!response.ok||data.me?.id!==id||!can(data.me,'inventory.view')||!Array.isArray(data.state?.kegs))throw Error('库存读取失败');
        if(gate.accept(ticket,data)==='accepted')setResult({identity,count:physicalStockCount(data.state.kegs),failed:false});
      }catch{if(active&&!controller.signal.aborted&&gate.latest(ticket))setResult({identity,count:null,failed:true});}
      finally{requests.delete(controller);}
    };
    const visible=()=>void refresh();void refresh();const timer=setInterval(visible,12000);
    window.addEventListener('focus',visible);window.addEventListener('taproom:refresh',visible);window.addEventListener('taproom:store-updated',visible);document.addEventListener('visibilitychange',visible);
    return()=>{active=false;gate.reset();for(const request of requests)request.abort();clearInterval(timer);window.removeEventListener('focus',visible);window.removeEventListener('taproom:refresh',visible);window.removeEventListener('taproom:store-updated',visible);document.removeEventListener('visibilitychange',visible);};
  },[identity,id,allowed,provided]);
  if(!allowed)return null;
  const count=provided!==undefined?provided:result.identity===identity?result.count:null;
  const failed=provided===null||provided===undefined&&result.identity===identity&&result.failed;
  return {text:count===null?(failed?'?':'…'):String(count),label:count===null?(failed?'店内实物桶数读取失败，请刷新':'店内实物桶数读取中'):`店内实物 ${count}桶（含在用、备用和异常保留桶）`};
}
