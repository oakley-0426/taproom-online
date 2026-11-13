import {createHash} from 'node:crypto';
import {readStoreWithRelated,saveStore} from '../db/store';
import {authorizeCommit,audit,requirePermissions,type AuthorizedActor} from './authorization';
import {amendBooking} from './booking-lines';
import {invoiceTotals,type InvoiceLedger} from './booking-invoice-lines';
import {orderWritePermissions,PurchaseOrderConflict} from './purchase-orders-db';

export async function amendPurchaseOrder(user:AuthorizedActor,input:any,key:string){
 requirePermissions(user,orderWritePermissions);
 if(!key||key.length>120||!Number.isSafeInteger(input?.revision)||typeof input.purchaseId!=='string'||Object.keys(input).some(k=>!['action','reason','revision','purchaseId','expectedArrival','count'].includes(k)))throw Error('请核对订购明细和操作参数');
 const token=user.id+':booking-change:'+key,hash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
 const snapshot=await readStoreWithRelated(user.id,(db,session)=>db.collection<InvoiceLedger>('booking_payment_invoices').find({'rows.allocations.purchaseId':input.purchaseId,status:{$ne:'draft'}},{session,projection:{rows:1,status:1,payments:1}}).toArray());
 const permissions=snapshot.state.closedDays.includes(snapshot.state.businessDay)?[...orderWritePermissions,'history.write' as const]:orderWritePermissions;
 requirePermissions(user,permissions);
 const old=snapshot.state.processed.find(p=>p.key===token);
 if(old){if(old.hash!==hash)throw new PurchaseOrderConflict('同一请求不能变更内容');return {result:old.result,revision:snapshot.revision,reused:true};}
 if(input.revision!==snapshot.revision)throw new PurchaseOrderConflict('订购资料已更新，请刷新核对');
 const p=snapshot.state.purchases.find(row=>row.id===input.purchaseId);if(!p)throw Error('采购不存在');
 const totals=invoiceTotals(snapshot.related,p.id);
 amendBooking(p,input,totals.quantity,user.id,new Date().toISOString());
 const result={purchaseId:p.id,message:input.action==='cancel'?'已记录取消数量与原因':'已更新尚待到货部分的预计时间'};
 snapshot.state.processed.push({key:token,hash,result});
 const saved=await saveStore(snapshot.state,snapshot.revision,async(db,session)=>{
   await authorizeCommit(db,session,user,permissions);
   if(input.action==='cancel'){
     const invoices=await db.collection<InvoiceLedger>('booking_payment_invoices').find({'rows.allocations.purchaseId':p.id,status:{$ne:'draft'}},{session,projection:{status:1,rows:1,payments:1}}).toArray();
     if(invoiceTotals(invoices,p.id).quantity>p.count-p.booking!.cancelled)throw new PurchaseOrderConflict('付款单匹配已变化，请刷新核对');
   }
   await audit(db,session,user,'booking.'+input.action,p.id,{reason:input.reason,count:input.count,expectedArrival:input.expectedArrival});
 });
 if(!saved)throw new PurchaseOrderConflict('订购资料已更新，请刷新核对');
 return {revision:saved.revision,result};
}
