import {inventoryShipmentSources} from '@/lib/inventory-shipment-sources';
import {beerBoard,optionalBeerBoard} from '@/lib/beer-board';
import {observeRequestHandler} from '@/lib/operations-observation-server';
import {catalogInventoryByBeer} from '@/lib/catalog-inventory';
import {can,type Permission} from '@/lib/permissions';
import {visibleCatalog} from '@/lib/visibility';
import {requirePermissions,authorizeCommit,audit,PermissionError,authorizedTransaction} from '@/lib/authorization';
import {GridFSBucket} from 'mongodb';
import {imageConfirmationChoice} from '@/lib/catalog-image-confirmation';
import {fetchReviewedImage,reviewedImageUrl,imageFilename} from '@/lib/beer-image-storage';
import {stageBeerImage} from '@/lib/beer-image-db';
import {validateLocalImageReferences} from '@/lib/image-reference-db';
import {createHash} from 'node:crypto';
import {actor,sameOrigin} from '@/lib/auth';
import {getDb} from '@/scripts/mongo.mjs';
import {readStore,readStoreWithRelated,saveStore} from '@/db/store';
import {command} from '@/lib/domain';
import {beerAbvIssue,optionalBeerEnglishName,optionalBeerIbu} from '@/lib/beer-information';
import {catalogLabelFields,optionName,referenceLabels} from '@/lib/catalog-options';
import {catalogValues,catalogBeer,catalogCupId,operationalFields,reconcileCatalogPurchasePrices,type CatalogRow} from '@/lib/catalog';
import {readBeerMatchDecisions} from '@/lib/catalog-match-db';
import {catalogLifecycleSources} from '@/lib/catalog-lifecycle';
import type {LifecyclePlan} from '@/lib/lifecycle-types';
import {classificationOption,selectedClassificationLabel,type ClassificationOption} from '@/lib/catalog-classifications';
import {withImageInfo} from '@/lib/catalog-adoption-db';
import {textConfirmationChoice} from '@/lib/catalog-confirmation';
import {readSearchDraft} from '@/lib/catalog-search-draft-db';
import {catalogSaveReason,saveCatalogNameProvenance,CatalogNameSaveError} from '@/lib/catalog-name-save-db';
import {FIXED_SUPPLIERS} from '@/lib/fixed-suppliers';
export const runtime='nodejs';export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(request:Request){
 const user=await actor(request);if(!user)return reply({message:'请先登录'},401);
 try{
  if(!can(user,'catalog.view'))return reply({message:'未获工作表查看权限'},403);
  const {revision,related}=await readStoreWithRelated(user.id,async(db,session,{state})=>{
  const docs=await db.collection('catalog_research').find({},{session}).sort({order:1}).toArray();
  const suppliers=await db.collection<{name:string;status:string;version:number}>('suppliers').find({},{session}).sort({name:1}).toArray();
  const cups=await db.collection('catalog_cups').find({},{session}).sort({name:1}).toArray();
  const optionDocs=await db.collection('catalog_options').find({},{session}).sort({createdAt:1,_id:1}).toArray();
  const hidden=await db.collection('catalog_hidden_beers').find({},{session}).project({_id:1}).toArray();
  const saved=docs.map(({_id,...d}:any)=>({...d,id:String(_id),version:d.version||0})) as unknown as CatalogRow[];
  const rows:CatalogRow[]=[...saved,...state.beers.filter(b=>!hidden.some((h:any)=>String(h._id)===b.id)&&!saved.some(r=>r.beerId===b.id)).map(b=>({id:`beer:${b.id}`,beerId:b.id,version:0,values:Array(30).fill(''),status:'已关联酒款'}))];
  const options:Record<number,string[]>={};for(const option of optionDocs){if(catalogLabelFields.includes(option.field as any)&&typeof option.name==='string'){(options[option.field]??=[]).push(option.name);}}
  const classifications:ClassificationOption[]=[];for(const option of optionDocs){if(option.kind)try{classifications.push(classificationOption(option));}catch{}}
  const shipmentSources=can(user,'purchase.view')&&can(user,'supplier.view')?await inventoryShipmentSources(db,session,state.purchases):[];
  const catalogInventory=catalogInventoryByBeer(state,shipmentSources);
  const projected=rows.map(r=>{const b=state.beers.find(b=>b.id===r.beerId);return {...r,...(r.beerId?{catalogInventory:catalogInventory[r.beerId]}:{}),values:catalogValues(r,state,suppliers,cups as any),cupId:catalogCupId(b,r,cups as any),brewery:b?b.brewery:r.brewery||'',breweryEnglishName:b?b.breweryEnglishName||'':r.breweryEnglishName||'',tags:b?[...b.tags]:r.tags||[],ibu:b?b.ibu??'':r.ibu??'',board:b?beerBoard(b,state)||'':r.board,style:b?b.style:r.style||'待分类',origin:b?b.origin:r.origin||'未知',styleLabel:b?b.styleLabel||'':r.styleLabel||'',originLabel:b?b.originLabel||'':r.originLabel||''};});
  const enriched=await withImageInfo(db,projected,session);
  const plans=can(user,'purchase.view')&&can(user,'supplier.view')&&can(user,'beer.view')?await db.collection('lifecycle_plans').find({},{session}).toArray():[];
  const lifecycleSources=catalogLifecycleSources(state,plans as unknown as LifecyclePlan[],cups as any,suppliers);
  const matchDecisions=can(user,'beer.view')&&can(user,'catalog.edit')?await readBeerMatchDecisions(db,user.id,state.beers.map(beer=>beer.id),session):[];
  return {options,classifications,enriched,cups,suppliers,lifecycleSources,matchDecisions};
  });
  const {options,classifications,enriched,cups,suppliers,lifecycleSources,matchDecisions}=related,fresh=await actor(request);if(!fresh||!can(fresh,'catalog.view'))return reply({message:'查看权限已撤销'},403);
  const allowedSources=can(fresh,'purchase.view')&&can(fresh,'supplier.view')&&can(fresh,'beer.view')?lifecycleSources.map(source=>({...source,...(!can(fresh,'inventory.view')?{inventory:undefined}:{}),...(!can(fresh,'files.read')&&source.poster?{poster:{...source.poster,pngUrl:undefined,psdUrl:undefined}}:{})})):[];
  return reply({options,classifications,rows:enriched.map(row=>visibleCatalog(row,fresh)),revision,readAt:new Date().toISOString(),lifecycleSources:allowedSources,matchDecisions:can(fresh,'beer.view')&&can(fresh,'catalog.edit')?matchDecisions:[],cups:cups.map((c:any)=>({id:c.id,name:c.name})),suppliers:(can(fresh,'supplier.view')?suppliers:[]).map((s:any)=>({id:String(s._id),name:s.name,status:s.status})),admin:can(fresh,'catalog.edit')});
 }catch{return reply({message:'工作表资料读取失败，请重试'},503);}
}
async function observedPOST(request:Request){
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 const user=await actor(request);if(!user)return reply({message:'请先登录'},401);
 let staged:Awaited<ReturnType<typeof stageBeerImage>>|undefined,committed=false;
 try{
  const raw=await request.text();if(raw.length>150000)return reply({message:'请求过大'},413);const p=JSON.parse(raw);
  const needed:Permission[]=['catalog.edit'];requirePermissions(user,needed);
  const snap=await readStore(user.id);if(!can(user,'catalog.edit'))return reply({message:'仅管理员可编辑工作表'},403);
  const db=await getDb();
  if(['classification','option','supplier','cup'].includes(p.action))return await authorizedTransaction(user,p.action==='supplier'?['catalog.edit','supplier.edit']:['catalog.edit'],'catalog.option',p.action,{name:p.name},async(transactionDb,session)=>{
  if(p.action==='classification'){
   const option=classificationOption(p),id=createHash('sha256').update('classification:'+option.kind+':'+option.name.normalize('NFC').toLowerCase()).digest('hex');
   await transactionDb.collection('catalog_options').updateOne({_id:id as any},{$setOnInsert:{...option,createdAt:new Date(),createdBy:user.id}},{upsert:true,session});
   const saved=await transactionDb.collection('catalog_options').findOne({_id:id as any},{session});if(saved?.base!==option.base)throw Error('同名选项分类冲突，已属于其他基础分类，请使用已有选项');
   return reply({ok:true,...classificationOption(saved)});
  }
  if(p.action==='option'){
   if(!catalogLabelFields.includes(p.field))throw Error('该字段不支持新增资料标签');
   const name=optionName(p.name),id=createHash('sha256').update(String(p.field)+':'+name).digest('hex');
   await transactionDb.collection('catalog_options').updateOne({_id:id as any},{$setOnInsert:{field:p.field,name,createdAt:new Date(),createdBy:user.id}},{upsert:true,session});return reply({ok:true,field:p.field,name});
  }
  if(p.action==='supplier'){
   requirePermissions(user,['supplier.edit']);
   const name=optionName(p.name),col=transactionDb.collection('suppliers'),id='catalog-'+createHash('sha256').update(name).digest('hex');
   const fixed=FIXED_SUPPLIERS.find(supplier=>supplier.name===name);
   const existing=await col.findOne(fixed?{_id:fixed.id as any}:{name},{session});if(existing){if(fixed&&existing.name!==fixed.name)throw Error('固定供应商资料冲突，请联系管理员核对');if(existing.status!=='active')throw Error('同名供应商已停用，请在供应商管理中启用');return reply({ok:true,id:String(existing._id),name});}
   if(fixed)throw Error('固定供应商尚未初始化，请联系管理员完成初始化后选择已有资料');
   await col.updateOne({_id:id as any},{$setOnInsert:{name,contact:'',phone:'',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'',leadMin:null,leadMax:null,beerIds:[],status:'active',version:1,createdAt:new Date(),updatedAt:new Date(),updatedBy:user.id}},{upsert:true,session});
   const supplier=await col.findOne({_id:id as any},{session});if(supplier?.status!=='active')throw Error('同名供应商已停用，请在供应商管理中启用');return reply({ok:true,id,name});
  }
  if(p.action==='cup'){
   const name=optionName(p.name),id=createHash('sha256').update(name).digest('hex');
   await transactionDb.collection('catalog_cups').updateOne({_id:id as any},{$setOnInsert:{id,name,createdAt:new Date(),createdBy:user.id}},{upsert:true,session});return reply({ok:true,id,name});
  }
   throw Error('操作无效');
  });
  const key=request.headers.get('Idempotency-Key');if(!key||key.length>120||!Number.isInteger(p.revision)||!Number.isInteger(p.version)||p.version<0||typeof p.id!=='string'||!p.id||p.id.length>150)throw Error('版本或请求标识错误');
  const token=`${user.id}:catalog:${key}`,hash=createHash('sha256').update(raw).digest('hex');
  const prior=snap.state.processed.find(x=>x.key===token);if(prior)return prior.hash===hash?reply(prior.result):reply({message:'请求标识已被使用'},409);
  if(p.revision!==snap.revision)return reply({message:'系统资料已更新，请重新载入并核对'},409);
  if(p.action==='delete'){
   const old=await db.collection('catalog_research').findOne({_id:p.id as any});
   const projected=!old&&p.id.startsWith('beer:')?snap.state.beers.find(b=>'beer:'+b.id===p.id):undefined;
   if(projected&&await db.collection('catalog_hidden_beers').findOne({_id:projected.id as any}))return reply({message:'本行已不存在，请重新载入'},404);
   if(!old&&!projected)return reply({message:'本行已不存在，请重新载入'},404);
   if((old?.version||0)!==p.version)return reply({message:'本行已被修改，请重新载入'},409);
   if(projected&&await db.collection('catalog_research').findOne({beerId:projected.id}))return reply({message:'本行已更新，请重新载入'},409);
   const beerId=old?.beerId||projected?.id;
   const result={ok:true,id:p.id,deleted:true,revision:snap.revision+1};snap.state.processed.push({key:token,hash,result});
   const saved=await saveStore(snap.state,snap.revision,async(transactionDb,session)=>{
   await authorizeCommit(transactionDb,session,user,needed);await audit(transactionDb,session,user,'catalog.edit',p.id,{action:p.action||'save',version:p.version,values:p.values,beerId:p.beerId,supplierId:p.supplierId,cupId:p.cupId});
    if(old){const removed=await transactionDb.collection('catalog_research').deleteOne({_id:old._id,...(old.version===undefined?{version:{$exists:false}}:{version:p.version})},{session});if(!removed.deletedCount)throw Error('本行版本冲突，请重新载入');}
    if(beerId)await transactionDb.collection('catalog_hidden_beers').updateOne({_id:beerId as any},{$set:{hiddenAt:new Date(),hiddenBy:user.id}},{upsert:true,session});
    await transactionDb.collection('catalog_deleted_rows').insertOne({_id:token as any,rowId:p.id,original:old||{id:p.id,beerId:projected!.id,version:0},deletedAt:new Date(),deletedBy:user.id},{session});
   });
   return saved?reply(result):reply({message:'系统资料已更新，请重新载入'},409);
  }
  if(!Array.isArray(p.values)||p.values.length!==30||p.values.some((v:unknown)=>typeof v!=='string'||v.length>4000))throw Error('须提交30个有效字段');
  const reason=catalogSaveReason(p.reason);
  if(p.nameAdoptions!==undefined){needed.push('catalog.view','files.read');requirePermissions(user,needed);}
  if(!p.values[0].trim())throw Error('请填写酒名');
  const abvIssue=beerAbvIssue(p.values[1],{required:!!p.beerId||!!p.createBeer});if(abvIssue)throw Error(abvIssue);
  if(p.details?.breweryEnglishName!==undefined)optionalBeerEnglishName(p.details.breweryEnglishName);
  if(p.details?.ibu!==undefined)optionalBeerIbu(p.details.ibu);
  if(p.details?.board!==undefined)optionalBeerBoard(p.details.board);
  if(p.details?.tags!==undefined&&(!Array.isArray(p.details.tags)||p.details.tags.length>4||p.details.tags.some((tag:unknown)=>!['果泥','酸','偏酸','偏甜'].includes(String(tag)))))throw Error('门店风味标签只能选择果泥、酸、偏酸、偏甜');
  for(const i of [6,7,8])if(p.values[i]&&!/^https:\/\//.test(p.values[i])&&!/^\/api\/beer-images\/[a-f0-9-]{36}$/.test(p.values[i]))throw Error('图片应填写 HTTPS 地址或系统图片地址');
  for(const k of ['beerId','supplierId','cupId'])if(p[k]!==undefined&&typeof p[k]!=='string')throw Error('关联字段格式错误');
  if(p.quantity!==''&&p.quantity!==undefined&&(!Number.isInteger(Number(p.quantity))||Number(p.quantity)<1||Number(p.quantity)>10000))throw Error('订购数量须为1—10000整数');
  const old=await db.collection('catalog_research').findOne({_id:p.id as any});
  if((old?.version||0)!==p.version)return reply({message:'本行已被修改，请重新载入'},409);
  // Virtual rows use the master ID as their stable identity before a worksheet
  // document exists; clients must not turn that reserved row into another beer.
  if(p.id.startsWith('beer:')){
   const projectedBeer=snap.state.beers.find(b=>'beer:'+b.id===p.id);
   if(!projectedBeer||p.beerId!==projectedBeer.id||p.createBeer)throw Error('酒款投影行必须保留原酒款关联，请重新载入');
  }
  if(old?.beerId&&p.beerId!==old.beerId)throw Error('已关联的酒款不能改绑，请新增另一行');
  const beer=snap.state.beers.find(b=>b.id===p.beerId);if(p.beerId&&!beer)throw Error('酒款已不存在');
  const suppliers=await db.collection('suppliers').find({}).toArray(),cups=await db.collection('catalog_cups').find({}).toArray();
  const supplier=p.supplierId?suppliers.find((s:any)=>String(s._id)===p.supplierId):null;
  const retainingSupplier=!!old?.supplierId&&old.supplierId===p.supplierId;
  if(p.supplierId&&(!supplier||supplier.status!=='active'&&!retainingSupplier))throw Error('请选择有效供应商；停用供应商仅可保留原有引用');
  const cup=p.cupId?cups.find((c:any)=>c.id===p.cupId):null;if(p.cupId&&!cup)throw Error('请选择有效杯型');
  const baseline=catalogValues({...(old||{id:p.id,values:Array(30).fill('')}),beerId:p.beerId} as CatalogRow,snap.state,suppliers,cups as any);
  if(operationalFields.some(i=>p.values[i]!==baseline[i]))throw Error('库存、绑定和批次日期请通过酒桶业务操作修改');
  const labels=p.referenceLabels===undefined?referenceLabels(old?.referenceLabels):referenceLabels(p.referenceLabels);
  const labelOptions=await db.collection('catalog_options').find({field:{$in:[19,20]}}).toArray();for(const [field,name] of Object.entries(labels))if(name&&!labelOptions.some((o:any)=>o.field===Number(field)&&o.name===name))throw Error('请选择有效的资料标签');
  const purchasePriceChange=reconcileCatalogPurchasePrices(p.values,baseline);
  const values=p.values.map((v:string)=>v.trim());for(const index of [15,25])values[index]=purchasePriceChange.values[index];values[9]=supplier?.name||'';values[10]=cup?.name||(!p.cupId&&p.values[10]===baseline[10]?baseline[10]:'');
  const research=p.searchDraftKey===undefined?undefined:await readSearchDraft(db,user.id,p.searchDraftKey,values[0],JSON.stringify(user.permissions));
  const confirmationReview=research?.review||old?.review;
  let confirmed:ReturnType<typeof textConfirmationChoice>|ReturnType<typeof imageConfirmationChoice>;
  if(p.confirmResearchKey!==undefined){
   if(typeof p.confirmResearchKey!=='string'||!/^(field:\d{1,3}|image:\d{1,3}:(6|7))$/.test(p.confirmResearchKey))throw Error('确认字段格式错误');
   const confirmationRow={id:p.id,version:p.version,values:[values[0],...(research?.values||baseline).slice(1)],review:confirmationReview,mediaCandidates:research?.mediaCandidates||old?.mediaCandidates,searchPro:research?.searchPro||old?.searchPro,brewery:research?.identity?.brewery||old?.brewery||''};
   confirmed=p.confirmResearchKey.startsWith('image:')?imageConfirmationChoice(confirmationRow,p.confirmResearchKey):textConfirmationChoice(confirmationRow,p.confirmResearchKey,!!beer||!!p.createBeer);
   if(!confirmed||confirmed.blocked&&!confirmed.manualReview)throw Error(confirmed?.blocked||'候选已失效，请重新搜索');
   // A single-field confirmation must not silently adopt the other autofilled candidates.
   for(const field of [1,2,3,4,5,6,7,8,26,27])if(field!==confirmed.field&&research?.values?.[field]&&values[field]===research.values[field])values[field]=baseline[field];
   if('image' in confirmed&&confirmed.image&&!confirmed.value.startsWith('/api/beer-images/')){
    needed.push('beer.image');requirePermissions(user,needed);
    const prepared=await fetchReviewedImage(confirmed.value,confirmed.sourceUrl,true,{productScoped:confirmed.image!.productScoped===true,signal:request.signal});
    staged=await stageBeerImage(db,prepared,{filename:imageFilename(values[0]+'-'+(confirmed.field===6?'酒款Logo':'酒体图'),prepared.mime),sourceUrl:confirmed.value,sourcePage:confirmed.sourceUrl,createdAt:new Date(),createdBy:user.id});
    confirmed={...confirmed,value:'/api/beer-images/'+staged._id};
   }
   values[confirmed.field]=confirmed.value;
   if(confirmed.field===4&&p.details)p.details={...p.details,origin:confirmed.value,originLabel:''};
  }
  const researchDocument=research?{sources:research.sources,candidates:research.candidates,researchMode:research.mode,evidence:research.evidence||[],mediaCandidates:research.mediaCandidates||[],review:research.review||null,searchPro:research.searchPro||null,researchedAt:new Date()}:old&&old.values?.[0]!==values[0]?{sources:[],candidates:[],evidence:[],mediaCandidates:[],review:null,searchPro:null,researchedAt:null}:{};
  if(confirmed){
   Object.assign(researchDocument,{review:{...confirmationReview,applied:[...(old?.review?.applied||[]),{field:confirmed.field,value:confirmed.value,previous:baseline[confirmed.field],sourceValue:confirmed.sourceValue||confirmed.value,sourceUrl:confirmed.sourceUrl,at:new Date().toISOString(),by:user.name,action:baseline[confirmed.field]===confirmed.value?'confirmed':'updated',manual:true,reviewState:p.confirmResearchKey.startsWith('image:')?'image_manual':('reviewState' in confirmed?confirmed.reviewState:'unverified_saved')}].slice(-100)}});
  }
  let state=snap.state,beerId=beer?.id;
  if(beer||p.createBeer){
   needed.push('beer.edit');if([6,7,8].some(i=>values[i]!==baseline[i]))needed.push('beer.image');requirePermissions(user,needed);
   if(confirmed&&confirmed.field!==4)values[4]=p.details?.origin||'未知';
   if(!p.details||typeof p.details!=='object')throw Error('请补全酒厂、酒型和产地分类');
   if(values[4]!==p.details.origin)throw Error('请在酒款录入设置确认产地分类');
   const classificationDocs=await db.collection('catalog_options').find({kind:{$in:['style','origin']}}).toArray(),classificationChoices:ClassificationOption[]=[];
   for(const doc of classificationDocs)try{classificationChoices.push(classificationOption(doc));}catch{}
   // Names are descriptive; only their verified base classifications participate in slot rules.
   const styleLabel=selectedClassificationLabel('style',p.details.style,p.details.styleLabel??(beer?.style===p.details.style?beer?.styleLabel:undefined),classificationChoices),originLabel=selectedClassificationLabel('origin',p.details.origin,p.details.originLabel??(beer?.origin===p.details.origin?beer?.originLabel:undefined),classificationChoices);
   p.details={...p.details,styleLabel,originLabel};
   const outcome=command(state,'beerSave',{...catalogBeer(values,{...p.details,tags:p.details.tags??beer?.tags??[]},beer),catalogCupId:cup?.id||(values[10]===beer?.catalog?.['10']?beer?.catalogCupId||'':''),correctionReason:p.reason},user);
   state=outcome.state;beerId=beer?.id||state.beers.at(-1)!.id;
  }
  if(supplier&&supplier.status==='active'&&beerId&&!supplier.beerIds?.includes(beerId))needed.push('supplier.edit');requirePermissions(user,needed);
  const result={ok:true,id:p.id,beerId,version:p.version+1,revision:snap.revision+1};state.processed.push({key:token,hash,result});
  const breweryEnglishName=optionalBeerEnglishName(p.details?.breweryEnglishName,beer?.breweryEnglishName||old?.breweryEnglishName||'');
  const ibu=optionalBeerIbu(p.details?.ibu,beer?.ibu??old?.ibu??''),tags=p.details?.tags===undefined?[...(beer?.tags??old?.tags??[])]:[...new Set<string>(p.details.tags)];
  let nameSave:Awaited<ReturnType<typeof saveCatalogNameProvenance>>={document:{},changes:undefined};
  const saved=await saveStore(state,snap.revision,async(transactionDb,session)=>{
   await audit(transactionDb,session,user,'catalog.edit',p.id,{action:p.action||'save',version:p.version,values:p.values,beerId:p.beerId,supplierId:p.supplierId,cupId:p.cupId,reason:reason??old?.reason??'',...(nameSave.changes?{nameProvenance:nameSave.changes}:{}),board:{before:beer?.board??old?.board??null,after:state.beers.find(item=>item.id===beerId)?.board??optionalBeerBoard(p.details?.board,old?.board)??null},purchasePrice:{before:[baseline[15],baseline[25]],after:[values[15],values[25]],canonical:purchasePriceChange.purchasePrice,changed:purchasePriceChange.changed}});
   if(cup&&!await transactionDb.collection('catalog_cups').findOne({id:cup.id,name:cup.name},{session}))throw Error('杯型资料已变化，请重新载入');
   if(staged)await transactionDb.collection('beer_images').insertOne(staged,{session});
   await validateLocalImageReferences(transactionDb,[values[6],values[7],values[8]],session);
   if(confirmed&&[6,7].includes(confirmed.field)&&confirmed.value.startsWith('/api/beer-images/')){
    const image=await transactionDb.collection('beer_images').findOne({_id:confirmed.value.split('/').at(-1) as any},{session});
    if(!image?.size||!image.width||!image.height||image.size>20*1024*1024)throw Error('图片文件已不可用，请重新选择');
    if(image.fileId&&!await transactionDb.collection('beer_image_files.files').findOne({_id:image.fileId,length:image.size},{session}))throw Error('图片原文件已不可用');
    if(!image.fileId&&!image.base64)throw Error('图片原文件已不可用');
   }
   const col=transactionDb.collection('catalog_research');
   const legacyPurchasePriceValues=purchasePriceChange.changed&&purchasePriceChange.legacyConflict&&!Object.hasOwn(old||{},'legacyPurchasePriceValues')?{values:[baseline[15],baseline[25]],resolvedAt:new Date().toISOString(),resolvedBy:user.id}:undefined;
   const document={...researchDocument,...nameSave.document,id:p.id,values,purchasePrice:purchasePriceChange.purchasePrice,...(legacyPurchasePriceValues?{legacyPurchasePriceValues}:{}),referenceLabels:labels,beerId:beerId||null,supplierId:p.supplierId||'',cupId:p.cupId||'',quantity:p.quantity?Number(p.quantity):null,brewery:typeof p.details?.brewery==='string'?p.details.brewery.trim().slice(0,500):'',breweryEnglishName,ibu,tags,...(optionalBeerBoard(p.details?.board,beer?.board??old?.board)!==undefined?{board:optionalBeerBoard(p.details?.board,beer?.board??old?.board)}:{}),...(reason!==undefined?{reason}:{}),style:typeof p.details?.style==='string'?p.details.style.slice(0,100):'待分类',origin:typeof p.details?.origin==='string'?p.details.origin.slice(0,100):'未知',styleLabel:typeof p.details?.styleLabel==='string'?p.details.styleLabel.slice(0,100):'',originLabel:typeof p.details?.originLabel==='string'?p.details.originLabel.slice(0,100):'',version:p.version+1,status:beerId?'已关联酒款':'待关联酒款',updatedAt:new Date(),updatedBy:user.id};
   if(old){const updated=await col.updateOne({_id:p.id as any,...(old.version===undefined?{version:{$exists:false}}:{version:p.version})},{$set:document},{session});if(!updated.matchedCount)throw Error('本行版本冲突，请重新载入');}
   else{if(p.version!==0)throw Error('本行版本冲突');await col.insertOne({...document,_id:p.id as any,createdAt:new Date()},{session});}
   if(beerId)await transactionDb.collection('catalog_hidden_beers').deleteOne({_id:beerId as any},{session});
   if(supplier){
    const currentSupplier=await transactionDb.collection('suppliers').findOne({_id:supplier._id},{session});
    if(!currentSupplier||currentSupplier.status!=='active'&&!retainingSupplier)throw Error('供应商已停用或不存在，请重新选择');
    // Historical references survive deactivation; only a new capability changes
    // the supplier's independent version. Changing rows never removes a capability.
    if(currentSupplier.status==='active'&&beerId&&!currentSupplier.beerIds?.includes(beerId)){
     const linked=await transactionDb.collection('suppliers').updateOne({_id:currentSupplier._id,version:currentSupplier.version,status:'active'},{$addToSet:{beerIds:beerId},$inc:{version:1},$set:{updatedAt:new Date(),updatedBy:user.id}},{session});if(!linked.matchedCount)throw Error('供应商版本冲突，请重新载入');
    }
   }
  },async(transactionDb,session)=>{
   await authorizeCommit(transactionDb,session,user,needed);
   nameSave=await saveCatalogNameProvenance(transactionDb,session,user,{rowId:p.id,version:p.version,operationKey:token,nameAdoptions:p.nameAdoptions,searchDraftKey:p.searchDraftKey,beerId:p.beerId,values,details:{...p.details,breweryEnglishName},old,baseline,baselineDetails:beer||old,researchDocument,reason});
  });
  if(!saved)return reply({message:'系统资料已更新，请重新载入'},409);committed=true;return reply(result);
 }catch(e){if(e instanceof PermissionError)return reply({message:e.message},403);if(e instanceof CatalogNameSaveError)return reply({message:e.message},e.status);const message=e instanceof Error?e.message:'保存失败';return reply({message:/Mongo|database|transaction/i.test(message)?'数据库保存失败，请重试':message},/冲突|duplicate key/.test(message)?409:400);}
 finally{if(staged&&!committed)await new GridFSBucket(await getDb(),{bucketName:'beer_image_files'}).delete(staged.fileId);}
}

export const POST=observeRequestHandler('catalog','catalog.save',observedPOST);
