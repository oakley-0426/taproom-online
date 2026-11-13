import {dayOf,isAvailableReserve,type Store} from './domain';
import type {Purchase} from './procurement';
import {isPhysicalStock} from './inventory-display';
import {canceledLogisticCount,shipmentCount,supplierLogisticItemId} from './supplier-logistics';

export type CatalogInventoryLine={purchaseId:string;submissionId?:string;itemId?:string;ordered:number;shipped:number|null;received:number;canceled:number;outstanding:number;reservedOutside:number|null;transitOutstanding:number|null;needsReview:boolean;reason:string;basis:'supplier-shipments'|'purchase-status'|'uncertain'};
export type CatalogInventory={availableReserve:number;reservedOutside:number|null;transitOutstanding:number|null;physicalTotal:number;unopened:number;asOfDay:string;lines:CatalogInventoryLine[];needsReview:boolean};
type Source=Record<string,any>;
/** This exact purchase shares the same append-only receipt/cancellation basis
 * in the catalog and preparation views. No beer-name or aggregate inference. */
export function catalogInventoryPurchaseLine(purchase:Purchase,sources:Source[]=[]):CatalogInventoryLine{
  const received=new Set(purchase.receiptIds).size,ordered=purchase.count;
  const matches=sources.flatMap(source=>source.realm==='supplier'&&source.supplierId===purchase.supplierId?(source.items||[]).flatMap((item:any,index:number)=>item.purchaseId===purchase.id&&item.status==='confirmed'?[{source,index,itemId:supplierLogisticItemId(source,index)}]:[]):[]).filter((item,index,all)=>all.findIndex(other=>String(other.source._id)===String(item.source._id)&&other.itemId===item.itemId)===index);
  let line:CatalogInventoryLine={purchaseId:purchase.id,ordered,received,canceled:0,outstanding:Math.max(0,ordered-received),shipped:null,reservedOutside:0,transitOutstanding:0,needsReview:false,reason:'',basis:'purchase-status'};
  if(matches.length===1){
   const {source,itemId}=matches[0],shipped=shipmentCount(source,itemId),canceled=canceledLogisticCount(source,purchase.id),outstanding=Math.max(0,ordered-received-canceled);
   line={...line,submissionId:String(source._id),itemId,shipped,canceled,outstanding,basis:'supplier-shipments'};
   const preTransit=Math.max(0,shipped-received),preReserved=Math.max(0,ordered-Math.max(shipped,received));
   if(canceled>0&&outstanding>0&&preTransit>0&&preReserved>0){
    // Old shortage decisions have no shipped/unshipped allocation. Preserve that
    // uncertainty rather than silently assigning a cancellation to either side.
    line={...line,reservedOutside:null,transitOutstanding:null,needsReview:true,reason:'此明细同时有未发和已发未收数量，历史取消未指明分配；请查看原差异处理记录核对。',basis:'uncertain'};
   }else{
    line.transitOutstanding=Math.min(outstanding,Math.max(0,preTransit-canceled));
    line.reservedOutside=outstanding-line.transitOutstanding;
   }
   if(canceled>ordered-received||!Number.isSafeInteger(shipped)||shipped<0){line={...line,reservedOutside:null,transitOutstanding:null,needsReview:true,reason:'订单、发货、取消与实收数量存在差异，请按原明细核对。',basis:'uncertain'};}
   // A legacy/manual transit mark without a supplier batch remains a legitimate
   // state fallback. It never creates a fictitious shipment record or count.
   if(shipped===0&&canceled===0&&purchase.logistics==='transit'){line.basis='purchase-status';line.shipped=null;line.reservedOutside=0;line.transitOutstanding=line.outstanding;line.reason='未登记供应商发货批次，沿用采购已确认在途状态。';}
  }else if(matches.length>1){
   line={...line,reservedOutside:null,transitOutstanding:null,needsReview:true,reason:'同一采购明细存在多个来源关联，不能重复累计或猜选其一。',basis:'uncertain'};
  }else if(purchase.logistics==='reserved')line.reservedOutside=line.outstanding;
  else if(purchase.logistics==='transit')line.transitOutstanding=line.outstanding;
  else if(line.outstanding>0)line={...line,reservedOutside:null,transitOutstanding:null,needsReview:true,reason:'采购标记已到店但实收未齐，请核对原明细。',basis:'uncertain'};
 return line;
}
/** Read-only projections. A purchase contributes once even when several catalog rows reference its beer. */
export function catalogInventoryByBeer(state:Store,sources:Source[]=[],today=dayOf(new Date().toISOString())):Record<string,CatalogInventory>{
 const result:Record<string,CatalogInventory>={};
 for(const beer of state.beers){
  const kegs=state.kegs.filter(keg=>keg.beerId===beer.id),physical=kegs.filter(isPhysicalStock);
  result[beer.id]={availableReserve:kegs.filter(keg=>isAvailableReserve(keg,today)).length,reservedOutside:0,transitOutstanding:0,physicalTotal:physical.length,unopened:kegs.filter(keg=>keg.status==='ready').length,asOfDay:today,lines:[],needsReview:false};
 }
 const seen=new Set<string>();
 for(const purchase of state.purchases){
  const inventory=result[purchase.beerId];if(!inventory||seen.has(purchase.id))continue;seen.add(purchase.id);
  const line=catalogInventoryPurchaseLine(purchase,sources);
  inventory.lines.push(line);inventory.needsReview ||= line.needsReview;
  inventory.reservedOutside=inventory.reservedOutside===null||line.reservedOutside===null?null:inventory.reservedOutside+line.reservedOutside;
  inventory.transitOutstanding=inventory.transitOutstanding===null||line.transitOutstanding===null?null:inventory.transitOutstanding+line.transitOutstanding;
 }
 return result;
}
