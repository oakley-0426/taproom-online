'use client';

import {draftImage} from '@/lib/preorder-draft-images';
import {amountCents,moneyText,suggestedImageBeers} from '@/lib/preorder-recognition';
import type {ImageOrderHeader} from '@/lib/manual-beer-image';
import {useEffect,useRef,useState} from 'react';
import {Plus,Trash2} from 'lucide-react';
import {dayOf,type Store} from '@/lib/domain';
import {can,type Permission} from '@/lib/permissions';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {OrderAmountEntry,orderTotalNote} from './order-amount-entry';
import PurchaseMasterFields,{purchaseMasterIssue,type PurchaseMasterDraft} from './purchase-master-fields';
import PurchaseCorrectionFields,{purchaseCorrectionIssue,correctionPayload,type PurchaseCorrectionDraft} from './purchase-correction';
import {confirmDiscardChanges,useUnsavedChanges} from './use-unsaved-changes';
import ArrivalField from './preorder-arrival-field';
import PreorderBeerImage from './preorder-beer-image';
import PreorderImagePreview from './preorder-image-preview';
import {matchPreorderImageSupplier} from '@/lib/preorder-image-supplier';
import {purchaseOrderReceipt,type PurchaseOrderReceipt} from '@/lib/purchase-order-receipt';
import {preorderPrices,expandRecognizedLines,preorderImageSourceId,restorePreorderImageGroups} from '@/lib/preorder-image-lines';
import {preorderCapacityHistory,validPreorderCapacity,type PreorderCapacityHistory} from '@/lib/preorder-capacity';
import './lifecycle.css';
import './preorder.css';
import './purchase-order-create.css';

type Supplier={_id:string;name:string;version:number;status:string;beerIds?:string[];settlementTerms?:string};
type CapacitySource={kind:'manual'|'image';checkBeer?:boolean}|PreorderCapacityHistory;
type Line=PurchaseMasterDraft&{capacitySource?:CapacitySource;imageSourceId?:string;imageGroupId?:string;chatText?:string;recognizedBeer?:{name:string;brewery:string};id:string;lineAmount?:string;amountConflict?:string;liters:string;count:string;purchasePrice:string;labelPrice:string;expectedArrival:string};
type Draft={number:string;orderDate:string;orderNote:string;commonDate:string;header:PurchaseMasterDraft;lines:Line[];correction:PurchaseCorrectionDraft;imageTotals?:Record<string,string>;imageNames?:Record<string,string>;imageSupplierNames?:Record<string,string>;supplierSelection?:'image'|'manual';afterSave?:SaveIntent};
type SaveIntent='prepare'|'payment';
type Submission={key:string;json:string;intent?:SaveIntent};
function readSavedDraft(storageKey:string):{draft:Draft;submission:Submission|null}|null{
 try{
   const stored=JSON.parse(sessionStorage.getItem(storageKey)||'null');
   const draft=stored?.draft;
   if(!draft?.header||!Array.isArray(draft.lines)||!draft.lines.length||!draft.lines.every((line:Line)=>typeof line?.id==='string'))return null;
   return {draft,submission:stored.submission??null};
 }catch{return null;}
}
type PaymentContinuation={order:SavedPurchaseOrder;revision:number};
function readPaymentContinuation(value:unknown):PaymentContinuation|null{
 try{const data=value as PaymentContinuation;if(typeof data?.order?.orderNumber!=='string'||!data.order.orderNumber.trim())return null;const receipt=purchaseOrderReceipt({result:data.order,revision:data.revision},data.order.purchaseIds.length);return {order:{...receipt,orderNumber:data.order.orderNumber},revision:receipt.revision};}catch{return null;}
}
const paymentHref=(orderId:string)=>'/orders?bookingOrder='+encodeURIComponent(orderId)+'&paymentApproval=1#booking-original';
const makeLine=():Line=>({id:crypto.randomUUID(),beerId:'',supplierId:'',liters:'',count:'1',purchasePrice:'',labelPrice:'',expectedArrival:''});
const makeDraft=():Draft=>({number:'',orderDate:dayOf(new Date().toISOString()),orderNote:'',commonDate:'',header:{beerId:'',supplierId:''},lines:[makeLine()],correction:{}});
export type SavedPurchaseOrder={orderId:string;orderNumber:string;purchaseIds:string[]};
type Props={state:Store;revision:number;me:{id?:string;permissions:Permission[]};onSaved:(result:SavedPurchaseOrder)=>void;onCreated?:(receipt:PurchaseOrderReceipt)=>void;draftScope?:'preparation';disabled?:boolean;onActiveChange?:(active:boolean)=>void};
export default function PurchaseOrderCreate({state,revision,me,onSaved,onCreated,draftScope,disabled=false,onActiveChange}:Props){
 const [draft,setDraft]=useState<Draft|null>(null),[review,setReview]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[unknown,setUnknown]=useState(false);
 const [suppliers,setSuppliers]=useState<Supplier[]>([]),[read,setRead]=useState(0),[loading,setLoading]=useState(false),[readError,setReadError]=useState('');
 const [recognizing,setRecognizing]=useState<string[]>([]);
 const [imageFiles,setImageFiles]=useState<Record<string,File>>({});
 const [paymentSaved,setPaymentSaved]=useState<PaymentContinuation|null>(null),[paymentError,setPaymentError]=useState(''),[autoPayment,setAutoPayment]=useState(false);
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const draftRef=useRef<Draft|null>(null),emptyDraft=useRef<Draft|null>(null),openedScope=useRef('');
 function updateDraft(update:Draft|null|((old:Draft|null)=>Draft|null)){
   const next=typeof update==='function'?update(draftRef.current):update;
   draftRef.current=next;setDraft(next);
 }

 const frozen=useRef<Submission|null>(null),sending=useRef(false),panel=useRef<HTMLElement|null>(null);
 const storageKey='taproom.preorder.draft.1.'+(draftScope?draftScope+'.':'')+JSON.stringify([me.id||'',me.permissions.slice().sort()]);
 const paymentKey=storageKey+'.payment';
 const canStartPayment=can(me,'purchase.pay')&&can(me,'supplier.view');
 const open=!!draft,locked=disabled||busy||unknown||review;
 useEffect(()=>{try{setPaymentSaved(readPaymentContinuation(JSON.parse(sessionStorage.getItem(paymentKey)||'null')));}catch{setPaymentSaved(null);}setPaymentError('');setAutoPayment(false);},[paymentKey]);
 useEffect(()=>{
  if(!autoPayment||open||busy||!paymentSaved)return;
  setAutoPayment(false);
  if(!canStartPayment){setPaymentError('订购单已保存，当前账号未获付款审批权限。');return;}
  try{
   if(!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true}))){setPaymentError('订购单已保存，请先完成当前页面其他编辑，再继续付款审批。');return;}
   window.location.assign(paymentHref(paymentSaved.order.orderId));
  }catch{setPaymentError('订购单已保存，暂未打开付款审批，请使用下方入口继续。');}
 },[autoPayment,open,busy,paymentSaved,canStartPayment]);
 // An auto-opened blank form is not an edit. A restored draft or an outstanding
 // submission must keep the navigation guard, including while images are read.
 const activeDraft=open&&(draft!==emptyDraft.current||review||busy||unknown||recognizing.length>0);
 const [savedKey,setSavedKey]=useState('');
 const canRestore=savedKey===storageKey;
 useEffect(()=>{setSavedKey(readSavedDraft(storageKey)?storageKey:'');},[storageKey]);
 const active=useRef(onActiveChange);active.current=onActiveChange;
 useEffect(()=>{active.current?.(activeDraft);return()=>{if(activeDraft)active.current?.(false);};},[activeDraft]);
 useEffect(()=>{if(open&&(!draftScope||review)){panel.current?.scrollIntoView({block:'start'});panel.current?.focus({preventScroll:true});}},[open,review,draftScope]);
 useEffect(()=>{
  if(!open)return;
  const abort=new AbortController();
  async function loadSupplierOptions(){
   setLoading(true);setReadError('');setSuppliers([]);
   try{
    const res=await fetch('/api/suppliers?view=order-options',{cache:'no-store',signal:abort.signal});
    const body=await res.json().catch(()=>null);
    if(abort.signal.aborted)return;
    if(!res.ok||!Array.isArray(body?.suppliers)){
     const message=typeof body?.message==='string'?body.message:'供应商列表暂时无法读取，请重试。';
     setReadError(message);return;
    }
    setSuppliers(body.suppliers);
   }catch{if(!abort.signal.aborted)setReadError('供应商列表暂时无法读取，请检查网络后重试。');}
   finally{if(!abort.signal.aborted)setLoading(false);}
  }
  void loadSupplierOptions();
  return ()=>abort.abort();
 },[open,read]);
 function persist(value:Draft,submission:Submission|null){try{sessionStorage.setItem(storageKey,JSON.stringify({draft:value,submission}));}catch{/* Private browsing may disable session storage. */}}
 useEffect(()=>{if(draft&&draft!==emptyDraft.current)persist(draft,frozen.current);},[draft,unknown,storageKey]);
 useUnsavedChanges(activeDraft,busy||unknown,'订购单草稿');
 function begin(restore=false){if(disabled)return;let next=makeDraft(),submission:Submission|null=null;
   const stored=readSavedDraft(storageKey);
   if(restore){
     if(!stored){setSavedKey('');setError('未找到可恢复的草稿。');return;}
     next=stored.draft;submission=stored.submission;
   }else if(stored?.submission){
     setSavedKey(storageKey);setError('上次提交结果待核对，请打开上次草稿。');return;
   }
   next={...next,lines:restorePreorderImageGroups(next.lines).map(row=>({...row,...preorderPrices(row),lineAmount:row.lineAmount??(row.purchasePrice?moneyText(Math.round(Number(row.purchasePrice)*100)*Number(row.count)): '')})),afterSave:submission?.intent||next.afterSave||'prepare'};
   if(!draftScope||restore){
     setPaymentSaved(null);setPaymentError('');setAutoPayment(false);try{sessionStorage.removeItem(paymentKey);}catch{}
   }
   if((next.header.supplierId||next.header.newSupplier)&&!next.supplierSelection)next.supplierSelection='manual';
   if(restore)for(const id of Object.keys(next.imageNames||{})){
    void draftImage(storageKey+':'+id).then(file=>{if(file&&draftRef.current?.imageNames?.[id]===file.name)setImageFiles(old=>({...old,[id]:file}));}).catch(()=>setError('草稿图片未能读取，请重新选择原图。'));
   }
   emptyDraft.current=restore?null:next;frozen.current=submission;setUnknown(!!submission);setReview(!!submission);updateDraft(next);setError('');
 }
 useEffect(()=>{
  if(draftScope!=='preparation'||disabled||openedScope.current===storageKey)return;
  openedScope.current=storageKey;begin();
 },[draftScope,disabled,storageKey]);
 function close(){
   if(draftRef.current!==emptyDraft.current){
     for(const id of Object.keys(draftRef.current?.imageNames||{}))void draftImage(storageKey+':'+id,null).catch(()=>{});
     try{sessionStorage.removeItem(storageKey);}catch{}
     setSavedKey('');
   }
   frozen.current=null;setUnknown(false);setImageFiles({});updateDraft(null);setReview(false);setError('');
 }
 function patch(value:Partial<Draft>){updateDraft(old=>old&&({...old,...value}));setReview(false);setError('');}
 function patchLine(id:string,value:Partial<Line>){updateDraft(old=>old&&({...old,lines:old.lines.map(row=>row.id===id?{...row,...value,imageSourceId:undefined}:row)}));setReview(false);setError('');}
 function capacityForBeer(row:Line,beerId:string,changingBeer:boolean):Pick<Line,'liters'|'capacitySource'>{
   const source=row.capacitySource;
   if(source?.kind==='manual'||source?.kind==='image'){
     return {liters:row.liters,capacitySource:{...source,checkBeer:source.checkBeer||changingBeer}};
   }
   // Drafts from older versions only stored the value and had no automatic defaults.
   if(!source&&row.liters)return {liters:row.liters,capacitySource:{kind:'manual',checkBeer:changingBeer}};
   const history=preorderCapacityHistory(state,beerId);
   return {liters:history?String(history.liters):'',capacitySource:history};
 }
 function selectBeer(row:Line,value:Partial<PurchaseMasterDraft>){
   const changingBeer=value.beerId!==undefined&&(value.beerId!==row.beerId||!!value.newBeer!==!!row.newBeer);
   const capacity=changingBeer?capacityForBeer(row,value.beerId??'',true):{};
   patchLine(row.id,{...value,...capacity,recognizedBeer:undefined});
 }
 function applyImage(id:string,patches:Partial<Line>[],supplierName:string,header:ImageOrderHeader){
   const current=draftRef.current;
   if(!current)throw Error('订购单已关闭，请重新打开后识别。');
   const original=current.lines.find(row=>row.id===id);
   if(!original)throw Error('原明细已移除，请在现有明细中重新识别。');
   const lines=expandRecognizedLines(current.lines,id,patches.map((patch,index)=>{
     const base=index===0?original:makeLine();
     const beerId=patch.beerId??base.beerId;
     const changingBeer=beerId!==base.beerId||!!patch.newBeer!==!!base.newBeer;
     const capacity:Pick<Line,'liters'|'capacitySource'>=
       base.capacitySource?.kind!=='manual'&&validPreorderCapacity(Number(patch.liters))
         ?{liters:patch.liters!,capacitySource:{kind:'image'}}
         :capacityForBeer(base,beerId,changingBeer);
     return {...patch,...preorderPrices(patch),...capacity};
   }),()=>({...makeLine(),count:''}));
   updateDraft({...current,orderDate:header.orderDate||current.orderDate,commonDate:header.expectedArrival||current.commonDate,lines,imageTotals:{...current.imageTotals,[id]:header.orderAmount||''},imageSupplierNames:{...current.imageSupplierNames,[id]:supplierName}});setReview(false);setError('');
 }
 function imageFile(id:string,file:File|null){
   if(!draftRef.current?.lines.some(row=>row.id===id))return;
   void draftImage(storageKey+':'+id,file).catch(()=>setError('图片暂时无法保存在本机草稿，请保留原文件。'));
   setImageFiles(old=>{const next={...old};if(file)next[id]=file;else delete next[id];return next;});
   updateDraft(old=>{if(!old)return old;const imageNames={...old.imageNames},imageSupplierNames={...old.imageSupplierNames};if(file)imageNames[id]=file.name;else delete imageNames[id];delete imageSupplierNames[id];return {...old,imageNames,imageSupplierNames};});
 }
 const imageSourceIds=Array.from(new Set(draft?.lines.map(preorderImageSourceId)||[]));

 const recognizedSuppliers=imageSourceIds.flatMap(id=>draft?.imageSupplierNames?.[id]?[matchPreorderImageSupplier(draft.imageSupplierNames[id],suppliers)]:[]);
 const supplierIds=new Set(recognizedSuppliers.flatMap(item=>item.kind==='matched'?[item.supplierId]:[]));
 const matchedSupplier=recognizedSuppliers.length&&recognizedSuppliers.every(item=>item.kind==='matched')&&supplierIds.size===1?recognizedSuppliers[0].supplierId:undefined;
 const supplierNames=Array.from(new Set(recognizedSuppliers.map(item=>item.name))).join('、');
 const hasImageRecognition=imageSourceIds.some(id=>Object.hasOwn(draft?.imageSupplierNames||{},id));
 let supplierNotice='';
 if(hasImageRecognition){
   if(!supplierNames)supplierNotice='图片中未识别到明确供应商，请选择本次供货方。';
   else if(loading||readError)supplierNotice='图片识别供应商：'+supplierNames+'。供应商列表读取完成后会自动核对。';
   else if(matchedSupplier){
     if(draft?.header.supplierId===matchedSupplier)supplierNotice='已带入图片中的供应商：'+supplierNames+'。';
     else if(draft?.supplierSelection==='manual'||draft?.header.newSupplier)supplierNotice='图片识别供应商：'+supplierNames+'。已保留您选择或新增的供应商，请核对。';
   }else if(supplierNames&&recognizedSuppliers.some(item=>item.kind==='ambiguous'))supplierNotice='图片中的供应商“'+supplierNames+'”对应多条主档，请手动核对选择。';
   else if(recognizedSuppliers.length>1)supplierNotice='多张图片的供应商无法对应同一家，请核对供货方；不同供应商请分单。';
   else supplierNotice='图片识别供应商：'+supplierNames+'。未找到唯一在用供应商，请选择已有资料'+(can(me,'supplier.edit')?'或明确新增。':'。');
 }
 useEffect(()=>{
   if(!draft||locked||loading||readError||draft.supplierSelection==='manual'||draft.header.newSupplier)return;
   if(matchedSupplier&&draft.header.supplierId!==matchedSupplier){
     updateDraft(old=>old&&old.supplierSelection!=='manual'&&!old.header.newSupplier?{...old,header:{...old.header,supplierId:matchedSupplier},supplierSelection:'image'}:old);
   }else if(!matchedSupplier&&draft.supplierSelection==='image'&&draft.header.supplierId){
     updateDraft(old=>old&&old.supplierSelection==='image'?{...old,header:{...old.header,supplierId:''}}:old);
   }
 },[draft,locked,loading,readError,hasImageRecognition,matchedSupplier]);
 useEffect(()=>{
   const ids=new Set(draft?.lines.map(preorderImageSourceId)||[]);
   setImageFiles(old=>Object.keys(old).some(id=>!ids.has(id))?Object.fromEntries(Object.entries(old).filter(([id])=>ids.has(id))):old);
 },[draft?.lines]);
 function restoreImage(sourceId:string,file:File){
   if(!draftRef.current?.lines.some(row=>preorderImageSourceId(row)===sourceId))return;
   void draftImage(storageKey+':'+sourceId,file).catch(()=>setError('草稿原图未能保存到本机。'));
   setImageFiles(old=>({...old,[sourceId]:file}));
   updateDraft(old=>old&&({...old,imageNames:{...old.imageNames,[sourceId]:file.name}}));
 }
 function sharedImageHint(row:Line){
   const sourceId=preorderImageSourceId(row);
   const sourceIndex=draft?.lines.findIndex(item=>item.id===sourceId)??-1;
   if(!draft?.imageNames?.[sourceId])return '共用本组图片识别结果。';
   return sourceIndex>=0?`与明细 ${sourceIndex+1} 共用上传原图。`:'共用本组上传原图与识别结果，原图仍保留在上方。';
 }
 function imageBusy(id:string,busy:boolean){if(busy)updateDraft(old=>old&&({...old,lines:old.lines.map(row=>row.id===id&&row.imageSourceId?{...row,imageSourceId:undefined}:row)}));setRecognizing(old=>busy?(old.includes(id)?old:[...old,id]):old.includes(id)?old.filter(item=>item!==id):old);}
 function payload(value:Draft){
   const {header,orderDate,orderNote,commonDate,correction}=value;
   for(const [source,total] of Object.entries(value.imageTotals||{})){
    const expected=amountCents(total),rows=value.lines.filter(row=>preorderImageSourceId(row)===source);
    if(rows.length&&expected!==null&&rows.every(row=>amountCents(row.lineAmount)!==null)&&rows.reduce((n,row)=>n+amountCents(row.lineAmount)!,0)!==expected)throw Error('各款实付合计与原图总额不同，请核对金额或修正识别的整单总额。');
   }
   const supplier=header.newSupplier?{_id:'',version:0,settlementTerms:''}:suppliers.find(item=>item._id===header.supplierId);
   if(!supplier)throw Error('请选择供应商。');
   if(!orderDate||orderDate>dayOf(new Date().toISOString()))throw Error('请核对订购日期。');
   const issue=purchaseCorrectionIssue(state,correction,can(me,'history.write'));if(issue)throw Error(issue);
   return {number:value.number.trim()||'预订-'+orderDate+'-'+value.lines[0].id.slice(0,8),orderDate,orderNote,revision,confirmed:true,...correctionPayload(correction),
    lines:value.lines.map((row,i)=>{const masterIssue=purchaseMasterIssue({...row,supplierId:header.supplierId,newSupplier:header.newSupplier});if(masterIssue)throw Error('明细 '+(i+1)+'：'+masterIssue);
     if(!Number.isFinite(+row.liters)||+row.liters<=0||!Number.isInteger(+row.count)||+row.count<1)throw Error('请逐款填写每桶容量和正整数桶数。');
     if(row.amountConflict)throw Error(row.amountConflict);
     if(row.lineAmount&&!amountCents(row.lineAmount))throw Error('明细 '+(i+1)+' 的实付金额须为正数，最多两位小数。');
     const expectedArrival=commonDate;if(!expectedArrival)throw Error('请填写预计到货日期或月份。');
     return {beerId:row.beerId,supplierId:supplier._id,supplierVersion:supplier.version,...(row.newBeer?{newBeer:row.newBeer}:{}),...(header.newSupplier?{newSupplier:header.newSupplier}:{}),liters:+row.liters,count:+row.count,lineAmountCents:amountCents(row.lineAmount),labelPrice:row.purchasePrice,purchasePrice:row.purchasePrice,expectedArrival,logistics:'reserved',settlementTerms:supplier.settlementTerms||'',produced:'',expires:'',arrived:'',batch:'',notes:'',futures:false};
    })};
 }
 async function save(intent:SaveIntent=canStartPayment&&draft?.afterSave==='payment'?'payment':'prepare'){if(!draft||disabled||sending.current||recognizing.length>0||(!frozen.current&&(loading||readError)))return;sending.current=true;
  try{setError('');for(const id of imageSourceIds)if(draft.imageNames?.[id]&&!imageFiles[id])throw Error('请恢复草稿中的原图后保存。');if(!frozen.current){
    if(intent==='payment'&&!canStartPayment)throw Error('当前账号未获付款审批权限。');
    const body=payload(draft);
    if(intent==='payment'&&body.lines.some(line=>line.lineAmountCents===null))throw Error('请补齐各款实付金额再申请付款审批。');

    frozen.current={key:crypto.randomUUID(),json:JSON.stringify(body),intent};persist(draft,frozen.current);
   }
   setBusy(true);const form=new FormData();form.set('order',frozen.current.json);
   for(const id of imageSourceIds){if(imageFiles[id])form.set('image:'+id,imageFiles[id]);}
   const res=await fetch('/api/procurement/orders',{method:'POST',headers:{'Idempotency-Key':frozen.current.key},body:form});const data=await res.json();
   if(!res.ok){if(!unknown&&!data.committed&&!data.outcomeUnknown&&res.status<500){frozen.current=null;persist(draft,null);setReview(false);if(res.status===409){setRead(v=>v+1);window.dispatchEvent(new Event('taproom:refresh'));}}throw Error(data.message||'未取得保存回执');}
   if(!mounted.current)return;
   const saved=data.result;
   if(!saved||typeof saved.orderId!=='string'||!saved.orderId||typeof saved.orderNumber!=='string'||!Array.isArray(saved.purchaseIds)||!saved.purchaseIds.length)throw Error('订单保存回执不完整，请重试并核对原提交。');
   if(frozen.current.intent==='payment'){
    const receipt=purchaseOrderReceipt(data,JSON.parse(frozen.current.json).lines.length);
    const continuation:PaymentContinuation={order:{orderId:receipt.orderId,orderNumber:saved.orderNumber,purchaseIds:receipt.purchaseIds},revision:receipt.revision};
    // Preserve a confirmed continuation before clearing the draft; navigation is a separate operation.
    try{sessionStorage.setItem(paymentKey,JSON.stringify(continuation));}catch{}
    setPaymentSaved(continuation);setPaymentError('');close();setAutoPayment(true);
    try{onSaved(continuation.order);window.dispatchEvent(new Event('taproom:refresh'));}catch{setPaymentError('订购单已保存，列表暂未刷新，可继续进入本单付款审批。');}
   }else{
    if(onCreated)onCreated(purchaseOrderReceipt(data,JSON.parse(frozen.current.json).lines.length));
    close();onSaved(saved);window.dispatchEvent(new Event('taproom:refresh'));
   }
  }catch(e){setUnknown(!!frozen.current);setError((e as Error).message);}finally{sending.current=false;setBusy(false);}
 }
 const supplierBeers=draft?Array.from(new Map(draft.lines.flatMap(row=>{
   const beer=state.beers.find(item=>item.id===row.beerId);
   const name=row.newBeer?.name.trim()||beer?.name;
   if(!name)return [];
   const key=row.newBeer?'new:'+JSON.stringify([name,row.newBeer.brewery.trim()]):row.beerId;
   return [[key,{name,isNew:!!row.newBeer}] as const];
 })).values()):[];
 if(!draft)return <>{error&&<p role="alert">{error}</p>}{paymentSaved&&<section className="preorder-payment-next" aria-label="订购单已保存，可继续付款"><div><h3>订购单已保存</h3><p><strong>{paymentSaved.order.orderNumber}</strong> · 共 {paymentSaved.order.purchaseIds.length} 条酒款明细</p><p>金额已从订购单带入，可查看本单审批进度。</p></div>{paymentError&&<p role="alert">{paymentError}</p>}{canStartPayment?<a className="preorder-payment-link" href={paymentHref(paymentSaved.order.orderId)}>查看付款审批</a>:<p role="status">当前账号未获付款审批权限，请由有权限的人员继续处理。</p>}</section>}<Button id="preorder-create" disabled={disabled} onClick={()=>begin()}><Plus size={15}/>新建订购单</Button>{canRestore&&<Button variant="outline" disabled={disabled} onClick={()=>begin(true)}>查看上次草稿</Button>}</>;
 const supplierId=draft.header.supplierId;
 const linked=new Set(suppliers.find(s=>s._id===supplierId)?.beerIds||[]);
 if(supplierId)for(const p of state.purchases)if(p.supplierId===supplierId&&p.count>(p.booking?.cancelled??0))linked.add(p.beerId);
 const chatRows=draft.lines.filter(row=>row.chatText);
 function imageChoices(row:Line,index:number){
   const recognized=row.recognizedBeer;
   const options=recognized&&!locked?suggestedImageBeers(recognized,state.beers,linked):[];
   if(!row.chatText&&!options.length)return null;
   return <div className="preorder-image-choices" aria-label={'明细 '+(index+1)+' 识别核对'}>
    {row.chatText&&<p>微信原文 · <strong>{row.chatText}</strong></p>}
    {options.length>0&&<>
     <small>请选择对应酒款</small>
     <div>{options.map(({beer,linked})=><button key={beer.id} type="button" disabled={recognizing.includes(row.id)}
      onClick={()=>selectBeer(row,{beerId:beer.id,newBeer:undefined})}>
       <b>{beer.name}</b><span>{[linked?'本供应商':'',beer.brewery!=='待核实'?beer.brewery:'',beer.styleLabel||beer.style].filter(Boolean).join(' · ')}</span>
     </button>)}</div>
    </>}
   </div>;
 }
 return <section className="lifecycle-order-builder preorder-form" aria-label="多酒款订购单" ref={panel} tabIndex={-1}>
   {(!draftScope||review)&&<h3>{review?'核对整张订购单':'新建订购单'}</h3>}{error&&<p role="alert" className="error-box">{error}{unknown&&' · 请重试并核对原提交。'}</p>}
   {canRestore&&draft===emptyDraft.current&&<Button variant="outline" disabled={disabled} onClick={()=>begin(true)}>查看上次草稿</Button>}
   <PreorderImagePreview sources={imageSourceIds.flatMap(id=>draft.imageNames?.[id]?[{id,name:draft.imageNames[id],file:imageFiles[id]||null,lines:draft.lines.flatMap((row,index)=>preorderImageSourceId(row)===id?[index+1]:[])}]:[])} onRestore={restoreImage}/>
   {chatRows.length>0&&<p className="preorder-chat-summary" role="status">微信简写 · {chatRows.length} 条 · {chatRows.filter(row=>!row.beerId&&!row.newBeer).length} 条待选酒。原图仅有酒名和桶数，请核对规格并补充进价。</p>}
   {supplierNotice&&<p className="preorder-supplier-recognition" role="status">{supplierNotice}</p>}
   {loading&&<p role="status">正在读取供应商…</p>}{readError&&<div role="alert">{readError} <Button variant="outline" onClick={()=>setRead(n=>n+1)}>重新读取供应商</Button></div>}
   <fieldset disabled={locked}><div className="preorder-header-fields">
     <PurchaseMasterFields fields="supplier" supplierPreview={supplierBeers.length>0?<div className="preorder-supplier-beers"><strong>本单供应酒款 · {supplierBeers.length} 款</strong><p>{draft.header.supplierId||draft.header.newSupplier?'确认保存后，以下酒款自动加入所选供应商的「供应酒款」。':'请先选择供应商，保存订购单时将自动关联以下酒款。'}</p><ul>{supplierBeers.map((beer,index)=><li key={index}>{beer.isNew&&<span className="preorder-supplier-beer-badge">新增</span>}<span>{beer.name}</span></li>)}</ul></div>:undefined} value={draft.header} beers={state.beers} suppliers={suppliers} canCreateBeer={false} canCreateSupplier={can(me,'supplier.edit')} disabled={locked} onChange={value=>patch({header:{...draft.header,...value},supplierSelection:'manual'})}/>
     <label className="preorder-order-date">订购日期<Input type="date" value={draft.orderDate} onChange={e=>patch({orderDate:e.target.value})}/></label>
     <label className="preorder-number">单号（选填）<Input aria-label="订购单号 / 内部识别名" placeholder="留空由系统编号" maxLength={120} value={draft.number} onChange={e=>patch({number:e.target.value})}/></label>
     <ArrivalField label="预计到货时间" value={draft.commonDate} onChange={commonDate=>patch({commonDate})} disabled={locked}/>
     <label className="preorder-note">备注<Input maxLength={500} value={draft.orderNote} onChange={e=>patch({orderNote:e.target.value})}/></label>
   </div>
    {Object.entries(draft.imageTotals||{}).filter(([id,total])=>imageSourceIds.includes(id)&&total).map(([id,total])=><label key={id}>原图实付合计（元）<Input type="number" min="0.01" step="0.01" value={total} onChange={e=>patch({imageTotals:{...draft.imageTotals,[id]:e.target.value}})}/></label>)}
   <div className="lifecycle-builder-lines">{draft.lines.map((row,index)=><article key={row.id}><header><b>明细 {index+1}</b><Button type="button" variant="ghost" aria-label={'移除明细 '+(index+1)} disabled={locked||draft.lines.length===1} onClick={()=>patch({lines:draft.lines.filter(r=>r.id!==row.id)})}><Trash2 size={15}/></Button></header>
     {preorderImageSourceId(row)!==row.id?<p className="preorder-shared-image">{sharedImageHint(row)}</p>:!locked&&<PreorderBeerImage beers={state.beers} canCreate={can(me,'beer.edit')} canRecognize={can(me,'model.call')} file={imageFiles[row.id]||null} onFileChange={file=>imageFile(row.id,file)} onApply={(values,supplierName,header)=>applyImage(row.id,values,supplierName,header)} onBusyChange={busy=>imageBusy(row.id,busy)}/>}
     {imageChoices(row,index)}
     <div className="preorder-line-fields">
     <PurchaseMasterFields fields="beer" value={row} beers={state.beers} suppliers={suppliers} canCreateBeer={can(me,'beer.edit')} canCreateSupplier={false} beerHint={row.recognizedBeer?<span>识别酒款：<strong>{[row.recognizedBeer.brewery,row.recognizedBeer.name].filter(Boolean).join(' · ')}</strong>。请在此选择已有酒款{can(me,'beer.edit')?'或新增酒款':''}。</span>:undefined} createBeerDraft={row.recognizedBeer} labelPrefix={'明细 '+(index+1)+' '} disabled={locked||recognizing.includes(row.id)} onChange={value=>selectBeer(row,value)}/>
     {([['liters','每桶容量（L）','容量'],['count','订购桶数','桶数']] as const).map(([key,label,short])=><label key={key}>{label}<Input disabled={recognizing.includes(row.id)} type="number" min={key==='count'?1:0} step={key==='count'?1:'any'} aria-label={'明细 '+(index+1)+' '+short} value={row[key]} onChange={e=>patchLine(row.id,key==='liters'?{liters:e.target.value,capacitySource:{kind:'manual'}}:{count:e.target.value})}/>
       {key==='liters'&&row.capacitySource&&<small role="status">{'reference' in row.capacitySource
         ?'已带入'+(row.capacitySource.kind==='purchase'?'历史订购单':'实际收货桶')+' '+row.capacitySource.reference+'（'+row.capacitySource.date+'），可修改。'
         :row.capacitySource.checkBeer?'已保留本次容量，请核对与所选酒款是否对应。':null}</small>}
     </label>)}
     <OrderAmountEntry key={recognizing.includes(row.id)?'recognizing':'amount'} line={index+1} disabled={recognizing.includes(row.id)} review={locked}
       count={Number(row.count)} value={row.lineAmount??''} onChange={lineAmount=>patchLine(row.id,{lineAmount,amountConflict:''})}/>
     </div>
     {row.amountConflict&&<p role="alert">{row.amountConflict}</p>}</article>)}</div>
   {!review&&<Button className="preorder-add-line" variant="outline" disabled={locked||draft.lines.length>=20} onClick={()=>patch({lines:[...draft.lines,makeLine()]})}><Plus size={14}/>添加一款明细</Button>}
     <PurchaseCorrectionFields state={state} value={draft.correction} allowed={can(me,'history.write')} disabled={locked} onChange={correction=>patch({correction})}/>
   </fieldset>
   {review&&<p className="info-box">共 {draft.lines.length} 款，{draft.lines.reduce((n,row)=>n+Number(row.count),0)} 桶 · {orderTotalNote(draft.lines.map(row=>amountCents(row.lineAmount)))}（保存后仍需单独登记付款）</p>}
   <div className="lifecycle-actions">
   {(!review||unknown||draft.afterSave!=='payment')&&<Button disabled={disabled||busy||recognizing.length>0||!unknown&&(loading||!!readError)} onClick={()=>void save()}>{busy?'处理中…':unknown?'重试并核对原提交':review?'确认保存整张订购单':'保存订购单'}</Button>}
   {!unknown&&canStartPayment&&<Button variant={review&&draft.afterSave==='payment'?'default':'outline'} disabled={disabled||busy||recognizing.length>0||loading||!!readError} onClick={()=>void save('payment')}>{busy?'处理中…':'保存并进入付款审批'}</Button>}
   {review&&!unknown&&draft.afterSave==='payment'&&<Button variant="outline" disabled={busy||disabled} onClick={()=>void save('prepare')}>仅保存订购单</Button>}
   {review&&!unknown&&<Button variant="outline" disabled={busy} onClick={()=>setReview(false)}>返回修改</Button>}
   {!unknown&&<Button variant="ghost" disabled={busy} onClick={()=>{if(!activeDraft||confirmDiscardChanges('订购单草稿'))close();}}>取消</Button>}</div>
 </section>;
}
