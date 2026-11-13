import {observeRequestHandler} from '@/lib/operations-observation-server';
import {reserveProviderWork,ProviderBudgetError} from '@/lib/provider-budget';
import {resolveFeishuPaymentReceipt} from '@/lib/feishu-payment-receipts';
import {transaction} from '@/lib/supplier-settlement-db';
import {sameOrigin} from '@/lib/auth';
import {getDb} from '@/scripts/mongo.mjs';
import {identity,settlementCollection} from '@/lib/supplier-settlement-db';
import {settlementPaymentProofIds,type Settlement} from '@/lib/supplier-settlement';
import {recognizeProofAmount} from '@/lib/payment-proof-recognition';
import {authorizedTransaction,PermissionError,requirePermissions} from '@/lib/authorization';
import {SupplierIntakeError} from '@/lib/supplier-intake';
import type {Db} from 'mongodb';
export const runtime='nodejs';export const dynamic='force-dynamic';
async function observedPOST(request:Request){
 if(!sameOrigin(request))return Response.json({message:'来源不匹配'},{status:403});
 let releaseBudget:(()=>Promise<void>)|undefined;
 try{
  const user=await identity(request,true);requirePermissions(user,['model.call']);const raw=await request.text();if(raw.length>2000)throw Error('识别请求过大');const p=JSON.parse(raw);
  if(p?.approvalReceipt){
   if(Object.keys(p).some(k=>!['purchaseId','approvalReceipt'].includes(k))||typeof p.purchaseId!=='string')throw Error('请选择关联明细');
   const read=()=>transaction(user,['purchase.view','purchase.pay','supplier.view'],(db,session)=>resolveFeishuPaymentReceipt(db,p.purchaseId,p.approvalReceipt,session));
   const {receipt,dataBase64}=await read();
   if(!receipt.mimeType.startsWith('image/'))throw Error('请打开 PDF 核对并填写实际金额');
   const auditKey='feishu-receipt:'+receipt.sourceId+':'+receipt.sha256;
   const db:Db=await getDb(),previous=await db.collection('permission_audit').findOne({actorId:user.id,action:'payment.proof-recognition',target:auditKey});
   let result=previous?.changes.result;
   if(!result){releaseBudget=await reserveProviderWork(request,'employee:'+user.id);
     result=await recognizeProofAmount(Buffer.from(dataBase64,'base64'),request.signal);
     await authorizedTransaction(user,['purchase.view','purchase.pay','supplier.view','model.call'],'payment.proof-recognition',auditKey,{result},async(db,session)=>{await resolveFeishuPaymentReceipt(db,p.purchaseId,p.approvalReceipt,session);});
   }
   const fresh=await identity(request,true);requirePermissions(fresh,['model.call']);if(fresh.authSessionId!==user.authSessionId)throw new PermissionError('账号已变化');
   return Response.json({ok:true,...result},{headers:{'Cache-Control':'private, no-store'}});
  }
  if(!p||Object.keys(p).some(k=>!['statementId','proofId'].includes(k))||typeof p.statementId!=='string'||typeof p.proofId!=='string')throw Error('请选择已上传水单');
  const db:Db=await getDb(),statement=await db.collection<Settlement>(settlementCollection).findOne({_id:p.statementId}),proof=statement?.proofs.find(f=>f.id===p.proofId);
  if(!statement||!proof||!settlementPaymentProofIds(statement).includes(proof.id))throw Error('水单不存在或无法核对');
  const auditKey=statement._id+':'+proof.id+':'+proof.sha256,previous=await db.collection('permission_audit').findOne({actorId:user.id,action:'payment.proof-recognition',target:auditKey});
  if(previous){const fresh=await identity(request,true);requirePermissions(fresh,['model.call']);if(fresh.authSessionId!==user.authSessionId||fresh.permissionVersion!==user.permissionVersion)throw new PermissionError('账号或权限已变化，请重新核对');return Response.json({ok:true,...previous.changes.result,reused:true},{headers:{'Cache-Control':'no-store'}});}
  releaseBudget=await reserveProviderWork(request,'employee:'+user.id);
  const result=await recognizeProofAmount(Buffer.from(proof.dataBase64,'base64'),request.signal);request.signal.throwIfAborted();
  await authorizedTransaction(user,['purchase.view','purchase.pay','supplier.view','model.call'],'payment.proof-recognition',auditKey,{result,proofId:proof.id,sha256:proof.sha256},async(db,session)=>{
   const current=await db.collection<Settlement>(settlementCollection).findOne({_id:statement._id},{session});if(!current?.proofs.some(f=>f.id===proof.id&&f.sha256===proof.sha256)||!settlementPaymentProofIds(current).includes(proof.id))throw Error('水单已变化，请重新核对');
  });return Response.json({ok:true,...result},{headers:{'Cache-Control':'no-store'}});
 }catch(error){return Response.json({message:error instanceof Error?error.message:'识别失败，请手动填写金额'},{status:error instanceof ProviderBudgetError?429:error instanceof PermissionError?403:error instanceof SupplierIntakeError?error.status:400,headers:{'Cache-Control':'no-store'}});}finally{await releaseBudget?.().catch(()=>{});}
}

export const POST=observeRequestHandler('payment','payment.recognize',observedPOST);
