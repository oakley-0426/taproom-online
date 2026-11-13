import {optionalCalendarDate,purchaseAmountCents,purchasePaymentProgress,type Purchase} from './procurement';

export type BookingEvent={kind:'reschedule'|'cancel'|'payment';at:string;by:string;reason:string;quantity:number;from?:string;to?:string;received?:number;amountCents?:number;invoiceId?:string};
export type BookingPlan={
  orderDate:string;orderNote:string;originalArrival:string;expectedArrival:string;labelPrice:string;originalQuantity:number;
  sourceKind?:'seasonal-workbook';sourceHash?:string;sourceRow?:number;sourcePaymentStatus?:string;sourceQuotedPrice?:string;sourceArrivalRange?:string;
  cancelled:number;settled:number;history:BookingEvent[];checkedQuantity?:number;checkedCents?:number;
};
export function sourceMarkedPaid(booking:Pick<BookingPlan,'sourceKind'|'sourcePaymentStatus'>|undefined){
  return booking?.sourceKind==='seasonal-workbook'&&booking.sourcePaymentStatus==='已付款';
}
export function arrivalPeriod(value:unknown){
  if(typeof value==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(value))return value;
  const date=optionalCalendarDate(value,'预计到货时间');
  if(!date)throw Error('请填写预计到货月份或日期');
  return date;
}
export function newBooking(input:any,line:any):BookingPlan{
  const orderDate=optionalCalendarDate(input.orderDate,'订购日期');
  if(!orderDate||typeof input.orderNote!=='string'||input.orderNote.length>1000)throw Error('请核对订购日期与备注');
  if(purchaseAmountCents(line.labelPrice)===null||Number(line.labelPrice)<=0)throw Error('请核对每桶标签价并填写正金额');
  const expectedArrival=arrivalPeriod(line.expectedArrival);
  return {orderDate,orderNote:input.orderNote,originalArrival:expectedArrival,expectedArrival,labelPrice:line.labelPrice,
    originalQuantity:Number(line.count),cancelled:0,settled:0,history:[]};
}
/** Prior receipts retain their due period when only the undelivered balance moves. Settled units release the oldest due units first. */
export function bookingProjection(p:Purchase){
  const b=p.booking,unit=purchaseAmountCents(b?.labelPrice),money=purchasePaymentProgress(p),received=p.receiptIds.length;
  const settled=b?.settled??(p.paymentStatus==='paid'?p.count:0),cancelled=b?.cancelled??0;
  const active=p.count-cancelled,remaining=active-received,unsettled=active-settled,expectedArrival=b?.expectedArrival||'';
  const amount=(n:number)=>n===0?0:unit===null?null:n*unit;
  const calendar:{date:string;remaining:number;estimateCents:number|null}[]=[];
  let closed=settled,previousReceipts=0;
  function add(date:string,quantity:number,due:number){
    const covered=Math.min(due,closed);closed-=covered;
    if(!quantity&&due===covered)return;
    const estimate=amount(due-covered),prior=calendar.find(c=>c.date===date);
    if(prior){prior.remaining+=quantity;prior.estimateCents=prior.estimateCents===null||estimate===null?null:prior.estimateCents+estimate;}
    else calendar.push({date,remaining:quantity,estimateCents:estimate});
  }
  for(const event of b?.history||[]){
    if(event.kind==='reschedule'){
      const atChange=event.received??0;
      add(event.from||'',0,atChange-previousReceipts);
      previousReceipts=atChange;
    }
  }
  add(expectedArrival,remaining,active-previousReceipts);
  return {supplierId:p.supplierId,supplierName:p.supplierName,orderDate:b?.sourceKind==='seasonal-workbook'?b.orderDate:b?.orderDate||p.createdAt.slice(0,10),orderNote:b?.orderNote||'',
    createdAt:p.createdAt,createdBy:p.createdBy==='seasonal-workbook-import'?'季节预订表导入':p.createdBy,sourcePaidAmountUnknown:sourceMarkedPaid(b)&&money.paidCents===null,expectedArrival,originalArrival:b?.originalArrival||'',labelPrice:b?.labelPrice||'',
    ordered:p.count,received,cancelled,remaining,settled,paidCents:money.paidCents,estimateCents:amount(unsettled),
    actualBalanceCents:null as number|null,checkedAmountCents:null as number|null,approvals:[] as {id:string;status:string}[],originalEstimateCents:amount(p.count),calendar,history:b?.history||[],complete:remaining===0&&unsettled===0,planned:!!b};
}
export function amendBooking(p:Purchase,input:any,allocated:number,by:string,at:string){
  const b=p.booking;if(!b)throw Error('此明细缺少原订计划，须先核对');
  const remaining=p.count-b.cancelled-p.receiptIds.length;
  if(remaining<=0)throw Error('此明细已无待到货数量');
  if(typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>500)throw Error('请填写变更原因（最多500字）');
  const event={at,by,reason:input.reason.trim()};
  if(input.action==='reschedule'){
    const next=arrivalPeriod(input.expectedArrival);
    if(next===b.expectedArrival)throw Error('新的预计到货时间与原计划相同');
    b.history.push({...event,kind:'reschedule',quantity:remaining,received:p.receiptIds.length,from:b.expectedArrival,to:next});b.expectedArrival=next;
  }else if(input.action==='cancel'){
    const q=input.count;
    if(!Number.isSafeInteger(q)||q<1||q>remaining||q>p.count-b.cancelled-Math.max(allocated,b.settled))throw Error('取消量超过未收且未占用的桶数，请先核对付款单');
    b.cancelled+=q;
    if(p.paymentRecords){
      const paid=(p.paymentOpeningBalanceCents??0)+p.paymentRecords.reduce((sum,r)=>sum+r.amountCents,0);
      const total=purchasePaymentProgress({...p,paymentStatus:'unpaid',paymentRecords:undefined,paymentOpeningBalanceCents:undefined}).totalCents;
      p.paymentStatus=total!==null&&paid===total?'paid':'unpaid';
    }
    b.history.push({...event,kind:'cancel',quantity:q});
    if(q===remaining&&p.receiptIds.length)p.logistics='arrived';
  }else throw Error('未知订购变更');
  p.updatedAt=at;
}
