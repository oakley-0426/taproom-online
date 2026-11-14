import {createHash} from 'node:crypto';
import {command,styles} from './domain';
import {verifySupplierPreparationAttachments} from './supplier-preparation';
import {supplierSourceIdentityMatches} from './supplier-source-identity';
import {readStore,saveStore} from '../db/store';
import {applyReviewedPurchaseBeers} from './purchase-document-order-db';
import {bindConfirmedPurchaseSupply} from './procurement-db';
import {getDb} from '../scripts/mongo.mjs';
import {authorizeCommit,audit,requirePermissions,type AuthorizedActor,requireOrderPermissions,authorizeOrderCommit} from './authorization';
import {lifecycleBeerVersion} from './lifecycle';
import {catalogBeerCandidateAvailable} from './catalog-candidates-db';
import {supplierReply,SupplierIntakeError} from './supplier-intake';
const permissions=['supplier.view','supplier.contacts','beer.view','beer.edit','purchase.view','purchase.edit'] as const;
const sha=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** Explicit identity linking never adopts supplier text or changes stock, money or order snapshots. */
export async function linkSupplierPreparation(user:AuthorizedActor,input:any,key:string|null){
 requireOrderPermissions(user,permissions);
 if(!key||!key.trim()||key.length>120||!input||Object.keys(input).some(k=>!['action','id','version','revision','beerId','beerSnapshotHash','confirmed'].includes(k))||input.action!=='link'||input.confirmed!==true||typeof input.id!=='string'||!/^supplier-preparation-[a-f0-9]{64}$/.test(input.id)||!Number.isSafeInteger(input.version)||!Number.isSafeInteger(input.revision)||typeof input.beerId!=='string'||!input.beerId)throw new SupplierIntakeError('请选择并明确确认对应共享酒款');
 const db=await getDb(),task=await db.collection('supplier_preparation_tasks').findOne({_id:input.id as any});
 if(!task)throw new SupplierIntakeError('准备任务不存在',404);
 const token=sha([user.id,key]),fingerprint=sha(input);
 if(task.linkMutation?.key===token){if(task.linkMutation.fingerprint!==fingerprint)throw new SupplierIntakeError('同一请求标识不能关联不同酒款',409);return supplierReply({...task.linkMutation.result,reused:true});}
 if(!await catalogBeerCandidateAvailable(db,input.beerId))throw new SupplierIntakeError('关联酒款主档已删除，请保留订单及其他输入并重新选择',409);
 const snapshot=await readStore(user.id),purchase=snapshot.state.purchases.find(p=>p.id===task.purchaseId),beer=snapshot.state.beers.find(b=>b.id===input.beerId);
 if(snapshot.revision!==input.revision||task.version!==input.version||task.status!=='pending'||task.beerId||!purchase||purchase.beerId||purchase.receiptIds.length||!beer||lifecycleBeerVersion(beer)!==input.beerSnapshotHash)throw new SupplierIntakeError('订单、候选酒款或资料已变化，请保留选择并重新核对',409);
 const ref=purchase.sourceItem;
 if(!ref||ref.submissionId!==String(task.submissionId)||ref.itemId!==task.id)throw new SupplierIntakeError('订购来源关联待核对',409);
 purchase.beerId=beer.id;purchase.updatedAt=new Date().toISOString();
 const result={ok:true,message:'本款已关联共享酒款，订单快照、付款及库存保持，可继续准备或实收',purchaseId:purchase.id,beerId:beer.id};
 const saved=await saveStore(snapshot.state,snapshot.revision,async(tx,session)=>{
  if(!await catalogBeerCandidateAvailable(tx,beer.id,session))throw new SupplierIntakeError('关联酒款主档已删除，请保留订单及其他输入并重新选择',409);
  const fresh=await authorizeOrderCommit(tx,session,user,permissions),source=await tx.collection('supplier_intake_submissions').findOne({_id:task.submissionId,realm:'supplier',supplierId:task.supplierId},{session});
  const item=source?.items.find((item:any)=>item.purchaseId===purchase.id&&item.id===ref!.itemId);
  if(!source||!item||item.beerId)throw new SupplierIntakeError('订单来源已变化，请重新读取',409);
  const library=ref!.libraryId?await tx.collection('supplier_library').findOne({_id:ref!.libraryId as any,supplierId:task.supplierId},{session}):null;
  if(library&&!supplierSourceIdentityMatches(library,task.fields))throw new SupplierIntakeError('供应商当前资料库的酒款身份、版本或规格已变化，请核对原单与当前来源后再关联；本次未修改',409);
  if(library?.beerId&&library.beerId!==beer.id&&snapshot.state.beers.some(b=>b.id===library.beerId)&&await catalogBeerCandidateAvailable(tx,library.beerId,session))throw new SupplierIntakeError('本供货资料已有另一共享主档关联，请核对来源',409);
  if(library)await tx.collection('supplier_library').updateOne({_id:library._id,version:library.version},{$set:{beerId:beer.id},$inc:{version:1}},{session});
  const changed=await tx.collection('supplier_preparation_tasks').updateOne({_id:task._id,version:input.version,status:'pending',beerId:''},{$set:{beerId:beer.id,linkedAt:new Date(),linkedBy:fresh.id,linkMutation:{key:token,fingerprint,result}},$inc:{version:1}},{session});
  if(!changed.matchedCount)throw new SupplierIntakeError('资料关联版本已变化',409);
  item.beerId=beer.id;await tx.collection('supplier_intake_submissions').updateOne({_id:source._id,version:source.version},{$set:{items:source.items},$inc:{version:1}},{session});
  await bindConfirmedPurchaseSupply(tx,session,[{supplierId:task.supplierId,beerId:beer.id}],fresh.id);
  await audit(tx,session,fresh,'supplierPreparation.link',String(task._id),{purchaseId:purchase.id,libraryId:ref!.libraryId,beerId:beer.id});
 });
 if(!saved)throw new SupplierIntakeError('系统版本已变化，请重新核对',409);
 return supplierReply({...result,revision:saved.revision});
}

/** Save a recoverable draft master after ordering, before any identity association. */
export async function createSupplierPreparationBeer(user:AuthorizedActor,input:any,key:string|null){
 const masterPermissions=permissions;
 requirePermissions(user,masterPermissions);
 if(!key||!key.trim()||key.length>120||!input||Array.isArray(input)||Object.keys(input).some(k=>!['action','id','version','revision','newBeer','confirmed','linkAfterCreate'].includes(k))||(input.linkAfterCreate!==undefined&&typeof input.linkAfterCreate!=='boolean')||input.action!=='create_beer'||input.confirmed!==true||typeof input.id!=='string'||!/^supplier-preparation-[a-f0-9]{64}$/.test(input.id)||!Number.isSafeInteger(input.version)||!Number.isSafeInteger(input.revision)||!input.newBeer||Array.isArray(input.newBeer)||Object.keys(input.newBeer).some(k=>!['name','brewery'].includes(k))||typeof input.newBeer.name!=='string'||!input.newBeer.name.trim()||input.newBeer.name.length>240||typeof input.newBeer.brewery!=='string'||input.newBeer.brewery.length>120)throw new SupplierIntakeError('请核对新增酒款名称与酒厂；未知酒厂可以留空');
 const db=await getDb(),task=await db.collection('supplier_preparation_tasks').findOne({_id:input.id as any});
 if(!task)throw new SupplierIntakeError('准备任务不存在',404);
 const token=sha([user.id,key]),fingerprint=sha(input);
 if(task.createMutation?.key===token){if(task.createMutation.fingerprint!==fingerprint)throw new SupplierIntakeError('同一请求标识不能新增不同酒款',409);return supplierReply({...task.createMutation.result,reused:true});}
 if(task.createdBeerId)throw new SupplierIntakeError('本款已新增共享酒款，请重新读取后选择该主档继续核对关联',409);
 const snapshot=await readStore(user.id),purchase=snapshot.state.purchases.find(p=>p.id===task.purchaseId);
 if(snapshot.revision!==input.revision||task.version!==input.version||task.status!=='pending'||task.beerId||!purchase||purchase.beerId||purchase.receiptIds.length)throw new SupplierIntakeError('订单或准备任务已变化，新增输入已保留，请重新读取核对',409);
 const ref=purchase.sourceItem;
 if(!ref||ref.submissionId!==String(task.submissionId)||ref.itemId!==task.id)throw new SupplierIntakeError('订购来源关联待核对',409);
 const id='beer-preparation-'+sha(String(task._id)).slice(0,40),name=input.newBeer.name.trim(),brewery=input.newBeer.brewery.trim()||'待核实';
 if(snapshot.state.beers.some(beer=>beer.id===id))throw new SupplierIntakeError('本款新增主档已存在，请重新读取并选择已有酒款',409);
 let next;
 try{next=applyReviewedPurchaseBeers(user,snapshot.state,[{id,name,brewery}],new Date().toISOString());if(input.linkAfterCreate){const beer=next.beers.find(value=>value.id===id)!,f=task.fields;next=command(next,'beerSave',{...beer,name,brewery,style:styles.includes(f.style)?f.style:f.style?'其他':'待分类',styleLabel:styles.includes(f.style)?'':f.style||'',origin:['中国','日本','欧洲','美洲','其他','未知'].includes(f.origin)?f.origin:f.origin?'其他':'未知',originLabel:['中国','日本','欧洲','美洲','其他','未知'].includes(f.origin)?'':f.origin||'',abv:f.abv||'',ibu:f.ibu||'',catalog:{...(beer.catalog||{}),'2':f.description||'','5':f.englishName||''}},user,new Date().toISOString(),{beerInformation:'draft'}).state;const linked=next.purchases.find(value=>value.id===purchase.id)!;linked.beerId=id;linked.updatedAt=new Date().toISOString();}}catch(error){throw new SupplierIntakeError(error instanceof Error?error.message:'新增酒款校验失败，请核对输入');}
 const result={ok:true,message:input.linkAfterCreate?'本款已使用供应商来源新增并关联，完整资料待核对；可直接继续准备':'酒款草稿主档已新增并选中，请核对身份后关联原订购；其他资料可继续准备',purchaseId:purchase.id,beerId:id};
 const saved=await saveStore(next,snapshot.revision,async(tx,session)=>{
  const fresh=await authorizeCommit(tx,session,user,masterPermissions),source=await tx.collection('supplier_intake_submissions').findOne({_id:task.submissionId,realm:'supplier',supplierId:task.supplierId},{session}),item=source?.items.find((item:any)=>item.purchaseId===purchase.id&&item.id===ref.itemId);
  if(!source||!item||item.beerId)throw new SupplierIntakeError('订单来源已变化，请重新读取核对；本次未新增',409);
  await verifySupplierPreparationAttachments(tx,session,task.supplierId,task.fields);
  if(input.linkAfterCreate){const library=ref.libraryId?await tx.collection('supplier_library').findOne({_id:ref.libraryId as any,supplierId:task.supplierId},{session}):null;if(library&&!supplierSourceIdentityMatches(library,task.fields))throw new SupplierIntakeError('供应商当前资料库的酒款身份、版本或规格已变化，请核对原单与当前来源后再新增；本次未新增主档',409);if(library?.beerId&&snapshot.state.beers.some(beer=>beer.id===library.beerId)&&await catalogBeerCandidateAvailable(tx,library.beerId,session))throw new SupplierIntakeError('本供货资料已有门店主档，请重新读取并复用现有关联',409);if(library)await tx.collection('supplier_library').updateOne({_id:library._id,version:library.version},{$set:{beerId:id},$inc:{version:1}},{session});item.beerId=id;await tx.collection('supplier_intake_submissions').updateOne({_id:source!._id,version:source!.version},{$set:{items:source!.items},$inc:{version:1}},{session});}
  // A source writer must contend with master creation, even though no order snapshot is changed.
  await tx.collection('supplier_intake_submissions').updateOne({_id:source._id,version:source.version},{$inc:{preparationFence:1}},{session});
  const changed=await tx.collection('supplier_preparation_tasks').updateOne({_id:task._id,version:input.version,status:'pending',beerId:'',createdBeerId:{$exists:false}},{$set:{...(input.linkAfterCreate?{beerId:id,linkedAt:new Date(),linkedBy:fresh.id}:{}),createdBeerId:id,createdBeerBy:fresh.id,createdBeerAt:new Date(),createMutation:{key:token,fingerprint,result}},$inc:{version:1}},{session});
  if(!changed.matchedCount)throw new SupplierIntakeError('准备任务已变化，请重新读取；本次未新增',409);
  if(input.linkAfterCreate)await bindConfirmedPurchaseSupply(tx,session,[{supplierId:task.supplierId,beerId:id}],fresh.id);
  await audit(tx,session,fresh,'supplierPreparation.createBeer',String(task._id),{purchaseId:purchase.id,beerId:id});
 });
 if(!saved)throw new SupplierIntakeError('系统版本已变化，请重新读取并核对；新增输入已保留',409);
 return supplierReply({...result,revision:saved.revision});
}
