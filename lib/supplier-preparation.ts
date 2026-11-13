import {createHash} from 'node:crypto';
import type {Db,ClientSession} from 'mongodb';
import type {Beer} from './domain';
import {validateLocalImageReferences} from './image-reference-db';
import {requirePermissions,type AuthorizedActor} from './authorization';
import {preparationBeerVersion} from './preparation-beer';

// Optional BSON nulls and omitted JavaScript fields describe the same saved master.
export const supplierPreparationBeerVersion=(beer:Beer)=>createHash('sha256').update(preparationBeerVersion(beer)).digest('hex');

/** Only shared source information participates. Quantities/prices belong to the order. */
export function supplierPreparationContent(fields:any){
 return createHash('sha256').update(JSON.stringify(['beerName','englishName','brewery','style','origin','abv','ibu','description','ingredients','productVersion','storageAdvice','attachments'].map(key=>[key,fields[key]??(key==='attachments'?[]:'')]))).digest('hex');
}

export async function verifySupplierPreparationAttachments(db:Db,session:ClientSession,supplierId:string,fields:any){
 for(const attachment of fields.attachments||[]){
  const file=await db.collection('supplier_intake_files').findOne({_id:attachment.id,supplierId,kind:'product-image'},{session});
  if(!file||file.name!==attachment.name||file.type!==attachment.type||file.size!==attachment.size)throw Error('图片归属或内容已变化，请重新读取本款来源');
 }
}

/** Check the affected beer and identify the exact repair, inside the save transaction. */
export async function validateSupplierPreparationImages(db:Db,beer:Beer,session?:ClientSession){
 const fields:[string,unknown,boolean][]=[['主图片',beer.imageUrl,true],['酒标图',beer.catalog?.['6'],false],['罐瓶实拍图',beer.catalog?.['7'],false],['参考图片',beer.catalog?.['8'],false]];
 for(const [label,url,localOnly] of fields){
  if(!url)continue;
  try{
   if(typeof url!=='string'||!( /^\/api\/beer-images\/[a-f0-9-]{36}$/.test(url)||!localOnly&&/^https:\/\//.test(url)))throw Error('图片地址格式无效');
   await validateLocalImageReferences(db,[url],session);
  }catch(error){throw Error(`${beer.name} · ${label}：${error instanceof Error?error.message:'图片校验失败'}。请在酒款主档更换该图片后重试；当前资料未保存。`);}
 }
}

/** Explicit master-save intent completes the same source task atomically. */
export async function finishSupplierPreparation(db:Db,session:ClientSession,user:AuthorizedActor,beer:Beer,intent:any){
 requirePermissions(user,['supplier.view','supplier.contacts','beer.view','beer.edit','purchase.view','purchase.edit']);
 if(!intent||Object.keys(intent).some(key=>!['id','version'].includes(key))||typeof intent.id!=='string'||!/^supplier-preparation-[a-f0-9]{64}$/.test(intent.id)||!Number.isSafeInteger(intent.version))throw Error('供应商资料核对引用无效');
 const task=await db.collection('supplier_preparation_tasks').findOne({_id:intent.id,beerId:beer.id,status:'pending',version:intent.version},{session});
 if(!task)throw Error('供应商资料核对版本已变化，请重新读取本款来源；当前编辑已保留');
 const purchase=await db.collection('purchases').findOne({_id:task.purchaseId,beerId:beer.id,supplierId:task.supplierId},{session});
 if(!purchase)throw Error('供应商资料与订购明细关联已变化');
 await verifySupplierPreparationAttachments(db,session,task.supplierId,task.fields);
 await validateSupplierPreparationImages(db,beer,session);
 const content=supplierPreparationContent(task.fields),hash=supplierPreparationBeerVersion(beer);
 await db.collection('supplier_preparation_tasks').updateOne({_id:task._id,version:task.version,status:'pending'},{$set:{status:'confirmed',confirmedAt:new Date(),confirmedBy:user.id,reviewedSourceHash:content,confirmedBeerHash:hash,confirmedVia:'master-save'},$inc:{version:1}},{session});
 // Reuse only identical supplier content against this exact saved master version.
 const duplicates=await db.collection('supplier_preparation_tasks').find({supplierId:task.supplierId,beerId:beer.id,status:'pending'},{session}).toArray();
 for(const other of duplicates)if(supplierPreparationContent(other.fields)===content)await db.collection('supplier_preparation_tasks').updateOne({_id:other._id,version:other.version,status:'pending'},{$set:{status:'confirmed',confirmedAt:new Date(),confirmedBy:user.id,reviewedSourceHash:content,confirmedBeerHash:hash,reusedTaskId:task._id},$inc:{version:1}},{session});
}
