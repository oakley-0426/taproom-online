import {requireOrderApprovalPaymentEntry} from './order-payment-guard';
import type {Db,ClientSession} from 'mongodb';
import type {Store} from './domain';
import {purchasePaymentProgress} from './procurement';

/** Supplier orders record positive payments through the proof-linked settlement transaction. */
export async function verifySupplierPaymentEntry(db:Db,before:Store,after:Store,session?:ClientSession){
 const increased=after.purchases.filter(item=>{
  const previous=before.purchases.find(row=>row.id===item.id);if(!previous)return false;
  const oldPaid=purchasePaymentProgress(previous).paidCents,newPaid=purchasePaymentProgress(item).paidCents;
  return newPaid!==null&&(oldPaid===null||newPaid>oldPaid);
 }).map(item=>item.id);
 if(!increased.length)return;
 await requireOrderApprovalPaymentEntry(db,increased,session);
 const linked=await db.collection('supplier_intake_submissions').findOne({realm:'supplier','items.purchaseId':{$in:increased}},{session,projection:{_id:1}});
 if(linked)throw Error('供应商订单请在付款对账页上传凭证后确认实际付款');
}
