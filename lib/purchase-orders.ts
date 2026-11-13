import type {Store} from './domain';
import {bookingProjection} from './booking-lines';
export type PurchaseOrderLine=ReturnType<typeof bookingProjection>&{lineId:string;purchaseId:string;beerId:string;beerName:string;liters:number;ordered:number;received:number;purchaseCost:string};
export type PurchaseOrderGroup={id:string;number:string;source:'explicit'|'image-import'|'legacy-single';purchaseIds:string[];lines:PurchaseOrderLine[]};
export type PurchaseOrderImport={id:string;name?:string;registration?:{purchaseIds:string[]}|null;registered?:{purchaseIds:string[]}|null};
/** Only persisted references establish a common order. Similar names, costs, dates and image hashes never do. */
export function purchaseOrders(state:Pick<Store,'purchases'|'beers'>,{imports=[]}:{imports?:PurchaseOrderImport[]}={}):PurchaseOrderGroup[]{
 const imported=new Map<string,PurchaseOrderImport>();
 for(const source of imports)for(const id of (source.registration||source.registered)?.purchaseIds||[]){if(imported.has(id)&&imported.get(id)!.id!==source.id)throw Error('订购明细存在冲突的来源关联，请人工核查');imported.set(id,source);}
 const orders=new Map<string,PurchaseOrderGroup>();
 for(const purchase of state.purchases){
  const source=imported.get(purchase.id),id=purchase.orderRef?.id||(source?'order-legacy:'+((source.registration||source.registered)!.purchaseIds[0]):purchase.id),number=purchase.orderRef?.number||(source?'图片补录 · '+(source.name||source.id):'订购明细 '+purchase.id);
  const group=orders.get(id)||{id,number,source:purchase.orderRef?'explicit':source?'image-import':'legacy-single',purchaseIds:[],lines:[]};
  if(group.number!==number)throw Error('同一订购单的单头信息不一致，请人工核查');
  const lineId=purchase.orderRef?.lineId||purchase.id;
  if(group.lines.some(line=>line.lineId===lineId))throw Error('同一订购单的明细编号重复，请人工核查');
  const progress=bookingProjection(purchase);
  group.purchaseIds.push(purchase.id);group.lines.push({lineId,purchaseId:purchase.id,beerId:purchase.beerId,beerName:state.beers.find(beer=>beer.id===purchase.beerId)?.name||purchase.sourceItem?.beerName||'酒款资料受权限限制',liters:purchase.liters,...progress,purchaseCost:purchase.purchasePrice});orders.set(id,group);
 }
 return [...orders.values()];
}
