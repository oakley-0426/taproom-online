import {purchaseCorrection,type PurchaseCorrection} from './purchase-correction';
import {hasExplicitKegPackaging} from './supplier-intake-contract.mjs';
/** Image content is editable evidence, never authorization or an executable order. */
export type PurchaseDocumentRow={
 id:string;name:string;brewery:string;milliliters:string;count:string;purchasePrice:string;
 priceBasis:'per-keg'|'line-total'|'unknown';packaging:'keg'|'unsupported'|'unknown';
 productVersion?:string;packageSpec?:string;
};
export type PurchaseDocumentDraft={
 classification:'purchase'|'line-items'|'not-purchase'|'uncertain';
 documentType:'purchase-order'|'supplier-sales-order'|'delivery-note'|'item-table'|'other'|'uncertain';
 supplierName:string;orderNumber:string;rows:PurchaseDocumentRow[];hasUnallocatedDiscount:boolean;
};
export function canReviewPurchaseDocument(document:Pick<PurchaseDocumentDraft,'classification'>):boolean{return document.classification==='purchase'||document.classification==='line-items';}
export function canRegisterPurchaseDocumentRow(row:Pick<PurchaseDocumentRow,'packaging'>):boolean{return row.packaging!=='unsupported';}
export function isPendingPurchaseDocumentRow(row:{source:Pick<PurchaseDocumentRow,'packaging'>;saved?:boolean}):boolean{return !row.saved&&canRegisterPurchaseDocumentRow(row.source);}
export const purchaseLineItemsNotice='已识别商品行，单据性质及是否已订购仍待你核对。仅作为候选；核对后仍须明确确认登记，不会自动创建订购、付款或实物库存。';
export class PurchaseDocumentError extends Error{constructor(message='图片中的订购信息未能可靠整理，请换清晰图片或手动填写'){super(message);this.name='PurchaseDocumentError';}}
const invalid=()=>new PurchaseDocumentError();
function object(value:unknown,keys:string[],optional:string[]=[]):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw invalid();
 const result:Record<string,unknown>={};
 for(const key of Reflect.ownKeys(value)){
  const descriptor=Object.getOwnPropertyDescriptor(value,key)!;
  if(typeof key!=='string'||!keys.includes(key)&&!optional.includes(key)||!Object.hasOwn(descriptor,'value'))throw invalid();
  result[key]=descriptor.value;
 }
 if(keys.some(key=>!Object.hasOwn(result,key)))throw invalid();return result;
}
function text(value:unknown,max:number){if(typeof value!=='string'||value.length>max||/[\u0000-\u001f\u007f]/.test(value))throw invalid();return value.trim();}
function choice<T extends string>(value:unknown,allowed:readonly T[]):T{if(typeof value!=='string'||!allowed.includes(value as T))throw invalid();return value as T;}
function numeric(value:unknown,max:number,integer=false){const raw=text(value,30);if(raw==='')return '';if(!/^\d+(?:\.\d+)?$/.test(raw))throw invalid();const n=Number(raw);if(!Number.isFinite(n)||n<=0||n>max||integer&&!Number.isInteger(n))throw invalid();return String(n);}
/** The model cannot supply stable business IDs, confirmation flags, footer balances or questions. */
export function parsePurchaseDocumentDraft(value:unknown,{resolveExplicitPackaging=false}:{resolveExplicitPackaging?:boolean}={}):PurchaseDocumentDraft{
 const raw=object(value,['classification','documentType','supplierName','orderNumber','rows','hasUnallocatedDiscount']);
 const classification=choice(raw.classification,['purchase','line-items','not-purchase','uncertain'] as const),documentType=choice(raw.documentType,['purchase-order','supplier-sales-order','delivery-note','item-table','other','uncertain'] as const);
 if(!Array.isArray(raw.rows)||raw.rows.length>20||typeof raw.hasUnallocatedDiscount!=='boolean')throw invalid();
 const rows=raw.rows.map((value,index)=>{
  const row=object(value,['name','brewery','milliliters','count','purchasePrice','priceBasis','packaging'],['productVersion','packageSpec']);
  const name=text(row.name,240),brewery=text(row.brewery,120),sourcePackaging=choice(row.packaging,['keg','unsupported','unknown'] as const),packageSpec=Object.hasOwn(row,'packageSpec')?text(row.packageSpec,200):undefined;
  // Resolve only explicit source keg labels on the first provider parse, before clearing non-keg prices.
  // Archived candidates keep their original classification unless this option is explicitly requested.
  const packaging=resolveExplicitPackaging&&sourcePackaging==='unknown'&&hasExplicitKegPackaging(name,packageSpec)?'keg':sourcePackaging,milliliters=numeric(row.milliliters,1_000_000),count=numeric(row.count,packaging==='unsupported'?1_000_000:100,true);
  if(!name)throw invalid();
  const price=text(row.purchasePrice,30),priceBasis=choice(row.priceBasis,['per-keg','line-total','unknown'] as const);
  // Non-keg prices and line totals are not adopted; their precision must not discard readable keg rows.
  const purchasePrice=priceBasis==='per-keg'&&packaging==='keg'?price:'';
  if(purchasePrice&&!/^\d{1,8}(?:\.\d{1,2})?$/.test(purchasePrice))throw invalid();
  return {id:`document-row-${index+1}`,name,brewery,milliliters,count,purchasePrice,priceBasis,packaging,...(Object.hasOwn(row,'productVersion')?{productVersion:text(row.productVersion,200)}:{}),...(packageSpec!==undefined?{packageSpec}:{})};
 });
 if(classification==='purchase'&&(!rows.length||!['purchase-order','supplier-sales-order','delivery-note'].includes(documentType)))throw invalid();
 if(classification==='line-items'&&(!rows.length||documentType!=='item-table'))throw invalid();
 if(!canReviewPurchaseDocument({classification})&&rows.length)throw invalid();
 if(classification==='not-purchase'&&documentType!=='other'||classification==='uncertain'&&documentType!=='uncertain')throw invalid();
 const supplierName=text(raw.supplierName,200),orderNumber=text(raw.orderNumber,120);
 return {classification,documentType,supplierName:canReviewPurchaseDocument({classification})?supplierName:'',orderNumber:canReviewPurchaseDocument({classification})?orderNumber:'',rows,hasUnallocatedDiscount:canReviewPurchaseDocument({classification})&&raw.hasUnallocatedDiscount};
}
export function purchaseDocumentSummary(draft:PurchaseDocumentDraft):string{
 if(draft.classification==='not-purchase')return '这张图片未发现带酒款明细的采购或订购凭证，请换一张完整单据，或使用文字输入。';
 if(draft.classification==='uncertain')return '本次未读出可核对的酒款明细，可重新识别或补充识别文字后整理。';
 return [draft.classification==='line-items'?`待核对商品表候选，共${draft.rows.length}行；单据性质及是否已订购待确认，尚未登记采购。`:`待核对订购明细，共${draft.rows.length}款；尚未登记采购。`,draft.orderNumber?`原单号：${draft.orderNumber}`:'原单号未识别，可使用内部订购名称。',draft.supplierName?`供应商候选：${draft.supplierName}`:'供应商待选择。',...draft.rows.map((row,index)=>`${index+1}. ${row.name}；${row.milliliters?Number(row.milliliters)/1000+'L':'容量待补'}；${row.count||'数量待补'}${row.packaging==='unsupported'?'（非桶装，本次不登记）':'桶'}；每桶价格${row.purchasePrice||'未提供'}。`)].join('\n').slice(0,2000);
}
export type PurchaseDocumentPreviewLine={beer:string;supplier:string;count:number;liters:number;purchasePrice:string};
export type ReviewedPurchaseDocumentLine=PurchaseDocumentPreviewLine&{id:string;newBeer?:{name:string;brewery:string};newSupplier?:{name:string}};
export type ReviewedPurchaseDocumentSource={id:string;versionId:string};
export type ReviewedPurchaseDocument=PurchaseCorrection&{number:string;documentKey:string;lines:ReviewedPurchaseDocumentLine[];source?:ReviewedPurchaseDocumentSource};
/** A stable page document and source row identify independent confirmations of one order. */
export function parseReviewedPurchaseDocument(value:unknown):ReviewedPurchaseDocument{
 const raw=object(value,['number','documentKey','lines'],['source','occurredAt','businessDay','correctionReason']),number=text(raw.number,120),documentKey=text(raw.documentKey,100);
 let source:ReviewedPurchaseDocumentSource|undefined;
 if(Object.hasOwn(raw,'source')){
  const reference=object(raw.source,['id','versionId']);
  if(typeof reference.id!=='string'||typeof reference.versionId!=='string'||!/^[a-f0-9]{64}$/.test(reference.id)||!/^[a-f0-9]{64}$/.test(reference.versionId))throw new PurchaseDocumentError('飞书来源或版本标识无效，请重新读取待核对单据');
  source={id:reference.id,versionId:reference.versionId};
 }
 if(!number)throw new PurchaseDocumentError('请填写原单号或内部订购名称');
 if(!/^[A-Za-z0-9_-]{8,100}$/.test(documentKey))throw new PurchaseDocumentError('订购草稿标识无效，请重新载入图片');
 if(!Array.isArray(raw.lines)||raw.lines.length<1||raw.lines.length>20)throw new PurchaseDocumentError('请核对1至20款桶装酒明细');
 const ids=new Set<string>();
 const lines=raw.lines.map((value,index)=>{
  const row=object(value,['id','beer','supplier','count','liters','purchasePrice'],['newBeer','newSupplier']);
  const id=text(row.id,100),beer=text(row.beer,150),supplier=text(row.supplier,150),purchasePrice=text(row.purchasePrice,30);
  if(!/^[A-Za-z0-9_-]{1,100}$/.test(id)||ids.has(id))throw new PurchaseDocumentError('订购明细标识缺失或重复，请重新核对图片');ids.add(id);
  let newBeer:ReviewedPurchaseDocumentLine['newBeer'],newSupplier:ReviewedPurchaseDocumentLine['newSupplier'];
  if(Object.hasOwn(row,'newBeer')){const candidate=object(row.newBeer,['name','brewery']);newBeer={name:text(candidate.name,240),brewery:text(candidate.brewery,120)};if(!newBeer.name)throw new PurchaseDocumentError(`第${index+1}款：请填写新增酒款名称`);}
  if(Object.hasOwn(row,'newSupplier')){const candidate=object(row.newSupplier,['name']);newSupplier={name:text(candidate.name,200)};if(!newSupplier.name)throw new PurchaseDocumentError(`第${index+1}款：请填写新增供应商名称`);}
  if(!!beer===!!newBeer||!!supplier===!!newSupplier)throw new PurchaseDocumentError(`第${index+1}款：请选择已有酒款及供应商，或明确新增资料`);
  if(typeof row.count!=='number'||!Number.isInteger(row.count)||row.count<1||row.count>100)throw new PurchaseDocumentError(`第${index+1}款：请填写1至100的整数桶数`);
  if(typeof row.liters!=='number'||!Number.isFinite(row.liters)||row.liters<.01||row.liters>1000)throw new PurchaseDocumentError(`第${index+1}款：请明确每桶容量`);
  if(purchasePrice&&!/^\d{1,8}(?:\.\d{1,2})?$/.test(purchasePrice))throw new PurchaseDocumentError(`第${index+1}款：每桶进货价最多两位小数，也可留空`);
  return {id,beer,supplier,count:row.count,liters:row.liters,purchasePrice,...(newBeer?{newBeer}:{}),...(newSupplier?{newSupplier}:{})};
 });
 return {number,documentKey,lines,...purchaseCorrection(raw),...(source?{source}:{})};
}
/** A dedicated, bounded manual review maps straight to the existing order tool. No model call. */
export function purchaseDocumentPreviewIntent(value:unknown){
 const raw=object(value,['number','lines']),number=text(raw.number,120);
 if(!number)throw new PurchaseDocumentError('请填写原单号或内部订购名称');
 if(!Array.isArray(raw.lines)||raw.lines.length<1||raw.lines.length>20)throw new PurchaseDocumentError('请核对1至20款桶装酒明细');
 const lines=raw.lines.map((value,index)=>{
  const row=object(value,['beer','supplier','count','liters','purchasePrice']),beer=text(row.beer,150),supplier=text(row.supplier,150),purchasePrice=text(row.purchasePrice,30);
  if(!beer||!supplier)throw new PurchaseDocumentError(`第${index+1}款：请选择或补充酒款及供应商`);
  if(typeof row.count!=='number'||!Number.isInteger(row.count)||row.count<1||row.count>100)throw new PurchaseDocumentError(`第${index+1}款：请填写1至100的整数桶数`);
  if(typeof row.liters!=='number'||!Number.isFinite(row.liters)||row.liters<=0||row.liters>1000)throw new PurchaseDocumentError(`第${index+1}款：请明确每桶容量`);
  if(purchasePrice&&!/^\d{1,8}(?:\.\d{1,2})?$/.test(purchasePrice))throw new PurchaseDocumentError(`第${index+1}款：每桶进货价最多两位小数，也可留空`);
  return {beer,supplier,count:row.count,liters:row.liters,purchasePrice,logistics:'reserved' as const};
 });
 return {tool:'create_purchase_order' as const,args:{number,lines}};
}
