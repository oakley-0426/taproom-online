'use client';
import {useEffect,useRef,useState} from 'react';
import {useUnsavedChanges} from '../use-unsaved-changes';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {classificationChoices,classificationPatch,origins,type ClassificationOption} from '@/lib/catalog-classifications';
import {styles} from '@/lib/domain';
import type {PreparationForms} from '@/lib/preparation-types';

type Props={kind:'style'|'origin';base:string;label:string;options:ClassificationOption[];ready:boolean;readError:string;issue:string;disabled:boolean;canAdd:boolean;onChange:(patch:PreparationForms)=>void;onAdded:(option:ClassificationOption)=>void;onBusy:(busy:boolean)=>void};
/** Catalogue labels always travel with their registered base; failed creation keeps the user's text. */
export default function PreparationClassificationField({kind,base,label,options,ready,readError,issue,disabled,canAdd,onChange,onAdded,onBusy}:Props){
 const title=kind==='style'?'酒型':'产地',id='prep-'+kind,value=label||base;
 const [adding,setAdding]=useState(false),[name,setName]=useState(''),[parent,setParent]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const alive=useRef(true),onBusyRef=useRef(onBusy);onBusyRef.current=onBusy;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;onBusyRef.current(false);};},[]);
 useUnsavedChanges(adding,busy,'分类选项');
 useEffect(()=>{setError('');},[value]);
 async function add(){if(busy||disabled||!canAdd)return;setBusy(true);onBusyRef.current(true);setError('');try{const response=await fetch('/api/catalog',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'classification',kind,name,base:parent})}),data=await response.json();if(!alive.current)return;if(!response.ok)throw Error(data.message||'分类选项尚未保存');const option={kind:data.kind,name:data.name,base:data.base} as ClassificationOption;onAdded(option);onChange(classificationPatch(kind,option.name,[...options,option]));setAdding(false);setName('');setParent('');}catch(failure){if(alive.current)setError((failure as Error).message+'；填写内容已保留，可核对后重试。');}finally{if(alive.current){setBusy(false);onBusyRef.current(false);}}}
 const choices=classificationChoices(kind,options);
 return <div className="prep-field prep-classification-field"><label htmlFor={id}>{title}</label><div className="catalog-dropdown"><select id={id} aria-label={'准备'+title} aria-invalid={!!issue} aria-describedby={id+'-help'} value={value} disabled={disabled||busy||!ready} onChange={event=>onChange(classificationPatch(kind,event.target.value,options))}>{value&&!choices.some(option=>option.value===value)&&<option value={value}>{value}（待核对）</option>}{choices.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select>{canAdd&&<button type="button" disabled={disabled||busy||!ready} onClick={()=>{setAdding(true);setName(label);setParent('');setError('');}} aria-label={'新增'+title+'选项'}>＋ 新增</button>}</div><small id={id+'-help'} role={issue||readError?'alert':'status'}>{readError||(!ready?'正在读取分类目录…':issue|| (label?`所属基础分类：${base}`:'已选择基础分类'))}{issue&&!canAdd&&' 请联系有资料维护权限的人员登记新选项，或选择已有分类。'}</small>{adding&&<div className="prep-classification-create" role="group" aria-label={'新增'+title+'选项'}><label>详细{title}名称<Input aria-label={'新增'+title+'名称'} value={name} maxLength={100} disabled={busy} onChange={event=>setName(event.target.value)}/></label><label>所属基础分类<select aria-label={'新增'+title+'所属基础分类'} value={parent} disabled={busy} onChange={event=>setParent(event.target.value)}><option value="">请选择所属分类</option>{(kind==='style'?styles:origins).map(item=><option key={item}>{item}</option>)}</select></label>{error&&<p role="alert">{error}</p>}<Button type="button" disabled={busy||disabled||!name.trim()||!parent} onClick={()=>void add()}>{busy?'正在保存选项…':'保存选项并采用'}</Button><Button type="button" variant="outline" disabled={busy} onClick={()=>setAdding(false)}>取消新增</Button></div>}<div data-beer-info-field={kind}/></div>;
}
