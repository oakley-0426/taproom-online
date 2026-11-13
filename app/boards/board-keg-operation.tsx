'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import '../inventory-copy-ui.css';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import type {Store} from '@/lib/domain';
import {can,requiredCommandPermissions,type Permission} from '@/lib/permissions';
import {publishStoreRefresh,subscribeStoreRefresh} from '@/lib/store-refresh';
import {storeActionFailure} from '@/lib/store-action-feedback';
import {useUnsavedChanges,confirmDiscardChanges} from '../use-unsaved-changes';
import {observationFetch} from '../operations-observation-client';

export type BoardKegTarget={slotId:string;kegId:string;sessionId?:string;mode?:'reserve';waitingKegId?:string;userId:string};
type Props={target:BoardKegTarget;onClose:(message?:string)=>void;returnFocus:()=>void};
type Snapshot={state:Store;revision:number;me:{id:string;permissions:Permission[];mustChangePassword:boolean}};
type Attempt={key:string;body:string;type:string};
const titles:Record<string,string>={mount:'核对酒板并上枪',detail:'酒桶详情',pause:'暂停酒枪',resume:'恢复供应',finish:'售罄下枪',temporary:'临时下枪',abnormal:'异常下枪',kegEdit:'更正酒桶批次资料',labels:'桶码标签'};

export default function BoardKegOperation({target,onClose,returnFocus}:Props){
 const [type,setType]=useState(target.mode==='reserve'?'mount':target.sessionId?'detail':'mount');
 const [forms,setForms]=useState<typeof import('../keg-operation-forms')|null>(null);
 const [data,setData]=useState<Snapshot|null>(null),[error,setError]=useState('');
 const [readError,setReadError]=useState('');
 const identityEpoch=useRef(0);
 const [busy,setBusy]=useState(false),[dirty,setDirty]=useState(false),[uncertain,setUncertain]=useState(false);
 const [labels,setLabels]=useState<{id:string;url:string}[]>([]);
 const mounted=useRef(false),reading=useRef<AbortController|null>(null),writing=useRef(false),pending=useRef<Attempt|null>(null);
 const heading=useRef<HTMLHeadingElement>(null);
 useUnsavedChanges(dirty||uncertain,busy,'酒桶操作');
 const load=useCallback(async()=>{
  reading.current?.abort();
  const request=new AbortController();reading.current=request;
  const timeout=window.setTimeout(()=>{
   request.abort();
   if(mounted.current&&reading.current===request){setData(null);setReadError('库存读取超时，请重试');}
  },20000);
  try{
   const [response,module]=await Promise.all([fetch('/api/store',{cache:'no-store',signal:request.signal}),import('../keg-operation-forms')]);
   const body=await response.json();
   if(request.signal.aborted||!mounted.current)return;
   if(!response.ok)throw Error(body.message||'库存读取失败，请重试');
   if(body.me?.id!==target.userId||!can(body.me,'inventory.view')||body.me.mustChangePassword)throw Error('账号或查看权限已变化，请关闭后重新核对');
   setForms(module);setData(body);setReadError('');
  }catch(e){
   if(request.signal.aborted||!mounted.current)return;
   setData(null);setReadError(e instanceof Error?e.message:'库存读取失败，请重试');
  }finally{window.clearTimeout(timeout);}
 },[target.userId]);
 useEffect(()=>{
  mounted.current=true;void load();
  const refresh=()=>{if(!document.hidden&&!writing.current&&!pending.current)void load();};
  const identity=()=>{identityEpoch.current++;setData(null);void load();};
  const unsubscribe=subscribeStoreRefresh(refresh);
  window.addEventListener('focus',refresh);window.addEventListener('taproom:refresh',refresh);window.addEventListener('taproom:identity-refresh',identity);
  return ()=>{mounted.current=false;reading.current?.abort();unsubscribe();window.removeEventListener('focus',refresh);window.removeEventListener('taproom:refresh',refresh);window.removeEventListener('taproom:identity-refresh',identity);};
 },[load]);
 function close(){
  if(writing.current||(dirty||uncertain)&&!confirmDiscardChanges('酒桶操作'))return;
  onClose();
 }
 async function send(attempt:Attempt){
  if(writing.current)return null;
  reading.current?.abort();writing.current=true;setBusy(true);setError('');
  const epoch=identityEpoch.current,request=new AbortController();
  const timeout=window.setTimeout(()=>request.abort(),30000);
  try{
   const response=await observationFetch('/api/store',{method:'POST',signal:request.signal,headers:{'Content-Type':'application/json','Idempotency-Key':attempt.key,'X-Board-User-Id':target.userId},body:attempt.body},{taskId:attempt.key,module:'taps',action:attempt.type});
   const body=await response.json();
   if(!mounted.current)return null;
   if(identityEpoch.current!==epoch){
    pending.current=null;setUncertain(false);setError('登录状态已变化，请关闭后核对办理结果');return null;
   }
   if(!response.ok){
    const failure=storeActionFailure(body);
    if(failure.kind==='rejected'||[401,403,409].includes(response.status)){
     pending.current=null;setUncertain(false);
     if([401,403,409].includes(response.status))await load();
    }else setUncertain(true);
    setError(failure.message);return null;
   }
   pending.current=null;setUncertain(false);setDirty(false);
   if(body.me?.id!==target.userId){setData(null);setError('账号已变化，请关闭后重新核对');return null;}
   setData(body);
   publishStoreRefresh({scope:'inventory',revision:body.revision});
   if(attempt.type==='print'){
    setLabels(await forms!.kegLabels([target.kegId]));
    if(mounted.current)setType('labels');
   }else onClose(body.result?.message||'酒桶操作已保存');
   return body.result;
  }catch{
   if(mounted.current){
    setUncertain(!!pending.current);
    setError(pending.current?'未能确认提交结果，可重试本次提交。':'标签准备失败，可重新生成。');
   }
   return null;
  }finally{
   window.clearTimeout(timeout);writing.current=false;if(mounted.current)setBusy(false);
  }
 }
 async function act(action:string,payload:Record<string,unknown>={}){
  if(!data||!forms||writing.current||pending.current)return null;
  if(requiredCommandPermissions(action,payload,data.state,data.me).some(permission=>!can(data.me,permission))){
   setError('当前账号没有此操作权限');return null;
  }
  const attempt={key:crypto.randomUUID(),type:action,body:JSON.stringify({type:action,payload,revision:data.revision})};
  pending.current=attempt;return send(attempt);
 }
 const allowed=(permission:Permission)=>can(data?.me,permission);
 const session=data?.state.sessions.find(row=>!row.end&&row.slot===target.slotId);
 const reserve=target.mode==='reserve';
 const stale=!!data&&((session?.id||'')!==(target.sessionId||'')||!reserve&&!!session&&session.kegId!==target.kegId);
 const revoked=!!data&&(reserve?!allowed('tap.mount')||!!session&&!allowed('tap.finish'):target.sessionId?!(['tap.pause','tap.finish','tap.temporary','tap.abnormal'] as const).some(allowed):!allowed('tap.mount'));
 const Body=forms?.KegOperationBody;
 return <><Dialog open onOpenChange={open=>{if(!open)close();}}>
  <DialogContent className="app-dialog board-keg-operation" showCloseButton={!busy} onOpenAutoFocus={event=>{event.preventDefault();heading.current?.focus();}} onCloseAutoFocus={event=>{event.preventDefault();returnFocus();}} onInteractOutside={event=>{if(writing.current)event.preventDefault();}}>
   <DialogTitle tabIndex={-1} ref={heading}>{reserve&&session?'核对酒板并换桶':titles[type]}</DialogTitle>
   <DialogDescription>销售位 {target.slotId}{target.kegId?' · '+target.kegId:''}</DialogDescription>
   {error&&<p className="error-box" role="alert">{error}</p>}
   {readError&&<p className="error-box" role="alert">{readError}</p>}
   {!data&&!readError&&!error&&<p role="status">正在读取酒板与酒桶…</p>}
   {!data&&(readError||error)&&<Button variant="outline" disabled={busy} onClick={()=>{setReadError('');void load();}}>重新读取</Button>}
   {uncertain&&<Button disabled={busy} onClick={()=>{if(pending.current)void send(pending.current);}}>重试本次提交</Button>}
   {stale&&<p role="alert">销售位绑定已变化，请关闭后重新核对。</p>}
   {revoked&&<p role="alert">当前账号没有此销售位的办理权限。</p>}
   {data&&Body&&!stale&&!revoked&&<fieldset style={{border:0,padding:0,margin:0,minWidth:0}} disabled={busy||uncertain} onChangeCapture={()=>{if(type!=='detail'&&type!=='labels')setDirty(true);}}>
    <Body key={type} modal={{type,id:target.kegId,boardSlot:target.slotId,boardSession:reserve?undefined:target.sessionId,reserve,expectedSession:target.sessionId||'',waitingKegId:target.waitingKegId||''}} s={data.state}
     allowed={allowed} admin={allowed('history.write')} busy={busy} act={act}
     show={next=>{setError('');setDirty(false);setType(next);}}
     print={ids=>act('print',{ids}).then(()=>{})} labels={labels}/>
   </fieldset>}
  </DialogContent>
 </Dialog>{type==='labels'&&data&&forms&&createPortal(<forms.KegPrintSheets state={data.state} labels={labels}/>,document.body)}</>;
}
