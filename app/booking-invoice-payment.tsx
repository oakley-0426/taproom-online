'use client';
import {useEffect,useRef,useState} from 'react';
import {purchaseAmountCents,purchaseCny} from '@/lib/procurement';
import {useUnsavedChanges} from './use-unsaved-changes';

type Line={purchaseId:string;name:string;orderNumber:string;amountCents:number;paidCents:number;quantity:number;settled:number};
type Ledger={revision:number;version:number;lines:Line[];payments:{id:string;at:string;occurredAt?:string;amountCents:number;proofId:string;allocations:{purchaseId:string;amountCents:number;settled:number}[]}[]};
const endpoint='/api/procurement/booking-payments';
export default function BookingInvoicePayment({invoiceId,onSaved,fullOrder=false}:{invoiceId:string;onSaved?:()=>void;fullOrder?:boolean}){
 return <Payment key={invoiceId} id={invoiceId} onSaved={onSaved} fullOrder={fullOrder}/>;
}
function Payment({id,onSaved,fullOrder}:{id:string;onSaved?:()=>void;fullOrder:boolean}){
 const [ledger,L]=useState<Ledger>(),[epoch,E]=useState(0),[error,X]=useState(''),[notice,N]=useState(''),[open,O]=useState(false),[busy,B]=useState(false),[unknown,U]=useState(false);
 const [amount,A]=useState(''),[note,T]=useState(''),[time,Time]=useState(''),[file,F]=useState<File>(),[values,V]=useState<Record<string,{amount:string;settled:string}>>({});
 const frozen=useRef<{body:string;key:string}|null>(null),working=useRef(false);
 const dirty=!!(file||amount||note||time||Object.keys(values).length);
 useUnsavedChanges(open&&dirty,busy||unknown,'付款单实付');
 useEffect(()=>{const c=new AbortController();fetch(endpoint+'?id='+encodeURIComponent(id),{cache:'no-store',signal:c.signal}).then(async r=>{if(r.status===403)return;const data=await r.json();if(!r.ok)throw Error(data.message||'读取实付记录失败');L(data);}).catch(e=>{if(!c.signal.aborted)X(e.message);});return()=>c.abort();},[id,epoch]);
 function update(line:string,field:'amount'|'settled',value:string){V(old=>({...old,[line]:{...(old[line]||{amount:'',settled:'0'}),[field]:value}}));}
 async function post(){
   if(working.current||!ledger)return;working.current=true;B(true);X('');N('');
   try{
     if(!frozen.current){
       const total=fullOrder?ledger.lines.reduce((n,l)=>n+l.amountCents-l.paidCents,0):purchaseAmountCents(amount);if(!total)throw Error('请核对本次实际付款总额');
       if(!file||file.size>8*1024*1024)throw Error('请选择8MiB以内的银行付款水单');
       const allocations=fullOrder?ledger.lines.filter(l=>l.amountCents>l.paidCents).map(l=>({purchaseId:l.purchaseId,amountCents:l.amountCents-l.paidCents,settled:l.quantity-l.settled})):ledger.lines.filter(l=>values[l.purchaseId]?.amount).map(l=>{
         const value=values[l.purchaseId],actual=purchaseAmountCents(value.amount),q=Number(value.settled);
         if(!actual||actual>l.amountCents-l.paidCents||!Number.isSafeInteger(q)||q<0||q>l.quantity-l.settled)throw Error('请核对 '+l.name+' 的金额与结清桶数');
         return {purchaseId:l.purchaseId,amountCents:actual,settled:q};
       });
       if(allocations.reduce((n,a)=>n+a.amountCents,0)!==total)throw Error('逐行分配合计必须等于本次实际付款');
       const binary=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('读取水单失败'));reader.readAsDataURL(file);});
       frozen.current={key:crypto.randomUUID(),body:JSON.stringify({id,revision:ledger.revision,version:ledger.version,confirmed:true,note,...(time?{occurredAt:new Date(time).toISOString()}:{}),amountCents:total,allocations,proof:{name:file.name,type:file.type,dataBase64:binary}})};
     }
     const f=frozen.current,r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':f.key},body:f.body}),result=await r.json();
     if(!r.ok){if(r.status<500){frozen.current=null;U(false);if(r.status===409)E(n=>n+1);}throw Error(result.message||'未取得付款回执');}
     frozen.current=null;U(false);A('');T('');Time('');F(undefined);V({});O(false);N(result.message);E(n=>n+1);window.dispatchEvent(new Event('taproom:refresh'));onSaved?.();
   }catch(e){if(frozen.current)U(true);X((e as Error).message);}
   finally{working.current=false;B(false);}
 }
 const outstanding=ledger?.lines.filter(l=>l.amountCents>l.paidCents)||[];
 if(!ledger&&!error)return null;
 return <section aria-label="付款单实付"><h4>实际付款</h4>{error&&<p role="alert">{error} {!ledger&&<button type="button" onClick={()=>{X('');E(n=>n+1);}}>重新读取</button>}</p>}{notice&&<p role="status">{notice}</p>}
 {ledger?.payments.map(p=><article key={p.id}><b>¥{purchaseCny(p.amountCents)}</b> · {new Date(p.occurredAt||p.at).toLocaleString('zh-CN')} · <a href={endpoint+'?id='+id+'&proofId='+p.proofId} target="_blank" rel="noreferrer">查看银行水单</a>
 <ul>{p.allocations.map(a=><li key={a.purchaseId}>{ledger.lines.find(l=>l.purchaseId===a.purchaseId)?.name} · ¥{purchaseCny(a.amountCents)} · 结清 {a.settled} 桶</li>)}</ul></article>)}
 {!!outstanding.length&&!open&&<button type="button" onClick={()=>O(true)}>登记实际付款</button>}{open&&<form onSubmit={e=>{e.preventDefault();void post();}}><fieldset disabled={busy||unknown}><legend>{fullOrder?'核对整单实际付款和银行水单':'核对银行水单和分配'}</legend>{fullOrder&&<p>按本次已通过审批的整单金额一次性付清，逐行金额与结清桶数已带入。</p>}
 <label>银行水单<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>F(e.target.files?.[0])}/></label>
 <label>本次实付总额（元）<input inputMode="decimal" readOnly={fullOrder} value={fullOrder?purchaseCny(outstanding.reduce((n,l)=>n+l.amountCents-l.paidCents,0)):amount} onChange={e=>A(e.target.value)}/></label>
 {outstanding.map(l=><fieldset key={l.purchaseId}><legend>{l.name} · {l.orderNumber}</legend><p>单据余额 ¥{purchaseCny(l.amountCents-l.paidCents)} · 未结清 {l.quantity-l.settled} 桶</p>
 <label>本次分配（元）<input inputMode="decimal" readOnly={fullOrder} value={fullOrder?purchaseCny(l.amountCents-l.paidCents):values[l.purchaseId]?.amount||''} onChange={e=>update(l.purchaseId,'amount',e.target.value)}/></label>
 <label>{fullOrder?'本次结清桶数（整单足额）':'本次结清桶数（仅订金填 0）'}<input readOnly={fullOrder} type="number" min="0" max={l.quantity-l.settled} step="1" value={fullOrder?String(l.quantity-l.settled):values[l.purchaseId]?.settled??'0'} onChange={e=>update(l.purchaseId,'settled',e.target.value)}/></label></fieldset>)}
 <label>实际付款时间（选填，留空为当前时间）<input type="datetime-local" value={time} onChange={e=>Time(e.target.value)}/></label>
 <label>付款说明<input maxLength={300} value={note} onChange={e=>T(e.target.value)}/></label></fieldset>
 <button type="submit" disabled={busy}>{unknown?'重试并核对原付款':'确认登记实付'}</button> <button type="button" disabled={unknown||busy} onClick={()=>{O(false);}}>收起</button></form>}</section>;
}
