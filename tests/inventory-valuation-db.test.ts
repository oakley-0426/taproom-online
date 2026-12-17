import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Collection} from 'mongodb';
import {command} from '../lib/domain';
import type {InventoryValue} from '../lib/inventory-value';

const uri=new URL(process.env.MONGODB_URI??'');
assert(['localhost','127.0.0.1','[::1]'].includes(uri.hostname));
const name='taproom_inv_value_test_'+randomUUID().replaceAll('-','');
process.env.MONGODB_DB=name;
delete process.env.APP_PUBLIC_ORIGIN;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {readStore,initializeStore,saveStore}=await import('../db/store');
const {createSession,cookieName}=await import('../lib/auth');
const {GET}=await import('../app/api/inventory/valuation/route');
const {POST}=await import('../app/api/store/route');
const db=await getDb(),client=await getClient();
assert.equal(db.databaseName,name);
const cookies=new Map<string,string>(), origin='http://localhost';
const get=(user:string)=>GET(new Request(origin+'/api/inventory/valuation',{headers:{cookie:cookies.get(user)||''}}));
const post=(user:string,type:string,payload:object,revision:number,key=randomUUID())=>POST(new Request(origin+'/api/store',{
  method:'POST',headers:{'Idempotency-Key':key,origin,host:'localhost','content-type':'application/json',cookie:cookies.get(user)!},
  body:JSON.stringify({type,payload,revision})
}));
const value=async(id:string)=>{
  const r=await get(id);assert.equal(r.status,200);return await r.json() as InventoryValue;
};
try {
  await createIndexes(db);await initializeStore();
  for(const id of ['admin','developer','manager','staff','readonly','supplier','reset','costOnly']){
    const extra:Record<string,unknown>={
      developer:{accountType:'developer'}, manager:{templateId:'manager'},staff:{templateId:'staff'},
      readonly:{templateId:'readonly',allow:['inventory.view','purchase.view']},
      costOnly:{templateId:'readonly',allow:['purchase.view']},supplier:{realm:'supplier'},
      reset:{templateId:'manager',mustChangePassword:true}
    };
    await db.collection('users').insertOne({_id:id as any,username:id,name:id,role:id==='admin'?'admin':'staff',
      ...(extra[id] as object??{}),permissionVersion:0,passwordVersion:0});
    cookies.set(id,cookieName+'='+await createSession(id));
  }
  const now=Date.now(),at=(n:number)=>new Date(now-1000*(10-n)).toISOString();
  const actor={id:'admin',name:'测试老板'};
  let {state}=await readStore(actor.id);
  state=command(state,'receive',{beerId:'fixed-normal',count:1,liters:20,purchasePrice:'501.02',slot:'A1'},actor,at(1)).state;
  const kegId=state.kegs[0].id;
  state=command(state,'mount',{kegId,tap:5,scannedCode:kegId,connectionConfirmed:true},actor,at(2)).state;
  state=command(state,'receive',{beerId:'fixed-normal',count:1,liters:10},actor,at(3)).state;
  Object.assign(state.kegs[1],{openingInventory:true,openingInventoryAt:at(0),feishuArrivalRecordId:'fake-import'});
  await saveStore(state,0);
  const imports=db.collection('feishu_bitable_snapshots');
  const doc={kind:'feishu.bitable.records.search',importedToLedger:true,rowCount:1,sourceTime:new Date(at(0)),
    source:{table:'test-table',at:at(0),views:[{name:'到店酒款',viewId:'test-import',rows:[
      {record_id:'fake-import',fields:{酒名:[{text:'合成名称'}],订货规格:'10L',采购价格:200,整桶库存:1,供应商:'不得返回'}}
    ]}]}};
  await imports.insertOne(structuredClone(doc));
  const before=await readStore(actor.id);
  const policy={admin:200,developer:200,manager:200,staff:403,readonly:200,costOnly:403,supplier:401,reset:403,anonymous:401};
  for(const [id,code] of Object.entries(policy)){
    const r=await get(id),body=await r.text();
    assert.equal(r.status,code,id+' '+body.slice(0,80));
    assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(r.headers.get('vary'),'Cookie');
    if(code!==200){assert.deepEqual(Object.keys(JSON.parse(body)),['message']);continue;}
    const data=JSON.parse(body) as InventoryValue;
    assert.equal(data.accountId,id);assert.equal(data.revision,1);
    assert.equal(data.totals.full.cents,70102);assert.equal(data.totals.remaining.cents,null);
    assert.equal(data.totals.estimated.count,1);assert.equal(data.importedAt,at(0));
    assert.doesNotMatch(body,/合成名称|不得返回|fake-import|test-table|supplier|record_id|permissions|authSessionId|cookie/i);
  }
  assert.deepEqual(await readStore(actor.id),before);
  // Revoke access between the two session checks. Do not rely on a subsequent refresh.
  const original=Collection.prototype.findOne;
  let reads=0;
  try {
    Collection.prototype.findOne=async function(this:Collection,...args:any[]) {
      if(this.dbName===name&&this.collectionName==='users'&&args[0]?._id==='manager'&&++reads===2)
        await db.collection('users').updateOne({_id:'manager' as any},{$set:{deny:['purchase.view']},$inc:{permissionVersion:1}});
      return Reflect.apply(original,this,args);
    } as typeof original;
    const denied=await get('manager');
    assert.equal(reads,2);assert.equal(denied.status,403);
    assert.deepEqual(Object.keys(await denied.json()),['message']);
  } finally { Collection.prototype.findOne=original; }
  await db.collection('users').updateOne({_id:'readonly' as any},{$set:{allow:['inventory.view']},$inc:{permissionVersion:1}});
  assert.equal((await get('readonly')).status,403);
  console.log('PASS inventory API: owner, developer, manager, dual grants, revoked, reset, supplier, anonymous, no-store, limited projection, read-only');

  const denied=await post('costOnly','countStart',{},1);
  assert.equal(denied.status,403);
  const start=await post('developer','countStart',{},1),a=await start.json();
  assert.equal(start.status,200,a.message);
  const countId=a.state.counts[0].id,key=randomUUID();
  const entry={countId,kegId,tap:5,remaining:'10.5'};
  assert.equal((await post('staff','countScan',{...entry,remaining:'20.1'},2)).status,400);
  const scan=await post('staff','countScan',entry,2,key),b=await scan.json();
  assert.equal(scan.status,200,b.message);
  assert.equal(b.state.counts[0].seen[0].measurement.ml,10500);assert(!('purchasePrice' in b.state.kegs[0]));
  assert.equal((await post('staff','countScan',entry,2,key)).status,200);
  assert.equal((await post('staff','countScan',{...entry,remaining:0},2,key)).status,409);
  assert.equal((await post('staff','countScan',entry,2)).status,409);
  const measured=await value('admin');
  assert.equal(measured.revision,3);assert.equal(measured.rows[0].remainingCents,26304);
  assert.equal(measured.totals.remaining.cents,46304);
  const done=await post('developer','countEnd',{countId},3),finish=await done.json();
  assert.equal(done.status,200,finish.message);
  assert.equal((await value('developer')).totals.remaining.cents,46304);
  const after=await readStore(actor.id);
  assert.equal(after.revision,4);assert.deepEqual(before.state.kegs,after.state.kegs);assert.deepEqual(before.state.sessions,after.state.sessions);
  assert.equal(after.state.counts[0].seen.length,1);
  assert.equal(await db.collection('permission_audit').countDocuments({'changes.input.remaining':'10.5'}),1);
  assert.equal((await post('staff','countScan',entry,4)).status,400);
  console.log('PASS inventory API: authorized observations, invalid capacity, replay, revision fence, measurement audit, close and reread without stock mutations');

  await imports.insertOne(structuredClone(doc));
  const ambiguous=await value('admin');
  assert.equal(ambiguous.importedAt,null);assert.equal(ambiguous.totals.full.cents,null);
  assert.equal(ambiguous.totals.full.knownCents,50102);assert.equal(ambiguous.totals.full.missing,1);
  const followUp=await post('developer','countStart',{},4);
  assert.equal(followUp.status,200);
  const newCount=(await followUp.json()).state.counts.find((c:{end:string|null})=>!c.end);
  const cold={countId:newCount.id,kegId:state.kegs[1].id,tap:0};
  const receipt=await post('staff','countScan',cold,5);
  assert.equal(receipt.status,200);
  const checked=await readStore('developer');
  const seen=checked.state.counts.find(c=>c.id===newCount.id)!.seen[0];
  assert.equal(seen.tap,null);
  assert.equal(seen.measurement,undefined);
  assert.deepEqual(checked.state.kegs,before.state.kegs);
  assert.deepEqual(checked.state.sessions,before.state.sessions);
  console.log('PASS inventory API: numeric zero from assistant records cold storage without inventing a measurement');
  console.log('PASS inventory API: ambiguous import degrades to known subtotal with missing prices');
} finally {
  assert.equal(db.databaseName,name);
  await db.dropDatabase();await client.close();
}
