'use client';

import {useState} from 'react';
import {Input} from '@/components/ui/input';
import {lineUnitPrice,purchaseAmountCents} from '@/lib/paid-unit-price';
import './order-amount-entry.css';

type Entry={typed:string;converted?:string;atCount?:number};
const yuan=(cents:number)=>'¥'+(cents/100).toFixed(2);
export function orderTotalNote(amounts:(number|null)[]) {
  const known=amounts.filter((amount):amount is number=>amount!==null);
  const sum=yuan(known.reduce((total,amount)=>total+amount,0));
  if(known.length===amounts.length)return '实付金额合计 '+sum;
  return (amounts.length-known.length)+' 款金额待补'+(known.length?'，已填金额小计 '+sum:'');
}

/** Only a newly typed amount can be multiplied. Existing totals, OCR, and a
 * previous conversion are never multiplied again on edit, review or reload. */
export function lineCheck(value:string,count:number,entry?:Entry) {
  if(!Number.isSafeInteger(count)||count<1||count>100)return null;
  const converted=entry?.converted===value;
  if(count===1&&!converted)return null;
  const cents=purchaseAmountCents(value);
  if(!cents)return {text:'金额按 '+count+' 桶合计填写。'};
  const unit=lineUnitPrice(cents,count);
  const text=count+' 桶合计 '+yuan(cents)+'，折合 '+(cents%count?'约 ':'')+'¥'+unit+'/桶';
  if(converted) return {text:entry.atCount===count?text:'桶数已改，总额仍按 '+entry.atCount+' 桶换算。请复核。'+text,
    action:'撤销换算',next:entry.typed};
  if(!entry||entry.converted!==undefined||entry.typed!==value||cents*count>9999999999)return {text};
  return {text,action:'若填的是单价，改为 '+yuan(cents)+' × '+count+' 桶 = '+yuan(cents*count),
    next:(cents*count/100).toFixed(2)};
}

type Props={
  count:number;value:string;onChange:(value:string)=>void;
  disabled?:boolean;review?:boolean;line?:number;
};

export function OrderAmountEntry({count,value,onChange,disabled,review,line}:Props) {
  const [entry,setEntry]=useState<Entry>();
  const check=lineCheck(value,count,entry);
  const fields={disabled,type:'number',inputMode:'decimal' as const,min:'0.01',step:'0.01',value,
    onChange:(event:React.ChangeEvent<HTMLInputElement>)=>{
      const typed=event.target.value;
      setEntry({typed});onChange(typed);
    }};
  return <>
    {line!==undefined?<label className="preorder-paid-amount"><span>本款实付金额（元）</span>
      <Input {...fields} aria-label={'明细 '+line+' 实付金额'}/>
    </label>:<label className="obe-price">本款订购总额（元）<input {...fields} max="99999999.99" placeholder="待补"/></label>}
    {check&&!disabled&&<div className="order-amount-check">
      <span role="status">{check.text}</span>
      {!review&&check.next!==undefined&&<button type="button" onClick={()=>{
        if(check.next===undefined||!entry)return;
        setEntry(entry.converted?{typed:entry.typed}:{typed:value,converted:check.next,atCount:count});
        onChange(check.next);
      }}>{check.action}</button>}
    </div>}
  </>;
}
