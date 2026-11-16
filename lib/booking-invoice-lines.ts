export type InvoiceAllocation={purchaseId:string;quantity:number;amountCents:number};
type PaidAllocation={purchaseId:string;settled:number;amountCents:number};
export type InvoiceLedger={orderPayment?:import('./booking-invoice').OrderPaymentSnapshot;_id:string;supplierId:string;version:number;status:string;rows:{allocations:InvoiceAllocation[]}[];payments?:{id:string;amountCents:number;allocations:PaidAllocation[];proofId:string;occurredAt?:string;at:string;by:string}[]};
export function invoiceBalances(invoice:InvoiceLedger){
 const byPurchase=new Map<string,{purchaseId:string;quantity:number;amountCents:number;settled:number;paidCents:number}>();
 if(invoice.status==='draft'||(['rejected','canceled'].includes(invoice.status)&&!invoice.payments?.length))return [...byPurchase.values()];
 for(const row of invoice.rows)for(const a of row.allocations){
   const total=byPurchase.get(a.purchaseId)||{purchaseId:a.purchaseId,quantity:0,amountCents:0,settled:0,paidCents:0};
   total.quantity+=a.quantity;total.amountCents+=a.amountCents;byPurchase.set(a.purchaseId,total);
 }
 for(const pay of invoice.payments||[])for(const a of pay.allocations){
   const total=byPurchase.get(a.purchaseId);if(!total)throw Error('付款记录与原单匹配不一致');
   total.settled+=a.settled;total.paidCents+=a.amountCents;
 }
 return [...byPurchase.values()];
}
export function invoiceTotals(invoices:InvoiceLedger[],purchaseId:string){
 let quantity=0,amountCents=0,paidCents=0;
 for(const invoice of invoices){
   const line=invoiceBalances(invoice).find(a=>a.purchaseId===purchaseId);
   if(line){quantity+=line.quantity;amountCents+=line.amountCents;paidCents+=line.paidCents;}
 }
 return {quantity,amountCents,paidCents};
}
