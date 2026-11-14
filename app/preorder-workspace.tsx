'use client';

import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {dayOf,type Store} from '@/lib/domain';
import {can,type Permission} from '@/lib/permissions';
import {arrivalRangeLabel,type PurchaseOrderGroup,type PurchaseOrderLine} from '@/lib/purchase-orders';
import type {PendingReservation} from '@/lib/purchase-orders-db';
import InvoiceWorkbench from './preorder-invoice-workbench';
import ArrivalField from './preorder-arrival-field';
import {useUnsavedChanges} from './use-unsaved-changes';
import './preorder.css';
import pending from './pending-reservations.module.css';

type Line=PurchaseOrderLine&{orderId:string;number:string};
type Props={state:Store;me:{id:string;permissions:Permission[]};revision:number;mode:'calendar'|'orders';disabled?:boolean};
type Slice=Line['calendar'][number]&{line:Line};
type Read={revision:number;orders:PurchaseOrderGroup[];pendingReservations:PendingReservation[]};
const cash=(cents:number|null|undefined)=>cents==null?'待核对':'¥'+(cents/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const arrival=(date:string)=>date?(date.length===7?date+' · 日期待定':date):'预计时间待补';
function orderBeerNames(order:PurchaseOrderGroup){
 return [...new Set(order.lines.map(line=>line.beerName))].join('、');
}
function sum(rows:{estimateCents:number|null}[]){
 const known=rows.reduce((total,row)=>total+(row.estimateCents??0),0),unknown=rows.filter(r=>r.estimateCents===null).length;
 return !unknown?cash(known):rows.length===unknown?'金额待核对':cash(known)+' + '+unknown+' 笔待核对';
}
function depositRows(parts:Slice[]){
 return [...new Map(parts.filter(s=>Number(s.line.paidCents)>0&&s.line.settled===0&&s.line.actualBalanceCents!==null).map(s=>[s.line.purchaseId,s.line])).values()];
}
function shiftMonth(month: string, delta: number) {
 const [year, monthNumber] = month.split('-').map(Number);
 const index = year * 12 + monthNumber - 1 + delta;
 if (index < 12 || index >= 10000 * 12) return null;
 return String(Math.floor(index / 12)).padStart(4, '0') + '-' + String(index % 12 + 1).padStart(2, '0');
}

function MonthOverview({year, parts, openMonth}: {year: string; parts: Slice[]; openMonth: (month: string) => void}) {
 const months = Array.from({length: 12}, () => [] as Slice[]);
 for (const part of parts) months[Number(part.date.slice(5, 7)) - 1].push(part);
 return (
   <div className="preorder-month-grid" role="group" aria-label="月份汇总">
     {months.map((rows, index) => {
       const number = index + 1;
       const month = year + '-' + String(number).padStart(2, '0');
       const beers = new Set(rows.map(row => row.line.beerId || row.line.purchaseId)).size;
       const kegs = rows.reduce((total, row) => total + row.remaining, 0);
       const quantity = beers + ' 款 · 待到货 ' + kegs + ' 桶';
       const amount = sum(rows);
       return (
         <button key={month} type="button" className={rows.length ? 'has-orders' : undefined}
           aria-label={year + '年' + number + '月，' + (rows.length ? quantity + '，预计待付 ' + amount : '无待办')}
           onClick={() => openMonth(month)}>
           <b>{number}月</b>
           {rows.length ? <><small>{quantity}</small><span>预计待付 {amount}</span></> : <small>无待办</small>}
         </button>
       );
     })}
   </div>
 );
}
const approvalLabel:Record<string,string>={draft:'待核对',matched:'已核对',submitting:'提交中',unknown:'待查询',submitted:'审批中',approved:'审批通过',failed:'提交失败',rejected:'已拒绝',canceled:'已撤销'};
const changeLabel={reschedule:'预计到货改期',cancel:'取消',payment:'实际付款'};

function PendingReservations({rows, canViewCatalog}: {rows: PendingReservation[]; canViewCatalog: boolean}) {
  if (!rows.length) return null;
  const kegs = rows.reduce((total, item) => total + item.quantity, 0);

  return (
    <details id="pending-reservations" className={pending.panel} open>
      <summary className={pending.summary}>
        <span>资料待补订购</span>
        <span className={pending.count}>{rows.length} 款 · {kegs} 桶</span>
      </summary>
      <p className={pending.hint}>按原表核对缺项，补成正式订购单后计入到货与待付款汇总。</p>
      <table className={pending.table} role="table" aria-label="资料待补订购明细">
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col">酒款</th><th scope="col">桶数</th><th scope="col">供应商</th>
            <th scope="col">预计到货</th><th scope="col">核对备注</th>
            {canViewCatalog && <th scope="col">工作表</th>}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map(item => {
            const name = item.beerName || '酒名待补';
            const eta = item.expectedArrival ? arrival(item.expectedArrival) : arrivalRangeLabel(item.arrivalRange);
            return (
              <tr key={item.id} role="row">
                <th scope="row" className={pending.name}>{name}</th>
                <td className={pending.quantity}><span>{item.quantity} 桶</span></td>
                <td className={pending.supplier}>
                  <span aria-hidden="true" className={pending.mobileLabel}>供应商</span>
                  {item.supplierName || <span className={pending.missing}>待补</span>}
                </td>
                <td className={pending.eta}>
                  <span aria-hidden="true" className={pending.mobileLabel}>预计到货</span>
                  <div>{eta || <span className={pending.missing}>待补</span>}
                    {item.arrivalNote && <small className={pending.source}>原表备注 · {item.arrivalNote}</small>}
                  </div>
                </td>
                <td className={pending.note}>
                  <span aria-hidden="true" className={pending.mobileLabel}>核对备注</span>
                  {item.orderNote || '无备注'}
                </td>
                {canViewCatalog && <td className={pending.action}>
                  <a href={'/catalog?catalogRow=' + encodeURIComponent(item.id)} aria-label={'查看工作表：' + name}>
                    查看工作表<span aria-hidden="true">→</span>
                  </a>
                </td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </details>
  );
}

function PlanChange({line,revision,onDone}:{line:Line;revision:number;onDone:()=>void}){
 const [action,setAction]=useState<''|'reschedule'|'cancel'>(''),[date,setDate]=useState(''),[count,setCount]=useState(''),[reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[unknown,setUnknown]=useState(false);
 const pending=useRef<{key:string;body:string}|null>(null),working=useRef(false);
 useUnsavedChanges(!!action&&!!(date||count||reason),busy||unknown,'订购变更');
 async function save(){if(working.current)return;working.current=true;setBusy(true);setError('');
   try{if(!pending.current)pending.current={key:crypto.randomUUID(),body:JSON.stringify({action,purchaseId:line.purchaseId,revision,reason,...(action==='cancel'?{count:+count}:{expectedArrival:date})})};
     const {key,body}=pending.current,res=await fetch('/api/procurement/orders',{method:'PATCH',headers:{'Content-Type':'application/json','Idempotency-Key':key},body});const data=await res.json();
     if(!res.ok){if(res.status<500&&!data.outcomeUnknown&&!unknown)pending.current=null;throw Error(data.message||'保存失败');}
     pending.current=null;setUnknown(false);setAction('');setReason('');setDate('');setCount('');onDone();
   }catch(e){setUnknown(!!pending.current);setError((e as Error).message);}finally{working.current=false;setBusy(false);}
 }
 if(!action)return <div className="supplier-actions"><Button variant="outline" onClick={()=>setAction('reschedule')}>调整预计到货</Button><Button variant="outline" onClick={()=>setAction('cancel')}>取消未到明细或桶数</Button></div>;
 return <form className="preorder-change" onSubmit={e=>{e.preventDefault();void save();}}><fieldset disabled={busy||unknown}><legend>{action==='reschedule'?'调整未到货部分的日期':'取消未到桶数'}</legend>
   {action==='cancel'?<label>本次取消桶数<Input required type="number" min="1" max={line.remaining} step="1" value={count} onChange={e=>setCount(e.target.value)}/></label>:<ArrivalField label="新的预计到货时间" value={date} onChange={setDate}/>}
   <label>变更原因<Input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label></fieldset>
   {error&&<p role="alert">{error}</p>}<div className="supplier-actions"><Button disabled={busy||!reason.trim()||action==='reschedule'&&!date}>{unknown?'重试同一变更':'确认变更'}</Button>
   {!unknown&&<Button type="button" variant="ghost" disabled={busy} onClick={()=>{setAction('');setError('');setReason('');setDate('');setCount('');}}>放弃变更</Button>}</div></form>;
}

export default function PreorderWorkspace({state,me,revision,mode,disabled=false}:Props){
 const [read,setRead]=useState<Read|null>(null),[error,setError]=useState(''),[counter,refresh]=useState(0);
 const [month,setMonth]=useState(()=>dayOf(new Date().toISOString()).slice(0,7)),[day,setDay]=useState(''),[supplier,setSupplier]=useState(''),[filter,setFilter]=useState('all');
 const [calendarUnit, setCalendarUnit] = useState<'day' | 'month'>('day');
 const dayViewButton = useRef<HTMLButtonElement>(null);
 const [view,setView]=useState<'orders'|'suppliers'>('orders'),[selected,setSelected]=useState<string[]>([]),[invoice,setInvoice]=useState<string[]|null>(null),[order,setOrder]=useState(''),[focus,setFocus]=useState('');
 const today=dayOf(new Date().toISOString()),calendar=mode==='calendar';
 useEffect(()=>{const readLocation=()=>{const query=new URLSearchParams(location.search);setOrder(query.get('bookingOrder')||'');setFocus(query.get('bookingLine')||'');};readLocation();window.addEventListener('popstate',readLocation);return()=>window.removeEventListener('popstate',readLocation);},[]);
 useEffect(()=>{const update=()=>refresh(n=>n+1);window.addEventListener('taproom:refresh',update);return()=>window.removeEventListener('taproom:refresh',update);},[]);
 useEffect(()=>{const abort=new AbortController();setError('');
   fetch('/api/procurement/orders',{cache:'no-store',signal:abort.signal}).then(async res=>{const data=await res.json();if(!res.ok)throw Error(data.message||'订购记录读取失败');if(!abort.signal.aborted)setRead(data);}).catch(e=>{if(!abort.signal.aborted){setError(e.message);setRead(null);}});
   return()=>abort.abort();
 },[revision,counter,me.id]);
 const groups=read?.orders||[],lines:Line[]=groups.flatMap(g=>g.lines.map(l=>({...l,orderId:g.id,number:g.number})));
 const selectedLines=lines.filter(l=>selected.includes(l.purchaseId)&&!l.complete&&l.ordered-l.cancelled>l.settled);
 const selectedSupplier=selectedLines[0]?.supplierId;
 const canPay=can(me,'purchase.pay'),canEdit=can(me,'purchase.edit'),canReceive=can(me,'purchase.receive')&&can(me,'inventory.receive');
 const supplierOptions=[...new Map(lines.filter(l=>l.supplierId).map(l=>[l.supplierId,l.supplierName])).entries()].sort((a,b)=>a[1].localeCompare(b[1],'zh-CN'));
 const supplierId=supplier||supplierOptions[0]?.[0]||'',supplierLines=lines.filter(l=>l.supplierId===supplierId);
 const selectedGroup=groups.find(g=>g.id===order);
 const slices:Slice[]=lines.flatMap(line=>line.calendar.map(s=>({...s,line}))),inMonth=slices.filter(s=>s.date.startsWith(month)),undated=inMonth.filter(s=>s.date===month);
 const overdue=slices.filter(s=>s.date&&(s.date.length===7?s.date<today.slice(0,7):s.date<today)),unplanned=slices.filter(s=>!s.date);
 const refreshAll=()=>window.dispatchEvent(new Event('taproom:refresh'));
 const resetSelection=()=>{setSelected([]);setInvoice(null);};
 function openOrder(id:string,lineId=''){if(!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))return;
   const url=new URL(location.href);if(id){url.searchParams.set('bookingOrder',id);url.searchParams.set('bookingLine',lineId);}else{url.searchParams.delete('bookingOrder');url.searchParams.delete('bookingLine');}
   history.replaceState(history.state,'',url.pathname+url.search);setOrder(id);setFocus(lineId);if(id)setTimeout(()=>document.getElementById('booking-original')?.scrollIntoView({block:'start'}),0);
 }
 function choose(line:Line){setSelected(prev=>prev.includes(line.purchaseId)?prev.filter(id=>id!==line.purchaseId):[...prev,line.purchaseId]);}
 function row(line:Line,original=false,period?:{remaining:number;estimateCents:number|null}){const isDue=line.ordered-line.cancelled>line.settled,marked=selectedLines.some(r=>r.purchaseId===line.purchaseId);
   const orderReference=/数据表第\s*\d+\s*行$/.test(line.number)?'':line.number;
   return <article className={'preorder-line'+(original&&focus===line.purchaseId?' is-focused':'')} key={line.purchaseId} data-booking-line={line.purchaseId}>
     <header><div><strong>{line.beerName}</strong> <small>{line.liters} L / 桶</small></div>
     {canPay&&isDue&&<label className="preorder-check"><input type="checkbox" aria-label={'选择 '+(orderReference?orderReference+' ':'')+line.beerName+' 明细 '+line.lineId} checked={marked} disabled={disabled||!!invoice||!!selectedSupplier&&selectedSupplier!==line.supplierId} onChange={()=>choose(line)}/>选入付款单</label>}</header>
     <p>{line.supplierName||'供应商待核对'}{orderReference&&' · '+orderReference} · 订购日 {line.orderDate||'原表未提供'}</p>
     {period&&<p className="info-box">本期到货 {period.remaining} 桶 · 本期预计待付 {cash(period.estimateCents)}</p>}
     <dl><div><dt>订购 / 实收 / 取消</dt><dd>{line.ordered} / {line.received} / {line.cancelled} 桶</dd></div><div><dt>预计到货</dt><dd>{arrival(line.expectedArrival)}</dd></div>
     <div><dt>标签单价 / 折后单价</dt><dd>{line.labelPrice?'¥'+line.labelPrice:'待补'} / {line.purchaseCost?'¥'+line.purchaseCost:'待核对'}</dd></div>
     <div><dt>整行原始预估 / 整行预计待付</dt><dd>{cash(line.originalEstimateCents)} / {cash(line.estimateCents)}</dd></div>
     <div><dt>实际已付 / 结清桶数</dt><dd>{line.sourcePaidAmountUnknown?'源表已付，实付金额待核对':cash(line.paidCents)} / {line.settled} 桶</dd></div>
     {line.labelPrice&&line.paidCents!==null&&line.settled>0&&line.settled===line.ordered-line.cancelled&&<div><dt>结清差额（标签价 − 实付）</dt><dd>{cash(Math.round(Number(line.labelPrice)*100)*line.settled-line.paidCents)}</dd></div>}<div><dt>单据实际余额（整行）</dt><dd>{line.checkedAmountCents==null?'无已核对单据':cash(line.actualBalanceCents)}</dd></div><div><dt>付款审批</dt><dd>{line.approvals.map(a=>approvalLabel[a.status]||a.status).join('、')||'暂无申请'}</dd></div></dl>
     {original&&<><p>首次预计 {arrival(line.originalArrival)} · 录入人 {line.createdBy} · 录入时间 {new Date(line.createdAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</p>{line.orderNote&&<p>订购备注 {line.orderNote}</p>}
     {line.history.length>0&&<details><summary>变更与实付记录（{line.history.length}）</summary><ul>{line.history.map((h,i)=><li key={i}>{new Date(h.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})} · {h.by} · {changeLabel[h.kind]} {h.quantity} 桶 {h.from&&arrival(h.from)+' → '+arrival(h.to||'')} {h.amountCents!==undefined&&cash(h.amountCents)} {h.reason}</li>)}</ul></details>}
     {line.planned&&canEdit&&line.remaining>0&&!disabled&&<PlanChange line={line} revision={read!.revision} onDone={refreshAll}/>}</>}
     <div className="supplier-actions">{!original&&<Button variant="outline" disabled={disabled} onClick={()=>openOrder(line.orderId,line.purchaseId)}>查看原订购单</Button>}{original&&canReceive&&line.remaining>0&&<a href={'/orders?receivePurchaseId='+encodeURIComponent(line.purchaseId)}>到店收货</a>}{original&&canPay&&<Button variant="outline" disabled={disabled} onClick={()=>setInvoice([line.purchaseId])}>{isDue?'上传付款单 / 办理付款':'查看单据与实付'}</Button>}{original&&<a href={'/orders?purchaseId='+encodeURIComponent(line.purchaseId)+'#purchase-detail-'+encodeURIComponent(line.purchaseId)}>收货及原始凭证</a>}</div>
   </article>;
 }
 function bySupplier(parts:Slice[]){const suppliers=[...new Set(parts.map(s=>s.line.supplierId))];
   return suppliers.map(id=><section key={id} className="preorder-group"><h4>{parts.find(s=>s.line.supplierId===id)?.line.supplierName||'供应商待补'}</h4>{[...new Map(parts.filter(s=>s.line.supplierId===id).map(s=>[s.line.purchaseId,s.line])).values()].map(l=>{const due=parts.filter(s=>s.line.purchaseId===l.purchaseId);return row(l,false,{remaining:due.reduce((n,s)=>n+s.remaining,0),estimateCents:due.some(s=>s.estimateCents===null)?null:due.reduce((n,s)=>n+(s.estimateCents||0),0)});})}</section>);
 }
 const year = month.slice(0, 4);
 const monthly = calendarUnit === 'month';
 const period = monthly ? slices.filter(part => part.date.startsWith(year + '-')) : inMonth;
 const deposits = depositRows(period);
 const previous = shiftMonth(month, monthly ? -12 : -1);
 const next = shiftMonth(month, monthly ? 12 : 1);
 function selectMonth(value: string) {
   setMonth(value);
   setDay('');
 }
 function openMonth(value: string) {
   selectMonth(value);
   setCalendarUnit('day');
   dayViewButton.current?.focus();
 }
 const lastDay = new Date(month + '-01T00:00:00Z');
 const startDay = lastDay.getUTCDay();
 lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
 const numDays = lastDay.getUTCDate();
 return <section className="preorder-workspace" aria-label={calendar?'订购日历':'订购记录与供应商看板'}>
   {error&&<p role="alert" className="error-box">{error} <Button variant="outline" onClick={()=>refresh(n=>n+1)}>重新读取</Button></p>}
   {!read&&!error&&<p role="status">正在读取订购明细…</p>}
   {read&&<>{calendar?<><div className="preorder-toolbar"><div><small>{monthly ? '全年预计待付' : '本月预计待付'} · 标签价</small><h2>{sum(period)}</h2>{deposits.length>0&&<details><summary>含订金的明细 · 单据实际余额</summary><ul>{deposits.map(l=><li key={l.purchaseId}>{l.number} · {l.beerName} · 整行余额 {cash(l.actualBalanceCents)}</li>)}</ul><small>实际余额按订购明细列示，预计待付按标签价单独汇总。</small></details>}</div>
   <div className="preorder-calendar-controls">
     <div className="preorder-calendar-switch" role="group" aria-label="日历视图">
       <button type="button" ref={dayViewButton} aria-pressed={!monthly} onClick={() => setCalendarUnit('day')}>按日</button>
       <button type="button" aria-pressed={monthly} onClick={() => setCalendarUnit('month')}>按月</button>
     </div>
     <div className="preorder-month-controls" role="group" aria-label={monthly ? '年份导航' : '月份导航'}>
       <button type="button" aria-label={monthly ? '上一年' : '上个月'} disabled={!previous} onClick={() => previous && selectMonth(previous)}>‹</button>
       {monthly ? <strong className="preorder-year" aria-live="polite">{year}年</strong> :
         <Input type="month" aria-label="查看月份" min="0001-01" max="9999-12" value={month}
           onChange={e => { if (e.target.value && e.target.validity.valid) selectMonth(e.target.value); }}/>}
       <button type="button" aria-label={monthly ? '下一年' : '下个月'} disabled={!next} onClick={() => next && selectMonth(next)}>›</button>
     </div>
   </div></div>
   {monthly ? <MonthOverview year={year} parts={period} openMonth={openMonth}/> : <>
   <div className="preorder-grid" aria-label="月历">{['一','二','三','四','五','六','日'].map(w=><b key={w}>{w}</b>)}{Array.from({length:(startDay+6)%7},(_,i)=><i key={'x'+i}/>)}{Array.from({length:numDays},(_,i)=>{
     const date=month+'-'+String(i+1).padStart(2,'0'),parts=inMonth.filter(s=>s.date===date),kegs=parts.reduce((n,s)=>n+s.remaining,0);
     return <button key={date} className={(date===day?'active ':'')+(parts.length?'has-orders':'')} aria-label={date+' '+(parts.length?sum(parts):'无待办')} aria-pressed={day===date} onClick={()=>setDay(date)}><b>{i+1}</b>{!!parts.length&&<><small>{new Set(parts.map(s=>s.line.beerId||s.line.purchaseId)).size}款 · {kegs}桶</small><span>{sum(parts)}</span>{depositRows(parts).length>0&&<small>含订金 · 点开查余额</small>}</>}</button>;
   })}</div>
   {day&&<section><h3>{day} 到货与待付</h3>{bySupplier(inMonth.filter(s=>s.date===day))}{!inMonth.some(s=>s.date===day)&&<p>当天没有待办。</p>}</section>}
   <details open={undated.length>0||undefined}><summary>本月日期待定 · {undated.length} 条 · {sum(undated)}</summary>{bySupplier(undated)}</details></>}
   <details><summary>待跟进 · {new Set(overdue.map(s=>s.line.purchaseId)).size} 条</summary>{bySupplier(overdue)}{!overdue.length&&<p>没有逾期待办。</p>}</details>
   {!!unplanned.length&&<details><summary>预计到货时间待补 · {unplanned.length} 条</summary>{bySupplier(unplanned)}</details>}</>:
   <><div className="preorder-toolbar"><h2>订购记录</h2><div className="supplier-actions">{(['orders','suppliers'] as const).map(v=><Button key={v} variant={v===view?'default':'outline'} aria-pressed={v===view} disabled={disabled||!!invoice} onClick={()=>{setView(v);resetSelection();}}>{v==='orders'?'按订购单查看':'按供应商查看'}</Button>)}</div></div>
   {view==='orders'?<>{!groups.length&&<p>暂无订购记录。</p>}<div className="preorder-orders">{[...groups].reverse().map(g=><button key={g.id} disabled={disabled} onClick={()=>openOrder(g.id)}><strong>{orderBeerNames(g)}</strong><span>{g.lines[0]?.supplierName} · 订购日 {g.lines[0]?.orderDate||'原表未提供'}</span><span>{g.lines.length} 条明细 · {g.lines.every(l=>l.complete)?'已完成':'待办中'} · 预计待付 {sum(g.lines)}</span></button>)}</div></>:
   <><label>选择供应商<select disabled={disabled} value={supplierId} onChange={e=>{setSupplier(e.target.value);resetSelection();}}>{supplierOptions.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
   <p className="info-box">待到货 {supplierLines.reduce((n,l)=>n+l.remaining,0)} 桶 · 预计待付 {sum(supplierLines)}</p>
   <label>筛选明细<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">全部</option><option value="receive">待到货</option><option value="pay">待付款</option></select></label>
   {supplierLines.filter(l=>filter==='all'||(filter==='receive'?l.remaining>0:l.ordered-l.cancelled>l.settled)).map(l=>row(l))}{!supplierLines.length&&<p>该供应商暂无订购。</p>}</>}</>}
   <PendingReservations rows={read.pendingReservations||[]} canViewCatalog={can(me,'catalog.view')}/>
   {selectedGroup&&<section id="booking-original" className="preorder-original"><div className="preorder-toolbar"><h3>原订购单 · {orderBeerNames(selectedGroup)}</h3><Button variant="ghost" disabled={disabled} onClick={()=>openOrder('')}>关闭原单</Button></div>{lines.filter(l=>l.orderId===selectedGroup.id).map(l=>row(l,true))}</section>}
   {selectedLines.length>0&&<div className="preorder-selection" role="region" aria-label="已选待付款明细"><strong>{selectedLines[0].supplierName} · 已选 {selectedLines.length} 条</strong><div className="supplier-actions"><Button disabled={disabled||!!invoice} onClick={()=>setInvoice(selectedLines.map(l=>l.purchaseId))}>上传付款单并核对</Button><Button variant="ghost" disabled={!!invoice} onClick={resetSelection}>清空选择</Button></div></div>}
   {invoice&&<InvoiceWorkbench state={state} me={me} purchaseIds={invoice} orders={groups} onClose={()=>setInvoice(null)} onSaved={refreshAll}/>}</>}
 </section>;
}
