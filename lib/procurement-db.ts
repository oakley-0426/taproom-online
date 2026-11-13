import type {Db,ClientSession} from 'mongodb';
/** Resolve shared supplier master data on the server; caller-provided names/defaults are ignored. */
export async function resolvePurchaseSupplier(db:Db,payload:any){
 if(typeof payload.supplierId!=='string'||!payload.supplierId.trim())throw Error('请选择已维护的供应商');
 const supplier=await db.collection('suppliers').findOne({_id:payload.supplierId as any});
 if(!supplier||supplier.status!=='active')throw Error('供应商已停用或不存在，请重新选择');
 if(payload.supplierVersion!==undefined&&payload.supplierVersion!==(supplier.version||0))throw Error('供应商版本冲突，请刷新并核对默认结算方式');
 const defaults=['cash','monthly'].includes(supplier.settlementTerms)?supplier.settlementTerms:'';
 return {...payload,supplierName:supplier.name,supplierVersion:supplier.version||0,defaultSettlementTerms:defaults,settlementTerms:payload.settlementTerms??defaults};
}
export async function verifyPurchaseSupplier(db:Db,session:ClientSession,payload:any){
 const current=await db.collection('suppliers').findOne({_id:payload.supplierId as any},{session});
 if(!current||current.status!=='active'||(current.version||0)!==payload.supplierVersion)throw Error('供应商版本冲突，请刷新并核对');
 // Contend with supplier updates without changing its business version/default.
 await db.collection('suppliers').updateOne({_id:current._id},{$inc:{purchaseAuthorizationFence:1}},{session});
}

export type PurchaseSupplyPair = {supplierId:string;beerId:string};

export function confirmedSupplyBySupplier(lines: readonly PurchaseSupplyPair[]) {
 const groups = new Map<string, Set<string>>();
 for (const {supplierId, beerId} of lines) {
  if (!beerId) continue; // Supplier orders may await a confirmed beer identity.
  const beerIds = groups.get(supplierId) ?? new Set<string>();
  beerIds.add(beerId);
  groups.set(supplierId, beerIds);
 }
 return groups;
}

/** Run after all row versions have been checked, in the order's existing transaction. */
export async function bindConfirmedPurchaseSupply(db:Db, session:ClientSession, lines:readonly PurchaseSupplyPair[], actorId:string) {
 const suppliers = db.collection<{_id:string;status:string;beerIds?:string[];version:number;purchaseLinkRevisions?:number;updatedAt?:Date;updatedBy?:string}>('suppliers');
 for (const [supplierId, group] of confirmedSupplyBySupplier(lines)) {
  const beerIds = [...group];
  await suppliers.updateOne(
   {_id:supplierId, status:'active', beerIds:{$not:{$all:beerIds}}},
   {$addToSet:{beerIds:{$each:beerIds}}, $inc:{version:1,purchaseLinkRevisions:1}, $set:{updatedAt:new Date(),updatedBy:actorId}},
   {session},
  );
 }
}
