import {createHash} from 'node:crypto';
import {purchasePaymentProgress,type Purchase} from './procurement';
export type SettlementLine={source?:'store';purchaseId:string;submissionId:string;itemId:string;orderNumber:string;submittedAt:string;beerName:string;liters:number;count:number;unitCents:number;amountCents:number};
export type ApprovalState='unavailable'|'queued'|'sending'|'unknown'|'pending'|'approved'|'rejected'|'withdrawn';
export type SettlementApproval={id:string;amountCents:number;status:ApprovalState;createdAt:string;createdBy:string;snapshot:{lines:SettlementLine[];adjustments:any[];amountCents:number;supplier:any};instanceId?:string;reason?:string;paidCents:number;baselinePaidCents:number;updatedAt:string;statementVersion:number;confirmedName?:string;supersedes?:string};
export type Settlement={_id:string;supplierId:string;supplierName:string;month:string;kind:'cash'|'monthly';number:string;version:number;lines:SettlementLine[];adjustments:any[];approvals:SettlementApproval[];proofs:any[];payments:any[];mutations:any[];lineRevisions?:any[];createdAt:string;updatedAt:string;parentId?:string;confirmation?:{by:string;name:string;at:string;amountCents:number;version:number};};
export const settlementHash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** Only saved, intact private proofs may be associated with a new actual payment. */
export function settlementPaymentProofIds(statement:Pick<Settlement,'proofs'>){
 const ids=statement.proofs.filter(proof=>{
  if(proof?.archiveHash)return false;
  if(typeof proof?.id!=='string'||!/^settlement-proof-[a-f0-9-]{36}$/.test(proof.id)||proof.type!=='image/png'||!Number.isSafeInteger(proof.size)||proof.size<1||proof.size>8*1024*1024||typeof proof.dataBase64!=='string')return false;
  const bytes=Buffer.from(proof.dataBase64,'base64');return bytes.length===proof.size&&bytes.toString('base64')===proof.dataBase64&&settlementHash(proof.dataBase64)===proof.sha256;
 }).map(proof=>proof.id);
 if(!ids.length)throw Error('请先上传并保存可用的付款凭证，再确认实际付款');
 return [...new Set<string>(ids)];
}
export function settlementMonth(value:unknown){const date=new Date(value as string);if(!Number.isFinite(date.getTime()))throw Error('首次正式提交日期待核对');return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit'}).format(date);}
export function validSettlementMonth(value:unknown):value is string{return typeof value==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(value);}
export function previousSettlementMonth(now=new Date()){const local=new Date(now.getTime()+8*3600000);return new Date(Date.UTC(local.getUTCFullYear(),local.getUTCMonth()-1,1)).toISOString().slice(0,7);}
export function monthlyGenerationDue(now=new Date()){return new Date(now.getTime()+8*3600000).getUTCDate()>=5;}
export function settlementMoney(statement:Pick<Settlement,'lines'|'adjustments'|'approvals'>,purchases:Purchase[]){
 const goodsCents=statement.lines.reduce((n,line)=>n+line.amountCents,0),adjustmentCents=statement.adjustments.reduce((n,item)=>n+item.amountCents,0),dueCents=goodsCents+adjustmentCents;
 const paidCents=statement.lines.reduce((n,line)=>{const p=purchases.find(p=>p.id===line.purchaseId);if(!p)throw Error('关联采购不存在');const paid=purchasePaymentProgress(p).paidCents;if(paid===null)throw Error('关联付款金额待核对');return n+paid;},0);
 if(![goodsCents,adjustmentCents,dueCents,paidCents].every(Number.isSafeInteger))throw Error('结算金额超过安全范围');
 const active=statement.approvals.filter(item=>['queued','sending','unknown','pending','approved','unavailable'].includes(item.status));const reservedCents=active.reduce((n,item)=>n+Math.max(0,item.amountCents-item.paidCents),0);
 // External/manual purchase payments also discharge reserved claims, once, before calculating new availability.
 const linkedPaid=statement.approvals.reduce((n,item)=>n+item.paidCents,0),baseline=active.length?Math.min(...active.map(a=>a.baselinePaidCents??0)):paidCents,externalPaid=Math.max(0,paidCents-linkedPaid-baseline),appliedReserved=Math.max(0,reservedCents-externalPaid);
 return {goodsCents,adjustmentCents,dueCents,paidCents,reservedCents:appliedReserved,availableCents:Math.max(0,dueCents-paidCents-appliedReserved),outstandingCents:dueCents-paidCents,refundDueCents:Math.max(0,paidCents-dueCents)};
}
export function newSettlement(id:string,supplierId:string,supplierName:string,month:string,kind:Settlement['kind'],lines:SettlementLine[],now:string,parentId?:string):Settlement{return {_id:id,supplierId,supplierName,month,kind,number:`${kind==='cash'?'XF':'YJ'}-${month.replace('-','')}-${id.slice(-8)}`,version:1,lines,adjustments:[],approvals:[],proofs:[],payments:[],mutations:[],createdAt:now,updatedAt:now,...(parentId?{parentId}:{})};}
export function createSettlementApproval(statement:Settlement,purchases:Purchase[],supplier:any,by:string,now:string):SettlementApproval{const money=settlementMoney(statement,purchases);if(money.availableCents<=0)throw Error('本次没有待申请金额，请继续跟踪已有审批或付款');return {id:'settlement-approval-'+settlementHash([statement._id,statement.approvals.length,now]),amountCents:money.availableCents,status:'queued' as const,createdAt:now,createdBy:by,snapshot:{lines:structuredClone(statement.lines),adjustments:structuredClone(statement.adjustments),amountCents:money.availableCents,supplier:structuredClone(supplier)},paidCents:0,baselinePaidCents:money.paidCents,updatedAt:now,statementVersion:statement.version};}
/** A transport is intentionally supplied by the approved instance. The default never sends externally. */
export type SettlementGateway={create:(input:{requestId:string;statementId:string;snapshot:SettlementApproval['snapshot'];signal?:AbortSignal})=>Promise<{instanceId:string;status:'pending'|'approved'}>;recover?:(requestId:string)=>Promise<{instanceId:string}|null>;read:(instanceId:string)=>Promise<{status:'pending'|'approved'|'rejected'|'withdrawn';reason?:string}>};
export function approvalTransition(old:ApprovalState,next:ApprovalState){if(['rejected','withdrawn'].includes(old))return old;if(old==='approved'&&next==='pending')return old;return next;}
export function settlementPublicView(statement:Settlement,purchases:Purchase[],internal=false){const money=settlementMoney(statement,purchases);const {_id,...rest}=statement;return {id:_id,...rest,proofs:statement.proofs.filter(proof=>internal||statement.payments.some(payment=>payment.proofIds?.includes(proof.id))).map(({dataBase64,...proof})=>proof),mutations:undefined,approvals:internal?statement.approvals:undefined,money:internal?money:{goodsCents:money.goodsCents,adjustmentCents:money.adjustmentCents,dueCents:money.dueCents,paidCents:money.paidCents,outstandingCents:money.outstandingCents,refundDueCents:money.refundDueCents}};}
