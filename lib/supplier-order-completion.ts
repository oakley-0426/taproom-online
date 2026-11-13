import {supplierOrderPaymentStatus} from './supplier-order-status';
import type {Purchase} from './procurement';
import {settlementMoney,type Settlement} from './supplier-settlement';
/** Read-only whole-order projection. Missing facts always remain explicit work. */
export function supplierOrderCompletion(source:any,logistics:any,purchases:Purchase[],statements:Settlement[]):{status:string;label:string;pending:string[]}{
 const pending:string[]=[],items=source.items||[],active=items.filter((item:any)=>!['canceled','rejected'].includes(item.status));
 if(['rejected','canceled'].includes(source.status))return {status:source.status,label:source.status==='rejected'?'已拒绝':'已取消',pending:[]};
 if(!active.length)return {status:'pending',label:'明细待核对',pending:['明细待核对']};
 if(source.status==='changes_requested')pending.push('待供应商补充');
 if(active.some((item:any)=>item.status!=='confirmed'||!item.purchaseId))pending.push('待门店确认');
 for(const item of active.filter((item:any)=>item.status==='confirmed')){const line=logistics?.items?.find((value:any)=>value.id===item.id);if(!line||!line.confirmed){pending.push('物流与实收待核对');continue;}const required=Math.max(0,line.ordered-(line.canceled||0));if(line.shipped<required)pending.push('待发货');if(line.received<required)pending.push('待收齐');if(line.received>required)pending.push('实收差异待核对');if((line.decisions||[]).some((decision:any)=>decision.decision==='await_reship')&&line.received<required)pending.push('待补发');}
 const payment=supplierOrderPaymentStatus(source,purchases),ids=new Set<string>(active.map((item:any)=>item.purchaseId).filter(Boolean));
 const related=statements.filter(statement=>statement.supplierId===source.supplierId&&statement.lines.some(line=>ids.has(line.purchaseId)));
 if(payment.status==='unknown')pending.push('付款金额待核对');
 else if(payment.status!=='paid')pending.push('待付清');
 // Adjustments and refunds are settlement facts; do not mark completion from the raw purchase alone.
 for(const statement of related){if(statement.adjustments?.length){try{const money=settlementMoney(statement,purchases);if(money.outstandingCents>0)pending.push('结算余额待付清');if(money.refundDueCents>0)pending.push('退款／抵扣待核对');}catch{pending.push('结算金额待核对');}}}
 const allocated=new Map<string,number>();
 for(const statement of related)for(const payment of statement.payments||[]){const shares=payment.allocations?.filter((share:any)=>ids.has(share.purchaseId))||[];if(!shares.length)continue;for(const share of shares)allocated.set(share.purchaseId,(allocated.get(share.purchaseId)||0)+share.amountCents);if(payment.receipt?.status==='difference')pending.push('收款差异待解决');else if(payment.receipt?.status!=='confirmed')pending.push('待供应商确认收款');}
 for(const id of ids){const purchase=purchases.find(row=>row.id===id);if(!purchase)continue;const paid=supplierOrderPaymentStatus({supplierId:source.supplierId,items:[{status:'confirmed',purchaseId:id}]},purchases).paidCents;if(paid!==null&&paid>0&&(allocated.get(id)||0)!==paid)pending.push('付款收款记录待核对');}
 const unique=[...new Set(pending)];return {status:unique.length?'pending':'completed',label:unique.length?unique.join(' · '):'已办结',pending:unique};
}
