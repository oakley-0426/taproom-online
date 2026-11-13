'use client';
import {useEffect,useRef,useState} from 'react';
import {ImagePlus,Pencil,Upload} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {beerImageFileIssue} from '@/lib/beer-image-edit';
import BeerImageEditor from './beer-image-editor';
import CatalogImageViewer from './catalog-image-viewer';
import './beer-image.css';

export default function BeerImageUpload({value='',label='酒款图片',onChange,onBusy,disabled=false,editable=true,hidePreview=false}:{value?:string;label?:string;onChange:(url:string)=>void|Promise<void>;onBusy?:(busy:boolean)=>void;disabled?:boolean;editable?:boolean;hidePreview?:boolean}){
 const picker=useRef<HTMLInputElement>(null),working=useRef(false),active=useRef<AbortController|null>(null),alive=useRef(true),busyCallback=useRef(onBusy);
 busyCallback.current=onBusy;
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[selected,setSelected]=useState(''),[source,setSource]=useState<File|string|null>(null),[preview,setPreview]=useState(false),[failed,setFailed]=useState('');
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;active.current?.abort();busyCallback.current?.(false);};},[]);
 async function upload(file:File){if(working.current)throw Error('图片正在处理中，请稍候。');working.current=true;setBusy(true);onBusy?.(true);setError('');const controller=new AbortController();active.current=controller;
  try{const body=new FormData();body.append('image',file);const response=await fetch('/api/beer-images',{method:'POST',body,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(60000)])}),data=await response.json();if(!response.ok)throw Error(data.message||'图片上传失败，请重试。');if(!/^\/api\/beer-images\/[a-f0-9-]{36}$/i.test(data.imageUrl||''))throw Error('上传未返回有效图片，请重试。');if(!alive.current)throw Error('图片操作已取消。');await onChange(data.imageUrl);setSelected(file.name);}
  finally{working.current=false;active.current=null;if(alive.current){setBusy(false);onBusy?.(false);}}
 }
 return <div className={`beer-image-upload ${hidePreview?'compact':''}`} aria-label={label}>
  {!hidePreview&&<><strong>{label}</strong>{value?<button type="button" className="beer-image-current" aria-label={`查看${label}`} onClick={()=>setPreview(true)}>{failed===value?<span>图片暂无法显示，点击重新预览</span>:<img src={value} alt={label} referrerPolicy="no-referrer" onError={()=>setFailed(value)}/>}</button>:<div className="beer-image-empty"><ImagePlus size={27}/><span>尚未选择{label}</span></div>}</>}
  {editable?<><div className="beer-image-upload-actions"><Button type="button" disabled={busy||disabled} onClick={()=>picker.current?.click()}><Upload size={16}/>{value?'更换图片':'上传图片'}</Button>{value&&<Button type="button" variant="outline" disabled={busy||disabled} onClick={()=>{setError('');setSource(value);}}><Pencil size={16}/>编辑图片</Button>}</div><input ref={picker} hidden type="file" accept="image/jpeg,image/png,image/webp" aria-label={`上传${label}`} disabled={busy||disabled} onChange={event=>{const file=event.target.files?.[0];event.currentTarget.value='';if(!file||working.current||disabled)return;setError('');const issue=beerImageFileIssue(file);if(issue){setError(issue);return;}setSource(file);}}/><small>JPG / PNG / WebP，最多20MB</small></>:<small>当前账号无图片维护权限，可查看已保存图片。</small>}
  {selected&&<small className="beer-image-filename">已应用文件：{selected}</small>}{busy&&<p role="status">正在处理图片，请稍候…</p>}{error&&<p className="beer-image-error" role="alert">{error}</p>}
  {source&&<BeerImageEditor source={source} label={label} busy={busy} onApply={upload} onClose={()=>setSource(null)}/>} {preview&&value&&<CatalogImageViewer image={{url:value,label}} onClose={()=>setPreview(false)}/>}
 </div>;
}
