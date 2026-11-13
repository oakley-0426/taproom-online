'use client';
import {useState} from 'react';
import type {Purchase} from '@/lib/procurement';
import {purchasePaymentProgress} from '@/lib/procurement';
import OrderPaymentPanel from './order-payment-panel';
export default function SupplierPaymentBatch({purchases,identity,onSaved}:{purchases:Purchase[];identity:string;onSaved:()=>void}){
 const [supplier,S]=useState(''),[selected,C]=useState<string[]>([]);const suppliers=[...new Map(purchases.filter(p=>p.supplierId).map(p=>[p.supplierId,p.supplierName||'供应商名称待核对'])).entries()];
 const rows=purchases.filter(p=>p.supplierId===supplier&&purchasePaymentProgress(p).outstandingCents!==null&&Number(purchasePaymentProgress(p).outstandingCents)>0),ids=selected.filter(id=>rows.some(p=>p.id===id));
 return <details className="supplier-payment-batch"><summary>按供应商汇总付款 / 多单月结</summary><label>汇总供应商<select aria-label="汇总付款供应商" value={supplier} onChange={event=>{if(window.dispatchEvent(new Event('taproom:navigate',{cancelable:true}))){S(event.target.value);C([]);}}}><option value="">请选择同一供应商</option>{suppliers.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>{supplier&&!rows.length&&<p>当前供应商暂无金额明确的未付订单。</p>}{rows.map(p=><label className="checkline" key={p.id}><input type="checkbox" checked={ids.includes(p.id)} onChange={event=>{if(window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))C(event.target.checked?[...ids,p.id]:ids.filter(id=>id!==p.id));}}/>{p.orderRef?.number||p.id} · 剩余 ¥{(Number(purchasePaymentProgress(p).outstandingCents)/100).toFixed(2)}</label>)}{ids.length>0&&<OrderPaymentPanel key={JSON.stringify(ids)} purchaseIds={ids} identity={identity} onSaved={onSaved}/>}</details>;
}
