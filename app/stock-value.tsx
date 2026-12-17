'use client';

import {useEffect,useState} from 'react';
import {dayOf,type Keg} from '@/lib/domain';
import {canReadInventoryValue, matchesValue, valueLabels, valueTotals, type InventoryValue, type KegValue, type ValueFilter} from '@/lib/inventory-value';
import type {SourceUser} from '@/lib/source-data';
import './stock-value.css';

const cny=new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY',currencyDisplay:'narrowSymbol'});
const money=(cents:number|null)=>cents===null?'待核价':cny.format(cents/100);
const time=(iso:string)=>new Date(iso).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
type Load={key:string;value?:InventoryValue;error?:string};

/** Refuse to mix stores, revisions or accounts when inventory changes during a read. */
export function useStockValue(me:SourceUser|undefined,revision:number|undefined,refresh:string|undefined) {
  const [loaded,setLoaded]=useState<Load>();
  const id=canReadInventoryValue(me)&&revision!==undefined?me?.id:undefined;
  const key=JSON.stringify([id,revision,refresh]);
  useEffect(()=>{
    if(!id){setLoaded(undefined);return;}
    const controller=new AbortController();
    const failure=(error:string)=>{if(!controller.signal.aborted)setLoaded({key,error})};
    void (async()=>{
      try {
        const response=await fetch('/api/inventory/valuation',{cache:'no-store',signal:controller.signal});
        if(!response.ok)return failure('暂时无法查看库存估值，请刷新并检查采购查看权限。');
        const value:InventoryValue=await response.json();
        if(value.accountId!==id || value.revision!==revision || !Array.isArray(value.rows))
          return failure('库存或账号已变动，请刷新后重新核对估值。');
        if(!controller.signal.aborted)setLoaded({key,value});
      } catch {failure('库存估值读取失败，请刷新重试。');}
    })();
    return ()=>controller.abort();
  },[id,key,revision]);
  if(!id)return;
  return loaded?.key===key?loaded:{key};
}

export function valuesInScope(kegs:Keg[],byId:Map<string,KegValue>) {
  return kegs.flatMap(keg=>byId.get(keg.id)??[]);
}
export function ValueSummary({rows,importedAt,current,change,scoped,goCount}:{
  rows:KegValue[];importedAt:string|null;current:ValueFilter;change:(v:ValueFilter)=>void;scoped:boolean;goCount?:()=>void;
}){
  const all=valueTotals(rows);
  const shown=current==='all'?all:valueTotals(rows.filter(r=>matchesValue(r,current)));
  const filters:[ValueFilter,string,number][]=[
    ['all',scoped?'全部匹配':'全部实物',all.full.count],['estimate','飞书估价',all.estimated.count],['different','原价差异',all.different],
    ['overlap','期初与收货待核',all.overlap],['unpriced','待核价',all.full.missing],['unmeasured','余量待测',all.unmeasured],
  ];
  const balance=shown.remaining.cents!==null?money(shown.remaining.cents):
    shown.unmeasured?'余量待测':shown.held?'异常待核':'待核价';
  return <section className="stock-value" aria-label="库存采购成本估算">
    <header><h3>{scoped||current!=='all'?'当前筛选':'全店实物'}采购成本估算</h3>
      <span>{shown.full.count} 桶{scoped?'，不含离库记录':''}</span>
    </header>
    <dl>
      <div><dt>未开桶成本 · {shown.ready.count} 桶</dt><dd>{money(shown.ready.cents)}</dd></div>
      <div><dt>上枪时整桶成本 · {shown.active.count} 桶</dt><dd>{money(shown.active.cents)}</dd></div>
      <div><dt>整桶成本合计</dt><dd>{money(shown.full.cents)}</dd></div>
      <div><dt>剩余成本估算</dt><dd>{balance}</dd></div>
    </dl>
    <p>系统有价 {shown.system.count} 桶 {money(shown.system.cents)}。
      {shown.estimated.count>0&&<>飞书估价 {shown.estimated.count} 桶 {money(shown.estimated.cents)}{importedAt?'（'+dayOf(importedAt)+' 导入快照）':''}。</>}
      {shown.full.missing>0&&<>缺价 {shown.full.missing} 桶，仅已计价部分合计 {money(shown.full.knownCents)}。</>}
      {shown.different>0&&<>有 {shown.different} 桶原价与订单不一致，按订单计价。</>}
    </p>
    {shown.overlap>0&&<p className="stock-review-note">期初与收货有同日、同规格、同价的相近酒款。请对照桶码和批次，核实前仍按各桶分别计价。</p>}
    <p>整桶成本未扣除已售酒液。
      {shown.unmeasured>0&&<>待测 {shown.unmeasured} 桶。{goCount&&<button type="button" className="stock-value-count" onClick={goCount}>去周盘点记录余量</button>}</>}
      {shown.held>0&&<>异常保留 {shown.held} 桶，余值待核。</>}
      {shown.manual>0&&<>含 {shown.manual} 桶临时下枪时的人工估计。</>}
      {shown.firstMeasurement&&shown.lastMeasurement&&<>按最近一次盘点记录折算（{time(shown.firstMeasurement)}{shown.lastMeasurement!==shown.firstMeasurement?' 至 '+time(shown.lastMeasurement):''}），未扣除之后的消耗。</>}
    </p>
    {filters.some(([key,,n])=>key!=='all'&&n>0)&&<div role="group" aria-label="按估值来源和差异筛选" className="stock-value-filters">
      {filters.filter(([, ,n])=>n>0).map(([key,label,n])=><button key={key} type="button" aria-pressed={current===key} onClick={()=>change(current===key?'all':key)}>{label} {n}</button>)}
    </div>}
  </section>;
}

export function GroupValue({rows}:{rows:KegValue[]}) {
  if(!rows.length)return null;
  const {full,remaining,estimated}=valueTotals(rows);
  return <small className="stock-group-value">整桶 {money(full.cents)}
    {estimated.count>0&&'（含估价 '+estimated.count+' 桶）'}
    {remaining.cents!==null&&remaining.cents!==full.cents&&'，剩余估算 '+money(remaining.cents)}
  </small>;
}
export function KegCost({value:v}:{value:KegValue}){
  const note=v.reason==='link'?'收货关联待核':v.reason==='amount'?'订单或单价待核':valueLabels[v.source];
  return <span className="stock-cost-detail">
    <span>{note}{v.fullCents!==null&&' '+money(v.fullCents)}</span>
    {v.previousCents!==null&&<span className="stock-old-price">原价 {money(v.previousCents)}，按订单计价</span>}
    {v.checkAgainst?.length&&<span className="stock-old-price">与 {v.checkAgainst.join('、')} 核对期初和收货记录</span>}
    {v.basis==='unknown'&&<span>余量待测</span>}
    {v.basis==='held'&&<span>异常保留，余值待核</span>}
    {(v.basis==='measured'||v.basis==='manual')&&v.remainingMl!==null&&<span>
      {v.observedAt?time(v.observedAt)+' 实测':'下枪时估计'} {v.remainingMl/1000} L，剩余 {money(v.remainingCents)}
    </span>}
  </span>;
}
