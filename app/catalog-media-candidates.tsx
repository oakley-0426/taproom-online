'use client';
import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {type CatalogRow} from '@/lib/catalog';
import {catalogImageCandidates,imageCanBeSaved,catalogPreviewUrl} from '@/lib/catalog-image-confirmation';
import type {CatalogPreviewImage} from './catalog-image-viewer';

export default function CatalogMediaCandidates({row,busy,onPreview,onConfirm,confirmLabel='确认并保存',confirmedLabel='已确认'}:{row:CatalogRow;busy:boolean;onPreview:(image:CatalogPreviewImage)=>void;onConfirm?:(key:string)=>void;confirmLabel?:string;confirmedLabel?:string}){
 const candidates=catalogImageCandidates(row);
 const [uses,setUses]=useState<Record<string,6|7|''>>({});
 const [selected,setTab]=useState<6|7>();
 const hasLabel=candidates.some(m=>m.field===6);
 const tab=selected??(hasLabel?6:7);
 const [expired,setExpired]=useState<Record<string,boolean>>({});
 const [sizes,setSizes]=useState<Record<string,{width:number;height:number}>>({});
 const [failed,setFailed]=useState<Record<string,boolean>>({});
 const [attempts,setAttempts]=useState<Record<string,number>>({}),[retrying,setRetrying]=useState<Record<string,boolean>>({});
 if(!candidates.length)return null;
 return <div className="catalog-media-review"><p>酒标、酒体图各最多10张。请查看原图，核对酒款、版本和用途后保存。</p>{!hasLabel&&tab===7&&<p>暂无独立酒标，以下是本款罐瓶实拍。</p>}<div role="tablist" aria-label="图片用途" className="catalog-media-tabs">{([6,7] as const).map(field=><Button key={field} type="button" role="tab" aria-selected={tab===field} aria-controls={`images-${row.id}-${field}`} id={`images-tab-${row.id}-${field}`} variant={tab===field?'default':'outline'} onClick={()=>setTab(field)}>{field===6?'酒标':'酒体图（罐瓶实拍）'}（{candidates.filter(m=>m.field===field).length}）</Button>)}</div><div role="tabpanel" id={`images-${row.id}-${tab}`} aria-labelledby={`images-tab-${row.id}-${tab}`}>{!candidates.some(m=>m.field===tab)&&<p>{tab===6?'暂无独立酒标，罐瓶实拍见“酒体图”。':'暂未找到本款罐瓶实拍。'}</p>}<div className="catalog-media-candidates">{candidates.map((m,index)=>{
  if(m.field!==tab)return null;
  const preview=!expired[m.previewId||'']&&catalogPreviewUrl(m.previewId);
  const savable=imageCanBeSaved(m),measured=sizes[m.url],width=measured?.width||m.width,height=measured?.height||m.height;
  const previous=row.review?.applied?.findLast(a=>[6,7].includes(a.field)&&a.sourceValue===m.url&&row.values[a.field]===a.value);
  const field=uses[m.url]||previous?.field||'',applied=row.review?.applied?.findLast(a=>a.field===field&&a.sourceValue===m.url&&row.values[field]===a.value),confirmed=!!applied;
  return <figure key={m.url}>
   <button type="button" className="catalog-image-preview" aria-label={`查看${row.values[0]} · 图片候选 ${index+1}`} disabled={!!failed[m.url]} onClick={()=>onPreview({...m,previewId:preview?m.previewId:undefined,label:row.values[0]+' · '+m.label})}><img key={attempts[m.url]??0} src={preview||(m.url.startsWith('/api/beer-images/')?m.url+'?preview=1':m.url)} alt={m.label} loading="lazy" referrerPolicy="no-referrer" onLoad={e=>{const img=e.currentTarget;if(!m.url.startsWith('/api/beer-images/')&&img.naturalWidth)setSizes(old=>({...old,[m.url]:{width:img.naturalWidth,height:img.naturalHeight}}));setFailed(old=>({...old,[m.url]:false}));setRetrying(old=>({...old,[m.url]:false}));}} onError={()=>{if(preview&&m.previewId){setExpired(old=>({...old,[m.previewId!]:true}));return;}setFailed(old=>({...old,[m.url]:true}));setRetrying(old=>({...old,[m.url]:false}));}}/></button>
   <figcaption>图片候选 {index+1} · {confirmed?confirmedLabel:'待你核对'}</figcaption><small>{m.label}</small>
   {m.contentHash&&m.vision&&m.vision.status!=='reviewed'&&<small>{m.vision.reason}</small>}
   {m.vision?.status==='reviewed'&&<small>{m.vision.identity==='matched'?'图片核对通过':'图中文字不完整，请核对酒款与版本'}{m.vision.name?' · '+m.vision.name:''}</small>}
   <small>{width&&height?`${width} × ${height} px${!measured&&!m.contentHash&&!m.url.startsWith('/api/beer-images/')?'（来源标注，实际以原图为准）':''}`:'点击原图查看尺寸'}{m.size?` · ${(m.size/1024/1024).toFixed(2)} MB`:''}</small>
   {(m.quality==='limited'||measured&&Math.min(measured.width,measured.height)<800||/_sm\.(?:jpe?g|png|webp)(?:\?|$)/i.test(m.url))&&<small>来源为低清图片，尚未取得高清原稿</small>}
   {failed[m.url]&&<><small>图片暂时无法加载，可重试或查看来源</small><Button type="button" size="sm" variant="outline" aria-label={`重试图片候选 ${index+1}`} disabled={busy||!!retrying[m.url]} onClick={()=>{setRetrying(old=>({...old,[m.url]:true}));setAttempts(old=>({...old,[m.url]:(old[m.url]??0)+1}));}}>{retrying[m.url]?'正在重试图片…':'重试图片'}</Button></>}
   <a href={m.sourceUrl} target="_blank" rel="noreferrer">查看来源 ↗</a>
   {!savable&&<small>来源证据不足，重新检索或下载后手动上传。</small>}
   {onConfirm&&<div className="catalog-field-confirm"><label>图片用途<select aria-label={`图片候选 ${index+1} 用途`} disabled={busy} value={field} onChange={e=>setUses(old=>({...old,[m.url]:Number(e.target.value) as 6|7|''}))}><option value="">请选择用途</option><option value={6}>酒标</option><option value={7}>酒体图（罐瓶实拍）</option></select></label><Button type="button" variant={confirmed?'outline':'default'} disabled={busy||!field||confirmed||!!failed[m.url]||!savable} onClick={()=>onConfirm(`image:${index}:${field}`)}>{busy?'正在保存…':confirmed?confirmedLabel:confirmLabel}</Button>{typeof field==='number'&&row.values[field]&&!confirmed&&<small>将替换当前{field===6?'酒标':'酒体图'}</small>}</div>}
  </figure>;
 })}</div></div></div>;
}
