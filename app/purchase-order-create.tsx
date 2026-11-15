'use client';

import {useEffect,useRef,useState} from 'react';
import {Plus,Trash2} from 'lucide-react';
import {dayOf,type Store} from '@/lib/domain';
import {can,type Permission} from '@/lib/permissions';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import PurchaseMasterFields,{purchaseMasterIssue,type PurchaseMasterDraft} from './purchase-master-fields';
import PurchaseCorrectionFields,{purchaseCorrectionIssue,correctionPayload,type PurchaseCorrectionDraft} from './purchase-correction';
import {confirmDiscardChanges,useUnsavedChanges} from './use-unsaved-changes';
import ArrivalField from './preorder-arrival-field';
import PreorderBeerImage from './preorder-beer-image';
import type {ManualBeerImageRow} from '@/lib/manual-beer-image';
import './lifecycle.css';
import './preorder.css';
import './purchase-order-create.css';

type Supplier={_id:string;name:string;version:number;status:string;settlementTerms?:string};
type Line=PurchaseMasterDraft&{id:string;liters:string;count:string;purchasePrice:string;labelPrice:string;expectedArrival:string;recognizedBeer?:{name:string;brewery:string}};
type Draft={number:string;orderDate:string;orderNote:string;commonDate:string;header:PurchaseMasterDraft;lines:Line[];correction:PurchaseCorrectionDraft};
type Submission={key:string;json:string};
const makeLine=():Line=>({id:crypto.randomUUID(),beerId:'',supplierId:'',liters:'',count:'1',purchasePrice:'',labelPrice:'',expectedArrival:''});
const makeDraft=():Draft=>({number:'',orderDate:dayOf(new Date().toISOString()),orderNote:'',commonDate:'',header:{beerId:'',supplierId:''},lines:[makeLine()],correction:{}});
const validPrice=(value:string)=>/^\d{1,8}(?:\.\d{1,2})?$/.test(value)&&Number(value)>0;
const lineTotal=(row:Line)=>Math.round(Number(row.labelPrice)*100)*Number(row.count)/100;
type Props={state:Store;revision:number;me:{id?:string;permissions:Permission[]};onSaved:()=>void;disabled?:boolean;onActiveChange?:(active:boolean)=>void};
export default function PurchaseOrderCreate({state,revision,me,onSaved,disabled=false,onActiveChange}:Props){
 const [draft,setDraft]=useState<Draft|null>(null),[review,setReview]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[unknown,setUnknown]=useState(false);
 const [suppliers,setSuppliers]=useState<Supplier[]>([]),[read,setRead]=useState(0),[loading,setLoading]=useState(false),[readError,setReadError]=useState('');
 const frozen=useRef<Submission|null>(null),sending=useRef(false),panel=useRef<HTMLElement|null>(null);
 const storageKey='taproom.preorder.draft.1.'+JSON.stringify([me.id||'',me.permissions.slice().sort()]);
 const open=!!draft,locked=disabled||busy||unknown||review;
 const active=useRef(onActiveChange);active.current=onActiveChange;
 useEffect(()=>{active.current?.(open);return()=>{if(open)active.current?.(false);};},[open]);
 useEffect(()=>{if(open){panel.current?.scrollIntoView({block:'start'});panel.current?.focus({preventScroll:true});}},[open,review]);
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
 useEffect(()=>{if(draft)persist(draft,frozen.current);},[draft,unknown,storageKey]);
 useUnsavedChanges(open,busy||unknown,'订购单草稿');
 function begin(){if(disabled)return;let next=makeDraft(),submission=null;
   try{const stored=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(stored?.draft?.lines?.length&&stored.draft.header){next=stored.draft;submission=stored.submission;}}catch{}
   frozen.current=submission;setUnknown(!!submission);setReview(!!submission);setDraft(next);setError('');
 }
 function close(){try{sessionStorage.removeItem(storageKey);}catch{}frozen.current=null;setUnknown(false);setDraft(null);setReview(false);setError('');}
 function patch(value:Partial<Draft>){setDraft(old=>old&&({...old,...value}));setReview(false);setError('');}
 function patchLine(id:string,value:Partial<Line>){if(draft)patch({lines:draft.lines.map(row=>row.id===id?{...row,...value}:row)});}
 function fillImageLines(id:string,rows:ManualBeerImageRow[]):string|undefined{
   if(!draft||locked)return '当前明细不可修改，请返回编辑后重试。';
   const index=draft.lines.findIndex(row=>row.id===id);
   if(index<0)return '当前明细已移除，请重新选择图片。';
   if(draft.lines.length+rows.length-1>20)return `图片识别出 ${rows.length} 款，展开后超过单张订购单的 20 条明细上限。请先移除空白明细，或拆分图片。`;
   const lines=rows.map((candidate,i):Line=>{
     const original=i===0?draft.lines[index]:makeLine();
     const {name,brewery,liters,count,labelPrice,purchasePrice}=candidate;
     return {...original,liters,count,labelPrice,purchasePrice,beerId:'',newBeer:can(me,'beer.edit')?{name,brewery}:undefined,recognizedBeer:{name,brewery}};
   });
   patch({lines:[...draft.lines.slice(0,index),...lines,...draft.lines.slice(index+1)]});
 }
 function payload(value:Draft){
   const {header,orderDate,orderNote,commonDate,correction}=value;
   const supplier=header.newSupplier?{_id:'',version:0,settlementTerms:''}:suppliers.find(item=>item._id===header.supplierId);
   if(!supplier)throw Error('请选择供应商。');
   if(!orderDate||orderDate>dayOf(new Date().toISOString()))throw Error('请核对订购日期。');
   const issue=purchaseCorrectionIssue(state,correction,can(me,'history.write'));if(issue)throw Error(issue);
   return {number:value.number.trim()||'预订-'+orderDate+'-'+value.lines[0].id.slice(0,8),orderDate,orderNote,revision,confirmed:true,...correctionPayload(correction),
    lines:value.lines.map((row,i)=>{const masterIssue=purchaseMasterIssue({...row,supplierId:header.supplierId,newSupplier:header.newSupplier});if(masterIssue)throw Error('明细 '+(i+1)+'：'+masterIssue);
     if(!Number.isFinite(+row.liters)||+row.liters<=0||!Number.isInteger(+row.count)||+row.count<1)throw Error('请逐款填写每桶容量和正整数桶数。');
     if(!validPrice(row.labelPrice))throw Error('明细 '+(i+1)+' 的标签价须核实为正数，最多两位小数。');
     const expectedArrival=row.expectedArrival||commonDate;if(!expectedArrival)throw Error('请填写预计到货日期或月份。');
     return {beerId:row.beerId,supplierId:supplier._id,supplierVersion:supplier.version,...(row.newBeer?{newBeer:row.newBeer}:{}),...(header.newSupplier?{newSupplier:header.newSupplier}:{}),liters:+row.liters,count:+row.count,labelPrice:row.labelPrice,purchasePrice:row.purchasePrice,expectedArrival,logistics:'reserved',settlementTerms:supplier.settlementTerms||'',produced:'',expires:'',arrived:'',batch:'',notes:'',futures:false};
    })};
 }
 async function save(){if(!draft||disabled||sending.current||(!frozen.current&&(loading||readError)))return;sending.current=true;
  try{setError('');if(!frozen.current){const body=payload(draft);if(!review){setReview(true);return;}frozen.current={key:crypto.randomUUID(),json:JSON.stringify(body)};persist(draft,frozen.current);}
   setBusy(true);const res=await fetch('/api/procurement/orders',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':frozen.current.key},body:frozen.current.json});const data=await res.json();
   if(!res.ok){if(!unknown&&!data.committed&&!data.outcomeUnknown&&res.status<500){frozen.current=null;persist(draft,null);setReview(false);if(res.status===409){setRead(v=>v+1);window.dispatchEvent(new Event('taproom:refresh'));}}throw Error(data.message||'未取得保存回执');}
   close();onSaved();window.dispatchEvent(new Event('taproom:refresh'));
  }catch(e){setUnknown(!!frozen.current);setError((e as Error).message);}finally{sending.current=false;setBusy(false);}
 }
 if(!draft)return <Button id="preorder-create" disabled={disabled} onClick={begin}><Plus size={15}/>新建订购单</Button>;
 return <section className="lifecycle-order-builder preorder-form" aria-label="多酒款订购单" ref={panel} tabIndex={-1}>
   <h3>{review?'核对整张订购单':'新建订购单'}</h3>{error&&<p role="alert" className="error-box">{error}{unknown&&' · 请重试并核对原提交。'}</p>}
   {loading&&<p role="status">正在读取供应商…</p>}{readError&&<div role="alert">{readError} <Button variant="outline" onClick={()=>setRead(n=>n+1)}>重新读取供应商</Button></div>}
   <fieldset disabled={locked}><div className="preorder-header-fields">
     <PurchaseMasterFields fields="supplier" value={draft.header} beers={state.beers} suppliers={suppliers} canCreateBeer={false} canCreateSupplier={can(me,'supplier.edit')} disabled={locked} onChange={value=>patch({header:{...draft.header,...value}})}/>
     <label className="preorder-order-date">订购日期<Input type="date" value={draft.orderDate} onChange={e=>patch({orderDate:e.target.value})}/></label>
     <label className="preorder-number">单号（选填）<Input aria-label="订购单号 / 内部识别名" placeholder="留空由系统编号" maxLength={120} value={draft.number} onChange={e=>patch({number:e.target.value})}/></label>
     <ArrivalField label="共同预计到货时间" value={draft.commonDate} onChange={commonDate=>patch({commonDate})} disabled={locked}/>
     <label className="preorder-note">备注<Input maxLength={500} value={draft.orderNote} onChange={e=>patch({orderNote:e.target.value})}/></label>
   </div>
   <div className="lifecycle-builder-lines">{draft.lines.map((row,index)=><article key={row.id}><header><b>明细 {index+1}</b><Button type="button" variant="ghost" aria-label={'移除明细 '+(index+1)} disabled={locked||draft.lines.length===1} onClick={()=>patch({lines:draft.lines.filter(r=>r.id!==row.id)})}><Trash2 size={15}/></Button></header>
     {!locked&&<PreorderBeerImage canRecognize={can(me,'model.call')} onRecognized={rows=>fillImageLines(row.id,rows)}/>}
     <div className="preorder-line-fields">
     {row.recognizedBeer&&!row.newBeer&&!row.beerId&&<p className="preorder-recognized-name">识别酒款：{[row.recognizedBeer.brewery,row.recognizedBeer.name].filter(Boolean).join(' · ')}。请选择对应的已有酒款。</p>}
     <PurchaseMasterFields fields="beer" value={row} beers={state.beers} suppliers={suppliers} canCreateBeer={can(me,'beer.edit')} canCreateSupplier={false} labelPrefix={'明细 '+(index+1)+' '} disabled={locked} onChange={value=>patchLine(row.id,value)}/>
     {([['liters','每桶容量（L）','容量'],['count','订购桶数','桶数'],['labelPrice','标签单价（元/桶）','标签价'],['purchasePrice','折后采购单价（元/桶，选填）','进货价']] as const).map(([key,label,short])=><label key={key}>{label}<Input type="number" min={key==='count'?1:0} step={key==='count'?1:'any'} aria-label={'明细 '+(index+1)+' '+short} value={row[key]} onChange={e=>patchLine(row.id,{[key]:e.target.value})}/></label>)}
     </div>
     <div className="preorder-line-foot"><div className="preorder-line-arrival">
     <ArrivalField label={'明细 '+(index+1)+' 预计到货时间'} value={row.expectedArrival} onChange={expectedArrival=>patchLine(row.id,{expectedArrival})} disabled={locked}/>
     {!row.expectedArrival&&draft.commonDate&&<small>随单预计到货 {draft.commonDate}{draft.commonDate.length===7?'（日期待定）':''}</small>}
     </div><div className="preorder-line-estimate"><span>标签价预估</span><b>{validPrice(row.labelPrice)?'¥'+lineTotal(row).toFixed(2):'待核对'}</b></div></div></article>)}</div>
   {!review&&<Button className="preorder-add-line" variant="outline" disabled={locked||draft.lines.length>=20} onClick={()=>patch({lines:[...draft.lines,makeLine()]})}><Plus size={14}/>添加一款明细</Button>}
     <PurchaseCorrectionFields state={state} value={draft.correction} allowed={can(me,'history.write')} disabled={locked} onChange={correction=>patch({correction})}/>
   </fieldset>
   {review&&<p className="info-box">共 {draft.lines.length} 款，{draft.lines.reduce((n,row)=>n+Number(row.count),0)} 桶 · 标签价预估 ¥{draft.lines.reduce((n,row)=>n+lineTotal(row),0).toFixed(2)}</p>}
   <div className="lifecycle-actions"><Button disabled={disabled||busy||!unknown&&(loading||!!readError)} onClick={()=>void save()}>{busy?'保存中…':unknown?'重试并核对原提交':review?'确认保存整张订购单':'逐款核对后继续'}</Button>
   {review&&!unknown&&<Button variant="outline" disabled={busy} onClick={()=>setReview(false)}>返回修改</Button>}
   {!unknown&&<Button variant="ghost" disabled={busy} onClick={()=>{if(confirmDiscardChanges('订购单草稿'))close();}}>取消</Button>}</div>
 </section>;
}
