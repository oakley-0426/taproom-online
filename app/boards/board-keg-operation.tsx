'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import '../inventory-copy-ui.css';
import './keg-card.css';
import {KegCard,NextKeg} from './keg-card';
import {SourceDataButton} from '../source-data-button';
import type {BoardLiveRow} from '@/lib/board-overview';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import type {Store} from '@/lib/domain';
import {can,requiredCommandPermissions,type Permission} from '@/lib/permissions';
import {publishStoreRefresh,subscribeStoreRefresh} from '@/lib/store-refresh';
import {storeActionFailure} from '@/lib/store-action-feedback';
import {useUnsavedChanges,confirmDiscardChanges} from '../use-unsaved-changes';
import {observationFetch} from '../operations-observation-client';

export type BoardKegTarget={slotId:string;kegId:string;sessionId?:string;mode?:'reserve';waitingKegId?:string;userId:string};
type Props={row:BoardLiveRow;onPick?:()=>void;onCancelPick?:()=>void;pickNotice?:string;target:BoardKegTarget;onClose:(message?:string)=>void;returnFocus:()=>void};
type Snapshot={state:Store;revision:number;me:{id:string;permissions:Permission[];mustChangePassword:boolean}};
type Attempt={key:string;body:string;type:string};
const titles:Record<string,string>={mount:'核对酒板并上枪',detail:'酒桶详情',choice:'售罄后如何安排？',swap:'核对酒板并换桶',pause:'暂停供应',resume:'恢复供应',finish:'售罄下枪',temporary:'临时下枪',abnormal:'异常下枪',kegEdit:'编辑批次资料',labels:'桶码标签'};

export default function BoardKegOperation({target,row,onPick,onCancelPick,pickNotice,onClose,returnFocus}:Props){
 const [type,setType]=useState(target.mode==='reserve'?'mount':target.sessionId?'detail':'mount');
 const [notice,setNotice]=useState('');
 const [swapId,setSwapId]=useState('');
 const dialog=useRef<HTMLDivElement>(null);
 const detailScroll=useRef(0);
 const [forms,setForms]=useState<typeof import('../keg-operation-forms')|null>(null);
 const [data,setData]=useState<Snapshot|null>(null),[error,setError]=useState('');
 const [readError,setReadError]=useState('');
 const identityEpoch=useRef(0);
 const [busy,setBusy]=useState(false),[dirty,setDirty]=useState(false),[uncertain,setUncertain]=useState(false);
 const [labels,setLabels]=useState<{id:string;url:string}[]>([]);
 const mounted=useRef(false),reading=useRef<AbortController|null>(null),writing=useRef(false),pending=useRef<Attempt|null>(null);
 const heading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{
  const vv=window.visualViewport;
  if(!vv)return;
  const sync=()=>{
   const modal=dialog.current;if(!modal)return;
   modal.style.setProperty('--jb-visible',Math.max(160,vv.height-14)+'px');
   modal.style.top=(vv.offsetTop+vv.height/2)+'px';
  };
  sync();vv.addEventListener('resize',sync);vv.addEventListener('scroll',sync);
  return()=>{vv.removeEventListener('resize',sync);vv.removeEventListener('scroll',sync);};
 },[]);
 const editing=useRef(false);
 editing.current=dirty;
 useEffect(()=>{
  if(dialog.current)dialog.current.scrollTop=type==='detail'?detailScroll.current:0;
  heading.current?.focus({preventScroll:true});
 },[type]);
 useEffect(()=>{if(error||readError||notice){if(dialog.current)dialog.current.scrollTop=0;}},[error,readError,notice]);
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
  const refresh=()=>{if(!document.hidden&&!writing.current&&!pending.current&&!editing.current)void load();};
  const identity=()=>{identityEpoch.current++;setData(null);setDirty(false);void load();};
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
     if([401,403].includes(response.status))await load();
     if(response.status===409){setError('数据已变化，本次未保存。请返回详情，核对最新资料后再提交。');return null;}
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
   }else if(attempt.type==='kegEdit'){
    setNotice('酒桶资料已保存');setType('detail');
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
 const swapping=type==='swap';
 const reserve=target.mode==='reserve'||swapping;
 const id=swapping?swapId:target.kegId;
 const keg=data?.state.kegs.find(k=>k.id===target.kegId);
 const beer=data?.state.beers.find(b=>b.id===keg?.beerId);
 const show=(next:string)=>{
  if(writing.current||pending.current||dirty&&!confirmDiscardChanges('酒桶操作'))return;
  if(type==='detail')detailScroll.current=dialog.current?.scrollTop||0;
  if(next==='swap')setSwapId(row.reserve?.kegId||'');
  if(next==='detail'||next==='choice')void load();
  setNotice('');setError('');setDirty(false);setType(next);
 };
 const back=()=>show(type==='finish'||swapping?'choice':'detail');
 const detail=type==='detail';
 const canBack=!!target.sessionId&&target.mode!=='reserve'&&!detail;
 const stale=!!data&&((session?.id||'')!==(target.sessionId||'')||target.mode!=='reserve'&&!!session&&session.kegId!==target.kegId||swapping&&swapId!==row.reserve?.kegId);
 const revoked=!!data&&(reserve?!allowed('tap.mount')||!!session&&!allowed('tap.finish'):target.sessionId?!(['tap.pause','tap.finish','tap.temporary','tap.abnormal'] as const).some(allowed):!allowed('tap.mount'));
 const actions=(submit:React.ReactNode)=><div className="jb-back">
  {canBack&&<Button type="button" variant="outline" disabled={busy||uncertain} onClick={back}>{type==='finish'||swapping?'返回上一步':'返回详情'}</Button>}
  {type!=='choice'&&type!=='labels'&&<Button type="button" variant="ghost" disabled={busy||uncertain} onClick={()=>canBack?show('detail'):close()}>取消</Button>}
  {submit&&<div className="jb-submit">{submit}</div>}
 </div>;
 const Body=forms?.KegOperationBody;
 return <><Dialog open onOpenChange={open=>{if(!open)close();}}>
  <DialogContent ref={dialog} className="app-dialog board-keg-operation jb-dialog" showCloseButton={!busy} onOpenAutoFocus={event=>{event.preventDefault();heading.current?.focus();}} onCloseAutoFocus={event=>{event.preventDefault();returnFocus();}} onInteractOutside={event=>{if(writing.current||dirty||uncertain)event.preventDefault();}}>
   <header className="jb-head">
    <div className="jb-line"><span className="jb-slot">{target.slotId}</span>
     {detail&&session&&<span className={'jb-state'+(session.paused?' is-paused':'')}>{session.paused?'暂停供应':'供应中'}</span>}
     {detail&&data&&keg&&!stale&&!revoked&&<SourceDataButton me={data.me} beerId={keg.beerId} kegId={keg.id} purchaseId={keg.purchaseId} slotId={target.slotId} onEditKeg={allowed('inventory.dates')?()=>show('kegEdit'):undefined} onEditBoard={onPick}/>}
    </div>
    <DialogTitle tabIndex={-1} ref={heading}>{detail&&beer?beer.name:reserve&&session?'核对酒板并换桶':titles[type]}</DialogTitle>
    <DialogDescription className="sr-only">销售位 {target.slotId} · {titles[type]} {target.kegId}</DialogDescription>
   </header>
   {(notice||pickNotice)&&<p className="jb-success" role="status">{notice||pickNotice}</p>}
   {error&&<p className="error-box" role="alert">{error}</p>}
   {readError&&<p className="error-box" role="alert">{readError}</p>}
   {!data&&!readError&&!error&&<p role="status">正在读取酒板与酒桶…</p>}
   {!data&&(readError||error)&&<Button variant="outline" disabled={busy} onClick={()=>{setReadError('');void load();}}>重新读取</Button>}
   {uncertain&&<Button disabled={busy} onClick={()=>{if(pending.current)void send(pending.current);}}>重试本次提交</Button>}
   {stale&&<p role="alert">销售位绑定已变化，请关闭后重新核对。</p>}
   {revoked&&<p role="alert">当前账号没有此销售位的办理权限。</p>}
   {data&&Body&&!stale&&!revoked&&<fieldset style={{border:0,padding:0,margin:0,minWidth:0}} disabled={busy||uncertain} onChangeCapture={()=>{if(type!=='detail'&&type!=='labels')setDirty(true);}}>
    {detail&&keg&&session&&beer?
     <KegCard s={data.state} k={keg} beer={beer} session={session} row={row} onPick={onPick} onCancelPick={onCancelPick}
      show={next=>show(next==='finish'?'choice':next)} print={()=>void act('print',{ids:[keg.id]})} allowed={allowed}/>:
     type==='choice'?<div className="jb-choice">
      <p>当前桶 · <strong>{beer?.name}</strong> · {target.kegId}</p>
      <NextKeg row={row} onPick={onPick} onCancelPick={onCancelPick}/>
      <div className="jb-actions">
       <button type="button" aria-label="仅售罄下枪" disabled={!allowed('tap.finish')} onClick={()=>show('finish')}><span>仅售罄下枪<small>销售位暂时空置</small></span></button>
       <button type="button" aria-label="售罄并换桶" disabled={!allowed('tap.finish')||!allowed('tap.mount')||!row.reserve} onClick={()=>show('swap')}><span>售罄并换桶<small>{row.reserve?'继续核对接替酒桶':'请先选择可用备款'}</small></span></button>
      </div>
     </div>:
     <Body actions={actions} key={type+id} modal={{type:swapping?'mount':type,id,boardSlot:target.slotId,boardSession:reserve?undefined:target.sessionId,reserve,expectedSession:target.sessionId||'',waitingKegId:target.waitingKegId||''}} s={data.state}
      allowed={allowed} admin={allowed('history.write')} busy={busy} act={act}
      show={show} print={ids=>act('print',{ids}).then(()=>{})} labels={labels}/>}
   </fieldset>}
   {canBack&&(type==='choice'||type==='labels'||stale||revoked)&&actions(null)}
  </DialogContent>
 </Dialog>{type==='labels'&&data&&forms&&createPortal(<forms.KegPrintSheets state={data.state} labels={labels}/>,document.body)}</>;
}
