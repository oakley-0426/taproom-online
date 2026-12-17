'use client';
import {useState} from 'react';
import {matchesValue,type ValueFilter} from '@/lib/inventory-value';
import {GroupValue,KegCost,useStockValue,ValueSummary,valuesInScope} from './stock-value';
import {SourceDataButton} from './source-data-button';
import type {SourceUser} from '@/lib/source-data';
import {BeerArtwork} from './brand';
import {ChevronRight} from 'lucide-react';
import {current as currentSession,statusNames,type Store} from '@/lib/domain';
import {groupStock,matchingStock} from '@/lib/inventory-display';
import {kegLocationLabel,kegStatusTone} from '@/lib/keg-presentation';
import './stock-groups.css';

type Props={me?:SourceUser;beerId?:string;state:Store;filter:string;query:string;today:string;onOpen:(id:string)=>void;
  revision?:number;refresh?:string;goCount?:()=>void};
export default function StockGroups({state,filter,query,today,onOpen,beerId,me,revision,refresh,goCount}:Props) {
  const stock=matchingStock(beerId?state.kegs.filter(keg=>keg.beerId===beerId):state.kegs,state.beers,filter,query,today);
  const loaded=useStockValue(me,revision,refresh);
  const values=new Map(loaded?.value?.rows.map(v=>[v.kegId,v]));
  const scope=JSON.stringify([me?.id,beerId,filter,query]);
  const [selection,select]=useState<{scope:string;filter:ValueFilter}>();
  const rows=valuesInScope(stock,values);
  const current=selection?.scope===scope&&rows.some(v=>matchesValue(v,selection.filter))?selection.filter:'all';
  const groups=groupStock(current==='all'?stock:stock.filter(keg=>{
    const value=values.get(keg.id);
    return value&&matchesValue(value,current);
  }));
  return <>
  {loaded&&!loaded.value&&<p role="status" className="muted">{loaded.error||'正在核对库存成本…'}</p>}
  {loaded?.value&&rows.length>0&&<ValueSummary rows={rows} importedAt={loaded.value.importedAt} current={current}
    goCount={goCount} change={key=>select({scope,filter:key})} scoped={!!beerId||!!query.trim()||filter!=='physical'}/>}
  <div className="stock-groups" aria-label="按酒款分组的库存">
    {!groups.length&&<div className="empty-state">{beerId||query.trim()?'没有匹配的酒桶':!state.kegs.length?'暂无酒桶记录':filter==='physical'?'店内暂无实物库存':filter==='available'?'暂无可用备用桶':'当前分类暂无酒桶'}</div>}
    {groups.map(group=>{
      const beer=state.beers.find(beer=>beer.id===group.beerId)!;
      const capacities=[...new Set(group.kegs.map(keg=>keg.liters))];
      const counts=[...new Set(group.kegs.map(keg=>keg.status))].map(status=>`${statusNames[status]} ${group.kegs.filter(keg=>keg.status===status).length}桶`);
      return <details className="stock-group" key={group.beerId+':'+query+':'+current} open={query.trim()||beerId||current!=='all'?true:undefined}>
        <summary><BeerArtwork beer={beer} className="stock-art" fallback/><div className="stock-group-title"><strong>{beer.name} <span>×{group.kegs.length}桶</span></strong><small>{capacities.length===1?`每桶 ${capacities[0]} L`:`容量 ${capacities.join(' / ')} L`} · {counts.join(' · ')}</small>
          <GroupValue rows={valuesInScope(group.kegs,values)}/>
        </div><span className="stock-expand"><span>逐桶查看</span><ChevronRight size={18}/></span></summary>
        {me&&<SourceDataButton me={me} beerId={beer.id}/>}
        <div className="stock-group-rows">{group.kegs.map(keg=>{
          const binding=currentSession(state,keg.id),value=values.get(keg.id);
          return <button type="button" className="stock-row" key={keg.id} onClick={()=>onOpen(keg.id)}>
            <div><b>{keg.id}</b><small>{keg.liters} L · {['empty','discarded','returned','voided'].includes(keg.status)?'原销售位':'销售位'} {keg.slot||'待安排销售位'}</small></div>
            <div><span className={'pill '+(binding?.paused?'neutral':kegStatusTone(keg.status))}>{binding?.paused?'暂停供应':statusNames[keg.status]}</span><small>{kegLocationLabel(keg,binding)}</small></div>
            <small className="stock-expiry">到期 {keg.expires||'未填写'}{keg.expires&&keg.expires<today?' · 已过期':''}
              {value&&<KegCost value={value}/>}
            </small><ChevronRight size={18}/>
          </button>;
        })}</div>
      </details>;
    })}
    {!!groups.length&&<p className="muted stock-count-caption">当前条件匹配 {groups.reduce((sum,group)=>sum+group.kegs.length,0)} 桶 · 分组数量为当前匹配数，导航为店内实物总数</p>}
  </div></>;
}
