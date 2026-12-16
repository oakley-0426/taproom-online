'use client';

import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {LockKeyhole,Plus,X} from 'lucide-react';
import {lineUnitPrice} from '@/lib/paid-unit-price';
import {Button} from '@/components/ui/button';
import type {BaseChange,BaseLine,BaseHistory} from '@/lib/order-base-edit';
import type {Purchase} from '@/lib/procurement';
import {confirmDiscardChanges,useUnsavedChanges} from './use-unsaved-changes';
import ArrivalField from './preorder-arrival-field';
import './order-base-editor.css';

type Options={history:BaseHistory[];suppliers:{supplierId:string;supplierName:string;supplierVersion:number}[];beers:{id:string;name:string}[]};
type Props={orderId:string;disabled:boolean;onSaved:()=>void;beforeOpen?:()=>boolean;purchases?:readonly Purchase[]};
const money=(cents:number|null)=>cents===null?'待补':'¥'+(cents/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});

export function OrderBaseEditor(props:Props){
 const [editing,setEditing]=useState(false);
 return <>
  <button type="button" className="ow-base-edit" disabled={props.disabled} onClick={()=>{if(props.beforeOpen?.()!==false)setEditing(true);}}>编辑底单</button>
  {editing&&createPortal(<EditorDialog key={props.orderId} {...props} onClose={()=>setEditing(false)}/>,document.body)}
 </>;
}

function EditorDialog({orderId,purchases,onSaved,onClose,disabled}:Props&{onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),attempt=useRef({body:'',key:''});
 const title=useRef<HTMLHeadingElement>(null);
 const [source,setSource]=useState<(Options&{draft:BaseChange})|null>(null);
 const [draft,setDraft]=useState<BaseChange|null>(null),[saving,setSaving]=useState(false),[error,setError]=useState('');
 const [reload,retry]=useState(0);
 const [amounts,setAmounts]=useState<string[]>([]);
 const dirty=!!draft&&JSON.stringify(draft)!==JSON.stringify(source?.draft);
 useUnsavedChanges(dirty,saving,'订购底单');

 useEffect(()=>{
  const node=dialog.current!;
  node.showModal();
  title.current?.focus({preventScroll:true});
  const controller=new AbortController();
  fetch('/api/procurement/order-base?orderId='+encodeURIComponent(orderId),{cache:'no-store',signal:controller.signal})
   .then(async response=>{
    const data=await response.json();
    if(!response.ok||data.draft?.orderId!==orderId)throw Error(data.message||'无法读取这张底单，请重试。');
    if(!controller.signal.aborted){setDraft(data.draft);setSource(data);setAmounts(data.draft.lines.map((row:BaseLine)=>row.lineAmountCents===null?'':(row.lineAmountCents/100).toFixed(2)));}
   }).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'读取失败，请重试。');});
  return ()=>{controller.abort();node.close();};
 },[orderId,reload]);

 function cancel(){
  if(saving||(dirty&&!confirmDiscardChanges('订购底单')))return;
  dialog.current?.close();onClose();
 }
 async function save(){
  if(!dirty||saving||disabled||!draft)return;
  const body=JSON.stringify({...draft,lines:draft.lines.map((row,i)=>row.remove?{...source!.draft.lines[i],remove:true}:row)});
  if(attempt.current.body!==body)attempt.current={body,key:crypto.randomUUID()};
  setSaving(true);setError('');
  try{
   const response=await fetch('/api/procurement/order-base',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':attempt.current.key},body});
   const data=await response.json();
   if(!response.ok||data.orderId!==orderId)throw Error(data.message||'未取得保存回执，请重试。');
  }catch(e){setError(e instanceof Error?e.message:'未取得保存回执，请重试。');setSaving(false);return;}
  dialog.current?.close();onClose();onSaved();
 }
 function line(index:number,patch:Partial<BaseLine>){
  if(draft)setDraft({...draft,lines:draft.lines.map((row,i)=>i===index?{...row,...patch}:row)});
 }
 const active=draft?.lines.filter(row=>!row.remove)??[];
 const total=active.some(row=>row.lineAmountCents===null)?null:active.reduce((n,row)=>n+(row.lineAmountCents??0),0);
 const first=purchases?.find(p=>p.id===source?.draft.lines[0]?.purchaseId);
 const orderLabel=first?.orderRef?.number||first?.supplierName;
 const barrels=active.reduce((sum,row)=>sum+row.count,0);
 return <dialog className="ow-base-dialog" ref={dialog} aria-label="编辑底单" onCancel={e=>{e.preventDefault();e.stopPropagation();cancel();}}>
  <header className="obe-head">
   <div><h2 ref={title} tabIndex={-1}>编辑底单</h2>
    {orderLabel&&<p title={orderLabel}>{orderLabel}</p>}
   </div>
   <Button type="button" variant="ghost" aria-label="关闭底单编辑" disabled={saving} onClick={cancel}><X aria-hidden="true"/></Button>
  </header>
  <form onSubmit={e=>{e.preventDefault();void save();}}>
   <div className="obe-body">
    {!draft&&!error&&<p role="status">正在读取底单…</p>}
    {draft&&source&&<fieldset disabled={saving||disabled}>
     <div className="obe-section-heading"><h3>订购信息</h3><p>更正订购信息，保留原有收货记录与实际付款记录。</p></div>
     <div className="obe-info">
      <label>供应商<select required value={draft.supplierId} onChange={e=>{
       const supplier=source.suppliers.find(s=>s.supplierId===e.target.value);
       if(supplier)setDraft({...draft,supplierId:supplier.supplierId,supplierVersion:supplier.supplierVersion});
      }}>
       {!source.suppliers.some(s=>s.supplierId===draft.supplierId)&&<option disabled value={draft.supplierId}>原供应商不可用，请重新选择</option>}
       {source.suppliers.map(s=><option key={s.supplierId} value={s.supplierId}>{s.supplierName}</option>)}
      </select></label>
      <label>订购日期<input required type="date" value={draft.orderDate} onChange={e=>setDraft({...draft,orderDate:e.target.value})}/></label>
      <ArrivalField label="预计到货" value={draft.expectedArrival} onChange={expectedArrival=>setDraft({...draft,expectedArrival})}/>
      <label className="obe-wide">备注<textarea rows={2} maxLength={1000} value={draft.orderNote} onChange={e=>setDraft({...draft,orderNote:e.target.value})}/></label>
     </div>
     {draft.lines.map((row,i)=>{
      const original=purchases?.find(p=>p.id===row.purchaseId);
      const received=original?.receiptIds.length??0,plan=original?.booking;
      const minCount=Math.max(1,(plan?.cancelled??0)+Math.max(received,plan?.settled??0,plan?.checkedQuantity??0));
      const linked=!!(received||original?.sourceItem||original?.paymentStatus==='paid'||original?.paymentRecords?.length||plan?.settled);
      const unit=Number.isInteger(row.count)?lineUnitPrice(row.lineAmountCents,row.count):'';
      return <div className="obe-line" key={row.purchaseId||i} data-removed={!!row.remove}>
       <div className="obe-row"><h3>明细 {i+1}{row.remove?' · 将移除':''}</h3>
        {!row.remove&&<span className="obe-unit">订购单价 <b>{unit?(row.lineAmountCents!%row.count?'约 ¥':'¥')+unit+' / 桶':'待补'}</b></span>}
        {!linked&&<Button type="button" variant="ghost" onClick={()=>{
         if(!row.purchaseId){setAmounts(amounts.filter((_,j)=>i!==j));setDraft({...draft,lines:draft.lines.filter((_,j)=>i!==j)});}
         else if(row.remove)line(i,{remove:undefined});
         else line(i,{remove:true});
        }}>{row.remove?'撤销移除':'移除明细'}</Button>}
       </div>
       {linked&&<p className="obe-lock"><LockKeyhole size={14} aria-hidden="true"/><span>{received?'已收 '+received+' 桶，酒款和容量已锁定。':'已关联来源或结算记录。'}此明细不可移除，订购数量至少为 {minCount} 桶。</span></p>}
       <div className="obe-fields">
        <label className="obe-beer">酒款<select required disabled={!!received||row.remove} value={row.beerId} onChange={e=>line(i,{beerId:e.target.value})}>
         {!source.beers.some(b=>b.id===row.beerId)&&<option value={row.beerId}>{original?.sourceItem?.beerName||'请选择酒款'}</option>}
         {source.beers.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
        </select></label>
        <label>容量（升/桶）<input disabled={!!received||row.remove} required type="number" min="0.01" max="1000" step="any" value={row.liters||''} onChange={e=>line(i,{liters:Number(e.target.value)})}/></label>
        <label>订购桶数<input disabled={row.remove} required type="number" min={minCount} max="100" value={row.count||''} onChange={e=>line(i,{count:Number(e.target.value)})}/></label>
        <label className="obe-price">本款订购总额（元）<input disabled={row.remove} type="number" inputMode="decimal" min="0.01" step=".01" max="99999999.99" placeholder="待补" value={amounts[i]??''} onChange={e=>{const value=e.target.value;setAmounts(amounts.map((v,j)=>j===i?value:v));line(i,{lineAmountCents:value===''?null:Math.round(Number(value)*100)});}}/></label>
       </div>
      </div>;
     })}
     <Button type="button" variant="outline" disabled={!source.beers.length||draft.lines.length>=20} onClick={()=>{setAmounts([...amounts,'']);setDraft({...draft,lines:[...draft.lines,{purchaseId:'',beerId:'',liters:20,count:1,lineAmountCents:null}]});}}><Plus aria-hidden="true"/>添加酒款</Button>
    </fieldset>}
    {source&&<div className="obe-history"><h3>底单更正记录（{source.history.length}）</h3>
     {source.history.map((event,i)=><details key={i}><summary>{new Date(event.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})} · {event.actorName}</summary>
      {(['before','after'] as const).map(side=><div key={side}><strong>{side==='before'?'更正前':'更正后'}</strong>{event.changes[side].map(row=><p key={row.purchaseId}>{row.supplierName} · {row.beerName} · {row.liters} L × {row.count} 桶 · 订购金额 {money(row.lineAmountCents)} · 已取消 {row.cancelled} · {row.orderDate} · 预计 {row.expectedArrival||'待补'} · {row.orderNote}</p>)}</div>)}
     </details>)}
    </div>}
   </div>
   <div className="obe-foot">
    {error&&<p role="alert">{error}</p>}
    {draft&&<div className="obe-total" aria-live="polite"><span>订购合计 <b>{money(total)}</b></span><small>{active.length} 条明细 · {barrels} 桶</small></div>}
    <Button type="button" variant="outline" disabled={saving} onClick={cancel}>取消</Button>
    {draft?<Button type="submit" disabled={disabled||saving||!dirty}>{saving?'保存中…':'保存更正'}</Button>:error&&<Button type="button" onClick={()=>{setError('');retry(n=>n+1);}}>重新读取</Button>}
   </div>
  </form>
 </dialog>;
}
