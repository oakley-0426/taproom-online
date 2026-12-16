'use client';
import {useEffect,useId,useRef,useState,type RefObject} from 'react';
import {observe,observationId} from './operations-observation-client';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import './searchable-master-select.css';

const normalize=(value:string)=>value.normalize('NFKC').replace(/\s+/g,'').toLocaleLowerCase('zh-CN');
export default function SearchableMasterSelect({label,value,placeholder,options,disabled,canCreate,createLabel,onSelect,onCreate,showCreate=true,defaultOpen=false,interactionBoundary,pendingDraft,emptyLabel='未找到匹配项'}:{label:string;value:string;placeholder:string;pendingDraft?:{label:string;name:string};options:{id:string;label:string;disabled?:boolean;badge?:string}[];disabled:boolean;canCreate:boolean;createLabel:string;onSelect:(id:string)=>void;onCreate:()=>void;emptyLabel?:string;showCreate?:boolean;defaultOpen?:boolean;interactionBoundary?:RefObject<HTMLElement|null>}){
 const [open,setOpen]=useState(defaultOpen),[search,setSearch]=useState(''),id=useId();
 const root=useRef<HTMLDivElement>(null);
 useEffect(()=>{
   if(!open)return;
   const dismissOutside=(event:Event)=>{
     // An inline list shares its dialog with confirmation and cancellation
     // controls. Keep those stable until the control receives its click.
     const boundary=interactionBoundary?.current||root.current;
     if(event.target instanceof Node&&!boundary?.contains(event.target))setOpen(false);
   };
   // A pointer can blur the search input without focusing the pressed button.
   // Leave it mounted until click, and dismiss on an actual outside interaction.
   document.addEventListener('pointerdown',dismissOutside,true);
   document.addEventListener('focusin',dismissOutside,true);
   return ()=>{
     document.removeEventListener('pointerdown',dismissOutside,true);
     document.removeEventListener('focusin',dismissOutside,true);
   };
 },[open,interactionBoundary]);
 const matches=options.filter(option=>normalize(option.label).includes(normalize(search)));
 const observationTask=useRef('');if(!observationTask.current)observationTask.current=observationId();
 useEffect(()=>{if(!open||disabled||!search.trim()||matches.length)return;const timer=setTimeout(()=>observe({taskId:observationTask.current,module:'catalog',type:'search_empty',action:'master_option_search'}),800);return()=>clearTimeout(timer);},[open,disabled,search,matches.length]);
 return <div ref={root} className="purchase-master-select" onKeyDown={event=>{if(event.key==='Escape'){setOpen(false);event.currentTarget.querySelector<HTMLButtonElement>('[role=combobox]')?.focus();event.stopPropagation();}if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();if(!open){setOpen(true);return;}const buttons=[...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=option]:not(:disabled)')],current=buttons.indexOf(event.target as HTMLButtonElement);buttons[(current+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();}}}>
  <Button type="button" variant="outline" role="combobox" aria-label={label} aria-expanded={open&&!disabled} aria-controls={id} aria-haspopup="listbox" className="purchase-master-trigger" data-pending-new={pendingDraft?true:undefined} aria-describedby={pendingDraft?id+'-draft':undefined} disabled={disabled} onClick={()=>{setSearch('');setOpen(!open);}}><span>{pendingDraft?<span id={id+'-draft'} className="purchase-master-draft"><span className="purchase-master-draft-heading"><span className="purchase-master-draft-badge">＋ {pendingDraft.label}</span><span className="purchase-master-draft-status">待保存</span></span><span className="purchase-master-draft-name">{pendingDraft.name||'请填写酒款名称'}</span><span className="purchase-master-draft-help">本单确认后新增 · 点击可改选已有酒款</span></span>:options.find(option=>option.id===value)?.label||placeholder}</span><span aria-hidden="true">⌄</span></Button>
  {open&&!disabled&&<div className="purchase-master-menu">{pendingDraft&&<p className="purchase-master-draft-menu">当前为新增酒款草稿，选择已有酒款将替换此草稿。</p>}<Input autoFocus aria-label={`搜索${label}`} placeholder="输入名称搜索" value={search} onChange={event=>setSearch(event.target.value)}/><div id={id} role="listbox" aria-label={label+'选项'}>{matches.map(option=><button key={option.id} type="button" role="option" data-badged={option.badge?true:undefined} disabled={option.disabled} aria-selected={option.id===value} onClick={()=>{onSelect(option.id);setOpen(false);}}>{option.badge&&<span className="purchase-option-badge">{option.badge}</span>}{option.label}</button>)}{!matches.length&&<p role="status">{search.trim()?'未找到匹配项':emptyLabel}</p>}</div>{showCreate&&<><Button type="button" variant="ghost" disabled={!canCreate} onClick={()=>{onCreate();setOpen(false);}}>＋ {createLabel}</Button>{!canCreate&&<small>当前账号没有新增权限</small>}</>}</div>}
 </div>;
}

