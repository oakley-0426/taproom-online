'use client';
import {useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronDown,Globe,Search,X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import type {Beer} from '@/lib/domain';
import {can,type Permission} from '@/lib/permissions';
import type {BeerInfoAdoption,PreparationForms} from '@/lib/preparation-types';
import {preparationSearchHints,beerInfoChoiceWarning,beerInfoImageSelection,beerInfoMediaRow,preparationRatingIdentity,researchedBeerInfoResults,type BeerInfoChoice,type BeerInfoLookup,type BeerInfoResult} from '@/lib/preparation-beer-search';
import type {SearchOutcome} from '@/lib/catalog-search';
import type {ResearchReview} from '@/lib/catalog-search';
import {catalogSourceUrl} from '@/lib/catalog-source-url';
import {readSearchResponse} from '@/lib/catalog-search-stream';
import {CatalogSearchServiceDetails,useCatalogSearchService} from '../catalog-search-service-status';
import CatalogSavedSearches from '../catalog-saved-searches';
import CatalogMediaCandidates from '../catalog-media-candidates';
import ImageSearchSatisfaction from './image-search-satisfaction';
import CatalogImageSearchStatus from '../catalog-image-search-status';
import CatalogImageViewer,{type CatalogPreviewImage} from '../catalog-image-viewer';
import './beer-info-search.css';

export type BeerInfoSearchProps={beer:Beer;forms:PreparationForms;permissions:readonly Permission[];contextKey?:string;purchaseId?:string;disabled?:boolean;onApply:(patch:PreparationForms,evidence:BeerInfoAdoption)=>void;onClassifications?:(options:NonNullable<SearchOutcome["classifications"]>)=>void;onApplyImage?:(field:'labelUrl'|'imageUrl',url:string)=>void;onBusy?:(busy:boolean)=>void};
const emptyLookup:BeerInfoLookup={results:[],passages:[],libraryAvailable:false};

export default function BeerInfoSearch({beer,forms,permissions,contextKey='',purchaseId,disabled=false,onApply,onClassifications,onApplyImage,onBusy}:BeerInfoSearchProps){
 const searchRoot=useRef<HTMLDivElement>(null);
 const [open,setOpen]=useState(false),[query,setQuery]=useState(forms.beerName||beer.name),[lookup,setLookup]=useState<BeerInfoLookup>(emptyLookup),[online,setOnline]=useState<BeerInfoResult[]>([]),[selected,setSelected]=useState(''),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(''),[error,setError]=useState(''),[progress,setProgress]=useState(''),[acknowledged,setAcknowledged]=useState<string[]>([]),[notice,setNotice]=useState('');
 const [feedbackNote,setFeedbackNote]=useState(''),[feedbackMessage,setFeedbackMessage]=useState('');
 const [preview,setPreview]=useState<CatalogPreviewImage|null>(null),[appliedImages,setAppliedImages]=useState<(NonNullable<ResearchReview['applied']>[number]&{resultId:string})[]>([]);
 const pendingFeedback=useRef<{key:string;body:unknown;scope:string}[]>([]);
 const controller=useRef<AbortController|null>(null),generation=useRef(0),running=useRef(false),notifyBusy=useRef(onBusy),region=useId();notifyBusy.current=onBusy;
 const scope=JSON.stringify([contextKey,beer.id,[...permissions].sort()]),scopeRef=useRef(scope);scopeRef.current=scope;
 const mayApply=can({permissions},'beer.edit'),mayRead=can({permissions},'catalog.view'),mayOnline=['search.web','model.call','catalog.view','files.read'].every(permission=>can({permissions},permission as Permission));
 const mayReadSaved=['catalog.view','catalog.edit','files.read'].every(permission=>can({permissions},permission as Permission)),mayApplyImages=mayApply&&can({permissions},'beer.image')&&!!onApplyImage;
 const service=useCatalogSearchService(open&&mayOnline,scope),configured=service.configuration?.configured===true;
 function cancel(){generation.current++;controller.current?.abort();controller.current=null;running.current=false;setBusy('');setProgress('');setNotice('已取消，编辑稿与已有候选保留。');notifyBusy.current?.(false);}
 useEffect(()=>{generation.current++;controller.current?.abort();controller.current=null;running.current=false;setOpen(false);setQuery(forms.beerName||beer.name);setLookup(emptyLookup);setOnline([]);setSelected('');setLoaded(false);setBusy('');setProgress('');setError('');setAcknowledged([]);setNotice('');setFeedbackNote('');setFeedbackMessage('');setPreview(null);setAppliedImages([]);pendingFeedback.current=[];notifyBusy.current?.(false);return()=>{generation.current++;controller.current?.abort();notifyBusy.current?.(false);};},[scope]);
 async function search(mode:'local'|'online'){
  if(running.current||disabled||!mayRead||!query.trim()||mode==='online'&&!mayOnline)return;
  const requestController=new AbortController(),ticket=++generation.current,capturedScope=scopeRef.current;controller.current=requestController;running.current=true;setBusy(mode);notifyBusy.current?.(true);setError('');setNotice('');setProgress('');
  const current=()=>ticket===generation.current&&capturedScope===scopeRef.current&&!requestController.signal.aborted;
  try{
   if(mode==='local'){
    const response=await fetch('/api/catalog/lookup?'+new URLSearchParams({name:query.trim()}),{cache:'no-store',signal:requestController.signal}),data=await response.json();if(!response.ok)throw Error(data.message||'本地检索未完成');if(!current())return;
    setLookup(data);setOnline([]);setSelected(data.results[0]?.id||'');setLoaded(true);setAcknowledged([]);setPreview(null);setAppliedImages([]);setNotice('本地参考，尚未联网核实。候选显示在对应填写框下方。');
   }else{
    const response=await fetch('/api/catalog/search',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/x-ndjson','Idempotency-Key':crypto.randomUUID()},signal:requestController.signal,body:JSON.stringify({name:query.trim(),preview:true,matchBeerId:beer.id,refresh:true,hints:preparationSearchHints(query,beer.name,forms)})});
    const result=await readSearchResponse(response,value=>{if(current())setProgress(value.message);});if(result.status<200||result.status>=300||!result.data.outcome)throw Error(result.data.message||'联网检索未完成');if(!current())return;
    if(mayApply&&query.trim()===(forms.beerName||beer.name).trim()&&result.data.outcome.classifications?.length)onClassifications?.(result.data.outcome.classifications);
    const candidates=researchedBeerInfoResults(result.data.outcome).map(candidate=>({...candidate,searchDraftKey:result.data.draftKey,searchName:query.trim()}));setLookup(emptyLookup);setLoaded(true);setPreview(null);setOnline(candidates);setSelected(candidates[0]?.id||'');setAcknowledged([]);setAppliedImages([]);setProgress('');const count=new Set(candidates.flatMap(candidate=>candidate.choices.map(choice=>choice.field))).size;
    setNotice(result.data.outcome.execution?.kind==='failed'?result.data.outcome.execution.message:count?`找到 ${count} 项资料可核对，请在对应填写框查看。`:candidates.some(item=>item.mediaCandidates?.length)?'已找到图片候选，请核对酒款与版本。':'本次没有可填入的字段。请核对来源，或补充英文酒名、酒厂后重搜。');
   }
  }catch(error){if(current())setError(error instanceof Error?error.message:'检索未完成，当前编辑稿已保留。');}
  finally{if(ticket===generation.current){controller.current=null;running.current=false;setBusy('');notifyBusy.current?.(false);}}
 }
 function loadSaved(outcome:SearchOutcome,id:string){
  if(disabled||running.current||!mayReadSaved)return;
  generation.current++;const candidates=researchedBeerInfoResults(outcome).map(candidate=>({...candidate,savedDraftId:id,searchName:query.trim()}));
  setLookup(emptyLookup);setOnline(candidates);setSelected(candidates[0]?.id||'');setAcknowledged([]);setAppliedImages([]);setPreview(null);setLoaded(true);setError('');setNotice('已读取保存结果，未发起联网检索。');
 }
 function apply(choice:BeerInfoChoice){if(!result||disabled||!mayApply||running.current||choice.manualReview&&!acknowledged.includes(choice.key))return;onApply(choice.patch,{field:choice.field,value:choice.value,sourceUrl:choice.sourceUrl||'',sourceLabel:choice.sourceLabel.slice(0,300),referenceId:result.id,referenceName:result.name.slice(0,500),referenceBrewery:result.brewery.slice(0,500),...(choice.field==='rating'&&choice.ratingCount?{ratingCount:choice.ratingCount,ratingIdentity:preparationRatingIdentity(forms)}:{}),...(result.version!==undefined?{referenceVersion:result.version}:{}),...(result.searchDraftKey?{searchDraftKey:result.searchDraftKey}:{}),...(choice.quote&&!choice.sourceUrl?.startsWith('/api/catalog/files/')?{quote:choice.quote.slice(0,300)}:{}),adoptedAt:new Date().toISOString(),manualReview:!!choice.manualReview});setNotice(choice.label+'已替换编辑稿对应字段，请核对后保存资料。');if(result.searchDraftKey||result.savedDraftId)void recordFeedback({event:'adopted',field:choice.field,value:choice.value},result);}
 const results=[...lookup.results,...online],result=results.find(item=>item.id===selected)||results[0];
 const mediaRow=result?beerInfoMediaRow(result,forms):undefined;
 if(mediaRow?.review)mediaRow.review.applied=appliedImages.filter(item=>item.resultId===result?.id);
 async function applyImage(selection:string){
  if(!result||disabled||running.current||!mayApplyImages)return;
  const picked=beerInfoImageSelection(result,selection);if(!picked)return;
  const requestController=new AbortController(),ticket=++generation.current,capturedScope=scopeRef.current;controller.current=requestController;running.current=true;setBusy('image');notifyBusy.current?.(true);setError('');setNotice('');
  const current=()=>ticket===generation.current&&capturedScope===scopeRef.current&&!requestController.signal.aborted;
  try{
   let url=picked.candidate.url;
   if(!/^\/api\/beer-images\/[a-f0-9-]{36}$/i.test(url)){
    const response=await fetch('/api/beer-images/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(picked.body),signal:AbortSignal.any([requestController.signal,AbortSignal.timeout(60000)])}),data=await response.json();
    if(!response.ok)throw Error(data.message||'候选图片暂时无法保存，请重试。');url=data.imageUrl;
   }
   if(!/^\/api\/beer-images\/[a-f0-9-]{36}$/i.test(url||''))throw Error('未取得有效的本地图片，原编辑稿已保留。');if(!current())return;
   onApplyImage!(picked.target,url);setAppliedImages(before=>[...before.filter(item=>!(item.resultId===result.id&&item.field===(picked.target==='labelUrl'?6:7))),{resultId:result.id,field:picked.target==='labelUrl'?6:7,value:url,previous:forms[picked.target]||'',sourceValue:picked.candidate.url,sourceUrl:picked.candidate.sourceUrl,at:new Date().toISOString(),by:'当前编辑稿',manual:true}]);setNotice((picked.target==='labelUrl'?'酒标':'罐瓶实拍图')+'已填入编辑稿，请保存资料后更新酒款档案。');
  }catch(error){if(current())setError((error instanceof Error?error.message:'候选图片保存失败')+'；当前图片与其他编辑内容已保留，可重试或手动上传。');}
  finally{if(ticket===generation.current){controller.current=null;running.current=false;setBusy('');notifyBusy.current?.(false);}}
 }
 async function recordFeedback(details:Record<string,unknown>,reference:BeerInfoResult){
  if((!reference.searchDraftKey&&!reference.savedDraftId)||!can({permissions},'catalog.edit'))return;
  const job={key:crypto.randomUUID(),scope:scopeRef.current,body:{...details,...(reference.savedDraftId?{savedDraftId:reference.savedDraftId}:{draftKey:reference.searchDraftKey}),resultId:reference.id,...(purchaseId?{purchaseId}:{})}};pendingFeedback.current.push(job);await sendFeedback(job);
 }
 async function sendFeedback(job:{key:string;body:unknown;scope:string}){
  try{const response=await fetch('/api/catalog/search/decision',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':job.key},body:JSON.stringify(job.body)}),data=await response.json();if(!response.ok)throw Error(data.message||'检索反馈未保存');pendingFeedback.current=pendingFeedback.current.filter(item=>item.key!==job.key);if(job.scope===scopeRef.current)setFeedbackMessage('检索采用 / 修正反馈已记录，仅供后续质量核对。');}
  catch(error){if(job.scope===scopeRef.current)setFeedbackMessage((error instanceof Error?error.message:'检索反馈未保存')+'；编辑稿已保留，可重试记录。');}
 }

 function toggle(){if(open){cancel();setOpen(false);}else{setOpen(true);if(!loaded)void search('local');}}
 return <div className="prep-info-search" ref={searchRoot}>
  <Button type="button" variant="outline" size="sm" disabled={disabled||!mayRead} aria-expanded={open} aria-controls={region} onClick={toggle}><Search size={15}/>检索资料<ChevronDown size={14} className={open?'rotate-180':''}/></Button>
  {open&&<section id={region} className="prep-info-search-panel" aria-label="酒款资料检索">
   <div className="prep-info-search-toolbar"><label><span className="sr-only">检索酒款名称</span><Input aria-label="检索酒款名称" value={query} maxLength={300} disabled={!!busy||disabled} placeholder="酒名或英文名" onChange={event=>{setQuery(event.target.value);setLoaded(false);setLookup(emptyLookup);setOnline([]);setSelected('');setNotice('');setError('');}} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();void search('local');}}}/></label><Button type="button" size="sm" variant="outline" disabled={disabled||!!busy||!query.trim()} onClick={()=>void search('local')}>查已有资料</Button>{mayOnline&&<Button type="button" size="sm" variant="default" disabled={disabled||!!busy||!query.trim()||service.checking||!configured} onClick={()=>void search('online')}><Globe size={14}/>联网检索</Button>}{mayOnline&&<Button type="button" size="sm" variant="outline" disabled={disabled||!!busy||!query.trim()||service.checking||!configured} onClick={()=>void search('online')}>搜索 Untappd 评分 / 英文名称</Button>}{busy&&<Button type="button" size="sm" variant="ghost" onClick={cancel}><X size={14}/>取消</Button>}</div>
   {mayReadSaved&&<CatalogSavedSearches name={query} scopeKey={JSON.stringify([scope,generation.current])} disabled={disabled||!!busy} compact onLoad={loadSaved}/>}
   {!mayOnline&&<p className="prep-help">联网检索需要相应授权；可查已有资料或手动编辑。</p>}
   {!mayApply&&<p className="prep-help">当前账号仅可查看候选，填入编辑稿需要酒款维护权限。</p>}{mayOnline&&<CatalogSearchServiceDetails service={service} disabled={disabled||!!busy} compact/>}
   <div aria-live="polite">{busy&&<p className="prep-help">{progress||(busy==='image'?'正在安全保存所选图片…':busy==='local'?'正在查找已有资料…':'正在检索并核对来源…')}</p>}{error&&<p className="prep-alert" role="alert">{error}</p>}{notice&&<p className="prep-help" role="status">{notice}</p>}</div>
   {results.length>1&&<label className="prep-info-search-selector">参考资料<select aria-label="选择参考酒款资料" value={result?.id||''} disabled={!!busy||disabled} onChange={event=>{setSelected(event.target.value);setAcknowledged([]);}}>{results.map(item=><option key={item.id} value={item.id}>{item.name} · {item.brewery||'酒厂待核对'} · {item.label}</option>)}</select></label>}
   {result&&<div className="prep-info-search-result"><header><strong>{result.name}</strong><small>{[result.brewery,result.label].filter(Boolean).join(' · ')}</small></header>{result.matchCandidate&&(result.matchCandidate.version||result.matchCandidate.specification)&&<p className="prep-help">来源资料：{[result.matchCandidate.version,result.matchCandidate.specification].filter(Boolean).join(' · ')}</p>}{result.warning&&<p className="prep-alert" role="status">{result.warning}</p>}{result.message&&<p className="prep-help">{result.message}</p>}{result.diagnostics&&<details><summary>检索回执详情</summary><p>{result.diagnostics}</p></details>}{!!result.sources?.length&&<details className="prep-info-search-passages" ><summary>检索来源（{result.sources.length}）</summary>{result.sources.map(source=><p key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.label} ↗</a></p>)}</details>}{!!result.unavailable?.length&&<details><summary>暂不能填入的资料（{result.unavailable.length}）</summary>{result.unavailable.map((item,index)=><p key={index}>{item.label}：{item.reason}</p>)}</details>}<div className="prep-info-search-fields">{result.choices.map(choice=>{
     const target = searchRoot.current?.closest('.prep-beer-info')?.querySelector('[data-beer-info-field="' + choice.field + '"]');
     const same = Object.entries(choice.patch).every(([field, value]) => forms[field as keyof PreparationForms] === value);
     const checked = acknowledged.includes(choice.key);
     const warning = choice.manualReview && beerInfoChoiceWarning(choice.warning);
     const hasEvidence = !!(choice.quote || choice.references?.length);
     const source = choice.sourceUrl
       ? <a href={choice.sourceUrl} target="_blank" rel="noreferrer">{choice.sourceLabel} ↗</a>
       : choice.sourceLabel;
     const card = <article key={result.id + ':' + choice.key} aria-label={choice.label + '搜索待选值'}>
       {!target && <b>{choice.label}</b>}
       <div className="prep-choice-main">
         <p className="prep-choice-value">{choice.value}{choice.field === 'rating' && <> / 5{choice.ratingCount && <small> · {choice.ratingCount.toLocaleString('zh-CN')} 人评分</small>}</>}</p>
         {mayApply && <Button type="button" size="sm" variant="outline"
           disabled={disabled || !!busy || (!!choice.manualReview && !checked)}
           onClick={() => apply(choice)}>{same ? '再次填入编辑稿' : '填入编辑稿'}</Button>}
       </div>
       {warning && <p className="prep-info-choice-warning">{warning}</p>}
       <div className="prep-choice-meta">
         {mayApply && choice.manualReview && <label className="prep-info-search-ack">
           <input type="checkbox" disabled={disabled || !!busy} checked={checked}
             onChange={event => setAcknowledged(before => event.target.checked ? [...before, choice.key] : before.filter(key => key !== choice.key))}/>
           <span>已核对酒款及版本</span>
         </label>}
         {hasEvidence ? <details>
           <summary>查看来源原文{choice.references?.length ? `（${choice.references.length + 1}个来源）` : null}</summary>
           {source}{choice.quote && <p>{choice.quote}</p>}
           {choice.references?.map(reference => <div key={reference.url}>
             <a href={reference.url} target="_blank" rel="noreferrer">{reference.label} ↗</a>
             {reference.quote && <p>{reference.quote}</p>}
           </div>)}
         </details> : <small>{source}</small>}
       </div>
     </article>;
     return target ? createPortal(<div className="prep-info-search-fields prep-field-suggestions">{card}</div>, target, result.id + ':' + choice.key) : card;
   })}</div>{(result.mediaCandidates?.length||result.mediaSearch)&&mediaRow&&<section className="prep-info-search-media" aria-label="本次检索图片候选"><h4>图片候选与搜集情况</h4><CatalogImageSearchStatus row={mediaRow}/>{!result.mediaSearch&&!result.mediaCandidates?.length&&<p className="prep-help">这份资料未保留图片候选或搜集情况，可继续手动上传。</p>}<CatalogMediaCandidates key={JSON.stringify([result.id,result.searchDraftKey,result.savedDraftId])} row={mediaRow} busy={disabled||!!busy} onPreview={setPreview} onConfirm={mayApplyImages?key=>void applyImage(key):undefined} confirmLabel="填入图片编辑稿" confirmedLabel="已填入编辑稿"/>{!!result.mediaCandidates?.length&&<p className="prep-help">核对原图与版本，再选择图片用途；保存资料后更新主档。{!mayApplyImages?'当前账号没有图片维护权限，仅可预览。':''}</p>}{(result.searchDraftKey||result.savedDraftId)&&can({permissions},'catalog.edit')&&<ImageSearchSatisfaction key={scope+':'+(result.savedDraftId||result.searchDraftKey)} draftKey={result.searchDraftKey} savedDraftId={result.savedDraftId} disabled={disabled||!!busy}/>}</section>}{(result.searchDraftKey||result.savedDraftId)&&can({permissions},'catalog.edit')&&<details><summary>记录识别或搜索偏差</summary><p className="prep-help">当前酒名、酒厂及英文对照的人工修正会关联本款、订单与本次检索，用于后续核对。请勿填写账号或无关订单内容。</p><textarea aria-label="检索偏差反馈" maxLength={500} value={feedbackNote} onChange={event=>setFeedbackNote(event.target.value)}/><Button type="button" size="sm" variant="outline" disabled={disabled||!!busy||!feedbackNote.trim()} onClick={()=>void recordFeedback({event:'corrected',note:feedbackNote.trim(),corrections:{beerName:forms.beerName||'',beerEnglishName:forms.beerEnglishName||'',brewery:forms.brewery||'',breweryEnglishName:forms.breweryEnglishName||''}},result)}>记录本款修正反馈</Button></details>}{feedbackMessage&&<p className="prep-help" role="status">{feedbackMessage}{pendingFeedback.current.length>0&&<Button type="button" size="sm" variant="ghost" onClick={()=>void Promise.all(pendingFeedback.current.filter(job=>job.scope===scopeRef.current).map(sendFeedback))}>重试记录反馈</Button>}</p>}</div>}
   {loaded&&!lookup.results.length&&!lookup.passages.length&&!online.length&&<p className="prep-help">暂未找到相关的已有资料。可调整酒名{mayOnline?'，或点击联网检索':''}。</p>}
   {!!lookup.passages.length&&<details className="prep-info-search-passages"><summary>本地文件片段（{lookup.passages.length}）</summary><p className="prep-help">片段可能包含多款酒，请打开来源核对后，将需要的内容填写到介绍中。</p>{lookup.passages.map(passage=><article key={passage.url}>{catalogSourceUrl(passage.url)&&<a href={catalogSourceUrl(passage.url)} target="_blank" rel="noreferrer">{passage.label} ↗</a>}<p>{passage.snippet}</p></article>)}</details>}
  </section>}
  {preview&&<CatalogImageViewer image={preview} onClose={()=>setPreview(null)}/>}
 </div>;
}
