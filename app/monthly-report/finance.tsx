import {useState} from 'react';
import type {MonthlyReport} from '@/lib/monthly-report';
import {Metric, Table, money, numeric} from './display';

type Finance=MonthlyReport['finance'];
function days(values:readonly number[],unit:string){
  if(!values.length)return '—';
  const low=Math.min(...values),high=Math.max(...values);
  return (low===high?numeric(low):numeric(low)+'–'+numeric(high))+' '+unit+'（'+values.length+' 次）';
}

export function Stock({finance}:{finance:Finance}){
  const s=finance.summary;
  return <><section className="mr-section"><h2>期末备货</h2><dl className="mr-grid"><Metric label="备用库存" value={numeric(s.reserveKegs)+' 桶'}/><Metric label="已订未到" value={numeric(s.orderedPendingKegs)+' 桶'}/><Metric label="月内实收" value={numeric(s.receivedKegs)+' 桶'}/></dl>
    <Table title="接桶与补货" columns={['酒款','规格','备用','已订未到','订购至实收','实收至首次上枪','售罄至下次接桶']} rows={finance.replenishment.map(r=>[r.beerName,numeric(r.liters)+' L',r.reserveKegs,r.pendingKegs,days(r.leadDays,'天'),days(r.waitingDays,'天'),days(r.replacementHours,'小时')])}/></section>
    <section className="mr-section"><h2>库存成本</h2><dl className="mr-grid"><Metric label="未开桶已知成本" value={money(s.unopenedCostCents)} note={s.unopenedKnownKegs+' 桶有成本依据'}/><Metric label="开桶余量估值" value={money(s.openedEstimateCents)} note={s.openedEstimatedKegs+' 桶有成本和余量依据'}/></dl>
    <p className="mr-context">缺少进价 {s.missingCostKegs} 桶 · 缺少余量 {s.missingRemainingKegs} 桶 · 库存状态待核对 {s.unknownStockKegs} 桶</p>
    <Table title="期末库存" columns={['桶号','酒款','规格','期末状态','余量','成本或估值','核对事项']} rows={finance.stock.map(k=>[k.id,k.beerName,numeric(k.liters)+' L',k.status,k.remainingLiters==null?'—':numeric(k.remainingLiters)+' L',money(k.costCents),k.issue||'—'])}/></section></>;
}

export function Accounts({finance}:{finance:Finance}){
  const [supplier,setSupplier]=useState(''),[filter,setFilter]=useState('');
  const s=finance.summary;
  const orders=finance.orders.filter(o=>(!supplier||o.supplierId===supplier)&&[o.orderNumber,o.id,o.beerName,o.supplierName].join(' ').toLowerCase().includes(filter.trim().toLowerCase()));
  return <><section className="mr-section"><h2>本月采购与付款</h2><dl className="mr-grid"><Metric label="采购金额 · 已知" value={money(s.orderedCents)} note={s.missingPriceLines+' 行采购缺价'}/><Metric label="登记付款" value={money(s.paidCents)}/><Metric label="付款冲回" value={money(s.reversedCents)}/><Metric label="净付款" value={money(s.netPaidCents)}/></dl></section>
    <section className="mr-section"><h2>期末待付款 <small>已知小计 {money(s.outstandingCents)}</small></h2><p className="mr-context">历史余额待核对 {s.unknownBalanceLines} 行。选择供应商可查看其逐行依据。</p>
    <Table title="供应商余额" columns={['供应商','已知待付','历史余额待核对']} rows={finance.suppliers.map(v=>[<a href="#mr-orders" className="mr-link" onClick={()=>{setSupplier(v.id);setFilter('');}}>{v.name}</a>,money(v.outstandingCents),v.unknownBalanceLines+' 行'])}/></section>
    <section className="mr-section" id="mr-orders"><header className="mr-section-head"><h2>订单明细 <small>{orders.length} 行</small></h2><label>搜索订单、供应商或酒款<input type="search" value={filter} onChange={e=>setFilter(e.target.value)}/></label></header>
    {supplier&&<button className="mr-more" onClick={()=>setSupplier('')}>清除供应商筛选 · {finance.suppliers.find(s=>s.id===supplier)?.name} ×</button>}
    <Table title="订单明细" columns={['订购单','订购归属','供应商 / 酒款','规格','桶数','单桶进价','订单金额','本月实收','累计实收','待到货','本月付款','本月冲回','期末待付','核对事项']} rows={orders.map(o=>[o.orderNumber||o.id,o.orderedInMonth?'本月':'以前月份',o.supplierName+' / '+o.beerName,numeric(o.liters)+' L',numeric(o.count),money(o.unitCents),money(o.orderedCents),o.receivedInMonth,o.receivedByCutoff,numeric(o.pendingKegs),money(o.paidCents),money(o.reversedCents),money(o.outstandingCents),o.issues.join('；')||'—'])}/></section></>;
}
