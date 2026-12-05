'use client';
import {paidUnitPrice} from '@/lib/paid-unit-price';
import {useState} from 'react';
import type {Store} from '@/lib/domain';
import {statusNames} from '@/lib/domain';
import {purchaseReceiptProgress} from '@/lib/procurement';
import {purchaseOrders} from '@/lib/purchase-orders';
import type {Permission} from '@/lib/permissions';
import {Button} from '@/components/ui/button';
import {preparationHref} from '@/lib/system-navigation';
import {useLifecycle} from './lifecycle-client';
import './lifecycle.css';

type Props={state:Store;revision:number;userId:string;permissions:Permission[];onPrepare:(purchaseId:string,beerId:string)=>void;onVoiceOrder?:(orderId:string)=>void};
export default function LifecycleWorkspace({state,revision,userId,permissions,onPrepare,onVoiceOrder}:Props){
 const identity=userId+':'+permissions.join(','),{data,error,loading,reload}=useLifecycle('',identity,revision),[showAll,setShowAll]=useState(false);
 const orders=[...(data?.orderGroups||purchaseOrders(state))].reverse(),shown=showAll?orders:orders.slice(0,6);
 return <section className="lifecycle-workspace" aria-label="酒款全程工作台">
  <div className="lifecycle-heading"><div><p className="lifecycle-eyebrow">从订购到售罄下枪</p><h2>每笔订单，接着往下办</h2><p>按同一订购单准备酒款资料、价格杯型与海报；到货后记录实际酒桶。</p></div><a href="/workflow" target="_blank" rel="noreferrer">完整使用流程 ↗</a></div>
  {error&&<div role="alert" className="error-box">{error} <Button variant="outline" onClick={reload}>重新读取</Button></div>}
  {loading&&<p role="status" className="muted">正在读取准备记录…</p>}
  {!orders.length&&<p className="info-box">先在订购单页核对并登记已确认的订购信息，之后会在这里显示逐款准备的下一步；飞书自动接收尚待租户接入。</p>}
  {permissions.includes('purchase.edit')&&<a className="purchase-link" href="/orders">新建或管理订购单 →</a>}
  <div className="lifecycle-orders">{shown.map(order=><section className="lifecycle-order-group" key={order.id} aria-label={'订购单 '+order.number}><header><div><small>订购单</small><h3>{order.number}</h3><span>{order.lines.length} 条酒款明细 · 每款独立办理</span></div>{onVoiceOrder?<Button variant="ghost" onClick={()=>onVoiceOrder(order.id)}>语音逐款办理 →</Button>:<a href={'/tap-control?order='+encodeURIComponent(order.id)}>语音逐款办理 →</a>}</header>{order.lines.map(line=>{const purchase=state.purchases.find(item=>item.id===line.purchaseId);if(!purchase)return null;
   const beer=state.beers.find(item=>item.id===purchase.beerId),plan=data?.plans.find(item=>item.purchaseId===purchase.id&&item.beerId===purchase.beerId),source=data?.sources.find(item=>item.purchaseId===purchase.id);
   const current=!!plan&&!!source&&plan.purchaseVersion===source.purchaseVersion&&plan.validity?.purchaseCurrent!==false&&plan.validity?.cupCurrent!==false;
   const beerCurrent=current&&!!plan.beerConfirmation&&plan.validity?.beerCurrent===true;
   const posterReady=beerCurrent&&!!plan.poster;
   const progress=purchaseReceiptProgress(purchase),kegs=state.kegs.filter(keg=>purchase.receiptIds.includes(keg.id));
   return <article className="lifecycle-order" key={purchase.id} data-lifecycle-purchase={purchase.id}>
    <div className="lifecycle-order-title"><div><h3>{beer?.name||'酒款资料受权限限制'}</h3><small>{purchase.id} · {purchase.liters}L · 实付价 {paidUnitPrice(purchase)?'¥'+paidUnitPrice(purchase):'待补'}</small></div><span className="pill neutral">已收 {progress.received}/{progress.ordered} 桶</span></div>
    <ol className="lifecycle-milestones"><li data-complete={beerCurrent}>同ID酒款资料</li><li data-complete={current}>价格与杯型{current&&<small>{plan.cup.pricingCupId} · ¥{plan.pricing.storePrice}</small>}</li><li data-complete={posterReady}>海报备存{posterReady&&<small>已保存版本</small>}</li><li data-complete={progress.remaining===0}>实物到货</li></ol>
    <div className="lifecycle-actions">{permissions.includes('beer.view')&&<Button variant={posterReady?'outline':'default'} disabled={loading||!data} onClick={()=>onPrepare(purchase.id,purchase.beerId)}>{!beerCurrent?'核对酒款资料':!current?'继续价格与杯型':'查看准备方案'}</Button>}{current&&plan&&<a href={preparationHref(purchase.id,purchase.beerId,plan.id)}>海报与备存版本</a>}{permissions.includes('purchase.receive')&&progress.remaining>0&&<a href={'/orders?receivePurchaseId='+encodeURIComponent(purchase.id)}>登记实际到货</a>}{permissions.includes('inventory.view')&&kegs.map(keg=><a key={keg.id} href={'/?keg='+encodeURIComponent(keg.id)}>{keg.id} · {statusNames[keg.status]}</a>)}</div>
    {!current&&plan&&<p className="muted">采购资料有更新，请重新核对准备方案。既有海报版本保留。</p>}
   </article>;
  })}</section>)}</div>
  {orders.length>6&&<Button variant="outline" onClick={()=>setShowAll(value=>!value)}>{showAll?'收起订单':'查看全部 '+orders.length+' 笔订单'}</Button>}
 </section>;
}
