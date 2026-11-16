import {createHash} from 'node:crypto';
import {purchaseAmountCents,purchasePaymentProgress,type Purchase} from './procurement';
import {sourceMarkedPaid} from './booking-lines';
import {invoiceBalances,type InvoiceLedger} from './booking-invoice-lines';
import {invoiceFail,type InvoiceRow} from './booking-invoice';

export const orderPaymentId=(orderId:string)=>createHash('sha256').update(JSON.stringify(['order-payment-v1',orderId])).digest('hex');
export function orderPaymentSnapshot(purchases:Purchase[],names:Map<string,string>){
 const blockers:string[]=[];
 const suppliers=new Set(purchases.map(p=>p.supplierId));
 if(suppliers.size!==1)blockers.push('整单付款只支持一家供应商，请先核对订购单供货主体');
 let totalCents=0,paid=true;
 const rows:InvoiceRow[]=[],lines:{purchaseId:string;name:string;quantity:number;liters:number;amountCents:number|null}[]=[];
 const fingerprint=purchases.map(p=>{
  const quantity=p.count-(p.booking?.cancelled||0),name=names.get(p.beerId)||p.sourceItem?.beerName||'待关联酒款';
  if(quantity>0&&(!p.beerId||!names.has(p.beerId)))blockers.push('请先完成全部酒款的创建或关联');
  const money=purchasePaymentProgress(p),unit=purchaseAmountCents(p.purchasePrice);
  if(sourceMarkedPaid(p.booking)||money.paidCents===null||money.paidCents>0)blockers.push(money.paidCents!==null&&money.outstandingCents===0?'订购单已有付款记录，不能重复申请':'订购单已有付款或付款金额待核对，本入口仅支持整单一次付清');
  if(money.outstandingCents!==0)paid=false;
  const amount=quantity===0?0:unit===null?null:unit*quantity;
  if(quantity<0)blockers.push('订购单取消数量无效，请先核对');
  if(quantity>0&&(amount===null||!Number.isSafeInteger(amount)||amount<=0||money.totalCents!==amount))blockers.push('请先核对整单每款酒的单价、数量及应付金额');
  lines.push({purchaseId:p.id,name,quantity,liters:p.liters,amountCents:amount});
  if(amount!==null&&amount>0&&quantity>0){totalCents+=amount;rows.push({id:p.id,name,liters:p.liters,quantity,amountCents:amount,allocations:[{purchaseId:p.id,quantity,amountCents:amount}]});}
  return {id:p.id,order:p.orderRef,supplierId:p.supplierId,beerId:p.beerId,name,liters:p.liters,quantity,price:p.purchasePrice,terms:p.settlementTerms,total:money.totalCents,paid:money.paidCents};
 }).sort((a,b)=>a.id.localeCompare(b.id));
 if(!Number.isSafeInteger(totalCents)||totalCents<1||totalCents>10000000000)blockers.push('整单付款金额无效或超过支持范围');
 const terms=new Set(purchases.map(p=>p.settlementTerms));
 return {rows,lines,totalCents,paid,settlementTerms:terms.size===1?[...terms][0]:'',blockers:[...new Set(blockers)],snapshotHash:createHash('sha256').update(JSON.stringify(fingerprint)).digest('hex')};
}
export function assertOrderPaymentDate(value:unknown):asserts value is string{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)invoiceFail('请选择有效的支付日期');
}

export function assertApprovedWholeOrderPayment(doc:InvoiceLedger,allocations:unknown){
 if(!doc.orderPayment)return;
 if(doc.status!=='approved')invoiceFail('请先完成本订购单的飞书付款审批，再登记实际付款',409);
 if(doc.payments?.length)invoiceFail('本订购单已登记实付，不能重复付款',409);
 const balances=invoiceBalances(doc);
 if(!Array.isArray(allocations)||allocations.length!==balances.length||balances.some(line=>!allocations.some(a=>a?.purchaseId===line.purchaseId&&a.amountCents===line.amountCents-line.paidCents&&a.settled===line.quantity-line.settled)))invoiceFail('本订购单须按已批准金额整单一次付清，不支持拆分登记',409);
}
