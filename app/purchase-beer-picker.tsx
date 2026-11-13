'use client';

import {useId,useState} from 'react';
import {Check,Search} from 'lucide-react';
import {Input} from '@/components/ui/input';
import {Button} from '@/components/ui/button';
import type {Beer} from '@/lib/domain';
import {BeerArtwork} from './brand';
import './purchase-beer-picker.css';

type Props={beers:Beer[];value:string;onChange:(beerId:string)=>void;disabled?:boolean;onOpenCatalog?:()=>void};

export default function PurchaseBeerPicker({beers,value,onChange,disabled=false,onOpenCatalog}:Props){
 const id=useId(),[query,setQuery]=useState(''),[style,setStyle]=useState('');
 const selected=beers.find(beer=>beer.id===value);
 const classifications=[...new Set(beers.map(beer=>beer.styleLabel||beer.style))].filter(Boolean).sort((a,b)=>a.localeCompare(b,'zh-CN'));
 const terms=query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
 const matches=beers.filter(beer=>{
  const text=[beer.name,beer.brewery,beer.id,beer.style,beer.styleLabel,beer.origin,beer.originLabel,...beer.tags,beer.catalog?.['5']].filter(Boolean).join(' ').toLocaleLowerCase();
  return (!style||(beer.styleLabel||beer.style)===style)&&terms.every(term=>text.includes(term));
 });
 const choose=(beerId:string)=>{if(!disabled&&(!beerId||beers.some(beer=>beer.id===beerId)))onChange(beerId);};

 return <div className="purchase-beer-picker">
  <label htmlFor={`${id}-selected`}>关联酒款 *
   <select id={`${id}-selected`} aria-label="关联酒款" aria-describedby={`${id}-hint`} aria-invalid={!!value&&!selected||undefined} required disabled={disabled} value={value} onChange={event=>choose(event.target.value)}>
    <option value="">选择已有酒款</option>
    {value&&!selected&&<option value={value} disabled>原关联酒款已不可用，请重新选择</option>}
    {beers.map(beer=><option key={beer.id} value={beer.id}>{beer.brewery} · {beer.name}</option>)}
   </select>
  </label>
  {value&&!selected&&<p className="purchase-beer-picker__empty" role="alert">原关联酒款已不在当前可用主档中，请核对后重新选择，不会按同名替换。</p>}
  {selected&&<div className="purchase-beer-picker__selected" aria-label="已选订购酒款">
   <BeerArtwork beer={selected} fallback/>
   <div><strong>{selected.name}</strong><span>{selected.brewery} · {selected.styleLabel||selected.style}</span><small>酒款 ID：{selected.id}</small>{selected.catalog?.['14']&&<small>资料参考规格：{selected.catalog['14']}；请在订单中明确本笔容量。</small>}</div>
   <Check size={18} aria-hidden="true"/>
  </div>}
  <div className="purchase-beer-picker__filters">
   <label htmlFor={`${id}-search`}><span>查找酒款</span><div className="purchase-beer-picker__search"><Search size={16} aria-hidden="true"/><Input id={`${id}-search`} type="search" disabled={disabled} placeholder="酒名、酒厂、分类或酒款 ID" value={query} onChange={event=>setQuery(event.target.value)}/></div></label>
   <label htmlFor={`${id}-style`}><span>酒型筛选</span><select id={`${id}-style`} disabled={disabled} value={style} onChange={event=>setStyle(event.target.value)}><option value="">全部酒型</option>{classifications.map(item=><option key={item} value={item}>{item}</option>)}</select></label>
  </div>
  <div className="purchase-beer-picker__results-heading"><small role="status">{beers.length?`${matches.length} 款符合条件${matches.length>8?' · 先展示前 8 款，可继续搜索缩小范围':''}`:'暂无可选择的酒款主档'}</small>{(query||style)&&<Button type="button" variant="ghost" disabled={disabled} onClick={()=>{setQuery('');setStyle('');}}>清空筛选</Button>}</div>
  {matches.length>0?<div className="purchase-beer-picker__results" aria-label="订购酒款搜索结果">{matches.slice(0,8).map(beer=><button type="button" className="purchase-beer-picker__option" key={beer.id} disabled={disabled} aria-pressed={value===beer.id} onClick={()=>choose(beer.id)}>
   <BeerArtwork beer={beer} fallback/><span><strong>{beer.name}</strong><small>{beer.brewery}</small><small>{beer.styleLabel||beer.style} · {beer.originLabel||beer.origin}{beer.abv?` · ABV ${beer.abv}%`:''}</small><small>酒款 ID：{beer.id}</small></span>{value===beer.id&&<Check size={18} aria-hidden="true"/>}
  </button>)}</div>:beers.length>0&&<p className="purchase-beer-picker__empty">没有符合条件的酒款，请调整搜索或清空筛选。</p>}
  <p id={`${id}-hint`} className="purchase-beer-picker__hint">使用现有酒款资料，选择后保留同一酒款 ID。需要补全已有主档资料，可在{onOpenCatalog?<button type="button" disabled={disabled} onClick={onOpenCatalog}>订购资料工作表</button>:<a href="/catalog">订购资料工作表</a>}人工核对；新增酒款也可在当前采购页暂存，最终与订购一并确认。不会按同名自动合并。选择酒款不增加实物库存。</p>
 </div>;
}
