'use client';

import {useEffect,useRef,useState} from 'react';
import {ImagePlus} from 'lucide-react';
import {Button} from '@/components/ui/button';
import type {ManualBeerImageRow} from '@/lib/manual-beer-image';

const detailFields = ['liters','count','labelPrice','purchasePrice'] as const;
type Candidate = ManualBeerImageRow;
type Props = {canRecognize:boolean; onRecognized:(rows:Candidate[])=>string|undefined};

function validCandidate(value:unknown):value is Candidate {
  if(!value||typeof value!=='object')return false;
  const row=value as Partial<Candidate>;
  return typeof row.name==='string'&&!!row.name.trim()&&typeof row.brewery==='string'&&
    detailFields.every(key=>typeof row[key]==='string');
}

export default function PreorderBeerImage({canRecognize,onRecognized}:Props) {
  const input=useRef<HTMLInputElement>(null), active=useRef<AbortController|null>(null);
  const deliver=useRef(onRecognized);deliver.current=onRecognized;
  const [busy,setBusy]=useState(false),[file,setFile]=useState<File|null>(null);
  const [pendingRows,setPendingRows]=useState<Candidate[]>([]);
  const [error,setError]=useState(''),[notice,setNotice]=useState('');
  const [previewUrl,setPreviewUrl]=useState('');
  useEffect(()=>{
    if(!file){setPreviewUrl('');return;}
    const url=URL.createObjectURL(file);setPreviewUrl(url);
    return ()=>URL.revokeObjectURL(url);
  },[file]);
  useEffect(()=>()=>{active.current?.abort();},[]);
  function clear(){
    active.current?.abort();active.current=null;setBusy(false);setFile(null);setPendingRows([]);
    setError('');setNotice('');
  }
  function fillLines(rows:Candidate[]){
    const issue=deliver.current(rows);
    if(issue){setPendingRows(rows);setError(issue);return;}
    setPendingRows([]);setError('');setNotice(`已将 ${rows.length} 款酒展开为明细，请直接核对和修改。`);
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
      if(!Array.isArray(body?.rows)||!body.rows.length||body.rows.length>20||!body.rows.every(validCandidate))
        throw Error('没有读到可核对的酒款，请换一张清晰图片或手动填写。');
      fillLines(body.rows);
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
      {!!error&&file&&!pendingRows.length&&<Button type="button" variant="outline" onClick={()=>void recognize(file)}>重试识别</Button>}
      {pendingRows.length>0&&<Button type="button" variant="outline" onClick={()=>fillLines(pendingRows)}>重新填入明细</Button>}
      {(file||error)&&<Button type="button" variant="ghost" onClick={clear}>{busy?'取消识别':'收起'}</Button>}
      {!canRecognize&&<small>当前账号未获模型调用权限，可手动填写。</small>}
      {notice&&<span role="status">{notice}</span>}
    </div>
    {error&&<p role="alert" className="error-box">{error}</p>}
    {file&&previewUrl&&<details className="preorder-image-original">
      <summary>查看原图 · {file.name}</summary>
      <img src={previewUrl} alt="本次上传的酒款识别原图"/>
    </details>}
  </div>;
}
