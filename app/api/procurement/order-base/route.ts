import {randomUUID,createHash} from 'node:crypto';
import {actor,sameOrigin} from '@/lib/auth';
import {PermissionError,audit,authorizeCommit} from '@/lib/authorization';
import {baseEditPermissions,baseLineAmount,canEditOrderBase,correctOrderBase,validateBaseChange,BaseEditError,type BaseChange} from '@/lib/order-base-edit';
import {purchaseOrders} from '@/lib/purchase-orders';
import {verifyPurchaseSupplier} from '@/lib/procurement-db';
import {readStore,readStoreWithRelated,saveStore} from '@/db/store';
import {validate} from '@/lib/domain';

const editDenied='当前账号无权编辑底单，请联系开发人员、店主或店长。';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
async function snapshot(userId:string,orderId:string){
 return readStoreWithRelated(userId,async(db,session,{state})=>{
  const imports=(await db.collection('purchase_import_sources').find({'registered.purchaseIds':{$exists:true}},{session,projection:{registered:1,name:1}}).toArray()).map(r=>({id:String(r._id),name:r.name,registered:r.registered}));
  const group=purchaseOrders(state,{imports}).find(g=>g.id===orderId);
  if(!group)throw new BaseEditError('订单不存在',404);
  const suppliers=(await db.collection('suppliers').find({status:'active'},{session,projection:{name:1,version:1,settlementTerms:1}}).toArray()).map(r=>({supplierId:String(r._id),supplierName:String(r.name),supplierVersion:Number(r.version||0),defaultSettlementTerms:r.settlementTerms||''}));
  const history=await db.collection('permission_audit').find({action:'purchaseOrder.baseEdit',target:orderId},{session,projection:{_id:0,actorName:1,at:1,'changes.before':1,'changes.after':1}}).sort({at:-1}).toArray();
  return {group,suppliers,history};
 });
}
function failure(e:unknown){return e instanceof BaseEditError?reply({message:e.message},e.status):e instanceof PermissionError?reply({message:e.message},403):reply({message:'底单读取或保存失败，请刷新核对。'},503);}
export async function GET(request:Request){
 try{
  const user=await actor(request);if(!user||!canEditOrderBase(user))return reply({message:editDenied},403);
  const snap=await snapshot(user.id,new URL(request.url).searchParams.get('orderId')||'');
  const {group,suppliers}=snap.related,rows=group.purchaseIds.map(id=>snap.state.purchases.find(p=>p.id===id)!);
  const first=rows[0],plan=first.booking;
  const draft:BaseChange={orderId:group.id,revision:snap.revision,supplierId:first.supplierId,supplierVersion:suppliers.find(s=>s.supplierId===first.supplierId)?.supplierVersion||0,orderNote:plan?.orderNote||'',orderDate:plan?.orderDate||first.createdAt.slice(0,10),expectedArrival:plan?.expectedArrival||'',lines:rows.map(p=>({purchaseId:p.id,beerId:p.beerId,count:p.count,liters:p.liters,lineAmountCents:baseLineAmount(p)}))};
  const fresh=await actor(request);if(!fresh||fresh.id!==user.id||!canEditOrderBase(fresh))return reply({message:'权限已变更'},403);
  return reply({draft,suppliers,history:snap.related.history,beers:snap.state.beers.map(b=>({id:b.id,name:b.name}))});
 }catch(e){return failure(e);}
}
export async function POST(request:Request){
 try{
  if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
  const user=await actor(request);if(!user||!canEditOrderBase(user))return reply({message:editDenied},403);
  const key=request.headers.get('Idempotency-Key');if(!key||!/^[-\w]{1,120}$/.test(key))return reply({message:'请求标识无效'},400);
  const raw=await request.text();if(raw.length>40000)return reply({message:'请求过大'},413);
  let change:BaseChange;try{change=JSON.parse(raw);}catch{return reply({message:'请求格式无效'},400);}validateBaseChange(change);
  const snap=await snapshot(user.id,change.orderId),state=snap.state,token=user.id+':base-edit:'+key,hash=createHash('sha256').update(raw).digest('hex');
  const old=state.processed.find(p=>p.key===token);if(old)return old.hash===hash?reply(old.result):reply({message:'请求标识重复'},409);
  if(snap.revision!==change.revision)return reply({message:'订单已更新，请重开底单'},409);
  const supplier=snap.related.suppliers.find(s=>s.supplierId===change.supplierId&&s.supplierVersion===change.supplierVersion);
  if(!supplier)return reply({message:'供应商资料已变化'},409);
  const originals=structuredClone(state.purchases.filter(p=>snap.related.group.purchaseIds.includes(p.id)));
  const at=new Date().toISOString(),{before,after}=correctOrderBase(state,snap.related.group,change,supplier,user.name,at,()=>randomUUID());
  const result={orderId:change.orderId,message:'底单已保存'};state.processed.push({key:token,hash,result});validate(state);
  const saved=await saveStore(state,snap.revision,undefined,async(db,session)=>{
   const fresh=await authorizeCommit(db,session,user,[...baseEditPermissions,...(state.closedDays.includes(state.businessDay)?['history.write' as const]:[])]);
   if(!canEditOrderBase(fresh))throw new PermissionError(editDenied);
   await verifyPurchaseSupplier(db,session,supplier);
   const first=snap.related.history.length===0;
   await audit(db,session,fresh,'purchaseOrder.baseEdit',change.orderId,{at,revision:snap.revision,before,after,...(first?{originalPurchases:originals}:{})});
  });
  if(saved)return reply(result);
  const latest=await readStore(user.id),prior=latest.state.processed.find(p=>p.key===token);
  if(prior?.hash===hash)return reply(prior.result);
  return reply({message:'另一项操作已保存，请重新打开核对'},409);
 }catch(e){return failure(e);}
}
