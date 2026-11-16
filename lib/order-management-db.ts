import {createHash} from 'node:crypto';
import {emitObservation} from './operations-observation-server';
import type {ClientSession,Db} from 'mongodb';
import {readStore,readStoreWithRelated,saveStore} from '../db/store';
import {authorizeCommit,audit,requirePermissions,type AuthorizedActor} from './authorization';
import {sourceMarkedPaid} from './booking-lines';
import {validate,type Store} from './domain';
import type {Purchase} from './procurement';
import {purchaseOrders,type PurchaseOrderGroup,type PurchaseOrderImport} from './purchase-orders';
import {orderManagementPermissions,type ManagedPurchaseOrder} from './order-management';
export const orderTrashCollection='purchase_order_trash';
export class OrderManagementError extends Error {constructor(message:string,public status=400){super(message);}}
type History={action:'delete'|'restore';at:string;by:string;name:string;reason:string};
export type OrderTrash={_id:string;orderId:string;number:string;source:PurchaseOrderGroup['source'];purchaseIds:string[];purchases:Purchase[];positions:number[];status:'deleted'|'restored';version:number;deletedAt:string;deletedBy:string;deletedByName:string;reason:string;history:History[]};
type Dependency={label:string;collection:string;purchaseFields:string[];orderFields?:string[]};
const dependencies:Dependency[]=[
 {label:'已关联付款单或付款审批，请先到付款办理核对',collection:'booking_payment_invoices',purchaseFields:['rows.allocations.purchaseId','orderPayment.purchaseIds'],orderFields:['orderPayment.orderId']},
 {label:'已关联供应商结算单，须保留原订单与对账记录',collection:'supplier_settlements',purchaseFields:['lines.purchaseId','payments.targetPurchaseId']},
 {label:'已关联供应商提交订单，须保留双方原单',collection:'supplier_intake_submissions',purchaseFields:['items.purchaseId']},
 {label:'已关联供应商准备任务，请先核对酒款准备',collection:'supplier_preparation_tasks',purchaseFields:['purchaseId']},
 {label:'已有发货或物流记录，请到物流办理核对',collection:'supplier_direct_logistics',purchaseFields:['receiptLinks.purchaseId'],orderFields:['orderKey']},
 {label:'已关联飞书审批原单，请先核对或解除审批关联',collection:'feishu_approval_sources',purchaseFields:['links.purchaseIds'],orderFields:['links.orderId']},
 {label:'已有酒款准备方案，请保留原单并处理待到货数量',collection:'lifecycle_plans',purchaseFields:['purchaseId']},
 {label:'已有酒款准备历史，请保留原单',collection:'lifecycle_versions',purchaseFields:['plan.purchaseId']},
 {label:'已安排销售位接续，请先解除对应采购供给',collection:'succession_plans',purchaseFields:['supply.purchaseId']},
];
function values(value:any,path:string[]):unknown[]{
 if(Array.isArray(value))return value.flatMap(item=>values(item,path));
 if(!path.length)return [value];
 return value&&typeof value==='object'?values(value[path[0]],path.slice(1)):[];
}
async function dependencyRows(db:Db,session:ClientSession,groups:PurchaseOrderGroup[]){
 const ids=groups.flatMap(group=>group.purchaseIds),orderIds=groups.map(group=>group.id),rows:{spec:Dependency;documents:any[]}[]=[];
 for(const spec of dependencies){
  const fields=[...spec.purchaseFields,...(spec.orderFields||[])];
  const query={$or:[...spec.purchaseFields.map(field=>({[field]:{$in:ids}})),...(spec.orderFields||[]).map(field=>({[field]:{$in:orderIds}}))]};
  rows.push({spec,documents:ids.length?await db.collection(spec.collection).find(query,{session,projection:Object.fromEntries(fields.map(field=>[field,1]))}).toArray():[]});
 }
 return rows;
}
function blockers(group:PurchaseOrderGroup,state:Store,rows:Awaited<ReturnType<typeof dependencyRows>>){
 const ids=new Set(group.purchaseIds),purchases=state.purchases.filter(p=>ids.has(p.id)),result:string[]=[];
 if(purchases.some(p=>p.receiptIds.length||p.receivedAt)||state.kegs.some(k=>k.purchaseId&&ids.has(k.purchaseId)))result.push('已有实际收货或关联酒桶，须保留库存来源');
 if(purchases.some(p=>p.paymentStatus==='paid'||p.paymentRecords?.length||p.paymentOpeningBalanceCents||p.booking?.settled||p.booking?.checkedQuantity||p.booking?.checkedCents||p.booking?.history.some(event=>event.kind==='payment')||sourceMarkedPaid(p.booking)))result.push('已有付款、付款分配或源表已付标记，须保留付款记录');
 if(purchases.some(p=>p.logistics!=='reserved'))result.push('订单已在途或到货，请先核对物流与实际收货');
 if(purchases.some(p=>p.sourceItem?.submissionId))result.push('已关联供应商原单，须保留双方记录');
 for(const {spec,documents} of rows)if(documents.some(doc=>spec.purchaseFields.some(field=>values(doc,field.split('.')).some(id=>typeof id==='string'&&ids.has(id)))||(spec.orderFields||[]).some(field=>values(doc,field.split('.')).includes(group.id))))result.push(spec.label);
 return [...new Set(result)];
}
async function imports(db:Db,session:ClientSession):Promise<PurchaseOrderImport[]>{
 return (await db.collection('purchase_import_sources').find({'registered.purchaseIds':{$exists:true}},{session,projection:{name:1,registered:1}}).toArray()).map(row=>({id:String(row._id),name:row.name,registered:row.registered}));
}
function view(group:PurchaseOrderGroup,blocked:string[],trash?:OrderTrash):ManagedPurchaseOrder{
 return {...group,supplierNames:[...new Set(group.lines.map(line=>line.supplierName))],blockers:blocked,createdAt:group.lines.map(line=>line.createdAt).sort()[0]||'',
 ...(trash?{deletedAt:trash.deletedAt,deletedBy:trash.deletedByName,reason:trash.reason}:{})};
}
function archivedGroup(archive:OrderTrash,state:Store,sources:PurchaseOrderImport[]){
 if(!archive||archive._id!==archive.orderId||!['deleted','restored'].includes(archive.status)||!Number.isSafeInteger(archive.version)||archive.version<1||!Array.isArray(archive.purchaseIds)||!archive.purchaseIds.length||new Set(archive.purchaseIds).size!==archive.purchaseIds.length||!Array.isArray(archive.purchases)||archive.purchases.length!==archive.purchaseIds.length||archive.purchases.some((p,index)=>p.id!==archive.purchaseIds[index]||p.receiptIds?.length||p.logistics!=='reserved'||p.paymentStatus!=='unpaid'||p.paymentRecords?.length||p.paymentOpeningBalanceCents||p.booking?.settled||p.booking?.checkedQuantity||p.booking?.checkedCents||p.booking?.history.some(event=>event.kind==='payment')||sourceMarkedPaid(p.booking))||!Array.isArray(archive.positions)||archive.positions.length!==archive.purchases.length||archive.positions.some(v=>!Number.isSafeInteger(v)||v<0)||!Array.isArray(archive.history)||archive.history.at(-1)?.action!==(archive.status==='deleted'?'delete':'restore'))throw new OrderManagementError('回收原件不完整或状态无效，请管理员核查',409);

 const groups=purchaseOrders({beers:state.beers,purchases:archive.purchases},{imports:sources});
 if(groups.length!==1||groups[0].id!==archive.orderId||groups[0].number!==archive.number)throw new OrderManagementError('回收单据身份不一致，请管理员核查',409);
 return groups[0];
}
function restoreBlockers(archive:OrderTrash,state:Store){
 const result:string[]=[];
 if(state.purchases.some(p=>archive.purchaseIds.includes(p.id)||p.orderRef?.id===archive.orderId))result.push('当前已存在同编号订单或明细，请刷新后核对');
 if(archive.purchases.some(p=>!state.beers.some(b=>b.id===p.beerId)))result.push('原酒款主档已不存在，请先核对酒款资料');
 return result;
}
export async function readOrderManagement(user:AuthorizedActor){
 requirePermissions(user,orderManagementPermissions);
 const snap=await readStoreWithRelated(user.id,async(db,session,{state})=>{
  const sources=await imports(db,session),groups=purchaseOrders(state,{imports:sources});
  const related=await dependencyRows(db,session,groups);
  const trash=await db.collection<OrderTrash>(orderTrashCollection).find({status:'deleted'},{session}).sort({deletedAt:-1}).toArray();
  const suppliers=await db.collection('suppliers').find({_id:{$in:trash.flatMap(t=>t.purchases.map(p=>p.supplierId))} as any},{session,projection:{_id:1}}).toArray();
  return {orders:groups.map(group=>view(group,blockers(group,state,related))),trash:trash.map(item=>view(archivedGroup(item,state,sources),[...restoreBlockers(item,state),...(item.purchases.some(p=>!suppliers.some(s=>String(s._id)===p.supplierId))?['原供应商主档已不存在，请先核对供应商资料']:[])],item))};
 });
 return {revision:snap.revision,...snap.related};
}
function inputValue(input:any,key:string){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['action','orderId','revision','reason','confirmed'].includes(k))||!['delete','restore'].includes(input.action)||typeof input.orderId!=='string'||!input.orderId||input.orderId.length>200||/[\u0000-\u001f\u007f]/.test(input.orderId)||!Number.isSafeInteger(input.revision)||input.revision<0||input.confirmed!==true)throw new OrderManagementError('请核对订单、版本并明确确认操作');
 if(typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>500||/[\u0000-\u001f\u007f]/.test(input.reason))throw new OrderManagementError('请填写操作原因（最多500字）');
 if(!key||key.length>120||/[\u0000-\u001f\u007f]/.test(key))throw new OrderManagementError('请求标识无效');
 return input as {action:'delete'|'restore';orderId:string;revision:number;reason:string;confirmed:true};
}
export async function managePurchaseOrder(user:AuthorizedActor,raw:any,key:string){
 requirePermissions(user,orderManagementPermissions);
 const input=inputValue(raw,key),token=user.id+':order-management:'+key,hash=createHash('sha256').update(JSON.stringify(raw)).digest('hex');
 const snap=await readStoreWithRelated(user.id,async(db,session,{state})=>{
  const sources=await imports(db,session),group=purchaseOrders(state,{imports:sources}).find(item=>item.id===input.orderId);
  return {imports:sources,archive:await db.collection<OrderTrash>(orderTrashCollection).findOne({_id:input.orderId},{session}),blocked:input.action==='delete'&&group?blockers(group,state,await dependencyRows(db,session,[group])):[]};
 });
 const old=snap.state.processed.find(item=>item.key===token);
 if(old){if(old.hash!==hash)throw new OrderManagementError('同一请求标识不能提交不同操作',409);return {result:old.result,revision:snap.revision,reused:true};}
 if(input.revision!==snap.revision)throw new OrderManagementError('订单或系统资料已变化，请刷新后核对',409);
 const permissions=[...orderManagementPermissions,...(snap.state.closedDays.includes(snap.state.businessDay)?['history.write' as const]:[])];
 requirePermissions(user,permissions);
 const groups=purchaseOrders(snap.state,{imports:snap.related.imports}),archive=snap.related.archive;
 const group=input.action==='delete'?groups.find(item=>item.id===input.orderId):archive?.status==='deleted'?archivedGroup(archive,snap.state,snap.related.imports):undefined;
 if(!group)throw new OrderManagementError(input.action==='delete'?'订单已不存在或已进入回收站':'回收站中没有此订单，请刷新核对',409);
 const next=structuredClone(snap.state),ids=new Set(group.purchaseIds),at=new Date().toISOString();
 if(input.action==='delete'){if(snap.related.blocked.length)throw new OrderManagementError('此订单不能直接删除：'+snap.related.blocked.join('；'),409);next.purchases=next.purchases.filter(p=>!ids.has(p.id));}
 else{
  const blocked=restoreBlockers(archive!,snap.state);if(blocked.length)throw new OrderManagementError(blocked.join('；'),409);
  archive!.purchases.forEach((purchase,index)=>next.purchases.splice(Math.min(archive!.positions[index],next.purchases.length),0,structuredClone(purchase)));
 }
 const result={orderId:group.id,message:input.action==='delete'?'订单已移入回收站，到货、资金预估及供应商待办已同步更新；可从回收站恢复':'订单已按原编号恢复，到货、资金预估及供应商待办已同步更新'};
 next.processed.push({key:token,hash,result});
 validate(next);
 const saved=await saveStore(next,snap.revision,undefined,async(db,session)=>{
  const fresh=await authorizeCommit(db,session,user,permissions);
  const current=await db.collection<OrderTrash>(orderTrashCollection).findOne({_id:group.id},{session});
  const history:History={action:input.action,at,by:fresh.id,name:fresh.name,reason:input.reason.trim()};
  if(input.action==='delete'){
   if(current?.status==='deleted')throw new OrderManagementError('订单已在回收站，请刷新核对',409);
   const blocked=blockers(group,snap.state,await dependencyRows(db,session,[group]));
   if(blocked.length)throw new OrderManagementError('此订单不能直接删除：'+blocked.join('；'),409);
   const purchases=snap.state.purchases.filter(p=>ids.has(p.id)),positions=purchases.map(p=>snap.state.purchases.findIndex(item=>item.id===p.id));
   // The existing saveStore append-only guard stays unchanged. Only these reviewed
   // originals move under its revision fence, before saveStore reads old records.
   const document:OrderTrash={_id:group.id,orderId:group.id,number:group.number,source:group.source,purchaseIds:group.purchaseIds,purchases,positions,status:'deleted',version:(current?.version||0)+1,deletedAt:at,deletedBy:fresh.id,deletedByName:fresh.name,reason:input.reason.trim(),history:[...(current?.history||[]),history]};
   await db.collection<OrderTrash>(orderTrashCollection).replaceOne({_id:group.id},document,{session,upsert:true});
   const removed=await db.collection('purchases').deleteMany({_id:{$in:group.purchaseIds} as any},{session});
   if(removed.deletedCount!==group.purchaseIds.length)throw new OrderManagementError('原订单已变化，未删除任何明细',409);
  }else{
   if(current?.status!=='deleted'||current.version!==archive!.version)throw new OrderManagementError('回收单据已变化，请刷新核对',409);
   const suppliers=await db.collection('suppliers').find({_id:{$in:current.purchases.map(p=>p.supplierId)} as any},{session,projection:{_id:1}}).toArray();
   if(current.purchases.some(p=>!suppliers.some(s=>String(s._id)===p.supplierId)))throw new OrderManagementError('原供应商主档不存在，不能恢复',409);
   await db.collection<OrderTrash>(orderTrashCollection).updateOne({_id:group.id,status:'deleted',version:current.version},{$set:{status:'restored'},$inc:{version:1},$push:{history}},{session});
  }
  await audit(db,session,fresh,'purchaseOrder.'+input.action,group.id,{number:group.number,purchaseIds:group.purchaseIds,reason:input.reason.trim(),revision:snap.revision});
 });
 if(!saved){const latest=await readStore(user.id),prior=latest.state.processed.find(item=>item.key===token);if(prior?.hash===hash)return {result:prior.result,revision:latest.revision,reused:true};throw new OrderManagementError('另一项操作已先保存，请刷新核对',409);}
 emitObservation(user,{module:'procurement',type:'committed',action:'purchaseOrder.'+input.action,entity:{type:'order',id:group.id},businessKey:token});
 return {revision:saved.revision,result};
}
