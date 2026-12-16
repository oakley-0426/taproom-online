import type {Db,ClientSession} from 'mongodb';
import {successionSlot,type Store} from './domain';
import {hasSelectionHistory} from './board-rotation';
import {claimKeys,resolvedKegId,SuccessionError,type SuccessionPlan} from './succession';
/** Every stock writer runs this under the shared revision fence. The original
 * state writer and its authorization callback commit or roll back together. */
export async function reconcileSuccession(db:Db,session:ClientSession,state:Store,oldSessions:any[],oldKegs:any[]){
 const plans=await db.collection<SuccessionPlan>('succession_plans').find({},{session}).toArray();if(!plans.length)return;
 const kegById=new Map(state.kegs.map(keg=>[keg.id,keg])),oldKegById=new Map(oldKegs.map(keg=>[keg.id,keg]));
 const oldSessionById=new Map(oldSessions.map(binding=>[binding.id,binding]));
 const oldAssignedSlots=new Map<string,Set<string>>(),oldSessionsBySlot=new Map<string,any[]>();
 for(const binding of oldSessions){
  const position=successionSlot(state,binding);
  const atSlot=oldSessionsBySlot.get(position)||[];atSlot.push(binding);oldSessionsBySlot.set(position,atSlot);
  if(position){const assigned=oldAssignedSlots.get(binding.kegId)||new Set<string>();assigned.add(position);oldAssignedSlots.set(binding.kegId,assigned);}
 }
 const latestSessionBySlot=new Map<string,Store['sessions'][number]>();
 const used=new Map<string,string>();for(const plan of plans.filter(p=>p.nextBeerId))for(const key of claimKeys(plan,state)){const other=used.get(key);if(other&&other!==plan.slotId)throw new SuccessionError('接续保障存在重复分配，请先核对原计划',409);used.set(key,plan.slotId);}
 for(const plan of plans){if(!plan.nextBeerId)continue;const target=resolvedKegId(plan,state),keg=target===undefined?undefined:kegById.get(target),before=oldKegById.get(target);if(keg&&before&&keg.slot!==before.slot&&keg.slot!==plan.slotId)throw new SuccessionError('该实物已保障'+plan.slotId+'，请先在接续计划明确释放再转分配',409);}
 for(const binding of state.sessions){
  const position=successionSlot(state,binding);
  const priorAtSlot=latestSessionBySlot.get(position);latestSessionBySlot.set(position,binding);
  const oldBinding=oldSessionById.get(binding.id);
  if(oldBinding&&(!binding.slot||oldBinding.slot||oldBinding.end))continue;
  const keg=kegById.get(binding.kegId),plan=plans.find(p=>p.slotId===binding.slot&&p.nextBeerId&&hasSelectionHistory(p));if(!keg||!plan)continue;
  // A successor already moved into the vacant position at sell-out. Later edits
  // to its backup belong to the following keg, even when both beers are alike.
  if(priorAtSlot?.successorKegId===keg.id&&priorAtSlot.successorPlanVersion!==plan.version&&resolvedKegId(plan,state)!==keg.id)continue;
  const supplemented=!!oldBinding&&!oldBinding.slot;
  const event=supplemented?state.events.findLast(e=>e.type==='assign'&&e.kegId===keg.id):state.events.find(e=>e.type==='mount'&&e.kegId===keg.id&&e.occurredAt===binding.start);if(binding.historical||!event||event.occurredAt!==event.recordedAt)continue; // historical entry is not a present-day succession
  if(oldAssignedSlots.get(keg.id)?.has(binding.slot))continue; // temporary off/on of the same physical keg
  if(plan.history.some(h=>h.sessionId===binding.id))continue;
  const linked=resolvedKegId(plan,state);
  const waiting=binding.previousWaitingKegId&&kegById.get(binding.previousWaitingKegId);
  if(waiting&&(linked===waiting.id||waiting.beerId===plan.nextBeerId&&keg.beerId!==plan.nextBeerId))continue;

  // Preserve the latest start and, on ties, the last original history entry.
  let previous:any;
  for(const old of oldSessionsBySlot.get(binding.slot)||[]){
   if(old.kegId===keg.id||!(old.start<=binding.start))continue;
   if(!previous||old.start.localeCompare(previous.start)>=0)previous=old;
  }
  const sameBeerRenewal=previous&&oldKegById.get(previous.kegId)?.beerId===keg.beerId;
  // A routine fresh keg keeps the next different beer and its guarantee untouched.
  // A same-beer plan advances only when its supply names this actual new keg.
  const usesBoardPick=binding.boardReserveMount&&plan.boardSelection&&plan.nextBeerId===keg.beerId&&!plan.supply;
  if(sameBeerRenewal&&!usesBoardPick&&linked!==keg.id&&(plan.nextBeerId!==keg.beerId||plan.liters===null||plan.liters===keg.liters))continue;
  let supplyMatches=!plan.supply||plan.supply.kind==='keg'&&linked===keg.id||plan.supply.kind==='purchase'&&keg.purchaseId===plan.supply.purchaseId;
  if(supplyMatches&&plan.supply?.kind==='purchase'&&plan.supply.shipmentId){const source=await db.collection('supplier_intake_submissions').findOne({realm:'supplier','items.purchaseId':plan.supply.purchaseId,'shipments.id':plan.supply.shipmentId},{session});supplyMatches=!!source?.receiptLinks?.some((link:any)=>link.purchaseId===(plan.supply as any).purchaseId&&link.shipmentId===(plan.supply as any).shipmentId&&link.kegIds.includes(keg.id));}
  const matches=keg.beerId===plan.nextBeerId&&(plan.liters===null||keg.liters===plan.liters)&&supplyMatches;
  const at=event.recordedAt,snapshot={nextBeerId:plan.nextBeerId,expectedOn:plan.expectedOn,liters:plan.liters,preparationDays:plan.preparationDays,supply:plan.supply};
  const history={action:matches?'mounted':'unexpected_mount',at,by:event.actorId||'',sessionId:binding.id,kegId:keg.id,before:snapshot};
  if(matches){delete plan.boardSelection;plan.nextBeerId='';plan.supply=null;plan.expectedOn='';plan.preparationDays=null;plan.reviewReason='';}
  else plan.reviewReason='实际改上其他酒款、规格或实物，原接续计划保留待核对';
  plan.version++;plan.updatedAt=at;plan.updatedBy=event.actorId||'';plan.history.push(history);
  await db.collection<SuccessionPlan>('succession_plans').replaceOne({_id:plan._id},plan,{session});
 }
}
