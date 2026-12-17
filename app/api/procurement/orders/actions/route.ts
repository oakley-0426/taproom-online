import {createHash} from 'node:crypto';
import {readStore,readStoreWithRelated,saveStore} from '@/db/store';
import {actor,sameOrigin} from '@/lib/auth';
import {authorizeCommit,audit,PermissionError,requirePermissions,type AuthorizedActor} from '@/lib/authorization';
import {canManageSource} from '@/lib/source-data';
import {baseEditPermissions,canEditOrderBase,correctSourceLine,BaseEditError} from '@/lib/order-base-edit';
import {purchaseOrders} from '@/lib/purchase-orders';
import {type OrderAction,validOrderAction,receiveOrder} from '@/lib/order-actions';
import {verifySupplierReceiptLimits} from '@/lib/supplier-logistics-db';
import {SupplierLogisticsError} from '@/lib/supplier-logistics';
import {verifySupplierPaymentEntry} from '@/lib/supplier-payment-entry';
import {invoiceTotals,type InvoiceLedger} from '@/lib/booking-invoice-lines';
import {validate} from '@/lib/domain';
import type {Permission} from '@/lib/permissions';

export const runtime='nodejs';
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const reject=(message:string,status=400)=>reply({message,executionStatus:'rejected'},status);
function checkSource(user:AuthorizedActor){
 if(!canManageSource(user)||!canEditOrderBase(user))throw new PermissionError('当前账号无权更正订购明细。');
}

export async function POST(request:Request){
 if(!sameOrigin(request))return reject('来源不匹配',403);
 try{
  const user=await actor(request);
  if(!user)return reject('请先登录',401);
  const key=request.headers.get('Idempotency-Key');
  if(!key||!/^[-\w]{1,120}$/.test(key))return reject('请求标识无效');
  const raw=await request.text();
  if(raw.length>30000)return reject('请求过大',413);
  let input:OrderAction;
  try{input=JSON.parse(raw);}catch{return reject('请求格式无效');}
  if(!validOrderAction(input))return reject('请核对本单的酒款、数量、进价及容量。');
  if(input.actorId!==user.id)return reject('登录已变化，请刷新核对。',403);
  const editing=input.action==='editLine';
  if(editing)checkSource(user);
  const permissions:Permission[]=editing?[...baseEditPermissions]:['purchase.view','supplier.view','beer.view','purchase.receive','inventory.receive'];
  requirePermissions(user,permissions);
  const token=user.id+':order-action:'+key,hash=createHash('sha256').update(raw).digest('hex');
  const snap=await readStoreWithRelated(user.id,async(db,session,{state})=>{
   const sources=await db.collection('purchase_import_sources').find({'registered.purchaseIds':{$exists:true}},{session,projection:{'registered.purchaseIds':1,name:1}}).toArray();
   const imports=sources.map(s=>({id:String(s._id),name:s.name,registered:s.registered}));
   return purchaseOrders(state,{imports}).find(order=>order.id===input.orderId);
  });
  if(snap.state.closedDays.includes(snap.state.businessDay))permissions.push('history.write');
  requirePermissions(user,permissions);
  const old=snap.state.processed.find(p=>p.key===token);
  if(old)return old.hash===hash?reply({result:old.result,revision:snap.revision,reused:true}):reject('请求标识已被使用',409);
  if(input.revision!==snap.revision||!snap.related)return reject('订单已更新，请刷新后重新核对。',409);
  const group=snap.related,at=new Date().toISOString();
  let next,result;
  let changes:ReturnType<typeof correctSourceLine>|undefined;
  if(input.action==='editLine'){
   next=structuredClone(snap.state);
   changes=correctSourceLine(next,group,input.line,at);
   result={orderId:group.id,purchaseId:input.line.purchaseId,message:'订购明细已保存'};
  }else{
   if(snap.state.closedDays.includes(snap.state.businessDay)&&!input.correctionReason?.trim())return reject('请填写闭店补录原因。');
   try{({next,result}=receiveOrder(snap.state,group,input,user,at));}
   catch(e){return reject(e instanceof Error?e.message:'请核对待收明细。');}
  }
  validate(next);
  next.processed.push({key:token,hash,result});
  const saved=await saveStore(next,snap.revision,undefined,async(db,session)=>{
   const fresh=await authorizeCommit(db,session,user,permissions);
   if(editing)checkSource(fresh);
   await verifySupplierReceiptLimits(db,session,snap.state,next);
   await verifySupplierPaymentEntry(db,snap.state,next,session);
   if(input.action==='editLine'){
    const {purchaseId,count}=input.line;
    const invoices=await db.collection<InvoiceLedger>('booking_payment_invoices').find({'rows.allocations.purchaseId':purchaseId,status:{$ne:'draft'}},{session}).toArray();
    const row=next.purchases.find(p=>p.id===purchaseId)!;
    if(invoiceTotals(invoices,purchaseId).quantity>count-(row.booking?.cancelled||0))throw new BaseEditError('桶数不能少于已核对付款单的数量。',409);
    const prior=await db.collection('permission_audit').findOne({action:'purchaseOrder.baseEdit',target:group.id},{session,projection:{_id:1}});
    const originalPurchases=prior?undefined:snap.state.purchases.filter(p=>group.purchaseIds.includes(p.id));
    await audit(db,session,fresh,'purchaseOrder.baseEdit',group.id,{...changes,at,revision:snap.revision,purchaseId,source:'sourceData',...(prior?{}:{originalPurchases})});
   }else{
    await audit(db,session,fresh,'purchaseOrder.receive',group.id,{revision:snap.revision,mode:input.mode,arrived:input.arrived,reason:input.correctionReason,receipts:result.receipts});
   }
  });
  if(saved)return reply({result,revision:saved.revision});
  const latest=await readStore(user.id),other=latest.state.processed.find(p=>p.key===token);
  if(other?.hash===hash)return reply({result:other.result,revision:latest.revision,reused:true});
  return reject('另一项操作已完成，请刷新后核对本单。',409);
 }catch(e){
  if(e instanceof PermissionError||e instanceof BaseEditError||e instanceof SupplierLogisticsError)return reject(e.message,e.status);
  return reply({message:'尚未取得保存回执，请重试原提交。',executionStatus:'unknown'},503);
 }
}
