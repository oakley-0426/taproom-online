import type {Beer} from './domain';
import {purchaseReceiptProgress, type Purchase} from './procurement';

export type PurchaseStage = 'all'|'pending'|'partial'|'complete';
export function purchaseStage(item:Purchase):Exclude<PurchaseStage,'all'> {
  const progress=purchaseReceiptProgress(item);
  return progress.remaining===0?'complete':progress.received>0?'partial':'pending';
}
export function filterPurchases(purchases:Purchase[],beers:Beer[],filters:{query:string;stage:PurchaseStage;payment:string;logistics:string}) {
  const query=filters.query.trim().toLocaleLowerCase();
  const names=new Map(beers.map(beer=>[beer.id,`${beer.name} ${beer.brewery}`]));
  return purchases.filter(item=>(filters.stage==='all'||purchaseStage(item)===filters.stage)
    &&(!filters.payment||item.paymentStatus===filters.payment)
    &&(!filters.logistics||item.logistics===filters.logistics)
    &&(!query||`${names.get(item.beerId)||''} ${item.supplierName} ${item.id} ${item.orderRef?.number||''}`.toLocaleLowerCase().includes(query)));
}
