import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
process.env.MONGODB_DB='taproom_unarranged_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes,migrateUnarrangedSlotIndex}=await import('../scripts/mongo.mjs');
const db=await getDb(),client=await getClient();
const auth=await import('../app/api/auth/route'),store=await import('../app/api/store/route'),succession=await import('../app/api/succession/route');
const {readStore}=await import('../db/store');
const base='http://localhost:3000',request=(path:string,input?:unknown,cookie='',key=randomUUID())=>new Request(base+path,{method:input===undefined?'GET':'POST',headers:{Origin:base,'Content-Type':'application/json','Idempotency-Key':key,Cookie:cookie},...(input===undefined?{}:{body:JSON.stringify(input)})});
const json=async(response:Response,status=200)=>{assert.equal(response.status,status,await response.clone().text());return response.json();};
try{
 await createIndexes(db);
 // Exercise migration from the old constraint, not just new-database installation.
 await db.collection('tap_sessions').dropIndex('active_unique_assigned_slot');
 await db.collection('tap_sessions').createIndex({slot:1},{unique:true,partialFilterExpression:{active:true},name:'active_unique_slot'});
 await migrateUnarrangedSlotIndex(db);await migrateUnarrangedSlotIndex(db);
 const indexes=await db.collection('tap_sessions').listIndexes().toArray();assert.equal(indexes.some((row:any)=>row.name==='active_unique_slot'),false);assert.deepEqual(indexes.find((row:any)=>row.name==='active_unique_assigned_slot')!.partialFilterExpression,{active:true,slot:{$gt:''}});
 const setup=await auth.POST(request('/api/auth',{action:'setup',username:'synthetic-unarranged',password:'Synthetic-Unarranged123'}));await json(setup);const cookie=setup.headers.get('set-cookie')!.split(';')[0];
 const {cookieName,createSession}=await import('../lib/auth');
 await db.collection('users').insertOne({_id:'beer-manager' as any,username:'beer-manager',role:'staff',templateId:'manager'});
 const managerCookie=cookieName+'='+await createSession('beer-manager');
 const change=async(type:string,payload:any,status=200,key=randomUUID(),revision?:number)=>json(await store.POST(request('/api/store',{type,payload,revision:revision??(await readStore('admin')).revision},type==='beerSave'?managerCookie:cookie,key)),status);
 await change('receive',{beerId:'fixed-normal',count:2,liters:20,expires:'2099-01-01'});await change('receive',{beerId:'fixed-chat',count:1,liters:20,expires:'2099-01-01'});
 const revision=(await readStore('admin')).revision,key=randomUUID(),payload={kegId:'K-000001',scannedCode:'K-000001',connectionConfirmed:true};await change('mount',payload,200,key,revision);await change('mount',payload,200,key,revision);
 await change('mount',{kegId:'K-000003',tap:9,scannedCode:'K-000003',connectionConfirmed:true});let snap=await readStore('admin');assert.equal(snap.state.sessions.length,2);assert(snap.state.sessions.every(row=>row.slot===''));assert.equal(await db.collection('tap_sessions').countDocuments({active:true,slot:''}),2);
 const first=snap.state.sessions[0],firstAt=snap.state.kegs[0].firstAt;await change('assign',{kegId:'K-000001',slot:'A1'});snap=await readStore('admin');assert.equal(snap.state.sessions[0].id,first.id);assert(first.tap >= 1 && first.tap <= 20);assert.equal(snap.state.sessions[0].tap,first.tap);assert.equal(snap.state.sessions[0].slot,'A1');assert.equal(snap.state.kegs[0].firstAt,firstAt);assert.equal(snap.state.events.filter(row=>row.type==='mount'&&row.kegId==='K-000001').length,1);
 // Assigned-slot uniqueness is still enforced directly by the database, including paused rows.
 await assert.rejects(()=>db.collection('tap_sessions').insertOne({_id:'collision' as any,id:'collision',active:true,slot:'A1',tap:10,kegId:'fake',beerId:'fake',paused:true}),/E11000/);
 await change('mount',{kegId:'K-000002',tap:10,scannedCode:'K-000002',connectionConfirmed:true},400);
 const chatFirstAt=snap.state.kegs.find(row=>row.id==='K-000003')!.firstAt;await change('temporary',{kegId:'K-000003',sessionId:snap.state.sessions[1].id,reason:'测试清洁'});await change('mount',{kegId:'K-000003',tap:9,scannedCode:'K-000003',connectionConfirmed:true});snap=await readStore('admin');assert.equal(snap.state.kegs.find(row=>row.id==='K-000003')!.firstAt,chatFirstAt);assert.equal(snap.state.sessions.filter(row=>row.kegId==='K-000003').length,2);
 // A saved plan changes the shared revision, so an older physical preview cannot write.
 const queue=await json(await succession.GET(request('/api/succession',undefined,cookie))),row=queue.rows.find((row:any)=>row.slot.id==='A2'),oldRevision=snap.revision;
 await json(await succession.POST(request('/api/succession',{action:'save',revision:queue.revision,slotId:'A2',version:row.plan?.version||0,nextBeerId:'fixed-chat',expectedOn:'',liters:20,preparationDays:null,supply:null,confirmed:true,ruleConfirmed:true},cookie)));
 await change('pause',{kegId:'K-000001',sessionId:first.id,reason:'旧预览'},409,randomUUID(),oldRevision);
 // The direct board action assigns a free keg and mounts it atomically.
 const newKeg=(await change('receive',{beerId:'fixed-east',count:1,liters:20,expires:'2099-01-01'})).result.ids[0];
 const direct={kegId:newKeg,tap:13,boardSlot:'A3',boardWaitingId:'',assignForBoard:true,connectionConfirmed:true};
 const directRevision=(await readStore('admin')).revision;
 await change('mount',{...direct,connectionConfirmed:false},400);
 assert.equal((await readStore('admin')).revision,directRevision);
 assert.equal((await readStore('admin')).state.kegs.find(k=>k.id===newKeg)?.slot,'');
 const directKey=randomUUID();
 const {me}=await json(await store.GET(request('/api/store',undefined,cookie)));
 const boardMount=(boardUserId:string)=>{
  const r=request('/api/store',{type:'mount',payload:direct,revision:directRevision},cookie,directKey);
  r.headers.set('X-Board-User-Id',boardUserId);
  return store.POST(r);
 };
 const beforeRejected=await readStore('admin');
 const previousUserId=randomUUID();
 const rejected=await json(await boardMount(previousUserId),403);
 assert.equal(rejected.executionStatus,'rejected');
 assert.match(rejected.message,/账号已变化/);
 assert.deepEqual(await readStore('admin'),beforeRejected,'A changed account cannot write inventory, binding, revision or idempotency state');
 await json(await boardMount(me.id));
 await json(await boardMount(me.id));
 await json(await boardMount(previousUserId),403);
 const completed=await readStore('admin');
 assert.equal(completed.revision,directRevision+1);
 assert.equal(completed.state.kegs.find(k=>k.id===newKeg)?.slot,'A3');
 assert.deepEqual(completed.state.sessions.filter(row=>row.kegId===newKeg).map(row=>[row.tap,row.slot,row.end]),[[13,'A3',null]]);
 // Select the physical reserve displayed by the board, independent of the waiting keg.
 const boards=await import('../app/api/boards/route');
 async function readPosition(slotId:string){
  const overview=await json(await boards.GET(request('/api/boards',undefined,cookie)));
  return overview.boards.flatMap((board:any)=>board.live).find((row:any)=>row.slot.id===slotId);
 }
 async function useReserve(payload:Record<string,unknown>,rev:number,id=randomUUID()){
  const req=request('/api/store',{type:'boardReserveMount',payload,revision:rev},cookie,id);
  req.headers.set('X-Board-User-Id',me.id);
  return store.POST(req);
 }
 async function mustRejectReserve(payload:Record<string,unknown>,rev:number){
  const before=await readStore('admin');
  const response=await useReserve(payload,rev);
  assert([400,409].includes(response.status),await response.clone().text());
  assert.equal((await response.json()).executionStatus,'rejected');
  assert.deepEqual(await readStore('admin'),before,'A rejected reserve action cannot finish the current keg or change inventory');
 }
 await change('receive',{beerId:'fixed-normal',count:2,liters:20,expires:'2099-01-01'});
 const activePosition=await readPosition('A1'),swapRevision=(await readStore('admin')).revision,swapKey=randomUUID();
 const swap={boardSlot:'A1',kegId:activePosition.reserve.kegId,sessionId:activePosition.current.id,
  boardWaitingId:'',tap:activePosition.current.tap,soldOutConfirmed:true,connectionConfirmed:true,assignForBoard:true,ruleConfirmed:true};
 await mustRejectReserve({...swap,soldOutConfirmed:false},swapRevision);
 await mustRejectReserve({...swap,sessionId:'obsolete-session'},swapRevision);
 await mustRejectReserve({...swap,tap:20},swapRevision);
 await mustRejectReserve({...swap,scannedCode:'another-physical-keg'},swapRevision);
 await json(await useReserve(swap,swapRevision,swapKey));
 await json(await useReserve(swap,swapRevision,swapKey));
 const switched=await readStore('admin');
 const active=switched.state.sessions.filter(session=>session.slot==='A1'&&!session.end);
 assert.equal(switched.revision,swapRevision+1);
 assert.equal(activePosition.current.tap,null,'Internal capacity keys are not physical numbers');
 assert.deepEqual(active.map(s=>[s.kegId,s.tap,s.tapSource]),[[swap.kegId,first.tap,'automatic']]);
 assert.equal((await readPosition('A1')).current.tap,null);
 assert.equal(switched.state.sessions.find(s=>s.id===swap.sessionId)?.endKind,'finish');
 assert.equal(switched.state.kegs.find(keg=>keg.id===activePosition.current.kegId)?.status,'empty');
 assert.equal(switched.state.sessions.filter(s=>s.kegId===swap.kegId).length,1);
 await mustRejectReserve(swap,switched.revision);
 await change('finish',{kegId:swap.kegId,sessionId:active[0].id});
 const waitingPosition=await readPosition('A1');
 assert(waitingPosition.waiting && waitingPosition.reserve && !waitingPosition.current);
 assert.notEqual(waitingPosition.waiting.kegId,waitingPosition.reserve.kegId);
 const afterSale=(await readStore('admin')).revision;
 const focused={boardSlot:'A1',kegId:waitingPosition.reserve.kegId,sessionId:'',
  boardWaitingId:waitingPosition.waiting.kegId,tap:12,connectionConfirmed:true,assignForBoard:true,ruleConfirmed:true};
 await mustRejectReserve({...focused,boardWaitingId:''},afterSale);
 await mustRejectReserve({...focused,kegId:waitingPosition.waiting.kegId},afterSale);
 await json(await useReserve(focused,afterSale));
 const afterWaiting=await readStore('admin');
 assert.equal(afterWaiting.revision,afterSale+1);
 assert.deepEqual(afterWaiting.state.sessions.filter(s=>s.slot==='A1'&&!s.end).map(s=>[s.kegId,s.tap]),[[focused.kegId,12]]);
 const oldWaiting=waitingPosition.waiting.kegId;
 assert.equal(afterWaiting.state.kegs.find(k=>k.id===oldWaiting)?.status,'ready');
 assert.equal(afterWaiting.state.sessions.filter(s=>s.kegId===oldWaiting).length,0);
 const nowCurrent=await readPosition('A1');
 const invalidated={...swap,kegId:nowCurrent.reserve.kegId,sessionId:nowCurrent.current.id,tap:nowCurrent.current.tap};
 await change('kegEdit',{kegId:invalidated.kegId,produced:'2000-01-01',arrived:'2000-01-02',expires:'2000-01-03',reason:'合成过期核对'});
 await mustRejectReserve(invalidated,afterWaiting.revision);
 await mustRejectReserve(invalidated,(await readStore('admin')).revision);
 // The public board may select same-board stock regardless of an old style/tag rule.
 async function receiveSpecial(name:string,tags:string[]){
  const master=await change('beerSave',{name,style:'其他',origin:'中国',brewery:'验收酒厂',board:'special',tags,abv:'5'});
  const id=master.state.beers.find((beer:any)=>beer.name===name).id;
  const received=await change('receive',{beerId:id,count:1,liters:20,expires:'2099-01-01'});
  return {id,kegId:received.result.ids[0] as string};
 }
 const untagged=await receiveSpecial('合成无果泥标签 20L',[]);
 const claimed=await receiveSpecial('合成其他位已占 20L',['酸']);
 await change('assign',{slot:'D2',kegId:claimed.kegId,ruleConfirmed:true});
 async function saveD1(id:string,version:number){
  const revision=(await readStore('admin')).revision;
  const input={source:'board',action:'save',slotId:'D1',nextBeerId:id,revision,version,expectedOn:'',liters:null,preparationDays:null,supply:null,confirmed:true,ruleConfirmed:true};
  const req=request('/api/succession',input,cookie);
  req.headers.set('X-Board-User-Id',me.id);
  return succession.POST(req);
 }
 const d1=await readPosition('D1');
 assert(d1.candidates.some((entry:any)=>entry.beer.id===untagged.id && entry.available===1));
 await json(await saveD1(untagged.id,d1.plan?.version||0));
 const selected=await readPosition('D1');
 assert.equal(selected.reserve.kegId,untagged.kegId);
 const beforeClaimed=(await readStore('admin')).revision;
 await json(await saveD1(claimed.id,selected.plan.version),409);
 assert.equal((await readStore('admin')).revision,beforeClaimed);
 assert.equal((await readPosition('D1')).reserve.kegId,untagged.kegId);
 await json(await useReserve({boardSlot:'D1',kegId:untagged.kegId,sessionId:'',boardWaitingId:'',tap:15,connectionConfirmed:true,ruleConfirmed:true,assignForBoard:true},beforeClaimed));
 assert.equal((await readPosition('D1')).current.kegId,untagged.kegId);
 // Optional tap numbers are internal keys until staff explicitly verifies them.
 const one=await receiveSpecial('合成未设置酒头甲',[]),two=await receiveSpecial('合成未设置酒头乙',[]);
 for(const {kegId} of [one,two])await change('mount',{kegId,connectionConfirmed:true});
 const live=async(kegId:string)=>(await readStore('admin')).state.sessions.find(row=>row.kegId===kegId&&!row.end)!;
 const a=await live(one.kegId),b=await live(two.kegId);
 assert.equal(a.tapSource,'automatic');assert.equal(b.tapSource,'automatic');
 const correction={kegId:a.kegId,sessionId:a.id,reason:'现场核对标签与酒头',physicalTap:b.tap,purchasePrice:'17.75',shelfLifeDays:30};
 const correctedRevision=(await readStore('admin')).revision,correctedKey=randomUUID();
 await change('kegEdit',correction,200,correctedKey,correctedRevision);
 await change('kegEdit',correction,200,correctedKey,correctedRevision);
 assert.equal((await readStore('admin')).revision,correctedRevision+1);
 assert.equal((await live(one.kegId)).tapSource,'specified');
 assert.equal((await live(one.kegId)).tap,b.tap);
 assert.equal((await live(two.kegId)).tap,a.tap);
 assert.equal((await live(two.kegId)).tapSource,'automatic');
 await change('kegEdit',{...correction,kegId:b.kegId,sessionId:b.id},400);
 const after=await readStore('admin');
 assert.equal(after.revision,correctedRevision+1);
 assert.equal(after.state.kegs.find(row=>row.id===a.kegId)!.shelfLifeDays,30);
 assert.equal(after.state.kegs.find(row=>row.id===a.kegId)!.purchasePrice,'17.75');
 assert.equal(await db.collection('permission_audit').countDocuments({action:'kegEdit',target:a.kegId,'changes.manualPriceChange.after':'17.75'}),1);
 console.log('PASS optional tap correction swaps placeholders in a single revision, survives replay and preserves price audit');
 console.log('PASS D1 board selection and mount of untagged same-board stock, occupied stock rejection preserves the original reserve');
 console.log('PASS board reserve DB: swap on original tap, atomic failure, unique mount on retry, explicit right keg despite waiting stock, stale and expired rejection');
 console.log('PASS unarranged database: old-index migration, multiple empty assignments, unique physical bindings, idempotent mount, live supplementation without a second mount, paused-slot uniqueness and stale revision rejection');
}finally{await db.dropDatabase();await client.close();}
