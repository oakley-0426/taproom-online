import {isAvailableReserve,slots,successionSlot,type Keg,type MountArrangement,type Slot,type Store} from './domain';

type RotationPosition={waiting?:Keg;reserve?:Keg};

export function hasSelectionHistory(plan:{history?:{action:string}[];nextBeerId:string}){
 const last=plan.history?.findLast(entry=>['save','cancel','mounted'].includes(entry.action));
 return last?last.action==='save':!!plan.nextBeerId;
}

// Opening stock is available in the picker immediately. A prior plan or
// a same-beer fallback must not assign these newly inventoried kegs by itself.
export function eligibleForImplicitReserve(keg:Keg,selectedAt?:string|null){
 if(!keg.openingInventory||keg.slot)return true;
 return !!selectedAt&&!!keg.openingInventoryAt&&Date.parse(selectedAt)>Date.parse(keg.openingInventoryAt);
}
export function lastSelectionSavedAt(plan:{history?:{action:string;at?:string}[];createdAt?:string}){
 const last=plan.history?.findLast(entry=>['save','cancel','mounted'].includes(entry.action));
 return last?(last.action==='save'?last.at:null):plan.createdAt;
}

/** One physical keg can occupy only one place on the board. Explicit supply
 * and assignments take precedence over unassigned replacement stock. */
export function boardRotation(state:Store,plans:MountArrangement[],today:string){
 // Preserve each group's priority for shared, unassigned stock. The board
 // itself always renders the fixed A1…D5 labels in their original order.
 const ordered=state.boardSlotOrder?.map(id=>slots.find(slot=>slot.id===id)!)??slots;
 const latestBySlot=new Map<string,Store['sessions'][number]>(),salesBySlot=new Map<string,Store['sessions'][number]>();
 for(const session of state.sessions){
  const id=successionSlot(state,session);
  latestBySlot.set(id,session);
  if(session.endKind==='finish'&&session.successorKegId)salesBySlot.set(id,session);
 }
 const positions=new Map<string,RotationPosition>(slots.map(slot=>[slot.id,{}]));
 const used=new Set(state.sessions.filter(session=>!session.end).map(session=>session.kegId));
 const inventory=state.kegs.filter(keg=>!used.has(keg.id)&&isAvailableReserve(keg,today))
  .sort((a,b)=>(a.expires||'9999').localeCompare(b.expires||'9999')||a.id.localeCompare(b.id));
 const beers=new Map(state.beers.map(beer=>[beer.id,beer]));
 const eligible=(keg:Keg,slot:Slot)=>{
  const beer=beers.get(keg.beerId);
  return !!beer&&(!keg.slot||keg.slot===slot.id);
 };
 const belongsToSupply=(keg:Keg,plan:MountArrangement)=>plan.supplyKind==='keg'
  ? plan.kegId===keg.id
  : plan.supplyKind==='purchase'&&!!keg.purchaseId&&keg.purchaseId===plan.purchaseId&&(!plan.shipmentId||!!plan.shipmentKegIds?.includes(keg.id));
 for(const slot of ordered){
  if(state.sessions.some(session=>session.slot===slot.id&&!session.end))continue;
  const last=latestBySlot.get(slot.id);
  if(last?.endKind!=='finish'||!last.successorKegId)continue;
  const waiting=inventory.find(keg=>keg.id===last.successorKegId&&keg.slot===slot.id&&eligible(keg,slot));
  if(waiting){positions.get(slot.id)!.waiting=waiting;used.add(waiting.id);}
 }
 function reserve(slot:Slot,accept:(keg:Keg)=>boolean,allowPartial=false){
  const row=positions.get(slot.id)!;
  if(row.reserve)return;
  const available=inventory.filter(keg=>!used.has(keg.id)&&eligible(keg,slot)&&
   (keg.status==='ready'||allowPartial)&&!plans.some(other=>other.slotId!==slot.id&&belongsToSupply(keg,other))&&accept(keg));
  // Prefer stock already assigned here, then earliest expiration and stable ID.
  const keg=available.find(keg=>keg.slot===slot.id)||available[0];
  if(keg){row.reserve=keg;used.add(keg.id);}
 }
 // The spent keg identifies the previous beer, never a reusable keg.
 // Keep this preference after its successor is mounted. An edited plan takes priority.
 const departed=new Map<string,Store['sessions'][number]>();
 for(const slot of ordered){
  const sale=salesBySlot.get(slot.id);
  const latest=latestBySlot.get(slot.id);
  if(sale&&latest&&(sale.id===latest.id||latest.kegId===sale.successorKegId))departed.set(slot.id,sale);
 }
 const planned=plans.flatMap(plan=>{
  const slot=slots.find(slot=>slot.id===plan.slotId);
  if(!plan.supplyKind&&plan.explicitSelection===false)return [];
  const sale=departed.get(plan.slotId);
  const promoted=sale&&state.kegs.find(keg=>keg.id===sale.successorKegId);
  if(sale&&sale.successorPlanVersion===plan.version&&promoted?.beerId===plan.nextBeerId)return [];
  return slot&&plan.nextBeerId?[{slot,plan}]:[];
 }).sort((a,b)=>ordered.indexOf(a.slot)-ordered.indexOf(b.slot));
 for(const {slot,plan} of planned){
  if(plan.supplyKind)reserve(slot,keg=>belongsToSupply(keg,plan)&&keg.beerId===plan.nextBeerId&&(plan.liters===null||keg.liters===plan.liters),plan.adoptPartial);
 }
 for(const {slot,plan} of planned){
  if(!plan.supplyKind)reserve(slot,keg=>eligibleForImplicitReserve(keg,plan.selectedAt)&&keg.beerId===plan.nextBeerId&&(plan.liters===null||keg.liters===plan.liters));
 }
 // If a different backup bypassed the waiting keg, keep that actual waiting
 // keg as the next backup unless a later choice already filled the right side.
 for(const slot of ordered){
  const session=state.sessions.find(row=>row.slot===slot.id&&!row.end);
  if(session?.previousWaitingKegId)reserve(slot,keg=>keg.id===session.previousWaitingKegId,true);
 }
 for(const slot of ordered){
  const sale=departed.get(slot.id),outgoing=sale&&state.kegs.find(keg=>keg.id===sale.kegId);
  if(outgoing)reserve(slot,keg=>eligibleForImplicitReserve(keg)&&keg.id!==outgoing.id&&keg.beerId===outgoing.beerId);
 }
 for(const slot of ordered)reserve(slot,keg=>keg.slot===slot.id);
 for(const slot of ordered){
  const live=state.sessions.find(s=>!s.end&&s.slot===slot.id);
  const current=live&&state.kegs.find(keg=>keg.id===live.kegId);
  if(current)reserve(slot,keg=>eligibleForImplicitReserve(keg)&&keg.beerId===current.beerId);
 }
 return positions;
}
