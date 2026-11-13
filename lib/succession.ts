import {boardSlotMatch} from './beer-board';
import {slots,match,dayOf,type Store,type Beer,type Keg,type Slot} from './domain';
import {catalogInventoryByBeer} from './catalog-inventory';
import {catalogLifecycleSources} from './catalog-lifecycle';
import type {LifecyclePlan} from './lifecycle-types';
export class SuccessionError extends Error {constructor(message:string,public status=400){super(message);}}
export type SuccessionSupply={kind:'keg';kegId:string;adoptPartial:boolean;reason:string}|{kind:'purchase';purchaseId:string;unit:number;shipmentId?:string};
export type SuccessionPlan={boardSelection?:boolean;_id:string;id:string;slotId:string;version:number;nextBeerId:string;expectedOn:string;liters:number|null;preparationDays:number|null;supply:SuccessionSupply|null;reviewReason:string;createdAt:string;createdBy:string;updatedAt:string;updatedBy:string;history:any[];mutations:any[]};
export const validDay=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
export const addDays=(date:string,days:number)=>new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);
export function resolvedKegId(plan:Pick<SuccessionPlan,'supply'>,_state:Store){return plan.supply?.kind==='keg'?plan.supply.kegId:undefined;}
export function claimKeys(plan:Pick<SuccessionPlan,'supply'>,state:Store){const supply=plan.supply;if(!supply)return [];const keys=supply.kind==='purchase'?['purchase:'+supply.purchaseId+':'+supply.unit]:[];const id=resolvedKegId(plan,state);if(id)keys.push('keg:'+id);return keys;}
export function kegEligibility(keg:Keg,slot:Slot,beerId:string,liters:number|null,today:string,adoptPartial=false){
 if(keg.beerId!==beerId)return '酒款不符';if(liters!==null&&keg.liters!==liters)return '规格不符';
 if(!['ready','partial'].includes(keg.status))return '桶状态不可作为接续保障';if(keg.expires&&!validDay(keg.expires))return '效期格式待核实';if(keg.expires&&keg.expires<today)return '已过期';
 if(keg.status==='partial'&&!adoptPartial)return '余酒须管理员明确采用';return '';
}
export function checkedPlanInput(input:any,state:Store,plans:SuccessionPlan[],today:string,mayAdoptPartial:boolean){
 const fail=(message:string,status=400):never=>{throw new SuccessionError(message,status);};
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['action','revision','slotId','version','nextBeerId','expectedOn','liters','preparationDays','ruleConfirmed','supply','confirmed','source'].includes(k))||input.source!==undefined&&input.source!=='board')fail('接续计划格式不正确');
 if(!['save','cancel'].includes(input.action)||input.confirmed!==true||!Number.isSafeInteger(input.revision)||input.revision<0||!Number.isSafeInteger(input.version)||input.version<0)fail('请明确确认并保留版本信息');
 const slot=slots.find(s=>s.id===input.slotId)||fail('销售位不存在');const old=plans.find(p=>p.slotId===slot.id);if((old?.version||0)!==input.version)fail('计划版本已变化，请刷新核对',409);
 if(input.action==='cancel')return {slot,old,boardSelection:false,nextBeerId:slot.fixed||'',expectedOn:'',liters:null,preparationDays:null,supply:null};
 const beer=state.beers.find(b=>b.id===input.nextBeerId)||fail('请选择已有酒款');const boardSelection=input.source==='board'||(old?.boardSelection===true&&old.nextBeerId===beer.id);
 const matching=boardSelection?boardSlotMatch(beer,slot,state):match(beer,slot);if(!matching.ok)fail('酒款不符合该销售位要求');if(matching.manual&&input.ruleConfirmed!==true)fail('请人工确认该位匹配规则');
 if(input.expectedOn!==''&&!validDay(input.expectedOn))fail('预计接续日期无效');if(input.liters!==null&&(!Number.isFinite(input.liters)||input.liters<=0||input.liters>1000))fail('请填写有效规格或留空');if(input.preparationDays!==null&&(!Number.isSafeInteger(input.preparationDays)||input.preparationDays<0||input.preparationDays>365))fail('准备天数为0至365的整数，未知请留空');
 let supply:SuccessionSupply|null=null;
 if(input.supply!==null){const value=input.supply;if(!value||typeof value!=='object'||Array.isArray(value))fail('供给关联无效');
  if(value.kind==='keg'){
   if(Object.keys(value).some(k=>!['kind','kegId','adoptPartial','reason'].includes(k))||typeof value.kegId!=='string'||typeof value.adoptPartial!=='boolean'||typeof value.reason!=='string'||value.reason.length>1000||/[\u0000-\u001f\u007f]/.test(value.reason))fail('实物关联格式无效');
   const keg=state.kegs.find(k=>k.id===value.kegId)||fail('实物桶不存在');const issue=kegEligibility(keg,slot,beer.id,input.liters,today,value.adoptPartial);if(issue)fail(issue);
   if(keg.status==='partial'&&(!mayAdoptPartial||!value.adoptPartial||!value.reason.trim()))fail('余酒须管理员明确采用并填写依据',403);
   supply={kind:'keg',kegId:keg.id,adoptPartial:keg.status==='partial',reason:value.reason.trim()};
  }else if(value.kind==='purchase'){
   if(Object.keys(value).some(k=>!['kind','purchaseId','unit','shipmentId'].includes(k))||typeof value.purchaseId!=='string'||!Number.isSafeInteger(value.unit)||value.unit<1)fail('待收数量关联格式无效');
   const p=state.purchases.find(p=>p.id===value.purchaseId)||fail('采购明细不存在');if(p.beerId!==beer.id||input.liters!==null&&p.liters!==input.liters)fail('采购酒款或规格不匹配');if((value.unit<=p.receiptIds.length&&!(old?.supply?.kind==='purchase'&&old.supply.purchaseId===p.id&&old.supply.unit===value.unit))||value.unit>p.count)fail('请选择尚未实收的唯一数量',409);if(value.shipmentId!==undefined&&(typeof value.shipmentId!=='string'||value.shipmentId.length>180))fail('发货批次关联格式无效');supply={kind:'purchase',purchaseId:p.id,unit:value.unit,...(value.shipmentId?{shipmentId:value.shipmentId}:{})};
  }else fail('请选择有效供给类型');
 }
 const candidate={supply};for(const plan of plans.filter(p=>p.slotId!==slot.id&&p.nextBeerId))if(claimKeys(candidate,state).some(key=>claimKeys(plan,state).includes(key)))fail('该实物或待收数量已保障其他销售位，请先明确释放或转分配',409);
 return {slot,old,boardSelection,nextBeerId:beer.id,expectedOn:input.expectedOn,liters:input.liters,preparationDays:input.preparationDays,supply};
}
export function successionPastTiming(timing:{label:string;basis:string},expectedOn:string,today:string){
 if(!expectedOn||expectedOn>=today)return timing;
 const prefix='原预计接续日期已过，仍以实际接续为准；';
 return {label:timing.label==='预计来得及'?'时间偏紧':timing.label,basis:timing.basis.startsWith(prefix)?timing.basis:prefix+timing.basis};
}
export function successionRows(state:Store,plans:SuccessionPlan[],sources:any[]=[],lifecyclePlans:LifecyclePlan[]=[],cups:any[]=[],suppliers:any[]=[],today=dayOf(new Date().toISOString())){
 const inventory=catalogInventoryByBeer(state,sources,today),preparations=catalogLifecycleSources(state,lifecyclePlans,cups,suppliers);
 return slots.map(slot=>{
  const stored=plans.find(p=>p.slotId===slot.id),nextBeerId=stored?.nextBeerId??slot.fixed??'',plan=stored?(({_id,mutations,...rest})=>rest)(stored):null,nextBeer=state.beers.find(b=>b.id===nextBeerId)||null,session=state.sessions.find(s=>s.slot===slot.id&&!s.end),liveKeg=session&&state.kegs.find(k=>k.id===session.kegId),current=liveKeg&&session?{beer:state.beers.find(b=>b.id===liveKeg.beerId),kegId:liveKeg.id,tap:session.tap,paused:session.paused}:null;
  const claimed=(key:string)=>plans.find(p=>p.slotId!==slot.id&&p.nextBeerId&&claimKeys(p,state).includes(key))?.slotId||'';
  const kegs=state.kegs.filter(k=>k.beerId===nextBeerId).map(k=>{const claimedBy=claimed('keg:'+k.id),reason=claimedBy?'已保障'+claimedBy:kegEligibility(k,slot,nextBeerId,stored?.liters??null,today);return {id:k.id,liters:k.liters,status:k.status,slot:k.slot,expires:k.expires,remaining:k.remaining,eligible:!reason,reason,claimedBy};});
  const purchases=state.purchases.filter(p=>p.beerId===nextBeerId).map(p=>{const line=inventory[nextBeerId]?.lines.find(l=>l.purchaseId===p.id),units=Array.from({length:Math.max(0,p.count-(line?.canceled||0)-p.receiptIds.length)},(_,i)=>i+p.receiptIds.length+1).filter(unit=>!claimed('purchase:'+p.id+':'+unit)),source=line?.submissionId?sources.find(s=>String(s._id)===line.submissionId):null;return {id:p.id,liters:p.liters,supplierName:p.supplierName,ordered:p.count,shipped:line?.shipped??null,received:p.receiptIds.length,reservedOutside:line?.reservedOutside??null,transitOutstanding:line?.transitOutstanding??null,outstanding:line?.outstanding||0,needsReview:line?.needsReview||false,canceled:line?.canceled||0,units:line?.needsReview?[]:units,submissionId:line?.submissionId,itemId:line?.itemId,shipments:source?(source.shipments||[]).filter((batch:any)=>batch.items.some((i:any)=>i.itemId===line?.itemId)).map((batch:any)=>({id:batch.id,shippedOn:batch.shippedOn,count:batch.items.find((i:any)=>i.itemId===line?.itemId)?.count||0})):[],expectedArrivalLabel:'交期待核实'};});
  const kegId=stored&&resolvedKegId(stored,state),keg=state.kegs.find(k=>k.id===kegId),purchaseId=stored?.supply?.kind==='purchase'?stored.supply.purchaseId:keg?.purchaseId,preparationSource=preparations.find(p=>p.purchaseId===purchaseId);
  const missing:string[]=[];if(nextBeer){if(!preparationSource){missing.push('资料、定价、杯型和海报准备待核对');}else{if(!preparationSource.validity?.beerCurrent)missing.push('资料确认');if(!preparationSource.storePrice||!preparationSource.validity?.purchaseCurrent)missing.push('定价核对');if(!preparationSource.cupId||!preparationSource.validity?.cupCurrent)missing.push('杯型核对');if(!preparationSource.poster?.current)missing.push('海报确认');if(preparationSource.issue)missing.push(preparationSource.issue);}}
  let physicalIssue=keg?kegEligibility(keg,slot,nextBeerId,stored?.liters??null,today,stored?.supply?.kind==='keg'&&stored.supply.adoptPartial):'';if(keg&&keg.slot!==slot.id)physicalIssue='实物待明确分配至本位';
  const linkedPurchase=stored?.supply?.kind==='purchase'?purchases.find(p=>p.id===(stored.supply as any).purchaseId):null;
  const arrivedAwaitAllocation=!!linkedPurchase&&linkedPurchase.received>0&&!!stored?.supply&&stored.supply.kind==='purchase'&&stored.supply.unit<=linkedPurchase.received;
  const purchaseSupply=stored?.supply?.kind==='purchase'?stored.supply:null;
  let supplyReview=!!purchaseSupply&&(!linkedPurchase||linkedPurchase.needsReview||purchaseSupply.unit>(linkedPurchase.ordered-linkedPurchase.canceled));
  if(purchaseSupply?.shipmentId&&linkedPurchase){const source=sources.find(s=>String(s._id)===linkedPurchase.submissionId),batch=source?.shipments?.find((b:any)=>b.id===purchaseSupply.shipmentId),line=batch?.items?.find((l:any)=>l.itemId===linkedPurchase.itemId),received=(source?.receiptLinks||[]).filter((l:any)=>l.purchaseId===purchaseSupply.purchaseId&&l.shipmentId===purchaseSupply.shipmentId).reduce((n:number,l:any)=>n+l.kegIds.length,0),claimed=plans.filter(p=>p.nextBeerId&&p.supply?.kind==='purchase'&&p.supply.purchaseId===purchaseSupply.purchaseId&&p.supply.shipmentId===purchaseSupply.shipmentId).length;supplyReview ||= !line||linkedPurchase.canceled>0||claimed>Math.max(0,line.count-received);}
  const unlinkedPhysical=!stored?.supply&&kegs.some(k=>k.eligible);
  const covered=!supplyReview&&!!linkedPurchase&&(linkedPurchase.outstanding>0||arrivedAwaitAllocation);const physical=!!keg&&!physicalIssue;
  const supplyStatus=!nextBeer?'待选款':physical?'实物已落实':supplyReview?'供给待核对：数量取消、已收或批次分配已变化':keg?physicalIssue:arrivedAwaitAllocation?'本采购已实收，待指定实物桶':unlinkedPhysical?'可用实物待明确关联':covered?'待到货':purchases.some(p=>p.outstanding>0)?'已有订单待明确关联':'待订货';
  const status=!nextBeer?'待选款':physical?missing.length?'待准备':'可以接续':supplyReview||keg||arrivedAwaitAllocation||unlinkedPhysical?'待准备':covered||purchases.some(p=>p.outstanding>0)?'待到货':'待订货';
  const expected=stored?.expectedOn||'',expiryRisk=!!keg&&!!expected&&validDay(keg.expires)&&keg.expires<expected;
  const timing=successionPastTiming({label:!expected?'接续日期待定':expiryRisk?'时间偏紧':physical&&!keg?.expires?'效期待核实':physical&&!missing.length?'预计来得及':'交期待核实',basis:!expected?'未安排日期':expiryRisk?'已关联实物在预计接续日前到期':physical&&!keg?.expires?'实物已落实，到期日期未知，接续时核对现场状态':physical&&!missing.length?'本位实物与必要准备已落实':'交期或准备时间依据尚待核实'},expected,today);
  return {slot,plan,current,nextBeer,status,supplyStatus,missing,timing,kegs,purchases,preparation:{purchaseId,planId:preparationSource?.planId,href:purchaseId?'/preparation?'+new URLSearchParams({purchaseId,beerId:nextBeerId,...(preparationSource?.planId?{planId:preparationSource.planId}:{}),slotId:slot.id}):'/catalog?'+new URLSearchParams({beerId:nextBeerId,slotId:slot.id}),missing},history:stored?.history||[],expiryRisk};
 });
}
