'use client';

import {useEffect,useRef,useState} from 'react';
import {useUnsavedChanges} from './use-unsaved-changes';

type Line={id:string;name:string;outstanding:number|null};
type Receipt={sourceId:string;sourceRevision:number;versionId:string;fileId:string;sha256:string;url:string;mimeType:string;name:string;needsReview:boolean;orderLinks:{orderId:string;orderNumber:string;lines:Line[]}[]};
type Props={receipts:Receipt[];revision:number;identity:string;onSaved:()=>void};
type Draft={orders:string[];amount:string;allocations:Record<string,string>;note:string};
const decimal=(v:number)=>(v/100).toFixed(2);
const cents=(v:string)=>/^\d+(?:\.\d{1,2})?$/.test(v)?Math.round(Number(v)*100):null;
const balance=(v:number|null)=>v===null?'待核对':'¥'+decimal(v);
const receiptKey=(r:Receipt)=>[r.sourceId,r.fileId,r.sha256].join(':');

export default function ApprovalReceiptReview({receipts,revision,identity,onSaved}:Props){
 const [choice,select]=useState('');
 const receipt=receipts.find(r=>receiptKey(r)===choice)||(receipts.length===1?receipts[0]:undefined);
 return <section className="approval-receipt-review"><h5>审批评论水单 · 待核对</h5>
 {receipts.length>1&&<label>本次付款凭证<select value={receipt?receiptKey(receipt):''} onChange={e=>select(e.target.value)}><option value="">选择本次使用的水单</option>{receipts.map(r=><option key={receiptKey(r)} value={receiptKey(r)}>{r.name} · {r.orderLinks.map(o=>o.orderNumber).join('、')}</option>)}</select></label>}
 {receipt?<ReceiptForm key={identity+receiptKey(receipt)+receipt.versionId+receipt.sourceRevision} receipt={receipt} revision={revision} identity={identity} onSaved={onSaved}/>:<div>{receipts.map(r=><p key={receiptKey(r)}><a href={r.url} target="_blank" rel="noreferrer">预览 {r.name}</a></p>)}</div>}
 </section>;
}

function ReceiptForm({receipt,revision,identity,onSaved}:{receipt:Receipt;revision:number;identity:string;onSaved:()=>void}){
 const groups=receipt.orderLinks;
 const initial:Draft={orders:groups.length===1?[groups[0].orderId]:[],amount:'',allocations:{},note:''};
 const [draft,setDraft]=useState<Draft>(initial),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[ready,setReady]=useState(false);
 const locked=useRef(false),mounted=useRef(true);
 const storageKey=['taproom:approval-payment',identity,receiptKey(receipt),receipt.versionId,receipt.sourceRevision].join(':');
 const attempt=useRef<{body:string;key:string}|null>(null);
 const [uncertain,setUncertain]=useState(false);
 useEffect(()=>{
   mounted.current=true;
   try{
     const d=JSON.parse(localStorage.getItem(storageKey)||'null');if(d&&Array.isArray(d.orders)&&typeof d.amount==='string'&&typeof d.note==='string'&&d.allocations)setDraft(d);
     const op=JSON.parse(localStorage.getItem(storageKey+':pending')||'null');
     if(op){if(typeof op.body!=='string'||typeof op.key!=='string')throw Error();attempt.current=op;setUncertain(true);setMessage('上次付款回执待核对，可重试原请求。');}
     setReady(true);
   }catch{setMessage('本机付款草稿无法读取，请核对付款历史后重试。');}
   return ()=>{mounted.current=false;};
 },[storageKey]);
 useEffect(()=>{if(ready)try{localStorage.setItem(storageKey,JSON.stringify(draft));}catch{setMessage('本机草稿保存失败，请保留当前页面。');}},[draft,ready,storageKey]);
 useUnsavedChanges(!!(draft.amount||draft.note||Object.keys(draft.allocations).length),busy||uncertain,'审批水单付款');
 const lines=Array.from(new Map(groups.filter(o=>draft.orders.includes(o.orderId)).flatMap(o=>o.lines).map(l=>[l.id,l])).values());
 const allocated=(l:Line)=>draft.allocations[l.id]??(l.outstanding===null?'0':decimal(Math.max(0,l.outstanding)));
 const total=lines.reduce((n,l)=>n+(l.outstanding||0),0),split=lines.reduce((n,l)=>n+(cents(allocated(l))||0),0);
 const actual=cents(draft.amount),valid=lines.length>0&&lines.every(l=>cents(allocated(l))!==null&&cents(allocated(l))!<=(l.outstanding??0))&&!!actual&&actual===split;
 const ref={sourceId:receipt.sourceId,versionId:receipt.versionId,fileId:receipt.fileId,sha256:receipt.sha256,sourceRevision:receipt.sourceRevision};
 function edit(change:Partial<Draft>){setDraft(old=>({...old,...change}));}
 async function request(url:string,body?:string,key?:string){
   const response=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},body}:{cache:'no-store'});
   const result=await response.json();if(!response.ok)throw Object.assign(Error(result.message||'付款核对失败'),{status:response.status});return result;
 }
 async function recognize(){
   if(locked.current)return;locked.current=true;setBusy(true);setMessage('正在读取水单金额…');
   try{const result=await request('/api/procurement/order-payments/recognize',JSON.stringify({purchaseId:groups[0].lines[0].id,approvalReceipt:ref}));
     if(mounted.current){if(result.amount)edit({amount:result.amount});setMessage(result.reason||'请核对并填写实际金额');}
   }catch(error){if(mounted.current)setMessage((error as Error).message+'，可手动填写。');}
   finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 async function pay(){
   if(locked.current||(!attempt.current&&!valid))return;
   locked.current=true;setBusy(true);setMessage('');
   try{
     if(!attempt.current){
       const covered=lines.filter(l=>(cents(allocated(l))||0)>0),purchaseIds=covered.map(l=>l.id);
       await request('/api/procurement/order-payments',JSON.stringify({action:'prepare',purchaseIds}),crypto.randomUUID());
       const view=await request('/api/procurement/order-payments?'+new URLSearchParams(purchaseIds.map(id=>['purchaseId',id])));
       if(!mounted.current)return;
       if(view.revision!==revision||covered.some(l=>view.purchases.find((p:{id:string})=>p.id===l.id)?.money.outstandingCents!==l.outstanding))throw Error('订单已更新，请刷新并核对最新余额');
       const body=JSON.stringify({action:'pay',purchaseIds,amount:draft.amount,note:draft.note,confirmed:true,revision:view.revision,statements:view.statements.map((s:{id:string;version:number})=>({id:s.id,version:s.version})),allocations:covered.map(l=>({purchaseId:l.id,amount:allocated(l)})),approvalReceipt:ref});
       const op={body,key:crypto.randomUUID()};localStorage.setItem(storageKey+':pending',JSON.stringify(op));attempt.current=op;
     }
     const result=await request('/api/procurement/order-payments',attempt.current.body,attempt.current.key);
     localStorage.removeItem(storageKey+':pending');localStorage.removeItem(storageKey);attempt.current=null;
     if(mounted.current){setUncertain(false);setMessage(result.message);onSaved();}
   }catch(error){
     const status=(error as {status?:number}).status;
     if(status&&status<500){attempt.current=null;localStorage.removeItem(storageKey+':pending');}
     if(mounted.current){setUncertain(!!attempt.current);setMessage((error as Error).message);}
   }finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 return <div><a href={receipt.url} target="_blank" rel="noreferrer">预览水单 · {receipt.name}</a>
 {receipt.needsReview?<p role="status">审批来源已更新，请在飞书审批的本地归档重新核对订单关联。</p>:<>
 <fieldset disabled={busy||uncertain||!ready}><legend>本次覆盖订单 · 同一供应商</legend>
 {groups.map(o=><div key={o.orderId}><label><input type="checkbox" checked={draft.orders.includes(o.orderId)} onChange={e=>edit({orders:e.target.checked?[...draft.orders,o.orderId]:draft.orders.filter(id=>id!==o.orderId)})}/>{o.orderNumber}</label>
 {o.lines.map(l=><div key={l.id}>{l.name} · 待付 {balance(l.outstanding)}</div>)}</div>)}
 <p>所选订单待付合计 <strong>{lines.some(l=>l.outstanding===null)?'待核对':balance(total)}</strong></p>
 <label>水单实际付款（元）<input inputMode="decimal" value={draft.amount} placeholder="核对水单后填写" onChange={e=>edit({amount:e.target.value})}/></label>
 {lines.length>0&&total>0&&lines.every(l=>l.outstanding!==null)&&<button type="button" onClick={()=>edit({amount:decimal(total),allocations:{}})}>已核对水单实付 {balance(total)}，按余额分配</button>}
 {receipt.mimeType.startsWith('image/')&&<button type="button" onClick={()=>void recognize()}>识别水单金额</button>}
 {actual!==null&&actual!==total&&<p role="status">水单金额与所选待付相差 {balance(Math.abs(actual-total))}。请核对本次覆盖明细及分配。</p>}
 {lines.map(l=><label key={l.id}>{l.name} · 分配（元）<input inputMode="decimal" value={allocated(l)} onChange={e=>edit({allocations:{...draft.allocations,[l.id]:e.target.value}})}/></label>)}
 {actual!==null&&split!==actual&&<p role="status">当前分配 {balance(split)}，须与水单实际付款一致。</p>}
 <label>付款说明<input value={draft.note} maxLength={400} onChange={e=>edit({note:e.target.value})}/></label></fieldset>
 <button type="button" disabled={busy||!ready||(!uncertain&&!valid)} onClick={()=>void pay()}>{uncertain?'重试原付款请求':'确认登记本次付款'}</button></>}
 {message&&<p role="status">{message}</p>}</div>;
}
