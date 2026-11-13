'use client';

import {useEffect,useRef,useState,type ReactNode} from 'react';
import dynamic from 'next/dynamic';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {can,type Permission} from '@/lib/permissions';
import type {FeishuApprovalKind,FeishuApprovalSourceView,FeishuApprovalWorkspace,FeishuApprovalSyncResult,FeishuApprovalFileView} from '@/lib/feishu-approval-types';
import {confirmDiscardChanges,useUnsavedChanges} from './use-unsaved-changes';
import {BookingDefinitionLink} from './booking-definition-check';
import './feishu-approval-import.css';

const AttachmentOrderPanel=dynamic(()=>import('./tap-control-panel'),{
 loading:()=><p role="status">正在打开附件办理区…</p>,
});
type Attachment={sourceId:string;versionId:string;fileId:string};

type Identity={id:string;permissions:Permission[];mustChangePassword?:boolean};
type Props={me:Identity;busy:boolean;onBeforeOpen?:()=>boolean;onActiveChange?:(active:boolean)=>void;onImportBusy?:(busy:boolean)=>boolean};
type Selection={sourceId:string;versionId:string;orderId:string;action:'link'|'unlink';confirmed:boolean};
type Operation={identity:string;body:{action:'link'|'unlink';sourceId:string;versionId:string;orderId:string;revision:number;confirmed:true};json:string;key:string};
type Cursor={kind:FeishuApprovalKind;from:number;to:number;pageToken:string;seen:string[]};
const endpoint='/api/procurement/imports/feishu';
const required:Permission[]=['purchase.view','purchase.edit','supplier.view','beer.view'];
const identityOf=(me:Identity)=>JSON.stringify([me.id,[...me.permissions].sort(),me.mustChangePassword===true]);
const labelKind=(kind:FeishuApprovalKind)=>kind==='purchase'?'采购审批':'付款审批';
const approvalTimeFormat=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const approvalDayFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
function dateText(value:number){
 const ms=value<1e12?value*1000:value;
 return Number.isFinite(value)&&value>0&&ms<=8640000000000000?approvalTimeFormat.format(ms):'未提供';
}
function fieldValue(field:FeishuApprovalSourceView['fields'][number]){
 const raw=field.text.trim();
 if(!/^date(?:V\d+)?$/i.test(field.type))return raw;
 if(/^\d{4}-\d{2}-\d{2}$/.test(raw))return raw;
 const ms=/^\d{10}(?:\d{3})?$/.test(raw)?Number(raw)*(raw.length===10?1000:1):
  /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:?\d\d)$/i.test(raw)?Date.parse(raw):NaN;
 return Number.isFinite(ms)?approvalDayFormat.format(ms):raw;
}
function localDay(date:Date){return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;}
export function feishuDateRange(from:string,to:string){
 const start=new Date(`${from}T00:00:00`),end=new Date(`${to}T00:00:00`);
 const first=Date.UTC(start.getFullYear(),start.getMonth(),start.getDate()),last=Date.UTC(end.getFullYear(),end.getMonth(),end.getDate());
 if(!from||!to||!Number.isFinite(first)||!Number.isFinite(last)||localDay(start)!==from||localDay(end)!==to)throw Error('请填写有效的审批创建日期。');
 if(last<first)throw Error('结束日期不能早于开始日期。');
 if((last-first)/86400000+1>30)throw Error('每次同步最多选择 30 个创建日期，请分段读取历史单据。');
 end.setDate(end.getDate()+1);
 if(end.getTime()-start.getTime()>30*86400000)throw Error('此时区的查询跨度超过 30 天，请缩短结束日期。');
 return {from:start.getTime(),to:end.getTime()};
}
function isWorkspace(data:unknown):data is FeishuApprovalWorkspace{
 const value=data as FeishuApprovalWorkspace;
 return !!value&&!!value.capability&&Array.isArray(value.sources)&&Array.isArray(value.orders)&&Number.isInteger(value.revision);
}
function operationSeen(operation:Operation,workspace:FeishuApprovalWorkspace){
 const source=workspace.sources.find(item=>item.id===operation.body.sourceId);if(!source)return false;
 return operation.body.action==='link'?source.links.some(link=>link.orderId===operation.body.orderId&&link.versionId===operation.body.versionId):!source.links.some(link=>link.orderId===operation.body.orderId);
}

export default function FeishuApprovalImport({me,busy,onBeforeOpen,onActiveChange,onImportBusy}:Props){
 const identity=identityOf(me),allowed=required.every(permission=>can(me,permission));
 const [open,setOpen]=useState(false),[binding,setBinding]=useState(identity),[workspace,setWorkspace]=useState<FeishuApprovalWorkspace|null>(null);
 const [kind,setKind]=useState<FeishuApprovalKind>('purchase'),[from,setFrom]=useState(()=>{const date=new Date();date.setDate(date.getDate()-6);return localDay(date);}),[to,setTo]=useState(()=>localDay(new Date()));
 const [phase,setPhase]=useState<'idle'|'reading'|'syncing'|'refreshing'|'saving'|'checking'|'unknown'>('idle');
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[cursor,setCursor]=useState<Cursor|null>(null),[selectedId,setSelectedId]=useState('');
 const [selection,setSelection]=useState<Selection|null>(null),[frozen,setFrozen]=useState<Operation|null>(null);
 const [attachment,setAttachment]=useState<Attachment|null>(null);
 const [attachmentState,setAttachmentState]=useState({dirty:false,locked:false});
 const attachmentSaved=useRef(false);
 const currentIdentity=useRef(identity),generation=useRef(0),mounted=useRef(true),working=useRef(false),controller=useRef<AbortController|null>(null),pending=useRef<Operation|null>(null),ownedLock=useRef<((busy:boolean)=>boolean)|null>(null);
 const activeCallback=useRef(onActiveChange);activeCallback.current=onActiveChange;
 if(currentIdentity.current!==identity){currentIdentity.current=identity;generation.current+=1;}
 const contextValid=allowed&&binding===identity,dirty=open&&contextValid&&(!!selection||!!frozen),running=phase!=='idle'&&phase!=='unknown';
 useUnsavedChanges(dirty,open&&running,'飞书审批资料关联');
 function release(){ownedLock.current?.(false);ownedLock.current=null;}
 function clearAttachment(){
  setAttachment(null);setAttachmentState({dirty:false,locked:false});attachmentSaved.current=false;
 }
 function openAttachment(source:FeishuApprovalSourceView,file:FeishuApprovalFileView){
  if(attachment||busy||running||frozen||!contextValid)return;
  setAttachment({sourceId:source.id,versionId:source.versionId,fileId:file.id});
 }
 function closeAttachment(){
  if(attachmentState.locked||attachmentState.dirty&&!confirmDiscardChanges('此附件的订购明细'))return;
  const refreshOrders=attachmentSaved.current;
  clearAttachment();
  if(refreshOrders)void readLocal();
 }
 function reset(){clearAttachment();generation.current+=1;controller.current?.abort();controller.current=null;working.current=false;pending.current=null;release();setWorkspace(null);setSelection(null);setFrozen(null);setCursor(null);setSelectedId('');setPhase('idle');setError('');setNotice('');}
 function invalidate(){reset();setOpen(false);setBinding(currentIdentity.current);activeCallback.current?.(false);window.dispatchEvent(new Event('taproom:identity-refresh'));}
 useEffect(()=>{if(binding!==identity||!allowed){reset();setOpen(false);setBinding(identity);activeCallback.current?.(false);}},[identity,allowed,binding]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;generation.current+=1;controller.current?.abort();release();activeCallback.current?.(false);};},[]);
 const current=(ticket:number,who:string)=>mounted.current&&generation.current===ticket&&currentIdentity.current===who;
 function beginRequest(){working.current=true;const abort=new AbortController();controller.current=abort;return {abort,ticket:generation.current,who:identity};}
 async function readLocal(check=false){
  if(working.current||!allowed||busy&&!ownedLock.current)return;
  const request=beginRequest();setPhase(check?'checking':'reading');setError('');
  try{
   const response=await fetch(endpoint,{cache:'no-store',signal:request.abort.signal});if(!current(request.ticket,request.who))return;
   if(response.status===401||response.status===403){invalidate();return;}
   const data=await response.json();if(!current(request.ticket,request.who))return;
   if(!response.ok)throw Error(data.message||'本地审批资料暂时无法读取。');
   if(!isWorkspace(data))throw Error('本地资料回执不完整，请重新读取。');
   setWorkspace(data);
   if(check&&pending.current){if(operationSeen(pending.current,data)){pending.current=null;setFrozen(null);setSelection(null);setNotice('已核对到本次操作结果；仅更新资料关联，付款与库存不变。');}else setNotice('本地资料暂未确认本次操作结果。原内容和幂等键已保留，请重试本次相同操作。');}
  }catch(error){if(current(request.ticket,request.who)&&!request.abort.signal.aborted)setError(error instanceof Error?error.message:'本地资料读取失败。');}
  finally{if(current(request.ticket,request.who)){working.current=false;controller.current=null;setPhase(pending.current?'unknown':'idle');}}
 }
 function toggle(){
  if(open){if(running||frozen)return;if(dirty&&!confirmDiscardChanges('飞书审批资料关联'))return;reset();setOpen(false);onActiveChange?.(false);return;}
  if(busy||!allowed||onBeforeOpen&&!onBeforeOpen())return;reset();setBinding(identity);setOpen(true);onActiveChange?.(true);void readLocal();
 }
 async function sync(next=false){
  if(!workspace?.capability.ready||busy||working.current||frozen||!contextValid)return;
  if(selection&&!confirmDiscardChanges('飞书审批资料关联'))return;
  let range:{from:number;to:number};try{range=feishuDateRange(from,to);}catch(error){setError((error as Error).message);return;}
  if(next&&(!cursor||cursor.kind!==kind||cursor.from!==range.from||cursor.to!==range.to)){setError('查询条件已变化，请从第一页重新同步。');setCursor(null);return;}
  const token=next?cursor!.pageToken:undefined,seen=next?[...cursor!.seen,token!]:[];
  const request=beginRequest();setPhase('syncing');setError('');setNotice('');setSelection(null);
  try{
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'sync',kind,...range,...(token?{pageToken:token}:{})}),signal:request.abort.signal});
   if(!current(request.ticket,request.who))return;
   const data:FeishuApprovalSyncResult&{code?:string}=await response.json();if(!current(request.ticket,request.who))return;
   if(response.status===401||response.status===403&&data.code!=='feishu_access_unavailable'){invalidate();return;}
   if(!response.ok)throw Error((data as any).message||'同步未完成；可以重新手动读取。');
   if(!isWorkspace(data)||!data.pagination)throw Error('同步回执不完整，请重新读取本地结果。');
   setWorkspace(data);setNotice(`本页归档 ${data.synced} 张已通过审批。${(data.warnings||[]).join('；')}`);
   const nextToken=data.pagination.pageToken;
   if(data.pagination.hasMore&&nextToken&&!seen.includes(nextToken))setCursor({kind,...range,pageToken:nextToken,seen});
   else{setCursor(null);if(data.pagination.hasMore)setError('飞书返回缺失或重复的下一页标识，已停止翻页；请缩小创建日期范围后重试。');}
  }catch(error){if(current(request.ticket,request.who)&&!request.abort.signal.aborted){setCursor(null);setError(error instanceof Error?error.message:'同步未完成。');}}
  finally{if(current(request.ticket,request.who)){working.current=false;controller.current=null;setPhase('idle');}}
 }
 async function refreshSource(source:FeishuApprovalSourceView){
  if(!workspace?.capability.ready||busy||working.current||frozen||!contextValid)return;
  if(selection&&!confirmDiscardChanges('飞书审批资料关联'))return;
  const request=beginRequest();setPhase('refreshing');setError('');setSelection(null);setNotice('');
  try{
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'refresh',id:source.id}),signal:request.abort.signal});
   if(!current(request.ticket,request.who))return;
   const data=await response.json();if(!current(request.ticket,request.who))return;
   if(response.status===401||response.status===403&&data.code!=='feishu_access_unavailable'){invalidate();return;}
   if(!response.ok)throw Error(data.message||'重新读取未完成。');if(!isWorkspace(data))throw Error('读取回执不完整，请查询本地结果。');
   setWorkspace(data);setNotice('已重新读取此审批；请核对当前原文、文件和关联版本。');
  }catch(error){if(current(request.ticket,request.who)&&!request.abort.signal.aborted)setError(error instanceof Error?error.message:'重新读取未完成。');}
  finally{if(current(request.ticket,request.who)){working.current=false;controller.current=null;setPhase('idle');}}
 }
 function selectSource(id:string){if(running||frozen)return;if(selection&&!confirmDiscardChanges('飞书审批资料关联'))return;setSelection(null);setSelectedId(selectedId===id?'':id);setError('');}
 async function commit(){
  if(working.current||!contextValid||!workspace||busy&&!ownedLock.current)return;
  if(!pending.current){
   if(!selection?.confirmed)return;
   const source=workspace.sources.find(item=>item.id===selection.sourceId);
   if(!source||selection.action==='link'&&(source.versionId!==selection.versionId||!workspace.orders.some(item=>item.id===selection.orderId))){setSelection(null);setError('来源或订单已变化，请重新选择并核对。');return;}
   const body={action:selection.action,sourceId:selection.sourceId,versionId:selection.versionId,orderId:selection.orderId,revision:workspace.revision,confirmed:true as const};
   pending.current={identity,body,json:JSON.stringify(body),key:crypto.randomUUID()};
  }
  if(onImportBusy){if(!onImportBusy(true)){setError('另一笔操作正在保存，请稍后重试本次操作。');setFrozen(pending.current);setPhase('unknown');return;}ownedLock.current=onImportBusy;}
  const operation=pending.current!;if(operation.identity!==identity){invalidate();return;}
  const request=beginRequest();setFrozen(operation);setPhase('saving');setError('');setNotice('');
  try{
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':operation.key},body:operation.json,signal:request.abort.signal});
   if(!current(request.ticket,request.who))return;
   const data=await response.json();if(!current(request.ticket,request.who))return;
   if(response.status===401||response.status===403&&data.code!=='feishu_access_unavailable'){invalidate();return;}
   if(!response.ok){if([400,404,409,422].includes(response.status)||response.status===403&&data.code==='feishu_access_unavailable'){pending.current=null;setFrozen(null);setSelection(null);}throw Error(data.message||'关联操作未取得确认回执。');}
   if(!isWorkspace(data))throw Error('关联回执不完整。');
   setWorkspace(data);pending.current=null;setFrozen(null);setSelection(null);setNotice(operation.body.action==='link'?'已确认资料关联；未改变付款和库存。':'已解除资料关联；原订单、付款和库存保持不变。');window.dispatchEvent(new Event('taproom:refresh'));
  }catch(error){if(current(request.ticket,request.who)&&!request.abort.signal.aborted)setError(pending.current?'本次操作未取得确认回执，已保留相同内容和幂等键。请查询结果或重试本次相同操作。':error instanceof Error?error.message:'操作未完成，请重新核对。');}
  finally{if(current(request.ticket,request.who)){working.current=false;controller.current=null;release();setPhase(pending.current?'unknown':'idle');}}
 }
 if(!allowed)return null;
 const visible=open&&contextValid,locked=busy||running||!!frozen||!!attachment,source=workspace?.sources.find(item=>item.id===selectedId),chosen=workspace?.orders.find(item=>item.id===selection?.orderId);
 return <section className="feishu-import" aria-label="飞书审批资料">
  <div className="feishu-import-entry"><h3>飞书审批资料</h3>{can(me,'purchase.pay')&&<BookingDefinitionLink/>}<Button type="button" variant="outline" disabled={locked} aria-expanded={visible} aria-controls="feishu-approval-workspace" onClick={toggle}>{visible?'收起飞书资料':'展开飞书审批资料'}</Button></div>
  {visible&&<div id="feishu-approval-workspace" className="feishu-workspace">
   {workspace&&!workspace.capability.ready&&<div className="notice" role="status"><b>飞书读取配置未就绪</b><span> · {workspace.capability.enabled?workspace.capability.message+'，请联系维护人员':'请联系维护人员启用手动同步'}。</span>{workspace.capability.missing.length>0&&<details><summary>维护人员配置项</summary><p>{workspace.capability.missing.join('、')}</p></details>}</div>}
   <div className="feishu-sync-form" role="group" aria-label="同步飞书审批" aria-describedby="feishu-sync-help"><label>审批类型<select disabled={locked} value={kind} onChange={event=>{setKind(event.target.value as FeishuApprovalKind);setCursor(null);}}><option value="purchase">采购审批</option><option value="payment">付款审批</option></select></label><label>审批创建日期 · 从<Input type="date" value={from} disabled={locked} onChange={event=>{setFrom(event.target.value);setCursor(null);}}/></label><label>审批创建日期 · 至<Input type="date" value={to} disabled={locked} onChange={event=>{setTo(event.target.value);setCursor(null);}}/></label><Button type="button" disabled={locked||!workspace?.capability.ready} onClick={()=>void sync()}>手动同步第一页</Button>{cursor&&<Button type="button" variant="outline" disabled={locked||!workspace?.capability.ready} onClick={()=>void sync(true)}>手动读取下一页</Button>}</div>
   <p id="feishu-sync-help" className="muted feishu-sync-help">按本机日期查询，每次最多 30 天，仅同步整单已通过的审批。</p>
   <div className="supplier-actions"><Button type="button" variant="outline" disabled={busy||running||!!attachment} onClick={()=>void readLocal(!!frozen)}>{frozen?'查询本次操作结果':'重新读取本地归档'}</Button>{frozen&&<Button type="button" disabled={busy||running} onClick={()=>void commit()}>重试本次相同操作</Button>}</div>
   {running&&<p role="status" className="muted">{phase==='syncing'?'正在手动同步此页审批…':phase==='refreshing'?'正在重新读取所选审批及文件…':phase==='saving'?'正在保存资料关联…':'正在查询本地归档…'}</p>}
   {error&&<p role="alert" className="error-box">{error}</p>}{notice&&<p role="status" className="notice">{notice}</p>}
   {frozen&&<div role="alert" className="info-box">操作结果尚待确认，已锁定原来源、版本、订单及幂等键。请查询结果或重试上方相同操作，勿新建另一笔关联。</div>}
   {workspace&&workspace.sources.length===0&&<p className="muted feishu-archive-empty">暂无本地审批归档。</p>}
   {workspace&&workspace.sources.length>0&&<div className="feishu-source-layout"><div className="feishu-source-list" aria-label="本地审批归档"><h4>本地归档 · {workspace.sources.length} 张</h4>{workspace.sources.map(item=><button className={'feishu-source-item '+(source?.id===item.id?'is-selected':'')} type="button" key={item.id} id={'feishu-item-'+item.id} disabled={locked} aria-expanded={source?.id===item.id} onClick={()=>selectSource(item.id)}><span>{labelKind(item.kind)} · {item.number||item.instanceId}</span><small>完成：{dateText(item.completedAt)}</small><small>{item.status==='APPROVED'?'已通过':'当前来源不可用'} · {item.links.length?'已关联':'待人工关联'}{item.needsReview?' · 资料更新待核对':''}</small></button>)}</div>
    {source?<article key={source.id} className="feishu-source-detail" aria-label="审批原始资料" tabIndex={0}><header><p className="eyebrow">{labelKind(source.kind)}</p><h4>{source.number||source.instanceId}</h4><p className="muted">完成时间：{dateText(source.completedAt)}</p><details className="feishu-source-id"><summary>来源与版本记录</summary><p>实例：{source.instanceId}<br/>本地来源：{source.id}<br/>当前版本：{source.versionId}</p>{source.links.map(link=><p key={link.orderId}>关联订单：{link.orderNumber||link.orderId}<br/>核对版本：{link.versionId}</p>)}</details></header>
     {source.needsReview&&<p className="notice">来源资料已有更新，原关联仍指向旧版本。请重新核对当前原文，再明确选择原订单确认关联以更新版本，或解除原关联。</p>}
     {source.status!=='APPROVED'&&<p className="error-box">此来源当前不可用，不能新增关联。可核对原记录或解除已有关联。</p>}
     {source.warnings.length>0&&<ul className="feishu-warnings">{source.warnings.map((item,index)=><li key={index}>{item}</li>)}</ul>}
     <h4>可核对字段与明细</h4><p className="muted">本地字段为摘录，联系方式、账号等信息不在此展示；完整内容请对照飞书原单。</p><dl className="feishu-fields">{source.fields.map((field,index)=><div key={`${field.id}-${index}`}><dt>{field.name||field.id}</dt><dd><pre>{fieldValue(field)||'原字段未提供内容'}</pre></dd></div>)}</dl>{!!source.fields.length&&<details className="feishu-source-id"><summary>字段类型与控件编号</summary><ul>{source.fields.map((field,index)=><li key={index}>{field.name||field.id} · {field.type} · {field.id}</li>)}</ul></details>}{!source.fields.length&&<p className="muted">未归档可展示字段，请重新读取或人工核对飞书原单。</p>}
     <h4>私有原始文件 · {source.files.length}</h4><div className="feishu-files">{source.files.map(file=><PrivateFile key={`${identity}-${source.versionId}-${file.id}`} file={file} source={source}
      canRecognize={can(me,'model.call')} disabled={busy||running||!!frozen}
      recognitionOpen={attachment?.fileId===file.id} recognitionDisabled={attachment?attachment.fileId!==file.id||attachmentState.locked:locked}
      onRecognize={()=>attachment?closeAttachment():openAttachment(source,file)}>
      {attachment?.fileId===file.id&&<AttachmentOrderPanel embedded attachment={attachment} attachmentUserId={me.id}
        onAttachmentStateChange={setAttachmentState} onAttachmentSaved={()=>{attachmentSaved.current=true;window.dispatchEvent(new Event('taproom:refresh'));}}/>}
     </PrivateFile>)}{!source.files.length&&<p className="muted">此版本没有可用附件；不据此推断原单没有图片。</p>}</div>
     <Button type="button" variant="outline" disabled={locked||!workspace.capability.ready} onClick={()=>void refreshSource(source)}>从飞书重新读取此单／重试失败文件</Button>
     <section className="feishu-link-area" aria-label="人工关联原订单"><h4>人工关联原订单</h4><p className="muted">请对照原文选择同一笔桶装酒订购单。未知或无法确认时保持未关联。</p>
      {source.links.map(link=><div className="feishu-existing-link" key={link.orderId}><p><b>{link.orderNumber||link.orderId}</b><br/><small>{link.versionId!==source.versionId?'旧资料版本，待重新核对':'当前资料版本'}</small></p><Button type="button" variant="outline" disabled={locked} onClick={()=>setSelection({sourceId:source.id,versionId:link.versionId,orderId:link.orderId,action:'unlink',confirmed:false})}>准备解除此关联</Button></div>)}
      {workspace.orders.length?<label>选择已有原订单<select aria-label="选择已有原订单" value={selection?.sourceId===source.id&&selection.action==='link'?selection.orderId:''} disabled={locked||source.status!=='APPROVED'} onChange={event=>setSelection(event.target.value?{sourceId:source.id,versionId:source.versionId,orderId:event.target.value,action:'link',confirmed:false}:null)}><option value="">请选择，系统不会自动匹配</option>{workspace.orders.map(order=><option key={order.id} value={order.id}>{order.number} · {order.lineCount} 款</option>)}</select></label>:<p className="info-box">暂无可关联的原订单。可从上方审批图片办理订购，登记后再选择订单关联。</p>}
      {selection?.sourceId===source.id&&<div className="review feishu-link-confirm"><p>{selection.action==='link'?`将此来源当前版本关联至：${chosen?.number||selection.orderId}`:`将解除此来源与订单 ${source.links.find(item=>item.orderId===selection.orderId)?.orderNumber||selection.orderId} 的关联`}</p><label className="checkline"><input type="checkbox" checked={selection.confirmed} disabled={locked} onChange={event=>setSelection({...selection,confirmed:event.target.checked})}/>已人工核对来源、版本与原订单；本次仅变更资料关联，付款与库存不变</label><div className="supplier-actions"><Button type="button" disabled={locked||!selection.confirmed} onClick={()=>void commit()}>{selection.action==='link'?'确认关联此订单':'确认解除关联'}</Button><Button type="button" variant="outline" disabled={locked} onClick={()=>setSelection(null)}>取消本次关联核对</Button></div></div>}
     </section>
     <Button type="button" variant="outline" disabled={locked} onClick={()=>document.getElementById('feishu-item-'+source.id)?.focus()}>返回所选归档</Button>
    </article>:<div className="feishu-source-empty"><p className="muted">选择一张审批，查看资料与订单关联。</p></div>}
   </div>}
  </div>}
 </section>;
}

function PrivateFile({file,source,canRecognize,disabled,recognitionOpen,recognitionDisabled,onRecognize,children}:{
 file:FeishuApprovalFileView;source:FeishuApprovalSourceView;canRecognize:boolean;disabled:boolean;
 recognitionOpen:boolean;recognitionDisabled:boolean;onRecognize:()=>void;children:ReactNode;
}){
 const trigger=useRef<HTMLButtonElement>(null);
 function closeReview(){onRecognize();trigger.current?.focus({preventScroll:true});}
 const [open,setOpen]=useState(false),[retry,setRetry]=useState(0),[objectUrl,setObjectUrl]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 const safeUrl=file.url?.startsWith(`${endpoint}/`)&&!file.url.includes('\\')?file.url:'';
 useEffect(()=>{
  if(!open||!safeUrl||file.status!=='saved')return;
  const abort=new AbortController();let alive=true,created='';setLoading(true);setError('');setObjectUrl('');
  void (async()=>{try{const response=await fetch(safeUrl,{cache:'no-store',signal:abort.signal});if(response.status===401||response.status===403){window.dispatchEvent(new Event('taproom:identity-refresh'));throw Error('账号或文件权限已变化，请重新读取本地资料。');}if(!response.ok)throw Error('本地文件读取失败，请重试。');const blob=await response.blob();if(!alive)return;created=URL.createObjectURL(blob);setObjectUrl(created);}catch(error){if(alive&&!abort.signal.aborted)setError(error instanceof Error?error.message:'文件预览失败。');}finally{if(alive)setLoading(false);}})();
  return()=>{alive=false;abort.abort();if(created)URL.revokeObjectURL(created);};
 },[open,retry,safeUrl,file.status]);
 const supported=file.mimeType.startsWith('image/')||file.mimeType==='application/pdf',orderImage=!file.paymentComment&&['image/jpeg','image/png','image/webp'].includes(file.mimeType);

 return <div className="feishu-file"><div className="supplier-actions"><span>{file.name} <small>{file.paymentComment?'· 付款评论凭证 ':''}· {file.mimeType||'类型未知'} · {Math.ceil(file.size/1024)} KB</small></span>{file.status==='saved'&&safeUrl&&supported&&<Button type="button" variant="outline" disabled={disabled} onClick={()=>setOpen(!open)}>{open?'关闭预览':'预览私有文件'}</Button>}{file.status==='saved'&&orderImage&&source.status==='APPROVED'&&canRecognize&&<Button ref={trigger} type="button" variant="outline" disabled={recognitionDisabled} aria-expanded={recognitionOpen} onClick={onRecognize}>{recognitionOpen?'收起附件办理':'识别酒款并办理订购'}</Button>}</div>{file.status==='saved'&&orderImage&&!canRecognize&&<p className="muted">当前账号未获模型调用权限，可预览原图后人工录入订购信息。</p>}{file.status==='saved'&&!file.paymentComment&&file.mimeType==='application/pdf'&&<p className="muted">PDF 目前请先将对应页转换为图片，再从助手图片入口识别。</p>}{file.status==='failed'&&<p className="error-box">文件未保存：{file.message||'下载失败'}。可点击下方“从飞书重新读取此单／重试失败文件”。</p>}{file.status==='saved'&&(!safeUrl||!supported)&&<p className="muted">当前文件无法在此预览，请核对文件类型或重新读取。</p>}{open&&<div className="feishu-file-preview">{loading&&<p role="status">正在读取本地私有文件…</p>}{error&&<div role="alert" className="error-box">{error}<Button type="button" variant="outline" disabled={disabled} onClick={()=>setRetry(value=>value+1)}>重试本地预览</Button></div>}{objectUrl&&!error&&(file.mimeType==='application/pdf'?<iframe src={objectUrl} title={`PDF 原件：${file.name}`} />:<img src={objectUrl} alt={`审批原件：${file.name}`} onError={()=>setError('图片无法显示，请重试预览或重新读取原文件。')}/>)}</div>}
  {recognitionOpen&&<section className="feishu-attachment-order" aria-label={`附件订购办理 · ${file.name}`}>
    {children}
    <Button type="button" variant="outline" disabled={recognitionDisabled} onClick={closeReview}>返回审批附件</Button>
  </section>}
 </div>;
}
