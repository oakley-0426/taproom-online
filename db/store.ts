import {hasSelectionHistory,lastSelectionSavedAt} from '@/lib/board-rotation';
import {openPreparedMenu} from '@/lib/table-order-catalog';
import {reconcileSuccession} from '@/lib/succession-store';
import {isDeepStrictEqual} from 'node:util';
import {getClient,getDb} from '../scripts/mongo.mjs';
import {initial,validate,type Store} from '@/lib/domain';
import type {Db,ClientSession,AnyBulkWriteOperation,Document} from 'mongodb';
import {installFixedSuppliers} from '@/lib/fixed-suppliers-db';
const mapping={beers:'beers',kegs:'kegs',sessions:'tap_sessions',events:'keg_events',reports:'daily_reports',counts:'stocktakes',processed:'idempotency_requests',purchases:'purchases'} as const;
function validateIdentity(doc:any,field:keyof typeof mapping){const id=field==='processed'?doc.key:doc.id;if(typeof id!=='string'||!id.trim()||doc._id!==id)throw Error(`业务编号与文档编号不一致：${mapping[field]}，请管理员核查`);}
async function assemble(db:Db,session:ClientSession,includeReplayResults=true){
 const meta=await db.collection('store_meta').findOne({_id:'main' as any},{session});if(!meta)throw Error('请先设置管理员');
 if(!Number.isSafeInteger(meta.revision)||meta.revision<0||!Number.isSafeInteger(meta.nextKeg)||meta.nextKeg<1)throw Error('门店版本或桶号序列无效，请管理员核查');
 const state:any={...(meta.boardSlotOrder!==undefined?{boardSlotOrder:meta.boardSlotOrder}:{}),owner:meta.owner,businessDay:meta.businessDay,closedDays:meta.closedDays,nextKeg:meta.nextKeg};
 let kegBeerIds=new Map<string,string>();
 for(const [field,collection] of Object.entries(mapping)){
  const projection=field==='processed'&&!includeReplayResults?{_id:1,key:1,hash:1,order:1}:undefined;
  const docs=await db.collection(collection).find({},{session,...(projection?{projection}:{})}).sort({order:1}).toArray();
  for(const doc of docs)validateIdentity(doc,field as keyof typeof mapping);
  if(field==='kegs')kegBeerIds=new Map(docs.map(doc=>[doc.id,doc.beerId]));
  if(field==='sessions')for(const doc of docs){const beerId=kegBeerIds.get(doc.kegId);if(doc.active!==!doc.end||doc.beerId!==beerId||doc.sessionBeerId!==beerId)throw Error('绑定派生状态或酒款引用不一致，请管理员核查');}
  state[field]=docs.map(({_id,order,active,sessionBeerId,...v}:any)=>{if(field==='sessions')delete v.beerId;return v;});
 }
 // Minimal inventory intent projection. No procurement prices, contacts or plan history are exposed.
 const plans=await db.collection('succession_plans').find({},{session,projection:{slotId:1,nextBeerId:1,boardSelection:1,liters:1,version:1,supply:1,'history.action':1,'history.at':1,createdAt:1}}).toArray();
 const shipmentPlans=plans.filter(plan=>plan.supply?.kind==='purchase'&&plan.supply.shipmentId);
 const sources=shipmentPlans.length?await db.collection('supplier_intake_submissions').find({realm:'supplier','items.purchaseId':{$in:shipmentPlans.map(plan=>plan.supply.purchaseId)}},{session,projection:{receiptLinks:1}}).toArray():[];
 state.mountArrangements=plans.filter(plan=>plan.nextBeerId&&hasSelectionHistory({history:plan.history,nextBeerId:plan.nextBeerId})).map(plan=>({slotId:plan.slotId,nextBeerId:plan.nextBeerId,liters:plan.liters,version:plan.version,selectedAt:lastSelectionSavedAt({history:plan.history,createdAt:plan.createdAt}),...(plan.boardSelection===true?{boardSelection:true}:{}),explicitSelection:hasSelectionHistory({history:plan.history,nextBeerId:plan.nextBeerId}),supplyKind:plan.supply?.kind||null,kegId:plan.supply?.kind==='keg'?plan.supply.kegId:null,adoptPartial:plan.supply?.kind==='keg'&&plan.supply.adoptPartial===true,...(plan.supply?.kind==='purchase'?{purchaseId:plan.supply.purchaseId,...(plan.supply.shipmentId?{shipmentId:plan.supply.shipmentId,shipmentKegIds:sources.flatMap(source=>(source.receiptLinks||[]).filter((link:any)=>link.purchaseId===plan.supply.purchaseId&&link.shipmentId===plan.supply.shipmentId).flatMap((link:any)=>link.kegIds||[]))}:{})}:{})}));
 validate(state as Store);
 return {state:state as Store,revision:meta.revision as number};
}
type StoreSnapshot={state:Store;revision:number};
async function readSnapshot<T>(reader:(db:Db,session:ClientSession,snapshot:StoreSnapshot)=>Promise<T>,includeReplayResults=true):Promise<T>{const client=await getClient(),db=await getDb(),session=client.startSession();try{return (await session.withTransaction(async()=>reader(db,session,await assemble(db,session,includeReplayResults)),{readConcern:{level:'snapshot'}}))!;}finally{await session.endSession();}}
export async function readStore(_user:string):Promise<StoreSnapshot>{return readSnapshot(async(_db,_session,snapshot)=>snapshot);}
/** Display reads retain all integrity checks, but do not fetch replay bodies.
 * Omitting processed from the returned shape also makes a copied display
 * snapshot fail saveStore's completeness guard rather than erase replay data. */
export async function readStoreForDisplay(_user:string):Promise<{state:Omit<Store,'processed'>;revision:number}>{
 return readDisplayProjection(_user,async(_db,_session,snapshot)=>snapshot);
}
/** Read related display data in the same snapshot without loading historical command responses. */
export async function readDisplayProjection<T>(_user:string,project:(db:Db,session:ClientSession,snapshot:{state:Omit<Store,'processed'>;revision:number})=>Promise<T>):Promise<T>{
 return readSnapshot(async(db,session,snapshot)=>{
  const {processed,...state}=snapshot.state;
  return project(db,session,{state,revision:snapshot.revision});
 },false);
}
// Related projections must use this session sequentially so that master data,
// row versions and reference collections all describe the same database moment.
export async function readStoreWithRelated<T>(_user:string,related:(db:Db,session:ClientSession,snapshot:StoreSnapshot)=>Promise<T>):Promise<StoreSnapshot&{related:T}>{return readSnapshot(async(db,session,snapshot)=>({...snapshot,related:await related(db,session,snapshot)}));}
export async function initializeStore(transactionSession?:ClientSession){const db=await getDb();const s=initial('admin');const initialize=async(session:ClientSession)=>{
 await installFixedSuppliers(db,session);
 if(await db.collection('store_meta').findOne({_id:'main' as any},{session}))return;
 await db.collection('store_meta').insertOne({_id:'main' as any,owner:s.owner,businessDay:s.businessDay,closedDays:s.closedDays,nextKeg:s.nextKeg,revision:0},{session});
 await db.collection('beers').insertMany(s.beers.map((b,order)=>({...b,_id:b.id as any,order})),{session});
 };if(transactionSession){await initialize(transactionSession);return;}const client=await getClient(),session=client.startSession();try{await session.withTransaction(()=>initialize(session));}finally{await session.endSession();}}
export async function saveStore(state:Store,revision:number,related?:(db:Db,session:ClientSession)=>Promise<void>,beforeWrite?:(db:Db,session:ClientSession)=>Promise<void>){
 for(const field of Object.keys(mapping) as (keyof typeof mapping)[])if(!Array.isArray(state[field]))throw Error('门店状态不完整，请管理员核查');
 if(!Number.isSafeInteger(state.nextKeg)||!Number.isSafeInteger(revision)||revision<0)throw Error('门店版本或桶号序列无效，请管理员核查');
 validate(state);
 const db=await getDb(),client=await getClient(),session=client.startSession();try{return await session.withTransaction(async()=>{
 const locked=await db.collection('store_meta').findOneAndUpdate({_id:'main' as any,revision},{$set:{...(state.boardSlotOrder?{boardSlotOrder:state.boardSlotOrder}:{}),owner:state.owner,businessDay:state.businessDay,closedDays:state.closedDays,nextKeg:state.nextKeg,updatedAt:new Date()},$inc:{revision:1}},{session,returnDocument:'after'});
 if(!locked)return null;
 // Preconditions that depend on the original master must run under the same
 // revision fence, before this transaction writes its own edited state.
 if(beforeWrite)await beforeWrite(db,session);
 const previousSessions=await db.collection('tap_sessions').find({},{session}).toArray(),previousKegs=await db.collection('kegs').find({},{session}).toArray();
 // Release both unique keys only inside this transaction. A slot swap keeps
 // the physical taps, session ids and mount times of both live kegs.
 const previousActive=new Map<string,Document>(previousSessions.filter((row:Document)=>row.active).map((row:Document)=>[row.id,row]));
 const moving=state.sessions.filter(row=>{
  const prior=previousActive.get(row.id);
  return !row.end&&prior&&(prior.tap!==row.tap||prior.slot!==row.slot);
 });
 if(moving.length)await db.collection('tap_sessions').updateMany({id:{$in:moving.map(row=>row.id)},active:true},{$set:{active:false}},{session});
 const kegBeerIds=new Map(state.kegs.map(keg=>[keg.id,keg.beerId]));
 for(const [field,collection] of Object.entries(mapping)){
  const rows=state[field as keyof typeof mapping] as any[],old=field==='sessions'?previousSessions:field==='kegs'?previousKegs:await db.collection(collection).find({},{session}).toArray(),byId=new Map(old.map((v:any)=>[String(v._id),v]));
  const ids=new Set(rows.map(item=>field==='processed'?item.key:item.id));
  for(const doc of old){validateIdentity(doc,field as keyof typeof mapping);if(!ids.has(doc._id))throw Error(`不允许删除已有业务记录：${collection}，请管理员核查`);}
  // End old active bindings before new bindings are written, preserving unique indexes within the transaction.
  const indexed=rows.map((item,order)=>({item,order}));
  const ordered=field==='sessions'?[...indexed.filter(({item})=>item.end),...indexed.filter(({item})=>!item.end)]:indexed;
  let writes:AnyBulkWriteOperation<Document>[]=[];
  const flush=async()=>{
   if(!writes.length)return;
   // Ordered batches keep ended bindings ahead of replacement bindings, and
   // every batch stays inside this transaction (including permission/audit).
   await db.collection(collection).bulkWrite(writes,{ordered:true,session});
   writes=[];
  };
  for(const {item,order} of ordered){const id=field==='processed'?item.key:item.id;const doc:any={...item,_id:id,order};
   if(field==='sessions'){doc.active=!item.end;doc.beerId=kegBeerIds.get(item.kegId)!;doc.sessionBeerId=doc.beerId;}
   const prev=byId.get(id);
   if(!isDeepStrictEqual(prev,doc)){
    writes.push({replaceOne:{filter:{_id:id as any},replacement:doc,upsert:true}});
    if(writes.length===500)await flush();
   }
  }
  await flush();
 }
 if(related)await related(db,session);
 const knownSessions=new Set(previousSessions.map((row:{_id:unknown})=>String(row._id)));
 const newMounts=new Set(state.sessions.filter(row=>!knownSessions.has(row.id)).map(row=>row.kegId));
 if(newMounts.size) await openPreparedMenu(db,session,state.kegs.filter(keg=>newMounts.has(keg.id)).map(keg=>keg.beerId));
 await reconcileSuccession(db,session,state,previousSessions,previousKegs);
 return {revision:locked.revision as number};
 },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}finally{await session.endSession();}}
