'use client';

import {useEffect,useRef,useState} from 'react';
import {ImageIcon,Maximize2} from 'lucide-react';
import {Button} from '@/components/ui/button';
import CatalogImageViewer from './catalog-image-viewer';

type Source={id:string;name:string;file:File|null;lines:number[]};
export default function PreorderImagePreview({sources,onRestore}:{sources:Source[];onRestore:(id:string,file:File)=>void}){
 return <section className="preorder-upload-preview" aria-label="上传图片预览">
  <header><h4><ImageIcon size={18}/>上传图片预览</h4><span>{sources.length?`${sources.length} 张 · 点击图片放大核对`:'上传后在这里核对原图'}</span></header>
  {sources.length?<div className="preorder-upload-gallery">{sources.map(source=><SourceImage key={source.id} source={source} onRestore={file=>onRestore(source.id,file)}/>)}</div>:<p className="preorder-upload-empty">在下方明细中上传订购单或酒款图片，原图会显示在这里。</p>}
 </section>;
}
function SourceImage({source,onRestore}:{source:Source;onRestore:(file:File)=>void}){
 const input=useRef<HTMLInputElement>(null);
 const [restoreError,setRestoreError]=useState('');
 const [url,setUrl]=useState(''),[expanded,setExpanded]=useState(false),[failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0);
 useEffect(()=>{
  setExpanded(false);setFailed(false);setRestoreError('');
  if(!source.file){setUrl('');return;}
  const next=URL.createObjectURL(source.file);setUrl(next);
  return()=>URL.revokeObjectURL(next);
 },[source.file,attempt]);
 return <figure className="preorder-upload-image">
  {source.file&&url?(failed?<div className="preorder-upload-unavailable"><p role="alert">图片暂无法显示。</p><Button type="button" variant="outline" onClick={()=>setAttempt(n=>n+1)}>重新加载图片</Button></div>:<button type="button" className="preorder-upload-thumbnail" aria-label={'放大查看上传图片：'+source.name} onClick={()=>setExpanded(true)}><img src={url} alt={'上传原图：'+source.name} onError={()=>setFailed(true)}/><span><Maximize2 size={15}/>放大查看</span></button>):<div className="preorder-upload-unavailable"><ImageIcon size={24}/><p>草稿已恢复，请重新选择原图以继续核对。</p><Button type="button" variant="outline" onClick={()=>input.current?.click()}>重新选择原图</Button><small>仅恢复图片预览，已填明细和供应商保持不变。</small><input hidden type="file" ref={input} accept="image/png,image/jpeg,image/webp" aria-label={'重新选择原图：'+source.name} onChange={event=>{
   const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(!file)return;
   if(!file.size||file.size>5*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type)){setRestoreError('请选择 5 MB 以内的 PNG、JPEG 或 WebP 图片。');return;}
   setRestoreError('');onRestore(file);
  }}/>{restoreError&&<p role="alert">{restoreError}</p>}</div>}
  <figcaption><strong>明细 {source.lines.join('、')} {source.lines.length>1?'共用原图':'原图'}</strong><span>{source.name}</span></figcaption>
  {expanded&&url&&<CatalogImageViewer key={url} image={{url,label:'上传原图：'+source.name,size:source.file?.size}} onClose={()=>setExpanded(false)}/>}
 </figure>;
}
