import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Collection,type Db,type Document} from 'mongodb';
import {boardMoveInput} from '../lib/board-swap-input';
import type {BoardLiveRow,BoardOverview} from '../lib/board-overview';
import {initial,command} from '../lib/domain';

const uri=new URL(process.env.MONGODB_URI||'');
assert(['127.0.0.1','localhost','[::1]'].includes(uri.hostname),'require isolated loopback MongoDB');
const name='taproom_swap_test_'+randomUUID().replaceAll('-','');
process.env.MONGODB_DB=name;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {readStore,saveStore}=await import('../db/store');
const {createSession,passwordHash,cookieName}=await import('../lib/auth');
const board=await import('../app/api/boards/route');
const succession=await import('../app/api/succession/route');
const store=await import('../app/api/store/route');
const db:Db=await getDb(),client=await getClient();
assert.equal(db.databaseName,name);
const cookies:Record<string,string>={},origin='http://localhost:3000';
const req=(path:string,body?:unknown,who='admin',key=randomUUID())=>new Request(origin+path,{
  method:body===undefined?'GET':'POST',
  headers:{Origin:origin,Host:'localhost:3000',Cookie:cookies[who]||'','Content-Type':'application/json',
    'Idempotency-Key':key,'X-Board-User-Id':who},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),
});
async function json(response:Response,status=200){
  assert.equal(response.status,status,await response.clone().text());
  return response.json();
}
const read=async(who='admin')=>json(await board.GET(req('/api/boards',undefined,who)));
const row=(view:BoardOverview,id:string):BoardLiveRow=>view.boards.flatMap(board=>board.live).find(r=>r.slot.id===id)!;
const input=(view:BoardOverview&{revision:number},a:string,b:string)=>
  boardMoveInput(view.revision,view.boards.flatMap(board=>board.live),row(view,a),row(view,b));
const swap=(body:unknown,who='admin',key=randomUUID())=>board.POST(req('/api/boards',body,who,key));
const planDocs=()=>db.collection('succession_plans').find({}).sort({_id:1}).toArray();
const records=async()=>({store:await readStore('admin'),plans:await planDocs(),audit:await db.collection('permission_audit').countDocuments()});
const at=new Date().toISOString(),actor={id:'admin',name:'合成管理员'};
const folder=await mkdtemp(join(tmpdir(),'board-swap-'));
const backupName=name+'_restore';
async function verifyBackup(){
  const {captureBackup,writeBackup,readBackup,restoreBackup}=await import('../scripts/backup-store.mjs');
  const copy=await readBackup(await writeBackup(await captureBackup(db,client),folder));
  await restoreBackup(client,copy,backupName);
  const restored=client.db(backupName);
  for(const collection of ['store_meta','kegs','tap_sessions','succession_plans','keg_events','idempotency_requests']){
    const all=(store:typeof db)=>store.collection(collection).find({}).sort({_id:1}).toArray();
    assert.deepEqual(await all(restored),await all(db),collection);
  }
}
try{
  await createIndexes(db);
  assert((await db.admin().command({hello:1})).setName);
  let s=initial(actor.id,at);
  s.beers.push({...s.beers[0],id:'insert-three',name:'青柠小麦',style:'小麦啤酒'},
    {...s.beers[0],id:'insert-four',name:'麦田日落',style:'琥珀艾尔'});
  await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',businessDay:s.businessDay,closedDays:[],nextKeg:1,revision:0});
  await db.collection('beers').insertMany(s.beers.map((b,order)=>({...b,_id:b.id as any,order})));
  for(const id of ['admin','staff','developer','viewer']){
    await db.collection('users').insertOne({_id:id as any,username:id,role:id==='admin'?'admin':'staff',
      templateId:id==='viewer'?'readonly':'staff',...(id==='developer'?{accountType:'developer'}:{}),
      ...(id==='viewer'?{allow:['inventory.view','beer.view']}:{}),
      passwordHash:passwordHash(randomUUID()),passwordVersion:0,permissionVersion:0});
    cookies[id]=cookieName+'='+await createSession(id);
  }
  const seed=(type:string,payload:object)=>{s=command(s,type,payload,actor,at).state;};
  const receive=(beerId:string,count:number,slot='')=>seed('receive',{beerId,count,liters:20,expires:'2099-01-01',slot});
  receive('fixed-normal',1,'A1');
  receive('fixed-chat',1,'A2');
  receive('fixed-east',2);
  receive('fixed-chat',2);
  receive('fixed-maao',2,'B2');
  receive('insert-three',2,'A3');
  receive('insert-four',2,'A4');
  seed('mount',{kegId:'K-000001',tap:11,connectionConfirmed:true});
  seed('mount',{kegId:'K-000002',tap:7,connectionConfirmed:true});
  seed('mount',{kegId:'K-000007',tap:2,connectionConfirmed:true});
  seed('mount',{kegId:'K-000009',tap:15,connectionConfirmed:true});
  seed('mount',{kegId:'K-000011',tap:18,connectionConfirmed:true});
  seed('pause',{kegId:'K-000002',sessionId:s.sessions[1].id,reason:'合成暂停'});
  await db.collection('suppliers').insertOne({_id:'pair-supplier' as any,name:'合成供应商',status:'active',version:1,beerIds:['fixed-normal']});
  seed('purchaseCreate',{beerId:'fixed-normal',supplierId:'pair-supplier',supplierName:'合成供应商',supplierVersion:1,
    defaultSettlementTerms:'',settlementTerms:'',logistics:'reserved',count:2,liters:20,purchasePrice:'100'});
  assert(await saveStore(s,0));
  async function choose(slotId:string,nextBeerId:string,supply:object|null=null){
    const view=await read();
    const data={slotId,nextBeerId,revision:view.revision,version:row(view,slotId).plan?.version??0,
      action:'save',expectedOn:'',liters:null,preparationDays:null,confirmed:true,supply,
      ...(supply?{}:{source:'board'})};
    return json(await succession.POST(req('/api/succession',data)));
  }
  await choose('A1','fixed-east',{kind:'keg',kegId:'K-000003',adoptPartial:false,reason:''});
  await choose('A2','fixed-chat');
  await choose('A4','insert-four',{kind:'keg',kegId:'K-000012',adoptPartial:false,reason:''});
  await choose('D3','fixed-normal',{kind:'purchase',purchaseId:s.purchases[0].id,unit:1});
  const original=await read(),before=await records();
  assert.equal(row(original,'A1').reserve?.kegId,'K-000003');
  assert.equal(row(original,'A2').reserve?.kegId,'K-000005');
  assert.equal(row(original,'A3').reserve?.kegId,'K-000010');
  assert.equal(row(original,'A4').reserve?.kegId,'K-000012');
  assert.equal(row(original,'B2').reserve?.kegId,'K-000008');
  const body=input(original,'A1','A2'),key=randomUUID();
  assert.equal((await read('viewer')).canSwapSlots,false);
  assert.equal((await read('developer')).canSwapSlots,true);
  assert.equal(row(await read('staff'),'A1').swapBlocked,true);
  await json(await swap(body,'viewer'),403);
  await json(await swap(body,'staff'),403);
  await json(await swap(body,'unknown'),401);
  const mismatch=req('/api/boards',body);mismatch.headers.set('X-Board-User-Id','staff');
  await json(await board.POST(mismatch),403);
  const foreign=req('/api/boards',body);foreign.headers.set('Origin','https://other.invalid');
  await json(await board.POST(foreign),403);
  const across=input(original,'A1','B2');
  await json(await swap({...across,action:'insert'}),400);
  await json(await swap({...across,between:[body.to]}),400);
  await json(await swap({...across,to:{...across.to,version:7}}),409);
  await json(await swap(across,'staff'),403);
  await json(await swap(input(original,'B2','A1'),'staff'),403);
  await json(await swap({...across,padding:'x'.repeat(4096)}),413);
  await json(await swap(input(original,'A2','A2')),400);
  await json(await swap({...body,from:{...body.from,reserveId:'stale'}}),409);
  await json(await swap({...body,revision:body.revision-1}),409);
  const full=input(original,'A1','A4');
  await json(await swap({action:'swap',revision:full.revision,from:full.from,to:full.to}),409);
  await json(await swap({...full,between:[]}),400);
  await json(await swap({...full,between:full.between.slice().reverse()}),400);
  await json(await swap({...full,between:[{...full.between[0],reserveId:'stale'},full.between[1]]}),409);
  const staff=await read('staff');
  for(const slot of ['A2','A3','A5'])assert(!row(staff,slot).swapBlocked);
  assert(row(staff,'A4').swapBlocked);
  await json(await swap(input(staff,'A2','A5'),'staff'),403);
  const insert=Collection.prototype.insertOne;
  (Collection.prototype as any).insertOne=async function(this:Collection,doc:any,options:any){
    if(this.collectionName==='permission_audit'&&doc.action==='board.move')throw Error('synthetic failure after all position writes');
    return insert.call(this,doc,options);
  };
  try{await json(await swap(full,'developer',key),503);await json(await swap(across,'developer',key),503);}finally{Collection.prototype.insertOne=insert;}
  assert.deepEqual(await records(),before,'no partial assignment, plan, action or replay after rollback');
  const findOne=Collection.prototype.findOne;
  (Collection.prototype as any).findOne=async function(this:Collection,filter:any,options:any){
    const found=await findOne.call(this,filter,options) as Document|null;
    return this.collectionName==='users'&&options?.session&&filter._id==='staff'?{...found,deny:['board.operate']}:found;
  };
  try{await json(await swap(input(original,'B2','B1'),'staff'),403);}finally{Collection.prototype.findOne=findOne;}
  assert.deepEqual(await records(),before,'permission revoked during commit');
  console.log('PASS scoped permissions, identity, stale facts, same-slot and invalid cross-board rejection and transaction rollback');
  const first=await json(await swap(body,'developer',key));
  assert.equal(first.revision,body.revision+1);
  assert.equal((await json(await swap(body,'developer',key))).reused,true);
  await json(await swap(input(original,'A1','A3'),'developer',key),409);
  const after=await records(),reopened=await read(),old=before.store.state,now=after.store.state;
  assert.equal(after.audit,before.audit+1);
  assert.equal(now.processed.length,old.processed.length+1);
  assert.equal(after.store.revision,before.store.revision+1);
  assert.deepEqual(now.events.slice(0,-1),old.events);
  assert.equal(now.events.at(-1)?.type,'boardSlotMove');
  assert.equal(now.events.at(-1)?.actorId,'developer');
  const dest=(id:string)=>id==='A1'?'A2':id==='A2'?'A1':id;
  assert.deepEqual(now.sessions,old.sessions.map(entry=>({...entry,slot:dest(entry.slot)})));
  assert.deepEqual(now.kegs,old.kegs.map(keg=>({...keg,slot:dest(keg.slot)})));
  assert.deepEqual(now.purchases,old.purchases);
  assert.deepEqual(now.beers,old.beers);
  for(const prev of before.plans){
    const slotId=dest(prev.slotId);
    assert.deepEqual(after.plans.find(p=>p.slotId===slotId),{...prev,slotId,_id:slotId});
  }
  for(const board of (original as BoardOverview).boards)for(const item of board.live){
    const to=dest(item.slot.id),actual=row(reopened,to);
    assert.deepEqual(actual,{...item,slot:actual.slot,current:item.current?{...item.current,slot:to}:null});
  }
  const stock=reopened.boards.flatMap((b:any)=>b.stock);
  assert.deepEqual(stock.find((b:any)=>b.beer.id==='fixed-east').selectedBy,['A2']);
  const linked=await json(await succession.GET(req('/api/succession')));
  assert.equal(linked.rows.find((r:any)=>r.slot.id==='A2').plan.supply.kegId,'K-000003');
  const active=await db.collection('tap_sessions').find({active:true}).sort({tap:1}).toArray();
  assert.deepEqual(active.map(x=>[x.tap,x.slot,x.kegId,x.paused]),[[2,'B2','K-000007',false],[7,'A1','K-000002',true],[11,'A2','K-000001',false],
    [15,'A3','K-000009',false],[18,'A4','K-000011',false]]);
  console.log('PASS A1↔A2 active sessions, fixed taps, paused status, stock links, selected and linked reserve ids, 20 rows, exactly one receipt and audit');
  const longMove=input(reopened,'A1','A4'),requestId=randomUUID();
  const apply=()=>swap(longMove,'developer',requestId);
  assert.equal((await json(await apply())).revision,reopened.revision+1);
  assert.equal((await json(await apply())).reused,true);
  const moved=await records(),shifted=await read();
  assert.equal(moved.audit,after.audit+1);
  assert.equal(moved.store.revision,after.store.revision+1);
  assert.equal(moved.store.state.processed.length,now.processed.length+1);
  assert.deepEqual(moved.store.state.events.slice(0,-1),now.events);
  const route:Record<string,string>={A1:'A4',A2:'A1',A3:'A2',A4:'A3'};
  const target=(id:string)=>route[id]??id;
  assert.deepEqual(moved.store.state.sessions,now.sessions.map(session=>({...session,slot:target(session.slot)})));
  assert.deepEqual(moved.store.state.kegs,now.kegs.map(keg=>({...keg,slot:target(keg.slot)})));
  assert.deepEqual(moved.store.state.purchases,now.purchases);
  assert.deepEqual(moved.store.state.beers,now.beers);
  assert.equal(moved.plans.length,after.plans.length);
  for(const plan of after.plans){
    const slotId=target(plan.slotId);
    assert.deepEqual(moved.plans.find(p=>p.slotId===slotId),{...plan,_id:slotId,slotId});
  }
  for(const b of (reopened as BoardOverview).boards)for(const prior of b.live){
    const slot=target(prior.slot.id),next=row(shifted,slot);
    assert.deepEqual(next,{...prior,slot:next.slot,current:prior.current?{...prior.current,slot}:null});
  }
  assert.deepEqual(['A1','A2','A3','A4'].map(id=>[row(shifted,id).current?.kegId,row(shifted,id).reserve?.kegId]),[
    ['K-000001','K-000003'],['K-000009','K-000010'],['K-000011','K-000012'],['K-000002','K-000005']]);
  const nextPlans=await json(await succession.GET(req('/api/succession')));
  assert.equal(nextPlans.rows.find((r:any)=>r.slot.id==='A1').plan.supply.kegId,'K-000003');
  assert.deepEqual(shifted.boards.flatMap((b:any)=>b.stock).find((b:any)=>b.beer.id==='fixed-east').selectedBy,['A1']);
  await json(await swap(input(shifted,'A4','A1'),'developer'));
  const restored=await read(),undo=await records();
  assert.deepEqual(restored.boards,reopened.boards);
  assert.deepEqual(undo.store.state.sessions,now.sessions);
  assert.deepEqual(undo.store.state.kegs,now.kegs);
  assert.deepEqual(undo.plans,after.plans);
  assert.deepEqual(undo.store.state.boardSlotOrder,now.boardSlotOrder);
  console.log('PASS A1→A4→A1 insertion, four main/reserve pairs, all 20 rows, linked plans, stock, kegs, active taps, once-only receipt and audit');
  const crossKey=randomUUID(),cross=input(restored,'A2','B2');
  const result=await json(await swap(cross,'developer',crossKey));
  assert.equal(result.revision,restored.revision+1);
  assert.match(result.message,/A2 ↔ B2.*互换/);
  assert.equal((await json(await swap(cross,'developer',crossKey))).reused,true);
  const crossView=await read(),saved=await records();
  assert.equal(saved.audit,undo.audit+1);
  assert.equal(saved.store.state.events.length,undo.store.state.events.length+1);
  assert.deepEqual(saved.store.state.purchases,undo.store.state.purchases);
  assert.deepEqual(saved.store.state.beers,undo.store.state.beers);
  const crossRoute:Record<string,string>={A2:'B2',B2:'A2'};
  for(const board of (restored as BoardOverview).boards)for(const prev of board.live){
    const slot=crossRoute[prev.slot.id]??prev.slot.id,next=row(crossView,slot);
    assert.deepEqual(next,{...prev,slot:next.slot,current:prev.current?{...prev.current,slot}:null});
  }
  assert.equal(row(crossView,'B2').current?.tap,11);
  assert.equal(saved.plans.find(p=>p.slotId==='B2')?.supply.kegId,'K-000003');
  assert.equal(saved.store.state.kegs.find(k=>k.id==='K-000003')?.slot,'B2');
  assert.equal(row(crossView,'A2').current?.tap,2);
  assert.equal(row(crossView,'A2').reserve?.kegId,'K-000008');
  assert.equal(row(crossView,'B1').current,null);
  await json(await swap(input(crossView,'B2','A2')));
  const back=await records();
  assert.deepEqual(back.plans,undo.plans);
  assert.deepEqual(back.store.state.kegs,undo.store.state.kegs);
  assert.deepEqual(back.store.state.sessions,undo.store.state.sessions);
  assert.deepEqual(back.store.state.boardSlotOrder,undo.store.state.boardSlotOrder);
  assert.deepEqual((await read()).boards,restored.boards);
  const latest=await read();
  await json(await swap(input(latest,'A1','D5')));
  const distant=await read();
  assert.equal(row(distant,'D5').current?.tap,7);
  assert.equal(row(distant,'D5').current?.paused,true);
  assert.equal(row(distant,'D5').reserve?.kegId,'K-000005');
  assert.equal(row(distant,'A1').current,null);
  assert.equal(row(distant,'A1').reserve,null);
  assert.equal(row(distant,'D3').plan?.supplyLinked,true);
  await json(await swap(input(distant,'D5','A1')));
  const roundTrip=await read();
  assert.deepEqual(roundTrip.boards,restored.boards);
  console.log('PASS A2↔B2, A1↔D5 cross-board exchanges, all 20 slots, linked stock, plans, taps, one receipt, undo');
  // A4 is restricted to managers. It is not part of A3 ↔ B2.
  await json(await swap(input(roundTrip,'A3','B2'),'staff'));
  const exchanged=await read();
  assert.equal(row(exchanged,'A3').current?.kegId,'K-000007');
  assert.deepEqual(row(exchanged,'A4'),row(roundTrip,'A4'));
  await json(await swap(input(exchanged,'B2','A3'),'staff'));
  const previous=await read();
  assert.deepEqual(previous.boards,roundTrip.boards);
  const racing=input(previous,'B2','B1');
  const results=await Promise.all([swap(racing,'staff'),swap(input(previous,'B2','C2'),'staff')]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const winner=results[0].ok?'B1':'C2';
  const relocated=await read();
  assert.equal(row(relocated,winner).reserve?.kegId,'K-000008');
  assert.equal(row(relocated,'B2').current,null);
  await json(await swap(input(relocated,winner,'B2'),'staff'));
  await json(await swap(input(await read(),'D3','D4')));
  const purchasePlan=(await planDocs()).find(p=>p.slotId==='D4');
  assert.equal(purchasePlan!.supply.purchaseId,s.purchases[0].id);
  assert.equal(purchasePlan!.supply.unit,1);
  assert.equal((await planDocs()).some(p=>p.slotId==='D3'),false);
  assert.deepEqual((await readStore('admin')).state.purchases,old.purchases);
  console.log('PASS concurrent drops commit only one move, automatic reserve moves to empty slot, purchase unit rekeyed without changing the order');
  if(process.env.BOARD_SWAP_UI==='1'){
    const {checkSwapUI}=await import('./board-slot-swap-ui.test.mjs');
    await checkSwapUI({cookies,read,records});
  }
  await json(await swap(input(await read(),'A2','C2')));
  const ready=await read();
  const position=row(ready,'C2');
  assert.equal(position.current?.kegId,'K-000001');
  const mount=req('/api/store',{type:'boardReserveMount',revision:ready.revision,payload:{
    boardSlot:'C2',sessionId:position.current!.id,kegId:position.reserve!.kegId,boardWaitingId:'',tap:11,
    soldOutConfirmed:true,connectionConfirmed:true,assignForBoard:true,ruleConfirmed:true}});
  await json(await store.POST(mount));
  const mounted=await read();
  assert.equal(row(mounted,'C2').current?.kegId,'K-000003');
  assert.equal(row(mounted,'C2').current?.tap,11);
  assert.equal(row(mounted,'C2').plan?.nextBeerId,'');
  assert.equal(row(mounted,'A1').reserve?.kegId,'K-000005');
  await json(await swap(input(mounted,'C2','A3')));
  const state=(await readStore('admin')).state;
  assert.equal(state.sessions.find(r=>r.kegId==='K-000001')?.slot,'C2');
  assert.equal(state.sessions.find(r=>r.kegId==='K-000003')?.slot,'A3');
  await verifyBackup();
  console.log('PASS follow-up reserve mount at C2 after cross-board move, original tap 11, correct plan consumed, immutable closed session, backup and restore round-trip');
}finally{
  await db.dropDatabase();
  await client.db(backupName).dropDatabase();
  await client.close();
  await rm(folder,{recursive:true,force:true});
}
