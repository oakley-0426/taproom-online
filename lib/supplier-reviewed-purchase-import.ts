import {analyzePurchaseImport,type PurchaseImportAnalysis} from './purchase-import';

export type SupplierReviewedPurchaseImport={
  submissionId:string;supplierName:string;documentCount:number;text:string;analysis:PurchaseImportAnalysis;
};
export function isSupplierSubmissionReference(value:unknown):value is string{
  return typeof value==='string'&&/^supplier-submission-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
}
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
function text(value:unknown,maximum:number){
  if(typeof value!=='string'||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))return '';
  // The shared parser performs NFKC normalization. Normalize before quoting so
  // a fullwidth quote cannot become a new delimiter after escaping.
  return value.normalize('NFKC').replace(/\r\n?/g,'\n').trim().slice(0,maximum);
}
const quoted=(value:string)=>'"'+value.replaceAll('"','""')+'"';
const tsv=(values:string[])=>values.map(quoted).join('\t');
function numeric(value:unknown,kind:'liters'|'count'|'price'){
  const raw=text(value,30);
  if(!raw)return '';
  if(kind==='count')return /^\d{1,3}$/.test(raw)&&Number(raw)>=1&&Number(raw)<=100?raw:'';
  if(kind==='liters')return /^\d+(?:\.\d{1,3})?$/.test(raw)&&Number(raw)>0&&Number(raw)<=1000?raw:'';
  return /^\d{1,9}(?:\.\d{1,2})?$/.test(raw)&&Number(raw)>0?raw:'';
}

/** A read-only candidate overlay. Original OCR text, source bytes and orders stay unchanged. */
export function supplierReviewedPurchaseImport(source:unknown):SupplierReviewedPurchaseImport{
  if(!record(source)||!isSupplierSubmissionReference(source._id)||!Array.isArray(source.items)||source.items.length<1||source.items.length>20)throw Error('已审核供应商明细格式无效');
  const supplierName=text(source.supplierNameSnapshot,240),documentNumber=text(source.documentNumber,120);
  if(!supplierName)throw Error('已审核供应商来源名称缺失');
  const documentCount=Array.isArray(source.documentIds)?source.documentIds.length:0;
  const notice=documentCount>1
    ?`本次供应商提交包含${documentCount}份原单。以下是整批已审核资料，未自动分配到当前原单；采用前必须逐项核对归属，不能按同名或顺序猜测关联。`
    :'以下为供应商核对后提交并经内部接受的字段候选，原图与原识别候选独立保留；仍须对照原单确认，不自动登记采购。';
  const rows=source.items.map(item=>{
    if(!record(item)||!record(item.fields))throw Error('已审核供应商明细格式无效');
    const fields=item.fields,liters=numeric(fields.liters,'liters');
    return [text(fields.beerName,240),text(fields.brewery,120),liters?liters+'L':'',numeric(fields.orderedCount,'count'),text(fields.packageSpec,200),numeric(fields.quotedPrice,'price')];
  });
  // Neutral capacity/quantity headers do not invent keg packaging. Quoted
  // price already has an explicit RMB/keg basis in the supplier form.
  const value=[tsv(['供应商：'+supplierName]),tsv(['订单号：'+documentNumber]),tsv(['说明：'+notice]),tsv(['酒名','酒厂','容量','数量','包装单位','每桶价格']),...rows.map(tsv)].join('\n');
  const analysis=analyzePurchaseImport(value),uuid=source._id.slice('supplier-submission-'.length);
  // These explicitly chosen supplier rows must not alias an unrelated original
  // OCR row (including an unsupported bottle/can row in the same image).
  analysis.rows=analysis.rows.map((row,index)=>({...row,id:`supplier-reviewed-${uuid}-${index+1}`,...(row.packaging==='unsupported'?{purchasePrice:'',warnings:[...row.warnings,'非桶装声明保留为资料，不带入每桶采购价。']}: {})}));
  return {submissionId:source._id,supplierName,documentCount,text:value,analysis};
}
