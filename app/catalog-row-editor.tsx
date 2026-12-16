"use client";
import {BEER_BOARDS,type BeerBoardId} from '@/lib/beer-board';
import {useEffect,useRef,useState} from 'react';
import {Plus,Link2,FileText,X,Check,Search,LoaderCircle} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {type Beer} from '@/lib/domain';
import {classificationChoices,classificationValue,type ClassificationOption,type ClassificationKind} from '@/lib/catalog-classifications';
import type {CatalogRow} from '@/lib/catalog';
import CatalogDropdown from './catalog-dropdown';
import CatalogMediaCandidates from './catalog-media-candidates';
import CatalogInlineResearch from './catalog-inline-research';
import CatalogImageSearchStatus from './catalog-image-search-status';
import CatalogImageDirections from './catalog-image-directions';
import CatalogSavedSearches from './catalog-saved-searches';
import type {CatalogPreviewImage} from './catalog-image-viewer';
import {hintSummary,type SearchDraftRow} from '@/lib/catalog-search-draft';
import type {DraftSearchState} from './use-catalog-auto-search';
import {catalogSourceUrl} from '@/lib/catalog-source-url';
import type {NameEvidence} from '@/lib/catalog-identity';
import {beerIbuIssue} from '@/lib/beer-information';
import {catalogTasteTags} from '@/lib/catalog-display';
import {catalogNameAcknowledgementKey} from '@/lib/catalog-name-adoption';
import {imageSearchDirections} from '@/lib/catalog-image-directions';

export type CatalogEditableRow=CatalogRow&SearchDraftRow&{dirty?:boolean;fresh?:boolean;createBeer?:boolean;reason?:string;linkedBeerId?:string};
export {classificationChoices,classificationPatch} from '@/lib/catalog-classifications';
export default function CatalogRowEditor({row,beers,options,busy,error,search,searchAllowed=true,onSearch,onCancelSearch,onConfirmField,onPreview,onConfirmImage,onEdit,onAdoptName,onLoadSavedResearch,savedSearchScope,canReadSavedResearch=false,onName,onClassification,onBeer,onAdd,onSave,onSaveNext,onClose}:{
 row:CatalogEditableRow;beers:Beer[];options:ClassificationOption[];busy:boolean;error:string;
 searchAllowed?:boolean;search?:DraftSearchState;onSearch:()=>void;onCancelSearch?:()=>void;onConfirmField?:(key:string)=>void;
 onPreview:(image:CatalogPreviewImage)=>void;onConfirmImage:(key:string)=>void;
 canReadSavedResearch?:boolean;savedSearchScope?:string;onLoadSavedResearch?:(outcome:import('@/lib/catalog-search').SearchOutcome,id:string)=>void;
 onAdoptName?:(choice:NameEvidence,acknowledged:boolean)=>void;onEdit:(patch:Partial<CatalogEditableRow>)=>void;onName:(name:string)=>void;
 onClassification:(kind:'style'|'origin',value:string)=>void;onBeer:(value:string)=>void;
 onAdd:(kind:ClassificationKind)=>void;onSave:()=>void;onSaveNext:()=>void;onClose:()=>void;
}){
 const [nameAcknowledged,NA]=useState<string[]>([]);
 const form=useRef<HTMLFormElement>(null),nameInput=useRef<HTMLInputElement>(null);
 useEffect(()=>{form.current?.scrollIntoView({block:'start',behavior:'smooth'});if(!row.values[0])nameInput.current?.focus({preventScroll:true});},[row.id]);
 const linked=!!row.beerId,locked=!!row.linkedBeerId,mode=row.createBeer?'new':linked||row.status==='choosing-existing'?'existing':'collect';
 const searching=search?.phase==='waiting'||search?.phase==='searching',hints=hintSummary(row),complete=!searching&&!!row.review;
 const ratingDirection=imageSearchDirections(row).find(direction=>direction.kind==='untappd'||direction.label==='查找 Untappd 酒款页');
 const breweries=[...new Set([...beers.map(b=>b.brewery),...options.filter(o=>o.kind==='brewery').map(o=>o.name)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
 return <form ref={form} className="catalog-row-editor" aria-label="酒款录入设置" onSubmit={e=>{e.preventDefault();onSave();}}>
  <div className="catalog-row-editor-heading"><div><span className="catalog-row-editor-eyebrow">{locked?'编辑酒款资料':'录入酒款'}</span><h3>{row.values[0]||'先填写这款酒的名字'}</h3><p>保存酒款后可用于入库和上枪；到货后需另登记酒桶。</p></div><Button type="button" variant="ghost" aria-label="收起酒款录入设置" disabled={busy} onClick={onClose}><X size={18}/></Button></div>
  {!locked&&<div className="catalog-entry-modes" role="group" aria-label="酒款录入方式">{[
   {value:'new',title:'新建酒款',description:'第一次收录这款酒',icon:Plus},
   {value:'existing',title:'选择已有酒款',description:'使用已经录入的资料',icon:Link2},
   {value:'collect',title:'先保存资料',description:'信息未齐，之后再关联',icon:FileText},
  ].map(({value,title,description,icon:Icon})=><button key={value} type="button" aria-pressed={mode===value} disabled={busy} onClick={()=>{if(value==='existing'){onBeer('__existing');}else onBeer(value==='new'?'__new':'');}}><Icon size={18}/><span><b>{title}</b><small>{description}</small></span>{mode===value&&<Check size={16}/>}</button>)}</div>}
  {locked&&<div className="catalog-linked-status"><Link2 size={16}/>已关联酒款 · 修改名称、酒厂等资料会同步到入库、库存和黑板。</div>}
  {(mode==='existing'||row.status==='choosing-existing')&&!locked&&<div className="catalog-existing-choice"><label htmlFor="catalog-existing-beer">选择已有酒款</label><CatalogDropdown label="已有酒款" addLabel="新建酒款" placeholder="选择酒厂和酒名" value={row.beerId||''} disabled={busy} options={beers.map(b=>({value:b.id,label:`${b.brewery} · ${b.name}`}))} onChange={value=>onBeer(value||'__existing')} onAdd={()=>onBeer('__new')}/><p>选择后带入该酒的共用资料；同款酒无需重复新建。</p></div>}
  <div className="catalog-row-form-grid">
   <div className="catalog-form-field catalog-form-name"><label htmlFor="catalog-beer-name">中文酒名 <span>必填</span></label><input ref={nameInput} id="catalog-beer-name" name="beerName" required maxLength={300} disabled={busy} value={row.values[0]} onChange={e=>onName(e.target.value)} onCompositionStart={()=>onEdit({searchComposing:true})} onCompositionEnd={()=>onEdit({searchComposing:false})} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&searchAllowed){e.preventDefault();onSearch();}}} placeholder="例如：艾达 Ada" aria-invalid={!!error&&!row.values[0].trim()} aria-describedby={error?'catalog-row-error':'catalog-name-search-help'}/><small id="catalog-name-search-help">{linked?'已关联资料仅在点击搜索或按回车后检索，未确认候选不会替换已有内容。':'输入停顿 1.2 秒后自动搜索，按回车立即开始；只填酒名即可。'}</small></div>
   <div className="catalog-form-field"><label htmlFor="catalog-beer-english-name">英文酒名</label><input id="catalog-beer-english-name" maxLength={500} disabled={busy} value={row.values[5]||''} onChange={e=>onEdit({values:row.values.map((value,index)=>index===5?e.target.value:value)})}/><small>可手动编辑，使用下方资料搜索核对对应英文名称。</small></div>
   <div className="catalog-form-field"><label htmlFor="catalog-brewery-english-name">英文酒厂／品牌</label><input id="catalog-brewery-english-name" maxLength={500} disabled={busy} value={row.breweryEnglishName||''} onChange={e=>onEdit({breweryEnglishName:e.target.value})}/></div>
   <div className="catalog-form-field"><label htmlFor="catalog-beer-abv">酒精度 ABV（%） <span>{linked||row.createBeer?'必填':'草稿可待补全'}</span></label><input id="catalog-beer-abv" type="number" min={0} max={100} step="any" required={linked||!!row.createBeer} disabled={busy} value={row.values[1]} onChange={e=>onEdit({values:row.values.map((value,index)=>index===1?e.target.value:value)})}/><small>可填写0；未知酒精度请保留草稿，确认资料前补全。</small></div>
   <>
    <div className="catalog-form-field catalog-form-brewery"><label>酒厂／品牌 <span>{linked||row.createBeer?'保存酒款时必填':'辅助搜索，可选'}</span></label><CatalogDropdown label="酒厂" value={row.brewery||''} options={breweries.map(name=>({value:name,label:name}))} disabled={busy} onChange={brewery=>onEdit({brewery})} onAdd={()=>onAdd('brewery')}/></div>
    <div className="catalog-form-field"><label>酒型</label><CatalogDropdown label="酒型" value={classificationValue('style',row.style,row.styleLabel)} options={classificationChoices('style',options)} disabled={busy} onChange={value=>onClassification('style',value)} onAdd={()=>onAdd('style')}/></div>
    <div className="catalog-form-field"><label>产地</label><CatalogDropdown label="产地" value={classificationValue('origin',row.origin,row.originLabel)} options={classificationChoices('origin',options)} disabled={busy} onChange={value=>onClassification('origin',value)} onAdd={()=>onAdd('origin')}/></div>
   </>
   <div className="catalog-form-field"><label htmlFor="catalog-beer-ibu">苦度 IBU（选填）</label><input id="catalog-beer-ibu" aria-label="苦度 IBU（选填）" aria-invalid={!!beerIbuIssue(row.ibu)} value={row.ibu??''} maxLength={80} disabled={busy} inputMode="decimal" onChange={event=>onEdit({ibu:event.target.value})}/>{beerIbuIssue(row.ibu)&&<small role="alert">{beerIbuIssue(row.ibu)}</small>}</div>
   <div className="catalog-form-field"><label htmlFor="catalog-beer-board">所属酒板</label><select id="catalog-beer-board" disabled={busy} value={row.board||''} onChange={event=>onEdit({board:event.target.value as BeerBoardId|''})}><option value="">待补所属酒板</option>{BEER_BOARDS.map(board=><option key={board.id} value={board.id}>{board.name}</option>)}</select><small>与酒款准备共用，不改变实物分位和库存。</small></div>
   <fieldset className="catalog-form-field"><legend>门店风味标签</legend>{catalogTasteTags.map(tag=><label key={tag}><input type="checkbox" checked={(row.tags||[]).includes(tag)} disabled={busy} onChange={event=>onEdit({tags:event.target.checked?[...new Set([...(row.tags||[]),tag])]:(row.tags||[]).filter(value=>value!==tag)})}/>{tag}</label>)}</fieldset>
   <div className="catalog-form-field"><label htmlFor="catalog-order-quantity">订购数量 <span>可选</span></label><input id="catalog-order-quantity" type="number" min={1} max={10000} step={1} disabled={busy} value={row.quantity??''} onChange={e=>onEdit({quantity:e.target.value?Number(e.target.value):undefined})} placeholder="填写桶数"/><small>记录计划订购量，保存后库存不增加。</small></div>
   <div className="catalog-form-field catalog-form-reason"><label htmlFor="catalog-edit-reason">修改／补录原因 <span>可选</span></label><input id="catalog-edit-reason" maxLength={500} disabled={busy} value={row.reason||''} onChange={e=>onEdit({reason:e.target.value})} placeholder="例如：补充酒厂资料"/></div>
  </div>
  {(mode!=='existing'||linked||!!row.review)&&<div className={'catalog-inline-search '+(search?.phase==='error'?'has-error':'')}><div className="catalog-inline-search-heading">{searching?<LoaderCircle size={18} className="catalog-search-spinner"/>:<Search size={18}/>}<div><b>按酒名搜集资料</b><p role={search?.phase==='error'?'alert':'status'}>{!searchAllowed?'当前账号缺少资料检索所需权限，已填写内容保留。':search?.message||(linked?'点击后使用当前酒名、酒厂及已填写条件检索；逐项确认，不自动覆盖已关联资料。':'无需先选择标签。补充酒厂、酒型或其他信息后，会用新的条件继续搜索。')}</p></div><Button type="button" variant="outline" disabled={!searchAllowed||busy||!row.values[0].trim()||search?.phase==='searching'} onClick={onSearch}>{search?.phase==='error'?'重试搜索':search?.phase==='waiting'?'立即搜索':!row.review?'按酒名搜集资料':'重新搜索'}</Button>{searching&&onCancelSearch&&<Button type="button" variant="ghost" onClick={onCancelSearch}>取消检索</Button>}</div>{hints.length>0&&<details className="catalog-search-hints"><summary>已填写的辅助条件（{hints.length}）</summary><div>{hints.map((hint,i)=><span key={i}>{hint}</span>)}</div><p>这些信息用于缩小搜索范围，搜索结果仍需有来源依据。</p></details>}{(complete||search?.phase==='searching')&&<div className="catalog-inline-search-results"><CatalogInlineResearch row={row} progress={search?.phase==='searching'?search.progress:undefined} complete={complete} busy={busy} onConfirm={onConfirmField}/>{complete&&<CatalogImageSearchStatus row={row}/>}{complete&&<p>确认后立即保存该项，其余候选待核对。</p>}<CatalogMediaCandidates row={search?.phase==='searching'?{...row,mediaCandidates:search.progress?.mediaCandidates||[]}:row} busy={busy||searching} onPreview={onPreview} onConfirm={onConfirmImage}/>{(search?.phase==='done'?row.sources:search?.progress?.sources)?.slice(0,3).map(source=>catalogSourceUrl(source.url)?<a key={source.url} href={catalogSourceUrl(source.url)} target="_blank" rel="noreferrer">{source.label} ↗</a>:null)}</div>}</div>}
  {canReadSavedResearch&&onLoadSavedResearch&&<CatalogSavedSearches name={row.values[0]} scopeKey={JSON.stringify([savedSearchScope,row.id,row.version])} disabled={busy||searching} onLoad={onLoadSavedResearch}/>}
  {!!row.review?.nameEvidence?.length&&<section className="catalog-inline-search-results" aria-label="名称与酒厂拆分候选"><h4>名称与酒厂拆分 · 核对后填入</h4><p>每次填入只替换对应编辑字段；再次选择其他版本仍可替换，保存后才更新共享资料。</p>{row.review.nameEvidence.map(choice=>{const key=catalogNameAcknowledgementKey(row,choice),needsReview=row.review?.identity!=='matched',label={beerName:'酒名',beerEnglishName:'英文酒名',brewery:'酒厂／品牌',breweryEnglishName:'英文酒厂／品牌'}[choice.field],current=choice.field==='beerName'?row.values[0]:choice.field==='beerEnglishName'?row.values[5]:row[choice.field];return <article key={key}><b>{label}</b><p>{choice.value}</p><a href={catalogSourceUrl(choice.url)||undefined} target="_blank" rel="noopener noreferrer">名称拆分来源 ↗</a><details><summary>查看来源原文</summary><p>{choice.quote}</p></details>{needsReview&&<label><input type="checkbox" disabled={busy} checked={nameAcknowledged.includes(key)} onChange={event=>NA(before=>event.target.checked?[...before,key]:before.filter(value=>value!==key))}/>我已核对此名称属于当前酒款及版本</label>}<Button type="button" variant="outline" disabled={busy||searching||!onAdoptName||needsReview&&!nameAcknowledged.includes(key)} onClick={()=>onAdoptName?.(choice,!needsReview||nameAcknowledged.includes(key))}>{current===choice.value?'再次填入编辑稿':'填入编辑稿'}</Button></article>;})}</section>}
  {ratingDirection&&<p><a href={ratingDirection.url} target="_blank" rel="noopener noreferrer">搜索 Untappd 评分 ↗</a> · 核对对应酒厂、版本和来源后，使用本页资料搜索或编辑评分；已有评分不会因打开链接而改变。</p>}
  <CatalogImageDirections row={row}/><details><summary>历史资料字段</summary><p>填写人：{row.values[23]||'未填'}；父记录：{row.values[24]||'未填'}；旧仓储：{row.values[16]||'未填'}；旧物流：{row.values[18]||'未填'}。这些旧值继续保留，物流事实见对应订单。</p></details>
  <div className="catalog-row-editor-footer"><div>{error?<p id="catalog-row-error" role="alert" className="catalog-row-error">{error}</p>:<p>{mode==='new'?'保存后，这款酒会出现在酒款资料库。':mode==='collect'?'先保存到工作表，之后可继续补充并关联酒款。':!linked?'选择一款已录入的酒，再保存。':'保存后同步这款酒的资料。'}</p>}</div><Button type="button" variant="outline" disabled={busy} onClick={onClose}>收起，保留填写</Button><Button type="submit" disabled={busy||searching}>{busy?'正在保存…':searching?'正在搜集资料…':mode==='new'?'保存并新建酒款':'保存本行'}</Button>{!locked&&<Button type="button" variant="outline" disabled={busy||searching} onClick={onSaveNext}>保存并继续下一款</Button>}</div>
 </form>;
}
