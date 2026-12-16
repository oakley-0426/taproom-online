import type {Beer} from '@/lib/domain';
import type {PurchaseImportDraftRow} from '@/lib/purchase-import';
import type {SettlementTerms} from '@/lib/procurement';

export type ImportSupplier={_id:string;name:string;status:string;version?:number;settlementTerms?:SettlementTerms};
export type PurchaseImageReviewRow=PurchaseImportDraftRow&{
 selected:boolean;beerId:string;supplierId:string;supplierVersion:number;supplierDefaultTerms:SettlementTerms;
 settlementTerms:SettlementTerms;settlementOverrideConfirmed:boolean;logistics:'reserved'|'transit';
 newBeer?:{name:string;brewery:string};newSupplier?:{name:string};
};
export type PurchaseImageReviewField='rows'|'source'|'beer'|'supplier'|'liters'|'count'|'price'|'logistics'|'settlement'|'settlement-confirmation';
export type PurchaseImageReviewIssue={message:string;field:PurchaseImageReviewField;rowId?:string};
/** Carry a stable row/field location alongside the existing business validation message. */
export class PurchaseImageReviewError extends Error{
 constructor(public readonly issue:PurchaseImageReviewIssue){super(issue.message);this.name='PurchaseImageReviewError';}
}
export type PurchaseImageConfirmRow={
 sourceRowId:string;beerId:string;supplierId:string;supplierVersion:number;liters:number;count:number;purchasePrice:string;
 logistics:'reserved'|'transit';settlementTerms:SettlementTerms;settlementOverrideConfirmed:boolean;
 identityConfirmed:true;packagingConfirmed:true;priceBasisConfirmed:true;
 newBeer?:{name:string;brewery:string};newSupplier?:{name:string};
};
export function createPurchaseImageReviewRows(rows:PurchaseImportDraftRow[],supplierName='',suppliers:ImportSupplier[]=[]):PurchaseImageReviewRow[]{
 const normalize=(value:string)=>value.normalize('NFKC').replace(/\s+/g,'').toLocaleLowerCase('zh-CN');
 const matches=supplierName.trim()?suppliers.filter(supplier=>supplier.status==='active'&&normalize(supplier.name)===normalize(supplierName)):[];
 const supplier=matches.length===1?matches[0]:undefined;
 return rows.map(row=>selectPurchaseImageSupplier({...row,selected:row.packaging!=='unsupported',beerId:'',supplierId:'',supplierVersion:0,supplierDefaultTerms:'',
  purchasePrice:row.priceBasis==='per-keg'?row.purchasePrice:'',settlementTerms:'',settlementOverrideConfirmed:false,logistics:'reserved'},supplier));
}
export function selectPurchaseImageSupplier(row:PurchaseImageReviewRow,supplier:ImportSupplier|undefined):PurchaseImageReviewRow{
 return {...row,newSupplier:undefined,supplierId:supplier?._id||'',supplierVersion:supplier?.version||0,supplierDefaultTerms:supplier?.settlementTerms||'',
  settlementTerms:supplier?.settlementTerms||'',settlementOverrideConfirmed:false};
}
export function selectPurchaseImageBeer(row:PurchaseImageReviewRow,beerId:string):PurchaseImageReviewRow{return {...row,beerId,newBeer:undefined};}
export function newPurchaseImageBeer(row:PurchaseImageReviewRow):PurchaseImageReviewRow{return {...row,beerId:'',newBeer:{name:row.name,brewery:row.brewery}};}
export function newPurchaseImageSupplier(row:PurchaseImageReviewRow,name:string):PurchaseImageReviewRow{return {...selectPurchaseImageSupplier(row,undefined),newSupplier:{name}};}
/** The review records only explicit choices; missing prices remain empty, and line totals are never reused as keg prices. */
export function preparePurchaseImageRows(rows:PurchaseImageReviewRow[],beers:Beer[],suppliers:ImportSupplier[],permissions:{canCreateBeer?:boolean;canCreateSupplier?:boolean}={}):PurchaseImageConfirmRow[]{
 const selected=rows.filter(row=>row.selected);
 if(!selected.length||selected.length>20)throw new PurchaseImageReviewError({message:'请选择 1～20 款桶装酒登记采购。',field:'rows'});
 const ids=new Set<string>();
 return selected.map(row=>{
  const prefix=`第 ${rows.indexOf(row)+1} 款：`,fail=(field:PurchaseImageReviewField,message:string):never=>{throw new PurchaseImageReviewError({message:prefix+message,field,rowId:row.id});},supplier=suppliers.find(item=>item._id===row.supplierId&&item.status==='active');
  if(!row.id||row.id.length>80||ids.has(row.id))fail('rows','明细来源无效，请重新核对。');ids.add(row.id);
  if(row.packaging==='unsupported')fail('rows','瓶装、罐装或箱装明细暂不支持，请忽略此行。');
  if(row.newBeer){
   if(row.beerId)fail('beer','请明确选择已有酒款或新增酒款。');
   if(!permissions.canCreateBeer)fail('beer','没有新增酒款权限，请选择已有酒款或联系管理员。');
   if(!row.newBeer.name.trim()||row.newBeer.name.trim().length>240||row.newBeer.brewery.trim().length>120)fail('beer','请核对新增酒款名称与酒厂。');
  }else if(!row.beerId||!beers.some(beer=>beer.id===row.beerId))fail('beer','请选择已有酒款并确认具体酒款和版本。');
  if(row.newSupplier){
   if(row.supplierId)fail('supplier','请明确选择已有供应商或新增供应商。');
   if(!permissions.canCreateSupplier)fail('supplier','没有新增供应商权限，请选择已有供应商或联系管理员。');
   if(!row.newSupplier.name.trim()||row.newSupplier.name.trim().length>200)fail('supplier','请填写新增供应商名称。');
   if(row.supplierVersion!==0||row.supplierDefaultTerms!=='')fail('supplier','新增供应商的默认结算须保持未设置，请重新选择新增。');
  }else{
   if(!supplier)fail('supplier','请选择有效供应商。');
   if((supplier?.version||0)!==row.supplierVersion||(supplier?.settlementTerms||'')!==row.supplierDefaultTerms)fail('supplier','供应商资料已变化，请重新选择并核对结算方式。');
  }
  const liters=Number(row.liters),count=Number(row.count),purchasePrice=row.purchasePrice.trim();
  if(!row.liters.trim()||!Number.isFinite(liters)||liters<=0||liters>1000)fail('liters','请核对桶装包装及每桶容量（大于 0 且不超过 1000 L）。');
  if(!row.count.trim()||!Number.isInteger(count)||count<1||count>100)fail('count','请填写 1～100 的整数桶数。');
  if(purchasePrice&&!/^\d{1,8}(?:\.\d{1,2})?$/.test(purchasePrice))fail('price','每桶实付价最多两位小数，也可留空。');
  if(!['reserved','transit'].includes(row.logistics))fail('logistics','请选择预定或在途。');
  if(!['','cash','monthly'].includes(row.settlementTerms))fail('settlement','请选择有效结算方式。');
  if(row.settlementTerms!==row.supplierDefaultTerms&&!row.settlementOverrideConfirmed)fail('settlement-confirmation','本笔结算方式与供应商默认不同，请明确确认。');
  return {sourceRowId:row.id,beerId:row.beerId,supplierId:row.supplierId,supplierVersion:row.supplierVersion,liters,count,purchasePrice,
   logistics:row.logistics,settlementTerms:row.settlementTerms,settlementOverrideConfirmed:row.settlementOverrideConfirmed,
   // The final save confirms the identity, keg quantities and unit prices displayed in this preview.
   identityConfirmed:true,packagingConfirmed:true,priceBasisConfirmed:true,
   ...(row.newBeer?{newBeer:{name:row.newBeer.name.trim(),brewery:row.newBeer.brewery.trim()}}:{}),...(row.newSupplier?{newSupplier:{name:row.newSupplier.name.trim()}}:{})};
 });
}
