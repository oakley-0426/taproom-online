import type {ClientSession,Db,Document} from 'mongodb';
import {FIXED_SUPPLIERS,FIXED_SUPPLIER_SOURCE} from './fixed-suppliers';

export class FixedSupplierConflictError extends Error {constructor(message:string){super(message);this.name='FixedSupplierConflictError';}}

/** Read-only preflight, shared with the explicit maintenance command. */
export async function planFixedSuppliers(db:Db,session?:ClientSession):Promise<{missing:readonly {id:string;name:string}[];existing:number}>{
 const col=db.collection<Document&{_id:string;name:string}>('suppliers');
 const ids=FIXED_SUPPLIERS.map(supplier=>supplier.id),names=FIXED_SUPPLIERS.map(supplier=>supplier.name);
 const current=await col.find({$or:[{_id:{$in:ids}},{name:{$in:names}}]},{session,collation:{locale:'simple'}}).toArray();
 const byId=new Map(current.map(supplier=>[supplier._id,supplier]));
 // Validate every source identity before inserting anything; never adopt a
 // same-name legacy record or overwrite its independently maintained details.
 for(const fixed of FIXED_SUPPLIERS){
  const existing=byId.get(fixed.id);
  if(existing&&existing.name!==fixed.name)throw new FixedSupplierConflictError(`固定供应商编号与名称冲突：${fixed.name}；请管理员核对，不会覆盖已有资料`);
  if(current.some(supplier=>supplier.name===fixed.name&&supplier._id!==fixed.id))throw new FixedSupplierConflictError(`固定供应商名称冲突：${fixed.name}已存在于其他编号；请管理员核对，不会自动合并`);
 }
 const missing=FIXED_SUPPLIERS.filter(supplier=>!byId.has(supplier.id));
 return {missing,existing:FIXED_SUPPLIERS.length-missing.length};
}

/** Explicit initialization only: ordinary reads must never install supplier records. */
export async function installFixedSuppliers(db:Db,session:ClientSession):Promise<{inserted:number;existing:number}>{
 if(!session.inTransaction())throw Error('固定供应商预置必须在数据库事务中执行');
 const {missing,existing}=await planFixedSuppliers(db,session);
 if(!missing.length)return {inserted:0,existing};
 const col=db.collection<Document&{_id:string;name:string}>('suppliers');
 const now=new Date();
 await col.insertMany(missing.map(supplier=>({
  _id:supplier.id,name:supplier.name,contact:'',phone:'',wechat:'',orderCycle:'',orderCutoff:'',
  leadMin:null,leadMax:null,logistics:'',notes:'',beerIds:[],settlementTerms:'',supplierLabel:'',
  status:'active',version:1,fixedSupplier:true,fixedSupplierSource:FIXED_SUPPLIER_SOURCE,
  createdAt:now,updatedAt:now,updatedBy:'',
 })),{session});
 // Contend with all supplier writers without changing inventory revision or
 // creating store_meta in an otherwise uninitialized database.
 await db.collection('store_meta').updateOne({_id:'main' as any},{$inc:{supplierMasterFence:1}},{session});
 return {inserted:missing.length,existing};
}
