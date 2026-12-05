import {paidUnitPrice} from './paid-unit-price';
import type {Store} from './domain';
import type {LifecyclePlan} from './lifecycle-types';
import {lifecycleSupplierVersion,lifecycleValidity} from './lifecycle';
export type CatalogLifecycleSource={
 purchaseId:string;beerId:string;orderId?:string;orderNumber?:string;paymentStatus?:string;logistics?:string;inventory?:{id:string;status:string;batch:string;tap?:number;paused?:boolean;slot:string}[];supplierId:string;supplierName:string;orderedCount:number;receivedCount:number;purchaseCost:string;liters:number;
 planId?:string;planVersion?:number;updatedAt?:string;cupId?:string;cupName?:string;storePrice?:string;
 validity?:{purchaseCurrent:boolean;beerCurrent:boolean;cupCurrent:boolean};issue?:string;
 poster?:{archiveId:string;exportVersion:number;archivedAt:string;current:boolean;pngUrl?:string;psdUrl?:string};
};
/** Transaction/plan facts stay outside editable master columns. Never infer a
 * purchase by beer name, pick the first order, or publish a plan's price. */
export function catalogLifecycleSources(state:Store,plans:LifecyclePlan[],cups:{id:string;name:string}[],suppliers:{_id:unknown;name:string;version?:number}[]):CatalogLifecycleSource[]{
 return state.purchases.map(purchase=>{
  const supplier=suppliers.find(item=>String(item._id)===purchase.supplierId),matching=plans.filter(plan=>plan.purchaseId===purchase.id&&plan.beerId===purchase.beerId);
  const inventory=state.kegs.filter(keg=>keg.purchaseId===purchase.id&&purchase.receiptIds.includes(keg.id)).map(keg=>{const session=state.sessions.find(item=>item.kegId===keg.id&&!item.end);return {id:keg.id,status:keg.status,batch:keg.batch,slot:keg.slot,...(session?{tap:session.tap,paused:session.paused}:{} )};});
  const source:CatalogLifecycleSource={orderId:purchase.orderRef?.id,orderNumber:purchase.orderRef?.number,paymentStatus:purchase.paymentStatus,logistics:purchase.logistics,inventory,purchaseId:purchase.id,beerId:purchase.beerId,supplierId:purchase.supplierId,supplierName:supplier?.name||purchase.supplierName||'供应商资料待核对',orderedCount:purchase.count,receivedCount:purchase.receiptIds.length,purchaseCost:paidUnitPrice(purchase),liters:purchase.liters};
  if(matching.length>1)return {...source,issue:'此明细关联多个准备方案，请核对方案ID后再办理'};
  const plan=matching[0];if(!plan)return source;
  const validity=lifecycleValidity(plan,purchase,state.beers.find(beer=>beer.id===purchase.beerId),cups,lifecycleSupplierVersion(supplier)),poster=plan.poster;
  const assetUrl=(value:string|undefined)=>value&&/^\/api\/lifecycle\/assets\/[a-f0-9-]{36}$/.test(value)?value:undefined;
  return {...source,planId:plan.id,planVersion:plan.version,updatedAt:plan.updatedAt,cupId:plan.cup?.catalogCupId,cupName:plan.cup?.catalogCupName,storePrice:plan.pricing.storePrice||undefined,validity,...(poster?{poster:{archiveId:poster.archiveId,exportVersion:poster.exportVersion,archivedAt:poster.archivedAt,current:validity.purchaseCurrent&&validity.beerCurrent&&validity.cupCurrent&&poster.beerSnapshotHash===plan.beerConfirmation?.snapshotHash&&poster.pricingVersion===plan.pricingVersion,pngUrl:assetUrl(poster.assets.png?.url),psdUrl:assetUrl(poster.assets.psd?.url)}}:{})};
 });
}

export type CatalogResearchDecision={beerId:string;candidateFingerprint:string;chineseName:string;name:string;brewery:string;version:string;specification:string;sources:{label:string;url:string}[];decision:'matched'|'different'|'pending';decisionVersion:number;at:string};
