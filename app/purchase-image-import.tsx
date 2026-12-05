'use client';
import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {can,type Permission} from '@/lib/permissions';
import type {Store} from '@/lib/domain';
import {analyzePurchaseImport,purchaseImportBeerCandidates,type PurchaseImportDraftRow,type PurchaseImportAnalysis} from '@/lib/purchase-import';
import {canReviewPurchaseDocument,parsePurchaseDocumentDraft,purchaseDocumentSummary,purchaseLineItemsNotice} from '@/lib/purchase-document';
import {purchaseDocumentImport} from '@/lib/purchase-document-import';
import {logisticsLabels,settlementLabels,type SettlementTerms} from '@/lib/procurement';
import {confirmDiscardChanges,useUnsavedChanges} from './use-unsaved-changes';
import {createPurchaseImageReviewRows,preparePurchaseImageRows,PurchaseImageReviewError,type PurchaseImageReviewIssue,type PurchaseImageReviewField,selectPurchaseImageSupplier,selectPurchaseImageBeer,newPurchaseImageBeer,newPurchaseImageSupplier,type ImportSupplier,type PurchaseImageConfirmRow,type PurchaseImageReviewRow} from './purchase-image-review';
import {purchaseSupplierChoices} from './purchase-master-fields';
import SearchableMasterSelect from './searchable-master-select';
import PurchaseCorrectionFields,{purchaseCorrectionIssue,correctionPayload,type PurchaseCorrectionDraft} from './purchase-correction';
import type {PurchaseCorrection} from '@/lib/purchase-correction';
import './purchase-image-import.css';

type Identity={id:string;name?:string;role?:string;permissions:Permission[];mustChangePassword?:boolean};
type Source={id:string;kind:'local-image';name:string;imageUrl:string;sha256:string};
type Registered={purchaseIds:string[];sourceId?:string;message?:string};
type SupplierReviewed={submissionId:string;supplierName:string;documentCount:number;text:string;analysis:PurchaseImportAnalysis};
type ArchivedOcr={text:string;analysis:PurchaseImportAnalysis};
export type PurchaseImportCommitResponse={state:Store;revision:number;me:{id:string;name:string;role:string;permissions:Permission[];mustChangePassword:boolean};result:{purchaseIds:string[];sourceId:string;message:string}};
type ConfirmBody=PurchaseCorrection&{revision:number;confirmed:true;rows:PurchaseImageConfirmRow[]};
type FrozenOperation={body:ConfirmBody;json:string;key:string;sourceId:string;identity:string};
type Props={state:Store;revision:number;me:Identity;busy:boolean;suppliers:ImportSupplier[];
 onBeforeOpen?:()=>boolean;onActiveChange?:(active:boolean)=>void;
 onImportBusy?:(busy:boolean)=>boolean;onImportCommitted:(data:PurchaseImportCommitResponse)=>boolean};
const required:Permission[]=['purchase.view','purchase.edit','supplier.view','beer.view'];
const newKey=()=>crypto.randomUUID();
const allowedFile=(file:File)=>['image/png','image/jpeg','image/webp'].includes(file.type)&&file.size>0&&file.size<=5*1024*1024;
const errorMessage=(error:unknown)=>error instanceof Error?error.message:'操作未完成，请重试。';
const identityOf=(me:Identity)=>JSON.stringify([me.id,[...me.permissions].sort(),me.mustChangePassword===true]);
const supplierSubmissionId=(value:string)=>/^supplier-submission-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);

export default function PurchaseImageImport({state,revision,me,busy,suppliers,onBeforeOpen,onActiveChange,onImportBusy,onImportCommitted}:Props){
 const [correction,setCorrection]=useState<PurchaseCorrectionDraft>({});
 const identity=identityOf(me),allowed=required.every(permission=>can(me,permission));
 const canRecognize=can(me,'model.call');
 const createPermissions={canCreateBeer:can(me,'beer.edit'),canCreateSupplier:can(me,'supplier.edit')};
 const [open,setOpen]=useState(false),[draftIdentity,setDraftIdentity]=useState(identity),[source,setSource]=useState<Source|null>(null),[text,setText]=useState(''),[analyzedText,setAnalyzedText]=useState('');
 const [rows,setRows]=useState<PurchaseImageReviewRow[]>([]),[unassigned,setUnassigned]=useState<string[]>([]),[registered,setRegistered]=useState<Registered|null>(null);
 const [itemTable,setItemTable]=useState(false);
 const [requestedSource,setRequestedSource]=useState(''),[requestedSubmission,setRequestedSubmission]=useState(''),[loadingArchived,setLoadingArchived]=useState(false),archivedAttempt=useRef('');
 const [supplierReviewed,setSupplierReviewed]=useState<SupplierReviewed|null>(null),[archivedOcr,setArchivedOcr]=useState<ArchivedOcr|null>(null);
 const [localFile,setLocalFile]=useState<File|null>(null),[sourceSupplierName,setSourceSupplierName]=useState('');
 const [phase,setPhase]=useState<'idle'|'uploading'|'submitting'|'unknown'|'checking'>('idle'),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [preview,setPreview]=useState<{revision:number;rows:PurchaseImageConfirmRow[];correction:PurchaseCorrection}|null>(null),[frozen,setFrozen]=useState<FrozenOperation|null>(null);
 const [reviewToast,setReviewToast]=useState<{message:string;fading:boolean}|null>(null),[highlight,setHighlight]=useState<PurchaseImageReviewIssue|null>(null);
 const reviewRoot=useRef<HTMLElement|null>(null),fileInput=useRef<HTMLInputElement|null>(null),reviewTimers=useRef<ReturnType<typeof setTimeout>[]>([]);
 const priorBeer=useRef(new Map<string,string>());
 const priorSupplier=useRef(new Map<string,Pick<PurchaseImageReviewRow,'supplierId'|'supplierVersion'|'supplierDefaultTerms'|'settlementTerms'|'settlementOverrideConfirmed'>>());
 const archivedReviewBaseline=useRef<string|null>(null);
 const currentIdentity=useRef(identity),generation=useRef(0),abort=useRef<AbortController|null>(null),mounted=useRef(true),working=useRef(false),pending=useRef<FrozenOperation|null>(null),ownedLock=useRef<((busy:boolean)=>boolean)|null>(null);
 const activeCallback=useRef(onActiveChange);activeCallback.current=onActiveChange;
 if(currentIdentity.current!==identity){currentIdentity.current=identity;generation.current+=1;}
 const contextValid=draftIdentity===identity&&allowed;
 const locked=!!frozen||phase==='submitting'||phase==='checking',loading=phase==='uploading',ownBusy=!!ownedLock.current;
 const dirty=open&&contextValid&&!registered&&(!!source||!!text||rows.length>0||loading);
 useUnsavedChanges(dirty,open&&(loading||locked), '订购图片核对');
 function release(){ownedLock.current?.(false);ownedLock.current=null;}
 function clearReviewFeedback(){for(const timer of reviewTimers.current)clearTimeout(timer);reviewTimers.current=[];setReviewToast(null);setHighlight(null);}
 function reviewTarget(field:PurchaseImageReviewField,rowId?:string){return {'data-review-field':field,'data-review-row':rowId||'','data-review-highlighted':highlight?.field===field&&highlight?.rowId===rowId?true:undefined};}
 function showReviewIssue(issue:PurchaseImageReviewIssue){
  clearReviewFeedback();setReviewToast({message:issue.message,fading:false});
  const ticket=generation.current,who=identity;
  reviewTimers.current.push(setTimeout(()=>{
   if(!current(ticket,who))return;
   setReviewToast({message:issue.message,fading:true});setHighlight(issue);
   const target=Array.from(reviewRoot.current?.querySelectorAll<HTMLElement>('[data-review-field]')||[]).find(element=>element.dataset.reviewField===issue.field&&element.dataset.reviewRow===(issue.rowId||''));
   if(target){
    if(target instanceof HTMLDetailsElement)target.open=true;
    target.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center'});
    target.querySelector<HTMLElement>('input:not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(:disabled),[role="combobox"]')?.focus({preventScroll:true});
   }
   reviewTimers.current.push(setTimeout(()=>{if(current(ticket,who))setReviewToast(null);},400));
  },5000));
 }
 function clear(){priorBeer.current.clear();priorSupplier.current.clear();clearReviewFeedback();archivedReviewBaseline.current=null;setCorrection({});abort.current?.abort();abort.current=null;generation.current+=1;pending.current=null;working.current=false;release();setSource(null);setItemTable(false);setLoadingArchived(false);setSupplierReviewed(null);setArchivedOcr(null);setLocalFile(null);setSourceSupplierName('');setText('');setAnalyzedText('');setRows([]);setUnassigned([]);setRegistered(null);setPreview(null);setFrozen(null);setPhase('idle');setError('');}
 function invalidateIdentity(message='账号或权限已变化，请重新打开图片核对。'){
  const advice=pending.current?' 请先到订单列表核对本次登记结果。':'';
  clear();setOpen(false);setDraftIdentity(currentIdentity.current);activeCallback.current?.(false);
  setNotice('');setError(message+advice);window.dispatchEvent(new Event('taproom:identity-refresh'));
 }
 async function handleAccessFailure(response:Response,ticket:number,who:string){
  if(response.status!==401&&response.status!==403)return false;
  if(response.status===401){invalidateIdentity('登录已失效，请重新登录。');return true;}
  const reason=await response.json().catch(()=>null);
  if(!current(ticket,who))return true;
  if(reason?.code==='ORIGIN_MISMATCH'){
   // A previous attempt may already have committed. Keep its original idempotency key.
   if(pending.current)setPhase('unknown');
   setError('请求来源校验失败。请从门店系统原入口打开订单页。'+(pending.current?'请先查询本次登记结果。':''));
   return true;
  }
  if(reason?.code==='MODEL_PERMISSION_REQUIRED'){
   const message='当前账号未获图片识别权限。可用单款登记或多酒款订购单手工录入，也可请管理员开通模型调用权限。';
   if(canRecognize)invalidateIdentity(message);
   else setError(message);
   return true;
  }
  invalidateIdentity('当前账号无法继续这次操作，请核对账号和订购权限。');
  return true;
 }
 useEffect(()=>{if(draftIdentity!==identity||!allowed){clear();setOpen(false);setDraftIdentity(identity);activeCallback.current?.(false);setNotice('账号或权限已变化，先前图片和核对内容已清除。');}},[identity,allowed,draftIdentity]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;generation.current+=1;for(const timer of reviewTimers.current)clearTimeout(timer);abort.current?.abort();release();activeCallback.current?.(false);};},[]);
 useEffect(()=>{if(preview&&!frozen&&preview.revision!==revision){setPreview(null);setError('采购资料已更新，请重新预览本次明细后再确认。');}},[revision,preview,frozen]);
 useEffect(()=>{const read=()=>{const params=new URL(window.location.href).searchParams,id=params.get('supplierImport')||'',submission=params.get('supplierSubmission')||'';if(id&&!/^[a-f0-9]{64}$/.test(id)||submission&&(!id||!supplierSubmissionId(submission))){setRequestedSource('');setRequestedSubmission('');setNotice('供应商原单入口无效，请从待审核资料重新打开。');return;}setRequestedSource(id);setRequestedSubmission(submission);};read();window.addEventListener('popstate',read);return()=>window.removeEventListener('popstate',read);},[]);
 useEffect(()=>{const key=identity+':'+requestedSource+':'+requestedSubmission;if(!requestedSource||!allowed||busy||working.current||archivedAttempt.current===key)return;archivedAttempt.current=key;void loadArchivedSource(requestedSource,requestedSubmission);},[requestedSource,requestedSubmission,identity,allowed,busy]);
 function begin(){if(busy||!allowed||onBeforeOpen&&!onBeforeOpen())return;clear();setDraftIdentity(identity);setNotice('');setOpen(true);onActiveChange?.(true);}
 function close(){if(locked||working.current&&!loading)return;if(dirty&&!confirmDiscardChanges('订购图片核对'))return;clear();setOpen(false);onActiveChange?.(false);}
 const current=(ticket:number,who:string)=>mounted.current&&generation.current===ticket&&currentIdentity.current===who;
 async function loadArchivedSource(id:string,submissionId=requestedSubmission){
  if(!/^[a-f0-9]{64}$/.test(id)||submissionId&&!supplierSubmissionId(submissionId)||locked||busy||working.current||!allowed)return;
  if(onBeforeOpen&&!onBeforeOpen()){setNotice('请先结束当前办理，再点击“载入供应商原单”继续核对。');return;}
  if(dirty&&!confirmDiscardChanges('当前订购图片核对'))return;
  clear();setDraftIdentity(identity);setNotice('');setOpen(true);onActiveChange?.(true);setPhase('uploading');setLoadingArchived(true);working.current=true;
  const ticket=generation.current,who=identity,controller=new AbortController();abort.current=controller;
  let timedOut=false;const timer=setTimeout(()=>{timedOut=true;controller.abort();},30000);
  try{
   const response=await fetch(`/api/procurement/imports/${encodeURIComponent(id)}/draft${submissionId?'?supplierSubmission='+encodeURIComponent(submissionId):''}`,{cache:'no-store',signal:controller.signal});
   if(!current(ticket,who))return;
   if(await handleAccessFailure(response,ticket,who))return;
   const data=await response.json();if(!current(ticket,who))return;
   if(!response.ok)throw Error(data.message||'已归档原单暂时无法载入，请重试。');
   if(data.source?.id!==id||typeof data.source?.imageUrl!=='string')throw Error('归档原单回执不完整，请重新打开。');
   if(submissionId){const reviewed=data.supplierReviewed;if(!reviewed||reviewed.submissionId!==submissionId||typeof reviewed.supplierName!=='string'||typeof reviewed.text!=='string'||!Number.isSafeInteger(reviewed.documentCount)||reviewed.documentCount<1||!Array.isArray(reviewed.analysis?.rows)||!Array.isArray(reviewed.analysis?.unassigned))throw Error('已审核供应商核对明细未完整返回，请从审核来源重新打开，不能自动降为旧OCR资料。');setSupplierReviewed(reviewed);}
   if(typeof data.text==='string'&&Array.isArray(data.analysis?.rows)&&Array.isArray(data.analysis?.unassigned))setArchivedOcr({text:data.text,analysis:data.analysis});
   setSource(data.source);setItemTable(false);setLocalFile(null);setSourceSupplierName('');setPreview(null);
   if(data.registered){
    if(!Array.isArray(data.registered.purchaseIds))throw Error('已登记原单回执不完整，请查询原订单。');
    setText('');setAnalyzedText('');setRows([]);setUnassigned([]);setRegistered(data.registered);
    setNotice('这份供应商原单已经登记采购，请查看原登记结果；不会重复创建。');return;
   }
   if(typeof data.text!=='string'||!Array.isArray(data.analysis?.rows)||!Array.isArray(data.analysis?.unassigned))throw Error('归档候选内容不完整，请重新打开。');
   const initialRows=createPurchaseImageReviewRows(data.analysis.rows,'',suppliers);archivedReviewBaseline.current=JSON.stringify({text:data.text,rows:initialRows,correction:{}});
   setText(data.text);setAnalyzedText(data.text);setRows(initialRows);setUnassigned(data.analysis.unassigned);setRegistered(null);
   setNotice(`已载入供应商原单及 ${data.analysis.rows.length} 行候选，未重新调用图片识别。请对照原图核对酒款、桶装规格、数量、每桶价格和供应商身份，再明确保存；未提供项保持未知。`);
  }catch(error){if(current(ticket,who)&&(timedOut||!controller.signal.aborted))setError(timedOut?'载入已归档原单超时，请重试；未创建采购。':errorMessage(error));}
  finally{clearTimeout(timer);if(current(ticket,who)){setPhase('idle');setLoadingArchived(false);working.current=false;abort.current=null;}}
 }


 function adoptSupplierReviewed(){
  if(!supplierReviewed||supplierReviewed.submissionId!==requestedSubmission||!contextValid||locked||loading||busy||working.current||registered||frozen||phase==='unknown')return;
  const manuallyChanged=archivedReviewBaseline.current===null?dirty:archivedReviewBaseline.current!==JSON.stringify({text,rows,correction});
  if(manuallyChanged&&!confirmDiscardChanges('当前采购明细的人工核对'))return;
  archivedReviewBaseline.current=null;clearReviewFeedback();abort.current?.abort();abort.current=null;generation.current+=1;
  setText(supplierReviewed.text);setAnalyzedText(supplierReviewed.text);setSourceSupplierName(supplierReviewed.supplierName);
  setRows(createPurchaseImageReviewRows(supplierReviewed.analysis.rows,supplierReviewed.supplierName,suppliers));setUnassigned(supplierReviewed.analysis.unassigned);setPreview(null);setError('');setItemTable(false);
  setNotice(`已明确采用本次已审核供应商填写的 ${supplierReviewed.analysis.rows.length} 行明细作为当前候选。原图和原OCR资料仍保留；请逐款重新核对酒款、供应商、桶装容量、订购数量及每桶价格，再预览并确认。${supplierReviewed.documentCount>1?'本次包含多张原单，未自动猜测行与图片的对应关系。':''}`);
 }
 async function upload(file:File){
  if(locked||busy||working.current||registered)return;
  if(!allowedFile(file)){setError('请选择不超过 5 MB 的 PNG、JPEG 或 WebP 图片。');return;}
  if(dirty&&!confirmDiscardChanges('当前订购图片核对'))return;
  clearReviewFeedback();archivedReviewBaseline.current=null;setSupplierReviewed(null);setArchivedOcr(null);abort.current?.abort();generation.current+=1;setDraftIdentity(identity);setNotice('');setError('');setPreview(null);setPhase('uploading');working.current=true;
  const ticket=generation.current,who=identity,controller=new AbortController();abort.current=controller;
  let timedOut=false;const timer=setTimeout(()=>{timedOut=true;controller.abort();},45000);
  try{
   const form=new FormData();form.append('file',file);
   const response=await fetch('/api/procurement/imports',{method:'POST',body:form,signal:controller.signal});
   if(!current(ticket,who))return;
   if(await handleAccessFailure(response,ticket,who))return;
   const data=await response.json();if(!current(ticket,who))return;
   if(!response.ok)throw Error(data.message||'图片读取未完成，请重试。');
   if(!data.source?.id||!data.source?.imageUrl)throw Error('图片读取结果不完整，请重新选择。');
   if(data.registered){
    setSource(data.source);setItemTable(false);setLocalFile(null);setSourceSupplierName('');setText('');setAnalyzedText('');setRows([]);setUnassigned([]);setRegistered(data.registered);
    setNotice('这张图片已登记采购，请核对下方订单号。');window.dispatchEvent(new Event('taproom:refresh'));return;
   }
   if(data.reviewSource!=='structured_candidate'||!Array.isArray(data.purchaseDocument?.rows))throw Error('当前服务尚未提供完整图片识别结果，请刷新页面或检查服务版本。');
   // The shared parser accepts model fields; server-generated row IDs are rebuilt deterministically.
   const document=parsePurchaseDocumentDraft({...data.purchaseDocument,rows:data.purchaseDocument.rows.map(({id,...row}:Record<string,unknown>)=>row)});
   const {text:original,analysis}=purchaseDocumentImport(document);
   setSource(data.source);setItemTable(document.classification==='line-items');setLocalFile(file);setSourceSupplierName(document.supplierName);setText(original);setAnalyzedText(original);setRows(createPurchaseImageReviewRows(analysis.rows,document.supplierName,suppliers));setUnassigned(analysis.unassigned);setRegistered(null);
   setNotice(canReviewPurchaseDocument(document)?`已整理 ${analysis.rows.length} ${document.classification==='line-items'?'行商品候选，单据性质及是否已订购待确认':'款订购信息'}，请对照原图逐款核对。${document.hasUnallocatedDiscount?'单据含整单优惠，尚未分摊至每桶价格。':''}`:purchaseDocumentSummary(document));
  }catch(error){if(current(ticket,who)&&(timedOut||!controller.signal.aborted))setError(timedOut?'图片识别超时，原核对内容已保留，请重新识别或更换图片。':errorMessage(error));}
  finally{clearTimeout(timer);if(current(ticket,who)){setPhase('idle');working.current=false;abort.current=null;}}
 }
 function reanalyze(){
  if(locked||busy||!source)return;
  if(rows.length&&!confirmDiscardChanges('当前明细的人工核对'))return;
  try{const analysis=analyzePurchaseImport(text);setRows(createPurchaseImageReviewRows(analysis.rows,sourceSupplierName,suppliers));setUnassigned(analysis.unassigned);setAnalyzedText(text);setPreview(null);setError('');
   if(!analysis.rows.length)setNotice('当前文字未找到完整明细，可继续编辑或手工添加；需要重新看图时请点击“重新识别原图”。');else setNotice('已整理当前文字，请逐款重新核对；本次没有重新识别图片。');
  }catch(error){setError(errorMessage(error));}
 }
 function addRow(){
  if(locked||busy||rows.length>=20)return;
  const draft:PurchaseImportDraftRow={id:'manual-'+newKey(),raw:'人工补充，请对照原图核对',name:'',brewery:'',liters:'',count:'',purchasePrice:'',priceBasis:'unknown',packaging:'unknown',warnings:[]};
  setRows(current=>[...current,...createPurchaseImageReviewRows([draft])]);setPreview(null);setError('');
 }
 function removeRow(id:string){if(locked||busy)return;setRows(current=>current.filter(row=>row.id!==id));setPreview(null);setError('');}
 function focusMasterField(rowId:string,field:'beer'|'supplier',selector:string){
  requestAnimationFrame(()=>{
   const wrapper=reviewRoot.current?.querySelector(`[data-review-row="${CSS.escape(rowId)}"][data-review-field="${field}"]`);
   wrapper?.querySelector<HTMLElement>(selector)?.focus();
  });
 }
 function editNewMaster(row:PurchaseImageReviewRow,field:'beer'|'supplier'){
  if(field==='beer'&&!row.newBeer){
   priorBeer.current.set(row.id,row.beerId);
   updateRow(row.id,newPurchaseImageBeer(row));
  }
  if(field==='supplier'&&!row.newSupplier){
   const {supplierId,supplierVersion,supplierDefaultTerms,settlementTerms,settlementOverrideConfirmed}=row;
   priorSupplier.current.set(row.id,{supplierId,supplierVersion,supplierDefaultTerms,settlementTerms,settlementOverrideConfirmed});
   updateRow(row.id,newPurchaseImageSupplier(row,sourceSupplierName));
  }
  focusMasterField(row.id,field,'.purchase-master-detail input');
 }
 function cancelNewMaster(row:PurchaseImageReviewRow,field:'beer'|'supplier'){
  if(field==='beer')updateRow(row.id,selectPurchaseImageBeer(row,priorBeer.current.get(row.id)||''));
  else updateRow(row.id,{...priorSupplier.current.get(row.id),newSupplier:undefined});
  focusMasterField(row.id,field,'[role=combobox]');
 }
 function updateRow(id:string,change:Partial<PurchaseImageReviewRow>){if(locked||busy)return;if(highlight?.rowId===id)setHighlight(null);setRows(current=>current.map(row=>row.id===id?{...row,...change}:row));setPreview(null);setError('');}
 function review(){
  if(locked||busy||!source)return;setError('');clearReviewFeedback();
  if(text!==analyzedText){showReviewIssue({message:'识别原文已有修改，请先重新整理当前文字，核对后再继续。',field:'source'});return;}
  try{const issue=purchaseCorrectionIssue(state,correction,can(me,'history.write'));if(issue)throw Error(issue);const confirmedRows=preparePurchaseImageRows(rows,state.beers,suppliers,createPermissions);setPreview({revision,rows:confirmedRows,correction:correctionPayload(correction)});}catch(error){if(error instanceof PurchaseImageReviewError)showReviewIssue(error.issue);else setError(errorMessage(error));}
 }
 function finishRegistered(value:Registered){setRegistered(value);setFrozen(null);pending.current=null;setPreview(null);setPhase('idle');setError('');setNotice(value.message||'已登记店外采购，付款均为未付；实际到店后请另行收货。');working.current=false;release();window.dispatchEvent(new Event('taproom:refresh'));}
 async function submit(){
  if(working.current||!source||!contextValid||registered)return;
  const retry=pending.current;
  if(!retry&&(!preview||preview.revision!==revision||busy))return;
  if(!retry){
   let confirmedRows:PurchaseImageConfirmRow[];try{confirmedRows=preparePurchaseImageRows(rows,state.beers,suppliers,createPermissions);}catch(error){setPreview(null);setError(errorMessage(error));return;}
   if(JSON.stringify(confirmedRows)!==JSON.stringify(preview!.rows)){setPreview(null);setError('明细已变化，请重新预览。');return;}
   if(onImportBusy){if(!onImportBusy(true)){setError('另一笔操作正在保存，请稍后重试。');return;}ownedLock.current=onImportBusy;}
   const body:ConfirmBody={revision:preview!.revision,confirmed:true,rows:confirmedRows,...preview!.correction};pending.current={body,json:JSON.stringify(body),key:newKey(),sourceId:source.id,identity};
  }
  const operation=pending.current!;if(operation.identity!==identity){invalidateIdentity();return;}
  setFrozen(operation);setPhase('submitting');setError('');working.current=true;
  const ticket=generation.current,controller=new AbortController();abort.current=controller;
  try{
   const response=await fetch(`/api/procurement/imports/${encodeURIComponent(operation.sourceId)}/confirm`,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':operation.key},body:operation.json,signal:controller.signal});
   if(!current(ticket,operation.identity))return;
   if(await handleAccessFailure(response,ticket,operation.identity))return;
   const data=await response.json();if(!current(ticket,operation.identity))return;
   if(!response.ok&&Array.isArray(data.registered?.purchaseIds)&&data.registered.purchaseIds.length){finishRegistered(data.registered);return;}
   if(!response.ok){
    if([400,409,413,415,422].includes(response.status)){pending.current=null;setFrozen(null);setPreview(null);setPhase('idle');release();if(response.status===409)window.dispatchEvent(new Event('taproom:refresh'));throw Error(data.message||'资料未保存，请重新核对后预览。');}
    throw Error(data.message||'登记结果尚未确认。');
   }
   if(data.me?.id!==me.id||identityOf(data.me)!==operation.identity){invalidateIdentity();return;}
   if(!data.state||!Number.isInteger(data.revision)||!Array.isArray(data.result?.purchaseIds))throw Error('登记回执不完整，请查询本次结果。');
   if(!onImportCommitted(data)){setPhase('unknown');setError('已收到登记回执，页面资料尚待同步。请查询本次登记结果。');return;}
   finishRegistered(data.result);
  }catch(error){
   if(current(ticket,operation.identity)&&!controller.signal.aborted){if(pending.current){setPhase('unknown');setError('本次登记结果尚未确认，已保留原内容。请查询结果或重试本次登记，勿重新创建。');}else setError(errorMessage(error));}
  }finally{if(current(ticket,operation.identity)){working.current=false;abort.current=null;}}
 }
 async function checkStatus(){
  const operation=pending.current;if(!operation||working.current||operation.identity!==identity)return;
  setPhase('checking');setError('');working.current=true;
  const ticket=generation.current,controller=new AbortController();abort.current=controller;
  try{
   const response=await fetch(`/api/procurement/imports/${encodeURIComponent(operation.sourceId)}/status`,{cache:'no-store',signal:controller.signal});
   if(!current(ticket,operation.identity))return;
   if(await handleAccessFailure(response,ticket,operation.identity))return;
   const data=await response.json();if(!current(ticket,operation.identity))return;
   if(!response.ok)throw Error(data.message||'暂时无法查询登记结果。');
   if(data.registered?.purchaseIds?.length){finishRegistered(data.registered);}
   else{setPhase('unknown');setNotice('暂未查到已登记订单。请重试本次相同登记；原操作内容仍被保留。');}
  }catch(error){if(current(ticket,operation.identity)&&!controller.signal.aborted){setPhase('unknown');setError(errorMessage(error));}}
  finally{if(current(ticket,operation.identity)){working.current=false;abort.current=null;}}
 }
 if(!allowed)return null;
 const externalBusy=busy&&!ownBusy,disabled=loading||locked||externalBusy;
 return <div className="purchase-image-entry">
  {!open&&<Button type="button" variant="outline" disabled={busy} onClick={begin}>{canRecognize?'图片识别':'查询已登记图片'}</Button>}
  {requestedSource&&source?.id!==requestedSource&&<Button type="button" variant="outline" disabled={busy||locked||loading} onClick={()=>void loadArchivedSource(requestedSource)}>载入供应商原单</Button>}
  {!open&&error&&<p role="alert" className="error-box">{error}</p>}
  {!open&&notice&&<p role="status" className="notice">{notice}</p>}
  {open&&contextValid&&<section ref={reviewRoot} className="purchase-image-import supplier-form form-stack" aria-label="桶装酒订购图片核对">
   <div className="supplier-actions"><div><h3>核对桶装酒订购信息</h3><p className="muted">{canRecognize?'上传图片将使用图片服务整理订购信息。核对后保存为待到货采购，收货与付款分别记录。':'选择已登记的订购原图，可查询关联的采购单号。'}</p></div><Button type="button" variant="outline" disabled={locked} onClick={close}>关闭图片核对</Button></div>
   <div className="steps"><span className={!source?'on':''}>1 选择图片</span><span className={source&&!preview&&!registered?'on':''}>2 人工核对</span><span className={preview||registered?'on':''}>3 完成信息核对并保存</span></div>
   {itemTable&&!registered&&<p role="status" className="info-box">{purchaseLineItemsNotice}</p>}
   {error&&<p role="alert" className="error-box">{error}</p>}{notice&&<p role="status" className="notice">{notice}</p>}
   {reviewToast&&<div role="alert" className={'purchase-image-review-toast'+(reviewToast.fading?' fading':'')}><strong>请先完成核对</strong><p>{reviewToast.message}</p></div>}
   {!registered&&!frozen&&<div className="purchase-image-upload"><strong>{source?'重新选择订购图片':'选择订购图片'}</strong><Button type="button" disabled={disabled} onClick={()=>fileInput.current?.click()}>{canRecognize?'添加图片':'选择已登记图片'}</Button><input ref={fileInput} className="purchase-image-file-input" tabIndex={-1} aria-label="订购图片文件" type="file" accept="image/png,image/jpeg,image/webp" disabled={disabled} onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)void upload(file);}}/><small>PNG、JPEG 或 WebP，最大 5 MB。</small></div>}
   {!registered&&!canRecognize&&<p className="info-box">当前账号未获图片识别权限。可上传已登记图片查询结果；未登记图片请联系管理员开通识别权限。</p>}
   {source&&supplierReviewed&&<section className="purchase-supplier-reviewed" aria-label="已审核供应商核对明细"><h4>已审核供应商核对明细</h4><p>来自供应商：{supplierReviewed.supplierName}。这是该次已审核填报的完整核对表，本次关联 {supplierReviewed.documentCount} 张原单。系统不自动猜测各行对应哪张图片，采用前请对照原图核对，避免按每张原单重复登记整张核对表。</p><p>原OCR候选保持原样。点击下方按钮才会将当前候选替换为这份供应商核对明细；酒款、供应商、桶装规格、数量和每桶价仍需按原流程明确确认。</p><div className="purchase-reviewed-table-scroll"><table><thead><tr><th>酒款／酒厂</th><th>每桶容量</th><th>订购桶数</th><th>报价与口径</th><th>包装</th></tr></thead><tbody>{supplierReviewed.analysis.rows.map(row=><tr key={row.id}><td>{row.name||'待补'}<br/>{row.brewery||'酒厂待补'}</td><td>{row.liters?row.liters+' L':'未知，待核对'}</td><td>{row.count||'未知，待核对'}</td><td>{row.purchasePrice||'未提供'}{row.purchasePrice?(row.priceBasis==='per-keg'?'／桶':row.priceBasis==='line-total'?'（行合计）':'（口径待核对）'):''}</td><td>{row.packaging==='keg'?'桶装':row.packaging==='unsupported'?'非桶装，排除':'未知，待核对'}</td></tr>)}</tbody></table></div>{!supplierReviewed.analysis.rows.length&&<p>这份已审核资料尚无可采用明细，可保留原单并手工补充。</p>}<Button type="button" variant="outline" disabled={disabled||!!registered||!!frozen||phase==='unknown'||supplierReviewed.submissionId!==requestedSubmission||!supplierReviewed.analysis.rows.length} onClick={adoptSupplierReviewed}>采用已审核供应商明细</Button>{archivedOcr&&<details className="purchase-reviewed-ocr"><summary>查看保留的原OCR候选与文字</summary><div className="purchase-reviewed-table-scroll"><table><thead><tr><th>原识别酒款／酒厂</th><th>容量</th><th>数量</th><th>价格口径</th></tr></thead><tbody>{archivedOcr.analysis.rows.map(row=><tr key={row.id}><td>{row.name}<br/>{row.brewery}</td><td>{row.liters||'未知'}</td><td>{row.count||'未知'}</td><td>{row.purchasePrice||'未提供'} · {row.priceBasis==='per-keg'?'每桶':row.priceBasis==='line-total'?'行合计':'口径未知'}</td></tr>)}</tbody></table></div><pre>{archivedOcr.text||'原OCR文字为空，原始图片仍保留。'}</pre></details>}</section>}
   {source&&localFile&&!registered&&!frozen&&<Button type="button" variant="outline" disabled={disabled||!canRecognize} onClick={()=>void upload(localFile)}>重新识别原图</Button>}
   {loading&&<p role="status" className="info-box">{loadingArchived?'正在载入已归档原单及候选，不会重新调用图片识别…':canRecognize?'正在识别图片中的订购明细…':'正在查询已登记图片…'}</p>}
   {source&&<div className="purchase-image-columns"><aside className="purchase-image-original"><h4>订购原图</h4><img src={source.imageUrl} alt={`订购原图：${source.name}`} onError={()=>setError('原图暂时无法显示，请检查登录状态或重新打开。')}/><p className="muted">{source.name}</p><p className="muted">请对照原图核对酒名、规格、桶数和价格。识别文字只作为候选。</p></aside>
    <div className="purchase-image-details">
     {registered?<section className="review" aria-label="订购图片登记回执"><h4>订购信息已保存为采购</h4><p>付款状态以采购订单为准，收货和付款请分别处理。</p><ul>{registered.purchaseIds.map(id=><li key={id}><span>{id}</span>{['purchase.view','purchase.receive','inventory.receive'].every(permission=>can(me,permission as Permission))&&<> · <a href={`/tap-control?purchase=${encodeURIComponent(id)}`} aria-label={`关联采购单 ${id}`}>去语音助手关联收货</a></>}</li>)}</ul><p>同一图片不会再次登记。可关闭核对查看采购列表。</p></section>:<>
      <details {...reviewTarget('source')} className="purchase-image-transcript" open={!rows.length||undefined}><summary>查看或修正识别文字</summary><label>识别文字<textarea aria-label="订购图片识别原文" maxLength={40000} rows={8} disabled={disabled||!!preview} value={text} onChange={event=>{setText(event.target.value);setPreview(null);setError('');}}/></label><Button type="button" variant="outline" disabled={disabled||!!preview} onClick={reanalyze}>重新整理当前文字</Button><p className="muted">这里只整理当前文字，不会重新看图；会替换当前明细，之前的人工选择需要重新核对。需要再次识别图片时，请点击“重新识别原图”。</p></details>
      {sourceSupplierName&&<p className="muted">供货方候选：{sourceSupplierName}。请逐款核对供应商；{createPermissions.canCreateSupplier?'缺少时可在下方选择“＋ 新增供应商”。':'如需新增供应商，请联系有权限的管理员。'}</p>}
      {unassigned.length>0&&<details className="info-box"><summary>另有 {unassigned.length} 条文字未形成明细，请对照原图核查</summary><ul>{unassigned.map((value,index)=><li key={index}>{value}</li>)}</ul></details>}
      {frozen&&<div role="alert" className="info-box"><h4>{phase==='submitting'?'正在登记采购…':phase==='checking'?'正在查询登记结果…':'本次登记结果尚未确认'}</h4><p>已保留本次 {frozen.body.rows.length} 款的确认内容。核对结果前不能修改或另建同一批采购。</p>{phase==='unknown'&&<div className="supplier-actions"><Button type="button" variant="outline" onClick={()=>void checkStatus()}>查询本次登记结果</Button><Button type="button" onClick={()=>void submit()}>重试本次相同登记</Button></div>}</div>}
      <PurchaseCorrectionFields state={state} value={correction} allowed={can(me,'history.write')} disabled={disabled||!!preview} onChange={value=>{setCorrection(value);setPreview(null);setError('');}}/>
      {preview?<section className="review" aria-label="订购图片采购预览"><h4>核对后将保存 {preview.rows.length} 款待到货采购</h4><div className="purchase-image-preview-list">{preview.rows.map((row,index)=><article key={row.sourceRowId}><strong>{index+1}. {[row.newBeer?.brewery??state.beers.find(beer=>beer.id===row.beerId)?.brewery,row.newBeer?.name??state.beers.find(beer=>beer.id===row.beerId)?.name].filter(Boolean).join(' · ')}{row.newBeer?'（新增酒款）':''}</strong><p>{row.newSupplier?.name??suppliers.find(item=>item._id===row.supplierId)?.name}{row.newSupplier?'（新增供应商）':''} · {row.count} 桶 × {row.liters} L</p><p>每桶实付价：{row.purchasePrice===''?'未填写':`¥${row.purchasePrice}`} · {settlementLabels[row.settlementTerms]} · {logisticsLabels[row.logistics]}</p></article>)}</div><p className="info-box"><strong>本次全部登记为未付，不增加店内库存。</strong>确认后将一并保存新增资料与各款对应的供货关系。付款、到货收货另行办理。</p><div className="supplier-actions"><Button type="button" disabled={disabled} onClick={()=>void submit()}>完成信息核对并保存 {preview.rows.length} 款待到货采购</Button><Button type="button" variant="outline" disabled={disabled} onClick={()=>setPreview(null)}>返回修改明细</Button></div></section>:<div {...reviewTarget('rows')} className="purchase-image-rows">{rows.map((row,index)=>{
       const supplier=suppliers.find(item=>item._id===row.supplierId),candidates=purchaseImportBeerCandidates(row,state.beers),unsupported=row.packaging==='unsupported',candidateIds=new Set(candidates.map(beer=>beer.id)),remaining=state.beers.filter(beer=>!candidateIds.has(beer.id));
       const supply=purchaseSupplierChoices(suppliers,row);
       return <article {...reviewTarget('rows',row.id)} key={row.id} className={'purchase-image-row'+(!row.selected?' ignored':'')} aria-label={`订购明细 ${index+1}`}><div className="supplier-actions"><h4>明细 {index+1} · {row.name||'待核对酒款'}</h4><label className="checkline"><input type="checkbox" disabled={disabled||unsupported} checked={row.selected} onChange={event=>updateRow(row.id,{selected:event.target.checked})}/>{unsupported?'不支持此包装':'登记此款'}</label><Button type="button" variant="ghost" aria-label={`移除明细 ${index+1}`} disabled={disabled} onClick={()=>removeRow(row.id)}>移除此条</Button></div>
        <p className="purchase-image-raw">{row.raw}</p>{row.warnings.length>0&&<ul className="purchase-image-warnings">{row.warnings.map((warning,i)=><li key={i}>{warning}</li>)}</ul>}
        {unsupported?<p className="info-box">此行疑似瓶装、罐装或箱装，本次不登记。若识别有误，请对照原图手工添加一条桶装酒明细。</p>:row.selected&&<fieldset disabled={disabled} style={{border:0,padding:0}}><div className="supplier-fields">
         <div {...reviewTarget('beer',row.id)} className="purchase-image-master-field"><span>已有酒款 / 新增 *</span><SearchableMasterSelect label={`明细 ${index+1} 已有酒款`} pendingDraft={row.newBeer?{label:'新增酒款',name:row.newBeer.name}:undefined} value={row.beerId} placeholder={row.newBeer?`待新增：${row.newBeer.name||'请填写酒款名称'}`:'请明确选择已有酒款'} options={[...candidates,...remaining].map(beer=>({id:beer.id,label:[beer.brewery,beer.name].filter(Boolean).join(' · ')}))} disabled={disabled} canCreate={createPermissions.canCreateBeer} createLabel="新增酒款" onSelect={id=>updateRow(row.id,selectPurchaseImageBeer(row,id))} onCreate={()=>editNewMaster(row,'beer')}/>{row.newBeer&&<><label className="purchase-master-detail">新增酒款名称<Input aria-label={`明细 ${index+1} 新增酒款名称`} value={row.newBeer.name} maxLength={240} onChange={event=>updateRow(row.id,{newBeer:{...row.newBeer!,name:event.target.value}})}/></label>
          <Button type="button" variant="ghost" disabled={disabled} onClick={()=>cancelNewMaster(row,'beer')}>取消新增酒款</Button>
          <label>酒厂（选填）<Input aria-label={`明细 ${index+1} 新增酒厂`} value={row.newBeer.brewery} maxLength={120} placeholder="未识别可留空，之后补充" onChange={event=>updateRow(row.id,{newBeer:{...row.newBeer!,brewery:event.target.value}})}/></label>
         </>}</div>
         <div {...reviewTarget('supplier',row.id)} className="purchase-image-master-field"><span>供应商 *</span><SearchableMasterSelect label={`明细 ${index+1} 供应商`} value={row.supplierId} placeholder={row.newSupplier?`待新增：${row.newSupplier.name||'请填写供应商名称'}`:'请选择供应商'} options={supply.options} disabled={disabled} canCreate={createPermissions.canCreateSupplier} createLabel="新增供应商" onSelect={id=>updateRow(row.id,selectPurchaseImageSupplier(row,suppliers.find(item=>item._id===id)))} onCreate={()=>editNewMaster(row,'supplier')}/>{supply.hint&&<small role="status">{supply.hint}</small>}{row.newSupplier&&<><label className="purchase-master-detail">新增供应商名称<Input aria-label={`明细 ${index+1} 新增供应商名称`} value={row.newSupplier.name} maxLength={200} onChange={event=>updateRow(row.id,{newSupplier:{name:event.target.value}})}/></label><Button type="button" variant="ghost" disabled={disabled} onClick={()=>cancelNewMaster(row,'supplier')}>取消新增供应商</Button></>}</div>
         <label {...reviewTarget('liters',row.id)}>每桶容量 L *<Input aria-label={`明细 ${index+1} 每桶容量 L`} type="number" min="0.01" max="1000" step="any" value={row.liters} onChange={event=>updateRow(row.id,{liters:event.target.value})}/></label>
         <label {...reviewTarget('count',row.id)}>采购桶数 *<Input aria-label={`明细 ${index+1} 采购桶数`} type="number" min="1" max="100" step="1" value={row.count} onChange={event=>updateRow(row.id,{count:event.target.value})}/></label>
         <label {...reviewTarget('price',row.id)}>实付价（元/桶，选填）<Input aria-label={`明细 ${index+1} 每桶实付价`} type="number" min="0" step="0.01" value={row.purchasePrice} onChange={event=>updateRow(row.id,{purchasePrice:event.target.value})}/></label>
         <label {...reviewTarget('logistics',row.id)}>采购物流<select aria-label={`明细 ${index+1} 采购物流`} value={row.logistics} onChange={event=>updateRow(row.id,{logistics:event.target.value as 'reserved'|'transit'})}><option value="reserved">预定（店外）</option><option value="transit">在途（店外）</option></select></label>
         <label {...reviewTarget('settlement',row.id)}>本笔结算方式<select aria-label={`明细 ${index+1} 结算方式`} value={row.settlementTerms} onChange={event=>updateRow(row.id,{settlementTerms:event.target.value as SettlementTerms,settlementOverrideConfirmed:false})}><option value="">未设置</option><option value="cash">现付</option><option value="monthly">月付</option></select></label>
        </div>
        {!row.beerId&&!row.newBeer&&<p className="muted">请搜索并选择准确酒款与版本，或点击“＋ 新增酒款”。</p>}
        {row.priceBasis!=='per-keg'&&<p className="info-box">原图价格可能为行合计或口径不明，未作为每桶单价填入。请人工核实每桶价格；未知时留空。</p>}
        {(supplier||row.newSupplier)&&row.settlementTerms!==row.supplierDefaultTerms&&<label {...reviewTarget('settlement-confirmation',row.id)} className="checkline info-box"><input aria-label={`明细 ${index+1} 确认结算变更`} type="checkbox" checked={row.settlementOverrideConfirmed} onChange={event=>updateRow(row.id,{settlementOverrideConfirmed:event.target.checked})}/>已核对本笔结算方式与供应商默认不同，确认仅本笔采用</label>}
       </fieldset>}
       </article>;
      })}{!rows.length&&<p className="info-box">暂无明细。可编辑识别原文重新分析，也可对照原图手工添加。</p>}
       <div className="supplier-actions"><Button type="button" variant="outline" disabled={disabled||rows.length>=20} onClick={addRow}>手工添加桶装酒明细</Button><Button type="button" disabled={disabled} onClick={review}>下一步：核对保存内容</Button></div><p className="muted">每张图片最多登记 20 款。被忽略的行不会创建采购。</p>
      </div>}
     </>}
    </div></div>}
  </section>}
 </div>;
}
