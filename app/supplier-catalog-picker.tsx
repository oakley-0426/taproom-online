'use client';
import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {can,type Permission} from '@/lib/permissions';
import {supplierItemIdentity} from '@/lib/supplier-intake-contract.mjs';
import {useUnsavedChanges} from './use-unsaved-changes';
import './supplier-catalog-picker.css';

type Fields=Record<string,string>;
type CatalogItem={id:string;version:number;supplierId:string;supplierName:string;beerId?:string|null;fields:Fields;images?:{id:string;name:string;url:string}[];source?:string};
type Selected={item:CatalogItem;count:string};
type Pending={key:string;body:{action:'send';items:{libraryId:string;libraryVersion:number;supplierId:string;count:number}[];expectedArrivalDate:string;notes:string}};
type ReplyLine={id:string;availableCount:number;quotedPrice:string;expectedArrivalDate:string};
type Demand={id:string;number:string;version:number;status:string;supplierName:string;createdAt:string;expectedArrivalDate:string;notes:string;items:{id:string;count:number;fields:Fields}[];reply?:{notes:string;items:ReplyLine[]};submissionId?:string;orderHref?:string};
type Pagination={page:number;pages:number;total:number};
const initialPage:Pagination={page:1,pages:1,total:0};
const readable=(me:{permissions:Permission[];mustChangePassword?:boolean})=>['supplier.view','beer.view','purchase.view'].every(permission=>can(me,permission as Permission));
const validDate=(value:string)=>!value||/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
function draftLines(value:unknown):Selected[]{
 if(!Array.isArray(value))return [];
 return value.slice(0,20).filter(row=>row&&typeof row.count==='string'&&row.item&&typeof row.item.id==='string'&&typeof row.item.supplierId==='string'&&typeof row.item.supplierName==='string'&&Number.isSafeInteger(row.item.version)&&row.item.fields&&typeof row.item.fields.beerName==='string');
}
export default function SupplierCatalogPicker({me,suppliers,disabled=false,onActiveChange}:{me:{id:string;permissions:Permission[];mustChangePassword?:boolean};suppliers:{_id:string;name:string;status?:string}[];disabled?:boolean;onActiveChange?:(active:boolean)=>void}){
 const [open,setOpen]=useState(false),[view,setView]=useState<'catalog'|'history'>('catalog'),[query,setQuery]=useState(''),[filter,setFilter]=useState(''),[page,setPage]=useState(1),[refresh,setRefresh]=useState(0);
 const [rows,setRows]=useState<CatalogItem[]>([]),[pagination,setPagination]=useState(initialPage),[loading,setLoading]=useState(false),[error,setError]=useState(''),[catalogError,setCatalogError]=useState(''),[draftError,setDraftError]=useState(''),[notice,setNotice]=useState('');
 const [selected,setSelected]=useState<Selected[]>([]),[arrival,setArrival]=useState(''),[notes,setNotes]=useState(''),[review,setReview]=useState(false),[pending,setPending]=useState<Pending|null>(null),[sending,setSending]=useState(false),[ready,setReady]=useState(false);
 const [demands,setDemands]=useState<Demand[]>([]),[demandPage,setDemandPage]=useState(1),[demandPagination,setDemandPagination]=useState(initialPage),[demandLoading,setDemandLoading]=useState(false),[demandError,setDemandError]=useState('');
 const storageKey='taproom:supplier-demand:'+encodeURIComponent(me.id)+':'+[...me.permissions].sort().join(','),alive=useRef(true),saving=useRef(false),activeCallback=useRef(onActiveChange),region=useRef<HTMLElement|null>(null),catalogTicket=useRef(0),historyTicket=useRef(0);
 activeCallback.current=onActiveChange;
 const allowed=readable(me),canSend=allowed&&can(me,'purchase.edit'),frozen=!!pending||sending,dirty=selected.length>0||!!arrival||!!notes||!!pending;
 useUnsavedChanges(open&&dirty,sending||!!pending,'供应商采购需求');
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;catalogTicket.current++;historyTicket.current++;activeCallback.current?.(false);};},[]);
 useEffect(()=>{try{const raw=sessionStorage.getItem(storageKey);if(raw){const draft=JSON.parse(raw),lines=draftLines(draft.selected);setSelected(lines);setArrival(typeof draft.arrival==='string'?draft.arrival.slice(0,10):'');setNotes(typeof draft.notes==='string'?draft.notes.slice(0,2000):'');if(draft.pending&&typeof draft.pending.key==='string'&&draft.pending.body?.action==='send'&&Array.isArray(draft.pending.body.items)){setPending(draft.pending);setNotice('已恢复待核对的发送请求，请重试取得原回执。');}else if(lines.length)setNotice('已恢复本账号的选品草稿。');if(lines.length||draft.pending){setOpen(true);activeCallback.current?.(true);}}}catch{setError('本机草稿无法读取，可重新选品；如此前发送结果未知，请先查看采购需求记录。');}setReady(true);},[storageKey]);
 useEffect(()=>{if(!ready)return;try{if(dirty)sessionStorage.setItem(storageKey,JSON.stringify({selected,arrival,notes,pending}));else sessionStorage.removeItem(storageKey);}catch{setError('本机草稿未能保存，请保留页面；发送前会再次检查存储。');}},[ready,storageKey,selected,arrival,notes,pending,dirty]);
 useEffect(()=>{if(open){region.current?.focus({preventScroll:true});}},[open]);
 useEffect(()=>{
  if(!open||!allowed||view!=='catalog')return;
  const ticket=++catalogTicket.current,abort=new AbortController();setLoading(true);setRows([]);setCatalogError('');
  const params=new URLSearchParams({q:query,supplierId:filter,page:String(page),pageSize:'12'});
  fetch('/api/supplier-catalog?'+params,{cache:'no-store',signal:abort.signal}).then(async response=>{const result=await response.json();if(abort.signal.aborted||ticket!==catalogTicket.current)return;if(!response.ok){if([401,403].includes(response.status))setRows([]);throw Error(result.message||'选品目录读取失败');}setRows(result.items||[]);setPagination(result.pagination||initialPage);}).catch(issue=>{if(!abort.signal.aborted&&ticket===catalogTicket.current)setCatalogError(issue.message||'选品目录读取失败，请重试');}).finally(()=>{if(!abort.signal.aborted&&ticket===catalogTicket.current)setLoading(false);});
  return()=>abort.abort();
 },[open,allowed,view,query,filter,page,refresh]);
 useEffect(()=>{
  if(!open||!allowed)return;
  const ticket=++historyTicket.current,abort=new AbortController();setDemandLoading(true);setDemandError('');
  fetch('/api/purchase-demands?page='+demandPage+'&pageSize=10',{cache:'no-store',signal:abort.signal}).then(async response=>{const result=await response.json();if(abort.signal.aborted||ticket!==historyTicket.current)return;if(!response.ok){if([401,403].includes(response.status))setDemands([]);throw Error(result.message||'采购需求记录读取失败');}setDemands(result.items||[]);setDemandPagination(result.pagination||initialPage);}).catch(issue=>{if(!abort.signal.aborted&&ticket===historyTicket.current)setDemandError(issue.message||'采购需求记录读取失败');}).finally(()=>{if(!abort.signal.aborted&&ticket===historyTicket.current)setDemandLoading(false);});
  return()=>abort.abort();
 },[open,allowed,demandPage,refresh]);
 useEffect(()=>{if(!open||!allowed||sending||pending)return;const reread=()=>{if(!document.hidden&&!saving.current)setRefresh(value=>value+1);};const timer=window.setInterval(reread,12000);window.addEventListener('focus',reread);document.addEventListener('visibilitychange',reread);return()=>{window.clearInterval(timer);window.removeEventListener('focus',reread);document.removeEventListener('visibilitychange',reread);};},[open,allowed,sending,pending]);
 function edit(){setReview(false);setError('');setDraftError('');setNotice('');}
 function toggle(item:CatalogItem){if(frozen||!canSend)return;edit();setSelected(current=>{if(current.some(row=>row.item.id===item.id))return current.filter(row=>row.item.id!==item.id);if(current.length>=20){setError('每次最多选择20款酒品');return current;}return [...current,{item,count:'1'}];});}
 function close(){if(sending||pending)return;setOpen(false);activeCallback.current?.(false);setReview(false);}
 async function send(){
  if(saving.current||disabled||!canSend)return;
  setError('');setDraftError('');let request=pending;
  if(!request){
   if(!selected.length){setError('请先选择至少一款酒品');return;}
   if(!validDate(arrival)){setError('请填写有效的期望到货日期');return;}
   if(selected.some(row=>!/^\d+$/.test(row.count)||Number(row.count)<1||Number(row.count)>100)){setError('每款需求数量须为1—100桶的整数');return;}
   const identities=new Set<string>();for(const row of selected){const identity=supplierItemIdentity(row.item.fields);if(identity===null)continue;const scoped=JSON.stringify([row.item.supplierId,identity]);if(identities.has(scoped)){setDraftError('同一供应商存在同酒款、同规格、同版本的重复选品。请保留一条并合并需求数量后再核对。');return;}identities.add(scoped);}
   if(!review){setReview(true);return;}
   request={key:'demand-'+crypto.randomUUID(),body:{action:'send',items:selected.map(row=>({libraryId:row.item.id,libraryVersion:row.item.version,supplierId:row.item.supplierId,count:Number(row.count)})),expectedArrivalDate:arrival,notes:notes.trim()}};
   try{sessionStorage.setItem(storageKey,JSON.stringify({selected,arrival,notes,pending:request}));}catch{setError('发送标识无法保存到本机，本次尚未发送。请检查存储后重试。');return;}
   setPending(request);
  }
  saving.current=true;setSending(true);
  try{
   const response=await fetch('/api/purchase-demands',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':request.key},body:JSON.stringify(request.body)});
   const result=await response.json();if(!alive.current)return;
   if(!response.ok){if(result.definitiveRejection===true&&response.status>=400&&response.status<500&&![401,403].includes(response.status)){setPending(null);setReview(false);}throw Error(result.message||'尚未取得发送成功回执');}
   if(result.ok!==true)throw Error('尚未取得明确的发送成功回执，请重试核对原请求');
   // A later history-read failure must not turn this successful send into an unknown send.
   try{sessionStorage.removeItem(storageKey);}catch{}setPending(null);setSelected([]);setArrival('');setNotes('');setReview(false);setNotice('采购需求已发送，等待对应供应商回复。');setView('history');setDemandPage(1);setRefresh(value=>value+1);
  }catch(issue){if(alive.current)setError((issue as Error).message||'发送结果待核对，请重试原请求');}
  finally{saving.current=false;if(alive.current)setSending(false);}
 }
 if(!allowed)return null;
 if(!open)return <Button type="button" variant="outline" disabled={disabled} aria-expanded="false" onClick={()=>{setOpen(true);activeCallback.current?.(true);}}>供应商选品 / 采购需求{dirty?' · 有草稿':''}</Button>;
 const groups=[...new Set(selected.map(row=>row.item.supplierId))];
 return <section className="supplier-catalog-picker" ref={region} tabIndex={-1} aria-label="供应商选品与采购需求">
  <header className="supplier-catalog-heading"><div><h2>供应商选品</h2><p>从供应商维护的酒品库选择酒款，填写数量后发送采购需求。</p></div><Button type="button" variant="ghost" disabled={sending||!!pending} onClick={close}>收起并保留草稿</Button></header>
  <div className="supplier-catalog-tabs" role="tablist" aria-label="选品与需求记录"><button type="button" role="tab" aria-selected={view==='catalog'} disabled={sending} onClick={()=>setView('catalog')}>选品目录</button><button type="button" role="tab" aria-selected={view==='history'} disabled={sending} onClick={()=>setView('history')}>已发送需求</button></div>
  {error&&<p role="alert" className="error-box">{error}</p>}{catalogError&&view==='catalog'&&<p role="alert" className="error-box">{catalogError}</p>}{notice&&<p role="status" className="notice">{notice}</p>}{pending&&<p className="info-box" role="status">原发送请求已保留。请重试并核对同一请求，取得回执后再发起新需求。</p>}
  {view==='catalog'&&<>
   <div className="supplier-catalog-filters"><label>搜索酒款、品牌或风格<Input type="search" maxLength={200} value={query} onChange={event=>{setQuery(event.target.value);setPage(1);}}/></label><label>供应商<select aria-label="供应商" value={filter} onChange={event=>{setFilter(event.target.value);setPage(1);}}><option value="">全部供应商</option>{suppliers.filter(item=>item.status!=='inactive').map(item=><option key={item._id} value={item._id}>{item.name}</option>)}</select></label><Button type="button" variant="outline" disabled={loading} onClick={()=>setRefresh(value=>value+1)}>刷新目录</Button></div>
   {loading?<p role="status">正在读取供应商酒品…</p>:rows.length===0?<p className="info-box">暂无匹配酒品。供应商在酒款资料库保存资料后，门店即可在这里选品；可调整筛选或刷新目录。</p>:<div className="supplier-catalog-grid">{rows.map(item=>{const chosen=selected.some(row=>row.item.id===item.id);return <article className="supplier-catalog-card" key={item.id} data-library-id={item.id}><p className="supplier-catalog-owner">{item.supplierName}</p><h3>{item.fields.beerName||'待补酒名'}</h3>{item.fields.englishName&&<p className="muted">{item.fields.englishName}</p>}<p>{item.fields.brewery||'品牌待补'} · {item.fields.style||'风格待补'}</p><p>{item.fields.liters||'?'} L · {item.fields.packageSpec||'规格待补'}{item.fields.productVersion?' · '+item.fields.productVersion:''}</p>{item.images?.length?<div className="supplier-catalog-images">{item.images.map(image=><a key={image.id} href={image.url} target="_blank" rel="noreferrer"><img src={image.url} alt={image.name||item.fields.beerName+' 酒标图'} loading="lazy"/></a>)}</div>:null}{item.fields.quotedPrice&&<p>供应商单桶报价：¥{item.fields.quotedPrice} / 桶<small> · 本次下单仍由供应商回复并经门店确认</small></p>}<details><summary>酒品资料与报价依据</summary><dl>{[['产地',item.fields.origin],['酒精度',item.fields.abv?item.fields.abv+'%':''],['苦度 IBU',item.fields.ibu],['酒款介绍',item.fields.description],['原料／过敏原',item.fields.ingredients],['储存建议',item.fields.storageAdvice],['原表评分',item.fields.untappdRating],['评分人数',item.fields.untappdRatingCount],['评分来源',item.fields.untappdSource],['包装日期',item.fields.packagedDate],['保质说明',item.fields.bestBefore],['供货状态（不等于库存）',item.fields.availability],['酒标包装容量',item.fields.labelVolume],['报价币种',item.fields.quoteCurrency],['单桶计价依据',item.fields.quoteBasis],['原表报价',item.fields.quoteSource]].filter(([,value])=>value).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></details>{canSend&&<Button type="button" variant={chosen?'default':'outline'} disabled={disabled||frozen} aria-pressed={chosen} onClick={()=>toggle(item)}>{chosen?'已选 · 移除':'加入采购需求'}</Button>}</article>;})}</div>}
   <div className="supplier-catalog-pagination"><Button type="button" variant="outline" disabled={loading||pagination.page<=1} onClick={()=>setPage(pagination.page-1)}>上一页</Button><span>第 {pagination.page} / {pagination.pages} 页 · {pagination.total} 款</span><Button type="button" variant="outline" disabled={loading||pagination.page>=pagination.pages} onClick={()=>setPage(pagination.page+1)}>下一页</Button></div>
  </>}
  {canSend&&(selected.length>0||pending)&&<section className="supplier-catalog-basket" aria-label="采购需求草稿"><h3>{review?'核对采购需求':'已选酒品'} · {selected.length} 款</h3>{draftError&&<p role="alert" className="error-box">{draftError}</p>}<p>将按 {groups.length} 家供应商分别发送；报价与可供数量由供应商回复。</p><fieldset disabled={disabled||frozen||review}>{selected.map(row=><div className="supplier-catalog-basket-line" key={row.item.id}><div><strong>{row.item.fields.beerName}</strong><small>{row.item.supplierName} · {row.item.fields.liters||'?'} L · {row.item.fields.packageSpec||'规格待补'}{row.item.fields.productVersion?' · '+row.item.fields.productVersion:''}</small></div><label>需求桶数<Input aria-label={row.item.supplierName+' '+row.item.fields.beerName+' 需求桶数'} type="number" min="1" max="100" step="1" value={row.count} onChange={event=>{const value=event.target.value;edit();setSelected(items=>items.map(item=>item.item.id===row.item.id?{...item,count:value}:item));}}/></label><Button type="button" variant="ghost" onClick={()=>toggle(row.item)}>移除</Button></div>)}<div className="supplier-catalog-filters"><label>期望到货日期（选填）<Input type="date" value={arrival} onChange={event=>{edit();setArrival(event.target.value);}}/></label><label>采购需求备注（选填）<textarea aria-label="采购需求备注（选填）" maxLength={2000} rows={2} value={notes} onChange={event=>{edit();setNotes(event.target.value);}}/></label></div></fieldset><div className="supplier-catalog-actions"><Button type="button" disabled={disabled||sending} onClick={()=>void send()}>{sending?'正在发送…':pending?'重试并核对原发送':review?'确认发送给供应商':'核对采购需求'}</Button>{review&&!frozen&&<Button type="button" variant="outline" disabled={disabled} onClick={()=>setReview(false)}>返回修改</Button>}{!frozen&&<Button type="button" variant="ghost" disabled={disabled} onClick={()=>{if(confirm('确认清空这份尚未发送的选品草稿？')){setSelected([]);setArrival('');setNotes('');edit();}}}>清空草稿</Button>}</div></section>}
  {view==='history'&&<section aria-label="已发送采购需求"><div className="supplier-catalog-heading"><h3>采购需求记录</h3><Button type="button" variant="outline" disabled={demandLoading} onClick={()=>setRefresh(value=>value+1)}>刷新状态</Button></div>{demandError&&<p role="alert" className="error-box">{demandError}</p>}{demandLoading&&<p role="status">正在读取采购需求…</p>}{!demandLoading&&!demandError&&!demands.length&&<p>暂无采购需求记录。</p>}<div className="supplier-demand-history">{demands.map(demand=><article key={demand.id}><header><div><h4>{demand.supplierName} · {demand.number||demand.id}</h4><small>{new Date(demand.createdAt).toLocaleString('zh-CN',{hour12:false})}</small></div><strong>{demand.status==='replied'?'供应商已回复':'待供应商回复'}</strong></header>{demand.expectedArrivalDate&&<p>期望到货：{demand.expectedArrivalDate}</p>}{demand.notes&&<p>门店备注：{demand.notes}</p>}{demand.items.map(line=>{const reply=demand.reply?.items.find(item=>item.id===line.id);return <div className="supplier-demand-history-line" key={line.id}><strong>{line.fields.beerName}</strong><span>{line.fields.liters||'?'} L · {line.fields.packageSpec||'规格待补'} · 需求 {line.count} 桶</span>{reply&&<span>可供 {reply.availableCount} 桶{reply.availableCount>0?' · ¥ '+reply.quotedPrice+' / 桶':''}{reply.expectedArrivalDate?' · 预计到货 '+reply.expectedArrivalDate:''}</span>}</div>;})}{demand.reply?.notes&&<p>供应商备注：{demand.reply.notes}</p>}{demand.submissionId&&<p>供货回复已进入原订单核对流程。<a href={/^\/orders\?supplierOrder=supplier-submission-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(demand.orderHref||'')?demand.orderHref:'/orders?supplierOrder='+encodeURIComponent(demand.submissionId)}>查看并核对订单</a></p>}</article>)}</div><div className="supplier-catalog-pagination"><Button type="button" variant="outline" disabled={demandLoading||demandPagination.page<=1} onClick={()=>setDemandPage(demandPagination.page-1)}>上一页</Button><span>第 {demandPagination.page} / {demandPagination.pages} 页 · {demandPagination.total} 单</span><Button type="button" variant="outline" disabled={demandLoading||demandPagination.page>=demandPagination.pages} onClick={()=>setDemandPage(demandPagination.page+1)}>下一页</Button></div></section>}
 </section>;
}
