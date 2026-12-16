import {SupplierIntakeError} from './supplier-intake';

export type InvoiceAllocation = {purchaseId:string;quantity:number;amountCents:number};
export type InvoiceRow = {id:string;name:string;liters:number;quantity:number;amountCents:number;confirmAlias?:boolean;allocations:InvoiceAllocation[]};
export type InvoiceStatus = 'draft'|'matched'|'submitting'|'unknown'|'failed'|'submitted'|'approved'|'rejected'|'canceled';
export type OrderPaymentSnapshot={sourceAttachment?:{key:string;name:string;mimeType:string;sha256:string};purchaseIds?:string[];orderId:string;orderNumber:string;snapshotHash:string;paymentDate:string;settlementTerms:'cash'|'monthly';applicantId:string;applicantOpenId:string;appFingerprint:string;definitionFingerprint:string};
export type OrderPaymentAttempt={orderPayment:OrderPaymentSnapshot;rows:InvoiceRow[];status:InvoiceStatus;instanceCode?:string;requestId:string;sha256:string;name:string;mimeType:string;updatedAt:string};
export type BookingInvoice = {
  orderPayment?:OrderPaymentSnapshot;
  orderPaymentAttempts?:OrderPaymentAttempt[];
  orderPaymentMutations?:{key:string;fingerprint:string}[];
  _id:string;supplierId:string;supplierName:string;name:string;mimeType:string;sha256:string;
  rows:InvoiceRow[];version:number;status:InvoiceStatus;createdAt:string;createdBy:string;updatedAt:string;
  requestId:string;instanceCode?:string;message?:string;archiveSourceId?:string;
  payments?:import('./booking-invoice-lines').InvoiceLedger['payments'];
};
export function invoiceFail(message:string,status=400):never {throw new SupplierIntakeError(message,status);}
export function checkRows(input:unknown,complete:boolean):InvoiceRow[] {
  if (!Array.isArray(input)||input.length>100||(complete&&!input.length)) invoiceFail('请核对1至100行付款单明细');
  const ids=new Set<string>();
  const positive=(value:unknown,max:number,min:number)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=min&&value<=max;
  return input.map(row=>{
    if (!row || typeof row.id!=='string'||!row.id.trim()||row.id.length>128||ids.has(row.id)) invoiceFail('付款单行编号无效或重复');
    ids.add(row.id);
    if(typeof row.name!=='string'||row.name.length>240||(complete&&!row.name.trim())) invoiceFail('请填写付款单上的酒款名称');
    if(typeof row.liters!=='number'||!Number.isFinite(row.liters)||row.liters<0||row.liters>1000||
      !positive(row.quantity,10000,complete?1:0)||!positive(row.amountCents,10000000000,complete?1:0)) invoiceFail('请核对付款单容量、正整数桶数和行金额');
    if(!Array.isArray(row.allocations)||row.allocations.length>100) invoiceFail('每行最多分配到100条订购明细');
    let quantity=0,amount=0;
    if(row.confirmAlias!==undefined&&typeof row.confirmAlias!=='boolean')invoiceFail('别名确认标记无效');
    const purchases=new Set<string>();
    const allocations:InvoiceAllocation[]=row.allocations.map((a:InvoiceAllocation)=>{
      if(!a||typeof a.purchaseId!=='string'||!a.purchaseId||a.purchaseId.length>200||purchases.has(a.purchaseId)||
        !positive(a.quantity,10000,complete?1:0)||!positive(a.amountCents,10000000000,complete?1:0)) invoiceFail('同一单据行内请分别选择原订购明细并核对分配');
      purchases.add(a.purchaseId);quantity+=a.quantity;amount+=a.amountCents;
      return {purchaseId:a.purchaseId,quantity:a.quantity,amountCents:a.amountCents};
    });
    if(complete&&(row.quantity!==quantity||row.amountCents!==amount)) invoiceFail('各原订明细分配的桶数和金额合计必须与付款单行相等');
    return {id:row.id,name:row.name.trim(),liters:row.liters,quantity:row.quantity,amountCents:row.amountCents,...(row.confirmAlias?{confirmAlias:true}:{}),allocations};
  });
}
export function invoiceTotals(rows:InvoiceRow[]) {
  const sums=new Map<string,{quantity:number;amountCents:number}>();
  for(const row of rows) for(const a of row.allocations) {
    const sum=sums.get(a.purchaseId)??{quantity:0,amountCents:0};
    sum.quantity+=a.quantity;sum.amountCents+=a.amountCents;sums.set(a.purchaseId,sum);
  }
  return sums;
}

