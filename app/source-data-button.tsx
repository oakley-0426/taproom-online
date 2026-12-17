'use client';

import {useEffect,useMemo,useRef,useState} from 'react';
import {ArrowUpRight, X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {dayOf,statusNames,type Store} from '@/lib/domain';
import {beerMasterHref} from '@/lib/beer-master-link';
import {salesBoardHref,validSalesSlot} from '@/lib/sales-board-link';
import {can} from '@/lib/permissions';
import {isPhysicalStock} from '@/lib/inventory-display';
import {canManageSource,canAdjustSource,correctableReceipt,protectedBoardKegs,type SourceUser} from '@/lib/source-data';
import {publishStoreRefresh,subscribeStoreRefresh} from '@/lib/store-refresh';
import {storeActionFailure} from '@/lib/store-action-feedback';
import {useUnsavedChanges,confirmDiscardChanges} from './use-unsaved-changes';
import {observationFetch} from './operations-observation-client';
import {SourceOrderLine} from './source-order-line';
import {canEditOrderBase} from '@/lib/order-base-edit';
import './source-data.css';

type Props={me:SourceUser;beerId:string;kegId?:string;purchaseId?:string;orderId?:string;slotId?:string;onEditKeg?:()=>void;onEditBoard?:()=>void;disabled?:boolean};
type Snapshot={me:SourceUser;state:Store;revision:number};
type Attempt={key:string;body:string};
export const sourceOrderHref=(purchaseId:string)=>'/orders?'+new URLSearchParams({purchaseId});
const stockHref=(beerId:string,kegId?:string)=>'/?'+new URLSearchParams({view:'stock',beerId,...(kegId?{kegId}:{})});

export function SourceDataButton(props:Props){
 const [open,setOpen]=useState(false);
 const trigger=useRef<HTMLButtonElement>(null);
 if(!props.beerId||!canManageSource(props.me))return null;
 return <>
  <Button type="button" size="sm" variant="outline" className="source-data-trigger" ref={trigger} aria-haspopup="dialog" disabled={props.disabled}
   onClick={e=>{e.stopPropagation();setOpen(true);}}>管理源数据</Button>
  {open&&<SourceDialog {...props} key={JSON.stringify([props.me.id,props.beerId,props.kegId,props.purchaseId])}
   onClose={()=>{setOpen(false);trigger.current?.focus({preventScroll:true});}}/>}
 </>;
}

function SourceLink({href,children}:{href:string;children:React.ReactNode}){
 return <a href={href} target="_blank" rel="noopener noreferrer">{children}<ArrowUpRight size={15} aria-hidden="true"/><span className="sr-only">（新标签页打开）</span></a>;
}

function SourceDialog({me,beerId,kegId,purchaseId,orderId,slotId,onEditKeg,onEditBoard,onClose}:Props&{onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 const [data,setData]=useState<Snapshot|null>(null),[loadError,setLoadError]=useState(''),[version,reload]=useState(0);
 const [mode,setMode]=useState<'add'|'void'|null>(null),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[uncertain,setUncertain]=useState(false);
 const saving=useRef(false),pending=useRef<Attempt|null>(null),seq=useRef(0),editing=useRef(false);
 const [count,setCount]=useState('1'),[liters,setLiters]=useState(''),[correctionId,setCorrectionId]=useState(''),[reason,setReason]=useState('');
 const [editingLine,setEditingLine]=useState(false),[lineVersion,setLineVersion]=useState(0);
 const editLabel=editingLine?'订购明细':'库存更正';
 useUnsavedChanges(dirty||uncertain,busy,editLabel);
 useEffect(()=>{const d=dialog.current!;d.showModal();return ()=>{d.close();};},[]);
 useEffect(()=>{
  const refresh=()=>{if(!editing.current&&!saving.current&&!pending.current)reload(i=>i+1);};
  const identity=()=>{seq.current++;setData(null);setLoadError('登录状态已变化，请关闭后重新核对。');};
  const unsubscribe=subscribeStoreRefresh(refresh);
  window.addEventListener('focus',refresh);window.addEventListener('taproom:identity-refresh',identity);
  return ()=>{seq.current++;unsubscribe();window.removeEventListener('focus',refresh);window.removeEventListener('taproom:identity-refresh',identity);};
 },[]);
 useEffect(()=>{
  const controller=new AbortController(),epoch=++seq.current;
  void (async()=>{
   try{
    const r=await fetch('/api/store',{cache:'no-store',signal:controller.signal});
    const snap=await r.json();
    if(epoch!==seq.current||editing.current)return;
    if(!r.ok||snap.me?.id!==me.id||!canManageSource(snap.me))throw Error('账号或管理权限已变化，请重新核对。');
    if(kegId&&can(snap.me,'inventory.view')&&!snap.state.kegs.some((k:Store['kegs'][number])=>k.id===kegId&&k.beerId===beerId))throw Error('酒桶关联已变化，请重新打开。');
    if(purchaseId&&can(snap.me,'purchase.view')&&!snap.state.purchases.some((p:Store['purchases'][number])=>p.id===purchaseId&&p.beerId===beerId))throw Error('订单明细已变化，请重新打开。');
    setData(snap);setLoadError('');
   }catch(e){if(epoch===seq.current&&!controller.signal.aborted){setData(null);setLoadError(e instanceof Error?e.message:'读取失败，请重试。');}}
  })();
  return ()=>controller.abort();
 },[me.id,beerId,purchaseId,kegId,version]);
 function leave(close:boolean){
  if(saving.current||((dirty||uncertain)&&!confirmDiscardChanges(uncertain?'提交结果仍需核对，'+editLabel:editLabel)))return;
  if(close||!mode){onClose();return;}
  editing.current=false;pending.current=null;setMode(null);setError('');setUncertain(false);setDirty(false);reload(i=>i+1);
 }
 const s=data?.state,user=data?.me;
 const beer=s?.beers.find(b=>b.id===beerId);
 const all=s?.kegs.filter(k=>k.beerId===beerId)||[],stock=all.filter(isPhysicalStock);
 const k=all.find(row=>row.id===kegId);
 const today=dayOf(new Date().toISOString());
 const correctable=useMemo(()=>{
  if(!s||!canAdjustSource(user,true))return [];
  const protectedIds=protectedBoardKegs(s,today);
  return s.kegs.filter(row=>row.beerId===beerId&&correctableReceipt(s,row,protectedIds));
 },[s,beerId,user,today]);
 const ids=new Set(all.map(row=>row.id));
 const events=s?.events.filter(e=>e.kegId&&ids.has(e.kegId)||can(user,'beer.view')&&e.sourceBeerId===beerId).reverse()||[];
 const slots=[...new Set([slotId,...stock.map(row=>row.slot),...(s?.mountArrangements||[]).filter(plan=>plan.nextBeerId===beerId).map(plan=>plan.slotId)].filter(validSalesSlot))];
 const purchases=s?.purchases.filter(p=>p.beerId===beerId).sort((a,b)=>Number(b.id===purchaseId)-Number(a.id===purchaseId)||b.createdAt.localeCompare(a.createdAt))||[];
 const current=purchases.find(p=>p.id===purchaseId);
 function lineState(active:boolean,inFlight:boolean,unknown:boolean){
  editing.current=active;saving.current=inFlight;setEditingLine(active);setBusy(inFlight);setDirty(active);setUncertain(unknown);
  if(active)setNotice('');
 }
 function resetLine(){
  lineState(false,false,false);setLineVersion(n=>n+1);setData(null);reload(n=>n+1);
 }
 const after=stock.length+(mode==='add'?Number(count):-1);
 function edit(next:'add'|'void'){
  editing.current=true;setNotice('');setError('');setCount('1');setLiters(k?String(k.liters):'');setCorrectionId('');setReason('');setMode(next);
 }
 async function submit(){
  if(!data||!mode||saving.current)return;
  if(!pending.current){
   const payload={mode,beerId,expectedCount:stock.length,reason:reason.trim(),confirmed:true,
    ...(mode==='add'?{count:Number(count),liters:Number(liters)}:{kegId:correctionId}),
    ...(data.state.closedDays.includes(data.state.businessDay)?{correctionReason:reason.trim()}:{})};
   pending.current={key:crypto.randomUUID(),body:JSON.stringify({type:'sourceAdjust',payload,revision:data.revision})};
  }
  const attempt=pending.current,epoch=seq.current;
  saving.current=true;setBusy(true);setError('');
  try{
   const r=await observationFetch('/api/store',{method:'POST',signal:AbortSignal.timeout(30000),headers:{'Content-Type':'application/json','X-Board-User-Id':me.id,'Idempotency-Key':attempt.key},body:attempt.body},{taskId:attempt.key,module:'inventory',action:'sourceAdjust'});
   const snap=await r.json();
   if(epoch!==seq.current)return;
   if(!r.ok){
    const failure=storeActionFailure(snap);
    if(failure.kind==='rejected'){pending.current=null;setUncertain(false);}
    else setUncertain(true);
    if([401,403].includes(r.status)){setData(null);setLoadError(failure.message);return;}
    setError(failure.message);return;
   }
   if(snap.me?.id!==me.id||!canManageSource(snap.me)||!snap.result){setData(null);setLoadError('身份或权限已变化，请关闭并重新核对库存。');return;}
   pending.current=null;editing.current=false;setMode(null);setDirty(false);setUncertain(false);setData(snap);setNotice(snap.result.message);
   publishStoreRefresh({scope:'inventory',beerId,revision:snap.revision});
  }catch{setUncertain(true);setError('尚未确认提交结果，请重试原提交以核对。');}
  finally{saving.current=false;setBusy(false);}
 }
 return <dialog ref={dialog} className="source-data-dialog" aria-label="管理源数据"
  onCancel={e=>{e.preventDefault();e.stopPropagation();leave(false);}} onKeyDown={e=>e.stopPropagation()}
  onChange={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();if(e.target===e.currentTarget){const box=e.currentTarget.getBoundingClientRect();if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)leave(true);}}}>
  <div className="source-data-head"><div><h2>{mode?'更正实物库存':'管理源数据'}</h2><p>{beer?.name}{k?' · '+k.id:''}</p></div><Button type="button" variant="ghost" size="icon" aria-label="关闭源数据管理" disabled={busy} onClick={()=>leave(true)}><X/></Button></div>
  <div className="source-data-body">
   {loadError?<div role="alert">{loadError} {!mode&&<Button type="button" variant="outline" onClick={()=>reload(i=>i+1)}>重试</Button>}</div>:!s||!user?<p role="status">正在核对关联记录…</p>:mode?
    <form id="source-adjust-form" onSubmit={e=>{e.stopPropagation();e.preventDefault();void submit();}} onChange={()=>setDirty(true)}>
     <fieldset disabled={busy||uncertain}>
      <h3>{mode==='add'?'补录未登记的实物':'撤销误录的手工入库桶'}</h3>
      {mode==='add'?<>
       <p>仅用于现场已核对的漏记实物。关联订购单请按订单收货。</p>
       <label>补录桶数<input type="number" min="1" max="100" step="1" required value={count} onChange={e=>setCount(e.target.value)}/></label>
       <label>每桶容量（L）<input type="number" min="0.01" max="1000" step="0.01" required value={liters} onChange={e=>setLiters(e.target.value)}/></label>
      </>:<><p>仅可更正未使用、未分配、未占用备桶且无订单关联的手工入库桶。原桶号及操作历史保留。</p>
       <label>核实误录桶号<select required value={correctionId} onChange={e=>setCorrectionId(e.target.value)}><option value="">选择实物记录</option>{correctable.map(row=><option value={row.id} key={row.id}>{row.id} · {row.liters} L · {row.arrived||'到货日未知'}</option>)}</select></label></>}
      <label>更正原因{data?.state.closedDays.includes(s.businessDay)?'（同时作为闭店补录原因）':''}<input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <label className="source-data-check"><input type="checkbox" required key={[mode,count,liters,correctionId].join('/')}/>已核对实物，本款店内实物将从 {stock.length} 桶变为 {after} 桶</label>
     </fieldset>
    </form>:
    <>
     {notice&&<p role="status" className="source-saved">{notice}</p>}
     <p>关联页面在新标签页打开，关闭后回到此处。</p>
     <div className="source-data-links">
      {can(user,'beer.view')&&beer&&<SourceLink href={beerMasterHref(beerId,can(user,'catalog.view'))}>酒款主档</SourceLink>}
      {can(user,'inventory.view')&&<SourceLink href={stockHref(beerId)}>实物库存 · {stock.length} 桶</SourceLink>}
      {k&&can(user,'inventory.dates')&&onEditKeg?<Button type="button" variant="outline" onClick={()=>{onClose();onEditKeg();}}>编辑本桶资料</Button>:k&&<SourceLink href={stockHref(beerId,k.id)}>本桶资料</SourceLink>}
      {can(user,'inventory.view')&&slots.map(slot=>onEditBoard&&slot===slotId?<Button key={slot} type="button" variant="outline" onClick={()=>{onClose();onEditBoard();}}>{slot} 酒板安排</Button>:<SourceLink key={slot} href={salesBoardHref(slot)}>{slot} 酒板安排</SourceLink>)}
     </div>
     {current&&data&&orderId&&canEditOrderBase(user)&&<SourceOrderLine key={current.id+':'+data.revision+':'+lineVersion}
      item={current} revision={data.revision} actorId={user.id} orderId={orderId} onChange={lineState} onReload={resetLine}
      onDone={(message,revision)=>{setNotice(message+'，库存和实际付款未变。');resetLine();publishStoreRefresh({scope:'purchase',beerId,purchaseId,revision});}}/>}
     {can(user,'inventory.view')&&<>
      {(canAdjustSource(user,false)||canAdjustSource(user,true))&&<h3>库存更正</h3>}
      <div className="source-data-links">
       {canAdjustSource(user,false)&&<Button type="button" variant="outline" disabled={editingLine} onClick={()=>edit('add')}>补录实物</Button>}
       {canAdjustSource(user,true)&&<Button type="button" variant="outline" disabled={editingLine||!correctable.length} onClick={()=>edit('void')}>撤销误录</Button>}
      </div>
      {canAdjustSource(user,true)&&!correctable.length&&<p>没有可撤销的手工入库记录。</p>}
      <details><summary>酒桶资料与异常处理 · {stock.length} 桶</summary>{stock.map(row=><SourceLink key={row.id} href={stockHref(beerId,row.id)}>{row.id} · {row.liters} L · {s.sessions.some(r=>r.kegId===row.id&&!r.end&&r.paused)?'暂停供应':statusNames[row.status]}</SourceLink>)}</details>
     </>}
     {can(user,'purchase.view')&&<details open={!!purchaseId}><summary>关联订购单 · {purchases.length} 条明细</summary>{purchases.map(p=><SourceLink key={p.id} href={sourceOrderHref(p.id)}>{purchaseId===p.id?'当前明细 · ':''}{p.orderRef?.number||p.createdAt.slice(0,10)} · {p.liters} L × {p.count} 桶</SourceLink>)}</details>}
     {can(user,'inventory.view')&&<details><summary>操作与更正记录 · {events.length} 条</summary>{events.map(e=><div key={e.id} className="source-data-event">{e.summary}{e.sourceChanges?.map(change=><div key={change.field}>{change.field}　{change.before||'未填'} → {change.after||'未填'}</div>)}<small>{new Date(e.recordedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})} · {e.actor}{e.reason?' · '+e.reason:''}</small></div>)}</details>}
    </>}
    {error&&<p role="alert">{error}</p>}
  </div>
  <div className="source-data-footer">
   <Button type="button" variant="outline" disabled={busy} onClick={()=>leave(false)}>{mode?'取消':'返回'}</Button>
   {mode&&data&&(uncertain?<Button type="button" disabled={busy} onClick={()=>void submit()}>重试原提交</Button>:<Button form="source-adjust-form" type="submit" disabled={busy||!reason.trim()}>{busy?'正在保存…':'确认更正'}</Button>)}
  </div>
 </dialog>;
}
