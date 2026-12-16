'use client';
import './catalog-image-viewer.css';
import {useEffect,useRef,useState} from 'react';
import {Download,Maximize2,Shrink,X} from 'lucide-react';
import {catalogPreviewUrl} from '@/lib/catalog-image-confirmation';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogTitle,DialogDescription} from '@/components/ui/dialog';

export type CatalogPreviewImage={url:string;previewId?:string;label:string;width?:number;height?:number;size?:number};
export default function CatalogImageViewer({image,onClose}:{image:CatalogPreviewImage;onClose:()=>void}){
 const [original,setOriginal]=useState(false),[downloading,setDownloading]=useState(false),[error,setError]=useState(''),[failed,setFailed]=useState(false),[dimensions,setDimensions]=useState({width:image.width,height:image.height});
 const [expired,setExpired]=useState(false);
 const preview=!expired&&catalogPreviewUrl(image.previewId);
 const downloadRequest=useRef<AbortController|null>(null);
 const returnFocus=useRef<HTMLElement|null>(typeof document==='undefined'?null:document.activeElement as HTMLElement);
 useEffect(()=>()=>{downloadRequest.current?.abort();},[]);
 async function download(){
  setDownloading(true);setError('');const controller=new AbortController();downloadRequest.current=controller;
  const internal=image.url.startsWith('/api/beer-images/'),limit=20*1024*1024;
  try{
   const response=await fetch(preview||(internal?image.url+'?download=1':image.url),{credentials:internal||preview?'same-origin':'omit',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30000)])});
   if(!response.ok)throw Error(internal?'图片下载失败，请确认登录后重试。':'来源暂不允许直接下载，请先将候选保存到图库。');
   const mime=(response.headers.get('Content-Type')||'').split(';')[0];
   if(!['image/jpeg','image/png','image/webp'].includes(mime))throw Error('来源没有返回可下载的 JPG、PNG 或 WebP 图片。');
   if(Number(response.headers.get('Content-Length'))>limit)throw Error('图片超过20MB保存上限。');
   const reader=response.body?.getReader();if(!reader)throw Error('图片内容暂不可用。');
   const chunks:Uint8Array<ArrayBuffer>[]=[];let size=0;
   try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw Error('图片超过20MB保存上限。');chunks.push(value);}}
   finally{await reader.cancel();}
   if(!size)throw Error('图片内容为空，请重试。');
   const objectUrl=URL.createObjectURL(new Blob(chunks,{type:mime})),link=document.createElement('a');
   link.href=objectUrl;link.download=(image.label.replace(/[\\/:*?"<>|\x00-\x1f]/g,'-').slice(0,100)||'酒款图片')+({ 'image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp'}[mime]);
   link.click();setTimeout(()=>URL.revokeObjectURL(objectUrl),1000);
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error&&e.name!=='TypeError'?e.message:'来源限制了直接下载，请先将候选保存到图库。');}
  finally{setDownloading(false);downloadRequest.current=null;}
 }
 return <Dialog open onOpenChange={open=>{if(!open)onClose();}}><DialogContent className="catalog-image-viewer" showCloseButton={false} onCloseAutoFocus={e=>{e.preventDefault();returnFocus.current?.focus();}}>
  <div className="catalog-image-viewer-heading"><div><DialogTitle>{image.label}</DialogTitle><DialogDescription>图片预览 · 下载保留保存文件的尺寸</DialogDescription></div><Button variant="ghost" aria-label="关闭图片预览" onClick={onClose}><X size={18}/>关闭</Button></div>
  <div className={`catalog-image-viewer-stage ${original?'original':''}`}>
   {failed?<p role="alert">图片暂无法显示，可以关闭后重试。</p>:<img src={preview||image.url} alt={image.label} referrerPolicy="no-referrer" onLoad={e=>setDimensions({width:e.currentTarget.naturalWidth,height:e.currentTarget.naturalHeight})} onError={()=>preview?setExpired(true):setFailed(true)}/>}
  </div>
  <div className="catalog-image-viewer-tools"><span>{dimensions.width&&dimensions.height?`${dimensions.width} × ${dimensions.height} px`:'图片尺寸待确认'}{image.size?` · ${(image.size/1024/1024).toFixed(2)} MB`:''}</span><Button variant="outline" disabled={failed} onClick={()=>setOriginal(v=>!v)}>{original?<Shrink size={16}/>:<Maximize2 size={16}/>} {original?'适应窗口':'原始尺寸'}</Button><Button disabled={downloading} onClick={()=>void download()}><Download size={16}/>{downloading?'正在下载…':'下载图片'}</Button></div>
  {error&&<p role="alert" className="catalog-image-viewer-error">{error}</p>}
 </DialogContent></Dialog>;
}
