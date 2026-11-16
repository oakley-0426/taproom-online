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
type Workspace={revision:number;order:{id:string;number:string;supplierId:string;supplierName:string;totalCents:number|null;paid:boolean;settlementTerms:string;lines:{purchaseId:string;name:string;quantity:number;liters:number;amountCents:number|null}[]};invoice:Invoice|null;attachments:Attachment[];capability:{ready:boolean;message:string;applicantName?:string};blockingReasons:string[]};
type Props={orderId:string;identity:string;initialOpen?:boolean;disabled?:boolean;canConfigure?:boolean;onConfigure?:()=>boolean;onSaved?:()=>void};
type Operation={action:'save'|'submit'|'refresh';key:string;body:string|FormData};
const endpoint='/api/procurement/order-approvals';
const labels:Record<string,string>={draft:'待核对',matched:'已核对，待提交',submitting:'正在提交',unknown:'提交结果待核验',submitted:'审批中',approved:'审批通过',failed:'提交失败',rejected:'审批拒绝',canceled:'审批已撤销'};
const money=(value:number|null)=>value===null?'待核对':'¥'+(value/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const privateUrl=(value:string|undefined)=>typeof value==='string'&&value.startsWith('/api/')&&!value.includes('\\')?value:'';
const approvalUrl=(value:string|undefined)=>{try{const u=new URL(value||'');return u.protocol==='https:'&&['applink.feishu.cn','www.feishu.cn'].includes(u.hostname)?u.href:'';}catch{return '';}};
const blank=():Draft=>({paymentDate:dayOf(new Date().toISOString()),settlementTerms:'cash',attachmentKey:''});
function workspace(value:unknown):value is Workspace {const v=value as Workspace;return !!v?.order&&Array.isArray(v.order.lines)&&Array.isArray(v.attachments)&&Array.isArray(v.blockingReasons)&&typeof v.capability?.ready==='boolean'&&Number.isSafeInteger(v.revision);}
export function orderApprovalActionLabel(status:string|undefined,paid=false){return paid?'已付清':status==='submitted'||status==='approved'?'查看付款审批':status==='unknown'||status==='submitting'?'核对审批结果':status==='rejected'||status==='canceled'?'修改后重新申请':'发起付款审批';}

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
 const missingLine=useRef<HTMLLIElement>(null);
 const card=useRef<HTMLElement>(null),working=useRef(false),mounted=useRef(true),pending=useRef<Operation|null>(null),readTicket=useRef(0),draftLoaded=useRef(false);
 const key='taproom.order-approval.draft.1.'+JSON.stringify([identity,orderId]);
 const dirty=!!data&&(JSON.stringify(draft)!==baseline||!!file),invoice=data?.invoice;
 const frozen=busy||unknown||['submitted','approved','submitting','unknown'].includes(invoice?.status||'')||data?.order.paid===true;
 const canSave=!!data&&!disabled&&!frozen&&data.blockingReasons.length===0&&!!draft.paymentDate&&!!(file||draft.attachmentKey||invoice?.attachmentUrl);
 const canRetry=!!data&&!disabled&&!busy&&!unknown&&agreed&&['unknown','submitting'].includes(invoice?.status||'')&&data.capability.ready&&!data.order.paid;
 const canSubmit=!!data&&!disabled&&!busy&&!unknown&&!dirty&&agreed&&['matched','failed'].includes(invoice?.status||'')&&data.capability.ready&&data.blockingReasons.length===0;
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
 async function mutate(action:Operation['action'],retry=false){
   if(working.current||!data)return;
   if(!retry&&((action==='save'&&!canSave)||(action==='submit'&&!canSubmit&&!canRetry)))return;
   working.current=true;setBusy(true);setError('');setNotice('');
   try{
     if(!retry||!pending.current){
       let body:string|FormData;
       if(action==='save'){
         const fields={action,orderId,revision:data.revision,version:invoice?.version||0,paymentDate:draft.paymentDate,settlementTerms:draft.settlementTerms,...(draft.attachmentKey?{attachmentKey:draft.attachmentKey}:{}),confirmed:true};
         if(file){const form=new FormData();for(const [k,v] of Object.entries(fields))form.set(k,String(v));form.set('file',file);body=form;}else body=JSON.stringify(fields);
       }else{if(!invoice)throw Error('请先保存并核对整张付款申请');body=JSON.stringify({action,orderId,id:invoice.id,version:invoice.version,confirmed:true});}
       pending.current={action,key:crypto.randomUUID(),body};
     }
     const operation=pending.current,res=await fetch(endpoint,{method:'POST',headers:{'Idempotency-Key':operation.key,...(typeof operation.body==='string'?{'Content-Type':'application/json'}:{})},body:operation.body});
     const body=await res.json().catch(()=>null);if(!mounted.current)return;
     if(!res.ok){if(res.status<500&&!body?.outcomeUnknown){pending.current=null;setUnknown(false);}else setUnknown(true);throw Error(body?.message||'未取得确定回执，请保留原操作并重试');}
     if(!workspace(body)||body.order.id!==orderId){setUnknown(true);throw Error('回执不完整，请核对原申请');}
     pending.current=null;setUnknown(false);accept(body);
     try{sessionStorage.removeItem(key);}catch{}
     setNotice(action==='save'?'整单付款信息已保存。核对金额、日期和原件后，可提交飞书。':action==='refresh'?'已读取原审批最新状态。':body.invoice?.status==='submitted'?'已提交飞书，审批结果将在此显示。':body.invoice?.message||'已取得申请处理结果。');
     onSaved?.();
   }catch(e){if(mounted.current){if(pending.current)setUnknown(true);setError(e instanceof Error?e.message:'办理失败，请重试原操作');}}
   finally{working.current=false;if(mounted.current)setBusy(false);}
 }
 const attachment=data?.attachments.find(a=>a.key===draft.attachmentKey);
 const imageUrl=fileUrl||privateUrl(attachment?.url)||privateUrl(invoice?.attachmentUrl),imageName=file?.name||attachment?.name||invoice?.name||'供应商付款明细';
 const link=approvalUrl(mobile?invoice?.approvalUrl:invoice?.approvalDesktopUrl||invoice?.approvalUrl),status=data?.order.paid?'已付清':labels[invoice?.status||'']||'尚未申请';
 const missingAmounts=data?.order.lines.filter(line=>line.quantity>0&&(line.amountCents===null||!Number.isSafeInteger(line.amountCents)||line.amountCents<=0))||[];
 const totalPending=missingAmounts.length>0||data?.order.totalCents===null;
 const remainingReasons=data?.blockingReasons.filter(reason=>!missingAmounts.length||reason!=='请先核对整单每款酒的单价、数量及应付金额'&&(reason!=='整单付款金额无效或超过支持范围'||Number(data.order.totalCents)>10000000000))||[];
 function locateMissing(){missingLine.current?.scrollIntoView({block:'center',behavior:'smooth'});missingLine.current?.focus({preventScroll:true});}
 return <section ref={card} tabIndex={-1} className="order-approval-panel" aria-label="整单付款审批">
   <header className="order-approval-heading"><div><h3>付款审批</h3><p>整单申请 · 一次付清</p></div><div className="order-approval-heading-actions"><span className={'order-approval-status status-'+(invoice?.status||'none')}>{status}</span><Button variant={open?'ghost':'default'} disabled={disabled||busy||unknown||loading} aria-expanded={open} onClick={()=>open?close():setOpen(true)}>{open?'收起付款审批':orderApprovalActionLabel(invoice?.status,data?.order.paid)}</Button></div></header>
   {loading&&<p role="status">正在读取整单付款资料…</p>}
   {error&&<p className="error-box" role="alert">{error}{!data&&<Button variant="outline" onClick={()=>void read()}>重新读取</Button>}</p>}
   {open&&data&&<div className="order-approval-body">
     <div className="order-approval-summary"><div><strong>{data.order.supplierName||'供应商待核对'}</strong><span>{data.order.number} · {data.order.lines.length} 款 · {data.order.lines.reduce((n,l)=>n+l.quantity,0)} 桶</span></div><div className="order-approval-amount"><small>整单申请金额</small><strong className={'order-approval-total'+(totalPending?' is-pending':'')}>{totalPending?'金额待核对':money(data.order.totalCents)}</strong></div></div>
     {(data.blockingReasons.length>0||!data.capability.ready)&&!data.order.paid&&<div className="order-approval-warning order-approval-checklist" role="status">
       {missingAmounts.length>0&&<div className="order-approval-issue"><span>还有 <strong>{missingAmounts.length} 款酒</strong> 需要核对单价和金额</span><Button variant="link" disabled={busy||unknown} onClick={locateMissing}>定位待核对酒款</Button></div>}
       {remainingReasons.map(reason=><p key={reason}>{reason}</p>)}
       {!data.capability.ready&&<div className="order-approval-configuration"><p>{data.capability.message}</p><details><summary>查看处理方式</summary><p>金额核对完整后，可先保存付款信息，配置就绪后再提交。</p><div className="order-approval-config-actions">{canConfigure&&<BookingDefinitionLink onConfigure={onConfigure}/>}<Button variant="outline" disabled={busy||unknown||dirty} onClick={()=>void read()}>重新核对配置</Button></div>{dirty&&<small>请先保存已修改的信息，再重新核对配置。</small>}</details></div>}
     </div>}
     {data.order.paid&&<p className="info-box">这张订购单已付清，审批历史保留供核对。</p>}
     <div className="order-approval-section-heading"><h4>核对酒款金额</h4><Button variant="link" disabled={busy||unknown||dirty||loading} onClick={()=>void read()}>刷新金额</Button></div>
     <div className="order-approval-line-head" aria-hidden="true"><span>酒款 / 规格</span><span>数量</span><span>应付金额</span><span>核对</span></div>
     <ul className="order-approval-lines" aria-label="本次整单付款明细">{data.order.lines.map(line=>{
       const needsAmount=missingAmounts.some(item=>item.purchaseId===line.purchaseId);
       return <li key={line.purchaseId} tabIndex={-1} ref={line.purchaseId===missingAmounts[0]?.purchaseId?missingLine:undefined} className={needsAmount?'needs-review':undefined}>
         <span className="order-approval-line-name"><b>{line.name}</b><small>{line.liters} L / 桶</small></span>
         <span className="order-approval-line-quantity"><small>数量</small>{line.quantity} 桶</span>
         <span className="order-approval-line-amount"><small>应付金额</small><strong>{money(line.amountCents)}</strong>{needsAmount&&line.amountCents!==null&&<small>金额需核对</small>}</span>
         <a className="order-approval-line-link" aria-label={'核对原单：'+line.name} href={'/orders?bookingOrder='+encodeURIComponent(orderId)+'&purchaseId='+encodeURIComponent(line.purchaseId)+'#purchase-detail-'+encodeURIComponent(line.purchaseId)}>核对原单</a>
       </li>;
     })}</ul>
     <fieldset disabled={disabled||frozen} className="order-approval-fields"><legend>核对付款信息</legend>
       {data.capability.applicantName&&<p className="order-approval-applicant">发起人：<strong>{data.capability.applicantName}</strong></p>}
       <div className="order-approval-form-grid"><label>支付日期<Input type="date" required value={draft.paymentDate} onChange={e=>patch({paymentDate:e.target.value})}/></label><label>结算方式<select value={draft.settlementTerms} onChange={e=>patch({settlementTerms:e.target.value as Terms})}><option value="cash">现结</option><option value="monthly">月结</option></select></label></div>
       <p className="order-approval-help">此日期用于付款申请，实际付款在审批通过后另行登记。</p>
       <div className="order-approval-evidence-heading"><strong>供应商付款明细</strong><span>{imageUrl?'已选原件，点击预览核对':'请选择包含整单明细和金额的原单图片'}</span></div>
       {data.attachments.length>0&&<label>供应商出具的付款明细<select value={file?'':draft.attachmentKey} onChange={e=>{setFile(null);patch({attachmentKey:e.target.value});}}><option value={invoice?'saved':''}>{invoice?'沿用已保存的付款明细':'选择本单关联的供应商原件'}</option>{data.attachments.map(a=><option key={a.key} value={a.key} disabled={!a.mimeType.startsWith('image/')}>{a.name}{!a.mimeType.startsWith('image/')?'（需转为图片）':''}</option>)}</select></label>}
       {!frozen&&(imageUrl?<details className="order-approval-upload-details"><summary>更换或补传原单图片</summary><label className="order-approval-upload">选择原单图片<Input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{if(!pickFile(e.target.files?.[0]))e.currentTarget.value='';}}/><small>PNG、JPG、WebP，最多 5 MiB。</small></label></details>:<label className="order-approval-upload">补传供应商原单图片<Input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{if(!pickFile(e.target.files?.[0]))e.currentTarget.value='';}}/><small>PNG、JPG、WebP，最多 5 MiB。</small></label>)}
     </fieldset>
     {imageUrl&&<div className="order-approval-attachment"><button type="button" className="order-approval-thumbnail" onClick={()=>setPreview(true)} aria-label="放大查看供应商付款明细"><img src={imageUrl} alt="供应商付款明细缩略图"/></button><div><strong>{imageName}</strong><Button variant="link" onClick={()=>setPreview(true)}>预览付款明细</Button></div></div>}
     {invoice?.message&&<p role="status">{invoice.message}</p>}
     {['rejected','canceled'].includes(invoice?.status||'')&&<p className="info-box">原审批已结束。修改并保存后可重新申请，原审批历史会保留。</p>}
     {unknown?<div className="order-approval-warning"><p>本次操作结果尚未确认，输入和原请求已保留。</p><Button disabled={busy} onClick={()=>void mutate(pending.current?.action||'refresh',true)}>重试并核对原操作</Button></div>:
     <div className="order-approval-actions">
       {!frozen&&<p className="order-approval-action-hint">{data.blockingReasons.length?'请先完成上方金额及订单核对。':!imageUrl?'请先选择供应商付款明细图片。':dirty&&invoice?'信息已修改，请先保存，再核对提交。':!invoice?'先保存核对信息，再确认提交飞书。':'核对无误后，勾选确认并提交审批。'}</p>}
       {['matched','failed'].includes(invoice?.status||'')&&!data.order.paid&&<label className="order-approval-confirm"><input type="checkbox" checked={agreed} disabled={busy||dirty} onChange={e=>setAgreed(e.target.checked)}/>已核对整单金额、支付日期和供应商原件</label>}
       {!frozen&&<Button variant={!invoice||dirty?'default':'outline'} disabled={!canSave||busy} onClick={()=>void mutate('save')}>{busy?'处理中…':invoice?'保存付款核对信息':'保存整单付款申请'}</Button>}
       {['matched','failed'].includes(invoice?.status||'')&&!data.order.paid&&<Button disabled={!canSubmit} onClick={()=>void mutate('submit')}>确认提交飞书付款审批</Button>}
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
