import {canReviewPurchaseDocument,purchaseLineItemsNotice,purchaseDocumentSummary,type PurchaseDocumentDraft} from './purchase-document';
import type {PurchaseImportAnalysis,PurchaseImportDraftRow} from './purchase-import';

const discountNotice='原图含未分摊的整单优惠，保留逐款单价；请对照原图核对，不自动分摊优惠。';
const quoted=(value:string)=>'"'+value.replaceAll('"','""')+'"';
const tsv=(values:string[])=>values.map(quoted).join('\t');
const key=(value:string)=>value.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');

/** Map the shared, validated image candidate directly. Text is an editable copy, never another OCR pass. */
export function purchaseDocumentImport(document:PurchaseDocumentDraft):{text:string;analysis:PurchaseImportAnalysis}{
 if(!canReviewPurchaseDocument(document)){
  const text=purchaseDocumentSummary(document);
  return {text,analysis:{rows:[],unassigned:[text]}};
 }
 const rows:PurchaseImportDraftRow[]=document.rows.map(row=>{
  const liters=row.milliliters?String(Number(row.milliliters)/1000):'',warnings:string[]=[];
  const purchasePrice=row.priceBasis==='per-keg'&&row.packaging==='keg'?row.purchasePrice:'';
  if(document.classification==='line-items')warnings.push(purchaseLineItemsNotice);
  if(row.packaging==='unsupported')warnings.push('发现瓶、罐或箱单位，本次仅支持桶装酒；请对照原图核实。');
  else if(row.packaging==='unknown')warnings.push('包装单位未明确，必须核对确为桶装酒。');
  if(!liters)warnings.push('未识别到明确的每桶容量和单位，请补充。');
  else if(Number(liters)<1)warnings.push('容量小于1L，请特别核对是否为桶装规格。');
  if(!row.count)warnings.push('订购桶数缺失或无效，须明确填写1至100的整数。');
  if(row.priceBasis==='line-total')warnings.push('此金额是行合计或总价，未自动换算为每桶单价。');
  if(!purchasePrice)warnings.push('未识别到可采用的每桶进货价，可核对后补充或留空。');
  if(document.hasUnallocatedDiscount)warnings.push(discountNotice);
  return {id:row.id,name:row.name,brewery:row.brewery,liters,count:row.count,purchasePrice,priceBasis:row.priceBasis,packaging:row.packaging,warnings,
   raw:[`酒名：${row.name}`,row.brewery?`酒厂：${row.brewery}`:'',liters?`容量：${liters}L`:'',row.count?`数量：${row.count}`:'',row.packaging==='keg'?'包装：桶':row.packaging==='unsupported'?'包装：瓶/罐/箱':'',purchasePrice?`单价：${purchasePrice}元/桶`:''].filter(Boolean).join('；')};
 });
 const names=new Map<string,number>();for(const row of rows)names.set(key(row.name),(names.get(key(row.name))||0)+1);
 for(const row of rows)if((names.get(key(row.name))||0)>1)row.warnings.push('材料中有同名条目，请核对酒厂、版本和规格，不自动合并。');
 // Quantity and capacity headers deliberately contain no keg claim. Unknown packaging must survive editing.
 const text=[tsv([`供应商：${document.supplierName}`]),tsv([`订单号：${document.orderNumber}`]),
  tsv(['说明：'+(document.classification==='line-items'?purchaseLineItemsNotice:'图片模型整理的字段候选，请对照原图人工核对。')+(document.hasUnallocatedDiscount?discountNotice:'')]),
  tsv(['酒名','酒厂','容量','数量','包装单位','单价','行合计']),
  ...rows.map(row=>tsv([row.name,row.brewery,row.liters?row.liters+'L':'',row.count,row.packaging==='keg'?'桶':row.packaging==='unsupported'?'瓶/罐/箱':'',row.purchasePrice,row.priceBasis==='line-total'?'原图行合计，未作为每桶价':'']))].join('\n');
 return {text,analysis:{rows,unassigned:[]}};
}
