import type {Db,ClientSession} from 'mongodb';
import {SupplierIntakeError} from './supplier-intake';

/** Existing orders without this feature keep their original payment workflow. */
export async function requireOrderApprovalPaymentEntry(db:Db,purchaseIds:string[],session?:ClientSession,exceptInvoiceId?:string){
 if(!purchaseIds.length)return;
 const linked=await db.collection('booking_payment_invoices').findOne({
  orderPayment:{$exists:true},'rows.allocations.purchaseId':{$in:purchaseIds},
  ...(exceptInvoiceId?{_id:{$ne:exceptInvoiceId} as any}:{}),
 },{session,projection:{_id:1}});
 if(linked)throw new SupplierIntakeError('本订购单已建立整单付款审批，请从原订购单的审批付款入口登记实付',409);
}
