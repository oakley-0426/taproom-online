'use client';
import {useEffect,useRef} from 'react';
import {observe,observationId,observationQueue,type ObservationStatus} from './operations-observation-client';

/** Only mounted for a current authenticated identity; never patches global fetch. */
export default function OperationsObservationProvider({identity,page}:{identity:string;page:string}){
 const active=useRef<{taskId:string;page:string}|null>(null);
 useEffect(()=>{
  observationQueue.reset();let disposed=false,request:AbortController|null=null,hiddenAt:number|null=null;
  const taskId=observationId();active.current={taskId,page};let announced=false;
  const refresh=async()=>{if(disposed||request||document.hidden)return;const controller=new AbortController();request=controller;const timeout=setTimeout(()=>controller.abort(),3000);
   try{const response=await fetch('/api/operations-observation?view=status',{cache:'no-store',credentials:'same-origin',signal:controller.signal}),value=await response.json();if(disposed)return;if(!response.ok||typeof value.enabled!=='boolean'||typeof value.identityKey!=='string'||!value.modules||typeof value.modules!=='object'){observationQueue.configure(null);return;}observationQueue.configure(value as ObservationStatus);if(value.enabled&&!announced&&active.current){announced=true;observe({taskId:active.current.taskId,module:'navigation',type:'start',action:active.current.page});}}
   catch{if(!disposed)observationQueue.configure(null);}finally{clearTimeout(timeout);if(request===controller)request=null;}
  };
  const visibility=()=>{const current=active.current;if(!current)return;if(document.hidden){hiddenAt=performance.now();observe({taskId:current.taskId,module:'navigation',type:'background',action:'page_visibility'});void observationQueue.flush();}else{observe({taskId:current.taskId,module:'navigation',type:'resume',action:'page_visibility',...(hiddenAt!==null?{durationMs:performance.now()-hiddenAt}:{})});hiddenAt=null;void refresh();}};
  const ended=()=>{disposed=true;request?.abort();observationQueue.reset();};
  const leaving=()=>{const current=active.current;if(current)observe({taskId:current.taskId,module:'navigation',type:'exit',action:'page_exit'});void observationQueue.flush();};
  void refresh();const timer=setInterval(()=>void refresh(),30000);
  window.addEventListener('focus',refresh);window.addEventListener('online',refresh);window.addEventListener('taproom:account-ended',ended);window.addEventListener('pagehide',leaving);document.addEventListener('visibilitychange',visibility);
  return()=>{disposed=true;request?.abort();clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('online',refresh);window.removeEventListener('taproom:account-ended',ended);window.removeEventListener('pagehide',leaving);document.removeEventListener('visibilitychange',visibility);observationQueue.reset();};
 },[identity]);
 useEffect(()=>{if(active.current){observe({taskId:active.current.taskId,module:'navigation',type:'exit',action:active.current.page});active.current={taskId:observationId(),page};observe({taskId:active.current.taskId,module:'navigation',type:'start',action:page});}},[page]);
 return null;
}
