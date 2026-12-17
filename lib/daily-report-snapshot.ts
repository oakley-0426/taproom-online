import {groupSalesIssues} from './youzan-review';
import type { projectYouzanSales } from './youzan-sales-projection';

import type {summarize} from './overview-kegs';

export type DailySalesSnapshot = ReturnType<typeof projectYouzanSales> & {profit?:ReturnType<typeof summarize>};

export function dailySalesText(snapshot: DailySalesSnapshot) {
 const {analysis,reconciliation,packagedUnits,source}=snapshot;
 const groups=groupSalesIssues(analysis.issues);
 const money=(fen:number|null)=>fen===null?'待核对':'¥'+(fen/100).toFixed(2);
 const {payments,items,refunds}=source.cutoffs;
 return [
  '【生成时有赞收款与销量】',
  `付款 ${money(payments||reconciliation.orderCount?reconciliation.paymentFen:null)} · 已确认退款 ${money(refunds||reconciliation.refundFen?reconciliation.refundFen:null)} · 净额 ${money(reconciliation.netFen)} · ${reconciliation.orderCount} 笔`,
  `已核实 ${analysis.totals.knownCups} 杯、${analysis.totals.knownLitres} L · 瓶罐 ${packagedUnits} 件 · 售罄 ${analysis.settlements.length} 桶`,
  `覆盖截止　收款 ${payments??'暂无'} · 商品 ${items??'暂无'} · 退款 ${refunds??'暂无'}`,
  ...reconciliation.orders.filter(row=>row.issues.length).map(row=>`订单 ${row.tid} · ${money(row.paymentFen)} · ${row.issues.join('、')}`),
  ...groups.day.map(({issue,rows,reasons})=>[issue.beerName,issue.skuName,reasons.join('、'),rows.length===1?'订单 '+issue.orderId:rows.length+' 条明细'].filter(Boolean).join(' · ')),
  ...(groups.supply.length?['上枪记录需补全 '+groups.supply.length+' 款，已识别的出酒量照常统计。']:[]),
  ...(groups.cycle.length?['另有 '+groups.cycle.length+' 组整桶历史记录，详见售罄追溯。']:[]),
 ].join('\n');
}
