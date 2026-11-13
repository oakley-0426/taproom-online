'use client';
import {useState} from 'react';
import {logisticsLabels} from '@/lib/procurement';
import type {CatalogLifecycleSource,CatalogResearchDecision} from '@/lib/catalog-lifecycle';
export default function CatalogLifecycleContext({sources,beers,focusedBeerId,decisions=[]}:{decisions?:CatalogResearchDecision[];sources:CatalogLifecycleSource[];beers:{id:string;name:string;brewery:string}[];focusedBeerId?:string}){
 const [selectedBeer,setSelectedBeer]=useState(''),[selectedPurchase,setSelectedPurchase]=useState('');
 const beerId=focusedBeerId??selectedBeer,available=sources.filter(source=>!beerId||source.beerId===beerId),source=available.length===1?available[0]:available.find(item=>item.purchaseId===selectedPurchase);
 const href=source?'/preparation?'+new URLSearchParams({purchaseId:source.purchaseId}).toString():'';
 return <details className="catalog-lifecycle-context" open>
  <summary>订购与准备来源 · {available.length} 笔明细</summary>
  <p>下表是全局数据总表，维护共享酒款主档和资料行选项。本区读取指定订购明细的供应商、已保存杯型、测算杯价及归档海报；准备选项已保存时，无需再填到共享字段。</p>
  <div className="catalog-lifecycle-selectors">
   {focusedBeerId===undefined&&<label>酒款<select aria-label="查看准备来源的酒款" value={selectedBeer} onChange={event=>{setSelectedBeer(event.target.value);setSelectedPurchase('');}}><option value="">全部酒款</option>{beers.filter(beer=>sources.some(item=>item.beerId===beer.id)).map(beer=><option key={beer.id} value={beer.id}>{beer.brewery} · {beer.name}</option>)}</select></label>}
   <label>订购明细<select aria-label="选择工作表订购准备上下文" value={source?.purchaseId||''} onChange={event=>setSelectedPurchase(event.target.value)}><option value="">选择本次订购明细</option>{available.map(item=><option key={item.purchaseId} value={item.purchaseId}>{beers.find(beer=>beer.id===item.beerId)?.name||item.beerId} · {item.purchaseId} · {item.supplierName} · {item.liters}L</option>)}</select></label>
  </div>
  {!source&&<p role="status">{available.length?'同款可有多订单、供应商和准备版本，请先选择具体明细。':'暂无明确关联的订购明细；共享资料可继续维护，不会据此新增库存。'}</p>}
  {source&&<div className="catalog-lifecycle-facts" aria-label="当前订购准备资料">
   <dl><div><dt>稳定关联</dt><dd>{source.orderNumber&&<>订购单 {source.orderNumber}<br/></>}酒款 {source.beerId}<br/>订购明细 {source.purchaseId}{source.planId&&<><br/>准备方案 {source.planId} · 第 {source.planVersion} 版</>}</dd></div>
    <div><dt>本单供应商</dt><dd>{source.supplierName}<small>{source.supplierId}</small></dd></div>
    <div><dt>订购与实收</dt><dd>{source.liters}L · 订购 {source.orderedCount} 桶 / 已收 {source.receivedCount} 桶<small>每桶成本 {source.purchaseCost?'¥'+source.purchaseCost:'待补'}；付款、实收与上枪分别办理</small></dd></div>
    <div><dt>付款与物流</dt><dd>{source.paymentStatus==='paid'?'已付':'未付'} · {logisticsLabels[source.logistics as keyof typeof logisticsLabels]||'待核对'}<small>来自本笔订购记录</small></dd></div><div><dt>已保存方案杯型</dt><dd>{source.cupName||'尚未保存准备方案'}{source.cupId&&<small>{source.cupId}</small>}{source.storePrice&&<small>本单测算杯价 ¥{source.storePrice} · 尚未发布售价</small>}</dd></div>
    <div><dt>海报归档</dt><dd>{source.poster?`第 ${source.poster.exportVersion} 版 · ${source.poster.current?'当前依据有效':'来源已变化，待重新核对'}`:'尚未归档'}{source.poster&&<small>归档 {source.poster.archiveId}</small>}{source.poster?.pngUrl&&<a href={source.poster.pngUrl} target="_blank" rel="noreferrer">查看已归档 PNG ↗</a>}{source.poster?.psdUrl&&<> · <a href={source.poster.psdUrl} target="_blank" rel="noreferrer">下载 PSD ↗</a></>}</dd></div>
   </dl>
   {source.issue&&<p role="alert">{source.issue}</p>}
   {source.validity&&(!source.validity.purchaseCurrent||!source.validity.beerCurrent||!source.validity.cupCurrent)&&<p role="status">{!source.validity.purchaseCurrent?'采购成本、容量或供应商版本已变化。':''}{!source.validity.cupCurrent?'杯型字典已变化。':''}{!source.validity.beerCurrent?'共享主档尚未确认或已更新。':''}原方案及归档保留，请回准备页重新核对。</p>}
   <div className="catalog-actions"><a href={href}>打开此明细的资料、杯型与海报 →</a><a href={'/orders?'+new URLSearchParams({purchaseId:source.purchaseId}).toString()}>维护此单 / 办理收货 →</a><a href={'/orders?'+new URLSearchParams({purchaseId:source.purchaseId,tab:'payments'}).toString()}>核对并登记付款 →</a></div>{source.inventory&&<div><h4>本单实物桶与有效绑定</h4>{source.inventory.length?source.inventory.map(keg=><p key={keg.id}>{keg.id} · {keg.status} · 批次 {keg.batch||'未填'}{keg.tap?` · ${keg.tap}号酒头${keg.paused?'（暂停占用）':''}`:''}{keg.slot?` · 销售位 ${keg.slot}`:''} <a href={'/?view=stock&kegId='+encodeURIComponent(keg.id)}>查看实物并办理上下枪 →</a></p>):<p>此单暂无实收桶；订购不计入库存。</p>}</div>}
  </div>}
  {decisions.filter(item=>!beerId||item.beerId===beerId).length>0&&<details><summary>我的近似资料判定与采用依据</summary><p>以下是历史人工判定。只有相同酒款、搜索条件、来源内容与权限仍一致时参与下次推荐排序；资料采用仍需单独核对保存。</p>{decisions.filter(item=>!beerId||item.beerId===beerId).map(item=><article key={item.beerId+item.candidateFingerprint}><strong>{item.chineseName}</strong><p>{item.name} · {item.brewery} · 版本 {item.version||'未知'} · 规格 {item.specification||'未知'}</p><p>{item.decision==='matched'?'使用者判定匹配':item.decision==='different'?'使用者判定非本款':'待核对'} · 判定版本 {item.decisionVersion}</p>{item.sources.map(source=><a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.label} ↗ </a>)}</article>)}</details>}
 </details>;
}
