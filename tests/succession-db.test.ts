import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
process.env.MONGODB_DB='taproom_succession_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');const db=await getDb(),client=await getClient();
const auth=await import('../app/api/auth/route'),api=await import('../app/api/succession/route'),store=await import('../app/api/store/route');const {readStore}=await import('../db/store');const {createSession,passwordHash}=await import('../lib/auth');const {hashSupplierPassword}=await import('../lib/supplier-auth');
const {deliveryDay,addDeliveryDays}=await import('../lib/supplier-delivery');const shipmentDay=deliveryDay(new Date()),scheduledDay=addDeliveryDays(shipmentDay,1);
const base='http://localhost:3000',request=(path:string,input?:unknown,cookie='',key=randomUUID())=>new Request(base+path,{method:input===undefined?'GET':'POST',headers:{Origin:base,'Content-Type':'application/json','Idempotency-Key':key,Cookie:cookie},...(input===undefined?{}:{body:JSON.stringify(input)})});
const json=async(response:Response,status=200)=>{assert.equal(response.status,status,await response.clone().text());return response.json();};let owner='';const directories:string[]=[],databases:string[]=[];
try{
 await createIndexes(db);const setup=await auth.POST(request('/api/auth',{action:'setup',username:'synthetic-succession',password:'Synthetic-Succession123'}));assert.equal(setup.status,200,await setup.clone().text());owner=setup.headers.get('set-cookie')!.split(';')[0];
 const read=async(cookie=owner)=>json(await api.GET(request('/api/succession',undefined,cookie)));
 const managerAuth=await import('../lib/auth');
 await db.collection('users').insertOne({_id:'beer-manager' as any,username:'beer-manager',role:'staff',templateId:'manager',passwordHash:passwordHash('Synthetic-Manager123')});
 const managerCookie=managerAuth.cookieName+'='+await managerAuth.createSession('beer-manager');
 const change=async(type:string,payload:any,cookie=type==='beerSave'?managerCookie:owner)=>{const snap=await readStore('admin');return json(await store.POST(request('/api/store',{type,payload,revision:snap.revision},cookie)));};
 await change('beerSave',{name:'合成浑浊甲',brewery:'合成酒厂',style:'浑浊IPA',origin:'欧洲',abv:'6',tags:[]});let state=await readStore('admin'),hazy=state.state.beers.find(b=>b.name==='合成浑浊甲')!;
 const save=async(slotId:string,beerId:string,supply:any=null,extra:any={})=>{const v=await read(),row=v.rows.find((r:any)=>r.slot.id===slotId);return {action:'save',revision:v.revision,slotId,version:row.plan?.version||0,nextBeerId:beerId,expectedOn:'',liters:null,preparationDays:null,supply,confirmed:true,ruleConfirmed:true,...extra};};
 const initial=await read();assert.equal(initial.rows.length,20);assert.equal(initial.rows.filter((r:any)=>r.nextBeer).length,0);const draft=await save('C3',hazy.id),key=randomUUID();await json(await api.POST(request('/api/succession',draft,owner,key)));assert.equal((await json(await api.POST(request('/api/succession',draft,owner,key)))).reused,true);await json(await api.POST(request('/api/succession',{...draft,expectedOn:'2026-11-01'},owner,key)),409);await json(await api.POST(request('/api/succession',{...await save('C4',hazy.id),slotId:'C4'},owner,key)),409);assert.equal((await read()).rows.find((r:any)=>r.slot.id==='C4').plan,null);assert.equal(await db.collection('kegs').countDocuments(),0,'selection never creates stock');
 await change('receive',{beerId:hazy.id,count:2,liters:20,produced:'2026-01-01',expires:'2027-01-01',arrived:'2026-10-30'});state=await readStore('admin');const keg=state.state.kegs[0],supply={kind:'keg',kegId:keg.id,adoptPartial:false,reason:''};const competing=await Promise.all(['C3','C4'].map(id=>save(id,hazy.id,supply)));const race=await Promise.all(competing.map(input=>api.POST(request('/api/succession',input,owner))));assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);const plans=await db.collection('succession_plans').find({'supply.kegId':keg.id}).toArray();assert.equal(plans.length,1);const target=plans[0].slotId;
 await change('assign',{kegId:state.state.kegs[1].id,slot:target,ruleConfirmed:true});
 const protectedState=await readStore('admin');const illegal=await store.POST(request('/api/store',{type:'assign',payload:{kegId:keg.id,slot:target==='C3'?'C4':'C3',ruleConfirmed:true},revision:protectedState.revision},owner));assert.notEqual(illegal.status,200);assert.equal((await readStore('admin')).state.kegs[0].slot,target);
 const beforeMount=await read(),targetRow=beforeMount.rows.find((r:any)=>r.slot.id===target),version=targetRow.plan.version;const mounted=await change('mount',{kegId:keg.id,tap:1,scannedCode:keg.id,connectionConfirmed:true});assert.equal((await read()).rows.find((r:any)=>r.slot.id===target).plan.nextBeerId,'');assert.equal((await read()).rows.find((r:any)=>r.slot.id===target).plan.version,version+1);
 state=await readStore('admin');const binding=state.state.sessions.find(s=>s.kegId===keg.id&&!s.end)!;await change('pause',{kegId:keg.id,sessionId:binding.id,reason:'合成暂停'});await change('resume',{kegId:keg.id,sessionId:binding.id});await change('temporary',{kegId:keg.id,sessionId:binding.id,reason:'合成临时下枪',remaining:'5'});await json(await api.POST(request('/api/succession',await save(target,hazy.id),owner)));const tempVersion=(await read()).rows.find((r:any)=>r.slot.id===target).plan.version;await change('mount',{kegId:keg.id,tap:1,scannedCode:keg.id,connectionConfirmed:true});assert.equal((await read()).rows.find((r:any)=>r.slot.id===target).plan.version,tempVersion,'same-keg restore never advances plan');
 await change('receive',{beerId:'fixed-normal',count:2,liters:20,produced:'2026-01-01',expires:'2027-01-01',arrived:'2026-10-30'});state=await readStore('admin');const normal=state.state.kegs.find(k=>k.beerId==='fixed-normal')!;await json(await api.POST(request('/api/succession',await save('A1','fixed-normal',{kind:'keg',kegId:normal.id,adoptPartial:false,reason:''}),owner)));await change('mount',{kegId:normal.id,tap:2,scannedCode:normal.id,connectionConfirmed:true});let a1=(await read()).rows.find((r:any)=>r.slot.id==='A1');assert.equal(a1.plan.nextBeerId,'');assert.equal(a1.plan.supply,null);assert.equal(a1.status,'待选款');
 await db.collection('users').insertOne({_id:'staff' as any,username:'synthetic-staff',role:'staff',templateId:'staff',allow:['inventory.assign'],passwordHash:passwordHash('Synthetic-Staff123')});const {cookieName}=await import('../lib/auth');const limited=cookieName+'='+await createSession('staff');const limitedRead=await read(limited);assert.equal(limitedRead.mayAdoptPartial,true,'existing inventory.assign grant includes explicit partial adoption, without owner-only gate');assert(limitedRead.rows.every((r:any)=>r.purchases.length===0));assert(limitedRead.beers.every((b:any)=>!('catalog'in b)));await db.collection('users').updateOne({_id:'staff' as any},{$set:{deny:['inventory.assign','board.operate']}});await json(await api.POST(request('/api/succession',await save('C4',hazy.id),limited)),403);
 await change('kegEdit',{kegId:normal.id,produced:normal.produced,expires:normal.expires,arrived:'2026-10-29',reason:'合成更正真实到货'});assert.equal((await readStore('admin')).state.kegs.find(k=>k.id===normal.id)!.arrived,'2026-10-29');assert((await readStore('admin')).state.events.some(e=>e.type==='kegEdit'&&e.summary.includes('2026-10-29')));

 // Historical mount, subsequent pause and abnormal removal never consume a future plan.
 const stout=await change('beerSave',{name:'合成历史世涛',brewery:'合成酒厂',style:'世涛',origin:'中国',abv:'8',tags:[]}),stoutId=stout.result.beerId;await json(await api.POST(request('/api/succession',await save('D5',stoutId),owner)));const historicalReceipt=await change('receive',{beerId:stoutId,count:1,liters:20,produced:'2026-01-01',expires:'2027-01-01',arrived:'2026-10-29',slot:'D5'}),historicalKeg=historicalReceipt.result.ids[0],historicalAt=new Date(Date.now()-86400000).toISOString(),{dayOf}=await import('../lib/domain');const historyVersion=(await read()).rows.find((r:any)=>r.slot.id==='D5').plan.version;await change('mount',{kegId:historicalKeg,tap:4,scannedCode:historicalKeg,connectionConfirmed:true,occurredAt:historicalAt,businessDay:dayOf(historicalAt),correctionReason:'合成历史补录'});state=await readStore('admin');const historicalBinding=state.state.sessions.find(s=>s.kegId===historicalKeg&&!s.end)!;assert.equal(historicalBinding.historical,true);await change('pause',{kegId:historicalKeg,sessionId:historicalBinding.id,reason:'合成暂停'});await change('abnormal',{kegId:historicalKeg,sessionId:historicalBinding.id,reason:'合成异常下枪'});assert.equal((await read()).rows.find((r:any)=>r.slot.id==='D5').plan.version,historyVersion);

 // Same beer with another keg specification is an unexpected mount, not completion.
 await json(await api.POST(request('/api/succession',await save('D5',stoutId,null,{liters:30}),owner)));const specificationReceipt=await change('receive',{beerId:stoutId,count:1,liters:20,produced:'2026-01-01',expires:'2027-01-01',arrived:'2026-10-30',slot:'D5'}),specificationKeg=specificationReceipt.result.ids[0];await change('mount',{kegId:specificationKeg,tap:4,scannedCode:specificationKeg,connectionConfirmed:true});const specificationPlan=(await read()).rows.find((r:any)=>r.slot.id==='D5').plan;assert.equal(specificationPlan.nextBeerId,stoutId,'a 20L mount must preserve the same-beer 30L intention');assert.equal(specificationPlan.liters,30);assert.match(specificationPlan.reviewReason,/规格.*待核对/);assert.equal(specificationPlan.history.at(-1).action,'unexpected_mount');
 // Complete new facts are backed up/restored, including first estimate and its later revision.
 const supplierId='synthetic-succession-supplier';await db.collection('suppliers').insertOne({_id:supplierId as any,name:'合成恢复供应商',status:'active',version:1,beerIds:[]});await db.collection('supplier_accounts').insertOne({_id:supplierId as any,supplierId,realm:'supplier',passwordHash:hashSupplierPassword('Synthetic-Supplier123'),passwordVersion:1,version:1,disabled:false,mustChangePassword:true,createdAt:new Date(),createdBy:'admin'});
 await change('purchaseCreate',{beerId:hazy.id,supplierId,supplierName:'合成恢复供应商',supplierVersion:1,defaultSettlementTerms:'',settlementTerms:'',logistics:'reserved',count:5,liters:20,purchasePrice:'100'});state=await readStore('admin');const purchase=state.state.purchases.at(-1)!;const at=new Date().toISOString(),sid='supplier-submission-'+randomUUID(),shipmentId='supplier-shipment-'+randomUUID();
 await db.collection('supplier_intake_submissions').insertOne({_id:sid as any,realm:'supplier',supplierId,supplierNameSnapshot:'合成恢复供应商',version:1,status:'accepted',documentIds:[],documentNumber:'合成恢复原单',recognitionSnapshots:[],items:[{id:'line-a',status:'confirmed',purchaseId:purchase.id,beerId:hazy.id,fields:{beerName:hazy.name,brewery:hazy.brewery,supplierName:'合成恢复供应商',orderedCount:'5',attachments:[]},materialPermissionConfirmed:false}],idempotencyKey:randomUUID(),fingerprint:createHash('sha256').update('synthetic-succession').digest('hex'),createdAt:new Date(),updatedAt:new Date(),createdBy:supplierId,shipments:[{id:shipmentId,shippedOn:shipmentDay,items:[{itemId:'line-a',count:2,beerName:hazy.name}],carrier:'',trackingNumber:'',attachments:[],at,by:supplierId,originalEstimate:{minDays:2,maxDays:3,shippedOn:shipmentDay,at,by:supplierId},estimateRevisions:[{minDays:3,maxDays:4,shippedOn:shipmentDay,at,by:supplierId,reason:'合成更正'}]}]});
 // T03: two independently authenticated requests compete for the same pending unit.
 const secondOwnerCookie=cookieName+'='+await createSession('admin'),pendingSupply={kind:'purchase',purchaseId:purchase.id,unit:1};const pendingInputs=await Promise.all(['C3','C4'].map(slotId=>save(slotId,hazy.id,pendingSupply)));
 const pendingRace=await Promise.all(pendingInputs.map((input,index)=>api.POST(request('/api/succession',input,index===0?owner:secondOwnerCookie))));assert.deepEqual(pendingRace.map(response=>response.status).sort(),[200,409],'exactly one independently authenticated request may reserve a pending quantity');
 const pendingClaims=await db.collection('succession_plans').find({nextBeerId:hazy.id,'supply.kind':'purchase','supply.purchaseId':purchase.id,'supply.unit':1}).toArray();assert.equal(pendingClaims.length,1);const pendingWinner=pendingClaims[0].slotId,pendingLoser=pendingWinner==='C3'?'C4':'C3';
 const freshPendingRetry=await api.POST(request('/api/succession',await save(pendingLoser,hazy.id,pendingSupply),secondOwnerCookie));assert.equal(freshPendingRetry.status,409);assert.match((await freshPendingRetry.json()).message,/已保障其他销售位/,'fresh revision cannot bypass the pending-quantity claim');
 const pendingReleaseView=await read(),pendingWinnerRow=pendingReleaseView.rows.find((row:any)=>row.slot.id===pendingWinner);await json(await api.POST(request('/api/succession',{action:'cancel',revision:pendingReleaseView.revision,slotId:pendingWinner,version:pendingWinnerRow.plan.version,confirmed:true},owner)));assert.equal(await db.collection('succession_plans').countDocuments({nextBeerId:hazy.id,'supply.kind':'purchase','supply.purchaseId':purchase.id,'supply.unit':1}),0,'explicit cancellation releases only this plan claim');
 const supplySlot=target==='C3'?'C4':'C3';await json(await api.POST(request('/api/succession',await save(supplySlot,hazy.id,{kind:'purchase',purchaseId:purchase.id,unit:1,shipmentId},{expectedOn:scheduledDay,preparationDays:1}),owner)));let scheduled=(await read()).rows.find((r:any)=>r.slot.id===supplySlot);assert.equal(scheduled.timing.label,'预计赶不上');
 // A real mount from the wrong purchase must preserve the explicit supply plan.
 state=await readStore('admin');const liveHazy=state.state.sessions.find(s=>!s.end&&state.state.kegs.find(k=>k.id===s.kegId)?.beerId===hazy.id)!;await change('finish',{kegId:liveHazy.kegId,sessionId:liveHazy.id});
 const unrelated=await change('receive',{beerId:hazy.id,count:1,liters:20,produced:'2026-01-01',expires:'2027-01-01',arrived:'2026-10-30',slot:supplySlot,ruleConfirmed:true});const unrelatedKeg=unrelated.result.ids[0];await change('mount',{kegId:unrelatedKeg,tap:3,scannedCode:unrelatedKeg,connectionConfirmed:true});scheduled=(await read()).rows.find((r:any)=>r.slot.id===supplySlot);assert.equal(scheduled.plan.nextBeerId,hazy.id);assert.match(scheduled.plan.reviewReason,/待核对/);assert.equal(scheduled.plan.supply.purchaseId,purchase.id,'same beer from another purchase cannot consume plan');
 // Cancellation and plan allocation contend on the same source document.
 const logistics=await import('../lib/supplier-logistics-db');let logisticView=await json(await logistics.readInternalLogistics(request('/api/procurement/logistics?purchaseId='+purchase.id,undefined,owner)));const allocate=await save(supplySlot,hazy.id,{kind:'purchase',purchaseId:purchase.id,unit:3}),cancel={action:'decide_shortage',submissionId:sid,version:logisticView.version,revision:logisticView.revision,purchaseId:purchase.id,decision:'cancel',shortageCount:4,cancelCount:4,reason:'合成取消四桶并复核预占'};const cancellationRace=await Promise.all([api.POST(request('/api/succession',allocate,owner)),logistics.mutateInternalLogistics(request('/api/procurement/logistics',cancel,owner))]);assert.deepEqual(cancellationRace.map(r=>r.status).sort(),[200,409]);
 if(cancellationRace[1].status===409){logisticView=await json(await logistics.readInternalLogistics(request('/api/procurement/logistics?purchaseId='+purchase.id,undefined,owner)));await json(await logistics.mutateInternalLogistics(request('/api/procurement/logistics',{...cancel,version:logisticView.version,revision:logisticView.revision},owner)));}
 const canceledRow=(await read()).rows.find((r:any)=>r.slot.id===supplySlot);assert.match(canceledRow.supplyStatus,/待核对/);await json(await api.POST(request('/api/succession',await save(supplySlot,hazy.id,{kind:'purchase',purchaseId:purchase.id,unit:3}),owner)),409);

 const {backupCollections,captureBackup,writeBackup,readBackup,restoreBackup,validateBackup}=await import('../scripts/backup-store.mjs');const directory=await mkdtemp(join(tmpdir(),'succession-backup-'));directories.push(directory);const captured=await captureBackup(db,client),written=await writeBackup(captured,directory),verified=await readBackup(written),targetDb=process.env.MONGODB_DB+'_restore';databases.push(targetDb);await restoreBackup(client,verified,targetDb);const restored=client.db(targetDb);assert.equal(await restored.collection('succession_plans').countDocuments(),await db.collection('succession_plans').countDocuments());assert.deepEqual(await restored.collection('succession_plans').find({}).sort({_id:1}).toArray(),await db.collection('succession_plans').find({}).sort({_id:1}).toArray());assert.deepEqual((await restored.collection('supplier_intake_submissions').findOne({_id:sid as any}))!.shipments,(await db.collection('supplier_intake_submissions').findOne({_id:sid as any}))!.shipments);assert.equal(verified.summary.counts.succession_plans,await db.collection('succession_plans').countDocuments());assert(backupCollections.includes('succession_plans'));
 const boardApi=await import('../app/api/boards/route');
 const readBoards=async(cookie=owner)=>json(await boardApi.GET(request('/api/boards',undefined,cookie)));
 const boardPost=(body:any,key=randomUUID(),userId='admin')=>{
  const req=request('/api/succession',body,owner,key);req.headers.set('X-Board-User-Id',userId);return api.POST(req);
 };
 const board=await readBoards();
 assert.equal(board.boards.length,4);
 const sharedRows=(await read()).rows;
 const {reserves}=await import('../lib/domain');
 const boardStore=await readStore('admin');
 for(const row of board.boards.flatMap((group:any)=>group.live)){
  const succession=sharedRows.find((entry:any)=>entry.slot.id===row.slot.id);
  assert.equal(row.nextName,succession.nextBeer?.name||'');
  assert.equal(row.nextStatus,succession.status);
  assert.deepEqual(row.reserveIds,reserves(boardStore.state,row.slot.id,board.today).map(keg=>keg.id));
 }
 const a4=board.boards[0].live.find((r:any)=>r.slot.id==='A4');
 const pick={source:'board',action:'save',slotId:'A4',revision:board.revision,version:a4.plan?.version||0,nextBeerId:'fixed-normal',supply:null,expectedOn:'',liters:null,preparationDays:null,ruleConfirmed:true,confirmed:true};
 const wrongAccount=await boardPost(pick,randomUUID(),'another-owner');assert.equal(wrongAccount.status,403);
 const exact=await readStore('admin'),boardKey=randomUUID();
 await json(await boardPost({...pick,nextBeerId:'fixed-maao'}),409);
 await json(await boardPost(pick,boardKey));
 assert.equal((await json(await boardPost(pick,boardKey))).reused,true);
 await json(await boardPost(pick),409);
 const selected=await readBoards();
 const stock=selected.boards[0].stock.find((r:any)=>r.beer.id==='fixed-normal');
 assert.ok(stock.selectedBy.includes('A4'));assert.equal(selected.boards[0].live.find((r:any)=>r.slot.id==='A4').plan.supplyLinked,false);
 const limitedBoard=await readBoards(limited);assert.equal(limitedBoard.canEdit,false);assert.equal(limitedBoard.canViewPurchases,false);assert.ok(limitedBoard.boards.every((b:any)=>!b.ordered.length));
 assert.equal(limitedBoard.boards[0].live[0].nextStatus,'待选款');
 const cancelBoard={action:'cancel',source:'board',slotId:'A4',version:pick.version+1,revision:selected.revision,confirmed:true};
 await json(await boardPost(cancelBoard));
 assert.ok(!(await readBoards()).boards[0].stock.find((r:any)=>r.beer.id==='fixed-normal').selectedBy.includes('A4'));
 const afterBoard=await readStore('admin');assert.deepEqual(afterBoard.state.kegs,exact.state.kegs);assert.deepEqual(afterBoard.state.purchases,exact.state.purchases);
 // The shared status advances to ready only when this keg's own preparation is valid.
 const currentSupplier=async()=>(await db.collection('suppliers').findOne({_id:supplierId as any}))!;
 await change('purchaseCreate',{beerId:'fixed-normal',supplierId,supplierName:'合成恢复供应商',supplierVersion:(await currentSupplier()).version,logistics:'reserved',count:1,liters:20,purchasePrice:'100',defaultSettlementTerms:'',settlementTerms:''});
 const physicalPurchase=(await readStore('admin')).state.purchases.at(-1)!;
 await change('purchaseReceive',{purchaseId:physicalPurchase.id,count:1,confirmed:true});
 const readyState=(await readStore('admin')).state;
 const physicalKeg=readyState.kegs.find(keg=>keg.purchaseId===physicalPurchase.id)!;
 await json(await api.POST(request('/api/succession',await save('A1','fixed-normal',{kind:'keg',kegId:physicalKeg.id,adoptPartial:false,reason:''}),owner)));
 const {lifecycleBeerVersion,lifecyclePurchaseVersion,lifecycleSupplierVersion}=await import('../lib/lifecycle');
 const beerHash=lifecycleBeerVersion(readyState.beers.find(beer=>beer.id==='fixed-normal')!);
 const cup={id:'fixture-cup',name:'合成杯型'};
 await db.collection('catalog_cups').insertOne(cup);
 await db.collection('lifecycle_plans').insertOne({purchaseId:physicalPurchase.id,beerId:'fixed-normal',pricing:{storePrice:'20'},pricingVersion:1,
  purchaseVersion:lifecyclePurchaseVersion(physicalPurchase),supplierVersion:lifecycleSupplierVersion(await currentSupplier()),beerConfirmation:{snapshotHash:beerHash},
  poster:{pricingVersion:1,beerSnapshotHash:beerHash,assets:{}},cup:{catalogCupId:cup.id,catalogCupName:cup.name}});
 assert.equal((await readBoards()).boards[0].live[0].nextStatus,'可以接续');
 const beforeExtraOrder=await currentSupplier();
 assert(!beforeExtraOrder.beerIds.includes('fixed-chat'));
 await change('purchaseCreate',{beerId:'fixed-chat',supplierId,supplierVersion:beforeExtraOrder.version,logistics:'reserved',count:1,liters:20,purchasePrice:'100',settlementTerms:''});
 const afterExtraOrder=await currentSupplier();
 assert.equal(afterExtraOrder.version,beforeExtraOrder.version+1);
 assert(afterExtraOrder.beerIds.includes('fixed-chat'));
 assert.equal((await readBoards()).boards[0].live[0].nextStatus,'可以接续','Another confirmed supply link must preserve an unrelated ready arrangement');
 await db.collection('lifecycle_plans').updateOne({purchaseId:physicalPurchase.id},{$unset:{cup:''}});
 assert.equal((await readBoards()).boards[0].live[0].nextStatus,'待准备');
 const incomplete=(await read()).rows.find((row:any)=>row.slot.id==='A1');
 assert.equal(incomplete.status,'待准备');
 assert(incomplete.missing.includes('杯型核对'));
 // Separate position and kegs for rotation. Saving a new guarantee after sell-out
 // must not consume or invalidate it when the waiting physical keg is mounted.
 {
  const slot='A5',tap=18;
  const beer=(await change('beerSave',{name:'合成轮换专用',brewery:'合成',style:'金色艾尔',origin:'中国',abv:'5',tags:[],board:'resident'})).result.beerId;
  const [outgoing,waiting,backup]=(await change('receive',{beerId:beer,slot,ruleConfirmed:true,count:3,liters:20,arrived:'2026-10-30'})).result.ids;
  await change('mount',{kegId:outgoing,tap,connectionConfirmed:true});
  const active=(await readStore('admin')).state.sessions.find(session=>session.kegId===outgoing&&!session.end)!;
  await change('finish',{kegId:outgoing,sessionId:active.id});
  const sold=(await readStore('admin')).state;
  assert.equal(sold.sessions.find(session=>session.id===active.id)?.successorKegId,waiting);
  assert.equal(sold.kegs.find(keg=>keg.id===waiting)?.status,'ready');
  await json(await api.POST(request('/api/succession',await save(slot,beer,{kind:'keg',kegId:backup,adoptPartial:false,reason:''}),owner)));
  const nextPlan=(await read()).rows.find((r:any)=>r.slot.id===slot).plan;
  await change('mount',{kegId:waiting,tap,connectionConfirmed:true});
  const preserved=(await read()).rows.find((r:any)=>r.slot.id===slot).plan;
  assert.equal(preserved.version,nextPlan.version);
  assert.equal(preserved.supply.kegId,backup);
  assert.equal(preserved.reviewReason,'');
 }
 console.log('PASS random isolated DB: plan idempotency/content conflict, concurrent physical/pending-unit protection across two sessions, fresh-retry rejection, explicit release and assign bypass rollback, real mount once, fixed reset, pause/temporary same-keg nonadvance, permission revocation/redaction, actual-arrival correction history, explicit batch timing, full stream backup/restore plans + supply + history + original/revised estimates');
}finally{for(const name of databases)await client.db(name).dropDatabase();await db.dropDatabase();await client.close();for(const path of directories)await rm(path,{recursive:true,force:true});}
