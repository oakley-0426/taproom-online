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
type LinePatch = Pick<PurchaseMasterDraft,'beerId'|'newBeer'> & Partial<Record<DetailKey,string>>;
type Props = {beers:Beer[]; canCreate:boolean; canRecognize:boolean; onApply:(patch:LinePatch)=>void};

function validCandidate(value:unknown):value is Candidate {
  if(!value||typeof value!=='object')return false;
  const row=value as Partial<Candidate>;
  return typeof row.name==='string'&&!!row.name.trim()&&typeof row.brewery==='string'&&
    detailFields.every(([key])=>typeof row[key]==='string');
}

export default function PreorderBeerImage({beers,canCreate,canRecognize,onApply}:Props) {
  const input=useRef<HTMLInputElement>(null), active=useRef<AbortController|null>(null);
  const [busy,setBusy]=useState(false),[file,setFile]=useState<File|null>(null);
  const [rows,setRows]=useState<Candidate[]>([]),[index,setIndex]=useState(0),[target,setTarget]=useState('');
  const [error,setError]=useState(''),[notice,setNotice]=useState('');
  const [previewUrl,setPreviewUrl]=useState('');
  useEffect(()=>{
    if(!file){setPreviewUrl('');return;}
    const url=URL.createObjectURL(file);setPreviewUrl(url);
    return ()=>URL.revokeObjectURL(url);
  },[file]);
  useEffect(()=>()=>{active.current?.abort();},[]);
  const row=rows[index];
  const matches=row?purchaseImportBeerCandidates(row,beers):[];
  const defaultTarget=(candidate:Candidate)=>canCreate&&!purchaseImportBeerCandidates(candidate,beers).length?'new':'';
  function clear(){
    active.current?.abort();active.current=null;setBusy(false);setFile(null);setRows([]);
    setIndex(0);setTarget('');setError('');setNotice('');
  }
  async function recognize(image:File){
    clear();
    if(!image.size||image.size>5*1024*1024||!['image/png','image/jpeg','image/webp'].includes(image.type)){
      setError('请选择 5 MB 以内的 PNG、JPEG 或 WebP 图片。');return;
    }
    setFile(image);setBusy(true);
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
      setRows(body.rows);setTarget(defaultTarget(body.rows[0]));
    }catch(e){
      if(active.current===controller&&(!controller.signal.aborted||timedOut))
        setError(timedOut?'图片识别超时，请重试或手动填写。':e instanceof TypeError?'网络连接中断，请重试。':e instanceof Error?e.message:'图片识别失败，请重试。');
    }finally{
      window.clearTimeout(timer);
      if(active.current===controller){active.current=null;setBusy(false);}
    }
  }
  function apply(){
    if(!row||!target||!(target==='new'?canCreate:beers.some(beer=>beer.id===target)))return;
    const patch:LinePatch=target==='new'?{beerId:'',newBeer:{name:row.name,brewery:row.brewery}}:{beerId:target,newBeer:undefined};
    for(const [key] of detailFields)if(row[key])patch[key]=row[key];
    onApply(patch);clear();setNotice('已填入当前明细，可继续修改。');
  }
  return <div className="preorder-beer-image">
    <div className="preorder-image-actions">
      <Button type="button" variant="outline" disabled={!canRecognize||busy} onClick={()=>input.current?.click()}><ImagePlus size={16}/>{file?'更换图片':'图片识别酒款'}</Button>
      <input type="file" hidden ref={input} accept="image/png,image/jpeg,image/webp" aria-label="选择酒标或订购单图片" onChange={event=>{
        const image=event.currentTarget.files?.[0];event.currentTarget.value='';if(image&&canRecognize)void recognize(image);
      }}/>
      {busy&&<span role="status">正在识别酒款…</span>}
      {!!error&&file&&<Button type="button" variant="outline" onClick={()=>void recognize(file)}>重试识别</Button>}
      {(file||error)&&<Button type="button" variant="ghost" onClick={clear}>{busy?'取消识别':'收起'}</Button>}
      {!canRecognize&&<small>当前账号未获模型调用权限，可手动填写。</small>}
      {notice&&<span role="status">{notice}</span>}
    </div>
    {error&&<p role="alert" className="error-box">{error}</p>}
    {file&&previewUrl&&<details className="preorder-image-original">
      <summary>查看原图 · {file.name}</summary>
      <img src={previewUrl} alt="本次上传的酒款识别原图"/>
    </details>}
    {row&&<div className="preorder-image-review" aria-label="酒款图片识别结果">
      {rows.length>1&&<label>图片中的酒款<select value={index} onChange={event=>{
        const next=Number(event.target.value);setIndex(next);setTarget(defaultTarget(rows[next]));
      }}>{rows.map((candidate,i)=><option key={i} value={i}>{i+1}. {[candidate.brewery,candidate.name].filter(Boolean).join(' · ')}</option>)}</select></label>}
      <p><strong>{row.name}</strong>{row.brewery&&' · '+row.brewery}</p>
      {detailFields.some(([key])=>row[key])&&<dl>{detailFields.map(([key,label,unit])=>row[key]&&<div key={key}><dt>{label}</dt><dd>{row[key]} {unit}</dd></div>)}</dl>}
      <label>存入当前明细的酒款<select value={target} onChange={event=>setTarget(event.target.value)}>
        <option value="">请选择酒款</option>
        {matches.length>0&&<optgroup label="可能匹配的已有酒款">{matches.map(beer=><option key={beer.id} value={beer.id}>{[beer.brewery,beer.name,beer.id].filter(Boolean).join(' · ')}</option>)}</optgroup>}
        {canCreate&&<option value="new">新增酒款 · {row.name}</option>}
        <optgroup label="其他已有酒款">{beers.filter(beer=>!matches.some(match=>match.id===beer.id)).map(beer=><option key={beer.id} value={beer.id}>{[beer.brewery,beer.name,beer.id].filter(Boolean).join(' · ')}</option>)}</optgroup>
      </select></label>
      <small>核对后，所选酒款和上面列出的数值将填入这条明细，其他字段保留原值。</small>
      <Button type="button" disabled={!target} onClick={apply}>填入当前明细</Button>
    </div>}
  </div>;
}
