'use client';
import {useRef,useState} from 'react';
import type {BaseChange,BaseLine,BaseHistory} from '@/lib/order-base-edit';
type Options={history:BaseHistory[];suppliers:{supplierId:string;supplierName:string;supplierVersion:number}[];beers:{id:string;name:string}[]};
export function OrderBaseEditor({orderId,disabled,onSaved}:{orderId:string;disabled:boolean;onSaved:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),attempt=useRef({body:'',key:''});
 const [draft,setDraft]=useState<BaseChange|null>(null),[options,setOptions]=useState<Options>({suppliers:[],beers:[],history:[]}),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function open(){
  setBusy(true);setError('');setDraft(null);dialog.current?.showModal();
  try{const response=await fetch('/api/procurement/order-base?orderId='+encodeURIComponent(orderId),{cache:'no-store'}),data=await response.json();if(!response.ok)throw Error(data.message);setDraft(data.draft);setOptions(data);attempt.current={body:'',key:''};}
  catch(e){setError(e instanceof Error?e.message:'读取失败');}finally{setBusy(false);}
 }
 async function save(){
  const body=JSON.stringify(draft);if(attempt.current.body!==body)attempt.current={body,key:crypto.randomUUID()};
  setBusy(true);setError('');
  try{const response=await fetch('/api/procurement/order-base',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':attempt.current.key},body}),data=await response.json();if(!response.ok)throw Error(data.message);dialog.current?.close();onSaved();}
  catch(e){setError(e instanceof Error?e.message:'保存失败');}finally{setBusy(false);}
 }
 function line(index:number,patch:Partial<BaseLine>){if(draft)setDraft({...draft,lines:draft.lines.map((row,i)=>i===index?{...row,...patch}:row)});}
 return <><button type="button" className="ow-base-edit" disabled={disabled||busy} onClick={open}>编辑底单</button><dialog className="ow-base-dialog" ref={dialog} aria-label="编辑底单" onCancel={e=>{if(busy)e.preventDefault();}}>
 <h2>编辑底单</h2>{error&&<p role="alert">{error}</p>}
 {draft&&<form onSubmit={e=>{e.preventDefault();void save();}}><fieldset disabled={busy}><label>供应商<select required value={draft.supplierId} onChange={e=>setDraft({...draft,supplierId:e.target.value,supplierVersion:options.suppliers.find(s=>s.supplierId===e.target.value)!.supplierVersion})}>{options.suppliers.map(s=><option key={s.supplierId} value={s.supplierId}>{s.supplierName}</option>)}</select></label>
 <label>订购日期<input required type="date" value={draft.orderDate} onChange={e=>setDraft({...draft,orderDate:e.target.value})}/></label>
 <label>预计到货时间<input value={draft.expectedArrival} onChange={e=>setDraft({...draft,expectedArrival:e.target.value})}/></label>
 <label>备注<textarea value={draft.orderNote} onChange={e=>setDraft({...draft,orderNote:e.target.value})}/></label>
 {draft.lines.map((row,i)=><fieldset key={row.purchaseId||i}><legend>明细 {i+1}</legend><label>酒款<select disabled={row.remove} value={row.beerId} onChange={e=>line(i,{beerId:e.target.value})}>{options.beers.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
 <label>升/桶<input disabled={row.remove} required type="number" min="0.01" step="any" value={row.liters||''} onChange={e=>line(i,{liters:Number(e.target.value)})}/></label>
 <label>桶数<input disabled={row.remove} required type="number" min="1" max="100" value={row.count||''} onChange={e=>line(i,{count:Number(e.target.value)})}/></label>
 <label>每行实付金额（元）<input disabled={row.remove} type="number" min="0.01" step=".01" defaultValue={row.lineAmountCents===null?'':(row.lineAmountCents/100).toFixed(2)} onChange={e=>line(i,{lineAmountCents:e.target.value===''?null:Math.round(Number(e.target.value)*100)})}/></label>
 <button type="button" onClick={()=>row.purchaseId?line(i,{remove:!row.remove}):setDraft({...draft,lines:draft.lines.filter((_,j)=>i!==j)})}>{row.remove?'撤销移除':'移除明细'}</button></fieldset>)}
 <button type="button" disabled={!options.beers.length||draft.lines.length>=20} onClick={()=>setDraft({...draft,lines:[...draft.lines,{purchaseId:'',beerId:options.beers[0].id,liters:20,count:1,lineAmountCents:null}]})}>添加酒款</button><button>保存更正</button></fieldset></form>}
 {options.history.map((event,i)=><details key={i}><summary>{new Date(event.at).toLocaleString()} · {event.actorName}</summary>{(['before','after'] as const).map(side=><section key={side}><strong>{side==='before'?'更正前':'更正后'}</strong>{event.changes[side].map(row=><p key={row.purchaseId}>{row.supplierName} · {row.beerName} · {row.liters} L × {row.count} 桶 · 实付金额 {row.lineAmountCents===null?'待补':(row.lineAmountCents/100).toFixed(2)} · 已取消 {row.cancelled} · {row.orderDate} · 预计 {row.expectedArrival} · {row.orderNote}</p>)}</section>)}</details>)}
 <button type="button" disabled={busy} onClick={()=>dialog.current?.close()}>关闭</button></dialog></>;
}
