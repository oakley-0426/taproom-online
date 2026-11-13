'use client';
import CatalogMatchCandidates from './catalog-match-candidates';
import {catalogFields,type CatalogRow} from '@/lib/catalog';
import {Button} from '@/components/ui/button';
import {textConfirmationChoice} from '@/lib/catalog-confirmation';
import {catalogTextEvidence} from '@/lib/catalog-adoption';
import CatalogResearchSources from './catalog-research-sources';
import type {SearchProgress} from '@/lib/catalog-search-stream';
import CatalogResearchResultStatus from './catalog-research-result-status';
export default function CatalogInlineResearch({row,progress,complete,busy,onConfirm}:{row:CatalogRow;progress?:SearchProgress;complete:boolean;busy?:boolean;onConfirm?:(key:string)=>void}){
 const evidence=complete?catalogTextEvidence(row):progress?.evidence;
 const warning=complete?row.review?.warning:progress?.warning;
 const fields=evidence||[];
 return <div className="catalog-inline-research" aria-live="polite">
  {complete&&<CatalogResearchResultStatus row={row}/>}
  {complete&&row.review?.approximateCandidates&&<CatalogMatchCandidates key={row.id+':'+('searchDraftKey' in row?String(row.searchDraftKey):'')} candidates={row.review.approximateCandidates}/>}
  {warning&&<p className="catalog-inline-warning">{warning}</p>}
  {fields.length>0&&<div className="catalog-inline-fields">{fields.map((item,index)=>{const key='field:'+index,choice=textConfirmationChoice(row,key,!!row.beerId||!!('createBeer' in row&&row.createBeer)),confirmed=row.values[item.field]===(choice?.value||item.value)&&row.review?.applied?.some(a=>a.field===item.field&&a.sourceUrl===item.url&&a.value===(choice?.value||item.value));return <article key={item.field+':'+index}><header><b>{catalogFields[item.field]}</b><span>{confirmed?'已确认':choice?.reviewState==='unverified_saved'?'系统尚未核对':item.state==='needs_review'?'待你核对':item.state==='conflict'?'来源冲突':'自动校验未通过'}</span></header><p>{item.value}</p><CatalogResearchSources url={item.url} quote={item.quote} quoteZh={'quoteZh' in item?item.quoteZh:undefined} citations={'citations' in item?item.citations:undefined} sources={complete?row.sources:progress?.sources}/>{onConfirm&&<div className="catalog-field-confirm"><Button type="button" variant={confirmed?"outline":"default"} disabled={busy||!complete||!choice||!!choice.blocked&&!choice.manualReview||confirmed} onClick={()=>onConfirm(key)}>{busy?"正在保存…":confirmed?"已确认":"确认并保存"}</Button>{choice&&choice.value!==item.value&&<small>保存为产地分类：{choice.value}</small>}{choice?.blocked&&!choice.manualReview&&<small>{choice.blocked}</small>}{choice?.manualReview&&!confirmed&&<small>{choice.blocked}；点击即由你人工确认该项内容与酒款身份</small>}</div>}</article>;})}</div>}
  {!complete&&progress?.sources?.length&&<details open className="catalog-live-sources"><summary>已找到的来源（{progress.sources.length}）· 原文摘要待核验</summary>{progress.sources.map(source=><article key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.label||new URL(source.url).hostname} ↗</a>{source.snippet&&<p>{source.snippet}</p>}</article>)}</details>}
 </div>;
}
