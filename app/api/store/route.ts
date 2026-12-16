import {readSalesAnalysis} from '@/lib/youzan-sales-view';
import {dailySalesText} from '@/lib/daily-report-snapshot';
import {canAdjustSource} from '@/lib/source-data';
import {enqueueDailyReportDelivery} from '@/lib/daily-report-delivery';
import {observeStoreCommand} from '@/lib/operations-observation-server';
import {verifySupplierReceiptLimits} from '@/lib/supplier-logistics-db';
import {verifySupplierPaymentEntry} from '@/lib/supplier-payment-entry';
import {finishSupplierPreparation} from '@/lib/supplier-preparation';
import {visibleStore} from '@/lib/visibility';
import {can,requiredCommandPermissions} from '@/lib/permissions';
import {requirePermissions,authorizeCommit,audit,PermissionError} from '@/lib/authorization';
import {actor,sameOrigin} from '@/lib/auth';
import {getDb} from '@/scripts/mongo.mjs';
export const runtime='nodejs';
import {readStore,readStoreForDisplay,readStoreWithRelated,saveStore} from '@/db/store';
import {command} from '@/lib/domain';
import {classificationOption,selectedClassificationLabel,type ClassificationOption} from '@/lib/catalog-classifications';
import {validateLocalImageReferences} from '@/lib/image-reference-db';
import {TapControlError,validateTapControlStoreCommand} from '@/lib/tap-control';
import {bindConfirmedPurchaseSupply,resolvePurchaseSupplier,verifyPurchaseSupplier} from '@/lib/procurement-db';
import {preparePurchaseMasterDrafts} from '@/lib/purchase-master-data';
import {applyReviewedPurchaseBeers,insertReviewedPurchaseSuppliers} from '@/lib/purchase-document-order-db';
import {purchaseCorrection} from '@/lib/purchase-correction';
import type {AssistantSupplier} from '@/lib/system-assistant-tools';
import {SystemAssistantError,validateSystemAssistantStoreCommand} from '@/lib/system-assistant';
export const dynamic='force-dynamic';
const response=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
function publicStore(s:any,user:any,revision:number){return {state:visibleStore(s,user),revision,me:user};}
async function deliver(r:Request,state:any,revision:number,result?:any){const fresh=await actor(r);if(!fresh)return response({message:'登录已失效'},401);if(fresh.mustChangePassword)return response({message:'请先修改初始密码',mustChangePassword:true},403);return response({...publicStore(state,fresh,revision),...(result?{result}:{})});}
export async function GET(r:Request){const user=await actor(r);if(!user)return response({message:'请先登录以使用测试应用'},401);if(user.mustChangePassword)return response({message:'请先修改初始密码',mustChangePassword:true},403);try{const {state,revision}=await readStoreForDisplay(user.id);return deliver(r,state,revision);}catch(e){console.error(e);return response({message:'数据暂时无法读取，请稍后重试'},503);}}
export async function POST(r:Request){let saveAttempted=false,observedAction='store';let observedPayload:Record<string,any>={},observedPrevious:any;const observedStarted=performance.now();const user=await actor(r);const report=(type:'committed'|'rejected'|'unknown',errorCode?:string,current?:any)=>{if(user)observeStoreCommand(user,r,{action:observedAction,payload:observedPayload,type,previous:observedPrevious,current,durationMs:performance.now()-observedStarted,errorCode});};const reject=(data:Record<string,unknown>,status:number)=>{report('rejected','HTTP_'+status);return response({...data,executionStatus:'rejected'},status);};const complete=(state:any,revision:number,result?:any)=>{report('committed',undefined,state);return deliver(r,state,revision,result);};if(!user)return reject({message:'请先登录'},401);if(!sameOrigin(r))return reject({message:'来源不匹配'},403);const boardUser=r.headers.get('X-Board-User-Id');if(boardUser!==null&&boardUser!==user.id)return reject({message:'账号已变化，请重新打开酒板办理'},403);try{const raw=await r.text();if(raw.length>30000)return reject({message:'请求过大'},413);const {type,payload,revision}=JSON.parse(raw);observedAction=typeof type==='string'?type:'store';observedPayload=payload&&typeof payload==='object'?payload:{};const key=r.headers.get('Idempotency-Key');if(!key||key.length>120||typeof type!=='string'||!payload||!Number.isInteger(revision))return reject({message:'请求格式错误'},400);if(type==='demo'&&process.env.APP_DEPLOYMENT_ENV==='production')return reject({message:'正式环境不允许载入演示库存'},403);const tapConfirmation=r.headers.get('X-Tap-Control-Confirmation'),systemConfirmation=r.headers.get('X-System-Assistant-Confirmation');if(type==='assistantBatch'&&!systemConfirmation)return reject({message:'助手批次必须先生成预览并明确确认'},403);if(tapConfirmation&&systemConfirmation)return reject({message:'确认来源冲突，请重新生成预览'},400);if(systemConfirmation)validateSystemAssistantStoreCommand(systemConfirmation,user,{type,payload,revision,idempotencyKey:key});if(tapConfirmation)validateTapControlStoreCommand(tapConfirmation,user,{type,payload,revision,idempotencyKey:key});const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({type,payload}))))).map(x=>x.toString(16).padStart(2,'0')).join('');const token=`${user.id}:${key}`;const hasPurchaseDrafts=['purchaseCreate','purchaseUpdate'].includes(type)&&(payload.newBeer||payload.newSupplier);const snap=await readStoreWithRelated(user.id,async(db,session)=>hasPurchaseDrafts?await db.collection('suppliers').find({},{session}).toArray() as AssistantSupplier[]:[]);observedPrevious=snap.state;const needed=requiredCommandPermissions(type,payload,snap.state,user);const source=payload.preparationPurchase;
if(source!==undefined){
 if(type!=='beerSave'||!source||typeof source.purchaseId!=='string'||typeof source.supplierId!=='string')return reject({message:'订购来源格式无效，请重新选择明细'},400);
 needed.push('purchase.view','supplier.view');
}
requirePermissions(user,needed);if(type==='sourceAdjust'&&!canAdjustSource(user,payload.mode==='void'))throw new PermissionError();const found=snap.state.processed.find(x=>x.key===token);if(found){if(found.hash!==hash)return reject({message:'同一请求标识不能提交不同内容'},409);return complete(snap.state,snap.revision,found.result);}if(revision!==snap.revision)return reject({message:'数据已被更新，请刷新后核对再提交'},409);if(type==='close'){
 if(payload.regenerate!==undefined&&typeof payload.regenerate!=='boolean')return reject({message:'日报操作格式错误'},400);
 if(!payload.regenerate&&payload.confirmed!==true)return reject({message:'请明确确认结束营业'},400);
}
if(type==='beerLabel'){if(!can(user,'beer.label'))return reject({message:'仅管理员可保存酒款酒标'},403);if(typeof payload.imageUrl!=='string'||!/^\/api\/beer-images\/[a-f0-9-]{36}$/.test(payload.imageUrl))return reject({message:'酒标地址无效'},400);const image=await(await getDb()).collection('beer_images').findOne({_id:payload.imageUrl.split('/').at(-1) as any});if(!image||!Number.isInteger(image.width)||!Number.isInteger(image.height)||image.width<800||image.height<800)return reject({message:'酒标原图宽和高都需至少800像素'},400);}
if(payload.supplierPreparationTask&&type!=='beerSave')return reject({message:'资料核对只能随酒款保存'},400);
if(type==='beerSave'||type==='receive'&&!payload.beerId||type==='beerProfileUpdate'&&('style' in payload||'origin' in payload)){
 const choices:ClassificationOption[]=[];
 for(const doc of await(await getDb()).collection('catalog_options').find({kind:{$in:['style','origin']}}).toArray())try{choices.push(classificationOption(doc));}catch{}
 const beer=snap.state.beers.find(b=>b.id===(type==='beerProfileUpdate'?payload.beerId:payload.id));
 for(const [kind,label] of [['style','styleLabel'],['origin','originLabel']] as const){
  if(type==='beerProfileUpdate'&&!Object.hasOwn(payload,kind))continue;
  payload[label]=selectedClassificationLabel(kind,payload[kind],payload[label]??(beer?.[kind]===payload[kind]?beer?.[label]:undefined),choices);
 }
}
const masters=hasPurchaseDrafts?preparePurchaseMasterDrafts(user,snap.state,snap.related,[payload],'manual-purchase-'+hash,'手工单款采购',purchaseCorrection(payload)):undefined;let purchaseState=snap.state,purchasePayload:any=null;if(masters){purchaseState=applyReviewedPurchaseBeers(user,purchaseState,masters.documentReview.newBeers,new Date().toISOString(),purchaseCorrection(payload));const resolved=masters.lines[0],created=masters.documentReview.newSuppliers.find(supplier=>supplier.id===resolved.supplierId);const {newBeer:_,newSupplier:__,...fields}=payload;const input={...fields,beerId:resolved.beerId,supplierId:resolved.supplierId,supplierVersion:payload.newSupplier?resolved.supplierVersion:payload.supplierVersion};purchasePayload=created?{...input,supplierName:created.name,defaultSettlementTerms:''}:await resolvePurchaseSupplier(await getDb(),input);}else if(['purchaseCreate','purchaseUpdate'].includes(type))purchasePayload=await resolvePurchaseSupplier(await getDb(),payload);const outcome=command(purchaseState,type,purchasePayload||payload,user);outcome.state.processed.push({key:token,hash,result:outcome.result});if(type==='close'){
 const version=outcome.state.reports.find(item=>item.id===outcome.result.reportId)!;
 version.salesSnapshot=await readSalesAnalysis(version.day,false);
 const sales=dailySalesText(version.salesSnapshot);
 version.text+='\n\n'+sales;
 version.publicText=(version.publicText??version.text)+'\n\n'+sales;
}
const imageValues=['beerImage','beerLabel','beerSave','receive'].includes(type)?[payload.imageUrl,...(type==='beerSave'?Object.values(payload.catalog||{}):[])]:[];await verifySupplierPaymentEntry(await getDb(),snap.state,outcome.state);saveAttempted=true;const saved=await saveStore(outcome.state,snap.revision,async(db,session)=>{const fresh=await authorizeCommit(db,session,user,needed);
if(type==='sourceAdjust'&&!canAdjustSource(fresh,payload.mode==='void'))throw new PermissionError();
if(type==='close'&&!payload.regenerate){
 const report=outcome.state.reports.find(item=>item.id===outcome.result.reportId);
 if(report&&!snap.state.closedDays.includes(report.day))await enqueueDailyReportDelivery(db,session,report);
}
if(masters)await insertReviewedPurchaseSuppliers(db,session,masters.documentReview.newSuppliers,fresh,[purchasePayload]);
if(purchasePayload){
 await verifyPurchaseSupplier(db,session,purchasePayload);
 const prior=type==='purchaseUpdate'?snap.state.purchases.find(item=>item.id===payload.purchaseId):undefined;
 if(!prior||prior.beerId!==purchasePayload.beerId||prior.supplierId!==purchasePayload.supplierId)
  await bindConfirmedPurchaseSupply(db,session,[purchasePayload],fresh.id);
}
if(systemConfirmation)validateSystemAssistantStoreCommand(systemConfirmation,{...fresh,authSessionId:user.authSessionId},{type,payload,revision,idempotencyKey:key});if(tapConfirmation)validateTapControlStoreCommand(tapConfirmation,{...fresh,authSessionId:user.authSessionId},{type,payload,revision,idempotencyKey:key},true);if(source){
 const purchase=snap.state.purchases.find(item=>item.id===source.purchaseId);
 if(!purchase||purchase.beerId!==payload.id||purchase.supplierId!==source.supplierId)throw Error('本单酒款或供应商已变化，请重新核对后保存');
 await bindConfirmedPurchaseSupply(db,session,[purchase],fresh.id);
}
if(type==='beerSave'&&payload.catalogCupId){const cup=await db.collection('catalog_cups').findOne({id:payload.catalogCupId},{session});if(!cup||cup.name!==(outcome.state.beers.find(b=>b.id===payload.id)||outcome.state.beers.at(-1))?.catalog?.['10'])throw Error('杯型关联已变化，请重新核对');}if(imageValues.length)await validateLocalImageReferences(db,imageValues,session);if(type==='beerSave'&&payload.supplierPreparationTask)await finishSupplierPreparation(db,session,fresh,outcome.state.beers.find(b=>b.id===payload.id)!,payload.supplierPreparationTask);await verifySupplierPaymentEntry(db,snap.state,outcome.state,session);await verifySupplierReceiptLimits(db,session,snap.state,outcome.state);await audit(db,session,user,type,payload.kegId||payload.beerId||'store',{
 ...(type==='kegEdit'&&payload.purchasePrice!==undefined?{manualPriceChange:{
  before:snap.state.kegs.find(row=>row.id===payload.kegId)?.purchasePrice??'',
  after:outcome.state.kegs.find(row=>row.id===payload.kegId)?.purchasePrice??''
 }}:{}),input:Object.fromEntries(['purchaseId','supplierId','settlementTerms','paymentStatus','amount','note','confirmed','expectedUpdatedAt','logistics','futures','purchasePrice','batch','kegId','beerId','countId','sessionId','ids','slot','tap','physicalTap','firstAt','mountedAt','shelfLifeDays','produced','expires','arrived','liters','count','destination','day','occurredAt','businessDay','reason','correctionReason','imageUrl','regenerate','remaining','name','brewery','style','styleLabel','operatingRole','origin','originLabel','abv','newBeer','newSupplier','catalogCupId','board'].filter(k=>Object.hasOwn(payload,k)).map(k=>[k,payload[k]])),revision:snap.revision,events:outcome.state.events.slice(snap.state.events.length),result:outcome.result});});if(!saved){const latest=await readStore(user.id);const retry=latest.state.processed.find(x=>x.key===token);if(retry&&retry.hash===hash)return complete(latest.state,latest.revision,retry.result);return reject({message:'另一项操作已先完成，请刷新后核对'},409);}return complete(outcome.state,saved.revision,outcome.result);}catch(e){const failure=(data:Record<string,unknown>,status:number)=>{report(saveAttempted?'unknown':'rejected','HTTP_'+status);return response({...data,executionStatus:saveAttempted?'unknown':'rejected'},status);};if(e instanceof SystemAssistantError)return failure({message:e.message},e.status);if(e instanceof TapControlError)return failure({message:e.message},e.status);if(e instanceof PermissionError)return failure({message:e.message},403);const msg=e instanceof Error?e.message:'保存失败';if(/Mongo|database|replica|transaction/i.test(msg)){console.error(e);return failure({message:'保存暂不可用，输入已保留；请重试'},503);}return failure({message:msg},400);}}
