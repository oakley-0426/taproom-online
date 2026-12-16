import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Collection} from 'mongodb';

assert.equal(new URL(process.env.MONGODB_URI||'').hostname,'127.0.0.1');
const database='taproom_usability_api_'+randomUUID().replaceAll('-','');process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial,dayOf}=await import('../lib/domain');
const {passwordHash,createSession}=await import('../lib/auth');
const {readStore}=await import('../db/store');
const route=await import('../app/api/store/route');
const db=await getDb(),client=await getClient(),base='http://localhost:3190';let token='';
async function send(type:string,payload:any,key=randomUUID(),expectedRevision?:number){
 const {revision}=await readStore('admin');return route.POST(new Request(base+'/api/store',{method:'POST',headers:{Origin:base,Cookie:'taproom_session='+token,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({type,payload,revision:expectedRevision??revision})}));
}
async function success(type:string,payload:any){const response=await send(type,payload);assert.equal(response.status,200,await response.clone().text());return response.json();}
try{
 await createIndexes(db);const state=initial('admin');
 await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
 await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id as any,order})));
 await db.collection('users').insertOne({_id:'admin' as any,username:'synthetic_admin',role:'admin',passwordHash:passwordHash(randomUUID()),passwordVersion:0,permissionVersion:0});token=await createSession('admin');
 await db.collection('suppliers').insertOne({_id:'supplier' as any,name:'合成供应商',status:'active',beerIds:['fixed-normal'],version:1,settlementTerms:'monthly'});
 const created=await success('purchaseCreate',{beerId:'fixed-normal',supplierId:'supplier',count:3,liters:20,logistics:'transit',futures:false,purchasePrice:''}),id=created.result.purchaseId;
 await success('close',{day:dayOf(new Date().toISOString()),confirmed:true});
 const before=await readStore('admin'),failed=await send('purchaseReceive',{purchaseId:id,count:1,confirmed:true}),rejected=await failed.json();
 assert.equal(failed.status,400);assert.equal(rejected.executionStatus,'rejected');assert.match(rejected.message,/补录原因/);assert.deepEqual(await readStore('admin'),before);
 const received=await success('purchaseReceive',{purchaseId:id,count:1,confirmed:true,correctionReason:'合成闭店补录'});assert.equal(received.result.remainingCount,2);assert.equal(received.result.ids.length,1);
 console.log('PASS usability API: explicit closed-day rejection leaves no writes, corrected receipt succeeds');
 const stable=await readStore('admin'),original=Collection.prototype.bulkWrite;
 Collection.prototype.bulkWrite=async function(this:Collection,...args:any[]){if(this.dbName===database&&this.collectionName==='kegs')throw Error('synthetic transaction interruption');return original.apply(this,args as any);} as typeof original;
 let interrupted:Response;try{interrupted=await send('purchaseReceive',{purchaseId:id,count:1,confirmed:true,correctionReason:'合成事务中断'});}finally{Collection.prototype.bulkWrite=original;}
 const uncertain=await interrupted!.json();assert.equal(uncertain.executionStatus,'unknown');assert.deepEqual(await readStore('admin'),stable);
 const key=randomUUID(),reopen={day:stable.state.businessDay,confirmed:true};
 const originalReports=stable.state.reports;
 assert.equal((await send('reopen',{...reopen,day:'2001-01-01'})).status,400);
 assert.equal((await send('reopen',{...reopen,confirmed:false})).status,400);
 assert.equal((await send('reopen',reopen,key,stable.revision-1)).status,409);
 assert.deepEqual((await readStore('admin')).state,stable.state);
 assert.equal((await send('reopen',reopen,key,stable.revision)).status,200);
 assert.equal((await send('reopen',reopen,key,stable.revision)).status,200);
 assert.equal((await send('reopen',reopen)).status,400);
 const restored=await readStore('admin');
 assert.equal(restored.revision,stable.revision+1);
 assert.deepEqual(restored.state.closedDays,stable.state.closedDays.filter(day=>day!==reopen.day));
 assert.deepEqual(restored.state.reports,originalReports);assert.equal(restored.state.events.filter(event=>event.type==='reopen').length,1);
 const again=await success('close',{day:reopen.day,confirmed:true});
 assert(again.state.closedDays.includes(reopen.day));assert.equal(again.state.reports.at(-1).version,originalReports.at(-1)!.version+1);
 const publicReports=originalReports.map(({publicText,...report})=>report);
 assert.deepEqual(again.state.reports.slice(0,-1),publicReports);
 assert.deepEqual((await readStore('admin')).state.reports.slice(0,-1),originalReports);
 console.log('PASS daily report reopening: revision, confirmation, repeat submission, original reports and next close version');
 console.log('PASS usability API: write-attempt exceptions remain conservative and transaction rollback preserves inventory');
}finally{await db.dropDatabase();await client.close();}
