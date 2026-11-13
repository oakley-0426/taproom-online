'use client';
import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import type {SearchOutcome} from '@/lib/catalog-search';

type SavedSearch={id:string;query:string;createdAt:string;identity:string;english?:string;breweryEnglish?:string};
export default function CatalogSavedSearches({name,scopeKey,disabled,compact=false,onLoad}:{name:string;scopeKey:string;disabled:boolean;compact?:boolean;onLoad:(outcome:SearchOutcome,id:string)=>void}){
 const [items,setItems]=useState<SavedSearch[]|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const active=useRef(true),request=useRef<AbortController|null>(null),identity=JSON.stringify([scopeKey,name]),latest=useRef(identity);latest.current=identity;
 useEffect(()=>{active.current=true;request.current?.abort();setItems(null);setError('');setBusy(false);return()=>{active.current=false;request.current?.abort();};},[identity]);
 async function read(id?:string){
  if(disabled||busy||!name.trim())return;
  const controller=new AbortController(),context=identity;request.current?.abort();request.current=controller;setBusy(true);setError('');
  const current=()=>active.current&&!controller.signal.aborted&&latest.current===context;
  try{
   const response=await fetch('/api/catalog/search/drafts?'+(id?'id='+encodeURIComponent(id):'name='+encodeURIComponent(name.trim())),{cache:'no-store',signal:controller.signal}),data=await response.json();
   if(!current())return;
   if(!response.ok)throw Error(data.message||'已保存搜索结果暂时无法读取，当前输入保留。');
   if(id){if(data.draft?.id!==id||!data.outcome)throw Error('未取得完整结果，当前输入保留。');onLoad(data.outcome,id);setItems(null);}
   else{if(!Array.isArray(data.drafts))throw Error('结果列表格式错误，当前输入保留。');setItems(data.drafts);}
  }catch(failure){if(current())setError(failure instanceof Error?failure.message:'读取失败，当前输入保留。');}
  finally{if(request.current===controller)request.current=null;if(current())setBusy(false);}
 }
 return <section className="catalog-inline-search-results" aria-label="已保存搜索结果">
  <Button type="button" variant="outline" disabled={disabled||busy||!name.trim()} onClick={()=>void read()}>{busy?'正在读取保存结果…':'读取已保存搜索结果'}</Button>
  {compact?<small>近7天本人结果；不会发起联网检索。</small>:<p>读取本人最近7天保留的结果，不会发起联网检索。选择后仅加载候选，核对并保存本行后才记录采用。</p>}
  {error&&<p role="alert" className="error-box">{error}</p>}
  {items&&!items.length&&<p role="status">当前条件没有可复用的已保存结果。</p>}
  {items?.map(item=><article key={item.id}><b>{item.query}</b><p>{new Date(item.createdAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})} · {item.identity==='matched'?'原检索身份已匹配':'身份或版本仍需核对'}</p>{(item.english||item.breweryEnglish)&&<p>{[item.english,item.breweryEnglish].filter(Boolean).join(' · ')}</p>}<Button type="button" variant="outline" disabled={disabled||busy} onClick={()=>void read(item.id)}>载入此结果</Button></article>)}
 </section>;
}
