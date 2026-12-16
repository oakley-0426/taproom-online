import type {Purchase} from './procurement';

type UnitPriceSource=Pick<Purchase,'count'|'purchasePrice'|'paymentStatus'|'paymentRecords'|'paymentOpeningBalanceCents'|'booking'|'orderRef'|'sourceItem'>&Partial<Pick<Purchase,'createdBy'>>;

/** Decimal strings are converted with integer arithmetic; no binary float rounding. */
export function purchaseAmountCents(value:unknown):number|null{
 if(typeof value!=='string'||!/^\d{1,8}(?:\.\d{1,2})?$/.test(value))return null;
 const [whole,fraction='']=value.split('.');const cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));return Number.isSafeInteger(cents)?cents:null;
}

export function lineUnitPrice(cents:number|null,count:number){
 return cents===null||count<1?'':(Math.round(cents/count)/100).toFixed(2);
}

// Only the confirmed order writer generated numbered lines under an order UUID.
// A seasonal reservation, supplier quote or orphaned plan is not a confirmed unit cost.
export function isOriginalBooking(p:UnitPriceSource):boolean{
 const b=p.booking,ref=p.orderRef;
 return !!(ref&&b&&/^order-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ref.id)&&
  ref.number?.trim()&&/^(?:[1-9]|1\d|20)$/.test(ref.lineId)&&!p.sourceItem&&p.createdBy!=='seasonal-workbook-import'&&
  b.sourceKind===undefined&&b.sourceHash===undefined&&b.sourceRow===undefined&&b.sourcePaymentStatus===undefined&&
  b.sourceQuotedPrice===undefined&&b.sourceArrivalRange===undefined&&Array.isArray(b.history)&&
  Number.isSafeInteger(p.count)&&p.count>0&&p.count<=100&&b.originalQuantity===p.count&&
  Number.isSafeInteger(b.cancelled)&&b.cancelled>=0&&b.cancelled<=p.count);
}

export function usesOriginalPrice(p:UnitPriceSource):boolean{
 const b=p.booking;
 if(p.purchasePrice!==''||!b||!isOriginalBooking(p))return false;
 const cents=purchaseAmountCents(b.labelPrice);
 if(cents===null||cents<=0)return false;
 // Delivery does not change cost. After payment the checked allocation must
 // substantiate the original price. A legacy "paid" marker alone is insufficient.
 if(b.checkedQuantity!==undefined||b.checkedCents!==undefined){
  const quantity=b.checkedQuantity;
  return quantity!==undefined&&Number.isSafeInteger(quantity)&&quantity>0&&quantity<=p.count-b.cancelled&&
   b.checkedCents===quantity*cents&&b.settled>=0&&b.settled<=quantity&&
   (p.paymentStatus==='unpaid'||(p.paymentStatus==='paid'&&b.settled===p.count-b.cancelled));
 }
 return p.paymentStatus==='unpaid'&&b.settled===0&&p.paymentRecords===undefined&&
  p.paymentOpeningBalanceCents===undefined&&!b.history.some(event=>event.kind==='payment');
}

// Keep the precise decimal string. Empty indicates that the price is unknown.
export function paidUnitPrice(p:UnitPriceSource):string{
 if(usesOriginalPrice(p))return p.booking!.labelPrice;
 // A historical pricing source may carry sub-cent precision. Preserve it for the
 // pricing engine. Payment and reporting still require exact integer cents.
 const raw=p.purchasePrice;
 return typeof raw==='string'&&raw.length<=2000&&/^\d{1,8}(?:\.\d+)?$/.test(raw)?raw:'';
}
