'use client';
import {useEffect,useRef,useState} from 'react';
import {Sparkles,RefreshCw,Check} from 'lucide-react';
import {Button} from '@/components/ui/button';
import type {PosterBrief,CopyResponse,CopyCandidate} from '@/lib/poster-copy';

export default function PosterCopyOptions({brief,response,notice,error,generating,ready,unavailableReason,manualCount,preserveManual,issues,applied,onBrief,onGenerate,onCancel,onApply,onEdit,onPreserve}:{
 brief?:PosterBrief;response?:CopyResponse;notice?:string;error:string;generating:boolean;ready:boolean;unavailableReason?:string;manualCount:number;preserveManual:boolean;issues:Record<string,string>;applied?:string;
 onBrief:(brief:PosterBrief)=>void;onGenerate:()=>void;onCancel:()=>void;onApply:(candidate:CopyCandidate)=>void;onEdit?:(id:string,key:'headline'|'taste'|'tagline',text:string)=>void;onPreserve:(value:boolean)=>void;
}){
 const savedTastes=brief?.tastes.map(t=>t.text).join('、')??'';
 const [tasteInput,setTasteInput]=useState(savedTastes);
 const tasteBeerId=useRef(brief?.beerId);
 const tasteParts=tasteInput.split(/[、,，]/).map(text=>text.trim()).filter(Boolean);
 const tasteIssue=tasteParts.length>8?'最多填写 8 个口味词。':tasteParts.some(text=>Array.from(text).length>3)?'每个口味词最多 3 个字，请用顿号或逗号分隔。':'';
 // Keep a just-typed separator in the input. Rebuilding the controlled value
 // from parsed words on each keystroke otherwise makes the next word impossible
 // to enter without pasting the entire list.
 useEffect(()=>{const switched=tasteBeerId.current!==brief?.beerId;tasteBeerId.current=brief?.beerId;setTasteInput(current=>!switched&&current.split(/[、,，]/).map(text=>text.trim()).filter(Boolean).slice(0,8).map(text=>Array.from(text).slice(0,3).join('')).join('、')===savedTastes?current:savedTastes);},[savedTastes,brief?.beerId]);
 return <section className="poster-creation" aria-label="模型文案创作">
  <div className="poster-creation-heading"><div><span className="poster-section-kicker">海报文案</span><h2><Sparkles size={20}/>让这款酒有自己的表达</h2><p>从已保存资料出发，比较三种方向，再选择你喜欢的一套。</p></div><Button onClick={onGenerate} disabled={!brief||!ready||generating||!!tasteIssue}>{generating?<RefreshCw size={17} className="animate-spin"/>:response?<RefreshCw size={17}/>:<Sparkles size={17}/>} {generating?'正在创作三套方案…':response?'重新生成文案':'生成三套文案'}</Button></div>
  {!ready&&unavailableReason&&<p className="poster-help" role="status">{unavailableReason}</p>}
  {brief?<><div className="poster-creation-inputs"><label>创作要求 <input aria-label="海报创作要求" value={brief.instruction||''} maxLength={200} placeholder="例如：少一点形容词，像给朋友推荐" onChange={e=>onBrief({...brief,instruction:e.target.value})}/></label><label>本次口味提示 <input aria-label="文案口味关键词" aria-invalid={!!tasteIssue} aria-describedby="poster-taste-help" value={tasteInput} maxLength={80} placeholder="如：柑橘、清爽" onChange={e=>{const value=e.target.value;setTasteInput(value);onBrief({...brief,tastes:value.split(/[、,，]/).filter(t=>t.trim()).slice(0,8).map(text=>({text:Array.from(text.trim()).slice(0,3).join(''),source:'manual',status:'confirmed'}))});}}/><small id="poster-taste-help" role={tasteIssue?'alert':undefined}>{tasteIssue||'用顿号或逗号分隔，最多 8 个，每个最多 3 字。'}</small></label></div>
   <details className="poster-creation-basis"><summary>创作依据 · {brief.beerName}{brief.style?' · '+brief.style:''}</summary><p>{brief.facts?.description||'这款酒还没有已保存的介绍，可以先补充资料，或写一组侧重氛围的文案。'}</p>{brief.facts?.menuDescription&&<p>{brief.facts.menuDescription}</p>}<small>创作依据为已保存资料；文案生成不执行实时联网检索。缺少或待核对资料时，请返回酒款资料搜索、核对并保存，再重新带入。口味提示仅用于这张海报；酒名、ABV 等客观资料保持保存值。</small></details>
   <div className="poster-creation-hint"><span>主文案与推荐语优先单行；采用前可修改。</span>{manualCount>0&&<label><input type="checkbox" checked={preserveManual} onChange={e=>onPreserve(e.target.checked)}/>采用时保留 {manualCount} 处手写文字</label>}</div>
  </>:<div className="poster-creation-empty">先在上方选择酒款，带入已保存资料后开始创作。</div>}
  {notice&&<p className="poster-help" role="status">{notice}</p>}
  {error&&<p role="alert" className="error-box">{error}{/当前海报(?:内容)?已?保留/.test(error)?'':'；当前海报内容保留。'}</p>}
  {generating&&<div className="poster-creation-progress"><p role="status"><Sparkles size={16}/>正在准备三种不同的表达，请稍候。</p><Button variant="outline" size="sm" onClick={onCancel}>取消创作</Button></div>}
  {response&&<div className="poster-copy-comparison">{response.candidates.map((candidate,index)=><article key={candidate.id} className={applied===candidate.id?'is-applied':''}>
   <header><span>0{index+1}</span><div><h3>{candidate.title||`方案 ${index+1}`}</h3><p>{candidate.angle||'按当前酒款资料创作'}</p></div>{applied===candidate.id&&<Check size={18}/>}</header>
   <div className="poster-copy-headline">{candidate.copy.headline}</div><div className="poster-copy-taste">{candidate.copy.taste.split('\n').map((text,i)=><span key={i}>{text}</span>)}</div><p className="poster-copy-tagline">{candidate.copy.tagline}</p>
   {onEdit&&<details className="poster-copy-edit"><summary>修改这套文案</summary>{(['headline','taste','tagline'] as const).map(key=><label key={key}>{key==='headline'?'中央主文案':key==='taste'?'口味词':'推荐语'}<textarea aria-label={`方案 ${index+1} ${key==='headline'?'中央主文案':key==='taste'?'口味词':'推荐语'}`} value={candidate.copy[key]} maxLength={500} rows={key==='tagline'?2:3} disabled={generating||!ready} onChange={event=>onEdit(candidate.id,key,event.target.value)}/></label>)}<small>修改仅影响这一套。可先采用再在海报中调整；采用时仍按勾选项保留手写文字。</small></details>}
   <details><summary>查看创作依据</summary><p>{candidate.basis.join(' · ')||'已保存资料与本次创作要求'}</p></details>
   {issues[candidate.id]&&<p className="poster-copy-layout-error">{issues[candidate.id]}；可继续修改或先采用后调整。</p>}
   <Button variant={applied===candidate.id?'outline':'default'} disabled={generating||!ready} aria-label={'采用'+(candidate.title||`方案 ${index+1}`)} onClick={()=>onApply(candidate)}>{applied===candidate.id?'当前已采用':'采用这一套'}</Button>
  </article>)}</div>}
  {response&&preserveManual&&manualCount===3&&<p className="poster-help" role="status">三处创作文字都已手写。点击采用后，可明确选择保留手写内容或替换为新文案。</p>}
 </section>;
}
