export type DeliveryReferenceMetric={samples:number;independentBatches:number;excluded:number;reference:null|{min:number;max:number;method?:string}};
export type SuccessionHistoricalReference={asOf:string;all:DeliveryReferenceMetric;recent90:DeliveryReferenceMetric;selectedWindow:'all'|'recent90'|null;selectedReference:null|{min:number;max:number;method?:string}};
/** Read-only output of the same supplier delivery service used by the supplier workspace. */
export default function SuccessionDeliveryReference({purchaseId,supplierEstimate,historicalReference}:{purchaseId:string;supplierEstimate?:string;historicalReference?:SuccessionHistoricalReference}){
 return <section aria-label={'采购 '+purchaseId+' 到货周期参考'} className="succession-delivery-reference">
  <p>供应商逐批预计：{supplierEstimate||'交期待核实'}（对应批次全部到齐）</p>
  <p>历史实际运输至整批到齐 · 上海自然日{historicalReference?' · 统计截至 '+historicalReference.asOf:''}</p>
  {historicalReference?<ul>{([['all','全部历史'],['recent90','最近90天']] as const).map(([key,label])=>{const metric=historicalReference[key];return <li key={key}><strong>{label}</strong>：{metric.reference?`${metric.reference.min}～${metric.reference.max}天（初步参考）`:'样本不足，暂无初步周期参考'}；有效 {metric.samples} 条 / {metric.independentBatches} 个独立发货批次，排除／待核实 {metric.excluded} 条。</li>;})}</ul>:<p>历史实际参考暂不可用，请重新核对供应商时效记录。</p>}
  <small>各指标分别核对样本；至少5个有效独立批次才提供初步参考。历史参考与本批预计并列，不改写供应商承诺。</small>
 </section>;
}
