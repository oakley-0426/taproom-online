import {boardRotation,eligibleForImplicitReserve,hasSelectionHistory,lastSelectionSavedAt} from './board-rotation';
import {BEER_BOARDS,beerBoard,type BeerBoardId} from './beer-board';
import {slots,dayOf,reserves,type Beer,type Keg,type Slot,type Store,type MountArrangement} from './domain';
import {catalogInventoryByBeer,type CatalogInventoryLine} from './catalog-inventory';
import {isPhysicalStock} from './inventory-display';
import {claimKeys,kegEligibility,successionRows,SuccessionError,type SuccessionPlan} from './succession';

import type {LifecyclePlan} from './lifecycle-types';

export type BoardPreparation={
 lifecyclePlans:LifecyclePlan[];
 cups:{id:string;name:string}[];
 suppliers:{_id:unknown;name:string;version?:number}[];
};

export type BoardBeer=Pick<Beer,'id'|'name'|'brewery'|'style'|'styleLabel'|'origin'|'abv'|'tags'|'imageUrl'>&{stockCount:number};
export type BoardCandidate={beer:BoardBeer;available:number;manual:boolean;firstExpiry:string};
export type BoardPlan={version:number;nextBeerId:string;nextBeerName:string;expectedOn:string;liters:number|null;preparationDays:number|null;selectedAt:string|null;review:string;supplyLinked:boolean};
export type BoardBinding={id:string;kegId:string;tap:number|null;slot:string;liters:number|null;expires:string;paused:boolean;mountedAt:string|null;beer:BoardBeer|null;issue:string};
type BoardKeg={beer:BoardBeer;kegId:string;liters:number;expires:string};
export type BoardLiveRow={slot:Slot;current:BoardBinding|null;waiting:BoardKeg|null;reserve:BoardKeg|null;reserveIds:string[];readySelection:boolean;nextName:string;nextStatus:string;plan:BoardPlan|null;candidates:BoardCandidate[];swapBlocked?:boolean;pickBlocked?:boolean};
export type BoardStock={beer:BoardBeer;kegs:Pick<Keg,'id'|'liters'|'status'|'expires'|'remaining'|'slot'>[];available:number;selectedBy:string[];selectedAt:string|null;review:string[]};
export type BoardOrderLine=CatalogInventoryLine&{supplierName:string;liters:number;logistics:string;shipmentLabels:string[]};
export type BoardOrder={beer:BoardBeer;outstanding:number;reserved:number|null;transit:number|null;needsReview:boolean;lines:BoardOrderLine[]};
export type BoardOverview={boards:{id:BeerBoardId;name:string;index:number;live:BoardLiveRow[];stock:BoardStock[];ordered:BoardOrder[]}[];unarranged:BoardBinding[];uncategorized:{count:number;beers:BoardBeer[];stock:BoardStock[];ordered:BoardOrder[]};canViewPurchases:boolean};

/** Selection order comes from saved plan history. Updating unrelated plan fields
 * cannot move a beer to the end; cancellation and actual succession reset it. */
export function boardPreselectedAt(plan:SuccessionPlan):string|null{
 if(!plan.nextBeerId)return null;
 let current='',at:string|null=null;
 for(const entry of plan.history||[]){
  if(entry.action==='cancel'||entry.action==='mounted'){current='';at=null;continue;}
  if(entry.action!=='save')continue;
  const selected=entry.after?.nextBeerId;
  if(typeof selected!=='string')continue;
  if(selected!==current){current=selected;at=typeof entry.at==='string'?entry.at:null;}
 }
 // Early supported plans have no structured history. Their creation time is
 // stable, unlike updatedAt, and does not manufacture a newer selection time.
 if(!(plan.history||[]).length)return plan.createdAt||null;
 return current===plan.nextBeerId?at:null;
}

function publicBeer(beer:Beer,images:boolean,stockCount:number):BoardBeer{
 const {id,name,brewery,style,styleLabel,origin,abv,tags}=beer;
 const imageUrl=beer.catalog?.['6']||beer.catalog?.['7']||beer.imageUrl;
 return {id,name,brewery,style,styleLabel,origin,abv,tags,stockCount,...(images&&imageUrl?{imageUrl}:{})};
}

/** A board pick is intent only. Partial kegs still require the original explicit
 * adoption workflow; active, held, expired and claimed stock cannot support it. */
export function boardAvailableKegs(state:Store,plans:SuccessionPlan[],slot:Slot,beer:Beer,today:string,liters:number|null=null){
 return state.kegs.filter(keg=>keg.status==='ready'&&(!keg.slot||keg.slot===slot.id)&&!state.sessions.some(session=>!session.end&&session.kegId===keg.id)&&!kegEligibility(keg,slot,beer.id,liters,today)&&!plans.some(plan=>plan.slotId!==slot.id&&plan.nextBeerId&&claimKeys(plan,state).includes('keg:'+keg.id)));
}

function boardArrangements(state:Store,plans:SuccessionPlan[]):MountArrangement[]{
 return plans.filter(plan=>plan.nextBeerId).map(plan=>({
  ...state.mountArrangements?.find(saved=>saved.slotId===plan.slotId&&saved.version===plan.version),
  slotId:plan.slotId,nextBeerId:plan.nextBeerId,liters:plan.liters,version:plan.version,selectedAt:lastSelectionSavedAt(plan),boardSelection:plan.boardSelection,explicitSelection:hasSelectionHistory(plan),
  supplyKind:plan.supply?.kind||null,kegId:plan.supply?.kind==='keg'?plan.supply.kegId:null,
  ...(plan.supply?.kind==='keg'?{adoptPartial:plan.supply.adoptPartial}:{}),
  ...(plan.supply?.kind==='purchase'?{purchaseId:plan.supply.purchaseId,shipmentId:plan.supply.shipmentId}:{})
 }));
}

function unavailableForPick(rotation:ReturnType<typeof boardRotation>,plans:SuccessionPlan[],slotId:string){
 const unavailable=new Set<string>();
 for(const [id,row] of rotation){
  if(row.waiting)unavailable.add(row.waiting.id);
  // Fixed defaults remaining after cancellation or mount are suggestions.
  // Only saved intent or a linked supply protects unassigned stock here.
  const plan=plans.find(plan=>plan.slotId===id);
  if(id!==slotId&&row.reserve&&plan?.nextBeerId&&(plan.supply||hasSelectionHistory(plan)))unavailable.add(row.reserve.id);
 }
 return unavailable;
}

/** Narrow board operators must not erase a linked supply or an explicit
 * logistics commitment while replacing an in-store selection. */
export function protectedBoardPlan(plan:SuccessionPlan|undefined){
 return !!(plan?.nextBeerId&&(plan.supply||plan.expectedOn||plan.liters!==null||plan.preparationDays!==null));
}
export function assertScopedBoardInput(input:unknown){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new SuccessionError('当前权限仅可办理在库下一款预选',403);
 const value=input as Record<string,unknown>;
 const shared=['source','action','revision','slotId','version','confirmed'];
 if(value.source!=='board'||(value.action!=='save'&&value.action!=='cancel')||
   Object.keys(value).some(key=>!(value.action==='save'?[...shared,'nextBeerId','expectedOn','liters','preparationDays','supply']:shared).includes(key))||
   value.action==='save'&&(value.expectedOn!==''||value.liters!==null||value.preparationDays!==null||value.supply!==null)){
  throw new SuccessionError('当前权限仅可办理在库下一款预选，不可改供给、规格或交期',403);
 }
}
export function assertScopedBoardPlan(plan:SuccessionPlan|undefined){
 if(protectedBoardPlan(plan))throw new SuccessionError('原安排含供给或交期，请由店长调整',403);
}

/** Called for the new entry before the shared transaction's revision fence.
 * The original succession entry retains its broader pending/partial workflow. */
export function assertBoardSelection(input:any,state:Store,plans:SuccessionPlan[],today:string){
 if(input.source!=='board'||input.action==='cancel')return;
 const slot=slots.find(slot=>slot.id===input.slotId),beer=state.beers.find(beer=>beer.id===input.nextBeerId);
 if(input.supply!==null)throw new SuccessionError('酒板预选只保存意向，请在接续准备明确关联供给');
 if(!slot||!beer)throw new SuccessionError('销售位或酒款不存在');
 const rotation=boardRotation(state,boardArrangements(state,plans),today);
 const unavailable=unavailableForPick(rotation,plans,slot.id);
 if(!boardAvailableKegs(state,plans,slot,beer,today,input.liters).some(keg=>!unavailable.has(keg.id)))throw new SuccessionError('可用实物已变化，原意向保留，请刷新核对库存及占用',409);
}

export function boardOverview(state:Store,plans:SuccessionPlan[],sources:Record<string,any>[]=[],today=dayOf(new Date().toISOString()),options:{canViewPurchases?:boolean;canViewImages?:boolean;preparation?:BoardPreparation;scopedPicks?:boolean}={}):BoardOverview{
 const canViewPurchases=options.canViewPurchases===true,images=options.canViewImages===true;
 const inventory=catalogInventoryByBeer(state,sources,today),byId=new Map(state.beers.map(beer=>[beer.id,beer]));
 const rotation=boardRotation(state,boardArrangements(state,plans),today);
 const mounted=new Set(state.sessions.filter(s=>!s.end).map(s=>s.kegId));
 const counts=new Map<string,number>();
 for(const keg of state.kegs)if(isPhysicalStock(keg)&&!mounted.has(keg.id))counts.set(keg.beerId,(counts.get(keg.beerId)||0)+1);
 const displayBeer=(beer:Beer,withImages=images)=>publicBeer(beer,withImages,counts.get(beer.id)||0);
 const displayKeg=(keg:Keg|undefined)=>{const beer=keg&&byId.get(keg.beerId);return keg&&beer?{beer:displayBeer(beer),kegId:keg.id,liters:keg.liters,expires:keg.expires}:null;};
 const preparation=options.preparation;
 const statuses=new Map(canViewPurchases
  ? successionRows(state,plans,sources,preparation?.lifecyclePlans,preparation?.cups,preparation?.suppliers,today).map(row=>[row.slot.id,row.status])
  : []);
 const binding=(session:Store['sessions'][number]):BoardBinding=>{const keg=state.kegs.find(row=>row.id===session.kegId),beer=keg&&byId.get(keg.beerId);return {id:session.id,kegId:session.kegId,tap:session.tapSource==='specified'?session.tap:null,slot:session.slot,liters:keg?.liters??null,expires:keg?.expires||'',paused:session.paused,mountedAt:session.start||null,beer:beer?displayBeer(beer):null,issue:!keg||!beer?'实物或酒款关联待核对':''};};
 const selections=plans.filter(plan=>boardPreselectedAt(plan)).map(plan=>({plan,at:boardPreselectedAt(plan)!}));
 const stock:BoardStock[]=[],ordered:BoardOrder[]=[];
 for(const beer of state.beers){
  const kegs=state.kegs.filter(keg=>keg.beerId===beer.id&&isPhysicalStock(keg)&&!state.sessions.some(session=>!session.end&&session.kegId===keg.id)),selected=selections.filter(selection=>selection.plan.nextBeerId===beer.id).sort((a,b)=>a.at.localeCompare(b.at)||a.plan.slotId.localeCompare(b.plan.slotId));
  if(kegs.length){
   const available=kegs.filter(keg=>keg.status==='ready'&&!kegEligibility(keg,slots[0],beer.id,null,today)&&!plans.some(plan=>plan.nextBeerId&&claimKeys(plan,state).includes('keg:'+keg.id))).length;
   const review=selected.flatMap(({plan})=>{const slot=slots.find(row=>row.id===plan.slotId);return !slot?['原接续销售位待核对']:boardAvailableKegs(state,plans,slot,beer,today,plan.liters).length?plan.reviewReason?[plan.reviewReason]:[]:[plan.slotId+' 已保存意向的库存、规格或占用状态待核对'];});
   stock.push({beer:displayBeer(beer),kegs:kegs.map(({id,liters,status,expires,remaining,slot})=>({id,liters,status,expires,remaining,slot})),available,selectedBy:selected.map(({plan})=>plan.slotId),selectedAt:selected[0]?.at||null,review:[...new Set(review)]});
  }
  if(canViewPurchases){
   const pending=(inventory[beer.id]?.lines||[]).filter(line=>line.outstanding>0||line.needsReview);
   if(pending.length){const lines=pending.map(line=>{const purchase=state.purchases.find(row=>row.id===line.purchaseId)!,source=sources.find(source=>String(source._id)===line.submissionId&&source.supplierId===purchase.supplierId);return {...line,supplierName:purchase.supplierName,liters:purchase.liters,logistics:purchase.logistics,shipmentLabels:source?(source.shipments||[]).filter((batch:any)=>(batch.items||[]).some((item:any)=>item.itemId===line.itemId)).map((batch:any)=>[batch.shippedOn,batch.carrier,batch.trackingNumber].filter(Boolean).join(' · ')):[]};});
    ordered.push({beer:displayBeer(beer),outstanding:lines.reduce((sum,line)=>sum+line.outstanding,0),reserved:lines.some(line=>line.reservedOutside===null)?null:lines.reduce((sum,line)=>sum+(line.reservedOutside||0),0),transit:lines.some(line=>line.transitOutstanding===null)?null:lines.reduce((sum,line)=>sum+(line.transitOutstanding||0),0),needsReview:lines.some(line=>line.needsReview),lines});
   }
  }
 }
 stock.sort((a,b)=>a.selectedAt&&b.selectedAt?a.selectedAt.localeCompare(b.selectedAt)||a.beer.id.localeCompare(b.beer.id):a.selectedAt?-1:b.selectedAt?1:a.beer.name.localeCompare(b.beer.name,'zh-CN')||a.beer.id.localeCompare(b.beer.id));
 ordered.sort((a,b)=>a.beer.name.localeCompare(b.beer.name,'zh-CN')||a.beer.id.localeCompare(b.beer.id));
 const boardOf=(beer:BoardBeer)=>{const master=byId.get(beer.id);return master?beerBoard(master,state):undefined;};
 const boards=BEER_BOARDS.map(board=>({ ...board,stock:stock.filter(row=>boardOf(row.beer)===board.id),ordered:ordered.filter(row=>boardOf(row.beer)===board.id),live:slots.filter(slot=>slot.board===board.index).map(slot=>{
  const stored=plans.find(plan=>plan.slotId===slot.id),intendedId=stored&&hasSelectionHistory(stored)?stored.nextBeerId:'',nextBeer=byId.get(intendedId),current=state.sessions.find(session=>!session.end&&session.slot===slot.id);
  const nextName=nextBeer?.name||(intendedId?'酒款资料待核对':'');
  const nextStatus=statuses.get(slot.id)??(intendedId?'供给权限受限':'待选款');
  const reserveIds=reserves(state,slot.id,today).map(keg=>keg.id);
  const position=rotation.get(slot.id);
  const unavailable=unavailableForPick(rotation,plans,slot.id);
  const candidates=state.beers.flatMap(beer=>{
   const usable=boardAvailableKegs(state,plans,slot,beer,today).filter(keg=>!unavailable.has(keg.id));
   if(!usable.length)return [];
   const firstExpiry=usable.reduce((earliest,keg)=>keg.expires&&(!earliest||keg.expires<earliest)?keg.expires:earliest,'');
   return [{beer:displayBeer(beer),available:usable.length,manual:false,firstExpiry}];
  }).sort((a,b)=>a.beer.name.localeCompare(b.beer.name,'zh-CN')||a.beer.id.localeCompare(b.beer.id));
  const selectedAt=stored?boardPreselectedAt(stored):null;
  const readySelection=!!(selectedAt&&stored&&nextBeer&&boardAvailableKegs(state,plans,slot,nextBeer,today,stored.liters).some(keg=>!unavailable.has(keg.id)&&(eligibleForImplicitReserve(keg,lastSelectionSavedAt(stored))||position?.reserve?.id===keg.id)));
  const review=selectedAt&&!readySelection?'已保存意向待核对：在库、规格或占用状态已变化':stored?.reviewReason||'';
  const swapBlocked=options.scopedPicks&&(protectedBoardPlan(stored)||state.kegs.some(keg=>keg.slot===slot.id&&keg.status==='partial'));
  return {slot,...(swapBlocked?{swapBlocked:true}:{}),current:current?binding(current):null,waiting:displayKeg(position?.waiting),reserve:displayKeg(position?.reserve),reserveIds,readySelection,nextName,nextStatus,plan:stored?{version:stored.version,nextBeerId:intendedId,nextBeerName:nextName,expectedOn:stored.expectedOn,liters:stored.liters,preparationDays:stored.preparationDays,selectedAt,review,supplyLinked:!!stored.supply}:null,candidates,...(options.scopedPicks&&protectedBoardPlan(stored)?{pickBlocked:true}:{})};
 })}));
 const uncategorizedBeers=state.beers.filter(beer=>!beerBoard(beer,state));
 return {boards,unarranged:state.sessions.filter(session=>!session.end&&!slots.some(slot=>slot.id===session.slot)).map(binding),uncategorized:{count:uncategorizedBeers.length,beers:uncategorizedBeers.map(beer=>displayBeer(beer,false)),stock:stock.filter(row=>!boardOf(row.beer)),ordered:ordered.filter(row=>!boardOf(row.beer))},canViewPurchases};
}
