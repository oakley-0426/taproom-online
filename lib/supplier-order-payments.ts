import {requireOrderApprovalPaymentEntry} from './order-payment-guard';
import {emitObservation} from './operations-observation-server';
import {observeSupplierServerEvent} from './operations-observation-db';
import {can} from './permissions';
import {listFeishuPaymentReceipts,resolveFeishuPaymentReceipt} from './feishu-payment-receipts';
import {randomUUID} from 'node:crypto';
import type {Db,ClientSession} from 'mongodb';
import {actor,sameOrigin} from './auth';
import {getDb,getClient} from '../scripts/mongo.mjs';
import {readStoreWithRelated,saveStore} from '../db/store';
import {command,dayOf} from './domain';
import {authorizeCommit,audit,requirePermissions,PermissionError} from './authorization';
import {supplierActor,authorizeSupplierCommit} from './supplier-auth';
import {SupplierIntakeError,supplierReply,supplierFailure} from './supplier-intake';
import {purchaseAmountCents,purchaseCny,purchasePaymentProgress} from './procurement';
import {readPurchaseImportBody} from './purchase-import-db';
import {identity,transaction,lock,settlementCollection} from './supplier-settlement-db';
import {settlementHash,settlementMonth,newSettlement,settlementPublicView,settlementPaymentProofIds,settlementMoney,type Settlement,type SettlementLine} from './supplier-settlement';
const readPermissions=['purchase.view','supplier.view'] as const,payPermissions=['purchase.view','purchase.pay','supplier.view'] as const;
function fail(message:string,status=400):never{throw new SupplierIntakeError(message,status);}
const failure=(error:unknown)=>error instanceof PermissionError?supplierReply({message:error.message},403):supplierFailure(error);
function ids(value:unknown):string[]{if(!Array.isArray(value)||!value.length||value.length>100||value.some(id=>typeof id!=='string'||!id||id.length>200)||new Set(value).size!==value.length)fail('请明确选择1—100条订单明细');return value;}
async function inputOf(request:Request){if(!sameOrigin(request))fail('来源不匹配',403);const key=request.headers.get('Idempotency-Key');if(!key||key.length>120)fail('请使用有效请求标识');const input=JSON.parse((await readPurchaseImportBody(request,100000)).toString('utf8'));if(!input||typeof input!=='object'||Array.isArray(input))fail('处理参数无效');return {input,key};}
/** Explicit preparation adds only missing ledger lines and never changes a purchase or inventory. */
async function ensure(user:Awaited<ReturnType<typeof identity>>,purchaseIds:string[]){
 return transaction(user,payPermissions,async(db,session)=>{
  const docs=await db.collection('purchases').find({id:{$in:purchaseIds}},{session}).toArray();if(docs.length!==purchaseIds.length)fail('部分订单已不存在，请刷新核对',409);
  const suppliers=new Set(docs.map(p=>p.supplierId));if(suppliers.size!==1)fail('一次付款只能选择同一家供应商');const supplierId=docs[0].supplierId,supplier=await db.collection('suppliers').findOne({_id:supplierId,status:'active'},{session});if(!supplier)fail('供应商已停用或不存在',409);
  const collection=db.collection<Settlement>(settlementCollection),all=await collection.find({supplierId},{session}).toArray(),now=new Date().toISOString(),touched=new Set<string>();
  for(const p of docs){if(p.booking)fail('预订明细请打开已核对的供应商付款单登记实付');const unit=purchaseAmountCents(p.purchasePrice);if(unit===null)fail('订单金额尚未提供，请先核对单价；未知金额不能记为0');
   const existing=all.find(s=>s.lines.some(l=>l.purchaseId===p.id));if(existing){const line=existing.lines.find(l=>l.purchaseId===p.id)!;if(line.source==='store'&&(line.count!==p.count||line.unitCents!==unit||line.liters!==p.liters)){const updated={...line,count:p.count,unitCents:unit,amountCents:unit*p.count,liters:p.liters};existing.lineRevisions=[...(existing.lineRevisions||[]),{purchaseId:p.id,before:structuredClone(line),after:updated,at:now,by:user.id}];existing.lines=existing.lines.map(l=>l===line?updated:l);if(!touched.has(existing._id))existing.version++;existing.updatedAt=now;touched.add(existing._id);}continue;}
   const source=await db.collection('supplier_intake_submissions').findOne({supplierId,'items.purchaseId':p.id},{session});const sourceItem=source?.items.find((item:any)=>item.purchaseId===p.id);const submittedAt=new Date(source?.firstSubmittedAt||source?.createdAt||p.createdAt).toISOString(),month=settlementMonth(submittedAt),kind=p.settlementTerms==='monthly'?'monthly':'cash';
   const baseId='supplier-settlement-'+settlementHash([supplierId,kind,kind==='monthly'?month:String(source?._id||p.orderRef?.id||p.id)]);let statement=all.find(s=>s._id===baseId);
   if(statement?.confirmation){const supplementId='supplier-settlement-'+settlementHash([baseId,[p.id]]);statement=all.find(s=>s._id===supplementId)||newSettlement(supplementId,supplierId,supplier.name,month,kind,[],now,baseId);}
   if(!statement)statement=newSettlement(baseId,supplierId,supplier.name,month,kind,[],now);
   const beer=await db.collection('beers').findOne({_id:p.beerId},{session,projection:{name:1}});const line:SettlementLine={purchaseId:p.id,submissionId:String(source?._id||'store:'+p.id),itemId:sourceItem?.id||p.id,orderNumber:source?.documentNumber||p.orderRef?.number||p.id,submittedAt,beerName:sourceItem?.fields?.beerName||beer?.name||p.sourceItem?.beerName||'酒款名称待核对',liters:p.liters,count:p.count,unitCents:unit,amountCents:unit*p.count,...(!source?{source:'store' as const}:{})};
   statement.lines.push(line);if(!all.includes(statement))all.push(statement);else if(!touched.has(statement._id))statement.version++;statement.updatedAt=now;touched.add(statement._id);
  }
  for(const id of touched){const statement=all.find(s=>s._id===id)!;await collection.replaceOne({_id:id},statement,{upsert:true,session});}
  await audit(db,session,user,'supplierSettlement.prepareOrders',supplierId,{purchaseIds});return {ok:true,message:'订单付款记录已就绪；尚未记付款',statementIds:all.filter(s=>s.lines.some(l=>purchaseIds.includes(l.purchaseId))).map(s=>s._id)};
 });
}
export async function readOrderPayments(request:Request){try{
 const user=await identity(request),purchaseIds=ids(new URL(request.url).searchParams.getAll('purchaseId'));
 const snapshot=await readStoreWithRelated(user.id,async(db,session,state)=>{
   const ledger=db.collection<Settlement>(settlementCollection);
   const statements=await ledger.find({'lines.purchaseId':{$in:purchaseIds}},{session}).toArray();
   const receipts=can(user,'purchase.pay')?await listFeishuPaymentReceipts(db,purchaseIds,session):[];
   const supplierId=state.state.purchases.find(p=>p.id===purchaseIds[0])?.supplierId;
   const used=receipts.length?await ledger.distinct('payments.feishuReceiptHash',{supplierId,'payments.feishuReceiptHash':{$in:receipts.map(r=>r.sha256)}},{session}):[];
   const pendingReceipts=receipts.filter(r=>!used.includes(r.sha256)).map(receipt=>({...receipt,orderLinks:receipt.orderLinks.flatMap(order=>{
     const lines=order.purchaseIds.map(id=>state.state.purchases.find(p=>p.id===id));
     const sameSupplier=lines.filter(p=>p!==undefined&&p.supplierId===supplierId);
     if(!sameSupplier.length)return [];
     return [{...order,purchaseIds:sameSupplier.map(p=>p!.id),lines:sameSupplier.map(p=>({id:p!.id,name:state.state.beers.find(b=>b.id===p!.beerId)?.name||p!.sourceItem?.beerName||p!.id,outstanding:purchasePaymentProgress(p!).outstandingCents}))}];
   })})).filter(r=>r.orderLinks.length);
   return {statements,pendingReceipts};
 });
 const purchases=purchaseIds.map(id=>snapshot.state.purchases.find(p=>p.id===id)||fail('订单不存在',404));if(new Set(purchases.map(p=>p.supplierId)).size!==1)fail('请按同一家供应商查看');const fresh=await identity(request);if(fresh.authSessionId!==user.authSessionId)fail('登录已变化',401);
 return supplierReply({revision:snapshot.revision,supplierId:purchases[0].supplierId,pendingReceipts:can(fresh,'purchase.pay')?snapshot.related.pendingReceipts:[],purchases:purchases.map(p=>({id:p.id,name:snapshot.state.beers.find(b=>b.id===p.beerId)?.name||p.sourceItem?.beerName||'',orderNumber:p.orderRef?.number||p.id,money:purchasePaymentProgress(p)})),statements:snapshot.related.statements.map(s=>({...settlementPublicView(s,snapshot.state.purchases,true),approvals:undefined}))});
 }catch(error){return failure(error);}}
export async function mutateOrderPayments(request:Request){try{
 const user=await identity(request,true),{input,key}=await inputOf(request);if(input.action==='prepare'){if(Object.keys(input).some(k=>!['action','purchaseIds'].includes(k)))fail('处理参数无效');return supplierReply(await ensure(user,ids(input.purchaseIds)));}
 if(input.action!=='pay'||Object.keys(input).some(k=>!['action','purchaseIds','statements','revision','confirmed','amount','allocations','proofSource','approvalReceipt','note','occurredAt'].includes(k)))fail('不支持的付款操作');
 const purchaseIds=ids(input.purchaseIds),amount=purchaseAmountCents(input.amount);if(input.confirmed!==true||!amount||typeof input.note!=='string'||input.note.length>400||/[\u0000-\u001f\u007f]/.test(input.note))fail('请核对实际付款金额、时间、说明并确认');
 if(!Array.isArray(input.allocations)||input.allocations.length!==purchaseIds.length||input.allocations.some((a:any)=>!a||Object.keys(a).some(k=>!['purchaseId','amount'].includes(k))||!purchaseIds.includes(a.purchaseId)||purchaseAmountCents(a.amount)===null)||new Set(input.allocations.map((a:any)=>a.purchaseId)).size!==purchaseIds.length)fail('请逐单核对分配金额');
 const allocationCents=input.allocations.map((a:any)=>({purchaseId:a.purchaseId,amountCents:purchaseAmountCents(a.amount)!}));if(allocationCents.reduce((n:number,a:any)=>n+a.amountCents,0)!==amount)fail('逐单分配合计必须等于本次实际付款金额');
 const snapshot=await readStoreWithRelated(user.id,async(db,session)=>db.collection<Settlement>(settlementCollection).find({'lines.purchaseId':{$in:purchaseIds}},{session}).toArray()),statements=snapshot.related;
 const token=settlementHash([user.id,key]),fingerprint=settlementHash(input),old=statements.flatMap(s=>s.mutations).find(m=>m.key===token);if(old){if(old.fingerprint!==fingerprint)fail('同一请求不能更改付款事实',409);return supplierReply({...old.result,reused:true});}
 if(snapshot.revision!==input.revision||!Array.isArray(input.statements)||input.statements.length!==statements.length||statements.some(s=>!input.statements.some((v:any)=>v.id===s._id&&v.version===s.version)))fail('订单或付款记录版本已变化，输入保留；请刷新后重新核对',409);
 const purchases=purchaseIds.map(id=>snapshot.state.purchases.find(p=>p.id===id)||fail('订单不存在',404));for(const s of statements)for(const line of s.lines.filter(l=>l.source==='store'&&purchaseIds.includes(l.purchaseId))){const p=purchases.find(p=>p.id===line.purchaseId)!;if(line.unitCents!==purchaseAmountCents(p.purchasePrice)||line.count!==p.count||line.liters!==p.liters)fail('采购明细已更新，请重新开始登记付款核对最新金额；原审批和付款历史保留',409);}const supplierId=purchases[0].supplierId;if(new Set(purchases.map(p=>p.supplierId)).size!==1||statements.some(s=>s.supplierId!==supplierId)||purchaseIds.some(id=>statements.filter(s=>s.lines.some(l=>l.purchaseId===id)).length!==1))fail('付款关联跨供应商或尚未就绪',409);
 if(input.approvalReceipt && input.proofSource)fail('请选择一个水单来源');
 let savedProofs: Settlement['proofs']=[];
 if(!input.approvalReceipt){
 const source=statements.find(s=>s._id===input.proofSource?.id);if(!source||!Array.isArray(input.proofSource?.proofIds)||!input.proofSource.proofIds.length||new Set(input.proofSource.proofIds).size!==input.proofSource.proofIds.length)fail('请选择已保存的本次水单');const validProofs=settlementPaymentProofIds(source);if(input.proofSource.proofIds.some((id:any)=>!validProofs.includes(id)))fail('水单不属于本供应商付款记录',403);savedProofs=source.proofs.filter(p=>input.proofSource.proofIds.includes(p.id));
 }
 const now=new Date().toISOString();let actualTime=now;if(input.occurredAt){requirePermissions(user,['history.write']);if(typeof input.occurredAt!=='string'||!Number.isFinite(Date.parse(input.occurredAt)))fail('请填写有效的付款时间');actualTime=new Date(input.occurredAt).toISOString();if(actualTime>now||!input.note.trim())fail('补录付款时间不能晚于现在，且须填写说明');}
 let state=snapshot.state;const closed=state.closedDays.includes(state.businessDay);if(closed){requirePermissions(user,['history.write']);if(!input.note.trim())fail('营业已结束，请填写付款补录说明');}const needsHistory=!!input.occurredAt||closed;const allocations:any[]=[];
 for(const allocation of allocationCents){if(!allocation.amountCents)continue;const p=state.purchases.find(p=>p.id===allocation.purchaseId)!;const balance=purchasePaymentProgress(p).outstandingCents;if(balance===null||allocation.amountCents>balance)fail('分配金额超过该订单未付金额，或金额尚未核对');const outcome=command(state,'purchasePaymentRecord',{purchaseId:p.id,expectedUpdatedAt:p.updatedAt,confirmed:true,amount:purchaseCny(allocation.amountCents),note:input.note,...(closed?{correctionReason:input.note}:{}),...(input.occurredAt?{occurredAt:actualTime,businessDay:dayOf(actualTime),correctionReason:input.note}:{})},user,now);state=outcome.state;allocations.push({...allocation,paymentRecordId:outcome.result.paymentRecordId});}
 const paymentId='settlement-payment-'+randomUUID(),result={ok:true,paymentId,message:'实际付款与逐单分配已保存，水单及收款反馈双端同源'};
 const saved=await saveStore(state,snapshot.revision,async(db,session)=>{await authorizeCommit(db,session,user,needsHistory?[...payPermissions,'history.write']:payPermissions);await lock(db,session);await requireOrderApprovalPaymentEntry(db,purchaseIds,session);
  let proofs=savedProofs;
  if(input.approvalReceipt){
   const {receipt,dataBase64}=await resolveFeishuPaymentReceipt(db,purchaseIds,input.approvalReceipt,session);
   const used=await db.collection<Settlement>(settlementCollection).findOne({supplierId,'payments.feishuReceiptHash':receipt.sha256},{session,projection:{_id:1}});
   if(used)fail('该评论水单已登记付款，请刷新付款历史',409);
   proofs=[{id:'settlement-proof-'+randomUUID(),name:receipt.name,type:receipt.mimeType,size:receipt.size,sha256:settlementHash(dataBase64),dataBase64,at:now,by:user.id,archiveHash:receipt.sha256}];
  }
  for(const s of statements){const current=await db.collection<Settlement>(settlementCollection).findOne({_id:s._id,version:s.version},{session});if(!current)fail('账单已变化，未记录本次付款',409);const shares=allocations.filter(a=>s.lines.some(l=>l.purchaseId===a.purchaseId)),share=shares.reduce((n,a)=>n+a.amountCents,0);if(share>Math.max(0,settlementMoney(current,snapshot.state.purchases).outstandingCents))fail('付款超过该结算单当前余额，请核对金额更正',409);
   if(share){const added=proofs.filter(proof=>!current.proofs.some(p=>p.id===proof.id));if(current.proofs.length+added.length>10||[...current.proofs,...added].reduce((n,p)=>n+p.size,0)>10*1024*1024)fail('关联后的账单水单超过10份或10MiB，请选择较小图片或已保存的水单');current.proofs.push(...added);current.payments.push({id:paymentId,...(input.approvalReceipt?{feishuReceiptHash:proofs[0].archiveHash,approvalSourceId:input.approvalReceipt.sourceId,approvalVersionId:input.approvalReceipt.versionId}:{}),amountCents:share,transferTotalCents:amount,allocations:shares,proofIds:proofs.map(p=>p.id),note:input.note,occurredAt:actualTime,at:now,by:user.id,name:user.name});}
   current.mutations.push({key:token,fingerprint,result});current.version++;current.updatedAt=now;await db.collection<Settlement>(settlementCollection).replaceOne({_id:current._id,version:s.version},current,{session});
  }
  await audit(db,session,user,'supplierSettlement.orderPayment',supplierId,{paymentId,amountCents:amount,allocations});
 });if(!saved)fail('系统版本已变化，请重新核对',409);emitObservation(user,{module:'payment',type:'committed',action:'order.payment',businessKey:`${user.id}:payment:${key}`},request);return supplierReply({...result,revision:saved.revision});
 }catch(error){return failure(error);}}
export async function mutateSupplierReceipt(request:Request){try{
 const who=await supplierActor(request);if(!who)fail('请先登录供应商账号',401);if(who.supplierRole!=='admin')fail('只有供应商管理员可确认收款',403);const {input,key}=await inputOf(request);
 if(Object.keys(input).some(k=>!['action','id','version','paymentId','amount','note'].includes(k))||!['confirm-receipt','receipt-difference'].includes(input.action)||typeof input.id!=='string'||typeof input.paymentId!=='string'||!Number.isSafeInteger(input.version)||typeof input.note!=='string'||input.note.length>500||/[\u0000-\u001f\u007f]/.test(input.note))fail('请核对收款反馈');
 const db:Db=await getDb(),session=(await getClient()).startSession();try{const result=await session.withTransaction(async()=>{await authorizeSupplierCommit(db,session,who,{role:'admin'});const statement=await db.collection<Settlement>(settlementCollection).findOne({_id:input.id,supplierId:who.supplierId},{session});if(!statement)fail('付款记录不存在',404);const token=settlementHash(['supplier',who.memberId,key]),fingerprint=settlementHash(input),old=statement.mutations.find(m=>m.key===token);if(old){if(old.fingerprint!==fingerprint)fail('同一请求不能更改收款反馈',409);return old.result;}
 if(statement.version!==input.version)fail('付款记录已变化，请刷新核对',409);const payment=statement.payments.find(p=>p.id===input.paymentId&&p.amountCents>0);if(!payment)fail('付款记录不存在',404);
 const reported=input.action==='receipt-difference'?purchaseAmountCents(input.amount):payment.amountCents;if(reported===null||input.action==='receipt-difference'&&(!input.note.trim()||reported===payment.amountCents))fail('请填写不同的实际收款金额与差异说明');const receipt={status:input.action==='confirm-receipt'?'confirmed':'difference',reportedAmountCents:reported,note:input.note,at:new Date().toISOString(),by:who.memberId,name:who.loginName};
 if(payment.receipt?.status===receipt.status&&payment.receipt.reportedAmountCents===reported&&payment.receipt.note===receipt.note)return {ok:true,message:'该收款反馈已记录',reused:true};
 payment.receipt=receipt;payment.receiptHistory=[...(payment.receiptHistory||[]),receipt];const result={ok:true,message:receipt.status==='confirmed'?'收款已确认；门店付款金额保持原记录':'金额差异已反馈；门店付款金额保持原记录'};statement.mutations.push({key:token,fingerprint,result});statement.version++;statement.updatedAt=receipt.at;await db.collection<Settlement>(settlementCollection).replaceOne({_id:statement._id,version:input.version},statement,{session});return result;},{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});observeSupplierServerEvent(who,{module:'payment',type:'committed',action:'supplier.receipt',businessKey:key},request);return supplierReply(result);}finally{await session.endSession();}
 }catch(error){return failure(error);}}
export async function readSupplierPaymentProof(request:Request,id:string,proofId:string){try{
 const who=await supplierActor(request);if(!who)fail('请先登录供应商账号',401);if(who.supplierRole!=='admin')fail('只有供应商管理员可查看付款水单',403);const db:Db=await getDb(),statement=await db.collection<Settlement>(settlementCollection).findOne({_id:id,supplierId:who.supplierId});const proof=statement?.proofs.find(p=>p.id===proofId&&statement.payments.some(payment=>payment.proofIds?.includes(p.id)));if(!proof)fail('付款水单不存在',404);
 const fresh=await supplierActor(request);if(!fresh||fresh.authSessionId!==who.authSessionId||fresh.supplierRole!=='admin')fail('登录或权限已变化',401);const bytes=Buffer.from(proof.dataBase64,'base64');if(bytes.length!==proof.size||settlementHash(proof.dataBase64)!==proof.sha256)fail('水单完整性校验失败',409);const download=new URL(request.url).searchParams.get('download')==='1';return new Response(bytes,{headers:{'Content-Type':proof.type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':(download?'attachment':'inline')+"; filename*=UTF-8''"+encodeURIComponent(proof.name),'Content-Security-Policy':"default-src 'none'; sandbox"}});
 }catch(error){return failure(error);}}
