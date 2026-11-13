import {createHash,randomUUID} from 'node:crypto';
import {actor,sameOrigin} from './auth';
import {requirePermissions,authorizeCommit,audit,PermissionError} from './authorization';
import {can,type Permission} from './permissions';
import {readStoreWithRelated,saveStore} from '../db/store';
import {command,dayOf} from './domain';
import {checkedPlanInput,successionRows,successionPastTiming,SuccessionError,type SuccessionPlan} from './succession';
import {supplierDeliveryAnalysis,addDeliveryDays,deliveryDay} from './supplier-delivery';
import {assertBoardSelection} from './board-overview';
const reads=['inventory.view','beer.view'] as const,writes=[...reads,'inventory.assign'] as const;
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const failure=(error:unknown)=>reply({message:error instanceof Error?error.message:'接续办理失败，输入已保留'},error instanceof PermissionError?403:error instanceof SuccessionError?error.status:503);
type TransportMetric=ReturnType<typeof supplierDeliveryAnalysis>['all']['transportFull'];
export type SuccessionHistoricalReference={asOf:string;all:TransportMetric;recent90:TransportMetric;selectedWindow:'all'|'recent90'|null;selectedReference:TransportMetric['reference']};
/** References are the same supplier-wide metrics shown on the supplier page.
 * Prefer recent evidence once its own five-batch threshold is met. */
export function successionHistoricalReference(analysis:ReturnType<typeof supplierDeliveryAnalysis>):SuccessionHistoricalReference{
 const all=analysis.all.transportFull,recent90=analysis.recent90.transportFull,selectedWindow=recent90.reference?'recent90':all.reference?'all':null;
 return {asOf:analysis.asOf,all,recent90,selectedWindow,selectedReference:selectedWindow==='recent90'?recent90.reference:selectedWindow==='all'?all.reference:null};
}
export function successionShipmentTiming(expectedOn:string,preparationDays:number|null,batch:any,history:SuccessionHistoricalReference,today:string,supplyNeedsReview=false):{label:string;basis:string}{
 const metricText=(metric:TransportMetric)=>metric.reference?metric.reference.min+'～'+metric.reference.max+'天（'+metric.samples+'个有效样本／'+metric.independentBatches+'个独立批次）':'样本不足（'+metric.samples+'个有效样本／'+metric.independentBatches+'个独立批次，至少5批）';
 const historyText='历史整批运输：近90天'+metricText(history.recent90)+'；全历史'+metricText(history.all);
 if(!batch||supplyNeedsReview||batch.fullOn||batch.canceled||batch.issues?.length||!deliveryDay(batch.shippedOn))return {label:'交期待核实',basis:'本位发货批次、数量或日期待核实；'+historyText};
 if(preparationDays===null)return {label:'交期待核实',basis:'人工准备天数尚未明确；'+historyText};
 const supplierKnown=!!batch.latestExpectedMinOn&&!!batch.latestExpectedMaxOn,supplierText=supplierKnown?'供应商本批最新预计 '+batch.latestExpectedMinOn+'～'+batch.latestExpectedMaxOn:'供应商本批预计缺失';
 if(batch.overdue||supplierKnown&&batch.latestExpectedMaxOn<today)return {label:'交期待核实',basis:supplierText+'；本批预计已过且尚未收齐，须核对新的到货安排；'+historyText+'；人工准备'+preparationDays+'天'};
 const supplierMin=supplierKnown?addDeliveryDays(batch.latestExpectedMinOn,preparationDays):'',supplierMax=supplierKnown?addDeliveryDays(batch.latestExpectedMaxOn,preparationDays):'',reference=history.selectedReference,historicalMin=reference?addDeliveryDays(batch.shippedOn,reference.min):'',historicalMax=reference?addDeliveryDays(batch.shippedOn,reference.max):'',historicalReadyMin=historicalMin?addDeliveryDays(historicalMin,preparationDays):'',historicalReadyMax=historicalMax?addDeliveryDays(historicalMax,preparationDays):'';
 const label=(supplierMin&&supplierMin>expectedOn||historicalReadyMin&&historicalReadyMin>expectedOn)?'预计赶不上':(supplierMax&&supplierMax>expectedOn||historicalReadyMax&&historicalReadyMax>expectedOn)?'时间偏紧':supplierKnown?'预计来得及':'交期待核实';
 const referenceText=reference?'；按实际发货日'+batch.shippedOn+'＋'+(history.selectedWindow==='recent90'?'近90天':'全历史')+'实际运输参考，到货参考 '+historicalMin+'～'+historicalMax:'；历史样本不足，未据历史推算到货日期';
 return {label,basis:supplierText+'；'+historyText+referenceText+'；另按人工准备'+preparationDays+'天比较接续日'+expectedOn+'。历史参考不改写供应商原预计，以实际实收与准备为准'};
}
async function snapshot(user:any){return readStoreWithRelated(user.id,async(db,session)=>{const plans=await db.collection<SuccessionPlan>('succession_plans').find({},{session}).toArray();const sources=await db.collection('supplier_intake_submissions').find({realm:'supplier'},{session}).toArray();const lifecyclePlans=await db.collection('lifecycle_plans').find({},{session}).toArray();const cups=await db.collection('catalog_cups').find({},{session}).toArray();const suppliers=await db.collection('suppliers').find({},{session,projection:{name:1,version:1,purchaseLinkRevisions:1}}).toArray();return {plans,sources,lifecyclePlans,cups,suppliers};});}
export async function readSuccession(request:Request){try{const user=await actor(request);if(!user)return reply({message:'请先登录'},401);requirePermissions(user,reads);const snap=await snapshot(user),fresh=await actor(request);if(!fresh||fresh.authSessionId!==user.authSessionId)return reply({message:'登录已变化'},401);requirePermissions(fresh,reads);
 const today=dayOf(new Date().toISOString()),r=snap.related,canViewPurchases=can(fresh,'purchase.view')&&can(fresh,'supplier.view'),canPrepare=['purchase.view','beer.view','catalog.view','supplier.view'].every(p=>can(fresh,p as Permission));
 const rows=successionRows(snap.state,r.plans,r.sources,r.lifecyclePlans as any,r.cups,r.suppliers,today);
 const supplierAnalyses=new Map<string,ReturnType<typeof supplierDeliveryAnalysis>>();const supplierAnalysis=(supplierId:string)=>{let analysis=supplierAnalyses.get(supplierId);if(!analysis){analysis=supplierDeliveryAnalysis(r.sources.filter(source=>source.supplierId===supplierId),snap.state.purchases,snap.state.kegs,today);supplierAnalyses.set(supplierId,analysis);}return analysis;};
 for(const row of rows){
  if(canViewPurchases){for(const purchase of row.purchases){
   const master=snap.state.purchases.find(p=>p.id===purchase.id),analysis=supplierAnalysis(master?.supplierId||''),batches=analysis.batches.filter(b=>b.lines.some((l:any)=>l.purchaseId===purchase.id)),pending=batches.filter(b=>!b.fullOn);
   purchase.expectedArrivalLabel=pending.length?pending.map(b=>b.latestExpectedMinOn&&b.latestExpectedMaxOn?b.latestExpectedMinOn+'～'+b.latestExpectedMaxOn:'原预计缺失').join('；'):'交期待核实';(purchase as any).delivery=batches;(purchase as any).historicalReference=successionHistoricalReference(analysis);
  }
   if(row.plan?.expectedOn&&row.plan.supply?.kind==='purchase')row.timing={label:'交期待核实',basis:'已关联采购数量，尚未明确本位对应的发货批次与实物；订单批次日期仅供核对，不据此承诺本位按期到达'};
   if(row.plan?.expectedOn&&row.plan.supply?.kind==='purchase'&&row.plan.supply.shipmentId){
    const plan=row.plan,supply=plan.supply as Extract<NonNullable<typeof plan.supply>,{kind:'purchase'}>,purchase=row.purchases.find(p=>p.id===supply.purchaseId),batch=(purchase as any)?.delivery?.find((b:any)=>b.id===supply.shipmentId),history=(purchase as any)?.historicalReference as SuccessionHistoricalReference|undefined;
    if(history)row.timing=successionShipmentTiming(plan.expectedOn,plan.preparationDays,batch,history,today,row.supplyStatus.includes('待核对'));
   }

  }else{row.purchases=[];if(row.plan){row.plan.history=[];if(row.plan.supply?.kind==='purchase'){row.plan.supply=null;row.plan.reviewReason='采购关联受权限限制';}}row.history=[];row.preparation={purchaseId:undefined,planId:undefined,href:'/catalog',missing:['准备办理权限受限']};row.missing=['准备办理权限受限'];}
  row.timing=successionPastTiming(row.timing,row.plan?.expectedOn||'',today);
  if(!can(fresh,'catalog.view')){if(row.nextBeer)row.nextBeer={...row.nextBeer,catalog:undefined};if(row.current?.beer)row.current.beer={...row.current.beer,catalog:undefined};}
 }
 return reply({revision:snap.revision,today,userId:fresh.id,rows,beers:snap.state.beers.map(({catalog,...beer})=>beer),canEdit:can(fresh,'inventory.assign'),canViewPurchases,mayAdoptPartial:can(fresh,'inventory.assign'),canCreateBeer:can(fresh,'beer.edit'),canPrepare,canOrder:can(fresh,'purchase.view'),canOpenCatalog:can(fresh,'catalog.view')});
 }catch(error){return failure(error);}}
export async function mutateSuccession(request:Request){try{if(!sameOrigin(request))return reply({message:'来源不匹配'},403);const user=await actor(request);if(!user)return reply({message:'请先登录'},401);requirePermissions(user,writes);const raw=await request.text();if(raw.length>30000)throw new SuccessionError('请求过大',413);let input:any;try{input=JSON.parse(raw);}catch{throw new SuccessionError('请求格式错误');}if(input?.source==='board'&&request.headers.get('X-Board-User-Id')!==user.id)return reply({message:'账号已变化，请重新核对预选'},403);const key=request.headers.get('Idempotency-Key');if(!key||key.length>120)throw new SuccessionError('请保留本次请求标识');const token=hash([user.id,key]),fingerprint=hash(input),snap=await snapshot(user),r=snap.related,old=r.plans.find(p=>p.slotId===input.slotId),prior=r.plans.flatMap(p=>p.mutations).find(m=>m.key===token);if(prior){if(prior.fingerprint!==fingerprint)throw new SuccessionError('同一请求不能提交不同内容',409);return reply({...prior.result,reused:true});}
 if(input.revision!==snap.revision)throw new SuccessionError('库存版本已变化，请刷新核对',409);
 const checked=checkedPlanInput(input,snap.state,r.plans,dayOf(new Date().toISOString()),can(user,'inventory.assign')),needed:Permission[]=[...writes];assertBoardSelection(input,snap.state,r.plans,dayOf(new Date().toISOString()));if(checked.supply?.kind==='purchase'){needed.push('purchase.view','supplier.view');requirePermissions(user,needed);const supply=checked.supply;const line=snap.state.purchases.find(p=>p.id===supply.purchaseId);const {catalogInventoryByBeer}=await import('./catalog-inventory');const projection=line&&catalogInventoryByBeer(snap.state,r.sources)[line.beerId]?.lines.find(l=>l.purchaseId===line.id);if(!line||!projection||projection.needsReview||supply.unit>line.count-projection.canceled)throw new SuccessionError('该待收数量已取消或来源待核对',409);
 if(supply.shipmentId){const source=r.sources.find(s=>String(s._id)===projection.submissionId),batch=source?.shipments?.find((b:any)=>b.id===supply.shipmentId),batchLine=batch?.items?.find((item:any)=>item.itemId===projection.itemId),received=(source?.receiptLinks||[]).filter((l:any)=>l.shipmentId===supply.shipmentId&&l.purchaseId===line.id).reduce((n:number,l:any)=>n+l.kegIds.length,0),claimed=r.plans.filter(p=>p.slotId!==input.slotId&&p.nextBeerId&&p.supply?.kind==='purchase'&&p.supply.purchaseId===line.id&&p.supply.shipmentId===supply.shipmentId).length;if(!batchLine||claimed>=Math.max(0,batchLine.count-received))throw new SuccessionError('本批该款待收数量已被占用或已实收，请明确选择实际桶',409);}
}
 let state=snap.state;const at=new Date().toISOString();if(checked.supply?.kind==='keg'){state=command(state,'assign',{kegId:checked.supply.kegId,slot:checked.slot.id,ruleConfirmed:input.ruleConfirmed},user,at).state;}
 const plan:SuccessionPlan={...(checked.boardSelection?{boardSelection:true}:{}),_id:checked.slot.id,id:old?.id||'succession-'+randomUUID(),slotId:checked.slot.id,version:(old?.version||0)+1,nextBeerId:checked.nextBeerId,expectedOn:checked.expectedOn,liters:checked.liters,preparationDays:checked.preparationDays,supply:checked.supply,reviewReason:'',createdAt:old?.createdAt||at,createdBy:old?.createdBy||user.id,updatedAt:at,updatedBy:user.id,history:[...(old?.history||[]),{action:input.action,at,by:user.id,before:old?{nextBeerId:old.nextBeerId,expectedOn:old.expectedOn,liters:old.liters,preparationDays:old.preparationDays,supply:old.supply}:null,after:{nextBeerId:checked.nextBeerId,expectedOn:checked.expectedOn,liters:checked.liters,supply:checked.supply}}],mutations:[...(old?.mutations||[])]};
 const result={ok:true,message:input.action==='cancel'?'接续安排已取消，原库存及采购保留':'接续计划与供给关联已保存',slotId:plan.slotId,planId:plan.id,version:plan.version};plan.mutations.push({key:token,fingerprint,result});
 const saved=await saveStore(state,snap.revision,async(db,session)=>{const fresh=await authorizeCommit(db,session,user,needed);
 if(checked.supply?.kind==='purchase'){const p=snap.state.purchases.find(p=>p.id===(checked.supply as any).purchaseId),matches=r.sources.filter(s=>s.supplierId===p?.supplierId&&s.items?.some((i:any)=>i.purchaseId===p?.id));for(const source of matches){const locked=await db.collection('supplier_intake_submissions').updateOne({_id:source._id,version:source.version},{$inc:{receiptAuthorizationFence:1}},{session});if(!locked.matchedCount)throw new SuccessionError('采购发货、实收或取消已变化，请刷新核对',409);}}
 if(checked.supply?.kind==='keg'&&state.kegs.find(k=>k.id===(checked.supply as any).kegId)?.status==='partial'&&!can(fresh,'inventory.assign'))throw new PermissionError('余酒采用授权已变化');const changed=old?await db.collection<SuccessionPlan>('succession_plans').replaceOne({_id:old._id,version:old.version},plan,{session}):await db.collection<SuccessionPlan>('succession_plans').insertOne(plan,{session});if('matchedCount'in changed&&!changed.matchedCount)throw new SuccessionError('计划已变化，请刷新核对',409);await audit(db,session,fresh,'succession.'+input.action,plan.id,{slotId:plan.slotId,version:plan.version,supply:plan.supply});});
 if(!saved){const latest=await snapshot(user),retry=latest.related.plans.flatMap(p=>p.mutations).find(m=>m.key===token);if(retry){if(retry.fingerprint!==fingerprint)throw new SuccessionError('同一请求不能提交不同内容',409);return reply({...retry.result,reused:true});}throw new SuccessionError('另一项操作已先完成，请刷新核对',409);}return reply({...result,revision:saved.revision});
 }catch(error){return failure(error);}}
