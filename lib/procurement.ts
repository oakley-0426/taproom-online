import {paidUnitPrice,purchaseAmountCents} from './paid-unit-price';
export {purchaseAmountCents};
/** Supplier orders may await an explicit shared-master link. They are not physical kegs. */
export type PurchaseSourceItem={submissionId:string;itemId:string;libraryId:string;libraryVersion:number;beerName:string;brewery:string;packageSpec:string;productVersion:string};
export function purchaseSourceItem(value:unknown):PurchaseSourceItem|undefined{
 if(value===undefined)return undefined;
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('供应商酒款来源无效');
 const v=value as Record<string,unknown>,references=['submissionId','itemId','libraryId'],descriptions=['beerName','brewery','packageSpec','productVersion'],keys=[...references,...descriptions];
 // Match supplier-field whitespace rules without altering the source snapshot.
 // Identifiers remain single-line and reject every control character.
 if(Object.keys(v).some(key=>![...keys,'libraryVersion'].includes(key))||keys.some(key=>typeof v[key]!=='string'||(v[key] as string).length>500)||references.some(key=>/[\u0000-\u001f\u007f]/.test(v[key] as string))||descriptions.some(key=>/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v[key] as string))||!v.submissionId||!v.itemId||!(v.beerName as string).trim()||!Number.isSafeInteger(v.libraryVersion)||Number(v.libraryVersion)<0)throw Error('供应商酒款来源无效');
 return {...v} as PurchaseSourceItem;
}
export const purchaseBeerName=(purchase:Pick<Purchase,'sourceItem'>,beer?:{name:string})=>beer?.name||purchase.sourceItem?.beerName||'酒款资料受权限限制';
export type SettlementTerms = ''|'cash'|'monthly';
export type PurchaseOrderReference={id:string;number:string;lineId:string};
export function purchaseOrderReference(value:unknown):PurchaseOrderReference|undefined{
 if(value===undefined)return undefined;
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='id,lineId,number')throw Error('订购单头或明细引用无效');
 const ref=value as Record<string,unknown>;
 for(const key of ['id','number','lineId'])if(typeof ref[key]!=='string'||!ref[key].trim()||ref[key].length>(key==='number'?120:180)||/[\u0000-\u001f\u007f]/.test(ref[key]))throw Error('订购单号或明细编号无效');
 return {id:ref.id as string,number:ref.number as string,lineId:ref.lineId as string};
}
export type Purchase = {
 /** Preserve the payment basis when an owner corrects a settled order. */
 originalSettlement?:{paidCents:number|null;totalCents:number|null};
 booking?:import('./booking-lines').BookingPlan;
 sourceItem?:PurchaseSourceItem;
 orderRef?:PurchaseOrderReference;
 paymentRecords?:PurchasePaymentRecord[];paymentOpeningBalanceCents?:number;
 id:string;beerId:string;supplierId:string;supplierName:string;supplierVersion:number;
 defaultSettlementTerms:SettlementTerms;settlementTerms:SettlementTerms;paymentStatus:'unpaid'|'paid';
 logistics:'reserved'|'transit'|'arrived';futures:boolean;liters:number;count:number;purchasePrice:string;
 produced:string;expires:string;arrived:string;batch:string;notes:string;receiptIds:string[];
 createdAt:string;createdBy:string;updatedAt:string;receivedAt:string|null;
};
/** Receipt progress has one source of truth: the append-only linked physical keg IDs. */
export function purchaseReceiptProgress(item:Pick<Purchase,'count'|'receiptIds'|'booking'>){
 const ordered=item.count,received=item.receiptIds.length;
 return {ordered,received,remaining:ordered-received-(item.booking?.cancelled||0)};
}
export const settlementLabels:Record<SettlementTerms,string>={'':'未设置',cash:'现付',monthly:'月付'};
export const logisticsLabels={reserved:'预定（店外）',transit:'在途（店外）',arrived:'已到店'} as const;
export function optionalCalendarDate(value:unknown,label:string):string {
 if(value===undefined||value===null||value==='')return '';
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)throw Error(`${label}不正确`);
 return value;
}
export function checkBatchDates(produced:string,expires:string,arrived:string,today:string){
 if(produced&&arrived&&produced>arrived)throw Error('请核对：生产日期不能晚于到货日期');
 if(produced&&expires&&expires<produced)throw Error('请核对：到期日期不能早于生产日期');
 if(arrived&&arrived>today)throw Error('请核对：到货日期不能晚于今天');
 if(expires&&arrived&&expires<arrived)throw Error('请核对：到期日期不能早于到货日期');
}
export function optionalPurchasePrice(value:unknown){const price=value===undefined||value===null?'':String(value).trim();if(price&&!/^\d{1,8}(?:\.\d{1,2})?$/.test(price))throw Error('实付价须为非负金额，最多两位小数，也可留空');return price;}
export function purchaseInput(p:any,today:string){
 if(['paymentRecords','paymentOpeningBalanceCents','paidAmount','partialPayment','paymentAmount'].some(key=>Object.hasOwn(p,key)))throw Error('采购资料不接受付款字段，请通过独立分次付款入口登记');
 const liters=Number(p.liters),count=Number(p.count);
 if(!Number.isFinite(liters)||liters<=0||liters>1000||!Number.isInteger(count)||count<1||count>100)throw Error('容量须为正数，桶数为1–100整数');
 const purchasePrice=optionalPurchasePrice(p.purchasePrice);
 const produced=optionalCalendarDate(p.produced,'生产日期'),expires=optionalCalendarDate(p.expires,'到期日期'),arrived=optionalCalendarDate(p.arrived,'到货日期');
 checkBatchDates(produced,expires,arrived,today);
 if(!['','cash','monthly'].includes(p.settlementTerms))throw Error('请选择现付、月付或未设置');
 if(!['reserved','transit'].includes(p.logistics))throw Error('采购状态请选择预定或在途；已到店须明确收货');
 for(const key of ['batch','notes'])if(p[key]!==undefined&&(typeof p[key]!=='string'||p[key].length>(key==='batch'?100:1000)))throw Error('批次或备注格式错误');
 if(p.futures!==undefined&&typeof p.futures!=='boolean')throw Error('期货结算标签格式错误');
 return {liters,count,purchasePrice,produced,expires,arrived,settlementTerms:p.settlementTerms as SettlementTerms,logistics:p.logistics as 'reserved'|'transit',batch:p.batch||'',notes:p.notes||'',futures:p.futures===true};
}

export type PurchasePaymentRecord={id:string;amountCents:number;kind:'payment'|'reversal';occurredAt:string;recordedAt:string;recordedBy:string;note:string};
export const purchaseCny=(cents:number)=>`${Math.floor(Math.abs(cents)/100)}.${String(Math.abs(cents)%100).padStart(2,'0')}`;
export function purchasePaymentProgress(item:Pick<Purchase,'count'|'purchasePrice'|'paymentStatus'|'paymentRecords'|'paymentOpeningBalanceCents'|'booking'|'orderRef'|'sourceItem'>&Partial<Pick<Purchase,'createdBy'|'originalSettlement'>>){
 const plan=item.booking,active=item.count-(plan?.cancelled??0);
 // Preserve the original null total on fully cancelled, unpriced snapshot lines.
 const unit=purchaseAmountCents(active===0?item.purchasePrice:paidUnitPrice(item));
 let totalCents=unit===null?null:unit*active;
 if(plan?.lineAmountCents!==undefined)totalCents=plan.lineAmountCents===null?null:Math.round(plan.lineAmountCents*active/item.count);
 else if(plan?.checkedCents!==undefined){
  const remainingQuantity=active-(plan.checkedQuantity??0);
  totalCents=remainingQuantity===0?plan.checkedCents:unit===null?null:plan.checkedCents+unit*remainingQuantity;
 }
 const detailed=item.paymentRecords!==undefined;
 let paidCents:number|null;
 if(detailed){
  if(!Array.isArray(item.paymentRecords)||item.paymentRecords.length>1000||!Number.isSafeInteger(item.paymentOpeningBalanceCents??0)||Number(item.paymentOpeningBalanceCents??0)<0)throw Error('采购付款记录或期初状态无效');
  const ids=new Set<string>();let balance=item.paymentOpeningBalanceCents??0;
  for(const record of item.paymentRecords){
   if(!record||typeof record!=='object'||Array.isArray(record)||Object.keys(record).some(key=>!['id','amountCents','kind','occurredAt','recordedAt','recordedBy','note'].includes(key))||typeof record.id!=='string'||!/^payment-[a-f0-9-]{36}$/.test(record.id)||ids.has(record.id)||!Number.isSafeInteger(record.amountCents)||record.amountCents===0||!['payment','reversal'].includes(record.kind)||(record.kind==='payment')!==(record.amountCents>0)||typeof record.recordedBy!=='string'||!record.recordedBy.trim()||record.recordedBy.length>200||typeof record.note!=='string'||record.note.length>500||/[\u0000-\u001f\u007f]/.test(record.note)||[record.occurredAt,record.recordedAt].some(value=>typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(value)||!Number.isFinite(Date.parse(value))))throw Error('采购付款记录格式、金额或来源无效');
   ids.add(record.id);balance+=record.amountCents;if(!Number.isSafeInteger(balance)||balance<0)throw Error('采购累计付款不能为负或超过安全金额');
  }
  // A partially matched legacy ledger was validated using the plan estimate.
  // Retain that integrity check only. Never expose its estimate as a payable balance.
  let ledgerLimit=item.originalSettlement?item.originalSettlement.totalCents:totalCents;
  if(ledgerLimit===null&&plan?.checkedCents!==undefined){
   const oldUnit=purchaseAmountCents(plan.labelPrice),remaining=active-(plan.checkedQuantity??0);
   if(oldUnit!==null&&remaining>0)ledgerLimit=plan.checkedCents+oldUnit*remaining;
  }
  paidCents=balance;if(ledgerLimit===null||!Number.isSafeInteger(ledgerLimit)||paidCents>ledgerLimit)throw Error('采购累计付款超过订单金额，或订单单价待核对');
  if(ledgerLimit!==0&&item.paymentStatus!==(paidCents===ledgerLimit?'paid':'unpaid'))throw Error('采购付款状态与累计记录不一致');
 }else{if(item.paymentOpeningBalanceCents!==undefined)throw Error('采购期初付款缺少受控明细记录');paidCents=item.originalSettlement?item.originalSettlement.paidCents:item.paymentStatus==='paid'?totalCents:0;}
 return {totalCents,paidCents,outstandingCents:totalCents===null||paidCents===null?null:totalCents-paidCents,partiallyPaid:paidCents!==null&&paidCents>0&&totalCents!==null&&paidCents<totalCents,detailed,legacyPaidUnknown:!detailed&&item.paymentStatus==='paid'&&totalCents===null};
}
