import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {readStoreWithRelated,saveStore,readStore} from '../db/store';
import {command,type Store} from './domain';
import {authorizeCommit,audit,requirePermissions,type AuthorizedActor} from './authorization';
import {orderWritePermissions,PurchaseOrderConflict} from './purchase-orders-db';
import {bindConfirmedPurchaseSupply,confirmedSupplyBySupplier,verifyPurchaseSupplier,type PurchaseSupplyPair} from './procurement-db';
import {parseReviewedPurchaseDocument,PurchaseDocumentError,type ReviewedPurchaseDocument} from './purchase-document';
import type {AssistantBusinessAction} from './system-assistant-business';
import type {AssistantSupplier} from './system-assistant-tools';
import {requiredCommandPermissions,type Permission} from './permissions';
import {purchaseCorrection,type PurchaseCorrection} from './purchase-correction';
import type {ClientSession,Db} from 'mongodb';
import type {FeishuApprovalSource,FeishuApprovalVersion} from './feishu-approval-store-types';
import type {ReviewedPurchaseDocumentSource} from './purchase-document';
import {FIXED_SUPPLIERS} from './fixed-suppliers';

const normalized=(value:string)=>value.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('zh-CN');
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const supplierId=(supplier:AssistantSupplier)=>String(supplier.id??supplier._id??'');
type NewBeer={id:string;name:string;brewery:string};
type NewSupplier={id:string;name:string};
type PreparedLine={beerId:string;supplierId:string;supplierVersion:number;count:number;liters:number;purchasePrice:string;logistics:'reserved';settlementTerms:''|'cash'|'monthly'};
type ReviewedSourceSnapshot=Pick<FeishuApprovalSource,'_id'|'kind'|'status'|'latestVersionId'|'sourceRevision'|'links'>;
export type ReviewedPurchaseOrderPayload=PurchaseCorrection&{number:string;lines:PreparedLine[];documentReview:{documentKey:string;orderId:string;lineIds:string[];newBeers:NewBeer[];newSuppliers:NewSupplier[];source?:ReviewedPurchaseDocumentSource&{sourceRevision:number}}};
export function reviewedPurchasePermissions(payload:ReviewedPurchaseOrderPayload):Permission[]{return [...orderWritePermissions,...(payload.documentReview.newBeers.length?['beer.edit' as const]:[]),...(payload.documentReview.newSuppliers.length?['supplier.edit' as const]:[])];}

function checkedSource(reference:ReviewedPurchaseDocumentSource,source:ReviewedSourceSnapshot|null|undefined){
 if(!source||source._id!==reference.id||source.kind!=='purchase'||source.status!=='APPROVED'||source.latestVersionId!==reference.versionId||!Number.isSafeInteger(source.sourceRevision)||source.sourceRevision<1||!Array.isArray(source.links))throw new PurchaseOrderConflict('飞书来源已更新、不可用或不属于当前采购版本，请重新读取并核对');
 return source;
}
/** Read only the chosen archived source, in the caller's store snapshot/transaction. */
export async function readReviewedPurchaseSource(db:Db,session:ClientSession,reference:ReviewedPurchaseDocumentSource){
 const source=checkedSource(reference,await db.collection<FeishuApprovalSource>('feishu_approval_sources').findOne({_id:reference.id},{session}));
 const version=await db.collection<FeishuApprovalVersion>('feishu_approval_versions').findOne({_id:reference.versionId,sourceId:reference.id},{session,projection:{_id:1,sourceId:1}});
 if(!version)throw new PurchaseOrderConflict('飞书来源版本不完整，请重新同步后核对');
 return source;
}

/** Resolve exact identities and new master records without writing or asking a model. */
export function prepareReviewedPurchaseOrder(user:AuthorizedActor,review:ReviewedPurchaseDocument,state:Store,suppliers:readonly AssistantSupplier[],sourceSnapshot?:ReviewedSourceSnapshot){
 requirePermissions(user,[...orderWritePermissions,...requiredCommandPermissions('purchaseCreate',review,state,user)]);
 const source=review.source?checkedSource(review.source,sourceSnapshot):undefined;
 const orderId='order-document-'+digest(source?['feishu-source',source._id]:[user.id,review.documentKey]).slice(0,40),existing=state.purchases.filter(purchase=>purchase.orderRef?.id===orderId);
 if(source?.links.some(link=>link.orderId===orderId&&link.versionId!==review.source!.versionId))throw new PurchaseOrderConflict('此来源已有其他版本的已登记明细，请先复核已登记明细并确认原关联版本，再追加新款；本次未保存');
 if(existing.some(purchase=>purchase.orderRef!.number!==review.number))throw new PurchaseOrderConflict('本张图片已有已保存明细，请沿用原订购单号或内部名称');
 for(const row of review.lines)if(existing.some(purchase=>purchase.orderRef!.lineId===row.id))throw new PurchaseOrderConflict('此款图片明细已登记，请查看原订购单；不会重复创建采购');
 const newBeers:NewBeer[]=[],newSuppliers:NewSupplier[]=[],actions:AssistantBusinessAction[]=[];
 const lines=review.lines.map((row,index):PreparedLine=>{
  let beer:Pick<Store['beers'][number],'id'|'name'|'brewery'>;
  if(row.newBeer){
   const candidate=row.newBeer,nameKey=normalized(candidate.name),breweryKey=normalized(candidate.brewery);
   const matches=[...state.beers,...newBeers].filter(beer=>normalized(beer.name)===nameKey&&(!breweryKey||normalized(beer.brewery)===breweryKey));
   if(matches.length>1)throw new PurchaseDocumentError(`第${index+1}款：同名酒款有多个版本，请选择已有酒款或补全酒厂`);
   if(matches.length===1)beer=matches[0];
   else{
    const brewery=candidate.brewery||'待核实',id='beer-document-'+digest([normalized(brewery),nameKey]).slice(0,40);
    if(state.beers.some(beer=>beer.id===id))throw new PurchaseOrderConflict('新增酒款身份已变化，请重新选择已有酒款');
    beer=newBeers.find(beer=>beer.id===id)??{id,name:candidate.name,brewery};
    if(!newBeers.some(item=>item.id===id))newBeers.push(beer);
   }
  }else{
   const matches=state.beers.filter(beer=>beer.id===row.beer||normalized(beer.name)===normalized(row.beer)||normalized(`${beer.brewery} · ${beer.name}`)===normalized(row.beer));
   const exact=matches.find(beer=>beer.id===row.beer);
   if(!exact&&matches.length!==1)throw new PurchaseDocumentError(`第${index+1}款：酒款不存在或匹配多个版本，请选择已有酒款或新增`);
   beer=exact??matches[0];
  }
  let supplier:AssistantSupplier;
  if(row.newSupplier){
   const nameKey=normalized(row.newSupplier.name),fixed=FIXED_SUPPLIERS.find(supplier=>normalized(supplier.name)===nameKey);
   const matches=fixed?suppliers.filter(supplier=>supplierId(supplier)===fixed.id):suppliers.filter(supplier=>normalized(supplier.name)===nameKey);
   if(fixed&&!matches.length)throw new PurchaseDocumentError(`第${index+1}款：固定供应商尚未初始化，请联系管理员完成初始化后选择已有资料`);
   if(fixed&&matches.some(supplier=>supplier.name!==fixed.name))throw new PurchaseDocumentError(`第${index+1}款：固定供应商资料冲突，请联系管理员核对`);
   if(matches.length>1)throw new PurchaseDocumentError(`第${index+1}款：同名供应商有多条资料，请明确选择`);
   if(matches.length===1){if(matches[0].status!=='active')throw new PurchaseDocumentError(`第${index+1}款：同名供应商已停用，请到供应商资料核对`);supplier=matches[0];}
   else{
    const id='supplier-document-'+digest(nameKey).slice(0,40);
    if(suppliers.some(supplier=>supplierId(supplier)===id))throw new PurchaseOrderConflict('新增供应商身份已变化，请重新选择已有供应商');
    const created=newSuppliers.find(supplier=>supplier.id===id)??{id,name:row.newSupplier.name};
    if(!newSuppliers.some(item=>item.id===id))newSuppliers.push(created);
    supplier={...created,status:'active',version:1,settlementTerms:''};
   }
  }else{
   const exact=suppliers.find(supplier=>supplierId(supplier)===row.supplier),matches=exact?[exact]:suppliers.filter(supplier=>normalized(supplier.name)===normalized(row.supplier));
   if(matches.length!==1||matches[0].status!=='active')throw new PurchaseDocumentError(`第${index+1}款：请选择有效供应商，或新增缺少的供应商`);
   supplier=matches[0];
  }
  const settlementTerms:PreparedLine['settlementTerms']=supplier.settlementTerms==='cash'||supplier.settlementTerms==='monthly'?supplier.settlementTerms:'';
  const payload:PreparedLine={beerId:beer.id,supplierId:supplierId(supplier),supplierVersion:supplier.version||0,count:row.count,liters:row.liters,purchasePrice:row.purchasePrice,logistics:'reserved',settlementTerms};
  const additions=[newBeers.some(item=>item.id===beer.id)?`新增酒款资料（酒厂：${beer.brewery}；风格待分类；产地未知）`:null,newSuppliers.some(item=>item.id===supplierId(supplier))?'新增供应商资料（默认结算方式未设置）':null].filter(Boolean) as string[];
  actions.push({id:row.id,index:index+1,tool:'create_purchase',summary:`${beer.name} · ${row.count}桶 × ${row.liters}L · ${supplier.name}`,impact:[...additions,`每桶进货价：${row.purchasePrice||'未填写'}元；仅登记未付、店外预定。`],target:{beerName:beer.name,supplierName:supplier.name,count:row.count,liters:row.liters,purchasePrice:row.purchasePrice,logistics:payload.logistics,settlementTerms:payload.settlementTerms},commandIndexes:[index]});
  return payload;
 });
 const payload:ReviewedPurchaseOrderPayload={number:review.number,lines,...purchaseCorrection(review),documentReview:{documentKey:review.documentKey,orderId,lineIds:review.lines.map(row=>row.id),newBeers,newSuppliers,...(source?{source:{id:source._id,versionId:source.latestVersionId,sourceRevision:source.sourceRevision}}:{})}};
 requirePermissions(user,reviewedPurchasePermissions(payload));
 // Exercise the original domain validators before producing an executable signature.
 try{applyPreparedOrder(user,state,payload,suppliers,new Date().toISOString());}catch(error){throw new PurchaseDocumentError(error instanceof Error?error.message:'订购明细无效，请重新核对');}
 return {command:{type:'purchaseOrder',payload},actions,summary:`登记订购单${review.number}，本次确认${lines.length}款`,impact:[...(newBeers.length?[`将同步新增${newBeers.length}款共享酒款资料，未知资料保留待核实。`]:[]),...(newSuppliers.length?[`将同步新增${newSuppliers.length}家供应商，默认结算方式未设置。`]:[]),'所选明细与新增资料一次事务保存，其他图片草稿保留；付款及实收分别办理。'],requiredPermissions:reviewedPurchasePermissions(payload)};
}

/** Shared master creation still uses beerSave, which creates no physical inventory. */
export function applyReviewedPurchaseBeers(user:AuthorizedActor,state:Store,beers:ReviewedPurchaseOrderPayload['documentReview']['newBeers'],at:string,correction:PurchaseCorrection={}){
 let next=state;
 for(const beer of beers){
  const saved=command(next,'beerSave',{...correction,name:beer.name,brewery:beer.brewery,style:'待分类',origin:'未知',abv:'',tags:[]},user,at,{beerInformation:'draft'});
  next=saved.state;next.beers.find(item=>item.id===saved.result.beerId)!.id=beer.id;
 }
 return next;
}
/** Call inside saveStore's transaction so its store-meta fence also excludes concurrent master edits. */
export async function insertReviewedPurchaseSuppliers(db:Db,session:ClientSession,suppliers:ReviewedPurchaseOrderPayload['documentReview']['newSuppliers'],user:AuthorizedActor,lines:readonly PurchaseSupplyPair[]=[]){
 const groups=confirmedSupplyBySupplier(lines);
 for(const supplier of suppliers){
  if(FIXED_SUPPLIERS.some(fixed=>normalized(fixed.name)===normalized(supplier.name)))throw new PurchaseOrderConflict('固定供应商请先完成初始化后选择已有资料，不能作为新增供应商登记');
  const current=await db.collection('suppliers').find({},{session,projection:{_id:1,name:1}}).toArray();
  if(current.some(item=>normalized(item.name)===normalized(supplier.name)))throw new PurchaseOrderConflict('同名供应商已由另一操作新增，请重新核对已有资料');
  await db.collection('suppliers').insertOne({_id:supplier.id as any,name:supplier.name,status:'active',version:1,settlementTerms:'',beerIds:[...(groups.get(supplier.id)??[])],contact:'',phone:'',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'',leadMin:null,leadMax:null,createdAt:new Date(),updatedAt:new Date(),updatedBy:user.id},{session});
 }
}
function applyPreparedOrder(user:AuthorizedActor,state:Store,payload:ReviewedPurchaseOrderPayload,suppliers:readonly AssistantSupplier[],at:string){
 let next=applyReviewedPurchaseBeers(user,state,payload.documentReview.newBeers,at,purchaseCorrection(payload));
 const purchaseIds:string[]=[],resolvedLines:any[]=[];
 for(const [index,line] of payload.lines.entries()){
  const supplier=suppliers.find(supplier=>supplierId(supplier)===line.supplierId)??payload.documentReview.newSuppliers.find(supplier=>supplier.id===line.supplierId)!;
  const input={...line,...purchaseCorrection(payload),supplierName:supplier.name,defaultSettlementTerms:line.settlementTerms,orderRef:{id:payload.documentReview.orderId,number:payload.number,lineId:payload.documentReview.lineIds[index]},paymentStatus:'unpaid'};
  const saved=command(next,'purchaseCreate',input,user,at);next=saved.state;purchaseIds.push(saved.result.purchaseId);resolvedLines.push(input);
 }
 return {next,purchaseIds,resolvedLines};
}

/** Confirm only the previously signed review; all master data and order lines share saveStore's transaction. */
export async function createReviewedPurchaseOrder(user:AuthorizedActor,reviewInput:unknown,expected:ReviewedPurchaseOrderPayload,revision:number,key:string){
 const review=parseReviewedPurchaseDocument(reviewInput),permissions=reviewedPurchasePermissions(expected);requirePermissions(user,permissions);
 const fingerprint=digest({review,expected,revision}),token=user.id+':purchase-order:'+key;
 const snap=await readStoreWithRelated(user.id,async(db,session,snapshot)=>({suppliers:(await db.collection('suppliers').find({},{session}).toArray()) as AssistantSupplier[],source:review.source&&!snapshot.state.processed.some(item=>item.key===token)?await readReviewedPurchaseSource(db,session,review.source):undefined}));
 const prior=snap.state.processed.find(item=>item.key===token);
 if(prior){if(prior.hash!==fingerprint)throw new PurchaseOrderConflict('同一请求标识不能提交不同订购单');return {result:prior.result,revision:snap.revision,reused:true};}
 permissions.push(...requiredCommandPermissions('purchaseCreate',expected,snap.state,user));requirePermissions(user,permissions);
 if(snap.revision!==revision)throw new PurchaseOrderConflict('订购单预览版本已变化，请逐款重新核对');
 const prepared=prepareReviewedPurchaseOrder(user,review,snap.state,snap.related.suppliers,snap.related.source);
 if(!isDeepStrictEqual(prepared.command.payload,expected))throw new PurchaseOrderConflict('酒款、供应商或默认结算方式已变化，请重新核对本次明细');
 const {next,purchaseIds,resolvedLines}=applyPreparedOrder(user,snap.state,expected,snap.related.suppliers,new Date().toISOString());
 const result={orderId:expected.documentReview.orderId,orderNumber:expected.number,purchaseIds,documentKey:review.documentKey,lineIds:expected.documentReview.lineIds,createdBeerIds:expected.documentReview.newBeers.map(beer=>beer.id),createdSupplierIds:expected.documentReview.newSuppliers.map(supplier=>supplier.id),...(expected.documentReview.source?{source:expected.documentReview.source}:{}),message:`已保存${purchaseIds.length}款订购明细及缺少的资料；尚未增加实物库存，付款单独记录`};
 next.processed.push({key:token,hash:fingerprint,result});
 const saved=await saveStore(next,revision,async(db,session)=>{
  const fresh=await authorizeCommit(db,session,user,permissions);
  if(review.source){
   const source=await readReviewedPurchaseSource(db,session,review.source),expectedSource=expected.documentReview.source;
   if(!expectedSource||source.sourceRevision!==expectedSource.sourceRevision)throw new PurchaseOrderConflict('飞书来源或关联版本已变化，本次资料和订购明细均未保存，请重新核对');
   const previous=source.links.find(link=>link.orderId===result.orderId);
   if(previous&&previous.versionId!==review.source.versionId)throw new PurchaseOrderConflict('此来源已有其他版本的已登记明细，请先复核已登记明细并确认原关联版本；本次资料和订购明细均未保存');
   if(!previous&&source.links.length>=50)throw new PurchaseOrderConflict('本单关联数量超过本次处理范围，请核对已有订购单');
   const at=new Date().toISOString(),links=source.links.filter(link=>link.orderId!==result.orderId);
   links.push({orderId:result.orderId,orderNumber:expected.number,purchaseIds:[...new Set([...(previous?.purchaseIds||[]),...next.purchases.filter(purchase=>purchase.orderRef?.id===result.orderId).map(purchase=>purchase.id)])],versionId:review.source.versionId,at,by:fresh.id});
   const linked=await db.collection<FeishuApprovalSource>('feishu_approval_sources').updateOne({_id:source._id,status:'APPROVED',latestVersionId:review.source.versionId,sourceRevision:expectedSource.sourceRevision},{$set:{links,updatedAt:at},$inc:{sourceRevision:1}},{session});
   if(linked.matchedCount!==1)throw new PurchaseOrderConflict('飞书来源已被另一项操作更新，请重新核对');
  }
  await insertReviewedPurchaseSuppliers(db,session,expected.documentReview.newSuppliers,user,resolvedLines);
  for(const line of resolvedLines){try{await verifyPurchaseSupplier(db,session,line);}catch{throw new PurchaseOrderConflict('供应商版本已变化，本次新增资料和订购明细均未保存，请重新核对');}}
  await bindConfirmedPurchaseSupply(db,session,resolvedLines,fresh.id);
  await audit(db,session,fresh,'purchaseDocumentOrderCreate',result.orderId,{number:expected.number,purchaseIds,documentKey:review.documentKey,lineIds:result.lineIds,newBeers:expected.documentReview.newBeers,newSuppliers:expected.documentReview.newSuppliers,...(expected.documentReview.source?{source:expected.documentReview.source}:{}),revision});
 });
 if(!saved){const latest=await readStore(user.id),existing=latest.state.processed.find(item=>item.key===token);if(existing?.hash===fingerprint)return {result:existing.result,revision:latest.revision,reused:true};throw new PurchaseOrderConflict('另一项操作已先保存，本次资料及明细均未保存，请重新核对');}
 return {result,revision:saved.revision};
}
