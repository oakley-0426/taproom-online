import {requireOrderApprovalPaymentEntry} from './order-payment-guard';
import {orderPaymentSnapshot,assertApprovedWholeOrderPayment} from './order-payment';
import {sourceMarkedPaid} from './booking-lines';
import {randomUUID} from 'node:crypto';
import {identity,normalizeSettlementProof} from './supplier-settlement-db';
import {requestBody,bookingError} from './booking-request';
import {invoiceBalances,invoiceTotals,type InvoiceLedger} from './booking-invoice-lines';
import {readStoreWithRelated,saveStore} from '../db/store';
import {command,dayOf} from './domain';
import {authorizeCommit,audit,requirePermissions} from './authorization';
import {settlementHash} from './supplier-settlement';
import {purchaseCny,purchasePaymentProgress} from './procurement';
import {SupplierIntakeError,supplierReply} from './supplier-intake';
import type {Permission} from './permissions';
import {getDb} from '../scripts/mongo.mjs';

const permissions:Permission[]=['purchase.view','purchase.pay','supplier.view'];
const invoiceCollection='booking_payment_invoices';
export const proofCollection='booking_payment_proofs';
function fail(msg:string,status=400):never{throw new SupplierIntakeError(msg,status);}
export async function readBookingPayments(request:Request){
 try{
  const user=await identity(request,true),params=new URL(request.url).searchParams,id=params.get('id')||'';
  if(!/^[a-f0-9]{64}$/.test(id))fail('付款单编号无效');
  const proofId=params.get('proofId');
  if(proofId){
    const db=await getDb(),proof=await db.collection(proofCollection).findOne({invoiceId:id,id:proofId});if(!proof)fail('水单不存在',404);
    const fresh=await identity(request,true);if(fresh.authSessionId!==user.authSessionId)fail('登录已变化',401);
    const bytes=Buffer.from(proof.dataBase64,'base64');if(bytes.length!==proof.size||settlementHash(proof.dataBase64)!==proof.sha256)fail('水单完整性校验失败',409);
    return new Response(bytes,{headers:{'Content-Type':'image/png','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});
  }
  const snap=await readStoreWithRelated(user.id,(db,session)=>db.collection<InvoiceLedger>(invoiceCollection).findOne({_id:id},{session,projection:{supplierId:1,status:1,version:1,rows:1,payments:1,orderPayment:1}}));
  const doc=snap.related;if(!doc)fail('付款单不存在',404);
  const fresh=await identity(request,true);if(fresh.authSessionId!==user.authSessionId)fail('登录已变化',401);
  return supplierReply({revision:snap.revision,version:doc.version,payments:doc.payments||[],lines:invoiceBalances(doc).map(line=>{
    const p=snap.state.purchases.find(p=>p.id===line.purchaseId);
    return {...line,name:snap.state.beers.find(b=>b.id===p?.beerId)?.name||p?.sourceItem?.beerName||line.purchaseId,orderNumber:p?.orderRef?.number||p?.id};
  })});
 }catch(e){return bookingError(e);}
}
export async function recordBookingPayment(request:Request){
 try{
  const user=await identity(request,true),{input,key}=await requestBody(request);
  if(!/^[a-f0-9]{64}$/.test(input.id)||input.confirmed!==true||!Number.isSafeInteger(input.revision)||!Number.isSafeInteger(input.version)||!Array.isArray(input.allocations)||!input.allocations.length||input.allocations.length>100||typeof input.note!=='string'||input.note.length>300||/[\u0000-\u001f]/.test(input.note))fail('请核对水单、付款说明与逐行分配');
  const hash=settlementHash(input),token=user.id+':booking-pay:'+key;
  const snap=await readStoreWithRelated(user.id,async(db,session)=>{
    const doc=await db.collection<InvoiceLedger>(invoiceCollection).findOne({_id:input.id},{session,projection:{supplierId:1,status:1,version:1,rows:1,payments:1,orderPayment:1}});
    if(!doc)fail('付款单不存在',404);
    const ids=input.allocations.map((a:any)=>a?.purchaseId);
    const related=await db.collection<InvoiceLedger>(invoiceCollection).find({supplierId:doc.supplierId,'rows.allocations.purchaseId':{$in:ids},status:{$ne:'draft'}},{session,projection:{supplierId:1,status:1,version:1,rows:1,payments:1,orderPayment:1}}).toArray();
    return {doc,related};
  });
  const old=snap.state.processed.find(r=>r.key===token);
  if(old){if(old.hash!==hash)fail('同一付款请求不能改变内容',409);return supplierReply({...old.result,reused:true});}
  const {doc,related}=snap.related;
  if(doc.version!==input.version||snap.revision!==input.revision)fail('订单或付款单已变化，请刷新核对',409);
  const balances=invoiceBalances(doc);
  if(doc.orderPayment){
    assertApprovedWholeOrderPayment(doc,input.allocations);
    const explicit=snap.state.purchases.filter(p=>p.orderRef?.id===doc.orderPayment!.orderId);
    const order=explicit.length?explicit:snap.state.purchases.filter(p=>(doc.orderPayment!.purchaseIds||balances.map(line=>line.purchaseId)).includes(p.id));
    const check=orderPaymentSnapshot(order,new Map(snap.state.beers.map(beer=>[beer.id,beer.name])));
    if(check.snapshotHash!==doc.orderPayment.snapshotHash||check.blockers.length)fail('审批后订购内容或金额已变化，请先核对原审批',409);
  }
  await requireOrderApprovalPaymentEntry(await getDb(),input.allocations.map((a:any)=>a.purchaseId),undefined,doc.orderPayment?doc._id:undefined);
  const proof=await normalizeSettlementProof(input.proof||{},user);
  const now=new Date().toISOString(),payId='booking-pay-'+randomUUID(),allocations:{purchaseId:string;amountCents:number;settled:number;paymentRecordId:string}[]=[],seen=new Set<string>();
  let state=snap.state,total=0;
  let actualTime=now;
  if(input.occurredAt){
    if(typeof input.occurredAt!=='string'||!Number.isFinite(Date.parse(input.occurredAt)))fail('请输入有效的实际付款时间');
    actualTime=new Date(input.occurredAt).toISOString();
    if(actualTime>now||!input.note.trim())fail('补录付款时间不可晚于当前时间，并须填写补录原因');
  }
  const closed=state.closedDays.includes(state.businessDay),required:Permission[]=closed||input.occurredAt?[...permissions,'history.write']:permissions;
  requirePermissions(user,required);
  for(const a of input.allocations){
    const line=balances.find(v=>v.purchaseId===a?.purchaseId);
    if(!line||seen.has(line.purchaseId))fail('同一笔付款每条明细只能分配一次');
    seen.add(line.purchaseId);
    const amount=a.amountCents,settled=a.settled;
    if(!Number.isSafeInteger(amount)||amount<1||amount>line.amountCents-line.paidCents||!Number.isSafeInteger(settled)||settled<0||settled>line.quantity-line.settled)fail('实付或结清桶数超过本张单的剩余额度');
    if((amount===line.amountCents-line.paidCents)!==(settled===line.quantity-line.settled))fail('请核对结清桶数与本张单剩余款项；订金可填零桶');
    const p=state.purchases.find(p=>p.id===a.purchaseId);if(!p||p.supplierId!==doc.supplierId)fail('原订购行或供应商已变化',409);
    if(sourceMarkedPaid(p.booking))fail('源表已标记付款，请核对原实付凭证，不能重复登记实付',409);
    const totals=invoiceTotals(related,p.id);
    if(p.booking){
      if(totals.quantity>p.count-p.booking.cancelled)fail('匹配数量超过原订余量',409);
      const paid=p.paymentRecords?.reduce((n,r)=>n+r.amountCents,p.paymentOpeningBalanceCents??0)??0;
      p.booking.checkedQuantity=totals.quantity;p.booking.checkedCents=totals.amountCents;
      if(p.paymentRecords){
        const basis=purchasePaymentProgress({...p,paymentRecords:undefined,paymentOpeningBalanceCents:undefined,paymentStatus:'unpaid'});
        p.paymentStatus=paid===basis.totalCents?'paid':'unpaid';
      }
      p.booking.settled+=settled;
      p.booking.history.push({kind:'payment',quantity:settled,invoiceId:input.id,by:user.id,at:now,reason:input.note,amountCents:amount});
    }
    const result=command(state,'purchasePaymentRecord',{purchaseId:p.id,expectedUpdatedAt:p.updatedAt,confirmed:true,amount:purchaseCny(amount),note:input.note,...(input.occurredAt?{occurredAt:actualTime,businessDay:dayOf(actualTime),correctionReason:input.note}:{}),...(closed?{correctionReason:input.note}:{})},user,now,{bookingPayment:true});
    state=result.state;total+=amount;allocations.push({purchaseId:p.id,amountCents:amount,settled,paymentRecordId:result.result.paymentRecordId});
  }
  if(!Number.isSafeInteger(input.amountCents)||total!==input.amountCents)fail('逐行实付合计必须与已核对的付款金额相等');
  const payment={id:payId,amountCents:total,allocations,proofId:proof.id,note:input.note,occurredAt:actualTime,at:now,by:user.id},result={paymentId:payId,message:'实付及逐行结清数量已登记'};
  state.processed.push({key:token,hash,result});
  const saved=await saveStore(state,snap.revision,async(db,session)=>{
    await authorizeCommit(db,session,user,required);
    await requireOrderApprovalPaymentEntry(db,[...seen],session,doc.orderPayment?doc._id:undefined);
    const invoices=db.collection<InvoiceLedger>(invoiceCollection);
    const current=await invoices.find({supplierId:doc.supplierId,'rows.allocations.purchaseId':{$in:[...seen]},status:{$ne:'draft'}},{session,projection:{status:1,version:1}}).toArray();
    if(current.length!==related.length||current.some(d=>!related.some(r=>String(r._id)===String(d._id)&&r.version===d.version)))fail('匹配或审批已变化，请刷新核对',409);
    const updated=await invoices.updateOne({_id:doc._id,version:input.version},{$push:{payments:payment},$inc:{version:1}},{session});
    if(!updated.matchedCount)fail('本张付款单已变化，请刷新核对',409);
    await db.collection(proofCollection).insertOne({...proof,_id:proof.id as any,invoiceId:input.id,paymentId:payId},{session});
    await audit(db,session,user,'booking.payment',input.id,{paymentId:payId,amountCents:total,allocations,proofId:proof.id});
  });
  if(!saved)fail('订单已变化，请刷新核对；原请求可安全重试',409);
  return supplierReply({...result,revision:saved.revision});
 }catch(e){return bookingError(e);}
}
