'use client';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {canRegisterPurchaseDocumentRow,canReviewPurchaseDocument,isPendingPurchaseDocumentRow,purchaseLineItemsNotice,type PurchaseDocumentDraft,type PurchaseDocumentRow} from '@/lib/purchase-document';
import SearchableMasterSelect from './searchable-master-select';
import PurchaseCorrectionFields,{purchaseCorrectionIssue,correctionPayload,type PurchaseCorrectionDraft} from './purchase-correction';
import type {PurchaseCorrection} from '@/lib/purchase-correction';
import './purchase-document-review.css';

export type PurchaseDocumentOptions={beers:{id:string;name:string;brewery:string}[];suppliers:{id:string;name:string}[];canCreateBeer?:boolean;canCreateSupplier?:boolean;canCorrect?:boolean;businessDay?:string;closedDays?:string[]};
type ReviewRow={source:PurchaseDocumentRow;name:string;brewery:string;beer:string;supplier:string;supplierName:string;newBeer:boolean;newSupplier:boolean;liters:string;count:string;purchasePrice:string;packagingConfirmed:boolean;saved?:boolean};
export type PurchaseDocumentReviewState=PurchaseCorrectionDraft&{document:PurchaseDocumentDraft;documentKey:string;number:string;rows:ReviewRow[]};
export type PurchaseDocumentPreviewInput=PurchaseCorrection&{documentKey:string;number:string;lines:{id:string;beer:string;supplier:string;newBeer?:{name:string;brewery:string};newSupplier?:{name:string};count:number;liters:number;purchasePrice:string}[]};
const normalize=(value:string)=>value.normalize('NFKC').replace(/\s+/g,'').toLocaleLowerCase('zh-CN');
const supplierMatches=(options:PurchaseDocumentOptions,value:string)=>options.suppliers.filter(row=>normalize(row.name)===normalize(value));
function beerMatches(options:PurchaseDocumentOptions,name:string,brewery='',milliliters=''){
 const names=[name],suffix=name.match(/^(.*?)(\d+(?:\.\d+)?)\s*(mL|L|毫升|升)\s*$/i);
 if(suffix&&suffix[1].trim()&&milliliters&&Number(suffix[2])*(/^(?:ml|毫升)$/i.test(suffix[3])?1:1000)===Number(milliliters))names.push(suffix[1].trim());
 const keys=names.map(normalize);
 return options.beers.filter(beer=>(!brewery||normalize(beer.brewery)===normalize(brewery))&&[beer.name,beer.brewery+beer.name,beer.brewery+'·'+beer.name].some(value=>keys.includes(normalize(value))));
}
export function createPurchaseDocumentReview(document:PurchaseDocumentDraft,options:PurchaseDocumentOptions):PurchaseDocumentReviewState{
 const suppliers=supplierMatches(options,document.supplierName);
 return {document,documentKey:crypto.randomUUID(),number:document.orderNumber||'图片订购',rows:document.rows.map(source=>{
  const beers=beerMatches(options,source.name,source.brewery,source.milliliters);
  return {source,name:source.name,brewery:source.brewery,beer:beers.length===1?beers[0].id:'',supplier:suppliers.length===1?suppliers[0].id:'',supplierName:document.supplierName,newBeer:beers.length===0&&!!source.name.trim(),newSupplier:suppliers.length===0&&!!document.supplierName.trim(),liters:source.milliliters&&Number.isFinite(Number(source.milliliters))?String(Number(source.milliliters)/1000):'',count:source.count,purchasePrice:source.priceBasis==='per-keg'&&source.packaging==='keg'?source.purchasePrice:'',packagingConfirmed:source.packaging==='keg'};
 })};
}
export function preparePurchaseDocumentPreview(review:PurchaseDocumentReviewState,options:PurchaseDocumentOptions,rowId?:string):PurchaseDocumentPreviewInput{
 if(!canReviewPurchaseDocument(review.document))throw Error('请更换包含桶装酒订购明细的图片。');
 if(!review.number.trim()||review.number.length>120)throw Error('请填写订购单号或内部识别名。');
 const rows=review.rows.filter(row=>rowId?!row.saved&&row.source.id===rowId:isPendingPurchaseDocumentRow(row));
 if(!rows.length||rows.length>20)throw Error('请保留1～20款尚未登记的桶装酒明细。');
 if(options.businessDay){const issue=purchaseCorrectionIssue({businessDay:options.businessDay,closedDays:options.closedDays||[]},review,!!options.canCorrect);if(issue)throw Error(issue);}
 return {...correctionPayload(review),documentKey:review.documentKey,number:review.number.trim(),lines:rows.map(row=>{
  const prefix=`第${review.document.rows.findIndex(source=>source.id===row.source.id)+1}款：`;
  if(row.source.packaging==='unsupported')throw Error(prefix+'瓶装、罐装或箱装暂不支持，请移除此行。');
  if(row.source.packaging==='unknown'&&!row.packagingConfirmed)throw Error(prefix+'图片未说明包装单位，请先核对为桶装。');
  if(row.newBeer){if(!options.canCreateBeer)throw Error(prefix+'没有新增酒款权限，请选择已有酒款或联系管理员。');if(!row.name.trim()||row.name.trim().length>240||row.brewery.trim().length>120)throw Error(prefix+'请核对新增酒款名称与酒厂。');}
  else if(!options.beers.some(beer=>beer.id===row.beer))throw Error(prefix+'请选择已有酒款，核对完整酒名与版本，或新增酒款。');
  if(row.newSupplier){if(!options.canCreateSupplier)throw Error(prefix+'没有新增供应商权限，请选择已有供应商或联系管理员。');if(!row.supplierName.trim()||row.supplierName.trim().length>200)throw Error(prefix+'请填写新增供应商名称。');}
  else if(!options.suppliers.some(supplier=>supplier.id===row.supplier))throw Error(prefix+'请选择已有供应商，或新增供应商。');
  const count=Number(row.count),liters=Number(row.liters),purchasePrice=row.purchasePrice.trim();
  if(!row.count.trim()||!Number.isInteger(count)||count<1||count>100)throw Error(prefix+'请填写1～100的整数桶数。');
  if(!row.liters.trim()||!Number.isFinite(liters)||liters<.01||liters>1000)throw Error(prefix+'请填写有效的每桶容量（L）。');
  if(purchasePrice&&!/^\d{1,8}(?:\.\d{1,2})?$/.test(purchasePrice))throw Error(prefix+'每桶价格最多两位小数，也可留空。');
  return {id:row.source.id,beer:row.newBeer?'':row.beer,supplier:row.newSupplier?'':row.supplier,...(row.newBeer?{newBeer:{name:row.name.trim(),brewery:row.brewery.trim()}}:{}),...(row.newSupplier?{newSupplier:{name:row.supplierName.trim()}}:{}),count,liters,purchasePrice};
 })};
}


export default function PurchaseDocumentReview({review,options,disabled,onChange,onPreview,onDismiss,onRefresh,pendingRowIds=[],onConfirm}:{review:PurchaseDocumentReviewState;options:PurchaseDocumentOptions;disabled:boolean;onChange:(review:PurchaseDocumentReviewState)=>void;onPreview:(rowId?:string)=>void;onDismiss?:()=>void;onRefresh:()=>void;pendingRowIds?:string[];onConfirm?:()=>void}){
 const {document}=review;
 if(!canReviewPurchaseDocument(document))return <section className="purchase-document-review" aria-label="图片分类结果"><h3>{document.classification==='uncertain'?'暂未确定图片类型':'这张图片不是桶装酒订购明细'}</h3><p>请选择包含酒款名称、每桶容量和数量的订购单、供货方销货单或送货单图片。</p>{onDismiss&&<Button type="button" variant="outline" disabled={disabled} onClick={onDismiss}>清除结果并换图</Button>}</section>;
 const update=(index:number,patch:Partial<ReviewRow>)=>onChange({...review,rows:review.rows.map((row,position)=>position===index?{...row,...patch}:row)}),remaining=review.rows.filter(isPendingPurchaseDocumentRow).length,saved=review.rows.filter(row=>row.saved&&canRegisterPurchaseDocumentRow(row.source)).length;
 return <section className="purchase-document-review" aria-label="订购图片明细核对"><header><h3>{document.classification==='line-items'?'核对图片商品候选':'核对订购图片明细'}</h3><p>逐款核对，可单独确认一款，也可一次确认剩余明细。未匹配的资料将随订购确认一起新增。</p></header>
  {document.classification==='line-items'&&<p role="status" className="purchase-document-note">{purchaseLineItemsNotice}</p>}
  <label>订购单号 / 内部识别名<Input aria-label="图片订购单号" value={review.number} maxLength={120} disabled={disabled||review.rows.some(row=>row.saved)} onChange={event=>onChange({...review,number:event.target.value})}/></label>
  {document.supplierName&&<p className="purchase-document-source">原图供货方：{document.supplierName}</p>}
  {document.hasUnallocatedDiscount&&<p className="purchase-document-note">原图含未分摊的整单优惠。下方保留原图逐款单价；如需按折后成本测价，请核对后修改各款价格或暂留空。系统不会自动分摊优惠或登记欠款。</p>}
  {options.businessDay&&<PurchaseCorrectionFields state={{businessDay:options.businessDay,closedDays:options.closedDays||[]}} value={review} allowed={!!options.canCorrect} disabled={disabled} onChange={value=>onChange({...review,...value})}/>}
  <div className="purchase-document-rows">{review.rows.map((row,index)=>{const number=review.document.rows.findIndex(source=>source.id===row.source.id)+1,locked=disabled||!!row.saved;return <article key={row.source.id} aria-label={`图片订购第${number}款`} className={row.saved?'purchase-document-saved':''}><div className="purchase-document-row-heading"><strong>第 {number} 款</strong>{row.saved?<span role="status">已登记</span>:<Button type="button" variant="ghost" disabled={disabled} onClick={()=>onChange({...review,rows:review.rows.filter((_,position)=>position!==index)})}>移除此款</Button>}</div>
   <p className="purchase-document-source">原图完整酒名：{row.source.name||'未识别清楚'}</p>
   <div className="purchase-document-fields"><label>酒款名称<Input aria-label={`第${number}款酒款名称`} value={row.name} maxLength={240} disabled={locked} onChange={event=>{const matches=beerMatches(options,event.target.value,row.brewery,row.source.milliliters);update(index,{name:event.target.value,beer:matches.length===1?matches[0].id:'',newBeer:matches.length===0&&!!event.target.value.trim()});}}/></label>
   <div className="purchase-document-field"><span>匹配酒款 / 新增</span><SearchableMasterSelect label={`第${number}款已有酒款`} value={row.beer} pendingDraft={row.newBeer?{label:'新增酒款',name:row.name}:undefined} placeholder={row.newBeer?`待新增：${row.name||'请填写酒款名称'}`:'请选择已有酒款与版本'} options={options.beers.map(beer=>({id:beer.id,label:[beer.brewery,beer.name].filter(Boolean).join(' · ')}))} disabled={locked} canCreate={!!options.canCreateBeer} createLabel="新增酒款" onSelect={beer=>update(index,{beer,newBeer:false})} onCreate={()=>update(index,{beer:'',newBeer:true})}/>{row.newBeer&&<label className="purchase-master-detail">酒厂（选填）<Input aria-label={`第${number}款酒厂`} value={row.brewery} maxLength={120} disabled={locked} placeholder="未识别可留空，之后补充" onChange={event=>update(index,{brewery:event.target.value})}/></label>}</div>
   <label>每桶容量 L<Input aria-label={`第${number}款容量L`} value={row.liters} inputMode="decimal" disabled={locked} onChange={event=>update(index,{liters:event.target.value})}/></label>
   <label>订购桶数<Input aria-label={`第${number}款桶数`} value={row.count} inputMode="numeric" disabled={locked} onChange={event=>update(index,{count:event.target.value})}/></label>
   <label>每桶价格 元（选填）<Input aria-label={`第${number}款每桶价格`} value={row.purchasePrice} inputMode="decimal" placeholder="未识别到可留空" disabled={locked} onChange={event=>update(index,{purchasePrice:event.target.value})}/></label>
   <div className="purchase-document-field"><span>供应商</span><SearchableMasterSelect label={`第${number}款供应商`} value={row.supplier} placeholder={row.newSupplier?`待新增：${row.supplierName||'请填写供应商名称'}`:'请选择已有供应商'} options={options.suppliers.map(supplier=>({id:supplier.id,label:supplier.name}))} disabled={locked} canCreate={!!options.canCreateSupplier} createLabel="新增供应商" onSelect={supplier=>update(index,{supplier,newSupplier:false})} onCreate={()=>update(index,{supplier:'',newSupplier:true})}/>{row.newSupplier&&<label className="purchase-master-detail">新增供应商名称<Input aria-label={`第${number}款新增供应商名称`} value={row.supplierName} maxLength={200} disabled={locked} onChange={event=>update(index,{supplierName:event.target.value})}/></label>}</div></div>
   {!row.saved&&row.newBeer&&<p className="purchase-document-note">{options.canCreateBeer?'确认时将按上方名称和酒厂新增酒款，其他未提供资料留待补充。':'当前账号没有新增酒款权限，请选择已有酒款或联系管理员。'}</p>}
   {!row.saved&&row.newSupplier&&<p className="purchase-document-note">{options.canCreateSupplier?'确认时将新增供应商；未提供的联系方式和结算设置留空。':'当前账号没有新增供应商权限，请选择已有供应商或联系管理员。'}</p>}
   {!row.saved&&!row.beer&&!row.newBeer&&<p className="purchase-document-note">请搜索并选择准确酒款与版本，或选择新增酒款。</p>}
   {row.source.packaging==='unsupported'&&<p role="status" className="purchase-document-note">此行可能为瓶、罐或箱装，已默认排除，本次不能登记；原行保留供核对。</p>}
   {row.source.packaging==='unknown'&&<label className="checkline purchase-document-packaging"><input type="checkbox" checked={row.packagingConfirmed} disabled={locked} onChange={event=>update(index,{packagingConfirmed:event.target.checked})}/>{`第${number}款：已核对为桶装`}</label>}
   {row.source.priceBasis!=='per-keg'&&<p className="purchase-document-note">未识别到明确的每桶单价，已留空，可对照原图补充。</p>}
   {!row.saved&&<div className="purchase-document-row-actions">{pendingRowIds.length===1&&pendingRowIds[0]===row.source.id&&onConfirm?<Button type="button" disabled={disabled} onClick={onConfirm}>{`确认登记第${number}款`}</Button>:<Button type="button" variant="outline" disabled={disabled||row.source.packaging==='unsupported'} onClick={()=>onPreview(row.source.id)}>核对并确认此款</Button>}</div>}
  </article>;})}</div>
  <p className="purchase-document-note">将登记为预定、未记录付款的店外订购。确认前不保存资料或订购，也不会增加实物库存。{review.rows.some(row=>row.saved)?`已登记 ${saved} 款，待登记 ${remaining} 款。`:''}</p>
  <div className="tc-media-actions"><Button type="button" variant="outline" disabled={disabled} onClick={onRefresh}>刷新酒款与供应商</Button><Button type="button" disabled={disabled||!remaining} onClick={()=>onPreview()}>核对订购明细</Button>{onDismiss&&<Button type="button" variant="outline" disabled={disabled} onClick={onDismiss}>清除结果并换图</Button>}</div>
 </section>;
}
