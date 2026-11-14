import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Collection} from 'mongodb';
import type {SystemManagementSnapshot} from '../lib/system-analytics';
assert(process.env.MONGODB_URI&&['127.0.0.1','localhost','[::1]'].includes(new URL(process.env.MONGODB_URI).hostname),'Root-binding tests require an explicit isolated loopback replica set');
process.env.MONGODB_DB='taproom_analytics_roots_'+randomUUID().replaceAll('-','');
process.env.APP_SESSION_COOKIE_NAME='analytics_root_binding_internal';
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const auth=await import('../app/api/auth/route');
const account=await import('../app/api/account/route');
const store=await import('../app/api/store/route');
const suppliers=await import('../app/api/suppliers/route');
const team=await import('../app/api/team/route');
const management=await import('../app/api/system-management/route');
const views=await import('../app/api/system-management/views/route');
const {createSession,cookieName}=await import('../lib/auth');
const {dayOf}=await import('../lib/domain');
const {defaultAnalyticsWorkspace,defaultAnalyticsAppearance}=await import('../lib/analytics-workspace');
const {queryWidget,getAnalyticsGroupIdentity}=await import('../lib/analytics-view-engine');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';let ownerCookie='',managerCookie='';
const names={oldBeer:'合成根值旧酒名',newBeer:'合成根值新酒名',oldSupplier:'合成根值旧供应商',newSupplier:'合成根值新供应商',concurrentSupplier:'合成根值并发更新供应商',oldWorker:'合成同名旧员工',newWorker:'合成同名新员工'};
function request(path:string,method='GET',payload?:unknown,cookie=ownerCookie,key=randomUUID()){return new Request(base+path,{method,headers:{Origin:base,Host:'localhost:3000',Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':key},...(payload===undefined?{}:{body:JSON.stringify(payload)})});}
async function json(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function state(){return json(await store.GET(request('/api/store')));}
async function act(type:string,payload:unknown){const snapshot=await state();return json(await store.POST(request('/api/store','POST',{type,payload,revision:snapshot.revision},type==='beerSave'?managerCookie:ownerCookie)));}
async function roots():Promise<SystemManagementSnapshot>{return json(await management.GET(request('/api/system-management')));}
const supplierFields=(name:string)=>({name,contact:'',phone:'',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'',leadMin:'',leadMax:'',beerIds:[],status:'active',settlementTerms:''});
async function supplierSave(id:string,name:string,version:number){return json(await suppliers.POST(request('/api/suppliers','POST',{...supplierFields(name),id,version})));}
async function renameWorker(id:string){const user=await db.collection('users').findOne({_id:id as any});assert(user);return json(await team.PATCH(request('/api/team','PATCH',{action:'grant',userId:id,version:user.permissionVersion||0,name:names.newWorker,templateId:'staff',allow:[],deny:[]})));}
try{
 await createIndexes(db);
 const setup=await auth.POST(request('/api/auth','POST',{action:'setup',username:'root-binding-owner',password:'Synthetic-RootOwner123'}));await json(setup);ownerCookie=setup.headers.get('Set-Cookie')!.split(';')[0];
 await db.collection('users').insertOne({_id:'beer-manager' as any,username:'beer-manager',role:'staff',templateId:'manager'});
 managerCookie=cookieName+'='+await createSession('beer-manager');
 const original=await state(),fixedIds=original.state.beers.map((beer:{id:string})=>beer.id);
 const newBeer=(brewery:string)=>({name:names.oldBeer,brewery,style:'拉格',origin:'中国',abv:'5',tags:[]});
 const beerA=(await act('beerSave',newBeer('合成酒厂甲'))).result.beerId,beerB=(await act('beerSave',newBeer('合成酒厂乙'))).result.beerId;assert.notEqual(beerA,beerB);
 const supplierA=(await json(await suppliers.POST(request('/api/suppliers','POST',{...supplierFields(names.oldSupplier),beerIds:[beerA]})))).id;
 const supplierB=(await json(await suppliers.POST(request('/api/suppliers','POST',{...supplierFields(names.oldSupplier),beerIds:[beerB]})))).id;assert.notEqual(supplierA,supplierB);
 const purchaseInput=(beerId:string,supplierId:string,count:number,purchasePrice:string)=>({beerId,supplierId,supplierVersion:1,liters:20,count,purchasePrice,settlementTerms:'',logistics:'reserved'});
 const purchaseA=(await act('purchaseCreate',purchaseInput(beerA,supplierA,2,'12.34'))).result.purchaseId,purchaseB=(await act('purchaseCreate',purchaseInput(beerB,supplierB,4,'5'))).result.purchaseId;
 const workerPassword='Synthetic-RootWorker123';
 const workerA=(await json(await team.POST(request('/api/team','POST',{name:names.oldWorker,username:'root-worker-a',password:workerPassword,templateId:'staff',allow:[],deny:[]})))).id;
 const workerB=(await json(await team.POST(request('/api/team','POST',{name:names.oldWorker,username:'root-worker-b',password:workerPassword,templateId:'staff',allow:[],deny:[]})))).id;
 const submissionA='supplier-submission-'+randomUUID(),submissionB='supplier-submission-'+randomUUID();
 // Historical source snapshots are controlled synthetic fixtures. All current
 // business/master/account changes below use the original authorized APIs.
 await db.collection('supplier_intake_submissions').insertMany([{id:submissionA,supplierId:supplierA},{id:submissionB,supplierId:supplierB}].map(row=>({_id:row.id as any,realm:'supplier',supplierId:row.supplierId,supplierNameSnapshot:names.oldSupplier,status:'pending_review',version:1,createdAt:new Date(),items:[{fields:{beerName:names.oldBeer},materialPermissionConfirmed:false}],documentIds:[],recognitionSnapshots:[],idempotencyKey:'synthetic-root-'+row.id,fingerprint:'synthetic-root-fixture'})));
 const config=(await json(await views.GET(request('/api/system-management/views')))).workspace,view=structuredClone(config.views[0]);
 const referenceWidget={...view.widgets[4],id:'widget-root-beer',title:'酒款根值合计',source:'purchases' as const,aggregation:'sum' as const,valueField:'knownAmount',groupBy:'beerName',chartType:'pie' as const,appearance:{...defaultAnalyticsAppearance(),palette:'blue' as const,showLabels:false}};view.widgets.push(referenceWidget);
 const saved=await json(await views.PATCH(request('/api/system-management/views','PATCH',{action:'save',version:config.version,view})));assert.equal(saved.workspace.version,1);assert.deepEqual(saved.workspace.views[0].widgets.at(-1).appearance,referenceWidget.appearance);
 const savedUser=await db.collection('users').findOne({_id:'admin' as any}),savedWorkspace=structuredClone(savedUser!.analyticsWorkspace),savedReceipts=structuredClone(savedUser!.analyticsWorkspaceMutations);
 const before=await roots();assert.equal(before.metrics.orderedKegs,6);assert.equal(before.metrics.knownPurchaseAmount,44.68);
 const beforeGrouped=queryWidget(before,view,referenceWidget);assert.equal(beforeGrouped.groups.length,2);assert.deepEqual(beforeGrouped.groups.map(group=>group.value).sort((a,b)=>a!-b!),[20,24.68]);
 const preUpdate=await state(),oldPurchase=preUpdate.state.purchases.find((row:{id:string})=>row.id===purchaseA);
 await act('purchaseUpdate',{...purchaseInput(beerA,supplierA,3,'20.15'),purchaseId:purchaseA,expectedUpdatedAt:oldPurchase.updatedAt});
 await json(await store.POST(request('/api/store','POST',{type:'purchaseUpdate',revision:preUpdate.revision,payload:{...purchaseInput(beerA,supplierA,99,'999'),purchaseId:purchaseA,expectedUpdatedAt:oldPurchase.updatedAt}})),409);
 const today=dayOf(new Date().toISOString());
 const kegA=(await act('purchaseReceive',{purchaseId:purchaseA,count:1,produced:'2026-01-01',expires:'2030-01-01',arrived:today,confirmed:true})).result.ids[0];
 const kegB=(await act('purchaseReceive',{purchaseId:purchaseB,count:1,produced:'2026-01-01',expires:'2030-01-01',arrived:today,confirmed:true})).result.ids[0];
 await act('assign',{kegId:kegA,slot:'B1',ruleConfirmed:true});await act('mount',{kegId:kegA,tap:1,scannedCode:kegA,connectionConfirmed:true});
 let latestState=await state();const binding=latestState.state.sessions.find((row:{kegId:string;end:string|null})=>row.kegId===kegA&&!row.end);assert(binding);await act('pause',{kegId:kegA,sessionId:binding.id,reason:'合成根值验收暂停'});
 const firstAt=(await state()).state.kegs.find((row:{id:string})=>row.id===kegA).firstAt;
 for(const id of [beerA,beerB]){latestState=await state();const beer=latestState.state.beers.find((row:{id:string})=>row.id===id);await act('beerSave',{...newBeer(beer.brewery),id,name:names.newBeer});}
 await supplierSave(supplierA,names.newSupplier,1);await supplierSave(supplierB,names.newSupplier,1);await renameWorker(workerA);await renameWorker(workerB);
 await json(await suppliers.POST(request('/api/suppliers','POST',{...supplierFields('过期供应商输入'),id:supplierA,version:1})),409);
 const after=await roots(),lineA=after.procurement.lines.find(row=>row.id===purchaseA)!,lineB=after.procurement.lines.find(row=>row.id===purchaseB)!;
 assert.deepEqual([lineA.beerId,lineA.supplierId,lineB.beerId,lineB.supplierId],[beerA,supplierA,beerB,supplierB]);
 assert.equal(lineA.beerName,names.newBeer);assert.equal(lineB.beerName,names.newBeer);assert.equal(lineA.supplierName,names.newSupplier);assert.equal(lineB.supplierName,names.newSupplier);assert.equal(lineA.supplierNameSnapshot,names.oldSupplier);assert.equal(lineB.supplierNameSnapshot,names.oldSupplier);
 assert.deepEqual([lineA.orderedKegs,lineA.receivedKegs,lineA.outstandingKegs,lineA.purchasePrice,lineA.knownAmount],[3,1,2,'20.15',60.45]);assert.deepEqual([lineB.orderedKegs,lineB.receivedKegs,lineB.outstandingKegs],[4,1,3]);
 assert.deepEqual([after.metrics.orderedKegs,after.metrics.receivedKegs,after.metrics.outstandingKegs,after.metrics.knownPurchaseAmount],[7,2,5,80.45]);assert.deepEqual([after.metrics.physicalKegs,after.metrics.occupiedTaps,after.metrics.pausedTaps],[2,1,1]);
 for(const [id,ordered,amount] of [[supplierA,3,60.45],[supplierB,4,20]] as const){const row=after.procurement.bySupplier.find(row=>row.supplierId===id)!;assert.equal(row.supplierName,names.newSupplier);assert.equal(row.orderedKegs,ordered);assert.equal(row.knownAmount,amount);}
 for(const id of [submissionA,submissionB]){const row=after.submissions.rows.find(row=>row.id===id)!;assert.equal(row.supplierName,names.newSupplier);assert.equal(row.supplierNameSnapshot,names.oldSupplier);}
 for(const id of [kegA,kegB])assert.equal(after.inventory.liveKegs.find(row=>row.id===id)?.beerName,names.newBeer);
 assert.deepEqual([after.inventory.taps[0].kegId,after.inventory.taps[0].beerId,after.inventory.taps[0].beerName,after.inventory.taps[0].paused,after.inventory.taps[0].firstAt],[kegA,beerA,names.newBeer,true,firstAt]);
 for(const id of [workerA,workerB])assert.equal(after.accounts.internal.rows.find(row=>row.id===id)?.name,names.newWorker);
 const grouped=queryWidget(after,view,referenceWidget);assert.equal(grouped.groups.length,2);assert.equal(grouped.metric,80.45);assert.deepEqual(grouped.groups.map(group=>group.value).sort((a,b)=>a!-b!),[20,60.45]);assert.notEqual(getAnalyticsGroupIdentity(lineA,'purchases','beerName'),getAnalyticsGroupIdentity(lineB,'purchases','beerName'));
 const supplierWidget={...referenceWidget,groupBy:'supplierName'},supplierGroups=queryWidget(after,view,supplierWidget);assert.equal(supplierGroups.groups.length,2);assert.notEqual(getAnalyticsGroupIdentity(lineA,'purchases','supplierName'),getAnalyticsGroupIdentity(lineB,'purchases','supplierName'));
 const workerWidget={...referenceWidget,source:'accounts' as const,aggregation:'count' as const,valueField:null,groupBy:'name'};assert.equal(queryWidget(after,view,workerWidget).groups.length,4,'Two same-name staff, the manager and the owner retain four independent account groups');
 const originalFind=Collection.prototype.find;let interleaved=false;
 try{
  (Collection.prototype as any).find=function(...args:any[]){const cursor=(originalFind as any).apply(this,args);if(this.collectionName==='suppliers'&&args[1]?.session){const originalToArray=cursor.toArray.bind(cursor);cursor.toArray=async()=>{const rows=await originalToArray();if(!interleaved){interleaved=true;await supplierSave(supplierA,names.concurrentSupplier,2);}return rows;};}return cursor;};
  const coherent=await roots();assert(interleaved);assert.equal(coherent.procurement.lines.find(row=>row.id===purchaseA)?.supplierName,names.newSupplier);assert.equal(coherent.procurement.bySupplier.find(row=>row.supplierId===supplierA)?.supplierName,names.newSupplier);assert.equal(coherent.submissions.rows.find(row=>row.id===submissionA)?.supplierName,names.newSupplier);
 }finally{Collection.prototype.find=originalFind;}
 const next=await roots();assert.equal(next.procurement.lines.find(row=>row.id===purchaseA)?.supplierName,names.concurrentSupplier);assert.equal(next.procurement.bySupplier.find(row=>row.supplierId===supplierA)?.supplierName,names.concurrentSupplier);assert.equal(next.submissions.rows.find(row=>row.id===submissionA)?.supplierName,names.concurrentSupplier);assert.equal(next.procurement.lines.find(row=>row.id===purchaseA)?.supplierNameSnapshot,names.oldSupplier);
 const staffInitial=cookieName+'='+await createSession(workerA);await json(await account.PATCH(request('/api/account','PATCH',{currentPassword:workerPassword,newPassword:'Synthetic-RootWorkerChanged456'},staffInitial)));const staffUser=await db.collection('users').findOne({_id:workerA as any}),staffCookie=cookieName+'='+await createSession(workerA,staffUser!.passwordVersion||0);
 const protectedState=await state();await json(await store.POST(request('/api/store','POST',{type:'purchaseUpdate',revision:protectedState.revision,payload:{...purchaseInput(beerA,supplierA,99,'999'),purchaseId:purchaseA,supplierVersion:3}},staffCookie)),403);await json(await suppliers.POST(request('/api/suppliers','POST',{...supplierFields('员工不得覆盖'),id:supplierA,version:3},staffCookie)),403);assert.deepEqual(await state(),protectedState,'Unauthorized root edits preserve the complete business snapshot');
 const retainedUser=await db.collection('users').findOne({_id:'admin' as any});assert.deepEqual(retainedUser!.analyticsWorkspace,savedWorkspace);assert.deepEqual(retainedUser!.analyticsWorkspaceMutations,savedReceipts);
 const serialized=JSON.stringify(retainedUser!.analyticsWorkspace);for(const copiedResult of [names.oldBeer,names.newBeer,names.oldSupplier,names.newSupplier,names.concurrentSupplier,beerA,supplierA,'60.45','80.45'])assert(!serialized.includes(copiedResult),'Saved layout contains field references, not copied root results: '+copiedResult);
 const finalStore=await state();assert.deepEqual(finalStore.state.beers.filter((beer:{id:string})=>fixedIds.includes(beer.id)).map((beer:{id:string})=>beer.id),fixedIds);assert.equal(finalStore.state.beers.length,6);assert.equal(finalStore.state.kegs.length,2);assert.equal((await json(await views.GET(request('/api/system-management/views')))).workspace.version,1);
 console.log('PASS: versioned original APIs update linked root names, quantities/prices, receipts, inventory, paused taps and accounts; snapshot time is coherent, same-name IDs stay distinct, historical snapshots and reference-only layouts remain unchanged.');
}finally{await db.dropDatabase();await client.close();}
