import type {Store} from './domain';
import {bookingProjection} from './booking-lines';
import {orderDelivery} from './order-delivery';
export type PurchaseOrderLine=ReturnType<typeof bookingProjection>&{lineId:string;purchaseId:string;beerId:string;beerName:string;liters:number;ordered:number;received:number;delivery?:ReturnType<typeof orderDelivery>};
export type PurchaseOrderGroup={id:string;number:string;source:'explicit'|'image-import'|'legacy-single';purchaseIds:string[];lines:PurchaseOrderLine[]};
export type PurchaseOrderImport={id:string;name?:string;registration?:{purchaseIds:string[]}|null;registered?:{purchaseIds:string[]}|null};
export function arrivalRangeLabel(value:unknown):string{
 if(typeof value!=='string'||value.length!==15)return '';
 const match=/^(\d{4})-(0[1-9]|1[0-2])~(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
 if(!match||match[1]==='0000'||match[3]==='0000'||value.slice(0,7)>=value.slice(8))return '';
 const [,startYear,startMonth,endYear,endMonth]=match;
 const end=startYear===endYear?'':endYear+'年';
 return startYear+'年'+Number(startMonth)+'月至'+end+Number(endMonth)+'月（具体日期待定）';
}
/** Only persisted references establish a common order. Similar names, costs, dates and image hashes never do. */
export function purchaseOrders(state:Pick<Store,'purchases'|'beers'>&Partial<Pick<Store,'kegs'>>,{imports=[]}:{imports?:PurchaseOrderImport[]}={}):PurchaseOrderGroup[]{
 const kegs=new Map(state.kegs?.map(k=>[k.id,k]));
 const imported=new Map<string,PurchaseOrderImport>();
 for(const source of imports)for(const id of (source.registration||source.registered)?.purchaseIds||[]){if(imported.has(id)&&imported.get(id)!.id!==source.id)throw Error('订购明细存在冲突的来源关联，请人工核查');imported.set(id,source);}
 const orders=new Map<string,PurchaseOrderGroup>();
 for(const purchase of state.purchases){
  const source=imported.get(purchase.id),id=purchase.orderRef?.id||(source?'order-legacy:'+((source.registration||source.registered)!.purchaseIds[0]):purchase.id),number=purchase.orderRef?.number||(source?'图片补录 · '+(source.name||source.id):'订购明细 '+purchase.id);
  const group=orders.get(id)||{id,number,source:purchase.orderRef?'explicit':source?'image-import':'legacy-single',purchaseIds:[],lines:[]};
  if(group.number!==number)throw Error('同一订购单的单头信息不一致，请人工核查');
  const lineId=purchase.orderRef?.lineId||purchase.id;
  if(group.lines.some(line=>line.lineId===lineId))throw Error('同一订购单的明细编号重复，请人工核查');
  const progress={...bookingProjection(purchase),delivery:orderDelivery(purchase,kegs)};
  group.purchaseIds.push(purchase.id);group.lines.push({lineId,purchaseId:purchase.id,beerId:purchase.beerId,beerName:state.beers.find(beer=>beer.id===purchase.beerId)?.name||purchase.sourceItem?.beerName||'酒款资料受权限限制',liters:purchase.liters,...progress});orders.set(id,group);
 }
 return [...orders.values()];
}
