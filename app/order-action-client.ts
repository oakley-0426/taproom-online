'use client';

import type {OrderAction} from '@/lib/order-actions';
import {storeActionFailure} from '@/lib/store-action-feedback';

export type OrderAttempt={key:string;input:OrderAction};
export async function sendOrderAction({key,input}:OrderAttempt){
 const unknown={ok:false as const,unknown:true,stale:false,message:'尚未确认保存结果，请重试原提交。'};
 try{
  const response=await fetch('/api/procurement/orders/actions',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},
   body:JSON.stringify(input),signal:AbortSignal.timeout(45000)});
  const body=await response.json();
  if(!response.ok){
   const failure=storeActionFailure(body);
   return {ok:false as const,unknown:failure.kind==='unknown',stale:response.status===409,message:failure.message};
  }
  const {result,revision}=body;
  if(!result||result.orderId!==input.orderId||!Number.isSafeInteger(revision)||revision<=input.revision||typeof result.message!=='string')return unknown;
  if(input.action==='editLine'&&result.purchaseId!==input.line.purchaseId)return unknown;
  if(input.action==='receive'&&(!Array.isArray(result.ids)||!result.ids.length||result.ids.some((id:unknown)=>typeof id!=='string'||!id)||
    new Set(result.ids).size!==result.ids.length||!Array.isArray(result.receipts)||result.receipts.length!==input.purchaseIds.length||
    !input.purchaseIds.every(id=>result.receipts.some((row:{purchaseId:string})=>row.purchaseId===id))))return unknown;
  return {ok:true as const,message:result.message as string,revision:revision as number,ids:(result.ids||[]) as string[]};
 }catch{return unknown;}
}
