import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
process.env.MONGODB_DB='taproom_v099_identity_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const auth=await import('../app/api/auth/route'),store=await import('../app/api/store/route');
const supplierAuth=await import('../lib/supplier-auth'),intake=await import('../lib/supplier-intake'),review=await import('../lib/supplier-review'),flow=await import('../lib/supplier-order-flow');
const {purchaseOrders}=await import('../lib/purchase-orders');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
const req=(path:string,input?:unknown,cookie='',key=randomUUID())=>new Request(base+path,{method:input===undefined?'GET':'POST',headers:{Origin:base,'Content-Type':'application/json','Idempotency-Key':key,Cookie:cookie},...(input===undefined?{}:{body:JSON.stringify(input)})});
async function json(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
let owner='',supplier='';
async function state(){return json(await store.GET(req('/api/store',undefined,owner)));}
const fields=(version:string)=>({supplierName:'合成身份供货方',contactName:'合成',contactPhone:'13800000000',beerName:'相同酒名',englishName:'Synthetic Same Name',brewery:'合成酒厂',style:'金色艾尔',origin:'中国',abv:'5',description:'来源快照',liters:'20',packageSpec:'钢桶',productVersion:version,orderedCount:'2',quotedPrice:'100.25'});
async function submit(version:string,linked=''){
 const id='supplier-library-'+randomUUID(),f=fields(version);await db.collection('supplier_library').insertOne({_id:id as any,supplierId:'synthetic',fields:f,version:1,...(linked?{beerId:linked}:{}),createdAt:new Date()});
 const sent=await json(await intake.supplierSubmit(req('/api/supplier/intake',{items:[{fields:f,libraryId:id,libraryVersion:1,materialPermissionConfirmed:false}],documentIds:[],documentNumber:'SYN-'+version+'-'+randomUUID()},supplier)));
 return {id:sent.receipt.receiptId,libraryId:id};
}
async function confirmation(id:string){const inbox=await json(await review.listSupplierSubmissions(req('/api/supplier-submissions?submission='+id,undefined,owner))),source=inbox.selectedSubmission;return {action:'confirm_order',id,version:source.version,revision:inbox.revision,message:'合成身份核对',items:source.items.map((item:any,index:number)=>({index,libraryVersion:item.currentLibraryVersion??item.libraryVersion}))};}
try{
 await createIndexes(db);const setup=await auth.POST(req('/api/auth',{action:'setup',username:'synthetic-identity-owner',password:'Synthetic-Identity123'}));await json(setup);owner=setup.headers.get('set-cookie')!.split(';')[0];
 await db.collection('suppliers').insertOne({_id:'synthetic' as any,name:'合成身份供货方',status:'active',version:1,settlementTerms:'monthly',beerIds:[],contact:'合成',phone:'13800000000'});
 await db.collection('supplier_accounts').insertOne({_id:'synthetic-member' as any,supplierId:'synthetic',realm:'supplier',loginName:'synthetic-member',loginKey:'synthetic-member',supplierRole:'admin',passwordHash:supplierAuth.hashSupplierPassword('Synthetic-Member123'),passwordVersion:1,version:1,disabled:false,mustChangePassword:false,createdAt:new Date(),createdBy:'admin'});
 supplier=supplierAuth.supplierCookieName+'='+await supplierAuth.createSupplierSession(db,'synthetic',1,undefined,'synthetic-member');
 const before=await state(),a=await submit('A'),b=await submit('B'),body=await confirmation(a.id),key=randomUUID();
 const created=await json(await review.reviewSupplierSubmission(req('/api/supplier-submissions',body,owner,key))),purchaseId=created.purchaseIds[0],after=await state(),purchase=after.state.purchases.find((p:any)=>p.id===purchaseId);
 assert.equal(purchase.beerId,'');assert.equal(purchase.sourceItem.libraryId,a.libraryId);assert.equal(purchase.sourceItem.productVersion,'A');assert.equal(purchase.sourceItem.beerName,'相同酒名');assert.equal(after.state.beers.length,before.state.beers.length);assert.equal(after.state.kegs.length,0);assert.equal(purchaseOrders(after.state).find(order=>order.purchaseIds.includes(purchaseId))!.lines[0].beerName,'相同酒名');
 assert.equal((await json(await review.reviewSupplierSubmission(req('/api/supplier-submissions',body,owner,key)))).reused,true);assert.equal((await state()).state.purchases.length,1);
 await json(await review.reviewSupplierSubmission(req('/api/supplier-submissions',{...body,message:'different'},owner,key)),409);
 const receipt=await json(await store.POST(req('/api/store',{type:'purchaseReceive',revision:after.revision,payload:{purchaseId,confirmed:true,count:1}},owner)),400);assert.match(receipt.message,/明确关联/);
 const other=await json(await review.reviewSupplierSubmission(req('/api/supplier-submissions',await confirmation(b.id),owner)));assert.notEqual(other.purchaseIds[0],purchaseId);assert.equal((await state()).state.purchases.find((p:any)=>p.id===other.purchaseIds[0]).sourceItem.productVersion,'B');
 let tasks=await json(await flow.listSupplierPreparation(req('/api/supplier-submissions/preparation?purchaseId='+purchaseId,undefined,owner))),task=tasks.tasks[0],beer=tasks.beers.find((b:any)=>b.id==='fixed-normal'),link={action:'link',id:task.id,version:task.version,revision:tasks.revision,beerId:beer.id,beerSnapshotHash:beer.hash,confirmed:true},linkKey=randomUUID();
 await json(await flow.confirmSupplierPreparation(req('/api/supplier-submissions/preparation',{...link,beerSnapshotHash:'stale'},owner)),409);
 const linked=await json(await flow.confirmSupplierPreparation(req('/api/supplier-submissions/preparation',link,owner,linkKey)));assert.equal(linked.beerId,beer.id);assert.equal((await json(await flow.confirmSupplierPreparation(req('/api/supplier-submissions/preparation',link,owner,linkKey)))).reused,true);
 const linkedState=await state();assert.deepEqual(linkedState.state.beers,before.state.beers);assert.equal(linkedState.state.kegs.length,0);assert.equal(linkedState.state.purchases.find((p:any)=>p.id===purchaseId).sourceItem.libraryVersion,1,'Original catalog version is a historical snapshot');
 const received=await json(await store.POST(req('/api/store',{type:'purchaseReceive',revision:linkedState.revision,payload:{purchaseId,confirmed:true,count:1}},owner)));assert.equal(received.state.kegs.length,1);assert.equal(received.state.kegs[0].purchaseId,purchaseId);assert.equal(received.state.kegs[0].expires,'');
 // A later source captures the same stable master; no manual match or master update on the order page.
 const reliable=await submit('linked','fixed-chat'),reliableBefore=await state();await json(await review.reviewSupplierSubmission(req('/api/supplier-submissions',await confirmation(reliable.id),owner)));const reliableAfter=await state();assert.equal(reliableAfter.state.purchases.at(-1).beerId,'fixed-chat');assert.deepEqual(reliableAfter.state.beers,reliableBefore.state.beers);
 // Real catalog changes require a fresh acknowledgement but cannot permanently block the saved order.
 const changed=await submit('changed'),stale=await confirmation(changed.id);await db.collection('supplier_library').updateOne({_id:changed.libraryId as any},{$inc:{version:1}});await json(await review.reviewSupplierSubmission(req('/api/supplier-submissions',stale,owner)),409);await json(await review.reviewSupplierSubmission(req('/api/supplier-submissions',await confirmation(changed.id),owner)));
 // Legacy source without a supplier-library ID is still identifiable by its own submission and line.
 const legacy='supplier-submission-'+randomUUID();await db.collection('supplier_intake_submissions').insertOne({_id:legacy as any,realm:'supplier',supplierId:'synthetic',supplierNameSnapshot:'合成身份供货方',version:1,status:'pending_review',documentNumber:'SYN-legacy',items:[{fields:fields('legacy'),status:'pending'}],documentIds:[],createdAt:new Date(),updatedAt:new Date()});const old=await json(await review.reviewSupplierSubmission(req('/api/supplier-submissions',await confirmation(legacy),owner)));assert.equal((await state()).state.purchases.find((p:any)=>p.id===old.purchaseIds[0]).sourceItem.libraryId,'');
 // Ordinary purchase commands cannot manufacture supplier lineage.
 const snap=await state(),spoof={beerId:'fixed-normal',sourceItem:purchase.sourceItem,supplierId:'synthetic',supplierVersion:1,liters:20,count:1,purchasePrice:'10',logistics:'reserved'};await json(await store.POST(req('/api/store',{type:'purchaseCreate',revision:snap.revision,payload:spoof},owner)),400);assert.equal((await state()).revision,snap.revision);
 console.log('PASS 0.9.9 identity: unresolved and legacy order creation, immutable source snapshots, same-name version isolation, no master/stock side effects, explicit linking, conflict recovery, unknown-expiry receipt, idempotency and provenance injection protection');
}finally{await db.dropDatabase();await client.close();}
