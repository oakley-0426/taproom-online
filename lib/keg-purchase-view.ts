import type {Keg,Store} from './domain';
import {lineUnitPrice} from './paid-unit-price';
import {purchasePaymentProgress,type Purchase} from './procurement';

export function kegPurchase(s:Pick<Store,'purchases'>,k:Keg){
 return k.purchaseId?s.purchases.find(p=>p.id===k.purchaseId&&p.beerId===k.beerId&&p.liters===k.liters&&p.receiptIds.includes(k.id)):undefined;
}

export function purchaseFigures(p:Purchase){
 const plan=p.booking;
 const quote=plan?.lineAmountCents!==undefined ? lineUnitPrice(plan.lineAmountCents,p.count) : plan?.labelPrice||p.purchasePrice;
 const order=quote?'¥'+quote:'未记录';
 const pending={order,actual:'待核对',status:'待核对'};
 try{
  const {paidCents,detailed}=purchasePaymentProgress(p);
  const count=p.count-(plan?.cancelled||0);
  if(paidCents===null||count<=0)return pending;
  if(p.paymentStatus!=='paid'){
   if(paidCents===0&&!plan?.settled)return {order,actual:'尚未付款',status:'未付款'};
   return {order,actual:'待结算',status:'部分付款'};
  }
  // A legacy paid flag alone is not an allocation. Never infer settlement from the quote.
  const verified=detailed||p.originalSettlement?.paidCents!=null||
   (plan?.settled===count&&plan.checkedQuantity===count&&plan.checkedCents===paidCents);
  return {order,actual:verified?'¥'+lineUnitPrice(paidCents,count):'待核对',status:'已付清'};
 }catch{return pending;}
}
