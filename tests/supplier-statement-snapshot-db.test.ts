import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Collection} from 'mongodb';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname),'statement snapshot tests require an explicit loopback replica set');
const database='taproom_statement_snapshot_'+randomUUID().replaceAll('-','');process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial}=await import('../lib/domain');
const {readStore}=await import('../db/store');
const internal=await import('../lib/auth');
const supplier=await import('../lib/supplier-auth');
const library=await import('../lib/supplier-library');
const store=await import('../app/api/store/route');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';let employee='',member='',operator='';
const request=(path:string,input?:unknown,cookie='',key=randomUUID())=>new Request(base+path,{method:input===undefined?'GET':'POST',headers:{Origin:base,Host:'localhost:3000','Content-Type':'application/json','Idempotency-Key':key,Cookie:cookie},...(input===undefined?{}:{body:JSON.stringify(input)})});
async function json(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function command(type:string,payload:any){return json(await store.POST(request('/api/store',{type,payload,revision:(await readStore('owner')).revision},employee)));}
const subject={beerId:'fixed-normal',supplierId:'supplier',supplierVersion:1,liters:20,count:2,purchasePrice:'100.00',logistics:'reserved',settlementTerms:'monthly'};
const snapshotCollections=['store_meta','beers','purchases','kegs','keg_events','idempotency_requests','permission_audit','users','supplier_accounts','supplier_auth_sessions','suppliers'];
async function businessSnapshot(){return Object.fromEntries(await Promise.all(snapshotCollections.map(async name=>[name,await db.collection(name).find({}).sort({_id:1}).toArray()])));}
try{
 await createIndexes(db);const state=initial('owner');await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id as any,order})));await db.collection('users').insertOne({_id:'owner' as any,username:'owner',role:'admin',passwordHash:internal.passwordHash('Synthetic-Snapshot123')});employee=internal.cookieName+'='+await internal.createSession('owner');
 await db.collection('suppliers').insertOne({_id:'supplier' as any,name:'合成快照供应商',status:'active',version:1,beerIds:['fixed-normal'],settlementTerms:'monthly'});
 for(const role of ['admin','operator'] as const){const id='member-'+role;await db.collection('supplier_accounts').insertOne({_id:id as any,supplierId:'supplier',realm:'supplier',loginName:id,loginKey:id,supplierRole:role,passwordHash:supplier.hashSupplierPassword('Synthetic-Member123'),passwordVersion:1,version:1,disabled:false,mustChangePassword:false,createdAt:new Date(),createdBy:'owner'});const cookie=supplier.supplierCookieName+'='+await supplier.createSupplierSession(db,'supplier',1,undefined,id);if(role==='admin')member=cookie;else operator=cookie;}
 const purchase=(await command('purchaseCreate',subject)).state.purchases[0],month=state.businessDay.slice(0,7),path='/api/supplier/statement?month='+month;
 const originalFind=Collection.prototype.find;let injected=false;
 Collection.prototype.find=function(this:Collection,...args:any[]){const cursor=originalFind.apply(this,args as any);if(this.dbName===database&&this.collectionName==='kegs'&&!injected){const toArray=cursor.toArray.bind(cursor);cursor.toArray=async()=>{if(!injected){injected=true;await command('purchaseUpdate',{...subject,purchaseId:purchase.id,expectedUpdatedAt:purchase.updatedAt,purchasePrice:'150.00'});await command('purchaseReceive',{purchaseId:purchase.id,count:1,confirmed:true,arrived:state.businessDay});}return toArray();};}return cursor;} as typeof originalFind;
 let prior:any;try{prior=await json(await library.readSupplierStatement(request(path,undefined,member)));}finally{Collection.prototype.find=originalFind;}
 assert(injected,'deterministic price-edit/receipt hook runs after the purchase query');assert.equal(prior.totalCount,0,'statement remains at the pre-edit/pre-receipt snapshot');assert.equal(prior.monthlySupplyAmount,'0.00');assert.equal(await db.collection('kegs').countDocuments(),1);assert.equal((await db.collection('purchases').findOne({_id:purchase.id as any}))?.purchasePrice,'150.00');
 const next=await json(await library.readSupplierStatement(request(path,undefined,member)));assert.equal(next.totalCount,1);assert.equal(next.monthlySupplyAmount,'150.00');assert.equal(next.receipts[0].unitPrice,'150.00');
 const before=await businessSnapshot();const again=await json(await library.readSupplierStatement(request(path,undefined,member))),cropped=await json(await library.readSupplierStatement(request(path,undefined,operator)));assert.deepEqual(again,next);assert.equal(cropped.totalCount,1);for(const key of ['monthlySupplyAmount','orderPayments','unitPrice','amount','paymentStatus','cumulativePaid'])assert(!JSON.stringify(cropped).includes('"'+key+'"'));assert.deepEqual(await businessSnapshot(),before,'statement and actor reads do not write authority fences, metadata, stock or business records');
 // Actual receive-event fallback and all business queries still use the same read session.
 await db.collection('kegs').updateOne({purchaseId:purchase.id},{$set:{arrived:''}});const sessions:{name:string;session:boolean}[]=[];
 Collection.prototype.find=function(this:Collection,...args:any[]){if(this.dbName===database&&['purchases','kegs','keg_events','beers'].includes(this.collectionName))sessions.push({name:this.collectionName,session:!!args[1]?.session});return originalFind.apply(this,args as any);} as typeof originalFind;
 try{const eventBased=await json(await library.readSupplierStatement(request(path,undefined,member)));assert.equal(eventBased.monthlySupplyAmount,'150.00');assert.deepEqual(eventBased.receipts[0].dateSources,['actual-receive-event']);}finally{Collection.prototype.find=originalFind;}assert(sessions.some(entry=>entry.name==='keg_events'));assert(sessions.every(entry=>entry.session));
 // Revocation after the snapshot must still prevent publication of the old authorized data.
 let revoked=false;Collection.prototype.find=function(this:Collection,...args:any[]){const cursor=originalFind.apply(this,args as any);if(this.dbName===database&&this.collectionName==='beers'&&args[1]?.session&&!revoked){const toArray=cursor.toArray.bind(cursor);cursor.toArray=async()=>{const result=await toArray();if(!revoked){revoked=true;await db.collection('supplier_accounts').updateOne({_id:'member-admin' as any},{$set:{supplierRole:'operator'},$inc:{version:1}});}return result;};}return cursor;} as typeof originalFind;
 try{await json(await library.readSupplierStatement(request(path,undefined,member)),401);}finally{Collection.prototype.find=originalFind;}assert(revoked);
 console.log('PASS supplier statement snapshot rejects old-price/new-receipt mixing, uses one scoped read session, writes no business/auth fences, preserves operator DTO cropping and rejects post-snapshot role revocation');
}finally{await db.dropDatabase();await client.close();}
