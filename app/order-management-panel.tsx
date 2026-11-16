'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import type {ManagedPurchaseOrder as ManagedOrder,OrderManagementResponse as Workspace} from '@/lib/order-management';
import {useUnsavedChanges,confirmDiscardChanges} from './use-unsaved-changes';
import './order-management.css';

type Operation={key:string;body:string;action:'delete'|'restore';orderId:string};
type Props={initialOrderId?:string;initialPurchaseId?:string;onClose:()=>void};
const endpoint='/api/procurement/order-management';
const dateLabel=(value:string|undefined)=>{if(!value)return '未记录';const date=new Date(value);return Number.isNaN(date.getTime())?'未记录':date.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});};
const day=(value:string)=>{const date=new Date(value);if(Number.isNaN(date.getTime()))return '';return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);};
function validWorkspace(value:unknown):value is Workspace {
 const data=value as Workspace;
 return Number.isSafeInteger(data?.revision)&&Array.isArray(data?.orders)&&Array.isArray(data?.trash)&&[...data.orders,...data.trash].every(order=>typeof order.id==='string'&&typeof order.number==='string'&&Array.isArray(order.lines)&&Array.isArray(order.purchaseIds)&&Array.isArray(order.supplierNames)&&Array.isArray(order.blockers));
}

export default function OrderManagementPanel({initialOrderId='',initialPurchaseId='',onClose}:Props){
 const dialog=useRef<HTMLDialogElement>(null),confirmation=useRef<HTMLElement>(null),working=useRef(false),mounted=useRef(true),readTicket=useRef(0),pending=useRef<Operation|null>(null);
 const [data,setData]=useState<Workspace|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState(''),[denied,setDenied]=useState(false);
 const [tab,setTab]=useState<'orders'|'trash'>('orders'),[query,setQuery]=useState(''),[supplier,setSupplier]=useState(''),[from,setFrom]=useState(''),[until,setUntil]=useState('');
 const [focused,setFocused]=useState(!!(initialOrderId||initialPurchaseId));
 const [selected,setSelected]=useState<{order:ManagedOrder;action:'delete'|'restore'}|null>(null),[reason,setReason]=useState(''),[agreed,setAgreed]=useState(false),[busy,setBusy]=useState(false),[unknown,setUnknown]=useState(false);
 const dirty=!!selected&&!!reason.trim();
 useUnsavedChanges(dirty,busy||unknown,'订单管理');
 const read=useCallback(async()=>{
  const ticket=++readTicket.current;setLoading(true);
  try{
   const response=await fetch(endpoint,{cache:'no-store',signal:AbortSignal.timeout(30000)}),body=await response.json();
   if(!mounted.current||ticket!==readTicket.current)return;
   if(!response.ok){if(response.status===401||response.status===403){setDenied(true);setData(null);setSelected(null);setReason('');setAgreed(false);}throw Error(body.message||'订单管理暂时无法读取');}
   if(!validWorkspace(body))throw Error('订单管理回执不完整，请重新读取');
   setData(body);setDenied(false);
   setSelected(previous=>{if(!previous)return null;const latest=body[previous.action==='delete'?'orders':'trash'].find(order=>order.id===previous.order.id);return latest?{...previous,order:latest}:previous;});
  }catch(e){if(mounted.current&&ticket===readTicket.current)setError(e instanceof Error?e.message:'读取失败，请重试');}
  finally{if(mounted.current&&ticket===readTicket.current)setLoading(false);}
 },[]);
 useEffect(()=>{
  mounted.current=true;dialog.current?.showModal();void read();
  return()=>{mounted.current=false;readTicket.current++;dialog.current?.close();};
 },[read]);
 useEffect(()=>{if(selected){confirmation.current?.scrollIntoView({block:'start'});confirmation.current?.focus({preventScroll:true});}},[selected?.order.id,selected?.action]);
 function close(){if(working.current)return;if(unknown){if(!window.confirm('本次操作结果尚未确认。关闭后请重新进入订单管理，核对原订单与回收站；不要重新创建相同订单。确认关闭？'))return;}else if(dirty&&!confirmDiscardChanges('订单管理'))return;onClose();}
 function resetSelection(){if(working.current||unknown||dirty&&!confirmDiscardChanges('订单管理'))return false;setSelected(null);setReason('');setAgreed(false);pending.current=null;setError('');return true;}
 function choose(order:ManagedOrder,action:'delete'|'restore'){if(!resetSelection())return;setNotice('');setSelected({order,action});}
 function clearFilters(){setQuery('');setSupplier('');setFrom('');setUntil('');setFocused(false);}
 async function submit(){
  if(working.current||!data||!selected||denied)return;
  if(!pending.current&&(!agreed||!reason.trim()||selected.order.blockers.length))return;
  if(!pending.current)pending.current={key:crypto.randomUUID(),body:JSON.stringify({action:selected.action,orderId:selected.order.id,revision:data.revision,reason:reason.trim(),confirmed:true}),action:selected.action,orderId:selected.order.id};
  const operation=pending.current;working.current=true;setBusy(true);setError('');setNotice('');readTicket.current++;
  let outcomeUnknown=true;
  try{
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':operation.key},body:operation.body,signal:AbortSignal.timeout(30000)}),body=await response.json();
   if(!mounted.current)return;
   if(!response.ok){
    outcomeUnknown=response.status>=500||body.outcomeUnknown===true||body.committed===true;
    if(!outcomeUnknown){pending.current=null;setUnknown(false);setAgreed(false);if(response.status===401||response.status===403){setDenied(true);setData(null);setSelected(null);setReason('');setAgreed(false);}else await read();}
    throw Error(body.message||'操作未完成，请核对订单后重试');
   }
   if(!Number.isSafeInteger(body.revision)||body.result?.orderId!==operation.orderId)throw Error('未取得完整保存回执，请核对并重试本次操作');
   pending.current=null;setUnknown(false);setSelected(null);setReason('');setAgreed(false);
   setNotice(body.result.message||(operation.action==='delete'?'订单已移入回收站':'订单已恢复'));setFocused(false);
   window.dispatchEvent(new Event('taproom:refresh'));
   await read();
  }catch(e){if(mounted.current){setUnknown(outcomeUnknown&&!!pending.current);setError(e instanceof Error?e.message:'操作结果待确认，请核对并重试本次操作');}}
  finally{working.current=false;if(mounted.current)setBusy(false);}
 }
 const rows=data?.[tab]||[],suppliers=[...new Set(rows.flatMap(order=>order.supplierNames))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
 const badRange=!!from&&!!until&&from>until,needle=query.trim().toLocaleLowerCase('zh-CN');
 const visible=badRange?[]:rows.filter(order=>{
  if(focused&&!(initialOrderId?order.id===initialOrderId:order.purchaseIds.includes(initialPurchaseId)))return false;
  const date=day(order.createdAt);
  return (!supplier||order.supplierNames.includes(supplier))&&(!from||!!date&&date>=from)&&(!until||!!date&&date<=until)&&(!needle||[order.number,order.id,...order.purchaseIds,...order.supplierNames,...order.lines.map(line=>line.beerName)].join(' ').toLocaleLowerCase('zh-CN').includes(needle));
 });
 const selectedExists=!!selected&&!!data?.[selected.action==='delete'?'orders':'trash'].some(order=>order.id===selected.order.id);
 const locked=busy||unknown;
 return <dialog ref={dialog} className="order-management-dialog" aria-labelledby="order-management-title" onCancel={event=>{event.preventDefault();close();}}>
  <header className="order-management-header"><div><p className="eyebrow">PURCHASE ORDERS</p><h2 id="order-management-title">订单管理</h2><p>核对整张订购单，删除误建订单或恢复回收站中的订单。</p></div><Button type="button" variant="outline" disabled={busy} onClick={close}>关闭管理</Button></header>
  <div className="order-management-scroll">
   <p className="order-management-explanation">删除后，订单移入回收站，不再计入待到货、待付款和订购日历。酒款与供应商主档保留。已有收货、付款、审批等关联记录的订单，请回原单处理。</p>
   {notice&&<p className="order-management-notice" role="status">{notice}</p>}
   {error&&<div className="order-management-error" role="alert"><p>{error}</p>{!locked&&<Button variant="outline" disabled={loading} onClick={()=>{setError('');setAgreed(false);void read();}}>重新读取订单</Button>}</div>}
   {!denied&&<>
    <div className="order-management-toolbar"><div className="order-management-tabs" role="group" aria-label="订单范围">
     <Button variant={tab==='orders'?'default':'outline'} aria-pressed={tab==='orders'} disabled={locked} onClick={()=>{if(resetSelection()){setTab('orders');clearFilters();}}}>全部订单{data?' · '+data.orders.length:''}</Button>
     <Button variant={tab==='trash'?'default':'outline'} aria-pressed={tab==='trash'} disabled={locked} onClick={()=>{if(resetSelection()){setTab('trash');clearFilters();}}}>回收站{data?' · '+data.trash.length:''}</Button>
    </div><Button variant="ghost" disabled={loading||locked} onClick={()=>{setError('');setAgreed(false);void read();}}>刷新</Button></div>
    {selected&&<section ref={confirmation} tabIndex={-1} className="order-management-confirm" aria-label={selected.action==='delete'?'确认删除订单':'确认恢复订单'}>
     <div className="order-management-confirm-summary"><h3>{selected.action==='delete'?'删除订单':'恢复订单'} · {selected.order.number}</h3>
     <p>{selected.order.supplierNames.join('、')||'供应商待核对'} · {selected.order.lines.length} 条酒款明细 · {selected.order.lines.reduce((total,line)=>total+line.ordered,0)} 桶</p>
     <p>{selected.action==='delete'?'将整张订单移入回收站；不删除酒款和供应商主档，不改变实物库存。':'恢复后沿用原订单号和明细 ID，重新进入订购、到货及资金预估。不会重复生成酒桶。'}</p>
     {!selectedExists&&<p role="alert">订单状态已经变化，请取消本次确认并核对最新列表。</p>}
     {!!selected.order.blockers.length&&<ul className="order-management-blockers">{selected.order.blockers.map((blocker,index)=><li key={index}>{blocker}</li>)}</ul>}
     </div><form onSubmit={event=>{event.preventDefault();void submit();}}>
      <fieldset disabled={locked}><label>{selected.action==='delete'?'删除原因':'恢复原因'}<textarea aria-label={selected.action==='delete'?'删除原因':'恢复原因'} required maxLength={500} rows={2} value={reason} placeholder={selected.action==='delete'?'例如：重复登记，保留正确的原订单':'填写恢复原因，便于后续核对'} onChange={event=>{setReason(event.target.value);setAgreed(false);}}/></label>
       <label className="order-management-agreement"><input type="checkbox" checked={agreed} onChange={event=>setAgreed(event.target.checked)}/><span>我已核对订单及全部明细，确认{selected.action==='delete'?'移入回收站':'恢复订单'}。</span></label>
      </fieldset>
      {unknown&&<p role="status">操作结果尚未确认，输入已锁定。重试会核对同一次请求，不会重复删除或恢复。也可关闭后重新进入，核对原订单与回收站。</p>}
      <div className="order-management-actions"><Button type="submit" variant={selected.action==='delete'?'destructive':'default'} disabled={busy||loading||(!unknown&&(!selectedExists||!agreed||!reason.trim()||selected.order.blockers.length>0))}>{busy?'正在提交…':unknown?'核对并重试本次操作':selected.action==='delete'?'确认移入回收站':'确认恢复订单'}</Button><Button type="button" variant="outline" disabled={locked} onClick={resetSelection}>取消</Button></div>
     </form>
    </section>}
    <fieldset className="order-management-filters" disabled={locked}>
     <label className="order-management-search">搜索订单<Input type="search" value={query} placeholder="订单号、供应商、酒款或采购明细号" onChange={event=>setQuery(event.target.value)}/></label>
     <label>供应商<select aria-label="供应商" value={supplier} onChange={event=>setSupplier(event.target.value)}><option value="">全部供应商</option>{suppliers.map(name=><option key={name} value={name}>{name}</option>)}</select></label>
     <label>创建日期从<Input type="date" value={from} max={until||undefined} onChange={event=>setFrom(event.target.value)}/></label>
     <label>创建日期至<Input type="date" value={until} min={from||undefined} onChange={event=>setUntil(event.target.value)}/></label>
     <Button type="button" variant="outline" onClick={clearFilters}>清空条件</Button>
    </fieldset>
    {badRange&&<p role="alert">开始日期不能晚于结束日期。</p>}
    {focused&&<p className="order-management-focus">正在查看指定订单。<Button variant="link" disabled={locked} onClick={()=>setFocused(false)}>查看全部订单</Button></p>}
    <p className="order-management-count" role="status">{loading?'正在读取订单…':`共 ${visible.length} 张${tab==='trash'?'已删除':''}订单`}</p>
    <div className="order-management-list" aria-busy={loading}>
     {visible.map(order=><article key={order.id} className="order-management-card">
      <div className="order-management-card-heading"><div><h3>{order.number}</h3><p>{order.supplierNames.join('、')||'供应商待核对'}</p></div><span className="pill neutral">{tab==='trash'?'已删除':order.blockers.length?'有关联业务':'可删除'}</span></div>
      <p className="order-management-meta">创建于 {dateLabel(order.createdAt)} · {order.lines.length} 条明细</p>
      <ul className="order-management-lines">{order.lines.map(line=><li key={line.purchaseId}><span>{line.beerName}</span><span>{line.liters}L × {line.ordered} 桶</span></li>)}</ul>
      {tab==='trash'?<dl className="order-management-history"><div><dt>删除时间</dt><dd>{dateLabel(order.deletedAt)}</dd></div><div><dt>操作人</dt><dd>{order.deletedBy||'未记录'}</dd></div><div><dt>删除原因</dt><dd>{order.reason||'未记录'}</dd></div></dl>:order.blockers.length>0&&<div className="order-management-blockers"><strong>需保留关联记录</strong><ul>{order.blockers.map((blocker,index)=><li key={index}>{blocker}</li>)}</ul><p>{order.lines.some(line=>line.planned)?'取消未到货桶数、核对收货及付款，请从原单继续办理。':'请从原单核对收货、付款及相关记录；此类历史订单暂不提供取消数量操作。'}</p></div>}
      <div className="order-management-actions">{tab==='orders'&&<Button asChild variant="outline" disabled={locked}><a aria-disabled={locked} href={'/orders?bookingOrder='+encodeURIComponent(order.id)+'&purchaseId='+encodeURIComponent(order.purchaseIds[0]||'')} onClick={event=>{if(locked)event.preventDefault();}}>查看原单 / 处理关联</a></Button>}<Button variant={tab==='trash'?'outline':'destructive'} disabled={locked||loading||order.blockers.length>0} onClick={()=>choose(order,tab==='trash'?'restore':'delete')}>{tab==='trash'?'恢复订单':'删除订单'}</Button></div>
     </article>)}
     {!loading&&!visible.length&&<div className="order-management-empty"><h3>{rows.length?'没有符合条件的订单':tab==='trash'?'回收站为空':'暂无订购单'}</h3><p>{rows.length?'调整搜索或日期条件后再试。':tab==='trash'?'删除的订单会保留在这里，可查看原因并恢复。':'新建订购单后，可在此核对与管理。'}</p>{rows.length>0&&<Button variant="outline" disabled={locked} onClick={clearFilters}>清空条件</Button>}</div>}
    </div>
   </>}
  </div>
 </dialog>;
}
