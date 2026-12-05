import type {PurchaseOrderReceipt} from './purchase-order-receipt';

type ConfirmedLine={lineAmountCents?:number|null;purchasePrice:string;count:number;liters:number};
type ApprovalInput={
  receipt:PurchaseOrderReceipt; lines:ConfirmedLine[]; paymentDate:string;
  settlementTerms:'cash'|'monthly'; file:File; orderKey:string;
};
const endpoint='/api/procurement/order-approvals';

// Only called from an explicit submit click, never when restoring a draft or mounting a page.
export async function submitConfirmedOrder({receipt,lines,paymentDate,settlementTerms,file,orderKey}:ApprovalInput){
  const {orderId,revision,purchaseIds}=receipt;
  const form=new FormData();
  for(const [key,value] of Object.entries({action:'save',orderId,revision,version:0,paymentDate,settlementTerms,confirmed:true}))form.set(key,String(value));
  form.set('file',file);
  async function post(action:'save'|'submit',body:FormData|string){
    const result=await fetch(endpoint,{method:'POST',headers:{'Idempotency-Key':orderKey+'-'+action,...(typeof body==='string'?{'Content-Type':'application/json'}:{})},body});
    const data=await result.json().catch(()=>null);
    if(!result.ok||data?.order?.id!==orderId||data.invoice?.orderPayment?.orderId!==orderId)
      throw Error(data?.message||'暂未取得审批回执，请从已保存的订购单查看进度。');
    return data;
  }
  const saved=await post('save',form);
  const {invoice,order}=saved;
  // A lost receipt or a concurrent update must not authorize a different amount or document.
  if(invoice.status!=='matched'||invoice.version!==1||!invoice.id||order.paid||
    invoice.orderPayment.paymentDate!==paymentDate||invoice.orderPayment.settlementTerms!==settlementTerms||
    !Array.isArray(order.lines)||order.lines.length!==lines.length||purchaseIds.length!==lines.length||
    lines.some((line,i)=>{
      const actual=order.lines.find((item:{purchaseId:string})=>item.purchaseId===purchaseIds[i]);
      return !actual||actual.quantity!==line.count||actual.liters!==line.liters||
        actual.amountCents!==(line.lineAmountCents??Math.round(Number(line.purchasePrice)*100)*line.count);
    })||order.totalCents!==lines.reduce((sum,line)=>sum+(line.lineAmountCents??Math.round(Number(line.purchasePrice)*100)*line.count),0))
    throw Error('原单或申请内容发生变化，已暂停提交。请查看已保存的订单。');
  if(!saved.capability?.ready||saved.blockingReasons?.length!==0)return;
  const result=await post('submit',JSON.stringify({action:'submit',orderId,id:invoice.id,version:invoice.version,confirmed:true}));
  if(result.invoice.id!==invoice.id)throw Error('审批回执与本单不符，请查看原申请进度。');
}
