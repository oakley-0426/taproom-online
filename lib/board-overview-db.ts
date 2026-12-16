import {actor} from './auth';
import {PermissionError,requirePermissions} from './authorization';
import {can} from './permissions';
import {dayOf} from './domain';
import {readStoreWithRelated} from '../db/store';
import {boardOverview} from './board-overview';
import {inventoryShipmentSources} from './inventory-shipment-sources';
import type {LifecyclePlan} from './lifecycle-types';
import type {SuccessionPlan} from './succession';

const reads=['inventory.view','beer.view'] as const;
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});

export async function readBoardOverview(request:Request){
 try{
  const user=await actor(request);if(!user)return reply({message:'请先登录'},401);requirePermissions(user,reads);
  const canReadPurchases=can(user,'purchase.view')&&can(user,'supplier.view');
  const snapshot=await readStoreWithRelated(user.id,async(db,session,{state})=>{
   const plans=await db.collection<SuccessionPlan>('succession_plans').find({},{session}).toArray();
   const linkedBatch=plans.some(plan=>plan.supply?.kind==='purchase'&&plan.supply.shipmentId);
   const sources=canReadPurchases?await inventoryShipmentSources(db,session,state.purchases,linkedBatch):[];
   // Preparation affects the status only when the plan has a linked physical keg.
   const linkedKegs=new Set(plans.flatMap(plan=>plan.supply?.kind==='keg'?[plan.supply.kegId]:[]));
   const purchaseIds=state.kegs.flatMap(keg=>linkedKegs.has(keg.id)&&keg.purchaseId?[keg.purchaseId]:[]);
   if(!canReadPurchases||!purchaseIds.length)return {plans,sources};
   const savedPlans=await db.collection<LifecyclePlan>('lifecycle_plans').find({purchaseId:{$in:purchaseIds}},{session,projection:{
    id:1,version:1,updatedAt:1,purchaseId:1,beerId:1,purchaseVersion:1,supplierVersion:1,pricingVersion:1,cup:1,'pricing.storePrice':1,
    'beerConfirmation.snapshotHash':1,'beerConfirmation.sourceHash':1,'poster.beerSnapshotHash':1,'poster.pricingVersion':1,'poster.assets':1,
   }}).toArray();
   // Incomplete historical preparation records cannot establish a ready status.
   const lifecyclePlans=savedPlans.filter(plan=>plan.cup&&plan.pricing&&(!plan.poster||plan.poster.assets));
   if(!lifecyclePlans.length)return {plans,sources};
   const cupIds=lifecyclePlans.map(plan=>plan.cup.catalogCupId);
   const cups=await db.collection<{_id:string;id:string;name:string}>('catalog_cups').find({$or:[{id:{$in:cupIds}},{_id:{$in:cupIds}}]},{session,projection:{id:1,name:1}}).toArray();
   const supplierIds=state.purchases.filter(purchase=>purchaseIds.includes(purchase.id)).map(purchase=>purchase.supplierId);
   const suppliers=await db.collection<{_id:string;name:string;version:number;purchaseLinkRevisions?:number}>('suppliers').find({_id:{$in:supplierIds}},{session,projection:{name:1,version:1,purchaseLinkRevisions:1}}).toArray();
   return {plans,sources,preparation:{lifecyclePlans,cups:cups.map(cup=>({id:cup.id||cup._id,name:cup.name})),suppliers}};
  });
  const fresh=await actor(request);if(!fresh||fresh.authSessionId!==user.authSessionId)return reply({message:'登录已变化，请重新核对'},401);requirePermissions(fresh,reads);
  const canViewPurchases=canReadPurchases&&can(fresh,'purchase.view')&&can(fresh,'supplier.view'),today=dayOf(new Date().toISOString());
  const fullAssign=can(fresh,'inventory.assign'),scopedPicks=!fullAssign&&can(fresh,'board.operate');
  return reply({...boardOverview(snapshot.state,snapshot.related.plans,snapshot.related.sources,today,{preparation:snapshot.related.preparation,canViewPurchases,canViewImages:can(fresh,'beer.view'),scopedPicks}),revision:snapshot.revision,today,userId:fresh.id,canEdit:fullAssign||scopedPicks,canSwapSlots:fullAssign||scopedPicks,
   canMount:can(fresh,'tap.mount'),canFinish:can(fresh,'tap.finish'),canManageTap:can(fresh,'tap.pause')||can(fresh,'tap.finish')||can(fresh,'tap.temporary')||can(fresh,'tap.abnormal'),canOpenCatalog:can(fresh,'catalog.view'),canOpenPreparation:['purchase.view','beer.view','catalog.view','supplier.view'].every(permission=>can(fresh,permission as any))});
 }catch(error){return reply({message:error instanceof PermissionError?error.message:'酒板读取暂未完成，请重试'},error instanceof PermissionError?403:503);}
}
