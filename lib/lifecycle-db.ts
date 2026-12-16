import {paidUnitPrice} from './paid-unit-price';
import {emitObservation} from './operations-observation-server';
import {createHash,randomUUID} from 'node:crypto';
import {GridFSBucket,type Db,type ClientSession} from 'mongodb';
import {getClient,getDb} from '../scripts/mongo.mjs';
import {readStoreWithRelated} from '../db/store';
import {authorizeCommit,authorizeOrderCommit,requireOrderPermissions,audit,requirePermissions,type AuthorizedActor} from './authorization';
import {confirmMenuPreparation} from './table-order-catalog';
import {isDeveloper} from './permissions';
import type {Permission} from './permissions';
import {scopedPreparationBeer,scopedPreparationBeerDraft,scopedPreparationInput,scopedPreparationPlan,scopedPreparationPosterRefs} from './scoped-order-preparation';
import type {Beer} from './domain';
import {beerAbvIssue} from './beer-information';
import type {Purchase} from './procurement';
import {pricingConfiguration} from './pricing';
import {validateLocalImageReferences} from './image-reference-db';
import {lifecycleBeerVersion,lifecycleContainer,lifecycleCup,lifecycleHash,lifecycleInteger,lifecyclePlanId,lifecyclePosterDraft,lifecyclePricing,lifecyclePurchaseVersion,lifecycleText,lifecycleSupplierVersion,lifecycleValidity} from './lifecycle';
import type {LifecycleAsset,LifecyclePlan,LifecyclePoster,LifecycleResponse} from './lifecycle-types';
import {allPosterTemplates as templates} from './poster-template-versions';
import {lifecyclePosterPriceIncluded,lifecyclePosterPriceText} from './lifecycle-poster';
import type {PosterEdits} from './poster-renderer';
import {validPosterEdit} from './poster-typography';
import {validPosterLayerEdits} from './poster-layers';
import {validBrief} from './poster-copy';
import {COPY_KEYS} from './poster-layout';
import {posterTemplateFitsCup,resolvePricingCup,pricingCupCatalogDefault} from './cup-template-link';
import {purchaseOrders} from './purchase-orders';
import {catalogInventoryPurchaseLine} from './catalog-inventory';

export const LIFECYCLE_READ_PERMISSIONS:Permission[]=['purchase.view','beer.view','catalog.view','supplier.view'];
export const lifecyclePermissions=(action:string):Permission[]=>[...LIFECYCLE_READ_PERMISSIONS,...(action==='save-pricing'?['purchase.edit' as const]:action==='confirm-beer'?['beer.edit' as const]:['catalog.edit' as const,'files.write' as const])];
const clean=<T>(document:any):T=>{const {_id,order,lifecycleFence,...value}=document;return value as T;};
const planDocument=(document:any):LifecyclePlan=>{const {_id,...plan}=document;return plan;};
const sanitize=(plan:LifecyclePlan)=>{const {validity,posterArchives,...saved}=plan;return saved;};
export class LifecycleConflict extends Error {status=409;}
function conflict(condition:unknown,message:string):asserts condition{if(!condition)throw new LifecycleConflict(message);}

export async function readLifecycle(user:AuthorizedActor,query:{planId?:string;purchaseId?:string;beerId?:string}={}):Promise<LifecycleResponse>{
 requirePermissions(user,LIFECYCLE_READ_PERMISSIONS);
 const snapshot=await readStoreWithRelated(user.id,async(db,session,{state})=>{
  const filter:any={};if(query.planId)filter.id=query.planId;if(query.purchaseId)filter.purchaseId=query.purchaseId;if(query.beerId)filter.beerId=query.beerId;
  const documents=await db.collection('lifecycle_plans').find(filter,{session}).sort({updatedAt:-1}).toArray();
  const cups=(await db.collection('catalog_cups').find({},{session}).sort({name:1}).toArray()).map((c:any)=>({id:String(c.id||c._id),name:String(c.name)}));
  const suppliers=await db.collection('suppliers').find({},{session}).project({_id:1,version:1,purchaseLinkRevisions:1}).toArray();
  const plans:LifecyclePlan[]=[];
  for(const document of documents){const plan=planDocument(document),supplier=suppliers.find(s=>String(s._id)===plan.purchaseSnapshot.supplierId);const history=await db.collection('lifecycle_versions').find({planId:plan.id,action:'archive-poster'},{session}).sort({version:-1}).toArray();plans.push({...plan,validity:lifecycleValidity(plan,state.purchases.find(p=>p.id===plan.purchaseId),state.beers.find(b=>b.id===plan.beerId),cups,lifecycleSupplierVersion(supplier)),posterArchives:history.map(item=>item.plan.poster).filter(Boolean)});}
  const sourcePurchases=state.purchases.filter(p=>(!query.purchaseId||p.id===query.purchaseId)&&(!query.beerId||p.beerId===query.beerId)&&(!query.planId||plans.some(plan=>plan.purchaseId===p.id)));
  const supplierSources=sourcePurchases.length?await db.collection('supplier_intake_submissions').find({realm:'supplier','items.purchaseId':{$in:sourcePurchases.map(p=>p.id)}},{session,projection:{_id:1,realm:1,supplierId:1,items:1,shipments:1,logisticDecisions:1}}).toArray():[];
  const sources=sourcePurchases.map(p=>({arrival:(()=>{const {purchaseId,ordered,received,canceled,outstanding,needsReview,reason}=catalogInventoryPurchaseLine(p,supplierSources);return {purchaseId,ordered,received,canceled,outstanding,needsReview,reason};})(),purchaseId:p.id,beerId:p.beerId,beerVersion:state.beers.some(b=>b.id===p.beerId)?lifecycleBeerVersion(state.beers.find(b=>b.id===p.beerId)!):'',purchaseVersion:lifecyclePurchaseVersion(p),supplierVersion:lifecycleSupplierVersion(suppliers.find(s=>String(s._id)===p.supplierId)),purchaseCost:paidUnitPrice(p),liters:p.liters,containerId:lifecycleContainer(p.liters),beerName:state.beers.find(b=>b.id===p.beerId)?.name||''}));
  const imports=(await db.collection('purchase_import_sources').find({'registered.purchaseIds':{$exists:true}},{session,projection:{_id:1,name:1,'registered.purchaseIds':1}}).toArray()).map((item:any)=>({id:String(item._id),name:item.name,registered:item.registered}));
  return {plans,cups,sources,orderGroups:purchaseOrders(state,{imports})};
 });
 return {...snapshot.related,revision:snapshot.revision,ruleSet:pricingConfiguration()};
}

const scopedOrderQuery = {beerId:{$type:'string',$ne:''}} as const;
export async function readScopedPreparation(user:AuthorizedActor,query:{planId?:string;purchaseId?:string;beerId?:string}={}){
 requirePermissions(user,['prep.order']);
 const snapshot=await readStoreWithRelated(user.id,async(db,session,{state})=>{
  const beers=new Map(state.beers.map(beer=>[beer.id,beer]));
  const eligible=state.purchases.filter(p=>p.beerId&&beers.has(p.beerId)&&(!query.purchaseId||p.id===query.purchaseId)&&(!query.beerId||p.beerId===query.beerId)&&(!query.planId||lifecyclePlanId(p.id,p.beerId)===query.planId));
  const cups=(await db.collection('catalog_cups').find({},{session,projection:{id:1,name:1}}).sort({name:1}).toArray()).map(c=>({id:String(c.id||c._id),name:String(c.name)}));
  const suppliers=eligible.length?await db.collection('suppliers').find({},{session,projection:{_id:1,version:1,purchaseLinkRevisions:1}}).toArray():[];
  const supplierVersions=new Map(suppliers.map(s=>[String(s._id),lifecycleSupplierVersion(s)]));
  const ids=eligible.map(p=>lifecyclePlanId(p.id,p.beerId));
  const records=ids.length?await db.collection('lifecycle_plans').find({id:{$in:ids}},{session}).toArray():[];
  const plansById=new Map(records.map(item=>[item.id,planDocument(item)]));
  const archives=ids.length?await db.collection('lifecycle_versions').find({planId:{$in:ids},action:'archive-poster'},{session,projection:{planId:1,'plan.poster':1}}).sort({version:-1}).toArray():[];
  const historyByPlan=new Map<string,LifecyclePoster[]>();
  for(const item of archives){const poster=item.plan?.poster as LifecyclePoster|undefined;if(poster){const list=historyByPlan.get(item.planId)||[];list.push(poster);historyByPlan.set(item.planId,list);}}
  const orders=eligible.map(p=>{
   const current=beers.get(p.beerId)!,beer=scopedPreparationBeer(current),supplierVersion=supplierVersions.get(p.supplierId)??-1,existing=plansById.get(lifecyclePlanId(p.id,p.beerId));
   const plan=existing&&existing.purchaseId===p.id&&existing.beerId===p.beerId?scopedPreparationPlan({...existing,validity:lifecycleValidity(existing,p,current,cups,supplierVersion),posterArchives:historyByPlan.get(existing.id)||[]}):null;
   return {purchaseId:p.id,beerId:p.beerId,beerName:beer.name,liters:p.liters,beerVersion:lifecycleBeerVersion(current),purchaseVersion:lifecyclePurchaseVersion(p),supplierVersion,beer:{...beer,englishName:beer.catalog?.['5']||''},plan};
  });
  return {cups,orders,plans:orders.flatMap(order=>order.plan?[order.plan]:[])};
 });
 return {...snapshot.related,revision:snapshot.revision,userId:user.id};
}

/** Archived downloads inherit the currently associated order, not a global files grant. */
export async function scopedLifecycleAssetAllowed(db:Db,archive:any,planId:string){
 const purchaseId=archive?.plan?.purchaseId,beerId=archive?.plan?.beerId;
 if(!purchaseId||!beerId||lifecyclePlanId(purchaseId,beerId)!==planId)return false;
 const purchase=await db.collection('purchases').findOne({_id:purchaseId,...scopedOrderQuery},{projection:{beerId:1}});
 if(!purchase||purchase.beerId!==beerId)return false;
 return !!await db.collection('beers').findOne({_id:beerId},{projection:{_id:1}});
}

export type StagedLifecycleAsset={document:any;asset:LifecycleAsset;retainForUnknown?:boolean};
export async function stageLifecycleAsset(db:Db,kind:'png'|'psd',file:File):Promise<StagedLifecycleAsset>{
 const limit=(kind==='png'?20:150)*1024*1024;if(file.size<1||file.size>limit)throw Error(`${kind.toUpperCase()}文件须在${kind==='png'?20:150}MiB以内`);
 const bytes=Buffer.from(await file.arrayBuffer());
 if(kind==='png'?!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes.length<26||bytes.toString('ascii',0,4)!=='8BPS'||bytes.readUInt16BE(4)!==1)throw Error('海报文件类型与内容不匹配');
 const id=randomUUID(),mimeType=kind==='png'?'image/png':'image/vnd.adobe.photoshop',sha256=createHash('sha256').update(bytes).digest('hex'),filename=`poster-${id}.${kind}`;
 const bucket=new GridFSBucket(db,{bucketName:'lifecycle_asset_data'}),stream=bucket.openUploadStream(filename,{metadata:{mimeType,sha256}});
 try{await new Promise<void>((resolve,reject)=>{stream.once('finish',resolve);stream.once('error',reject);stream.end(bytes);});}catch(error){await bucket.delete(stream.id).catch(()=>{});throw error;}
 return {document:{_id:id,fileId:stream.id,id,kind,mimeType,size:bytes.length,sha256,filename},asset:{id,url:'/api/lifecycle/assets/'+id,mimeType,size:bytes.length,sha256,filename}};
}
export async function discardLifecycleAssets(staged:StagedLifecycleAsset[]){
 // Cleanup is not allowed to destroy a committed asset after a lost commit
 // acknowledgement. An inconclusive metadata read preserves the staged file.
 let db:Db;try{db=await getDb();}catch{return;}
 const bucket=new GridFSBucket(db,{bucketName:'lifecycle_asset_data'});
 for(const asset of staged)try{const published=await db.collection('lifecycle_assets').findOne({fileId:asset.document.fileId});if(published||asset.retainForUnknown)continue;await bucket.delete(asset.document.fileId);}catch{/* An uncertain cleanup outcome must leave the original recoverable. */}
}

function posterInput(p:any,plan:LifecyclePlan){
 const templateId=lifecycleText(p.templateId,'海报模板ID'),template=templates.find(t=>t.id===templateId);if(!template)throw Error('海报模板已不存在');
 const draft=lifecyclePosterDraft(p.draft),selection=draft.beer as any;
 if(!posterTemplateFitsCup(plan.cup,template,draft.specialTemplateSelected===true))throw Error('海报背景与已确认杯型不对应，请选择匹配模板；合酿模板需单独选择并核对');
 if(draft.templateId!==templateId||!draft.edits||typeof draft.edits!=='object'||Array.isArray(draft.edits)||!Object.values(draft.edits).every(edit=>validPosterEdit(edit as any))||draft.layers!==undefined&&(!draft.layers||typeof draft.layers!=='object'||Array.isArray(draft.layers)||!Object.values(draft.layers).every(validPosterLayerEdits))||draft.brief!==undefined&&!validBrief(draft.brief)||draft.manualKeys!==undefined&&(!Array.isArray(draft.manualKeys)||draft.manualKeys.some(key=>!COPY_KEYS.includes(key as any))))throw Error('海报编辑内容格式无效，无法恢复；请重新核对文字、图层和酒款依据');
 if(!selection||typeof selection.id!=='string'||typeof selection.name!=='string'||selection.name.length>500||typeof selection.status!=='string')throw Error('海报酒款选择格式无效');
 if(!selection||(selection.masterId||String(selection.id||'').replace(/^beer:/,''))!==plan.beerId)throw Error('海报必须使用本准备方案的同ID酒款');
 if(template.layoutVersion&&draft.priceField!=='price')throw Error('新版模板请使用独立杯型 / 容量 / 价格区域，产地 / ABV / IBU 保留酒款资料');
 if(draft.priceText!==lifecyclePosterPriceText(plan)||!draft.edits||typeof draft.edits!=='object'||!lifecyclePosterPriceIncluded(plan,template,draft.edits as PosterEdits,draft.priceField))throw Error('请将本方案杯型与价格放入可见海报文字区并核对');
 if(!Array.isArray(p.originalRefs)||p.originalRefs.length>20||p.originalRefs.some((ref:unknown)=>typeof ref!=='string'||ref.length>250||!/^\/(?:posters\/[a-zA-Z0-9_./-]+|api\/beer-images\/[a-f0-9-]{36})$/.test(ref)||ref.includes('..')))throw Error('海报原件引用只支持系统模板和图库');
 const originalRefs=[...new Set<string>(p.originalRefs)];
 if(typeof draft.artwork!=='string'||draft.artwork!==''&&!/^\/api\/beer-images\/[a-f0-9-]{36}$/.test(draft.artwork))throw Error('海报酒标只接受系统图库原件引用');
 if(typeof draft.artwork==='string'&&draft.artwork&&!originalRefs.includes(draft.artwork))throw Error('请将当前酒标原件加入备存引用');
 if(!originalRefs.includes(template.background))throw Error('海报备存缺少模板原件引用');
 return {templateId,templateSnapshot:structuredClone(template),templateVersion:lifecycleHash(template),draft,originalRefs};
}

export async function saveLifecycle(user:AuthorizedActor,p:any,key:string,staged:StagedLifecycleAsset[]=[],transaction?:{db:Db;session:ClientSession},scope:'legacy'|'staff-order'='legacy'){
 const scoped=scope==='staff-order';if(scoped){p=scopedPreparationInput(p);requirePermissions(user,['prep.order']);}
 if(!['save-pricing','confirm-beer','archive-poster'].includes(p?.action))throw Error('生命周期操作无效');
 const orderPermissions=lifecyclePermissions(p.action);
 if(!scoped)requireOrderPermissions(user,orderPermissions);
 const needed=[...(p.rememberCup===true?['beer.edit' as const]:[]),...(p.createCatalogCup===true?['catalog.edit' as const]:[])];
 requirePermissions(user,needed);
 lifecycleText(key,'请求标识',120);const revision=lifecycleInteger(p.revision,'门店版本'),expectedVersion=lifecycleInteger(p.expectedVersion,'准备版本');
 const token=`${user.id}:${scoped?'staff-preparation':'lifecycle'}:${key}`,fingerprint=lifecycleHash({payload:p,assets:staged.map(({asset})=>({mimeType:asset.mimeType,size:asset.size,sha256:asset.sha256}))});
 const db=transaction?.db||await getDb(),session=transaction?.session||(await getClient()).startSession();
 try{
  const work=async()=>{
   const fresh=scoped?await authorizeCommit(db,session,user,['prep.order']):await authorizeOrderCommit(db,session,user,orderPermissions);requirePermissions(fresh,needed);
   const prior=await db.collection('idempotency_requests').findOne({_id:token as any},{session});
   if(prior){conflict(prior.hash===fingerprint,'同一请求标识不能提交不同内容');return {...prior.result,reused:true};}
   const meta=await db.collection('store_meta').findOne({_id:'main' as any},{session});conflict(meta?.revision===revision,'系统资料已更新，请刷新后重新核对');
   const id=p.action==='save-pricing'?lifecyclePlanId(lifecycleText(p.purchaseId,'采购ID'),lifecycleText(p.beerId,'酒款ID')):lifecycleText(p.planId,'准备ID');
   const previousDocument=await db.collection('lifecycle_plans').findOne({_id:id as any},{session}),previous=previousDocument?planDocument(previousDocument):null;
   conflict((previous?.version||0)===expectedVersion,'准备方案版本冲突，请刷新后重新核对');
   if(p.action!=='save-pricing')conflict(previous,'准备方案已不存在');
   const purchaseId=p.action==='save-pricing'?p.purchaseId:previous!.purchaseId,beerId=p.action==='save-pricing'?p.beerId:previous!.beerId;
   const purchaseDocument=await db.collection('purchases').findOne({_id:purchaseId},{session});conflict(purchaseDocument&&purchaseDocument.beerId===beerId,'采购与酒款不对应，请重新选择同一笔采购');
   const purchase=clean<Purchase>(purchaseDocument),purchaseVersion=lifecyclePurchaseVersion(purchase);
   conflict(typeof p.purchaseVersion==='string'&&p.purchaseVersion===purchaseVersion,'采购版本已更新，请重新核对成本、容量及订单');
   const supplier=await db.collection('suppliers').findOne({_id:purchase.supplierId as any},{session});conflict(supplier&&lifecycleSupplierVersion(supplier)===p.supplierVersion,'供应商版本冲突，请刷新后重新核对');
   const beerDocument=await db.collection('beers').findOne({_id:beerId},{session});conflict(beerDocument,'同ID酒款主档已不存在');const beer=clean<Beer>(beerDocument);
   const cups=(await db.collection('catalog_cups').find({},{session}).toArray()).map((c:any)=>({id:String(c.id||c._id),name:String(c.name)}));
   const at=new Date().toISOString();let plan:LifecyclePlan;
   if(p.action==='save-pricing'){
    if(p.createCatalogCup===true){
     if(p.rememberCup!==true)throw Error('新增杯型须与当前明确选择一同保存');
     const standard=pricingCupCatalogDefault(String(p.selectedCupId));if(!standard)throw Error('请先明确选择有效杯型');
     const link=resolvePricingCup(String(p.selectedCupId),cups,String(p.catalogCupId||''));
     if(link.status==='ambiguous')throw Error('存在多个对应杯型，请在当前步骤明确选择');
     if(link.status==='missing'){
      if(p.catalogCupId&&p.catalogCupId!==standard.id)throw Error('新杯型与所选卡片不对应');
      await db.collection('catalog_cups').updateOne({_id:standard.id as any},{$setOnInsert:{...standard,createdAt:new Date(at),createdBy:user.id}},{upsert:true,session});
      const saved=await db.collection('catalog_cups').findOne({_id:standard.id as any},{session});
      conflict(saved?.id===standard.id&&saved?.name===standard.name,'杯型资料已变化，请重新核对');cups.push(standard);
     }
    }
    const cup=lifecycleCup(p.selectedCupId,p.catalogCupId,cups);
    if(p.rememberCup===true){
     conflict(p.expectedBeerVersion===lifecycleBeerVersion(beer),'酒款主档已变化，请重新核对后保存杯型');
     beer.catalog={...beer.catalog,'10':cup.catalogCupName};beer.catalogCupId=cup.catalogCupId;
     await db.collection('beers').updateOne({_id:beerId},{$set:{catalog:beer.catalog,catalogCupId:beer.catalogCupId}},{session});
    }
    const costAdjustment=scoped?'none':(p.costAdjustment??'none');
    // A cup-only save from an older client keeps this exact source's manual
    // prices. Explicit null clears them; a changed source or cost basis cannot
    // inherit an override from a different calculation.
    const manualPrices=Object.hasOwn(p,'manualPrices')?p.manualPrices:previous?.purchaseVersion===purchaseVersion&&previous.pricing.inputSnapshot.costAdjustment===costAdjustment?previous.pricing.inputSnapshot.manualPrices:null;
    plan={id,version:expectedVersion+1,pricingVersion:expectedVersion+1,purchaseId,beerId,purchaseVersion,supplierVersion:lifecycleSupplierVersion(supplier),purchaseSnapshot:purchase,pricing:lifecyclePricing(purchase,p.selectedCupId,costAdjustment,manualPrices),cup:lifecycleCup(p.selectedCupId,p.catalogCupId,cups),beerConfirmation:null,poster:null,createdAt:previous?.createdAt||at,createdBy:previous?.createdBy||user.id,updatedAt:at,updatedBy:user.id};
   }else{
    const validity=lifecycleValidity(previous!,purchase,beer,cups,lifecycleSupplierVersion(supplier));conflict(validity.purchaseCurrent&&validity.cupCurrent,'采购或杯型资料已更新，请先重新保存定价与杯型');
    plan={...sanitize(previous!),version:expectedVersion+1,updatedAt:at,updatedBy:user.id};
    if(p.action==='confirm-beer'){
     const supplierTask=await db.collection('supplier_preparation_tasks').findOne({purchaseId,status:'pending'},{session});conflict(!supplierTask,'供应商回传资料尚待准备核对，请先在本页完成对应资料核对任务');
     const sourceHash=lifecycleBeerVersion(beer);
     conflict((!scoped&&p.expectedBeerVersion===undefined)||p.expectedBeerVersion===sourceHash,'酒款主档已变化，请重新核对当前资料后确认');
     const confirmation=scoped?scopedPreparationBeerDraft(p.details,beer):beer;
     const abvIssue=beerAbvIssue(confirmation.abv,{required:true});if(abvIssue)throw Error(abvIssue+'；请先在酒款资料中补全并保存，再确认本单资料。');
     await validateLocalImageReferences(db,[confirmation.imageUrl,...Object.values(confirmation.catalog||{})],session);
     if(!scoped){
      if(p.menu!==undefined && !isDeveloper(fresh)) throw Error('仅开发人员可设置点单商品');
      await confirmMenuPreparation(db,session,plan,beer,p.menu);
     }
     plan.beerConfirmation={beerId,snapshot:confirmation,snapshotHash:lifecycleBeerVersion(confirmation),...(scoped?{sourceHash}:{}),confirmedAt:at,confirmedBy:user.id};plan.poster=null;
    }else{
     conflict(validity.beerCurrent,'同ID酒款资料已更新，请先重新确认酒款资料');
     const input=posterInput(p,plan);if(scoped)scopedPreparationPosterRefs(input.originalRefs,scopedPreparationBeer(plan.beerConfirmation!.snapshot),input.templateSnapshot);await validateLocalImageReferences(db,input.originalRefs,session);
     const latest=await db.collection('lifecycle_versions').find({planId:id,action:'archive-poster'},{session}).sort({version:-1}).limit(1).toArray();
     const exportVersion=(latest[0]?.plan?.poster?.exportVersion||0)+1,archiveId=randomUUID();
     const contentHash=lifecycleHash(input),assets:LifecyclePoster['assets']=previous!.poster?.contentHash===contentHash?{...previous!.poster.assets}:{};for(const item of staged){assets[item.document.kind as 'png'|'psd']=item.asset;await db.collection('lifecycle_assets').insertOne({...item.document,planId:id,archiveId,exportVersion,createdAt:new Date(at),createdBy:user.id},{session});}
     plan.poster={...input,contentHash,archiveId,exportVersion,assets,archivedAt:at,archivedBy:user.id,beerSnapshotHash:plan.beerConfirmation!.snapshotHash,pricingVersion:plan.pricingVersion};
    }
   }
   const locked=await db.collection('store_meta').updateOne({_id:'main' as any,revision},{$inc:{revision:1},$set:{updatedAt:new Date()}},{session});conflict(locked.matchedCount,'系统版本冲突，请刷新后重试');
   await db.collection('suppliers').updateOne({_id:supplier._id,version:supplier.version},{$inc:{lifecycleFence:1}},{session});
   if(previous)await db.collection('lifecycle_plans').replaceOne({_id:id as any,version:expectedVersion},{...plan,_id:id as any},{session});else await db.collection('lifecycle_plans').insertOne({...plan,_id:id as any},{session});
   await db.collection('lifecycle_versions').insertOne({_id:`${id}:${plan.version}` as any,planId:id,version:plan.version,action:p.action,plan,createdAt:new Date(at),createdBy:user.id},{session});
   const output={ok:true,plan:scoped?{...plan,validity:lifecycleValidity(plan,purchase,beer,cups,lifecycleSupplierVersion(supplier))}:plan,revision:revision+1,beerVersion:lifecycleBeerVersion(beer),...(p.rememberCup===true?{beer}:{} )};await db.collection('idempotency_requests').insertOne({_id:token as any,key:token,hash:fingerprint,result:output},{session});
   await audit(db,session,fresh,(scoped?'staff-preparation.':'lifecycle.')+p.action,id,{version:plan.version,purchaseId,beerId,assetIds:staged.map(item=>item.asset.id)});return output;
  };
  const result=transaction?await work():await session.withTransaction(work,{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
  if((result as any)?.reused&&staged.length)await discardLifecycleAssets(staged);
  if(!transaction&&result)emitObservation(user,{module:'preparation',type:'committed',action:'lifecycle.'+p.action,entity:{type:'plan',id:result.plan.id},businessKey:`${user.id}:lifecycle:${key}`});
  return result!;
 }catch(error){if(staged.length){const controlled=error instanceof LifecycleConflict||error instanceof Error&&['PermissionError','PricingError'].includes(error.constructor.name);if(!controlled&&(!scoped||error instanceof Error&&/Mongo|network|socket|connection|transaction/i.test(error.name+' '+error.message)))for(const item of staged)item.retainForUnknown=true;await discardLifecycleAssets(staged);}throw error;}finally{if(!transaction)await session.endSession();}
}

/** A multi-line preparation batch retains each line's exact fields and version.
 * One outer snapshot transaction rolls every line back on any conflict. */
export async function saveLifecycleBatch(user:AuthorizedActor,items:Record<string,unknown>[],revision:number,key:string){
 if(!Array.isArray(items)||items.length<1||items.length>8||items.some(item=>!['save-pricing','confirm-beer'].includes(String(item.action))))throw Error('整批准备仅支持1–8款定价或资料确认；海报必须逐款预览确认');
 const db=await getDb(),session=(await getClient()).startSession(),token=`${user.id}:lifecycle:${key}`,fingerprint=lifecycleHash({items,revision});
 try{const output=(await session.withTransaction(async()=>{
  const needed=[...new Set(items.flatMap(item=>lifecyclePermissions(String(item.action))))];await authorizeOrderCommit(db,session,user,needed);
  const prior=await db.collection('idempotency_requests').findOne({_id:token as any},{session});if(prior){conflict(prior.hash===fingerprint,'同一批次请求标识不能修改内容');return {...prior.result,reused:true};}
  const results=[];for(const [index,item] of items.entries())results.push(await saveLifecycle(user,{...item,revision:revision+index},`${key}:line:${index}`,[],{db,session}));
  const result={ok:true,plans:results.map(item=>item.plan),revision:revision+items.length};await db.collection('idempotency_requests').insertOne({_id:token as any,key:token,hash:fingerprint,result},{session});return result;
 },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}}))!;for(const plan of output.plans)emitObservation(user,{module:'preparation',type:'committed',action:'lifecycle.batch',entity:{type:'plan',id:plan.id},businessKey:`${user.id}:lifecycle:${key}:${plan.id}`});return output;}finally{await session.endSession();}
}
