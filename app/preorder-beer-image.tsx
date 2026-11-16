'use client';

import {useEffect,useRef,useState} from 'react';
import {ImagePlus} from 'lucide-react';
import {Button} from '@/components/ui/button';
import type {Beer} from '@/lib/domain';
import {purchaseImportBeerCandidates} from '@/lib/purchase-import';
import type {PurchaseMasterDraft} from './purchase-master-fields';

const detailFields = [
  ['liters','每桶容量','L'],
  ['count','订购桶数','桶'],
  ['labelPrice','标签单价','元/桶'],
  ['purchasePrice','折后采购单价','元/桶'],
] as const;
type DetailKey = typeof detailFields[number][0];
type Candidate = Record<'name'|'brewery'|DetailKey,string>;
type LinePatch = Pick<PurchaseMasterDraft,'beerId'|'newBeer'> & Partial<Record<DetailKey,string>> & {recognizedBeer?:{name:string;brewery:string}};
type Props = {beers:Beer[]; canCreate:boolean; canRecognize:boolean; onApply:(patches:LinePatch[],supplierName:string)=>void; onBusyChange:(busy:boolean)=>void; file:File|null; onFileChange:(file:File|null)=>void};

function validCandidate(value:unknown):value is Candidate {
  if(!value||typeof value!=='object')return false;
  const row=value as Partial<Candidate>;
  return typeof row.name==='string'&&!!row.name.trim()&&typeof row.brewery==='string'&&
    detailFields.every(([key])=>typeof row[key]==='string');
}

export default function PreorderBeerImage({beers,canCreate,canRecognize,onApply,onBusyChange,file,onFileChange}:Props) {
  const input=useRef<HTMLInputElement>(null), active=useRef<AbortController|null>(null);
  const [busy,setBusy]=useState(false);
  const callbacks=useRef({onApply,onBusyChange,onFileChange});callbacks.current={onApply,onBusyChange,onFileChange};
  useEffect(()=>{callbacks.current.onBusyChange(busy);},[busy]);
  const [error,setError]=useState(''),[notice,setNotice]=useState('');
  useEffect(()=>()=>{active.current?.abort();callbacks.current.onBusyChange(false);},[]);
  function linePatch(candidate:Candidate){
    const normalize=(value:string)=>value.normalize('NFKC').replace(/\s+/g,'').toLocaleLowerCase();
    const matches=purchaseImportBeerCandidates(candidate,beers);
    const exact=matches.filter(beer=>normalize(beer.name)===normalize(candidate.name)&&
      (!candidate.brewery.trim()||normalize(beer.brewery||'')===normalize(candidate.brewery)));
    const patch:LinePatch=exact.length===1
      ?{beerId:exact[0].id,newBeer:undefined,recognizedBeer:undefined}
      :canCreate&&!matches.length
        ?{beerId:'',newBeer:{name:candidate.name,brewery:candidate.brewery},recognizedBeer:undefined}
        :{beerId:'',newBeer:undefined,recognizedBeer:{name:candidate.name,brewery:candidate.brewery}};
    for(const [key] of detailFields)if(candidate[key])patch[key]=candidate[key];
    return patch;
  }
  function clear(){
    active.current?.abort();active.current=null;setBusy(false);callbacks.current.onFileChange(null);
    setError('');setNotice('');
  }
  async function recognize(image:File){
    clear();
    if(!image.size||image.size>5*1024*1024||!['image/png','image/jpeg','image/webp'].includes(image.type)){
      setError('请选择 5 MB 以内的 PNG、JPEG 或 WebP 图片。');return;
    }
    callbacks.current.onFileChange(image);setBusy(true);
    const controller=new AbortController();active.current=controller;
    let timedOut=false;
    const timer=window.setTimeout(()=>{timedOut=true;controller.abort();},60000);
    try{
      const form=new FormData();form.append('file',image);
      const response=await fetch('/api/procurement/beer-image',{method:'POST',body:form,signal:controller.signal});
      const body=await response.json().catch(()=>null);
      if(active.current!==controller||controller.signal.aborted)return;
      if(!response.ok)throw Error(body?.message||'图片识别服务暂时无法响应，请重试。');
      if(!Array.isArray(body?.rows)||!body.rows.length||!body.rows.every(validCandidate))
        throw Error('没有读到可核对的酒款，请换一张清晰图片或手动填写。');
      callbacks.current.onApply(body.rows.map(linePatch),typeof body.supplierName==='string'?body.supplierName:'');
      setNotice(`已将图片中的 ${body.rows.length} 款酒全部展开为明细，请逐条核对、修改。`);
    }catch(e){
      if(active.current===controller&&(!controller.signal.aborted||timedOut))
        setError(timedOut?'图片识别超时，请重试或手动填写。':e instanceof TypeError?'网络连接中断，请重试。':e instanceof Error?e.message:'图片识别失败，请重试。');
    }finally{
      window.clearTimeout(timer);
      if(active.current===controller){active.current=null;setBusy(false);}
    }
  }
  return <div className="preorder-beer-image">
    <div className="preorder-image-actions">
      <Button type="button" variant="outline" disabled={!canRecognize||busy} onClick={()=>input.current?.click()}><ImagePlus size={16}/>{file?'更换图片':'图片识别酒款'}</Button>
      <input type="file" hidden ref={input} accept="image/png,image/jpeg,image/webp" aria-label="选择酒标或订购单图片" onChange={event=>{
        const image=event.currentTarget.files?.[0];event.currentTarget.value='';if(image&&canRecognize)void recognize(image);
      }}/>
      {busy&&<span role="status">正在识别酒款…</span>}
      {!!error&&file&&<Button type="button" variant="outline" onClick={()=>void recognize(file)}>重试识别</Button>}
      {(file||error)&&<Button type="button" variant="ghost" onClick={clear}>{busy?'取消识别':'移除图片'}</Button>}
      {!canRecognize&&<small>当前账号未获模型调用权限，可手动填写。</small>}
      {notice&&<span role="status">{notice}</span>}
    </div>
    {error&&<p role="alert" className="error-box">{error}</p>}


  </div>;
}
