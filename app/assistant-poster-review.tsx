'use client';
import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {paintPoster,POSTER_WIDTH,POSTER_HEIGHT,type PosterEdits,type PosterTemplate} from '@/lib/poster-renderer';
import {POSTER_FONTS} from '@/lib/poster-typography';
import type {PosterLayerEdits} from '@/lib/poster-layers';
import type {LifecyclePlan} from '@/lib/lifecycle-types';
import {currentPosterTemplates,posterFieldLabel} from '@/lib/poster-template-versions';
import './poster.css';
export type AssistantPosterPreparation={plan:LifecyclePlan;template:PosterTemplate;draft:Record<string,unknown>;originalRefs:string[]};
export type AssistantPosterPatch={templateId?:string;textEdits?:Record<string,string>};
export type AssistantPosterExecution={templateConfirmed:true;format?:'png'|'psd';blob?:Blob};

/** Draw only the server-signed candidate. Editing produces another signed preview. */
export default function AssistantPosterReview({preparation,token,busy,unknown,requiresPreview,onPatch,onExecute,onPreparingFile}:{preparation:AssistantPosterPreparation;token:string;busy:boolean;unknown:boolean;requiresPreview:boolean;onPatch:(patch:AssistantPosterPatch)=>void;onExecute:(confirmation:AssistantPosterExecution)=>void;onPreparingFile:(busy:boolean)=>void}){
 const {plan,template,draft}=preparation,edits=draft.edits as PosterEdits,artwork=typeof draft.artwork==='string'?draft.artwork:'',layers=draft.layers as Record<string,PosterLayerEdits>|undefined;
 const [selected,setSelected]=useState('headline'),[text,setText]=useState(''),[templateId,setTemplateId]=useState(template.id),[confirmed,setConfirmed]=useState(false),[ready,setReady]=useState(false),[rendering,setRendering]=useState(true),[error,setError]=useState(''),[exporting,setExporting]=useState(false);
 const canvas=useRef<HTMLCanvasElement>(null),epoch=useRef(0),field=template.fields.find(item=>item.key===selected)??template.fields[0],priceField=String(draft.priceField??'price');
 useEffect(()=>{setTemplateId(template.id);setConfirmed(false);setSelected(template.fields.some(item=>item.key==='headline')?'headline':template.fields[0].key);},[token,template]);
 useEffect(()=>{setText(edits[field.key]?.text??'');},[token,field.key,edits]);
 useEffect(()=>{let current=true;Promise.all(Object.keys(POSTER_FONTS).map(name=>document.fonts.load(`32px ${name}`))).then(()=>{if(current)setReady(true);}).catch(()=>{if(current)setError('海报字体加载失败，请刷新重试');});return()=>{current=false;};},[]);
 useEffect(()=>{if(!ready||!canvas.current)return;const ticket=++epoch.current;setRendering(true);setError('');const buffer=document.createElement('canvas');paintPoster(buffer,template,edits,artwork,layers?.[template.id]??{}).then(issues=>{if(epoch.current!==ticket||!canvas.current)return;if(issues.length)throw Error(issues.join('；'));canvas.current.width=POSTER_WIDTH;canvas.current.height=POSTER_HEIGHT;canvas.current.getContext('2d')!.drawImage(buffer,0,0);setRendering(false);}).catch(cause=>{if(epoch.current===ticket){setError((cause as Error).message);setRendering(false);}});return()=>{epoch.current++;};},[token,ready,template,edits,artwork,layers]);
 const hasPatch=templateId!==template.id||text!==(edits[field.key]?.text??'');
 const patch=()=>onPatch({...(templateId!==template.id?{templateId}:{}),...(text!==(edits[field.key]?.text??'')?{textEdits:{[field.key]:text}}:{})});
 async function execute(format?:'png'|'psd'){
  if(!canvas.current||!confirmed||hasPatch||busy||unknown||requiresPreview||rendering||error)return;setExporting(true);onPreparingFile(true);setError('');
  try{let blob:Blob|undefined;if(format==='png')blob=await new Promise<Blob>((resolve,reject)=>canvas.current!.toBlob(value=>value?resolve(value):reject(Error('PNG生成失败')),'image/png'));if(format==='psd'){const {exportPosterPsd}=await import('@/lib/poster-psd'),bytes=await exportPosterPsd(template,edits,artwork,canvas.current,layers?.[template.id]??{});blob=new Blob([new Uint8Array(bytes)],{type:'image/vnd.adobe.photoshop'});}if(blob&&format&&blob.size>(format==='png'?20:150)*1024*1024)throw Error(`${format.toUpperCase()}超过${format==='png'?20:150}MiB归档上限，请调整图层后再确认`);onExecute({templateConfirmed:true,...(format?{format,blob}:{})});}
  catch(cause){setError((cause as Error).message);}finally{setExporting(false);onPreparingFile(false);}
 }
 return <section className="assistant-poster-review" aria-label="语音海报成图核对">
  <header><h2>核对海报成图</h2><p>{plan.beerConfirmation?.snapshot.name} · 工单 {plan.purchaseId} · {plan.cup.catalogCupName} · ¥{plan.pricing.storePrice}</p><p>当前是签名候选，尚未备存。可继续说修改要求，或编辑下方文字后更新预览。</p></header>
  <fieldset disabled={busy||unknown||exporting} className="assistant-poster-editor">
   <div><label>人工选择海报模板<select aria-label="人工选择海报模板" value={templateId} onChange={event=>setTemplateId(event.target.value)}>{currentPosterTemplates.map(item=><option key={item.id} value={item.id}>{item.name} · {item.id}</option>)}</select></label><label>海报文字区<select aria-label="海报文字区" value={field.key} onChange={event=>setSelected(event.target.value)}>{template.fields.filter(item=>item.key!==priceField).map(item=><option key={item.key} value={item.key}>{posterFieldLabel(item)}</option>)}</select></label><label>{posterFieldLabel(field)}<textarea aria-label="海报候选文字" value={text} maxLength={500} rows={4} disabled={field.key===priceField} onChange={event=>setText(event.target.value)}/></label><Button variant="outline" disabled={!hasPatch||rendering} onClick={patch}>预览我的修改</Button><p>杯型与价格来自本工单已确认方案，由系统保持一致。更换模板后重新核对适用杯型。</p></div>
   <div className="assistant-poster-canvas"><canvas ref={canvas} aria-label="语音海报签名候选预览"/>{(!ready||rendering)&&<p role="status">正在绘制海报…</p>}</div>
   <label className="checkline"><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>已核对杯型适合模板，文字、酒标与成图正确</label>
   <p>确认后才保存为服务端版本。选择 PNG / PSD 时会同时保存真实文件，工单进度以服务器回执为准。</p>
   {hasPatch&&<p role="status">本地修改尚未重新签名，请先点击“预览我的修改”。</p>}
   {error&&<p role="alert" className="error-box">{error}</p>}
   <div className="assistant-poster-actions"><Button disabled={!confirmed||hasPatch||requiresPreview||!ready||rendering||!!error} onClick={()=>void execute()}>确认海报并备存</Button><Button variant="outline" disabled={!confirmed||hasPatch||requiresPreview||!ready||rendering||!!error} onClick={()=>void execute('png')}>确认并归档 PNG</Button><Button variant="outline" disabled={!confirmed||hasPatch||requiresPreview||!ready||rendering||!!error} onClick={()=>void execute('psd')}>确认并归档 PSD</Button></div>
  </fieldset>
 </section>;
}
