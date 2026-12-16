import type { projectYouzanSales } from './youzan-sales-projection';

export type DailySalesSnapshot = ReturnType<typeof projectYouzanSales>;

export function dailySalesText(snapshot: DailySalesSnapshot) {
 const {analysis,reconciliation,packagedUnits,source}=snapshot;
 const money=(fen:number|null)=>fen===null?'待核对':'¥'+(fen/100).toFixed(2);
 const {payments,items,refunds}=source.cutoffs;
 return [
  '【生成时有赞收款与销量】',
  `付款 ${money(payments||reconciliation.orderCount?reconciliation.paymentFen:null)} · 已确认退款 ${money(refunds||reconciliation.refundFen?reconciliation.refundFen:null)} · 净额 ${money(reconciliation.netFen)} · ${reconciliation.orderCount} 笔`,
  `已核实 ${analysis.totals.knownCups} 杯、${analysis.totals.knownLitres} L · 瓶罐 ${packagedUnits} 件 · 售罄 ${analysis.settlements.length} 桶`,
  `覆盖截止　收款 ${payments??'暂无'} · 商品 ${items??'暂无'} · 退款 ${refunds??'暂无'}`,
  ...reconciliation.orders.filter(row=>row.issues.length).map(row=>`订单 ${row.tid} · ${money(row.paymentFen)} · ${row.issues.join('、')}`),
  ...analysis.issues.map(issue=>`订单 ${issue.orderId} · ${issue.beerName} · ${issue.reason}`),
 ].join('\n');
}
