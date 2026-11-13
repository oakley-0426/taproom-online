import {createHash} from 'node:crypto';
import {purchasePaymentProgress,type Purchase} from './procurement';
import {supplierLogisticItemId} from './supplier-logistics';

/** Notifications are a projection of committed confirmation history, not a second order state. */
export function supplierOrderConfirmationNotifications(source:any){
 const confirmed=new Map<string,any>((source.items||[]).flatMap((item:any,index:number)=>item.status==='confirmed'&&item.purchaseId?[[supplierLogisticItemId(source,index),item]]:[]));
 const history=(source.reviewHistory||[]).filter((entry:any)=>entry.decision==='confirm_order'&&Array.isArray(entry.linked));
 const events=history.length?history:[{linked:[...confirmed].map(([id,item])=>({id,purchaseId:item.purchaseId})),at:source.createdAt}];
 const result=new Map<string,{id:string;submissionId:string;message:string;at:string;itemIds:string[]}>();
 for(const event of events){
  const links=(event.linked||[]).filter((link:any)=>confirmed.get(link.id)?.purchaseId===link.purchaseId),itemIds=[...new Set<string>(links.map((link:any)=>link.id))].sort();
  if(!itemIds.length)continue;
  const identity=JSON.stringify([String(source._id),links.map((link:any)=>[link.id,link.purchaseId]).sort((a:any,b:any)=>a[0].localeCompare(b[0]))]);
  const id='supplier-order-confirmed-'+createHash('sha256').update(identity).digest('hex'),date=new Date(event.at||source.createdAt);
  result.set(id,{id,submissionId:String(source._id),message:`门店已确认 ${itemIds.length} 款订购，可按实际数量登记发货`,at:Number.isFinite(date.getTime())?date.toISOString():'',itemIds});
 }
 return [...result.values()];
}

/** Read the same original purchase payment facts used by the store; never infer payment from approval or files. */
export function supplierOrderPaymentStatus(source:any,purchases:Purchase[]){
 const ids=[...new Set<string>((source.items||[]).filter((item:any)=>item.status==='confirmed'&&item.purchaseId).map((item:any)=>item.purchaseId))];
 const rows=ids.map(id=>purchases.find(p=>p.id===id&&p.supplierId===source.supplierId));
 if(!rows.length||rows.some(row=>!row))return {status:'unknown' as const,totalCents:null,paidCents:null,outstandingCents:null};
 const progress=rows.map(row=>purchasePaymentProgress(row!));
 if(progress.some(row=>row.totalCents===null||row.paidCents===null||row.outstandingCents===null))return {status:'unknown' as const,totalCents:null,paidCents:null,outstandingCents:null};
 const totalCents=progress.reduce((sum,row)=>sum+row.totalCents!,0),paidCents=progress.reduce((sum,row)=>sum+row.paidCents!,0),outstandingCents=progress.reduce((sum,row)=>sum+row.outstandingCents!,0);
 if(![totalCents,paidCents,outstandingCents].every(Number.isSafeInteger))throw Error('订单付款汇总超过安全范围');
 return {status:outstandingCents===0?'paid' as const:paidCents>0?'partial' as const:'unpaid' as const,totalCents,paidCents,outstandingCents};
}
