"use client";
import {useEffect,useState} from 'react';
import BeerImageUpload from './beer-image-upload';
import type {CatalogPreviewImage} from './catalog-image-viewer';
export default function CatalogImageCell({value,label,editable,disabled,onChange,onPreview}:{value:string;label:string;editable:boolean;disabled:boolean;onChange:(value:string)=>void;onPreview:(image:CatalogPreviewImage)=>void}){
 const [uploading,setUploading]=useState(false),[error,setError]=useState(''),[failed,setFailed]=useState(''),[editing,setEditing]=useState(false),[link,setLink]=useState('');
 const preview=/^\/api\/beer-images\/[a-f0-9-]+$/i.test(value)||/^https:\/\//i.test(value)?value:'';
 const internal=preview.startsWith('/api/beer-images/'),[info,setInfo]=useState<{width:number;height:number;size:number;quality:string}|null>(null);
 useEffect(()=>{setInfo(null);if(!internal)return;const controller=new AbortController();void fetch(preview+'?info=1',{signal:controller.signal}).then(async r=>{if(r.ok)setInfo(await r.json());}).catch(()=>{});return()=>controller.abort();},[preview,internal]);

 return <div className="catalog-media-cell">
  {preview&&failed!==preview?<button className="catalog-image-preview" aria-label={`查看${label}`} onClick={()=>onPreview({url:preview,label,...(info||{})})}><img src={internal?preview+'?preview=1':preview} alt={label} loading="lazy" referrerPolicy="no-referrer" onError={()=>setFailed(preview)}/></button>:<small>{preview?'图片暂无法显示':'待搜集'}</small>}
  {preview&&<div className="catalog-image-download"><button onClick={()=>onPreview({url:preview,label,...(info||{})})}>预览 / 下载</button>{info&&<small className={`catalog-image-quality ${info.quality==='limited'?'low':''}`} title={info.quality==='limited'?'来源尺寸有限，仍需搜集高清原图':'保存原图尺寸'}>{info.width}×{info.height} · {info.size>=1024*1024?(info.size/1024/1024).toFixed(1)+'MB':Math.round(info.size/1024)+'KB'}{info.quality==='limited'?' · 小图':''}</small>}</div>}
  {editable&&<><BeerImageUpload value={value} label={label} hidePreview disabled={disabled} onBusy={setUploading} onChange={next=>{onChange(next);setEditing(false);}}/><div className="catalog-image-actions"><button type="button" disabled={disabled||uploading} onClick={()=>{setLink(value.startsWith('https://')?value:'');setEditing(!editing);setError('');}}>图片链接</button></div>
   {editing&&<div className="catalog-image-link"><input type="url" aria-label={`${label}图片链接`} placeholder="粘贴 https 图片链接" value={link} disabled={disabled||uploading} onChange={e=>setLink(e.target.value)}/><button disabled={disabled||uploading} onClick={()=>{try{const u=new URL(link);if(u.protocol!=='https:'||u.username||u.password)throw Error();onChange(u.href);setEditing(false);setError('');}catch{setError('请填写有效的 https 图片链接');}}}>采用链接</button><button disabled={disabled||uploading} onClick={()=>{onChange('');setEditing(false);setError('');}}>清除图片</button></div>}
  </>}
  {error&&<small role="alert">{error}</small>}
 </div>;
}
