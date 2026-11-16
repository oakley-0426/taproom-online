'use client';
import {useState} from 'react';
import type {TableOrder,OrderAllocation} from '@/lib/table-order-types';
import {money} from './client';
import Dialog from './dialog';

type Share={payer:string;items:OrderAllocation[]};
export default function Checkout({order,onClose,onSubmit}:{order:TableOrder;onClose:()=>void;onSubmit:(payments:Share[])=>void}) {
  const [split,setSplit]=useState(false),[payers,setPayers]=useState(['付款人 1','付款人 2']);
  const [assigned,assign]=useState<Record<string,number[]>>({});
  const active=order.lines.filter(l=>l.quantity>l.cancelled);
  const qty=(lineId:string,index:number)=>assigned[lineId]?.[index]||0;
  const payments=payers.map((payer,index)=>({payer:payer.trim(),items:active.map(l=>{
    const given=payers.slice(0,-1).reduce((n,_,j)=>n+qty(l.id,j),0);
    return {lineId:l.id,quantity:index===payers.length-1?l.quantity-l.cancelled-given:qty(l.id,index)};
  }).filter(item=>item.quantity!==0)}));
  const total=(items:OrderAllocation[])=>items.reduce((sum,i)=>sum+i.quantity*active.find(l=>l.id===i.lineId)!.unitPriceCents,0);
  const valid=!split||(new Set(payments.map(p=>p.payer)).size===payers.length&&payments.every(p=>p.payer&&p.items.length&&p.items.every(i=>Number.isSafeInteger(i.quantity)&&i.quantity>0)));
  return <Dialog title="核对本桌结单" onClose={onClose}><div className="co-form">
    {active.map(line=><div className="co-heading" key={line.id}><span>{line.name} · {line.spec} × {line.quantity-line.cancelled}</span><strong>{money((line.quantity-line.cancelled)*line.unitPriceCents)}</strong></div>)}
    <div className="co-total">本桌应收 <b>{money(order.totalCents)}</b></div><label className="co-check"><input type="checkbox" checked={split} onChange={e=>setSplit(e.target.checked)}/>按明细分账</label>
    {split&&<><small>依次给付款人分配数量，最后一人承担剩余明细。</small>
    {payers.map((payer,index)=><fieldset className="co-variant" key={index}><label>付款人名称<input maxLength={40} value={payer} onChange={e=>setPayers(payers.map((n,j)=>j===index?e.target.value:n))}/></label>
      {active.map(l=><label key={l.id}>{l.name} · {l.spec}<input aria-label={payer+' '+l.name+' '+l.spec+' 数量'} type="number" step="1" min="0" max={l.quantity-l.cancelled} disabled={index===payers.length-1} value={payments[index].items.find(i=>i.lineId===l.id)?.quantity||0} onChange={e=>{const next=payers.map((_,j)=>qty(l.id,j));next[index]=Number(e.target.value);assign({...assigned,[l.id]:next});}}/></label>)}
      <strong>分账小计 {money(total(payments[index].items))}</strong>
    </fieldset>)}
    <div className="co-row"><button onClick={()=>setPayers([...payers,'付款人 '+(payers.length+1)])}>增加付款人</button>{payers.length>2&&<button onClick={()=>setPayers(payers.slice(0,-1))}>移除最后一人</button>}</div>
    {!valid&&<small>请给每位付款人分配有效数量，并使用不同的付款人名称。</small>}</>}
    <small>确认后结束本桌挂单。实际收款由第三方收银办理。</small>
    <button className="co-primary" disabled={!valid} onClick={()=>onSubmit(split?payments:[])}>确认结单</button>
  </div></Dialog>;
}
