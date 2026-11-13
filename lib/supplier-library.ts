import {createHash,randomUUID} from 'node:crypto';
import type {ClientSession,Db} from 'mongodb';
import {getDb,getClient} from '../scripts/mongo.mjs';
import {supplierActor,authorizeSupplierCommit,readSupplierJson,SupplierAuthError,type SupplierActor} from './supplier-auth';
import {purchasePaymentProgress,purchaseAmountCents,purchaseCny} from './procurement';
import {normalizeSupplierFields,validateSupplierFields,missingSupplierBeerFields} from './supplier-intake-contract.mjs';
import {supplierReply,supplierFailure,SupplierIntakeError} from './supplier-intake';
import {supplierCatalogReference} from './supplier-catalog-store';
import {supplierSourceIdentityMatches} from './supplier-source-identity';
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const basic=(input:any)=>{const fields=normalizeSupplierFields(input);for(const key of ['orderedCount','expectedArrivalDate','quoteValidUntil','leadDays'])fields[key]='';return fields;};
const cleanFields=(input:any)=>{const fields=basic(input);fields.attachments=[];return fields;};
const historyId=(supplierId:string,beerId:string)=>'supplier-library-history-'+hash([supplierId,beerId]);
export async function libraryIdentity(request:Request){const who=await supplierActor(request);if(!who)throw new SupplierAuthError('请先登录供应商账号',401);return who;}
export async function supplierLibraryReference(db:Db,who:SupplierActor,id:string,session?:ClientSession){
 const local=await supplierCatalogReference(db,who.supplierId,id,session);
 if(local)return local;
 if(!/^supplier-library-history-[a-f0-9]{64}$/.test(id))return null;
 const purchases=await db.collection('purchases').find({supplierId:who.supplierId},{session,projection:{beerId:1,liters:1}}).toArray();
 const master=await db.collection('suppliers').findOne({_id:who.supplierId as any},{session,projection:{beerIds:1}});
 const beerId=purchases.find(p=>historyId(who.supplierId,p.beerId)===id)?.beerId||(Array.isArray(master?.beerIds)?master.beerIds.find((beerId:unknown)=>typeof beerId==='string'&&historyId(who.supplierId,beerId)===id):null);if(!beerId)return null;
 const beer=await db.collection('beers').findOne({_id:beerId},{session});if(!beer)return null;
 const supplier=await db.collection('suppliers').findOne({_id:who.supplierId as any},{session,projection:{contact:1,phone:1,wechat:1}});
 const linked=purchases.filter(p=>p.beerId===beerId),liters=[...new Set(linked.map(p=>String(p.liters)))];
 const fields=cleanFields({supplierName:who.name,contactName:supplier?.contact||'',contactPhone:supplier?.phone||'',wechat:supplier?.wechat||'',beerName:beer.name,brewery:beer.brewery,englishName:beer.catalog?.['5']||'',style:beer.styleLabel||beer.style,origin:beer.originLabel||beer.origin,abv:beer.abv,ibu:beer.ibu||'',description:beer.catalog?.['2']||'',liters:liters.length===1?liters[0]:'',packageSpec:'',productVersion:''});
 return {_id:id,supplierId:who.supplierId,beerId,version:0,fields,source:'verified-purchase'};
}
export type SupplierSourceImage={attachmentId:string;sourceImageId:string;sourceHash:string;sheet:string;row:number};
export function checkedSupplierSourceImages(input:unknown):SupplierSourceImage[]|undefined{
 if(input===undefined)return undefined;
 if(!Array.isArray(input)||input.length>6)throw new SupplierIntakeError('来源图片信息一次最多6条');
 const seen=new Set<string>();return input.map(item=>{
  if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).sort().join(',')!=='attachmentId,row,sheet,sourceHash,sourceImageId'||typeof item.attachmentId!=='string'||!/^supplier-file-[a-f0-9]{64}$/.test(item.attachmentId)||typeof item.sourceImageId!=='string'||!item.sourceImageId||item.sourceImageId.length>200||/[\u0000-\u001f\u007f]/.test(item.sourceImageId)||typeof item.sourceHash!=='string'||!/^[a-f0-9]{64}$/.test(item.sourceHash)||typeof item.sheet!=='string'||!item.sheet||item.sheet.length>240||/[\u0000-\u001f\u007f]/.test(item.sheet)||!Number.isSafeInteger(item.row)||item.row<1||item.row>10000000)throw new SupplierIntakeError('图片来源信息格式无法核对');
  const key=JSON.stringify([item.attachmentId,item.sourceImageId,item.sourceHash,item.sheet,item.row]);if(seen.has(key))throw new SupplierIntakeError('来源图片信息重复');seen.add(key);return {attachmentId:item.attachmentId,sourceImageId:item.sourceImageId,sourceHash:item.sourceHash,sheet:item.sheet,row:item.row};
 });
}
/** Durable exact-file/row identity survives browser storage loss and repeat preparation.
 * Replaying an import returns its current row, preserving subsequent human edits. */
export function checkedSupplierImportSource(input:unknown):{sourceHash:string;rowIds:string[]}|undefined{
 if(input===undefined)return;
 const value=input as any;
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='rowIds,sourceHash'||typeof value.sourceHash!=='string'||!/^[a-f0-9]{64}$/.test(value.sourceHash)||!Array.isArray(value.rowIds)||value.rowIds.length!==1||value.rowIds.some((id:unknown)=>typeof id!=='string'||!/^s[1-9]\d*:r[1-9]\d*$/.test(id)))throw new SupplierIntakeError('导入来源必须对应唯一原表行');
 return {sourceHash:value.sourceHash,rowIds:[...value.rowIds].sort()};
}
const view=(row:any)=>({id:String(row._id),version:row.version,beerId:row.beerId||null,fields:row.fields,missingFields:missingSupplierBeerFields(row.fields),snapshotHash:hash(row.fields),source:row.source||'supplier-maintained',sourceImages:row.sourceImages||[],...(row.importSource?{importSource:row.importSource}:{}),...(row.sharedMaster?{sharedMaster:row.sharedMaster}:{})});
export async function listSupplierLibrary(request:Request){
 try{
  const who=await libraryIdentity(request),params=new URL(request.url).searchParams;
  for(const key of params.keys())if(!['q','id','sourceHash','rowId'].includes(key)||params.getAll(key).length!==1)throw new SupplierIntakeError('资料库查询参数无效');
  const db:Db=await getDb(),q=(params.get('q')||'').trim();if(q.length>200)throw new SupplierIntakeError('搜索内容过长');
  const sourceLookup=params.has('sourceHash')||params.has('rowId')?checkedSupplierImportSource({sourceHash:params.get('sourceHash'),rowIds:[params.get('rowId')]}):undefined;
  const requested=params.get('id');if(requested&&(!/^[A-Za-z0-9._:-]{1,150}$/.test(requested)||params.has('q')||sourceLookup))throw new SupplierIntakeError('资料引用无效');
  const local=await db.collection('supplier_library').find({supplierId:who.supplierId,...(requested?{_id:requested as any}:sourceLookup?{'importSource.sourceHash':sourceLookup.sourceHash,'importSource.rowIds':sourceLookup.rowIds}:{})}).sort({updatedAt:-1}).limit(1000).toArray();
  const supplier=await db.collection('suppliers').findOne({_id:who.supplierId as any},{projection:{beerIds:1}}),links=[...new Set([...(await db.collection('purchases').distinct('beerId',{supplierId:who.supplierId})),...(Array.isArray(supplier?.beerIds)?supplier.beerIds.filter((id:unknown)=>typeof id==='string'):[])])];
  const rows=[...local];for(const beerId of requested||sourceLookup?[]:links){if(local.some(row=>row.beerId===beerId))continue;const row=await supplierLibraryReference(db,who,historyId(who.supplierId,beerId));if(row)rows.push(row as any);}
  for(const row of rows){if(row.beerId){const beer=await db.collection('beers').findOne({_id:row.beerId});if(beer)(row as any).sharedMaster={id:String(beer._id),name:beer.name,brewery:beer.brewery,description:beer.catalog?.['2']||'',englishName:beer.catalog?.['5']||'',abv:beer.abv,style:beer.styleLabel||beer.style,origin:beer.originLabel||beer.origin};}}
  const fresh=await libraryIdentity(request);if(fresh.authSessionId!==who.authSessionId||fresh.memberId!==who.memberId||fresh.supplierId!==who.supplierId||fresh.accountVersion!==who.accountVersion||fresh.supplierRole!==who.supplierRole)throw new SupplierAuthError('登录或权限已变化，请重试',401);const key=q.toLocaleLowerCase('en-US');return supplierReply({items:rows.filter(row=>!key||[row.fields?.beerName,row.fields?.englishName,row.fields?.brewery].some(value=>String(value||'').toLocaleLowerCase('en-US').includes(key))).map(view)});
 }catch(error){return supplierFailure(error);}
}
export async function saveSupplierLibrary(request:Request){
 try{
  const who=await libraryIdentity(request),input=await readSupplierJson(request,60000),key=request.headers.get('Idempotency-Key');
  if(!key||key.length>120||Object.keys(input).some(k=>!['id','version','fields','sourceImages','importSource'].includes(k))||input.id!==undefined&&typeof input.id!=='string'||input.id&&!Number.isSafeInteger(input.version))throw new SupplierIntakeError('资料库保存格式错误');
  const checked=validateSupplierFields(input.fields,{partial:true});if(!checked.ok)throw new SupplierIntakeError(checked.errors[0]?.message||'资料格式错误');
  if(checked.fields.supplierName!==who.name)throw new SupplierIntakeError('供应商身份以登录为准',403);
  const importSource=checkedSupplierImportSource(input.importSource);
  const fields=basic(checked.fields),sourceImages=checkedSupplierSourceImages(input.sourceImages),fingerprint=hash({id:input.id||null,version:input.version??null,fields,...(sourceImages!==undefined?{sourceImages}:{}),...(importSource?{importSource}:{})}),mutation=hash([who.supplierId,key]),db:Db=await getDb(),session=(await getClient()).startSession();
  let importReused=false;
  try{const result=await session.withTransaction(async()=>{
   importReused=false;await authorizeSupplierCommit(db,session,who);const collection=db.collection('supplier_library');
   const importId=importSource?'supplier-library-import-'+hash([who.supplierId,importSource.sourceHash,importSource.rowIds]):null;
   if(importId){const imported=await collection.findOne({supplierId:who.supplierId,$or:[{_id:importId as any},{'importSource.sourceHash':importSource!.sourceHash,'importSource.rowIds':importSource!.rowIds}]},{session});if(imported){importReused=true;return imported;}}
   const prior=await collection.findOne({supplierId:who.supplierId,$or:[{'lastMutation.key':mutation},{'mutations.key':mutation}]},{session});if(prior){const known=(prior.mutations||[]).find((entry:any)=>entry.key===mutation)||prior.lastMutation;if(known.fingerprint!==fingerprint)throw new SupplierIntakeError('同一请求标识不能保存不同资料',409);return prior;}
   let previous:any=input.id?await supplierLibraryReference(db,who,input.id as string,session):null;
   if(input.id&&!previous)throw new SupplierIntakeError('资料版本已变化，请重新读取',409);
   if(importSource&&previous?.importSource&&JSON.stringify(previous.importSource)!==JSON.stringify(importSource))previous=null;
   if(previous&&previous.version!==input.version)throw new SupplierIntakeError('资料版本已变化，请重新读取',409);
   for(const attachment of fields.attachments){const file=await db.collection('supplier_intake_files').findOne({_id:attachment.id,supplierId:who.supplierId,kind:'product-image'},{session});if(!file||file.name!==attachment.name||file.type!==attachment.type||file.size!==attachment.size)throw new SupplierIntakeError('图片归属或内容已变化',409);}
   const attached=new Set(fields.attachments.map((file:any)=>file.id));if(sourceImages?.some(image=>!attached.has(image.attachmentId)))throw new SupplierIntakeError('图片来源必须关联本款已授权的资料图',409);
   const origin=importSource||previous?.importSource;
   if(origin&&sourceImages?.some(image=>image.sourceHash!==origin.sourceHash||image.row!==Number(origin.rowIds[0].split(':r')[1])))throw new SupplierIntakeError('图片来源与本款原表行不一致',409);
   if(origin&&new Set([...(previous?.sourceImages||[]).filter((image:any)=>image.confirmation==='source-row-auto-associated'),...(sourceImages||[])].map((image:any)=>image.sheet)).size>1)throw new SupplierIntakeError('本款自动来源图片不能跨工作表',409);
   const sourceKey=(image:any)=>JSON.stringify([image.attachmentId,image.sourceImageId,image.sourceHash,image.sheet,image.row]),mergedSources=new Map((previous?.sourceImages||[]).filter((image:any)=>attached.has(image.attachmentId)).map((image:any)=>[sourceKey(image),image]));
   for(const image of sourceImages||[])mergedSources.set(sourceKey(image),{...image,confirmation:origin?'source-row-auto-associated':'user-reviewed'});if(mergedSources.size>6)throw new SupplierIntakeError('本款来源图片信息超过6条，请核对已有图片关联');
   const now=new Date(),value={_id:(previous?String(previous._id):importId||'supplier-library-'+randomUUID()) as any,supplierId:who.supplierId,...(previous?.beerId&&supplierSourceIdentityMatches(previous,fields)?{beerId:previous.beerId}:{}),fields,...(importSource?{importSource}:previous?.importSource?{importSource:previous.importSource}:{}),...(mergedSources.size?{sourceImages:[...mergedSources.values()]}:{}),version:(previous?.version||0)+1,createdAt:previous?.createdAt||now,createdBy:previous?.createdBy||(who as any).memberId||who.supplierId,updatedAt:now,lastMutation:{key:mutation,fingerprint},mutations:[...(previous?.mutations||[]),{key:mutation,fingerprint}]};
   await collection.replaceOne({_id:value._id,supplierId:who.supplierId},value,{session,upsert:true});return value;
  });return supplierReply({ok:true,item:view(result),...(importReused?{importReused:true}:{})});}finally{await session.endSession();}
 }catch(error){return supplierFailure(error);}
}
export function supplierMonthlyStatement(month:string,purchases:any[],kegs:any[],beers:any[],amounts:boolean,events:any[]=[]){
 const receiptDate=(keg:any)=>{if(typeof keg.arrived==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(keg.arrived)&&Number.isFinite(Date.parse(keg.arrived))&&new Date(keg.arrived).toISOString().slice(0,10)===keg.arrived)return {date:keg.arrived,source:'explicit-arrival-date'};if(keg.arrived)return null;const days=[...new Set(events.filter(event=>event.type==='receive'&&event.kegId===String(keg._id||keg.id)&&typeof event.occurredAt==='string'&&Number.isFinite(Date.parse(event.occurredAt))).map(event=>new Date(Date.parse(event.occurredAt)+8*3600000).toISOString().slice(0,10)))];return days.length===1?{date:days[0],source:'actual-receive-event'}:null;};
 const scopedKegs=kegs.filter(keg=>purchases.some(purchase=>String(purchase._id||purchase.id)===keg.purchaseId)),unresolvedReceiptCount=scopedKegs.filter(keg=>!receiptDate(keg)).length;
 const receipts:any[]=[];let totalCount=0,totalCents=0,unknownPriceCount=0;const associated=new Set<string>();
 for(const purchase of purchases){
  const received=scopedKegs.filter(k=>k.purchaseId===String(purchase._id||purchase.id)).map(keg=>({...keg,actualReceipt:receiptDate(keg)})).filter(k=>k.actualReceipt?.date.slice(0,7)===month),groups=new Map<string,any[]>();
  for(const keg of received)groups.set(keg.actualReceipt.date,[...(groups.get(keg.actualReceipt.date)||[]),keg]);
  for(const [date,items] of groups){const id=String(purchase._id||purchase.id),unit=purchaseAmountCents(purchase.purchasePrice);associated.add(purchase.orderRef?.id||id);totalCount+=items.length;if(unit===null)unknownPriceCount+=items.length;else totalCents+=unit*items.length;
   receipts.push({purchaseId:id,orderId:purchase.orderRef?.id||id,orderNumber:purchase.orderRef?.number||id,beerId:purchase.beerId,beerName:beers.find(beer=>String(beer._id||beer.id)===purchase.beerId)?.name||'酒款',receivedDate:date,dateSources:[...new Set(items.map(item=>item.actualReceipt.source))],count:items.length,liters:purchase.liters,...(amounts?{unitPrice:unit===null?null:(unit/100).toFixed(2),amount:unit===null?null:(unit*items.length/100).toFixed(2)}:{})});
  }
 }
 const orders:any[]=[];
 if(amounts)for(const orderId of associated){const lines=purchases.filter(p=>(p.orderRef?.id||String(p._id||p.id))===orderId),money=lines.map(purchasePaymentProgress),known=money.every(item=>item.totalCents!==null&&item.paidCents!==null),total=money.reduce((n,item)=>n+Number(item.totalCents||0),0),paid=money.reduce((n,item)=>n+Number(item.paidCents||0),0);orders.push({orderId,orderNumber:lines[0].orderRef?.number||orderId,orderTotal:known?(total/100).toFixed(2):null,cumulativePaid:known?(paid/100).toFixed(2):null,cumulativeUnpaid:known?((total-paid)/100).toFixed(2):null,paymentBasis:'原采购明细累计付款记录及历史已付状态；不是本月付款分摊'});}
 return {month,unresolvedReceiptCount,...(unresolvedReceiptCount?{unresolvedMessage:'有'+unresolvedReceiptCount+'桶的历史实收日期无法由逐桶到货日期或实际入库事件证明，未猜测归月；请由门店核对。'}:{}),receipts:receipts.sort((a,b)=>a.receivedDate.localeCompare(b.receivedDate)),totalCount,...(amounts?{monthlySupplyAmount:(totalCents/100).toFixed(2),unknownPriceCount,orderPayments:orders}:{})};
}
export async function readSupplierStatement(request:Request){
 try{
  const who=await libraryIdentity(request),db:Db=await getDb(),month=new URL(request.url).searchParams.get('month')||new Date(Date.now()+8*3600000).toISOString().slice(0,7);if(!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month))throw new SupplierIntakeError('请选择有效月份');
  const session=(await getClient()).startSession();
  let snapshot:{purchases:any[];kegs:any[];events:any[];beers:any[]};
  try{snapshot=(await session.withTransaction(async()=>{
   // Scoped reads share one database moment; a price edit and receipt cannot mix across queries.
   const inside=await supplierActor(request,{db,session});
   if(!inside||inside.authSessionId!==who.authSessionId||inside.memberId!==who.memberId||inside.supplierId!==who.supplierId||inside.accountVersion!==who.accountVersion||inside.supplierRole!==who.supplierRole)throw new SupplierAuthError('登录或权限已变化，请重试',401);
   const purchases=await db.collection('purchases').find({supplierId:inside.supplierId},{session}).toArray(),purchaseIds=purchases.map(p=>String(p._id)),beerIds=[...new Set(purchases.map(p=>p.beerId))];
   const kegs=await db.collection('kegs').find({purchaseId:{$in:purchaseIds}},{session}).toArray(),unknownDateIds=kegs.filter(keg=>!keg.arrived).map(keg=>String(keg._id));
   const events=unknownDateIds.length?await db.collection('keg_events').find({type:'receive',kegId:{$in:unknownDateIds}},{session,projection:{kegId:1,type:1,occurredAt:1}}).toArray():[];
   const beers=await db.collection('beers').find({_id:{$in:beerIds}},{session,projection:{_id:1,name:1}}).toArray();
   return {purchases,kegs,events,beers};
  },{readConcern:{level:'snapshot'}}))!;}finally{await session.endSession();}
  // Recheck outside the historical snapshot before publishing, preserving revocation and role cropping.
  const fresh=await libraryIdentity(request);if(fresh.authSessionId!==who.authSessionId||fresh.memberId!==who.memberId||fresh.supplierId!==who.supplierId||fresh.accountVersion!==who.accountVersion||fresh.supplierRole!==who.supplierRole)throw new SupplierAuthError('登录或权限已变化，请重试',401);
  return supplierReply(supplierMonthlyStatement(month,snapshot.purchases,snapshot.kegs,snapshot.beers,fresh.supplierRole==='admin',snapshot.events));
 }catch(error){return supplierFailure(error);}
}
