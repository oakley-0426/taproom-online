'use client';

import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {dayOf} from '@/lib/domain';
import {useUnsavedChanges} from './use-unsaved-changes';
import {BookingDefinitionLink} from './booking-definition-check';
import BookingInvoicePayment from './booking-invoice-payment';
import './order-approval-panel.css';

type Terms='cash'|'monthly';
type Draft={paymentDate:string;settlementTerms:Terms;attachmentKey:string};
type Attachment={key:string;name:string;mimeType:string;url:string};
type Invoice={id:string;version:number;status:string;message?:string;attachmentUrl:string;name:string;mimeType:string;approvalUrl?:string;approvalDesktopUrl?:string;orderPayment:{orderId:string;paymentDate:string;settlementTerms:Terms;applicantId:string}};
type Workspace={revision:number;order:{id:string;number:string;supplierId:string;supplierName:string;totalCents:number|null;paid:boolean;settlementTerms:string;lines:{purchaseId:string;name:string;quantity:number;liters:number;amountCents:number|null;priceSource?:'booking'}[]};invoice:Invoice|null;attachments:Attachment[];capability:{ready:boolean;message:string;applicantName?:string};blockingReasons:string[]};
type Props={orderId:string;identity:string;initialOpen?:boolean;disabled?:boolean;canConfigure?:boolean;onConfigure?:()=>boolean;onSaved?:()=>void};
type Operation={action:'save'|'submit'|'refresh';key:string;body:string|FormData;sendAfterSave?:boolean};
const endpoint='/api/procurement/order-approvals';
const labels:Record<string,string>={draft:'草稿',matched:'待提交',submitting:'正在提交',unknown:'提交结果待核验',submitted:'审批中',approved:'审批通过',failed:'提交失败',rejected:'审批拒绝',canceled:'审批已撤销'};
const money=(value:number|null)=>value===null?'待补齐':'¥'+(value/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const privateUrl=(value:string|undefined)=>typeof value==='string'&&value.startsWith('/api/')&&!value.includes('\\')?value:'';
const approvalUrl=(value:string|undefined)=>{try{const u=new URL(value||'');return u.protocol==='https:'&&['applink.feishu.cn','www.feishu.cn'].includes(u.hostname)?u.href:'';}catch{return '';}};
const blank=():Draft=>({paymentDate:dayOf(new Date().toISOString()),settlementTerms:'cash',attachmentKey:''});
function workspace(value:unknown):value is Workspace {const v=value as Workspace;return !!v?.order&&Array.isArray(v.order.lines)&&Array.isArray(v.attachments)&&Array.isArray(v.blockingReasons)&&typeof v.capability?.ready==='boolean'&&Number.isSafeInteger(v.revision);}
export function orderApprovalActionLabel(status:string|undefined,paid=false){return paid?'查看付款记录':status==='approved'?'查看审批并登记付款':status==='submitted'?'查看付款审批':status==='unknown'||status==='submitting'?'核对审批结果':status==='rejected'||status==='canceled'?'修改后重新申请':status==='matched'||status==='draft'?'继续填写申请':'填写付款申请';}

function ImagePreview({url,name,onClose}:{url:string;name:string;onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),[zoom,setZoom]=useState(false);
 useEffect(()=>{dialog.current?.showModal();return()=>dialog.current?.close();},[]);
 return <dialog ref={dialog} className="order-approval-image-dialog" aria-label="付款明细图片预览" onCancel={e=>{e.preventDefault();onClose();}}>
   <header><strong>{name}</strong><div className="supplier-actions"><Button variant="outline" onClick={()=>setZoom(v=>!v)}>{zoom?'适合屏幕':'原始大小'}</Button><Button variant="outline" onClick={onClose}>关闭预览</Button></div></header>
   <div className={'order-approval-image-scroll'+(zoom?' is-zoomed':'')}><img src={url} alt={'供应商付款明细：'+name}/></div>
 </dialog>;
}

export default function OrderApprovalPanel({orderId,identity,initialOpen=false,disabled=false,canConfigure=false,onConfigure,onSaved}:Props){
 const [mobile,setMobile]=useState(false);
 const [data,setData]=useState<Workspace|null>(null),[open,setOpen]=useState(initialOpen),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [draft,setDraft]=useState<Draft>(blank),[baseline,setBaseline]=useState(''),[file,setFile]=useState<File|null>(null),[fileUrl,setFileUrl]=useState(''),[agreed,setAgreed]=useState(false),[busy,setBusy]=useState(false),[unknown,setUnknown]=useState(false),[preview,setPreview]=useState(false);
 const card=useRef<HTMLElement>(null),working=useRef(false),mounted=useRef(true),pending=useRef<Operation|null>(null),readTicket=useRef(0),draftLoaded=useRef(false);
 const key='taproom.order-approval.draft.1.'+JSON.stringify([identity,orderId]);
 const dirty=!!data&&(JSON.stringify(draft)!==baseline||!!file),invoice=data?.invoice;
 const frozen=busy||unknown||['submitted','approved','submitting','unknown'].includes(invoice?.status||'')||data?.order.paid===true;
 const canSave=!!data&&!disabled&&!loading&&!frozen&&data.blockingReasons.length===0&&!!draft.paymentDate&&!!(file||(draft.attachmentKey==='saved'?invoice?.attachmentUrl:data.attachments.some(a=>a.key===draft.attachmentKey&&a.mimeType.startsWith('image/'))));
 const canRetry=!!data&&!disabled&&!busy&&!unknown&&agreed&&['unknown','submitting'].includes(invoice?.status||'')&&data.capability.ready&&!data.order.paid;
 const canSubmit=canSave&&!!data?.capability.ready;
 useUnsavedChanges(open&&dirty,busy||unknown,'整单付款审批');
 useEffect(()=>{const query=window.matchMedia('(max-width: 767px)'),update=()=>setMobile(query.matches);update();query.addEventListener('change',update);return()=>query.removeEventListener('change',update);},[]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;readTicket.current++;};},[]);
 useEffect(()=>{if(initialOpen)setOpen(true);},[initialOpen]);
 useEffect(()=>{if(open){card.current?.scrollIntoView({block:'start',behavior:'smooth'});card.current?.focus({preventScroll:true});}},[open]);
 useEffect(()=>{if(!file){setFileUrl('');return;}const url=URL.createObjectURL(file);setFileUrl(url);return()=>URL.revokeObjectURL(url);},[file]);
 function accept(next:Workspace,restore=false){
   setData(next);
   const value:Draft={paymentDate:next.invoice?.orderPayment?.paymentDate||dayOf(new Date().toISOString()),settlementTerms:next.invoice?.orderPayment?.settlementTerms||(next.order.settlementTerms==='monthly'?'monthly':'cash'),attachmentKey:next.invoice?'saved':next.attachments.length===1&&next.attachments[0].mimeType.startsWith('image/')?next.attachments[0].key:''};
   setBaseline(JSON.stringify(value));setFile(null);setAgreed(false);
   if(restore&&!draftLoaded.current){
     draftLoaded.current=true;
     try{const saved=JSON.parse(sessionStorage.getItem(key)||'null');if(saved&&saved.invoiceVersion===(next.invoice?.version||0)&&typeof saved.draft?.paymentDate==='string'&&['cash','monthly'].includes(saved.draft.settlementTerms)&&typeof saved.draft.attachmentKey==='string'&&!['submitted','approved','unknown','submitting'].includes(next.invoice?.status||'')){setDraft(saved.draft);if(saved.hadFile)setNotice('已恢复付款信息。上次选择的本机图片需要重新选择。');return;}}catch{}
   }
   setDraft(value);
 }
 async function read(){
   if(working.current)return;
   const ticket=++readTicket.current;setLoading(true);setError('');
   try{const res=await fetch(endpoint+'?orderId='+encodeURIComponent(orderId),{cache:'no-store'}),body=await res.json();if(!mounted.current||ticket!==readTicket.current)return;
     if(!res.ok)throw Error(body.message||'付款审批资料暂时无法读取');
     if(!workspace(body)||body.order.id!==orderId)throw Error('付款审批回执不完整，请重新读取');
     accept(body,true);
   }catch(e){if(mounted.current&&ticket===readTicket.current)setError(e instanceof Error?e.message:'读取失败，请重试');}
   finally{if(mounted.current&&ticket===readTicket.current)setLoading(false);}
 }
 useEffect(()=>{void read();},[orderId,identity]);
 useEffect(()=>{if(!data||!draftLoaded.current)return;try{if(dirty)sessionStorage.setItem(key,JSON.stringify({draft,invoiceVersion:invoice?.version||0,hadFile:!!file}));else sessionStorage.removeItem(key);}catch{}},[draft,file,dirty,data,key,invoice?.version]);
 function patch(value:Partial<Draft>){setDraft(v=>({...v,...value}));setAgreed(false);setError('');setNotice('');}
 function close(){if(busy||unknown||!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))return;setOpen(false);setPreview(false);if(dirty&&data){accept(data);try{sessionStorage.removeItem(key);}catch{}}}
 function pickFile(next:File|undefined){
   if(!next){setFile(null);setAgreed(false);return true;}
   if(!['image/png','image/jpeg','image/webp'].includes(next.type)){setError('当前飞书付款明细需要 PNG、JPG 或 WebP 图片。PDF 请先导出为图片。');return false;}
   if(next.size>5*1024*1024){setError('付款明细图片不能超过 5 MiB，请选择较小图片。');return false;}
   setFile(next);patch({attachmentKey:''});return true;
 }
 function invoiceAction(action:'submit'|'refresh',doc:Invoice):Operation{
   return {action,key:crypto.randomUUID(),body:JSON.stringify({action,orderId,id:doc.id,version:doc.version,confirmed:true})};
 }
 async function mutate(action:Operation['action'],retry=false){
   if(working.current||!data||disabled||loading)return;
   if(retry?!pending.current:((action==='save'&&!canSave)||(action==='submit'&&!canSubmit&&!canRetry)))return;
   working.current=true;setBusy(true);setError('');setNotice('');
   let changed=false;
   try{
     if(!retry){
       // Capture the current applicant and form even when a previous draft was saved before binding.
       if(action==='save'||(action==='submit'&&!canRetry)){
         const fields={action:'save',orderId,revision:data.revision,version:invoice?.version||0,paymentDate:draft.paymentDate,settlementTerms:draft.settlementTerms,...(draft.attachmentKey?{attachmentKey:draft.attachmentKey}:{}),confirmed:true};
         let body:string|FormData;
         if(file){const form=new FormData();for(const [k,v] of Object.entries(fields))form.set(k,String(v));form.set('file',file);body=form;}else body=JSON.stringify(fields);
         pending.current={action:'save',key:crypto.randomUUID(),body,sendAfterSave:action==='submit'};
       }else{
         if(!invoice)throw Error('请重新读取付款申请');
         pending.current=invoiceAction(action,invoice);
       }
     }
     while(pending.current){
       const operation:Operation=pending.current;
       const res=await fetch(endpoint,{method:'POST',headers:{'Idempotency-Key':operation.key,...(typeof operation.body==='string'?{'Content-Type':'application/json'}:{})},body:operation.body});
       const body=await res.json().catch(()=>null);if(!mounted.current)return;
       if(!res.ok){
         if(res.status<500&&!body?.outcomeUnknown){pending.current=null;setUnknown(false);}
         throw Error(body?.message||'未取得确定回执，请保留原操作并重试');
       }
       if(!workspace(body)||body.order.id!==orderId||!body.invoice||body.invoice.orderPayment?.orderId!==orderId||
           !body.invoice.id||!Number.isSafeInteger(body.invoice.version)||(invoice&&body.invoice.id!==invoice.id))throw Error('回执不完整，请核对原申请');
       pending.current=null;setUnknown(false);accept(body);changed=true;
       try{sessionStorage.removeItem(key);}catch{}
       const saved=body.invoice;
       if(operation.sendAfterSave&&saved.status==='matched'){
         if(!body.capability.ready||body.blockingReasons.length||body.order.paid){
           setNotice('付款草稿已保存，尚未提交飞书。');break;
         }
         if(saved.version!==(invoice?.version||0)+1||saved.orderPayment.paymentDate!==draft.paymentDate||
           saved.orderPayment.settlementTerms!==draft.settlementTerms||body.order.totalCents!==data.order.totalCents||
           body.order.lines.length!==data.order.lines.length||body.order.lines.some(l=>!data.order.lines.some(prior=>prior.purchaseId===l.purchaseId&&prior.quantity===l.quantity&&prior.amountCents===l.amountCents)))
           throw Error('付款资料已变化，未提交飞书。请查看最新订单后重新发起。');
         pending.current=invoiceAction('submit',saved);
         continue;
       }
       setNotice(operation.action==='refresh'?'已读取原审批最新状态。':saved.status==='submitted'?'已提交飞书，审批结果将在此显示。':saved.message||(saved.status==='matched'?'付款草稿已保存。':'已取得申请处理结果。'));
     }
   }catch(e){if(mounted.current){if(pending.current)setUnknown(true);setError(e instanceof Error?e.message:'办理失败，请重试原操作');}}
   finally{working.current=false;if(mounted.current){setBusy(false);if(changed&&!pending.current)onSaved?.();}}
 }

 const attachment=data?.attachments.find(a=>a.key===draft.attachmentKey);
 const imageUrl=fileUrl||privateUrl(attachment?.url)||(draft.attachmentKey==='saved'?privateUrl(invoice?.attachmentUrl):''),imageName=file?.name||attachment?.name||invoice?.name||'供应商付款明细';
 const link=approvalUrl(mobile?invoice?.approvalUrl:invoice?.approvalDesktopUrl||invoice?.approvalUrl),status=data?.order.paid?'已付清':labels[invoice?.status||'']||'尚未申请';
 const missingAmounts=data?.order.lines.filter(line=>line.quantity>0&&(line.amountCents===null||!Number.isSafeInteger(line.amountCents)||line.amountCents<=0))||[];
 const totalPending=missingAmounts.length>0||data?.order.totalCents===null;
 const remainingReasons=data?.blockingReasons.filter(reason=>!missingAmounts.length||reason!=='请先核对整单每款酒的单价、数量及应付金额'&&(reason!=='整单付款金额无效或超过支持范围'||Number(data.order.totalCents)>10000000000))||[];
 return <section ref={card} tabIndex={-1} className="order-approval-panel" aria-label="整单付款审批">
   <header className="order-approval-heading"><div><h3>整单付款审批</h3><p>整单一次付清，审批通过后另行登记实际付款。</p></div><div className="order-approval-heading-actions"><span className={'order-approval-status status-'+(invoice?.status||'none')}>{status}</span><Button variant={open?'ghost':'default'} disabled={disabled||busy||unknown||loading} aria-expanded={open} onClick={()=>open?close():setOpen(true)}>{open?'收起付款审批':orderApprovalActionLabel(invoice?.status,data?.order.paid)}</Button></div></header>
   {loading&&<p role="status">正在读取整单付款资料…</p>}
   {error&&<p className="error-box" role="alert">{error}{!data&&<Button variant="outline" onClick={()=>void read()}>重新读取</Button>}</p>}
   {open&&data&&<div className="order-approval-body">
     <div className="order-approval-summary"><div><strong>{data.order.supplierName||'供应商待核对'}</strong><span>{data.order.number} · {data.order.lines.length} 款 · {data.order.lines.reduce((n,l)=>n+l.quantity,0)} 桶</span></div><div className="order-approval-amount"><small>整单申请金额</small><strong className={'order-approval-total'+(totalPending?' is-pending':'')}>{totalPending?'金额待补齐':money(data.order.totalCents)}</strong></div></div>
     {(data.blockingReasons.length>0||!data.capability.ready)&&!data.order.paid&&<div className="order-approval-warning order-approval-checklist" role="status">
       {missingAmounts.length>0&&<p>请在订购单补齐每款实付金额后申请付款。</p>}
       {remainingReasons.map(reason=><p key={reason}>{reason}</p>)}
       {!data.capability.ready&&<div className="order-approval-configuration"><p>{data.capability.message}</p><details><summary>查看处理方式</summary><p>可先保存付款草稿，配置就绪后再提交。</p><div className="order-approval-config-actions">{canConfigure&&<BookingDefinitionLink onConfigure={onConfigure}/>}<Button variant="outline" disabled={busy||unknown||dirty} onClick={()=>void read()}>重新核对配置</Button></div>{dirty&&<small>保存草稿后可刷新配置。</small>}</details></div>}
     </div>}
     {data.order.paid&&<p className="info-box">这张订购单已付清，审批历史保留供核对。</p>}
     <div className="order-approval-section-heading"><h4>订购明细</h4><Button variant="link" disabled={busy||unknown||dirty||loading} onClick={()=>void read()}>刷新订单</Button></div>
     <div className="order-approval-line-head" aria-hidden="true"><span>酒款 / 规格</span><span>数量</span><span>应付金额</span></div>
     <ul className="order-approval-lines" aria-label="本次整单付款明细">{data.order.lines.map(line=>{
       const needsAmount=missingAmounts.some(item=>item.purchaseId===line.purchaseId);
       return <li key={line.purchaseId} className={needsAmount?'needs-review':undefined}>
         <span className="order-approval-line-name"><b>{line.name}</b><small>{line.liters} L / 桶</small></span>
         <span className="order-approval-line-quantity"><small>数量</small>{line.quantity} 桶</span>
         <span className="order-approval-line-amount"><small>应付金额</small><strong>{money(line.amountCents)}</strong>{line.priceSource==='booking'&&!needsAmount&&<small>按原订购单价格计算</small>}{needsAmount&&line.amountCents!==null&&<small>金额需核对</small>}</span>
       </li>;
     })}</ul>
     <fieldset disabled={disabled||frozen} className="order-approval-fields"><legend>付款信息</legend>
       {data.capability.applicantName&&<p className="order-approval-applicant">发起人：<strong>{data.capability.applicantName}</strong></p>}
       <div className="order-approval-form-grid"><label>支付日期<Input type="date" required value={draft.paymentDate} onChange={e=>patch({paymentDate:e.target.value})}/></label><label>结算方式<select value={draft.settlementTerms} onChange={e=>patch({settlementTerms:e.target.value as Terms})}><option value="cash">现结</option><option value="monthly">月结</option></select></label></div>
       <p className="order-approval-help">此日期用于付款申请，实际付款在审批通过后另行登记。</p>
       <div className="order-approval-evidence-heading"><strong>供应商付款明细</strong><span>{imageUrl?'已选原件，点击预览':'请选择包含整单明细和金额的原单图片'}</span></div>
       {data.attachments.length>0&&<label>供应商出具的付款明细<select value={file?'':draft.attachmentKey} onChange={e=>{setFile(null);patch({attachmentKey:e.target.value});}}><option value={invoice?'saved':''}>{invoice?'沿用已保存的付款明细':'选择本单关联的供应商原件'}</option>{data.attachments.map(a=><option key={a.key} value={a.key} disabled={!a.mimeType.startsWith('image/')}>{a.name}{!a.mimeType.startsWith('image/')?'（需转为图片）':''}</option>)}</select></label>}
       {!frozen&&(imageUrl?<details className="order-approval-upload-details"><summary>更换或补传原单图片</summary><label className="order-approval-upload">选择原单图片<Input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{if(!pickFile(e.target.files?.[0]))e.currentTarget.value='';}}/><small>PNG、JPG、WebP，最多 5 MiB。</small></label></details>:<label className="order-approval-upload">补传供应商原单图片<Input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{if(!pickFile(e.target.files?.[0]))e.currentTarget.value='';}}/><small>PNG、JPG、WebP，最多 5 MiB。</small></label>)}
     </fieldset>
     {imageUrl&&<div className="order-approval-attachment"><button type="button" className="order-approval-thumbnail" onClick={()=>setPreview(true)} aria-label="放大查看供应商付款明细"><img src={imageUrl} alt="供应商付款明细缩略图"/></button><div><strong>{imageName}</strong><Button variant="link" onClick={()=>setPreview(true)}>预览付款明细</Button></div></div>}
     {invoice?.message&&<p role="status">{invoice.message}</p>}
     {['rejected','canceled'].includes(invoice?.status||'')&&<p className="info-box">原审批已结束。可修改后重新申请，原审批历史会保留。</p>}
     {unknown?<div className="order-approval-warning"><p>本次操作结果尚未确认，输入和原请求已保留。</p><Button disabled={busy} onClick={()=>void mutate(pending.current?.action||'refresh',true)}>重试并核对原操作</Button></div>:
     <div className="order-approval-actions">
       {!frozen&&<>
         <p className="order-approval-action-hint">{data.blockingReasons.length?'请先处理上方订单问题。':!draft.paymentDate?'请选择支付日期。':!canSave?'请选择供应商付款明细图片。':data.capability.ready?'申请金额沿用已确认的订购单。':'可先保存草稿，飞书就绪后再提交。'}</p>
         <Button variant="outline" disabled={!canSave} onClick={()=>void mutate('save')}>保存付款草稿</Button>
         <Button disabled={!canSubmit} onClick={()=>void mutate('submit')}>提交飞书付款审批</Button>
       </>}
       {['unknown','submitting'].includes(invoice?.status||'')&&!data.order.paid&&<><p className="order-approval-retry-hint">原提交可能仍在处理中。重试会先查询同一笔申请，再按原提交继续办理，不会另建付款申请。</p><label className="order-approval-confirm"><input type="checkbox" checked={agreed} disabled={busy} onChange={e=>setAgreed(e.target.checked)}/>确认核对并继续办理原申请</label><Button disabled={!canRetry} onClick={()=>void mutate('submit')}>核对并重试原申请</Button></>}
       {['submitted','submitting','unknown','approved'].includes(invoice?.status||'')&&<Button variant="outline" disabled={busy} onClick={()=>void mutate('refresh')}>刷新审批状态</Button>}
       {link&&<a href={link} target="_blank" rel="noopener noreferrer" className="order-approval-external">在飞书查看审批 ↗</a>}
     </div>}
     {notice&&<p className="notice" role="status">{notice}</p>}
     {invoice?.status==='approved'&&<div className="order-approval-payment"><BookingInvoicePayment invoiceId={invoice.id} fullOrder onSaved={()=>{void read();onSaved?.();}}/></div>}
     <p className="order-approval-footer">审批通过后，实际付款和收货分别办理。</p>
   </div>}
   {preview&&imageUrl&&<ImagePreview url={imageUrl} name={imageName} onClose={()=>setPreview(false)}/>}
 </section>;
}
