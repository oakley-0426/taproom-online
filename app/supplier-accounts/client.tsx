'use client';
import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog,DialogContent,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import SystemPageFrame from '../system-page-frame';
import SupplierInternalLinks from '../supplier-internal-links';
import {confirmDiscardChanges,useUnsavedChanges} from '../use-unsaved-changes';
import '../supplier-internal.css';

type Account={id:string;loginName:string;enabled:boolean;mustChangePassword:boolean;version:number;updatedAt?:string};
type Supplier={id:string;name:string;status:string;version:number;account:Account|null};
type Operation={supplier:Supplier;action:'create'|'reset'|'disable';disabled?:boolean};
type Pending={key:string;payload:{action:Operation['action'];supplierId:string;supplierVersion:number;accountVersion:number|null;memberId?:string;loginName?:string;password?:string;disabled?:boolean}};
const labelFor=(op:Operation)=>op.action==='create'?'开通账号':op.action==='reset'?'重置密码':op.disabled?'停用账号':'启用账号';

const description='主管理员开通和重置密码。可设置独立登录账号，账号按稳定供应商编号绑定；首个账号为供应商管理员。';
export default function SupplierAccountsClient({embedded=false}:{embedded?:boolean}){
 const [suppliers,setSuppliers]=useState<Supplier[]|null>(null),[query,setQuery]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false);
 const [operation,setOperation]=useState<Operation|null>(null),[password,setPassword]=useState(''),[confirmation,setConfirmation]=useState(''),[loginName,setLoginName]=useState(''),[fieldIssues,setFieldIssues]=useState<Record<string,string>>({}),[review,setReview]=useState(false),[unknown,setUnknown]=useState(false);
 const trigger=useRef<HTMLElement|null>(null);
 const pending=useRef<Pending|null>(null),working=useRef(false),readSequence=useRef(0),alive=useRef(true);
 const dirty=!!operation&&(!!password||!!confirmation||!!loginName||review||unknown);
 useUnsavedChanges(dirty,busy,'供应商账号操作');
 const clearSensitive=()=>{setPassword('');setConfirmation('');setLoginName('');setFieldIssues({});pending.current=null;setUnknown(false);setReview(false);};
 const endOperation=()=>{clearSensitive();setOperation(null);};
 async function load(){
  const ticket=++readSequence.current;setLoading(true);
  try{const response=await fetch('/api/supplier-accounts',{cache:'no-store'}),data=await response.json();if(!alive.current||ticket!==readSequence.current)return;
   if(!response.ok){if(response.status===401||response.status===403){endOperation();setSuppliers(null);}throw Error(data.message||'供应商账号暂时无法读取');}
   if(!Array.isArray(data.suppliers))throw Error('账号列表响应格式不正确');setSuppliers(data.suppliers);setError('');
  }catch(failure){if(alive.current&&ticket===readSequence.current)setError((failure as Error).message||'账号读取失败，请重试');}
  finally{if(alive.current&&ticket===readSequence.current)setLoading(false);}
 }
 useEffect(()=>{if(Object.keys(fieldIssues).length)requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('.si-account-modal [aria-invalid=true]')?.focus());},[fieldIssues]);

 useEffect(()=>{alive.current=true;void load();const refresh=()=>{if(!document.hidden&&!working.current&&!pending.current)void load();};const identityEnded=()=>{endOperation();setSuppliers(null);};window.addEventListener('focus',refresh);window.addEventListener('taproom:refresh',refresh);window.addEventListener('taproom:account-ended',identityEnded);return()=>{alive.current=false;++readSequence.current;window.removeEventListener('focus',refresh);window.removeEventListener('taproom:refresh',refresh);window.removeEventListener('taproom:account-ended',identityEnded);};},[]);
 function begin(supplier:Supplier,action:Operation['action'],disabled?:boolean){if(working.current||pending.current)return;if(dirty&&!confirmDiscardChanges('供应商账号操作'))return;trigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;clearSensitive();setOperation({supplier,action,disabled});setLoginName(supplier.account?.loginName||'');setError('');setNotice('');}
 function cancel(){if(working.current||pending.current)return;if(dirty&&!confirmDiscardChanges('供应商账号操作'))return;endOperation();setError('');}
 function issue(){if(!operation)return '请先选择供应商';if(operation.action==='disable')return '';if(operation.action==='create'&&(!loginName.trim()||loginName.length>200)){setFieldIssues({loginName:'请输入1—200字的独立登录账号'});return '请填写登录账号';}if(password.length<12||password.length>128||!/[A-Za-z]/.test(password)||!/[0-9]/.test(password)||/[\u0000-\u001f\u007f]/.test(password)){setFieldIssues({password:'密码须为12—128位，并同时包含字母和数字'});return '请核对密码格式';}if(password!==confirmation){setFieldIssues({confirmation:'两次输入的密码不一致'});return '两次输入的密码不一致';}setFieldIssues({});return '';}
 async function submit(){
  if(working.current||!operation)return;setError('');
  if(!pending.current){const problem=issue();if(problem){setError(problem);return;}if(!review){setReview(true);return;}
   pending.current={key:crypto.randomUUID(),payload:{action:operation.action,supplierId:operation.supplier.id,supplierVersion:operation.supplier.version,accountVersion:operation.supplier.account?.version??0,...(operation.supplier.account?{memberId:operation.supplier.account.id}:{}),...(operation.action==='create'?{loginName:loginName.trim()}:{}),...(operation.action==='disable'?{disabled:operation.disabled}:{password})}};
  }
  working.current=true;setBusy(true);const request=pending.current;
  try{
   const response=await fetch('/api/supplier-accounts',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':request.key},body:JSON.stringify(request.payload)});
   let data:any;try{data=await response.json();}catch{throw Error('操作回执未能读取，请重试核对原操作');}
   if(!alive.current)return;
   if(!response.ok){if(response.status===401||response.status===403){endOperation();setSuppliers(null);}else if(response.status<500){pending.current=null;setUnknown(false);setReview(false);}else setUnknown(true);setError(data.message||'账号操作尚未完成，请核对后重试');return;}
   if(data.ok!==true)throw Error('账号操作没有明确成功回执，请重试核对原操作');
   const message=`${operation.supplier.name}：${labelFor(operation)}已完成${operation.action==='disable'?'，原供应商会话已失效':'，首次登录须修改密码'}。`;
   endOperation();setNotice(message);await load();
  }catch(failure){if(alive.current){setUnknown(true);setError((failure as Error).message||'操作结果待确认，请重试核对原操作');}}
  finally{working.current=false;if(alive.current)setBusy(false);}
 }
 const latest=operation&&suppliers?.find(item=>item.id===operation.supplier.id),stale=!!operation&&!!latest&&(latest.version!==operation.supplier.version||latest.account?.version!==operation.supplier.account?.version);
 const filtered=suppliers?.filter(supplier=>supplier.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()))??[];
 const content=<section className="supplier-internal-page">
  <header className="si-heading"><div><a href="/?view=suppliers">← 返回供应商名录</a>{embedded&&<><h2>供应商账号</h2><p>{description}</p></>}</div>{!embedded&&<SupplierInternalLinks/>}</header>
  <div className="si-callout">供应商账号仅用于外部资料填报；密码和登录会话与内部员工体系分开。初始或重置密码首次登录必须更改。</div>
  {error&&!operation&&<div className="error-box" role="alert">{error}</div>}{notice&&<div className="si-success" role="status">{notice}</div>}
  <div className="si-toolbar"><label>查找供应商<Input value={query} onChange={event=>setQuery(event.target.value)} placeholder="按供应商名称筛选"/></label><Button variant="outline" disabled={busy||loading||unknown} onClick={()=>void load()}>{loading?'正在读取…':'刷新账号状态'}</Button></div>
  {!suppliers&&!error&&<p role="status">正在读取供应商账号…</p>}
  {suppliers&&<><div className="si-summary">在库 {suppliers.length} 家 · 已开通 {suppliers.filter(s=>s.account).length} 家 · 当前显示 {filtered.length} 家</div><div className="si-account-grid">{filtered.map(supplier=><article key={supplier.id} className="si-card"><div className="si-card-heading"><h2>{supplier.name}</h2><span className={`si-status ${supplier.account?.enabled&&supplier.status==='active'?'is-active':''}`}>{!supplier.account?'未开通':!supplier.account.enabled?'已停用':supplier.status!=='active'?'暂停合作，不能登录':supplier.account.mustChangePassword?'已开通 · 待改密':'已开通'}</span></div><p className="si-muted">{supplier.account?.updatedAt?'最近更新：'+new Date(supplier.account.updatedAt).toLocaleString('zh-CN'):'由主管理员设置初始密码后开通'}</p><div className="si-actions">{!supplier.account?<Button variant="outline" disabled={busy||!!pending.current||supplier.status!=='active'} onClick={()=>begin(supplier,'create')}>开通账号</Button>:<><Button variant="outline" disabled={busy||!!pending.current} onClick={()=>begin(supplier,'reset')}>重置密码</Button><Button variant="outline" disabled={busy||!!pending.current} onClick={()=>begin(supplier,'disable',supplier.account!.enabled)}>{supplier.account.enabled?'停用账号':'启用账号'}</Button></>}</div></article>)}</div>{!filtered.length&&<div className="si-empty">{suppliers.length?'没有匹配的供应商。':'当前名录为空，请先在供应商模块建立主档。'}</div>}</>}
  <Dialog open={!!operation} onOpenChange={open=>{if(!open)cancel();}}>{operation&&<DialogContent className="app-dialog si-editor si-account-modal" showCloseButton={!busy&&!unknown} onInteractOutside={event=>event.preventDefault()} onEscapeKeyDown={event=>{event.preventDefault();cancel();}} onCloseAutoFocus={event=>{event.preventDefault();const element=trigger.current?.isConnected?trigger.current:document.querySelector<HTMLElement>('.si-account-grid button:not([disabled])');element?.focus();}}><DialogTitle>{labelFor(operation)} · {operation.supplier.name}</DialogTitle><DialogDescription>供应商主体：<strong>{operation.supplier.name}</strong></DialogDescription>
   {stale&&!unknown&&<div className="si-callout" role="alert">资料或账号状态已更新。请取消本次编辑，重新选择供应商核对。</div>}
   <form noValidate onSubmit={event=>{event.preventDefault();void submit();}}>{error&&<p className="error-box" role="alert">{error}</p>}<fieldset disabled={busy||review||unknown} className="si-form-grid">{operation.action==='create'&&<label>登录账号<Input aria-label="登录账号" aria-describedby={fieldIssues.loginName?'supplier-login-error':undefined} autoFocus autoComplete="username" maxLength={200} value={loginName} aria-invalid={!!fieldIssues.loginName} onChange={e=>{setLoginName(e.target.value);setFieldIssues({});}} required/>{fieldIssues.loginName&&<span id="supplier-login-error" className="si-field-error">{fieldIssues.loginName}</span>}</label>}{operation.action!=='disable'&&<><label>{operation.action==='create'?'初始密码':'新的初始密码'}<small id="supplier-password-rule">12—128位，同时包含字母和数字</small><Input aria-label={operation.action==='create'?'初始密码':'新的初始密码'} aria-describedby={'supplier-password-rule'+(fieldIssues.password?' supplier-password-error':'')} type="password" autoComplete="new-password" minLength={12} maxLength={128} value={password} aria-invalid={!!fieldIssues.password} onChange={event=>{setPassword(event.target.value);setReview(false);setFieldIssues({});}} required/>{fieldIssues.password&&<span id="supplier-password-error" className="si-field-error">{fieldIssues.password}</span>}</label><label>再次输入密码<Input aria-label="再次输入密码" aria-describedby={fieldIssues.confirmation?'supplier-confirmation-error':undefined} type="password" autoComplete="new-password" minLength={12} maxLength={128} value={confirmation} aria-invalid={!!fieldIssues.confirmation} onChange={event=>{setConfirmation(event.target.value);setReview(false);setFieldIssues({});}} required/>{fieldIssues.confirmation&&<span id="supplier-confirmation-error" className="si-field-error">{fieldIssues.confirmation}</span>}</label></>}</fieldset>
    {operation.action==='disable'?<p className="si-callout">{operation.disabled?'停用后此供应商的所有登录会话立即失效，无法继续提交资料。':'启用后仍需供应商处于合作中；如需重新交付密码，请使用“重置密码”。'}</p>:<p className="si-muted">密码至少12位，包含字母和数字。这里只设置初始密码，不显示或保存明文回显；请通过你认可的方式交付给对应供应商。</p>}
    {review&&!unknown&&<div className="si-review-confirm"><strong>请确认：{labelFor(operation)}“{operation.supplier.name}”</strong><p>{operation.action==='disable'?'账号状态将按本次选择更新，已有供应商会话撤销。':'供应商下一次登录须修改初始密码，已有供应商会话撤销。'}</p></div>}
    {unknown&&<div className="si-callout" role="status">本次结果待确认。保留原请求和密码，仅重试核对原操作；不要另行创建请求。</div>}
    <div className="si-actions"><Button disabled={busy||stale&&!unknown}>{busy?'正在保存…':unknown?'重试并核对原操作':review?'确认'+labelFor(operation):'核对后继续'}</Button>{review&&!unknown&&<Button type="button" variant="outline" disabled={busy} onClick={()=>setReview(false)}>返回修改</Button>}<Button type="button" variant="outline" disabled={busy||unknown} onClick={cancel}>取消</Button></div>
   </form>
  </DialogContent>}</Dialog>
 </section>;
 return embedded?content:<SystemPageFrame page="suppliers" title="供应商账号" description={description}>{content}</SystemPageFrame>;
}
