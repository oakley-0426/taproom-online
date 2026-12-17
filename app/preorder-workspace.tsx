'use client';

import {useQuickOrderReceipt} from './quick-order-receipt';
import {SourceDataButton} from './source-data-button';
import {OrderBaseEditor} from './order-base-editor';
import {canEditOrderBase} from '@/lib/order-base-edit';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {flushSync} from 'react-dom';
import {Search,X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {dayOf,type Store} from '@/lib/domain';
import {can,type Permission} from '@/lib/permissions';
import {arrivalRangeLabel,type PurchaseOrderGroup,type PurchaseOrderLine} from '@/lib/purchase-orders';
import type {PendingReservation} from '@/lib/purchase-orders-db';
import InvoiceWorkbench from './preorder-invoice-workbench';
import OrderApprovalPanel from './order-approval-panel';
import ArrivalField from './preorder-arrival-field';
import {useUnsavedChanges} from './use-unsaved-changes';
import './preorder.css';
import './orders-workspace.css';
import {purchasePaymentProgress} from '@/lib/procurement';
import pending from './pending-reservations.module.css';

type Line=PurchaseOrderLine&{orderId:string;number:string};
type Props={state:Store;me:{id:string;permissions:Permission[]};revision:number;mode:'calendar'|'orders';disabled?:boolean;onManageOrder?:(orderId:string)=>void;renderPurchaseDetails?:(purchaseId:string,closeDetails:(restoreFocus?:boolean)=>boolean)=>ReactNode;onReceive?:(purchaseId:string)=>void;onReceived?:(ids:string[])=>void};
type Slice=Line['calendar'][number]&{line:Line};
type Read={revision:number;orders:PurchaseOrderGroup[];pendingReservations:PendingReservation[]};
const cash=(cents:number|null|undefined)=>cents==null?'待核对':'¥'+(cents/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const arrival=(date:string)=>date?(date.length===7?date+' · 日期待定':date):'预计时间待补';
function DeliveryTiming({line,detail=false}:{line:PurchaseOrderLine;detail?:boolean}){
 const info=line.delivery,received=!!line.received,waiting=!!line.remaining;
 const eta=line.expectedArrival?arrival(line.expectedArrival):arrivalRangeLabel(info?.range);
 const shipping=!eta&&/^[\d年月日底中旬初左右约至\-~ ]{1,25}发货$/.test(line.orderNote)?line.orderNote:'';
 return <>
  {received&&<div><dt>实际到货</dt><dd>{info?.actual||'日期待补'}</dd></div>}
  {(!received||detail&&(waiting||eta))&&<div><dt>{shipping?'发货安排':'预计到货'}</dt>
   <dd>{eta||shipping||(waiting?'预计时间待补':'—')}
    {detail&&line.originalArrival&&line.originalArrival!==line.expectedArrival&&<small> · 首次预计 {arrival(line.originalArrival)}</small>}
   </dd></div>}
  {detail&&<div><dt>物流状态</dt><dd>{waiting?received?'部分到店':info?.transit?'在途':'已订货':received?'已到店':'已取消'}</dd></div>}
 </>;
}
function LogisticsSource({line}:{line:PurchaseOrderLine}){
 const checked=line.delivery?.checked;
 if(!checked)return null;
 return <p className="ow-logistics-source">飞书核对 · {dayOf(checked.checkedAt)} · {checked.status}
  {checked.name.trim()!==line.beerName.trim()&&<span> · 飞书酒名「{checked.name}」</span>}
 </p>;
}
function orderBeerNames(order:PurchaseOrderGroup){
 return [...new Set(order.lines.map(line=>line.beerName))].join('、');
}
function sum(rows:{estimateCents:number|null}[]){
 const known=rows.reduce((total,row)=>total+(row.estimateCents??0),0),unknown=rows.filter(r=>r.estimateCents===null).length;
 return !unknown?cash(known):rows.length===unknown?'金额待核对':cash(known)+' + '+unknown+' 笔待核对';
}
function CalendarAmount({parts}:{parts:{estimateCents:number|null}[]}){
 const full=sum(parts);
 // Retain exact cents. For values too long for a narrow day, open the day
 // to show the full total instead of truncating digits or rounding money.
 const compact=full.replaceAll(',','').replace(/\.00$/,'');
 const pending=parts.some(row=>row.estimateCents===null);
 return <span className="calendar-amount" title={full}>
   <span className="calendar-amount-full">{full}</span>
   <span className={'calendar-amount-small'+(compact.length>5?' is-wide':'')}>{pending?'待核对':compact}</span>
   <span className="calendar-amount-link">{pending?'待核对':'查金额'}</span>
 </span>;
}
function SettlementDifference({line}:{line:Line}){
 if(line.baseCorrectionCents!=null&&line.baseCorrectionCents!==0)return <div><dt>{line.baseCorrectionCents>0?'待人工决定补付':'待人工决定退款或抵扣'}</dt><dd>{cash(Math.abs(line.baseCorrectionCents))}</dd></div>;
 if(!line.purchaseCost||line.paidCents===null||line.settled<=0||line.settled!==line.ordered-line.cancelled)return null;
 const difference=Math.round(Number(line.purchaseCost)*100)*line.settled-line.paidCents;
 return difference?<div><dt>结清差额（应付减已付）</dt><dd>{cash(difference)}</dd></div>:null;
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
           aria-label={year + '年' + number + '月，' + (rows.length ? quantity + '，待付金额 ' + amount : '无待办')}
           onClick={() => openMonth(month)}>
           <b>{number}月</b>
           {rows.length ? <><small>{quantity}</small><span>待付金额 {amount}</span></> : <small>无待办</small>}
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

function CalendarPreorderWorkspace({state,me,revision,mode,disabled=false,onManageOrder}:Props){
 const [read,setRead]=useState<Read|null>(null),[error,setError]=useState(''),[counter,refresh]=useState(0);
 const [month,setMonth]=useState(()=>dayOf(new Date().toISOString()).slice(0,7)),[day,setDay]=useState(''),[supplier,setSupplier]=useState(''),[filter,setFilter]=useState('all');
 const [calendarUnit, setCalendarUnit] = useState<'day' | 'month'>('day');
 const dayViewButton = useRef<HTMLButtonElement>(null);
 const [view,setView]=useState<'orders'|'suppliers'>('orders'),[selected,setSelected]=useState<string[]>([]),[invoice,setInvoice]=useState<string[]|null>(null),[order,setOrder]=useState(''),[focus,setFocus]=useState('');
 const [approvalEntry,setApprovalEntry]=useState(false);
 const today=dayOf(new Date().toISOString()),calendar=mode==='calendar';
 useEffect(()=>{const readLocation=()=>{const query=new URLSearchParams(location.search);setOrder(query.get('bookingOrder')||'');setFocus(query.get('bookingLine')||'');setApprovalEntry(query.get('paymentApproval')==='1');};readLocation();window.addEventListener('popstate',readLocation);return()=>window.removeEventListener('popstate',readLocation);},[]);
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
   const url=new URL(location.href);if(id){url.searchParams.set('bookingOrder',id);url.searchParams.set('bookingLine',lineId);}else{url.searchParams.delete('bookingOrder');url.searchParams.delete('bookingLine');}url.searchParams.delete('paymentApproval');setApprovalEntry(false);
   history.replaceState(history.state,'',url.pathname+url.search);setOrder(id);setFocus(lineId);if(id)setTimeout(()=>document.getElementById('booking-original')?.scrollIntoView({block:'start'}),0);
 }
 function choose(line:Line){setSelected(prev=>prev.includes(line.purchaseId)?prev.filter(id=>id!==line.purchaseId):[...prev,line.purchaseId]);}
 function row(line:Line,original=false,period?:{remaining:number;estimateCents:number|null}){const isDue=line.ordered-line.cancelled>line.settled,marked=selectedLines.some(r=>r.purchaseId===line.purchaseId);
   const orderReference=/数据表第\s*\d+\s*行$/.test(line.number)?'':line.number;
   return <article className={'preorder-line'+(original&&focus===line.purchaseId?' is-focused':'')} key={line.purchaseId} data-booking-line={line.purchaseId}>
     <header><div><strong>{line.beerName}</strong> <small>{line.liters} L / 桶</small></div>
     {canPay&&isDue&&<label className="preorder-check"><input type="checkbox" aria-label={'选择 '+(orderReference?orderReference+' ':'')+line.beerName+' 明细 '+line.lineId} checked={marked} disabled={disabled||!!invoice||!!selectedSupplier&&selectedSupplier!==line.supplierId} onChange={()=>choose(line)}/>选入付款单</label>}</header>
     <p>{line.supplierName||'供应商待核对'}{orderReference&&' · '+orderReference} · 订购日 {line.orderDate||'原表未提供'}</p>
     {period&&<p className="info-box">本期到货 {period.remaining} 桶 · 本期待付金额 {cash(period.estimateCents)}</p>}
     <dl><div><dt>订购 / 实收 / 取消</dt><dd>{line.ordered} / {line.received} / {line.cancelled} 桶</dd></div><div><dt>预计到货</dt><dd>{arrival(line.expectedArrival)}</dd></div>
     <div><dt>实付价（元/桶）</dt><dd>{line.purchaseCost?'¥'+line.purchaseCost:'待核对'}</dd></div>
     <div><dt>原订金额 / 未结清桶金额</dt><dd>{cash(line.originalEstimateCents)} / {cash(line.estimateCents)}</dd></div>
     <div><dt>实际已付 / 结清桶数</dt><dd>{line.sourcePaidAmountUnknown?'源表已付，实付金额待核对':cash(line.paidCents)} / {line.settled} 桶</dd></div>
     <SettlementDifference line={line}/><div><dt>单据实际余额（整行）</dt><dd>{line.checkedAmountCents==null?'无已核对单据':cash(line.actualBalanceCents)}</dd></div><div><dt>付款审批</dt><dd>{line.approvals.map(a=>approvalLabel[a.status]||a.status).join('、')||'暂无申请'}</dd></div></dl>
     {original&&<><p>首次预计 {arrival(line.originalArrival)} · 录入人 {line.createdBy} · 录入时间 {new Date(line.createdAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</p>{line.orderNote&&<p>订购备注 {line.orderNote}</p>}
     {line.history.length>0&&<details><summary>变更与实付记录（{line.history.length}）</summary><ul>{line.history.map((h,i)=><li key={i}>{new Date(h.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})} · {h.by} · {changeLabel[h.kind]} {h.quantity} 桶 {h.from&&arrival(h.from)+' → '+arrival(h.to||'')} {h.amountCents!==undefined&&cash(h.amountCents)} {h.reason}</li>)}</ul></details>}
     {line.planned&&canEdit&&line.remaining>0&&!disabled&&<PlanChange line={line} revision={read!.revision} onDone={refreshAll}/>}</>}
     <div className="supplier-actions">{!original&&<Button variant="outline" disabled={disabled} onClick={()=>openOrder(line.orderId,line.purchaseId)}>查看原订购单</Button>}{original&&canReceive&&line.remaining>0&&<a href={'/orders?receivePurchaseId='+encodeURIComponent(line.purchaseId)}>到店收货</a>}{original&&canPay&&<Button variant="outline" disabled={disabled} onClick={()=>{if(window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))setInvoice([line.purchaseId]);}}>{isDue?'上传付款单 / 办理付款':'查看单据与实付'}</Button>}{original&&<a href={'/orders?purchaseId='+encodeURIComponent(line.purchaseId)+'#purchase-detail-'+encodeURIComponent(line.purchaseId)}>收货及原始凭证</a>}</div>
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
   {read&&<>{calendar?<><div className="preorder-toolbar"><div><small>{monthly ? '全年待付金额' : '本月待付金额'}</small><h2>{sum(period)}</h2>{deposits.length>0&&<details><summary>含订金的明细 · 单据实际余额</summary><ul>{deposits.map(l=><li key={l.purchaseId}>{l.number} · {l.beerName} · 整行余额 {cash(l.actualBalanceCents)}</li>)}</ul><small>日历按每桶实付价和未结清桶数汇总。已付订金在单据余额中扣除。</small></details>}</div>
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
     const beers=new Set(parts.map(s=>s.line.beerId||s.line.purchaseId)).size;
     const deposit=depositRows(parts).length>0;
     return <button key={date} className={(date===day?'active ':'')+(parts.length?'has-orders':'')}
       aria-label={date+' '+(parts.length?sum(parts)+' '+beers+'款 '+kegs+'桶'+(deposit?' 含订金':''):'无待办')} aria-pressed={day===date} onClick={()=>setDay(date)}>
       <b>{i+1}</b>
       {!!parts.length&&<>
         <small className="calendar-quantity"><span>{beers}款</span><span>{kegs}桶</span></small>
         <CalendarAmount parts={parts}/>
         {deposit&&<small>含订金</small>}
       </>}
     </button>;
   })}</div>
   {day&&<section><h3>{day} 到货与待付</h3>{inMonth.some(s=>s.date===day)&&<p>当日待付 {sum(inMonth.filter(s=>s.date===day))}</p>}{bySupplier(inMonth.filter(s=>s.date===day))}{!inMonth.some(s=>s.date===day)&&<p>当天没有待办。</p>}</section>}
   {undated.length>0&&<details open><summary>本月日期待定 · {undated.length} 条 · {sum(undated)}</summary>{bySupplier(undated)}</details>}</>}
   {overdue.length>0&&<details><summary>待跟进 · {new Set(overdue.map(s=>s.line.purchaseId)).size} 条</summary>{bySupplier(overdue)}</details>}
   {!!unplanned.length&&<details><summary>预计到货时间待补 · {unplanned.length} 条</summary>{bySupplier(unplanned)}</details>}</>:
   <><div className="preorder-toolbar"><h2>订购记录</h2><div className="supplier-actions">{(['orders','suppliers'] as const).map(v=><Button key={v} variant={v===view?'default':'outline'} aria-pressed={v===view} disabled={disabled||!!invoice} onClick={()=>{setView(v);resetSelection();}}>{v==='orders'?'按订购单查看':'按供应商查看'}</Button>)}</div></div>
   {view==='orders'?<>{!groups.length&&<p>暂无订购记录。</p>}<div className="preorder-orders">{[...groups].reverse().map(g=><button key={g.id} disabled={disabled} onClick={()=>openOrder(g.id)}><strong>{orderBeerNames(g)}</strong><span>{g.lines[0]?.supplierName} · 订购日 {g.lines[0]?.orderDate||'原表未提供'}</span><span>{g.lines.length} 条明细 · {g.lines.every(l=>l.complete)?'已完成':'待办中'} · 待付金额 {sum(g.lines)}</span></button>)}</div></>:
   <><label>选择供应商<select disabled={disabled} value={supplierId} onChange={e=>{setSupplier(e.target.value);resetSelection();}}>{supplierOptions.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
   <p className="info-box">待到货 {supplierLines.reduce((n,l)=>n+l.remaining,0)} 桶 · 待付金额 {sum(supplierLines)}</p>
   <label>筛选明细<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">全部</option><option value="receive">待到货</option><option value="pay">待付款</option></select></label>
   {supplierLines.filter(l=>filter==='all'||(filter==='receive'?l.remaining>0:l.ordered-l.cancelled>l.settled)).map(l=>row(l))}{!supplierLines.length&&<p>该供应商暂无订购。</p>}</>}</>}
   <PendingReservations rows={read.pendingReservations||[]} canViewCatalog={can(me,'catalog.view')}/>
   {selectedGroup&&<section id="booking-original" className="preorder-original"><div className="preorder-toolbar"><h3>原订购单 · {orderBeerNames(selectedGroup)}</h3>{onManageOrder&&<Button variant="outline" disabled={disabled||!!invoice} onClick={()=>onManageOrder(selectedGroup.id)}>删除订单与回收站</Button>}<Button variant="ghost" disabled={disabled} onClick={()=>openOrder('')}>关闭原单</Button></div>{canPay&&<OrderApprovalPanel key={JSON.stringify([selectedGroup.id,me.id,[...me.permissions].sort()])} orderId={selectedGroup.id} identity={JSON.stringify([me.id,[...me.permissions].sort()])} initialOpen={approvalEntry} disabled={disabled||!!invoice} canConfigure={can(me,'supplier.view')&&can(me,'purchase.view')&&canPay} onSaved={refreshAll}/>}{lines.filter(l=>l.orderId===selectedGroup.id).map(l=>row(l,true))}</section>}
   {selectedLines.length>0&&<div className="preorder-selection" role="region" aria-label="已选待付款明细"><strong>{selectedLines[0].supplierName} · 已选 {selectedLines.length} 条</strong><div className="supplier-actions"><Button disabled={disabled||!!invoice} onClick={()=>{if(window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))setInvoice(selectedLines.map(l=>l.purchaseId));}}>上传付款单并核对</Button><Button variant="ghost" disabled={!!invoice} onClick={resetSelection}>清空选择</Button></div></div>}
   {invoice&&<InvoiceWorkbench state={state} me={me} purchaseIds={invoice} orders={groups} onClose={()=>setInvoice(null)} onSaved={refreshAll}/>}</>}
 </section>;
}


type OrderView='orders'|'lines'|'suppliers';
type OrderFilter='all'|'receive'|'pay'|'missing'|'complete';
type DetailTab='items'|'arrival'|'payment'|'files';
const detailTabs: {id:DetailTab;label:string}[]=[{id:'items',label:'订购底单'},{id:'arrival',label:'到货与物流'},{id:'payment',label:'付款与审批'},{id:'files',label:'附件与记录'}];

export default function PreorderWorkspace(props:Props){
 return props.mode==='calendar'?<CalendarPreorderWorkspace {...props}/>:<UnifiedOrdersWorkspace key={JSON.stringify([props.me.id,[...props.me.permissions].sort()])} {...props}/>;
}

function UnifiedOrdersWorkspace({state,me,revision,disabled=false,onManageOrder,renderPurchaseDetails,onReceive,onReceived}:Props){
 const [read,setRead]=useState<Read|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[counter,refresh]=useState(0);
 const [query,setQuery]=useState(''),[supplier,setSupplier]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState(''),[filter,setFilter]=useState<OrderFilter>('all'),[view,setView]=useState<OrderView>('orders');
 const [orderId,setOrderId]=useState(''),[focusId,setFocusId]=useState(''),[tab,setTab]=useState<DetailTab>('items'),[approvalEntry,setApprovalEntry]=useState(false);
 const [selected,setSelected]=useState<string[]>([]),[invoice,setInvoice]=useState<string[]|null>(null),[locationEntry,setLocationEntry]=useState('');
 const [editVersion,setEditVersion]=useState(0),[savedBase,setSavedBase]=useState('');
 const [combineFrom,setCombineFrom]=useState<{filter:OrderFilter;view:OrderView}|null>(null);
 const dialog=useRef<HTMLDialogElement>(null),returnTarget=useRef<HTMLElement|null>(null),focusedEntry=useRef(''),resolvedLocation=useRef('');
 const identity=JSON.stringify([me.id,[...me.permissions].sort()]);
 const groups=read?.orders||[],lines:Line[]=groups.flatMap(group=>group.lines.map(line=>({...line,orderId:group.id,number:group.number})));
 const purchases=new Map(state.purchases.map(p=>[p.id,p]));
 const canPay=can(me,'purchase.pay'),canReceive=can(me,'purchase.receive')&&can(me,'inventory.receive'),canEdit=can(me,'purchase.edit');
 const group=groups.find(item=>item.id===orderId),groupLines=lines.filter(line=>line.orderId===orderId);
 const pendingRows=read?.pendingReservations||[];
 const refreshAll=()=>window.dispatchEvent(new Event('taproom:refresh'));
 const guard=()=>!disabled&&!invoice&&window.dispatchEvent(new Event('taproom:navigate',{cancelable:true}));
 const quick=useQuickOrderReceipt({group,revision:read?.revision??revision,actorId:me.id,closed:state.closedDays.includes(state.businessDay),
  allowed:canReceive&&(!state.closedDays.includes(state.businessDay)||can(me,'history.write')),disabled:disabled||!!invoice||loading||!!error,
  guard,onRefresh:()=>refresh(n=>n+1),onReceived});
 useEffect(()=>{const update=()=>refresh(value=>value+1);window.addEventListener('taproom:refresh',update);return()=>window.removeEventListener('taproom:refresh',update);},[]);
 useEffect(()=>{
  const abort=new AbortController();setLoading(true);setError('');
  fetch('/api/procurement/orders',{cache:'no-store',signal:abort.signal}).then(async response=>{const data=await response.json();if(!response.ok)throw Error(data.message||'订购记录读取失败');if(!abort.signal.aborted)setRead(data);}).catch(e=>{if(!abort.signal.aborted)setError((e as Error).message);}).finally(()=>{if(!abort.signal.aborted)setLoading(false);});
  return()=>abort.abort();
 },[revision,counter,identity]);
 useEffect(()=>{const locate=()=>setLocationEntry(location.pathname+location.search+location.hash);locate();window.addEventListener('popstate',locate);return()=>window.removeEventListener('popstate',locate);},[]);
 useEffect(()=>{
  if(!read||!locationEntry||resolvedLocation.current===locationEntry)return;
  const url=new URL(locationEntry,location.origin),purchaseId=url.searchParams.get('purchaseId')||url.searchParams.get('bookingLine')||'',requested=url.searchParams.get('bookingOrder')||'';
  const target=groups.find(item=>item.id===requested)||groups.find(item=>item.purchaseIds.includes(purchaseId));
  if(target){resolvedLocation.current=locationEntry;setOrderId(target.id);setFocusId(purchaseId);const approval=url.searchParams.get('paymentApproval')==='1';setApprovalEntry(approval);setTab(approval?'payment':url.hash.startsWith('#purchase-detail-')?'files':'items');}
  else if(!requested&&!purchaseId){resolvedLocation.current=locationEntry;setOrderId('');setFocusId('');}
  if(url.searchParams.get('tab')==='receiving')setFilter('receive');else if(url.searchParams.get('tab')==='payments')setFilter('pay');
 },[locationEntry,read]);
 useEffect(()=>{
  const element=dialog.current;
  if(group&&element&&!element.open)element.showModal();
  if(!group&&element?.open)element.close();
 },[group?.id]);
 useEffect(()=>{
  const element=dialog.current,header=element?.querySelector<HTMLElement>('.ow-detail-header');if(!element||!header||!group)return;
  const measure=()=>element.style.setProperty('--ow-header-height',header.getBoundingClientRect().height+'px');measure();
  if(typeof ResizeObserver==='undefined')return;
  const observer=new ResizeObserver(measure);observer.observe(header);return()=>observer.disconnect();
 },[group?.id]);
 useEffect(()=>{
  if(!read||loading||!orderId||group)return;
  setOrderId('');setFocusId('');setApprovalEntry(false);
  const url=new URL(location.href);for(const key of ['bookingOrder','bookingLine','purchaseId','paymentApproval'])url.searchParams.delete(key);
  if(url.hash==='#booking-original'||url.hash.startsWith('#purchase-detail-')||url.hash==='#feishu-payment-form')url.hash='';
  history.replaceState(history.state,'',url.pathname+url.search+url.hash);setLocationEntry(url.pathname+url.search+url.hash);
 },[read,loading,orderId,group]);
 useEffect(()=>{
  if(!group||!focusId)return;
  const key=[locationEntry,group.id,focusId,tab].join(':');if(focusedEntry.current===key)return;
  const frame=requestAnimationFrame(()=>{const target=tab==='files'?document.getElementById('purchase-detail-'+focusId):dialog.current?.querySelector<HTMLElement>('[data-workspace-line="'+CSS.escape(focusId)+'"]');if(target){target.scrollIntoView({block:'start'});target.focus({preventScroll:true});focusedEntry.current=key;}});
  return()=>cancelAnimationFrame(frame);
 },[group?.id,focusId,tab,locationEntry,renderPurchaseDetails]);
 function baseSaved(id:string){
  setSavedBase(id);
  setApprovalEntry(false);
  setEditVersion(n=>n+1);
  setSelected([]);
  refreshAll();
 }
 function combine(){
  if(!guard())return;
  if(combineFrom){
   setFilter(combineFrom.filter);setView(combineFrom.view);setCombineFrom(null);setSelected([]);
  }else{
   setCombineFrom({filter,view});setFilter('pay');setView('lines');
  }
 }
 function closeDetails(restoreFocus=true){
  if(!guard())return false;
  setSavedBase('');dialog.current?.close();flushSync(()=>{setOrderId('');setFocusId('');setApprovalEntry(false);});
  const url=new URL(location.href);for(const key of ['bookingOrder','bookingLine','purchaseId','paymentApproval'])url.searchParams.delete(key);
  if(url.hash==='#booking-original'||url.hash.startsWith('#purchase-detail-')||url.hash==='#feishu-payment-form')url.hash='';
  history.replaceState(history.state,'',url.pathname+url.search+url.hash);setLocationEntry(url.pathname+url.search+url.hash);
  if(restoreFocus)requestAnimationFrame(()=>returnTarget.current?.isConnected&&returnTarget.current.focus({preventScroll:true}));
  return true;
 }
 function openOrder(id:string,purchaseId='',nextTab:DetailTab='items'){
  if(!guard())return;
  returnTarget.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
  setSavedBase('');setOrderId(id);setFocusId(purchaseId);setTab(nextTab);setApprovalEntry(false);
  const url=new URL(location.href);url.searchParams.set('bookingOrder',id);if(purchaseId)url.searchParams.set('bookingLine',purchaseId);else url.searchParams.delete('bookingLine');url.searchParams.delete('purchaseId');url.searchParams.delete('paymentApproval');url.hash='';history.replaceState(history.state,'',url.pathname+url.search);
 }
 function switchTab(value:DetailTab){if(guard()){setTab(value);setApprovalEntry(false);dialog.current?.scrollTo({top:0});}}
 function receive(line:Line){if(!closeDetails(false))return;if(onReceive)onReceive(line.purchaseId);else location.assign('/orders?receivePurchaseId='+encodeURIComponent(line.purchaseId));}
 function lineDue(line:Line){const item=purchases.get(line.purchaseId);if(line.planned)return line.ordered-line.cancelled>line.settled;if(!item)return !line.complete;const payment=purchasePaymentProgress(item);return !payment.legacyPaidUnknown&&payment.outstandingCents!==0;}
 function lineComplete(line:Line){return line.remaining===0&&!lineDue(line);}
 function amount(line:Line){const item=purchases.get(line.purchaseId);return line.planned?line.estimateCents:item?purchasePaymentProgress(item).outstandingCents:null;}
 function moneyLabel(rows:Line[]){const values=rows.map(amount),unknown=values.filter(value=>value===null).length,known=values.reduce<number>((total,value)=>total+(value??0),0);return unknown?unknown===values.length?'金额待核对':cash(known)+' + '+unknown+' 款待核对':cash(known);}
 function paymentLabel(rows:Line[]){if(rows.every(line=>!lineDue(line)))return rows.some(line=>{const item=purchases.get(line.purchaseId);return line.sourcePaidAmountUnknown||!!item&&purchasePaymentProgress(item).legacyPaidUnknown;})?'已标记付款 · 金额待核对':'已结清';if(rows.some(line=>Number(line.paidCents)>0))return '部分付款';if(rows.some(line=>line.paidCents===null))return '实付待核对';return '未付款';}
 function approvalSummary(rows:Line[]){const labels=[...new Set(rows.flatMap(line=>line.approvals.map(item=>approvalLabel[item.status]||item.status)))];return labels.length?'付款单审批：'+labels.join('、'):'';}
 function amountCaption(rows:Line[]){return rows.some(l=>l.planned&&Number(l.paidCents)>0&&l.settled===0)?'未结清桶金额（含订金）':'待付金额';}
 const selectedLines=lines.filter(line=>selected.includes(line.purchaseId)&&line.planned&&lineDue(line)),selectedSupplier=selectedLines[0]?.supplierId;
 function choose(line:Line){if(!guard())return;setSelected(previous=>previous.includes(line.purchaseId)?previous.filter(id=>id!==line.purchaseId):[...previous,line.purchaseId]);}
 const matchesText=(value:string)=>!query.trim()||value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
 const matchLine=(line:Line)=>matchesText([line.beerName,state.beers.find(beer=>beer.id===line.beerId)?.brewery||'',line.supplierName,line.number,line.orderDate].join(' '))&&(!supplier||line.supplierId===supplier)&&(!from||!!line.orderDate&&line.orderDate>=from)&&(!to||!!line.orderDate&&line.orderDate<=to)&&(filter==='all'||filter==='receive'&&line.remaining>0||filter==='pay'&&lineDue(line)||filter==='complete'&&lineComplete(line));
 const shown=groups.filter(item=>filter!=='missing'&&item.lines.some(line=>matchLine({...line,orderId:item.id,number:item.number}))&&(filter!=='complete'||item.lines.every(line=>lineComplete({...line,orderId:item.id,number:item.number})))).slice().sort((a,b)=>(b.lines[0]?.orderDate||'').localeCompare(a.lines[0]?.orderDate||'')||(b.lines[0]?.createdAt||'').localeCompare(a.lines[0]?.createdAt||''));
 const visibleLines=shown.flatMap(item=>lines.filter(line=>line.orderId===item.id&&matchLine(line)));
 const supplierOptions=[...new Map(lines.filter(line=>line.supplierId).map(line=>[line.supplierId,line.supplierName])).entries()].sort((a,b)=>a[1].localeCompare(b[1],'zh-CN'));
 const visiblePending=pendingRows.filter(item=>matchesText(item.beerName+' '+item.supplierName)&&(!supplier||item.supplierName===supplierOptions.find(([id])=>id===supplier)?.[1]));
 const counts={all:groups.length,receive:groups.filter(item=>item.lines.some(line=>line.remaining>0)).length,pay:groups.filter(item=>item.lines.some(line=>lineDue({...line,orderId:item.id,number:item.number}))).length,missing:pendingRows.length,complete:groups.filter(item=>item.lines.every(line=>lineComplete({...line,orderId:item.id,number:item.number}))).length};
 const filtered=!!(query||supplier||from||to||filter!==(combineFrom?'pay':'all'));
 const hasPayableLines=canPay&&lines.some(line=>line.planned&&lineDue(line));
 function clearFilters(){if(guard()){setQuery('');setSupplier('');setFrom('');setTo('');setFilter(combineFrom?'pay':'all');}}
 function orderRow(item:PurchaseOrderGroup){
  const rows=lines.filter(line=>line.orderId===item.id),remaining=rows.reduce((n,line)=>n+line.remaining,0),received=rows.reduce((n,line)=>n+line.received,0),quantity=rows.reduce((n,line)=>n+line.ordered-line.cancelled,0),names=[...new Set(rows.map(line=>line.beerName))],suppliers=[...new Set(rows.map(line=>line.supplierName||'供应商待核对'))];
  const approval=approvalSummary(rows);
  return <article className="ow-order" key={item.id} aria-label={'订购单 '+item.number}><div className="ow-order-main"><strong>{suppliers.join('、')}</strong><p className="ow-beer-summary">{names.slice(0,2).join('、')}{names.length>2?' 等 '+names.length+' 款':''}</p><small>{rows[0]?.orderDate||'订购日待补'} · {item.number}</small>{approval&&<small className="ow-audit">{approval}</small>}</div><div className="ow-progress"><span className={'ow-status'+(quantity===0?' is-cancelled':remaining?' is-pending':'')}>{quantity===0?'已取消':remaining?received?'部分到货':'待到货':'已收齐'}</span><small>已收 {received} / {quantity} 桶</small>{quantity>0&&<progress aria-label="已收桶数" max={quantity} value={received}/>}</div><div className="ow-amount"><strong>{moneyLabel(rows)}</strong><small>{amountCaption(rows)} · {paymentLabel(rows)}</small></div><div className="ow-row-buttons"><Button variant="ghost" disabled={disabled||!!invoice} onClick={()=>openOrder(item.id)}>查看详情 →</Button>{canEditOrderBase(me)&&<OrderBaseEditor orderId={item.id} purchases={state.purchases} beforeOpen={guard} disabled={disabled||!!invoice} onSaved={()=>baseSaved(item.id)}/>}</div></article>;
 }
 function lineRow(line:Line){return <article className="ow-order ow-line" key={line.purchaseId}><div className="ow-order-main"><strong>{line.beerName}</strong><p>{line.supplierName||'供应商待核对'}</p><small>{line.orderDate||'订购日待补'} · {line.number}</small></div><div className="ow-progress"><span>{line.liters} L · {line.ordered-line.cancelled} 桶</span><small>已收 {line.received} · 未收 {line.remaining} 桶</small></div><div className="ow-amount"><strong>{moneyLabel([line])}</strong><small>{amountCaption([line])} · {paymentLabel([line])}</small></div><div className="ow-line-actions"><Button variant="ghost" disabled={disabled||!!invoice} onClick={()=>openOrder(line.orderId,line.purchaseId)}>查看明细 →</Button>{canPay&&line.planned&&lineDue(line)&&<label className="ow-select"><input type="checkbox" aria-label={'选择付款明细 '+line.beerName+' '+line.lineId} checked={selectedLines.some(item=>item.purchaseId===line.purchaseId)} disabled={disabled||!!invoice||!!selectedSupplier&&selectedSupplier!==line.supplierId} onChange={()=>choose(line)}/>加入合并付款</label>}</div></article>;}
 const detailTotals=groupLines.map(line=>{
  const item=purchases.get(line.purchaseId);
  return item?purchasePaymentProgress(item):null;
 });
 function summaryAmount(amounts:(number|null|undefined)[]){
  return amounts.some(value=>value==null)?'金额待核对':cash(amounts.reduce<number>((total,value)=>total+(value??0),0));
 }
 const remainingAmounts=detailTotals.map(total=>total?.outstandingCents);
 const hasCredit=remainingAmounts.some(value=>value!=null&&value<0);
 const rawDetails=(rows:Line[])=>rows.map(line=><div key={line.purchaseId} className="ow-original-record">{renderPurchaseDetails?renderPurchaseDetails(line.purchaseId,closeDetails):<p>原始明细暂不可用，请返回列表重新打开。</p>}</div>);
 return <section className="orders-unified-workspace" aria-label="订购单统一工作区">
  <div className="ow-filter-tabs" role="group" aria-label="筛选订单状态">{([{id:'all',label:'全部订单'},{id:'receive',label:'待收货'},{id:'pay',label:'待付款'},{id:'missing',label:'待补资料'},{id:'complete',label:'已完成'}] as const).map(item=><button key={item.id} type="button" aria-pressed={filter===item.id} disabled={disabled||!!invoice} onClick={()=>{if(guard()){setFilter(item.id);if(combineFrom&&item.id!=='pay'){setSelected([]);setCombineFrom(null);setView(combineFrom.view);}}}}>{item.label}<span>{counts[item.id]}{item.id==='missing'?' 款':' 单'}</span></button>)}</div>
  <div className="ow-filters"><label className="ow-search">搜索订购单<span><Search size={16} aria-hidden="true"/><Input type="search" value={query} placeholder="酒款、酒厂、供应商或订单号" disabled={disabled||!!invoice} onChange={e=>{if(guard())setQuery(e.target.value);}}/></span></label><label>供应商<select value={supplier} disabled={disabled||!!invoice} onChange={e=>{if(guard())setSupplier(e.target.value);}}><option value="">全部供应商</option>{supplierOptions.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>{filter!=='missing'&&<><label>订购日起<Input type="date" value={from} disabled={disabled||!!invoice} onChange={e=>{if(guard())setFrom(e.target.value);}}/></label><label>订购日止<Input type="date" value={to} disabled={disabled||!!invoice} onChange={e=>{if(guard())setTo(e.target.value);}}/></label></>}{filter!=='missing'&&<label>查看方式<select value={view} disabled={disabled||!!invoice} onChange={e=>{if(guard()){setView(e.target.value as OrderView);if(e.target.value==='orders'){setSelected([]);setCombineFrom(null);}}}}><option value="orders">按订单查看</option><option value="lines">按酒款明细</option><option value="suppliers">按供应商分组</option></select></label>}</div>
  {from&&to&&from>to&&filter!=='missing'&&<p className="error-box" role="alert">起始日期不能晚于结束日期，请调整筛选。</p>}
  {error&&<p role="alert" className="error-box">{error} <Button variant="outline" disabled={loading} onClick={()=>refresh(value=>value+1)}>重新读取</Button></p>}
  {loading&&<p role="status" className="muted">正在读取订购单…</p>}
  {read&&<><div className="ow-result-heading">
    <div className="ow-list-tools">{canPay&&(combineFrom||hasPayableLines)&&<Button variant="outline" disabled={disabled||!!invoice} onClick={combine}>{combineFrom?'退出合并付款':'合并付款'}</Button>}
    <span role="status">{filter==='missing'?'显示 '+visiblePending.length+' 款待补资料':view==='lines'?'显示 '+visibleLines.length+' 条明细 / '+shown.length+' 单':filtered?'显示 '+shown.length+' / '+groups.length+' 笔订单':'共 '+shown.length+' 笔订单'}</span></div>
    {filtered&&<Button variant="ghost" disabled={disabled||!!invoice} onClick={clearFilters}>清空筛选</Button>}</div>
   {combineFrom&&<p className="ow-helper">请勾选同一家供应商的待付款明细，再上传付款单核对。退出合并付款会清空选择。</p>}
   {!group&&savedBase&&<p role="status" className="ow-helper">底单已更正。{loading?'正在更新列表…':''}</p>}
   {filter==='missing'?<><PendingReservations rows={visiblePending} canViewCatalog={can(me,'catalog.view')}/>{!visiblePending.length&&<div className="ow-empty">没有符合条件的待补资料。</div>}</>:<>
    <div className="ow-order-list">
     {shown.length>0&&view!=='suppliers'&&<div className="ow-columns" aria-hidden="true">
      <span>{view==='orders'?'供应商与酒款':'酒款与供应商'}</span><span>收货进度</span><span>待付与结算</span><span>操作</span>
     </div>}
     {view==='orders'&&shown.map(orderRow)}{view==='lines'&&visibleLines.map(lineRow)}{view==='suppliers'&&[...new Set(visibleLines.map(line=>line.supplierId))].map(id=><section key={id} className="ow-supplier-group"><h3>{visibleLines.find(line=>line.supplierId===id)?.supplierName||'供应商待核对'}</h3>{visibleLines.filter(line=>line.supplierId===id).map(lineRow)}</section>)}{!shown.length&&<div className="ow-empty"><h3>{groups.length?'没有符合条件的订单':'还没有订购单'}</h3><p>{groups.length?'调整酒款、供应商、日期或状态条件。':'从上方新建订购单或导入原单开始，实际收货时才增加库存。'}</p></div>}</div>
    {filter==='all'&&pendingRows.length>0&&<div className="ow-pending-entry"><span><b>资料待补 {pendingRows.length} 款</b><small>补成正式订单后计入到货与待付款汇总</small></span><Button variant="ghost" disabled={disabled||!!invoice} onClick={()=>{if(guard()){setFilter('missing');setQuery('');setSupplier('');}}}>去补资料 →</Button></div>}
   </>}
   {!group&&selectedLines.length>0&&<div className="ow-selection" role="region" aria-label="已选待付款明细"><span>{selectedLines[0].supplierName} · 已选 {selectedLines.length} 条 · {amountCaption(selectedLines)} {moneyLabel(selectedLines)}</span><div className="supplier-actions"><Button disabled={disabled||!!invoice} onClick={()=>{if(guard())setInvoice(selectedLines.map(line=>line.purchaseId));}}>上传付款单并核对</Button><Button variant="ghost" disabled={disabled||!!invoice} onClick={()=>{if(guard())setSelected([]);}}>清空选择</Button></div></div>}
  </>}
  <dialog className="ow-detail-dialog" ref={dialog} aria-labelledby="ow-detail-title" onCancel={event=>{event.preventDefault();closeDetails();}}>
   {group&&<>
    <header className="ow-detail-header">
     <div className="ow-heading"><h2 id="ow-detail-title">{[...new Set(groupLines.map(line=>line.supplierName||'供应商待核对'))].join('、')}</h2>
      <small>{group.number} · {groupLines[0]?.orderDate||'订购日待补'} · {groupLines.length} 款</small>
     </div>
     <div className="ow-head-actions">
      {canEditOrderBase(me)&&<OrderBaseEditor key={group.id} orderId={group.id} purchases={state.purchases} beforeOpen={guard} disabled={disabled||!!invoice||loading} onSaved={()=>baseSaved(group.id)}/>}
      {onManageOrder&&<details className="ow-more" onKeyDown={e=>{if(e.key==="Escape"&&e.currentTarget.open){e.preventDefault();e.stopPropagation();e.currentTarget.open=false;e.currentTarget.querySelector("summary")?.focus();}}} onBlur={e=>{if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false;}}>
       <summary>更多操作</summary>
       <div><Button variant="ghost" disabled={disabled||!!invoice} onClick={()=>{const id=group.id;if(closeDetails(false))onManageOrder(id);}}>删除订单与回收站</Button></div>
      </details>}
      <Button variant="ghost" aria-label="关闭订单详情并返回列表" disabled={disabled||!!invoice} onClick={()=>closeDetails()} title="关闭"><X aria-hidden="true" size={20}/></Button>
     </div>
    </header>
    <div className="ow-detail-summary" aria-label="收货与付款汇总">
     <span>收货进度<b>已收 {groupLines.reduce((n,line)=>n+line.received,0)} / {groupLines.reduce((n,line)=>n+line.ordered-line.cancelled,0)} 桶</b></span>
     <span>实际已付<b>{summaryAmount(groupLines.map(line=>line.paidCents))}</b></span>
     <span className="ow-due">预计待付<b>{hasCredit?'有差额待核对':summaryAmount(remainingAmounts)}</b></span>
    </div>
    {savedBase===group.id&&<p role="status" className="ow-helper">底单已更正。{loading?'正在更新订单…':''}</p>}
    {error&&<p role="alert" className="error-box">{error}<Button variant="outline" disabled={loading} onClick={()=>refresh(value=>value+1)}>重新读取</Button></p>}
    <div className="ow-detail-tabs" role="group" aria-label="订单详情栏目">{detailTabs.map(item=><button key={item.id} type="button" aria-pressed={tab===item.id} disabled={disabled||!!invoice} onClick={()=>switchTab(item.id)}>{item.label}</button>)}</div>
    <div className="ow-detail-body" id="booking-original" key={editVersion}>
     {(tab==='items'||tab==='arrival')&&quick.toolbar}
     {tab==='items'&&groupLines.map(line=><article key={line.purchaseId} className="ow-detail-line ow-product" data-workspace-line={line.purchaseId} tabIndex={-1}><header>{quick.checkbox(line)}<div><h3>{line.beerName}</h3><small>{line.liters} L / 桶 · 明细 {line.lineId}</small>{line.beerId&&<SourceDataButton me={me} beerId={line.beerId} purchaseId={line.purchaseId} orderId={group.id} disabled={disabled||!!invoice||loading||quick.working}/>}</div><strong><small>订购金额{line.cancelled>0?'（取消前）':''}</small> {cash(line.originalEstimateCents)}</strong></header>
      <dl>
       <div><dt>订购单价</dt><dd>{line.purchaseCost?'¥'+line.purchaseCost+' / 桶':'待核对'}</dd></div>
       <div><dt>订购数量</dt><dd>{line.ordered} 桶{line.cancelled>0&&<small> · 已取消 {line.cancelled} 桶</small>}</dd></div>
       <div><dt>实际收货</dt><dd>{line.received} 桶{line.remaining>0&&<small> · 待收 {line.remaining} 桶</small>}</dd></div>
       <DeliveryTiming line={line}/>
      </dl>{line.orderNote&&<p>订购备注：{line.orderNote}</p>}<div className="supplier-actions">{canReceive&&line.remaining>0&&<Button disabled={disabled||!!invoice||quick.working} onClick={()=>receive(line)}>到店收货</Button>}<Button variant="outline" disabled={disabled||!!invoice} onClick={()=>{if(guard()){setFocusId(line.purchaseId);setTab('files');}}}>查看原始明细</Button></div></article>)}
     {tab==='arrival'&&<>{groupLines.map(line=><article key={line.purchaseId} className="ow-detail-line ow-arrival"><header>{quick.checkbox(line)}<h3>{line.beerName}</h3><span className={'ow-status'+(line.remaining?' is-pending':'')}>{line.remaining?'待收 '+line.remaining+' 桶':line.ordered===line.cancelled?'已取消':'已收齐'}</span></header>
       <dl><div><dt>实际收货</dt><dd>已收 {line.received} 桶 · 未收 {line.remaining} 桶 · 取消 {line.cancelled} 桶</dd></div><DeliveryTiming line={line} detail/></dl><LogisticsSource line={line}/>{line.planned&&canEdit&&line.remaining>0&&!disabled&&!quick.working&&<PlanChange line={line} revision={read!.revision} onDone={refreshAll}/>}<div className="supplier-actions">{canReceive&&line.remaining>0&&<Button disabled={disabled||!!invoice||quick.working} onClick={()=>receive(line)}>到店收货</Button>}<Button variant="outline" disabled={disabled||!!invoice} onClick={()=>{if(guard()){setFocusId(line.purchaseId);setTab('files');}}}>物流记录与原始凭证</Button></div></article>)}</>}
     {tab==='payment'&&<>
      {canPay&&<OrderApprovalPanel key={'approval:'+group.id+identity} orderId={group.id} identity={identity} initialOpen={approvalEntry} disabled={disabled||!!invoice} canConfigure={can(me,'supplier.view')&&can(me,'purchase.view')&&canPay} onConfigure={()=>closeDetails(false)} onSaved={refreshAll}/>}
      {groupLines.some(line=>line.planned)&&<h3 className="ow-subheading">按酒款核对付款单</h3>}
      {groupLines.filter(line=>line.planned).map(line=><article key={line.purchaseId} className="ow-detail-line ow-payment-line">
       <header><div><h4>{line.beerName}</h4>
        <small>订购单价 {line.purchaseCost?'¥'+line.purchaseCost+' / 桶':'待核对'} · 已结清 {line.settled} / {line.ordered-line.cancelled} 桶</small>
       </div>
       {canPay&&<Button variant="outline" disabled={disabled||!!invoice} onClick={()=>{if(guard())setInvoice([line.purchaseId]);}}>{line.checkedAmountCents===null?'核对本款付款单':'查看本款付款单'}</Button>}</header>
       <dl>
        <div><dt>订购金额{line.cancelled>0?'（取消前）':''}</dt><dd>{cash(line.originalEstimateCents)}</dd></div>
        <div><dt>实际已付</dt><dd>{line.sourcePaidAmountUnknown?'源表已付，金额待核对':cash(line.paidCents)}</dd></div>
        <div><dt>付款单余额</dt><dd>{line.checkedAmountCents===null?'尚未核对':cash(line.actualBalanceCents)}</dd></div>
        <SettlementDifference line={line}/>
       </dl>
      </article>)}
      {rawDetails(groupLines.filter(line=>!line.planned))}
      {!canPay&&<p className="muted">当前账号可查看付款进度，办理付款需要对应权限。</p>}
     </>}
     {tab==='files'&&<>{rawDetails(focusId?groupLines.filter(line=>line.purchaseId===focusId):groupLines)}{focusId&&groupLines.length>1&&<Button variant="ghost" disabled={disabled||!!invoice} onClick={()=>{if(guard())setFocusId('');}}>查看本单全部原始明细</Button>}{groupLines.map(line=><details key={line.purchaseId} className="ow-record-history"><summary>{line.beerName} · 变更与实付记录（{line.history.length}）</summary><p>录入人 {line.createdBy} · {new Date(line.createdAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</p>{line.history.length?<ul>{line.history.map((entry,index)=><li key={index}>{new Date(entry.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})} · {changeLabel[entry.kind]} {entry.quantity} 桶 · {entry.by}{entry.from&&' · '+arrival(entry.from)+' → '+arrival(entry.to||'')}{entry.amountCents!==undefined&&' · '+cash(entry.amountCents)}{entry.reason&&' · '+entry.reason}</li>)}</ul>:<p>暂无变更记录。</p>}</details>)}</>}
    </div>
   </>}
  </dialog>
  {invoice&&<InvoiceWorkbench state={state} me={me} purchaseIds={invoice} orders={groups} onClose={()=>setInvoice(null)} onSaved={refreshAll}/>}
 </section>;
}
