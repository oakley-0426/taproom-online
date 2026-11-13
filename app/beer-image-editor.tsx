'use client';
import {useEffect,useRef,useState} from 'react';
import {RotateCw,RotateCcw,RefreshCw} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {beerImageEditGeometry,beerImageFileIssue,drawBeerImageEdit,originalBeerImageEdit,type BeerImageEdit} from '@/lib/beer-image-edit';

export default function BeerImageEditor({source,label,busy,onApply,onClose}:{source:File|string;label:string;busy:boolean;onApply:(file:File)=>Promise<void>;onClose:()=>void}){
 const canvas=useRef<HTMLCanvasElement>(null),loaded=useRef<HTMLImageElement|null>(null),original=useRef<File|null>(null),returnFocus=useRef<HTMLElement|null>(typeof document==='undefined'?null:document.activeElement as HTMLElement),working=useRef(false);
 const [edit,setEdit]=useState<BeerImageEdit>(originalBeerImageEdit),[ready,setReady]=useState(false),[error,setError]=useState(''),[retry,setRetry]=useState(0),[saving,setSaving]=useState(false),[dimensions,setDimensions]=useState({width:0,height:0});
 const locked=busy||saving;
 useEffect(()=>{const controller=new AbortController();let objectUrl='';loaded.current=null;original.current=null;setReady(false);setError('');
  void(async()=>{try{
   let file:File;if(typeof source==='string'){
    const internal=/^\/api\/beer-images\/[a-f0-9-]{36}$/i.test(source);if(!internal&&!/^https:\/\//i.test(source))throw Error('图片地址无效，请重新上传原图。');
    const response=await fetch(internal?source+'?download=1':source,{credentials:internal?'same-origin':'omit',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30000)])});if(!response.ok)throw Error(response.status===403?'当前账号没有读取原图权限，请上传原图后编辑；当前图片已保留。':'原图读取失败，请重试或上传原图。');
    if(Number(response.headers.get('Content-Length'))>20*1024*1024)throw Error('图片不能超过20MB。');const reader=response.body?.getReader();if(!reader)throw Error('原图内容为空。');let size=0;const chunks:Uint8Array<ArrayBuffer>[]=[];
    try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>20*1024*1024)throw Error('图片不能超过20MB。');chunks.push(value);}}finally{await reader.cancel();}
    file=new File(chunks,'酒款图片',{type:(response.headers.get('Content-Type')||'').split(';')[0]});
   }else file=source;
   const issue=beerImageFileIssue(file);if(issue)throw Error(issue);original.current=file;objectUrl=URL.createObjectURL(file);const image=new Image();image.src=objectUrl;await image.decode();controller.signal.throwIfAborted();beerImageEditGeometry(image.naturalWidth,image.naturalHeight,originalBeerImageEdit());loaded.current=image;setReady(true);
  }catch(reason){if(!controller.signal.aborted)setError(reason instanceof Error&&reason.name!=='TypeError'?reason.message:'来源不允许在线读取原图，请下载后使用“更换图片”上传；当前图片已保留。');}})();
  return()=>{controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
 },[source,retry]);
 useEffect(()=>{if(!ready||!canvas.current||!loaded.current)return;try{const box=drawBeerImageEdit(canvas.current,loaded.current,edit,true);setDimensions({width:box.width,height:box.height});}catch(reason){setError(reason instanceof Error?reason.message:'图片预览失败，请重试。');}},[ready,edit]);
 const change=(patch:Partial<BeerImageEdit>)=>setEdit(before=>({...before,...patch}));
 async function apply(){if(working.current||locked||!ready||!loaded.current||!original.current)return;working.current=true;setSaving(true);setError('');try{
  let file=original.current;if(edit.turns%4||edit.square||edit.zoom!==1){const output=document.createElement('canvas');drawBeerImageEdit(output,loaded.current,edit);const mime=file.type==='image/jpeg'?'image/jpeg':'image/png',blob=await new Promise<Blob>((resolve,reject)=>output.toBlob(value=>value?resolve(value):reject(Error('图片处理失败，请重试。')),mime,.95));file=new File([blob],label+(mime==='image/jpeg'?'.jpg':'.png'),{type:mime});}
  const issue=beerImageFileIssue(file);if(issue)throw Error(issue);await onApply(file);onClose();
 }catch(reason){setError(reason instanceof Error?reason.message:'图片应用失败，当前编辑保留，可重试。');}finally{working.current=false;setSaving(false);}}
 return <Dialog open onOpenChange={open=>{if(!open&&!locked)onClose();}}><DialogContent className="beer-image-editor" showCloseButton={false} onEscapeKeyDown={event=>{if(locked)event.preventDefault();}} onPointerDownOutside={event=>event.preventDefault()} onCloseAutoFocus={event=>{event.preventDefault();returnFocus.current?.focus();}}>
  <div className="beer-image-editor-heading"><div><DialogTitle>编辑{label}</DialogTitle><DialogDescription>旋转与裁剪实时预览；应用后加入当前资料稿，取消保留原图。{typeof source!=='string'&&<span className="beer-image-editor-filename">已选文件：{source.name}</span>}</DialogDescription></div><Button type="button" variant="outline" disabled={locked} onClick={onClose}>取消</Button></div>
  <div className="beer-image-editor-stage">{!ready&&!error&&<p role="status">正在读取图片…</p>}<canvas ref={canvas} aria-label={`${label}编辑实时预览`} hidden={!ready}/></div>
  <fieldset disabled={!ready||locked} className="beer-image-editor-controls"><div className="beer-image-editor-actions"><Button type="button" variant="outline" onClick={()=>change({turns:edit.turns-1})}><RotateCcw size={16}/>左转</Button><Button type="button" variant="outline" onClick={()=>change({turns:edit.turns+1})}><RotateCw size={16}/>右转</Button><Button type="button" variant="outline" onClick={()=>setEdit(originalBeerImageEdit())}><RefreshCw size={16}/>重置</Button></div><label>裁剪比例<select aria-label={`${label}裁剪比例`} value={edit.square?'square':'original'} onChange={event=>change({square:event.target.value==='square'})}><option value="original">保留原比例</option><option value="square">方形</option></select></label><label>裁剪缩放 {edit.zoom.toFixed(1)}×<input type="range" aria-label={`${label}裁剪缩放`} min="1" max="3" step="0.1" value={edit.zoom} onChange={event=>change({zoom:Number(event.target.value)})}/></label><label>水平位置<input type="range" aria-label={`${label}裁剪水平位置`} min="-100" max="100" value={edit.x} onChange={event=>change({x:Number(event.target.value)})}/></label><label>垂直位置<input type="range" aria-label={`${label}裁剪垂直位置`} min="-100" max="100" value={edit.y} onChange={event=>change({y:Number(event.target.value)})}/></label></fieldset>
  {error&&<div role="alert" className="beer-image-error">{error}{!ready&&<Button type="button" variant="outline" disabled={locked} onClick={()=>setRetry(value=>value+1)}>重新读取</Button>}</div>}
  <div className="beer-image-editor-footer"><small>{ready?`应用尺寸 ${dimensions.width} × ${dimensions.height} px；不会放大原图`:'原图与当前资料保持不变'}</small><Button type="button" disabled={!ready||locked} onClick={()=>void apply()}>{locked?'正在应用图片…':'应用图片'}</Button></div>
 </DialogContent></Dialog>;
}
