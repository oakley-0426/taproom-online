import type {AuthorizedActor} from './authorization';
import type {Store} from './domain';
import {parseReviewedPurchaseDocument} from './purchase-document';
import {prepareReviewedPurchaseOrder} from './purchase-document-order-db';
import {purchaseCorrection,type PurchaseCorrection} from './purchase-correction';
import type {AssistantSupplier} from './system-assistant-tools';
/** Manual and image purchases use the same bounded draft validation and identity resolver. */
export function preparePurchaseMasterDrafts(user:AuthorizedActor,state:Store,suppliers:readonly AssistantSupplier[],rows:any[],documentKey:string,number:string,correction:PurchaseCorrection={}){
 if(!rows.some(row=>row?.newBeer||row?.newSupplier))return undefined;
 for(const row of rows){
  if(!row.newBeer&&!state.beers.some(beer=>beer.id===row.beerId))throw Error('酒款不存在，请重新选择');
  if(!row.newSupplier&&!suppliers.some(supplier=>String(supplier.id??supplier._id)===row.supplierId))throw Error('供应商已停用或不存在，请重新选择');
  if(row.newBeer&&row.beerId!==''||row.newSupplier&&(row.supplierId!==''||row.supplierVersion!==0))throw Error('请选择已有资料或明确新增；新增供应商版本须为0');
 }
 const review=parseReviewedPurchaseDocument({documentKey,number,...purchaseCorrection(correction),lines:rows.map((row,index)=>({id:String(index+1),beer:row.beerId,supplier:row.supplierId,count:Number(row.count),liters:Number(row.liters),purchasePrice:String(row.purchasePrice??''),...(row.newBeer?{newBeer:row.newBeer}:{}),...(row.newSupplier?{newSupplier:row.newSupplier}:{})}))});
 return prepareReviewedPurchaseOrder(user,review,state,suppliers).command.payload;
}
