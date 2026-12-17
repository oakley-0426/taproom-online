import {can,hasAdministratorAccess,type PermissionSubject} from './permissions';
import {optionalCalendarDate,purchasePaymentProgress,type Purchase,type SettlementTerms} from './procurement';
import {arrivalPeriod,type BookingPlan} from './booking-lines';
import {lineUnitPrice,paidUnitPrice,purchaseAmountCents} from './paid-unit-price';
import type {PurchaseOrderGroup} from './purchase-orders';
import type {Store} from './domain';

export const baseEditPermissions=['purchase.view','purchase.edit','beer.view','supplier.view'] as const;
export function canEditOrderBase(user:(PermissionSubject&{templateId?:string})|null|undefined){
 return !!user&&(hasAdministratorAccess(user)||user.templateId==='manager')&&baseEditPermissions.every(key=>can(user,key));
}
export type BaseLine={purchaseId:string;beerId:string;liters:number;count:number;lineAmountCents:number|null;remove?:boolean};
export type BaseChange={orderId:string;revision:number;orderDate:string;expectedArrival:string;orderNote:string;supplierId:string;supplierVersion:number;lines:BaseLine[]};
type Supplier={supplierId:string;supplierName:string;supplierVersion:number;defaultSettlementTerms:SettlementTerms};
export class BaseEditError extends Error{constructor(message:string,public status=400){super(message);}}
const fail=(message:string):never=>{throw new BaseEditError(message);};
function exact(value:unknown,keys:string[]){
 return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k));
}
export function validateBaseChange(input:BaseChange){
 if(!exact(input,['orderId','revision','orderDate','expectedArrival','orderNote','supplierId','supplierVersion','lines'])||
   !Number.isSafeInteger(input.revision)||input.revision<0||typeof input.orderId!=='string'||!input.orderId||input.orderId.length>200||
   typeof input.supplierId!=='string'||!input.supplierId||!Number.isSafeInteger(input.supplierVersion)||input.supplierVersion<0||
   typeof input.orderNote!=='string'||input.orderNote.length>1000||typeof input.orderDate!=='string'||typeof input.expectedArrival!=='string'||
   !Array.isArray(input.lines)||!input.lines.length||input.lines.length>20)fail('请核对订单、供应商、日期、备注及明细数量。');
 try{if(!optionalCalendarDate(input.orderDate,'订购日期'))fail('请填写订购日期');if(input.expectedArrival)arrivalPeriod(input.expectedArrival);}
 catch{fail('请填写有效的订购日期和预计到货时间。');}
 const ids=new Set<string>();
 for(const row of input.lines){
  if(!exact(row,['purchaseId','beerId','liters','count','lineAmountCents','remove'])||
   typeof row.purchaseId!=='string'||typeof row.beerId!=='string'||row.remove!==undefined&&typeof row.remove!=='boolean'||
   typeof row.liters!=='number'||!Number.isFinite(row.liters)||row.liters<=0||row.liters>1000||
   !Number.isSafeInteger(row.count)||row.count<1||row.count>100||
   row.lineAmountCents!==null&&(!Number.isSafeInteger(row.lineAmountCents)||row.lineAmountCents<1||row.lineAmountCents>9999999999))fail('请核对酒款、容量、桶数及实付金额。');
  if(row.purchaseId){if(ids.has(row.purchaseId))fail('明细重复，请重新打开底单。');ids.add(row.purchaseId);}
  else if(row.remove)fail('不能移除未保存的明细。');
 }
}
export function baseLineAmount(p:Purchase){
 if(p.booking?.lineAmountCents!==undefined)return p.booking.lineAmountCents;
 if(!p.booking?.cancelled)return purchasePaymentProgress(p).totalCents;
 const unit=purchaseAmountCents(paidUnitPrice(p));
 return unit===null?null:unit*p.count;
}
function snapshot(rows:Purchase[],state:Store){
 return rows.map(p=>({purchaseId:p.id,beerId:p.beerId,beerName:state.beers.find(b=>b.id===p.beerId)?.name||p.sourceItem?.beerName||'',
  supplierId:p.supplierId,supplierName:p.supplierName,liters:p.liters,count:p.count,received:p.receiptIds.length,
  cancelled:p.booking?.cancelled||0,orderDate:p.booking?.sourceKind==='seasonal-workbook'?p.booking.orderDate:p.booking?.orderDate||p.createdAt.slice(0,10),expectedArrival:p.booking?.expectedArrival||'',
  orderNote:p.booking?.orderNote||'',lineAmountCents:baseLineAmount(p),
  paidCents:purchasePaymentProgress(p).paidCents}));
}
export type BaseSnapshot=ReturnType<typeof snapshot>;
export type BaseHistory={at:string;actorName:string;changes:{before:BaseSnapshot;after:BaseSnapshot}};
/** Mutate a private snapshot only. Stable row IDs and all financial/physical history survive corrections. */
export function correctOrderBase(state:Store,group:PurchaseOrderGroup,input:BaseChange,supplier:Supplier,
 by:string,at:string,newId:()=>string){
 validateBaseChange(input);
 const original=state.purchases.filter(p=>group.purchaseIds.includes(p.id));
 if(input.orderId!==group.id||!original.length||original.length!==group.purchaseIds.length||supplier.supplierId!==input.supplierId||
    input.lines.filter(l=>l.purchaseId).length!==original.length||!original.every(p=>input.lines.some(l=>l.purchaseId===p.id)))
  fail('底单明细不完整或混入其他订单，请重新打开。');
 const before=snapshot(original,state),updated:Purchase[]=[],changedLinks:string[]=[];
 const existingLineIds=new Set(group.lines.map(l=>l.lineId));
 let next=1;
 for(const row of input.lines){
  const found=original.find(p=>p.id===row.purchaseId);
  const unit=lineUnitPrice(row.lineAmountCents,row.count);
  if(!state.beers.some(b=>b.id===row.beerId)&&!(found?.sourceItem&&found.beerId===row.beerId))fail('请选择现有酒款。');
  if(!found){
   while(existingLineIds.has(String(next)))next++;
   const created:Purchase={id:newId(),beerId:row.beerId,...supplier,settlementTerms:supplier.defaultSettlementTerms,
    orderRef:{id:group.id,number:group.number,lineId:String(next++)},paymentStatus:'unpaid',logistics:'reserved',futures:false,liters:row.liters,count:row.count,
    purchasePrice:unit,produced:'',expires:'',arrived:'',batch:'',notes:'',receiptIds:[],createdAt:at,createdBy:by,updatedAt:at,receivedAt:null};
   state.purchases.push(created);
   updated.push(created);
  }else updated.push(found);
  const p=updated[updated.length-1],prior=p.booking,money=purchasePaymentProgress(p);
  const linked=!!p.sourceItem||p.receiptIds.length>0||p.paymentStatus==='paid'||!!p.paymentRecords?.length||!!prior?.settled;
  const relink=p.beerId!==row.beerId||p.liters!==row.liters||p.supplierId!==supplier.supplierId;
  if((p.receiptIds.length>0&&(p.beerId!==row.beerId||p.liters!==row.liters))||(linked&&row.remove))fail('此更正与已收货或已付款明细冲突，请人工处理。');
  if(found&&(relink||row.remove||row.count!==p.count))changedLinks.push(p.id);
  if(row.count<(prior?.cancelled||0)+Math.max(p.receiptIds.length,prior?.settled||0,prior?.checkedQuantity||0))fail('订购桶数不能少于已取消数量加上已收货或已结算数量。');
  if(row.lineAmountCents===null&&(money.paidCents||0)>0)fail('已有付款，请填写更正后的金额。');
  const orderRef=p.orderRef||{id:group.id,number:group.number,lineId:group.lines.find(l=>l.purchaseId===p.id)!.lineId};
  const plan:BookingPlan=prior||{orderDate:input.orderDate,orderNote:'',originalArrival:input.expectedArrival,expectedArrival:input.expectedArrival,
   labelPrice:unit,originalQuantity:p.count,cancelled:0,settled:p.paymentStatus==='paid'?p.count:0,history:[]};
  if(row.remove&&plan.cancelled<p.count){
   if(row.count!==p.count)fail('移除明细时请保留原订数量。');
   plan.history.push({kind:'cancel',quantity:p.count-plan.cancelled,reason:'编辑底单移除明细',by,at});plan.cancelled=p.count;
  }
  if(input.expectedArrival&&plan.expectedArrival&&plan.expectedArrival!==input.expectedArrival&&p.count>plan.cancelled+p.receiptIds.length){
   plan.history.push({kind:'reschedule',quantity:row.count-plan.cancelled-p.receiptIds.length,received:p.receiptIds.length,from:plan.expectedArrival,to:input.expectedArrival,by,at,reason:'更正整单预计到货时间'});
  }
  if(!p.originalSettlement&&(p.paymentStatus==='paid'||(money.paidCents||0)>0))p.originalSettlement={paidCents:money.paidCents,totalCents:money.totalCents};
  if(p.supplierId!==supplier.supplierId)p.settlementTerms=supplier.defaultSettlementTerms;
  Object.assign(p,supplier,{orderRef,beerId:row.beerId,liters:row.liters,count:row.count,purchasePrice:p.receiptIds.length?p.purchasePrice:unit,updatedAt:at});
  Object.assign(plan,{originalQuantity:row.count,orderDate:input.orderDate,orderNote:input.orderNote,expectedArrival:input.expectedArrival,
    labelPrice:unit,lineAmountCents:row.lineAmountCents});
  p.booking=plan;
  if(p.receiptIds.length&&p.count-plan.cancelled===p.receiptIds.length)p.logistics='arrived';
  else if(p.logistics==='arrived')p.logistics='reserved';
 }
 if(updated.every(p=>p.booking!.cancelled===p.count)&&original.some((_,i)=>before[i].cancelled<before[i].count))fail('请至少保留一条有效明细。');
 const after=snapshot(updated,state);
 if(JSON.stringify(before)===JSON.stringify(after))fail('底单内容没有变化。');
 return {before,after,updated,changedLinks};
}

/** The compact source editor changes one line. In particular it must not fill
 * unknown dates on imported bookings, or rewrite other suppliers and prices. */
export function correctSourceLine(state:Store,group:PurchaseOrderGroup,line:BaseLine,at:string){
 const original=state.purchases.filter(p=>group.purchaseIds.includes(p.id));
 const p=original.find(item=>item.id===line.purchaseId);
 if(!p||!p.beerId||p.beerId!==line.beerId)throw new BaseEditError('订单明细已变化，请重新打开。',409);
 const before=snapshot(original,state);
 const plan=p.booking,paid=purchasePaymentProgress(p),received=p.receiptIds.length;
 if(line.count<(plan?.cancelled||0)+Math.max(received,plan?.checkedQuantity||0,plan?.settled||0))
  fail('订购桶数不得少于已取消数量加上已收、已核对或已结算的桶数。');
 if(received&&p.liters!==line.liters)fail('已收货的酒款不能更改每桶容量。');
 if(p.sourceItem&&(p.liters!==line.liters||p.count!==line.count))fail('供应商关联单请先核对原始数量与规格。');
 if(line.lineAmountCents===null&&((paid.paidCents||0)>0||baseLineAmount(p)!==null))fail('已有进价的明细不能在此清空进价。');
 if(!plan&&line.lineAmountCents!==null&&line.lineAmountCents%line.count!==0)
  fail('历史单仅记录每桶进价，请填写能精确到分的单价。');
 const price=lineUnitPrice(line.lineAmountCents,line.count);
 if(!p.originalSettlement&&(p.paymentStatus==='paid'||(paid.paidCents||0)>0))
  p.originalSettlement={paidCents:paid.paidCents,totalCents:paid.totalCents};
 if(line.lineAmountCents!==baseLineAmount(p)||p.count!==line.count){
  p.purchasePrice=price;
  if(plan){plan.labelPrice=price;plan.lineAmountCents=line.lineAmountCents;}
 }
 p.count=line.count;p.liters=line.liters;p.updatedAt=at;
 if(plan)plan.originalQuantity=line.count;
 if(received)p.logistics=received===p.count-(plan?.cancelled||0)?'arrived':'reserved';
 const after=snapshot(original,state);
 if(JSON.stringify(before)===JSON.stringify(after))fail('底单内容没有变化。');
 return {before,after};
}
