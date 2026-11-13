import {purchaseImportActor,getPurchaseImportSource,purchaseImportResponse,purchaseImportFailure,purchaseImportSourceView,purchaseImportRegisteredView,PurchaseImportError} from '@/lib/purchase-import-db';
import {analyzePurchaseImport} from '@/lib/purchase-import';
import {getDb} from '@/scripts/mongo.mjs';
import {isSupplierSubmissionReference,supplierReviewedPurchaseImport} from '@/lib/supplier-reviewed-purchase-import';
export const runtime='nodejs';export const dynamic='force-dynamic';
/** Reopen archived evidence with the original review flow; never recognize or register it here. */
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 try{
  const user=await purchaseImportActor(request);
  const source=await getPurchaseImportSource((await params).id);
  const registered=purchaseImportRegisteredView(source);
  const analysis=registered?{rows:[],unassigned:[]}:analyzePurchaseImport(source.text);
  const contexts=new URL(request.url).searchParams.getAll('supplierSubmission');
  let supplierReviewed;
  if(contexts.length){
    if(contexts.length!==1||!isSupplierSubmissionReference(contexts[0]))throw new PurchaseImportError('已审核供应商来源不存在或与原单不匹配',404);
    const db=await getDb(),accepted=await db.collection('supplier_intake_submissions').findOne({_id:contexts[0] as any,realm:'supplier',status:'accepted','review.purchaseSourceIds':source._id},{projection:{_id:1,supplierNameSnapshot:1,documentNumber:1,documentIds:1,'items.fields.beerName':1,'items.fields.brewery':1,'items.fields.liters':1,'items.fields.orderedCount':1,'items.fields.quotedPrice':1,'items.fields.packageSpec':1}});
    if(!accepted)throw new PurchaseImportError('已审核供应商来源不存在或与原单不匹配',404);
    supplierReviewed=supplierReviewedPurchaseImport(accepted);
  }
  const fresh=await purchaseImportActor(request);
  if(fresh.id!==user.id||fresh.authSessionId!==user.authSessionId)throw new PurchaseImportError('账号已变化，请重新打开原单',401);
  return purchaseImportResponse({source:purchaseImportSourceView(source),text:registered?'':source.text,analysis,registered,...(supplierReviewed?{supplierReviewed}:{})});
 }catch(error){return purchaseImportFailure(error);}
}
