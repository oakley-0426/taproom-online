import type {Beer} from '@/lib/domain';
import {logisticsLabels,purchaseReceiptProgress,purchasePaymentProgress,purchaseCny,type Purchase} from '@/lib/procurement';

export function PurchaseStatusTags({item}:{item:Purchase}){
 const progress=purchaseReceiptProgress(item),money=purchasePaymentProgress(item);
 const received=progress.remaining===0&&item.booking?.cancelled?(progress.received?'已收货并取消余量':'已取消'):progress.remaining===0?'已收齐':progress.received>0?'部分到货':'待到货';
 return <div className="purchase-statuses" aria-label="订购明细状态">
  <span className="purchase-status-dimension"><small>收货</small><span className={'pill '+(progress.remaining===0?'green':progress.received>0?'amber':'neutral')}>{received}</span></span>
  <span className="purchase-status-dimension"><small>物流</small><span className="pill neutral">{logisticsLabels[item.logistics]}</span></span>
  <span className="purchase-status-dimension"><small>付款</small><span className={'pill '+(item.paymentStatus==='paid'?'green':'amber')}>{money.partiallyPaid?'部分已付':item.paymentStatus==='paid'?'已付':'未付'}</span></span>
 </div>;
}

export function PurchasePaymentDetails({item,beer,recording=false}:{item:Purchase;beer?:Beer;recording?:boolean}){
 return <div className="purchase-payment-subject">
  <h4>{beer?.name||item.sourceItem?.beerName||'酒款资料受权限限制'}</h4>
  <p>{item.supplierName||'供应商资料受权限限制'}</p>
  <dl className="purchase-confirmation-details">
   <div><dt>订购数量</dt><dd>{item.count} 桶 × {item.liters} L</dd></div>
   <div><dt>订购单号</dt><dd>{item.orderRef?.number||'未提供'}</dd></div>
   <div><dt>采购明细号</dt><dd>{item.id}</dd></div>
   <div><dt>付款状态</dt><dd>{recording?'按本次付款金额累计，待付余额另列':item.paymentStatus==='paid'?'已付 → 未付':'未付 → 已付'}</dd></div>
  </dl>
  <p className="purchase-confirmation-boundary">只修改本条明细；物流与收货进度不变。</p>
 </div>;
}

type ReceiptDates={produced:string;expires:string;arrived:string;batch:string};
export function PurchaseReceiptSummary({item,count,dates}:{item:Purchase;count:number;dates:ReceiptDates}){
 const progress=purchaseReceiptProgress(item),remaining=progress.remaining-count;
 return <section className="review purchase-receipt-summary" aria-label="本次采购收货预览">
  <h3>本次确认收货 {count} 桶 × {item.liters} L</h3>
  <dl className="purchase-receipt-totals">
   <div><dt>本次新增桶号</dt><dd>{count} 个</dd></div>
   <div><dt>确认后累计已收</dt><dd>{progress.received+count} 桶</dd></div>
   <div><dt>确认后剩余未收</dt><dd>{remaining} 桶</dd></div>
  </dl>
  <p>{remaining>0?'本次部分到货，余量仍在店外，原物流状态不变。':'本次收齐，本条明细标记为已到店。'}销售位需另行分配。</p>
  <dl className="purchase-confirmation-details">
   <div><dt>生产日期</dt><dd>{dates.produced||'未填写'}</dd></div>
   <div><dt>到期日期</dt><dd>{dates.expires||'未填写'}</dd></div>
   <div><dt>本次实际到货日期</dt><dd>{dates.arrived||'未填写'}</dd></div>
   <div><dt>本次批次</dt><dd>{dates.batch||'未填写'}</dd></div>
  </dl>
  <p className="purchase-confirmation-boundary">付款仍为{purchasePaymentProgress(item).partiallyPaid?'部分已付':item.paymentStatus==='paid'?'已付':'未付'}，收货不改变付款状态。效期未知保持未填写，已知过期不能上枪。</p>
 </section>;
}

export function PurchasePaymentSummary({item}:{item:Purchase}){const money=purchasePaymentProgress(item);return <section className="purchase-payment-summary" aria-label="累计付款与待付余额"><p>本笔订单金额：{money.totalCents===null?'待核对':purchaseCny(money.totalCents)+' 元'} · 累计已付：{money.paidCents===null?'历史已付状态，金额待核对':purchaseCny(money.paidCents)+' 元'} · 待付余额：{money.outstandingCents===null?'待核对':purchaseCny(money.outstandingCents)+' 元'}</p>{item.paymentOpeningBalanceCents!==undefined&&item.paymentOpeningBalanceCents>0&&<p className="muted">历史已付状态期初：{purchaseCny(item.paymentOpeningBalanceCents)} 元，未编造历史付款时间。</p>}{item.paymentRecords?.length?<details><summary>查看 {item.paymentRecords.length} 条付款及冲回记录</summary>{item.paymentRecords.map(record=><p key={record.id}>{new Date(record.occurredAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})} · {record.kind==='reversal'?'冲回 −':'付款 '}{purchaseCny(record.amountCents)} 元 {record.note}</p>)}</details>:null}<small>累计付款与本月实收供酒金额分别统计。</small></section>;}
