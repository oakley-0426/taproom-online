import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
process.env.MONGODB_DB='taproom_preparation_link_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const auth=await import('../lib/auth'),core=await import('../lib/supplier-auth'),intake=await import('../lib/supplier-intake'),review=await import('../lib/supplier-review'),flow=await import('../lib/supplier-order-flow');
const {readStore,saveStore}=await import('../db/store');
const {initial,command}=await import('../lib/domain');
const {captureBackup,writeBackup,readBackup,validateBackup}=await import('../scripts/backup-store.mjs');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
const req=(path:string,input?:unknown,cookie='',key=randomUUID())=>new Request(base+path,{method:input===undefined?'GET':'POST',headers:{Origin:base,Host:'localhost:3000','Content-Type':'application/json','Idempotency-Key':key,Cookie:cookie},...(input===undefined?{}:{body:JSON.stringify(input)})});
async function json(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
let owner='',manager='',supplier='',backupDirectory='';
async function listing(purchaseId:string){return json(await flow.listSupplierPreparation(req('/prep?includeCompleted=true&purchaseId='+purchaseId,undefined,manager)));}
async function submit(name:string,patch:any={},legacy=false){
 const fields={supplierName:'合成关联供应商',contactName:'合成联系人',contactPhone:'13800000000',beerName:name,englishName:'Synthetic Link',brewery:'合成关联品牌',style:'金色艾尔',origin:'中国',abv:'5',description:'本款来源介绍',liters:'20',packageSpec:'钢桶',productVersion:'2026版',orderedCount:'2',quotedPrice:'120.00',...patch};
 const sent=await json(await intake.supplierSubmit(req('/intake',{submissionConfirmed:true,items:[{fields,materialPermissionConfirmed:false}],documentIds:[],documentNumber:'SYNTHETIC-'+name},supplier))),id=sent.receipt.receiptId;
 if(legacy)await db.collection('supplier_intake_submissions').updateOne({_id:id as any},{$unset:{'items.0.id':''}});
 const snap=await readStore('owner');const confirmed=await json(await review.reviewSupplierSubmission(req('/review',{action:'confirm_order',id,version:1,revision:snap.revision,message:'确认订购后再关联',items:[{index:0}]},owner)));
 return {id,purchaseId:confirmed.purchaseIds[0]};
}
const post=(input:any,key=randomUUID(),cookie=manager)=>flow.confirmSupplierPreparation(req('/prep',input,cookie,key));
function input(data:any,action:string,extra:any){return {action,id:data.tasks[0].id,version:data.tasks[0].version,revision:data.revision,confirmed:true,...extra};}
try{
 await createIndexes(db);const state=initial('owner');state.beers=[];await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
 await db.collection('users').insertOne({_id:'owner' as any,username:'synthetic-link-owner',role:'admin',passwordHash:auth.passwordHash('Synthetic-Owner123')});
 await db.collection('users').insertOne({_id:'beer-manager' as any,username:'beer-manager',role:'staff',templateId:'manager',passwordHash:auth.passwordHash('Synthetic-Manager123')});
 await db.collection('users').insertOne({_id:'beer-staff' as any,username:'beer-staff',role:'staff',templateId:'staff',passwordHash:auth.passwordHash('Synthetic-Staff123')});
 const staff=auth.cookieName+'='+await auth.createSession('beer-staff');
 owner=auth.cookieName+'='+await auth.createSession('owner');
 manager=auth.cookieName+'='+await auth.createSession('beer-manager');
 await db.collection('suppliers').insertOne({_id:'synthetic-link-supplier' as any,name:'合成关联供应商',status:'active',version:1,settlementTerms:'monthly',beerIds:[],contact:'合成联系人',phone:'13800000000'});
 await db.collection('supplier_accounts').insertOne({_id:'synthetic-link-member' as any,supplierId:'synthetic-link-supplier',realm:'supplier',loginName:'synthetic-link-member',loginKey:'synthetic-link-member',supplierRole:'admin',passwordHash:core.hashSupplierPassword('Synthetic-Member123'),passwordVersion:1,version:1,disabled:false,mustChangePassword:false,createdAt:new Date(),createdBy:'owner'});supplier=core.supplierCookieName+'='+await core.createSupplierSession(db,'synthetic-link-supplier',1,undefined,'synthetic-link-member');
 const first=await submit('合成新主档'),before=await readStore('owner'),original=structuredClone(before.state.purchases[0]);assert.equal(original.beerId,'');assert.equal(before.state.beers.length,0);
 let data=await listing(first.purchaseId);assert(data.draftScope);assert.equal(data.beers.length,0);
 await json(await post(input(data,'create_beer',{newBeer:{name:'',brewery:''}})),400);
 const body=input(data,'create_beer',{newBeer:{name:'合成新主档',brewery:''}}),key=randomUUID();await json(await post(body,key,supplier),401);await json(await post(body,key,staff),403);
 const created=await json(await post(body,key));assert.equal((await readStore('owner')).state.beers.length,1);assert.deepEqual((await readStore('owner')).state.purchases[0],original);assert.equal((await readStore('owner')).state.kegs.length,0);
 const createdBeer=(await readStore('owner')).state.beers[0];assert.equal(createdBeer.id,created.beerId);assert.equal(createdBeer.brewery,'待核实');assert.equal(createdBeer.abv,'');assert.equal(createdBeer.style,'待分类');
 const afterCreate=await readStore('owner');assert(await captureBackup(db,client),'Created but unlinked master and its recovery record are backup compatible');assert.equal((await json(await post(body,key))).reused,true);assert.equal((await readStore('owner')).revision,afterCreate.revision);await json(await post({...body,newBeer:{name:'另一个酒名',brewery:''}},key),409);
 data=await listing(first.purchaseId);assert.equal(data.tasks[0].createdBeerId,created.beerId);await json(await post(input(data,'create_beer',{newBeer:{name:'再次新增',brewery:''}})),409);
 const chosen=data.beers.find((beer:any)=>beer.id===created.beerId),link=input(data,'link',{beerId:chosen.id,beerSnapshotHash:chosen.hash});await json(await post({...link,confirmed:false}),400);
 await json(await post({...link,beerSnapshotHash:'obsolete'}),409);
 const supplierMaster=()=>db.collection('suppliers').findOne({_id:'synthetic-link-supplier' as any});
 assert.deepEqual((await supplierMaster())?.beerIds,[]);
 const linkKey=randomUUID();await json(await post(link,linkKey));const linked=await readStore('owner');assert.equal(linked.state.beers.length,1);assert.equal(linked.state.purchases[0].beerId,chosen.id);for(const field of ['count','liters','purchasePrice','paymentStatus','receiptIds','sourceItem'])assert.deepEqual((linked.state.purchases[0] as any)[field],(original as any)[field]);assert.equal(linked.state.kegs.length,0);
 assert.equal((await json(await post(link,linkKey))).reused,true);assert.equal((await readStore('owner')).revision,linked.revision);
 const linkedSupplier=await supplierMaster();
 assert.deepEqual(linkedSupplier?.beerIds,[chosen.id]);assert.equal(linkedSupplier?.version,2);
 const source=await db.collection('supplier_intake_submissions').findOne({_id:first.id as any});assert.equal(source?.items[0].beerId,chosen.id);assert.equal(source?.items[0].fields.beerName,'合成新主档');assert.equal((await listing(first.purchaseId)).tasks[0].beerId,chosen.id);
 // Another unlinked source chooses the same stable master explicitly; it does not create one.
 const second=await submit('其他来源名称');data=await listing(second.purchaseId);const oldBeer=data.beers[0],existing=input(data,'link',{beerId:oldBeer.id,beerSnapshotHash:oldBeer.hash});await json(await post(existing));assert.equal((await readStore('owner')).state.beers.length,1);assert.equal((await readStore('owner')).state.purchases.length,2);
 // Revision conflict, revoked permissions and unavailable candidates preserve both source and inputs.
 const third=await submit('合成冲突酒款');data=await listing(third.purchaseId);const conflict=input(data,'create_beer',{newBeer:{name:'冲突草稿名',brewery:'合成品牌'}}),snap=await readStore('owner');assert(await saveStore(snap.state,snap.revision));await json(await post(conflict),409);assert.equal((await readStore('owner')).state.beers.length,1);
 data=await listing(third.purchaseId);await db.collection('users').updateOne({_id:'beer-manager' as any},{$set:{deny:['beer.edit']}});await json(await post(input(data,'create_beer',{newBeer:{name:'无权限不得新增',brewery:''}})),403);await db.collection('users').updateOne({_id:'beer-manager' as any},{$unset:{deny:''}});
 data=await listing(third.purchaseId);const unavailable=input(data,'link',{beerId:data.beers[0].id,beerSnapshotHash:data.beers[0].hash});await db.collection('catalog_hidden_beers').insertOne({_id:data.beers[0].id,hiddenAt:new Date(),hiddenBy:'owner'});await json(await post(unavailable),409);assert.equal((await readStore('owner')).state.purchases.find(p=>p.id===third.purchaseId)?.beerId,'');assert.equal(await db.collection('kegs').countDocuments(),0);
 // Historic source rows can share legacy-item-0, but their globally unique task IDs cannot collide.
 const legacyIds:string[]=[];
 for(const name of ['历史单甲','历史单乙']){const line=await submit(name,{},true),latest=await listing(line.purchaseId),creation=input(latest,'create_beer',{newBeer:{name,brewery:'历史合成品牌'}});if(!legacyIds.length){const results=await Promise.all([post(creation),post(creation)]);assert.deepEqual(results.map(response=>response.status).sort(),[200,409]);const success=await results.find(response=>response.status===200)!.json();legacyIds.push(success.beerId);}else legacyIds.push((await json(await post(creation,randomUUID(),owner))).beerId);assert.equal(latest.tasks[0].fields.beerName,name);}
 assert.notEqual(legacyIds[0],legacyIds[1],'Same legacy source-row IDs across submissions must create separate masters');
 // v1.0.0: the source-prefilled path creates and associates in one transaction.
 await db.collection('catalog_hidden_beers').deleteMany({});
 const integrated=await submit('连贯新增准备',{ibu:'38',description:'完整来源介绍，门店可丰富',quotedPrice:'238.00'});data=await listing(integrated.purchaseId);
 const integratedBody=input(data,'create_beer',{newBeer:{name:'连贯新增准备',brewery:'合成关联品牌'},linkAfterCreate:true}),integratedKey=randomUUID(),beforeIntegrated=await readStore('owner');
 const integratedResult=await json(await post(integratedBody,integratedKey)),integratedState=await readStore('owner'),integratedBeer=integratedState.state.beers.find(beer=>beer.id===integratedResult.beerId)!;
 assert.equal(integratedBeer.ibu,'38');assert.equal(integratedBeer.abv,'5');assert.equal(integratedBeer.catalog?.['2'],'完整来源介绍，门店可丰富');assert.equal(integratedBeer.catalog?.['5'],'Synthetic Link');
 assert.equal(integratedState.state.purchases.find(p=>p.id===integrated.purchaseId)!.beerId,integratedBeer.id);assert.equal(integratedState.state.purchases.find(p=>p.id===integrated.purchaseId)!.purchasePrice,'238.00');assert.equal(integratedState.state.kegs.length,0);
 assert((await supplierMaster())?.beerIds.includes(integratedBeer.id));
 const integratedTask=(await listing(integrated.purchaseId)).tasks[0];assert.equal(integratedTask.beerId,integratedBeer.id);assert.equal(integratedTask.status,'pending');assert.equal(integratedTask.fields.quotedPrice,'238.00');
 const integratedSource=await db.collection('supplier_intake_submissions').findOne({_id:integrated.id as any});assert.equal(integratedSource!.items[0].beerId,integratedBeer.id);const root=await db.collection('supplier_library').findOne({_id:integratedSource!.items[0].libraryId});assert.equal(root!.beerId,integratedBeer.id);
 const sourceBackup=await captureBackup(db,client);assert(sourceBackup,'Merged order consent and atomically linked source-prefilled masters remain backup compatible');backupDirectory=await mkdtemp(path.join(tmpdir(),'taproom-v100-source-backup-'));const sourceBackupFile=await writeBackup(sourceBackup,backupDirectory);validateBackup(await readBackup(sourceBackupFile));
 assert.equal((await json(await post(integratedBody,integratedKey))).reused,true);assert.equal((await readStore('owner')).revision,integratedState.revision);assert.equal(integratedState.state.beers.length,beforeIntegrated.state.beers.length+1);
 // Concurrent supplier-library identity drift is checked in the actual association transaction.
 const libraryApi=await import('../lib/supplier-library');
 for(const [name,changedIdentity] of [['版本漂移',{productVersion:'2027版'}],['规格漂移',{packageSpec:'PET桶',liters:'30'}]] as const){
  const drift=await submit(name),driftSource=await db.collection('supplier_intake_submissions').findOne({_id:drift.id as any}),rootId=driftSource!.items[0].libraryId,libraryBefore=await db.collection('supplier_library').findOne({_id:rootId});
  const driftData=await listing(drift.purchaseId),driftBody=input(driftData,'create_beer',{newBeer:{name,brewery:'合成关联品牌'},linkAfterCreate:true}),beforeDrift=await readStore('owner');
  await json(await libraryApi.saveSupplierLibrary(req('/library',{id:rootId,version:libraryBefore!.version,fields:{...libraryBefore!.fields,...changedIdentity}},supplier)));
  const failure=await json(await post(driftBody),409);assert.match(failure.message,/身份、版本或规格已变化/);const afterDrift=await readStore('owner');assert.equal(afterDrift.revision,beforeDrift.revision);assert.deepEqual(afterDrift.state.beers,beforeDrift.state.beers);assert.deepEqual(afterDrift.state.purchases,beforeDrift.state.purchases);assert.equal(afterDrift.state.kegs.length,0);assert.equal((await listing(drift.purchaseId)).tasks[0].beerId,'');assert.equal((await db.collection('supplier_library').findOne({_id:rootId}))!.beerId,undefined);
  const target=driftData.beers[0];await json(await post(input(driftData,'link',{beerId:target.id,beerSnapshotHash:target.hash})),409);assert.equal((await readStore('owner')).state.purchases.find(p=>p.id===drift.purchaseId)!.beerId,'');
 }
 // Description and quotation updates do not rewrite the frozen order or prevent a legitimate link.
 const ordinary=await submit('介绍报价更新',{style:'拉格',quotedPrice:'238.00',description:'原订单来源介绍'}),ordinarySource=await db.collection('supplier_intake_submissions').findOne({_id:ordinary.id as any}),ordinaryLibraryId=ordinarySource!.items[0].libraryId,ordinaryLibrary=await db.collection('supplier_library').findOne({_id:ordinaryLibraryId});
 await json(await libraryApi.saveSupplierLibrary(req('/library',{id:ordinaryLibraryId,version:ordinaryLibrary!.version,fields:{...ordinaryLibrary!.fields,description:'供应商后续维护介绍',quotedPrice:'300.00'}},supplier)));
 const ordinaryData=await listing(ordinary.purchaseId),ordinaryCreated=await json(await post(input(ordinaryData,'create_beer',{newBeer:{name:'介绍报价更新',brewery:'合成关联品牌'},linkAfterCreate:true}))),ordinaryState=await readStore('owner'),ordinaryBeer=ordinaryState.state.beers.find(beer=>beer.id===ordinaryCreated.beerId)!;
 assert.equal(ordinaryBeer.catalog?.['2'],'原订单来源介绍');assert.equal(ordinaryState.state.purchases.find(p=>p.id===ordinary.purchaseId)!.purchasePrice,'238.00');
 const {POST:storePost}=await import('../app/api/store/route'),{imageUrl:unusedImage,...ordinaryShared}=ordinaryBeer;
 await json(await storePost(req('/api/store',{type:'beerSave',revision:ordinaryState.revision,payload:{...ordinaryShared,catalog:{...ordinaryShared.catalog,'2':'门店丰富介绍','3':'4.1'}}},manager)));
 const maintained=await db.collection('supplier_library').findOne({_id:ordinaryLibraryId});assert.equal(maintained!.fields.quotedPrice,'300.00');assert.equal(maintained!.fields.description,'供应商后续维护介绍');assert.equal((await db.collection('supplier_intake_submissions').findOne({_id:ordinary.id as any}))!.items[0].fields.quotedPrice,'238.00');assert.equal((await readStore('owner')).state.purchases.find(p=>p.id===ordinary.purchaseId)!.purchasePrice,'238.00');assert.equal((await readStore('owner')).state.kegs.length,0);
 // Saving an already-linked library entry cannot carry an old version's master into a new identity.
 async function orderFromLibrary(entry:any,label:string){const fields={...entry.fields,orderedCount:'2',quotedPrice:'300.00'},sent=await json(await intake.supplierSubmit(req('/intake',{submissionConfirmed:true,items:[{fields,materialPermissionConfirmed:false,libraryId:entry.id,libraryVersion:entry.version}],documentIds:[],documentNumber:'SYNTHETIC-'+label},supplier))),snap=await readStore('owner'),confirmed=await json(await review.reviewSupplierSubmission(req('/review',{action:'confirm_order',id:sent.receipt.receiptId,version:sent.receipt.version,revision:snap.revision,message:'按当前资料库版本核对',items:[{index:0,libraryVersion:entry.version}]},manager)));return {id:sent.receipt.receiptId,purchaseId:confirmed.purchaseIds[0]};}
 for(const [name,identityChange] of [['已关联改版本',{productVersion:'2028版'}],['已关联改规格',{packageSpec:'新PET桶',liters:'30'}]] as const){
  const old=await submit(name,{style:'拉格',quotedPrice:'238.00'}),oldData=await listing(old.purchaseId),created=await json(await post(input(oldData,'create_beer',{newBeer:{name,brewery:'合成关联品牌'},linkAfterCreate:true}))),oldSource=await db.collection('supplier_intake_submissions').findOne({_id:old.id as any}),libraryId=oldSource!.items[0].libraryId,linkedLibrary=await db.collection('supplier_library').findOne({_id:libraryId});
  assert.equal(linkedLibrary!.beerId,created.beerId);const beforeRevision=(await readStore('owner')).revision;
  const ordinarySave=await json(await libraryApi.saveSupplierLibrary(req('/library',{id:libraryId,version:linkedLibrary!.version,fields:{...linkedLibrary!.fields,beerName:'  Synthetic   Link  ',brewery:' 合成 关联品牌 ',description:'正常更新介绍',quotedPrice:'300.00'}},supplier)));
  assert.equal(ordinarySave.item.beerId,created.beerId,'Description/quote and normalized bilingual identity updates retain the stable association');assert.equal((await readStore('owner')).revision,beforeRevision);
  const sameIdentityOrder=await orderFromLibrary(ordinarySave.item,name+'同身份复购'),sameIdentityPurchase=(await readStore('owner')).state.purchases.find(p=>p.id===sameIdentityOrder.purchaseId)!;assert.equal(sameIdentityPurchase.beerId,created.beerId,'A same-identity repeat order reuses the existing master');
  const beforeChange=await readStore('owner'),oldMaster=structuredClone(beforeChange.state.beers.find(beer=>beer.id===created.beerId)),oldPurchase=structuredClone(beforeChange.state.purchases.find(p=>p.id===old.purchaseId));
  const changed=await json(await libraryApi.saveSupplierLibrary(req('/library',{id:libraryId,version:ordinarySave.item.version,fields:{...ordinarySave.item.fields,...identityChange}},supplier)));
  assert.equal(changed.item.beerId,null);assert.equal((await db.collection('supplier_library').findOne({_id:libraryId}))!.beerId,undefined);assert.deepEqual((await readStore('owner')).state.beers.find(beer=>beer.id===created.beerId),oldMaster);assert.deepEqual((await readStore('owner')).state.purchases.find(p=>p.id===old.purchaseId),oldPurchase);assert.deepEqual(await db.collection('supplier_intake_submissions').findOne({_id:old.id as any}),oldSource);
  const changedOrder=await orderFromLibrary(changed.item,name+'新版订购'),afterChange=await readStore('owner'),newPurchase=afterChange.state.purchases.find(p=>p.id===changedOrder.purchaseId)!;assert.equal(newPurchase.beerId,'','A new version/spec order must not inherit the former master');assert.equal((await listing(changedOrder.purchaseId)).tasks[0].beerId,'');assert.equal(afterChange.state.beers.length,beforeChange.state.beers.length);assert.equal(afterChange.state.kegs.length,0);assert.deepEqual(afterChange.state.beers.find(beer=>beer.id===created.beerId),oldMaster);assert.deepEqual(afterChange.state.purchases.find(p=>p.id===old.purchaseId),oldPurchase);assert.equal((await db.collection('supplier_intake_submissions').findOne({_id:old.id as any}))!.items[0].beerId,created.beerId);assert.equal((await db.collection('supplier_intake_submissions').findOne({_id:sameIdentityOrder.id as any}))!.items[0].beerId,created.beerId);
 }
 console.log('PASS R005 random DB: empty catalog ordering, draft-only creation, stable-ID explicit association, source/order/payment/inventory preservation, unknown-receipt replay, fresh-key duplicate prevention, revision/hash conflicts and permission isolation.');
}finally{await db.dropDatabase();await client.close();if(backupDirectory)await rm(backupDirectory,{recursive:true,force:true});}
