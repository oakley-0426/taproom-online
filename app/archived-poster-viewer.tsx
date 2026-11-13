'use client';
import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogTrigger} from '@/components/ui/dialog';
import type {LifecyclePoster} from '@/lib/lifecycle-types';
import {paintPoster,loadPosterImage,type PosterEdits} from '@/lib/poster-renderer';
import {loadPosterFonts,posterFontNames} from '@/lib/poster-font-loader';
import type {PosterLayerEdits} from '@/lib/poster-layers';
import './archived-poster-viewer.css';

export default function ArchivedPosterViewer({poster,canReadAssets,thumbnail=true}:{poster:LifecyclePoster;canReadAssets:boolean;thumbnail?:boolean}){
 const [open,setOpen]=useState(false),[retry,setRetry]=useState(0),[result,setResult]=useState<{id:string;url:string;blob:Blob;width:number;height:number}|null>(null),[error,setError]=useState('');
 const [originalSize,setOriginalSize]=useState(false);
 function changeOpen(next:boolean){
  setOpen(next);
  if(!next)setOriginalSize(false);
 }
 const needed=canReadAssets&&(thumbnail||open),current=result?.id===poster.archiveId?result:null;
 useEffect(()=>{
  if(!needed){setResult(null);setError('');return;}let active=true,url='';const controller=new AbortController();setResult(null);setError('');
  void (async()=>{
   let blob:Blob,width:number,height:number;
   if(poster.assets.png){
    const response=await fetch(poster.assets.png.url,{cache:'no-store',signal:controller.signal});
    if(!response.ok)throw Error(response.status===401||response.status===403?'当前账号无权读取此版海报，请核对登录与文件权限。':'此版海报原图暂不可用，请重试。');
    if(!response.headers.get('content-type')?.startsWith('image/png'))throw Error('此版海报原图格式不正确，请重试。');
    blob=await response.blob();url=URL.createObjectURL(blob);const image=await loadPosterImage(url);width=image.naturalWidth;height=image.naturalHeight;
   }else{
    // Older archives can contain a frozen draft without an exported PNG. Draw
    // that exact archive, never the mutable editor or a different version.
    const draft=poster.draft,edits=draft.edits as PosterEdits,artwork=typeof draft.artwork==='string'?draft.artwork:'',layers=draft.layers as Record<string,PosterLayerEdits>|undefined,canvas=document.createElement('canvas');
    await loadPosterFonts(document.fonts,posterFontNames(poster.templateSnapshot,edits,artwork));
    if(!active)return;
    const issues=await paintPoster(canvas,poster.templateSnapshot,edits,artwork,layers?.[poster.templateId]||{});
    if(issues.length)throw Error('此版海报排版需要核对：'+issues.join('；')+'。请恢复该版本检查，原备存仍保留。');
    blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('此版海报原图生成失败，请重试。')),'image/png'));
    url=URL.createObjectURL(blob);width=canvas.width;height=canvas.height;
   }
   if(active)setResult({id:poster.archiveId,url,blob,width,height});
  })().catch(reason=>{if(active&&!controller.signal.aborted)setError(reason instanceof Error?reason.message:'此版海报加载失败，请重试。');}).finally(()=>{if(!active&&url)URL.revokeObjectURL(url);});
  return()=>{active=false;controller.abort();if(url)URL.revokeObjectURL(url);};
 },[needed,poster.archiveId,retry]);
 const label=`查看已备存海报 v${poster.exportVersion}`;
 function download(){if(!current)return;const link=document.createElement('a');link.href=current.url;link.download=poster.assets.png?.filename||`已备存海报-v${poster.exportVersion}.png`;link.click();}
 if(!canReadAssets)return <p className="poster-archive-status" role="status">海报已备存 v{poster.exportVersion}；当前账号没有文件查看权限。</p>;
 const feedback=error?<div className="poster-archive-status" role="alert"><p>{error}</p><Button variant="outline" size="sm" onClick={()=>setRetry(value=>value+1)}>重试此版原图</Button></div>:!current?<p className="poster-archive-status" role="status">正在加载海报 v{poster.exportVersion} 的字体和原图…</p>:null;
 return <div className="poster-archive-viewer"><Dialog open={open} onOpenChange={changeOpen}>
  <DialogTrigger asChild><button type="button" className={thumbnail?'poster-archive-thumbnail':'poster-archive-open'} aria-label={label}>{thumbnail&&current&&<img src={current.url} alt={`已备存海报 v${poster.exportVersion} 缩略图`}/>}<span>{label}</span></button></DialogTrigger>
  {thumbnail&&feedback}
  <DialogContent className="poster-archive-dialog">
   <DialogHeader>
    <DialogTitle>已备存海报 v{poster.exportVersion}</DialogTitle>
    <DialogDescription>{new Date(poster.archivedAt).toLocaleString('zh-CN')}{current?` · ${current.width} × ${current.height} px`:''}</DialogDescription>
   </DialogHeader>
   {feedback}
   {current&&<>
    <div className="poster-archive-full" data-original={originalSize} role="region" aria-label="海报预览" tabIndex={originalSize?0:undefined}>
     <img src={current.url} alt={`已备存海报 v${poster.exportVersion} 原图`}/>
    </div>
    <div className="poster-archive-actions">
     <Button type="button" variant="outline" onClick={()=>setOriginalSize(value=>!value)}>{originalSize?'适应窗口':'原始尺寸'}</Button>
     <Button type="button" onClick={download}>保存原图 v{poster.exportVersion}</Button>
    </div>
   </>}
  </DialogContent>
 </Dialog></div>;
}
