'use client';

import {useState} from 'react';
import {Input} from '@/components/ui/input';

export default function ArrivalField({label,value,onChange,disabled=false}:{label:string;value:string;onChange:(date:string)=>void;disabled?:boolean}){
 const [precision,setPrecision]=useState<'date'|'month'>(value.length===7?'month':'date');
 const mode=value?(value.length===7?'month':'date'):precision;
 return <div className="preorder-arrival"><label>{label}
   <select aria-label={label+'精度'} disabled={disabled} value={mode} onChange={event=>{
     const next=event.target.value as 'date'|'month';setPrecision(next);
     onChange(next==='month'?value.slice(0,7):'');
   }}><option value="date">具体日期</option><option value="month">月份 · 日期待定</option></select></label>
   <Input aria-label={label} type={mode} value={value} disabled={disabled} onChange={event=>onChange(event.target.value)}/>
 </div>;
}
