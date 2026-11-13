import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Collection} from 'mongodb';
assert(process.env.MONGODB_URI&&['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.MONGODB_URI).hostname),'System management tests require an explicitly isolated loopback MongoDB');
process.env.MONGODB_DB='taproom_system_management_'+randomUUID().replaceAll('-','');
process.env.APP_SESSION_COOKIE_NAME='system_management_test_internal';
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial,command}=await import('../lib/domain');
const {allPermissions}=await import('../lib/permissions');
const {passwordHash,createSession,cookieName}=await import('../lib/auth');
const {hashSupplierPassword,createSupplierSession,supplierCookieName}=await import('../lib/supplier-auth');
const {saveStore,readStore}=await import('../db/store');
const api=await import('../app/api/system-management/route');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
const request=(cookie='',query='')=>new Request(base+'/api/system-management'+query,{headers:{Cookie:cookie}});
async function dump(){const out:Record<string,unknown>={};for(const collection of await db.collections())out[collection.collectionName]=await collection.find({}).sort({_id:1}).toArray();return out;}
try{
 await createIndexes(db);
 const state=initial('owner');await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
 await db.collection('beers').insertMany(state.beers.map((row,order)=>({...row,_id:row.id as any,order})));
 for(const user of [{id:'owner',role:'admin',templateId:'owner',mustChangePassword:false},{id:'manager',role:'staff',templateId:'manager',mustChangePassword:false},{id:'initial-owner-copy',role:'staff',templateId:'owner',mustChangePassword:true}])await db.collection('users').insertOne({_id:user.id as any,username:user.id,displayName:user.id,passwordHash:passwordHash('Synthetic-Employee123'),role:user.role,templateId:user.templateId,mustChangePassword:user.mustChangePassword,phoneSecret:'never-return-phone-secret'});
 await db.collection('suppliers').insertOne({_id:'supplier-1' as any,name:'现供应商',status:'active',version:1,contactPhone:'never-return-supplier-phone'});
 await db.collection('supplier_accounts').insertOne({_id:'supplier-1' as any,supplierId:'supplier-1',realm:'supplier',passwordHash:hashSupplierPassword('Synthetic-Supplier123'),passwordVersion:1,version:1,disabled:false,mustChangePassword:false});
 await db.collection('supplier_intake_submissions').insertOne({_id:'supplier-submission-'+randomUUID() as any,supplierId:'supplier-1',realm:'supplier',supplierNameSnapshot:'提交时名称',status:'pending_review',version:1,createdAt:new Date('2026-10-28T16:00:00Z'),items:[{fields:{beerName:'合成酒款',contactPhone:'never-return-submission-phone',notes:'never-return-original-notes'}}],documentIds:[],recognitionSnapshots:[{sensitive:'never-return-model-snapshot'}],idempotencyKey:'never-return-idempotency',fingerprint:'never-return-fingerprint'});
 let current=state;
 const admin={id:'owner',name:'合成管理员',permissions:allPermissions};
 current=command(current,'purchaseCreate',{beerId:state.beers[0].id,supplierId:'supplier-1',supplierName:'订购时名称',supplierVersion:1,defaultSettlementTerms:'',settlementTerms:'',liters:20,count:3,purchasePrice:'12.34',logistics:'transit',paymentStatus:'unpaid'},admin,'2026-10-29T01:00:00Z').state;
 assert(await saveStore(current,0));
 const ownerToken=await createSession('owner'),ownerCookie=cookieName+'='+ownerToken,managerCookie=cookieName+'='+await createSession('manager');
 const externalToken=await createSupplierSession(db,'supplier-1',1),externalCookie=supplierCookieName+'='+externalToken;
 const before=await dump();
 assert.equal((await api.GET(request())).status,401);assert.equal((await api.GET(request(managerCookie))).status,403);assert.equal((await api.GET(request(externalCookie))).status,401);assert.equal((await api.GET(request(cookieName+'='+externalToken))).status,401);
 assert.equal((await api.GET(request(ownerCookie,'?from=2026-02-30'))).status,400);assert.equal((await api.GET(request(ownerCookie,'?from=2026-10-30&to=2026-10-29'))).status,400);assert.equal((await api.GET(request(ownerCookie,'?from=2026-10-29&from=2026-10-30'))).status,400);
 const response=await api.GET(request(ownerCookie,'?from=2026-10-29&to=2026-10-29'));assert.equal(response.status,200,await response.clone().text());assert.match(response.headers.get('Cache-Control')||'',/no-store/);assert.equal(response.headers.get('Vary'),'Cookie');
 const view=await response.json();assert.equal(view.metrics.knownPurchaseAmount,37.02);assert.equal(view.metrics.outstandingKegs,3);assert.equal(view.metrics.physicalKegs,0);assert.equal(view.metrics.pendingSubmissions,1);assert.equal(view.inventory.taps.length,20);assert.equal(view.procurement.lines[0].supplierName,'现供应商');assert.equal(view.procurement.lines[0].supplierNameSnapshot,'订购时名称');assert.equal(view.submissions.rows[0].supplierNameSnapshot,'提交时名称');assert.equal(view.accounts.internal.total,3);assert.equal(view.accounts.suppliers.enabled,1);
 const serialized=JSON.stringify(view);for(const secret of ['passwordHash','phoneSecret','contactPhone','never-return','recognitionSnapshots','idempotencyKey','fingerprint','authSessionId',ownerToken,externalToken])assert(!serialized.includes(secret),'Safe management DTO excludes '+secret);
 assert.deepEqual(await dump(),before,'All successful, invalid and unauthorized management reads are write-free');
 await db.collection('users').updateOne({_id:'owner' as any},{$set:{mustChangePassword:true}});assert.equal((await api.GET(request(ownerCookie))).status,403);await db.collection('users').updateOne({_id:'owner' as any},{$set:{mustChangePassword:false,deny:['supplier.view']}});assert.equal((await api.GET(request(ownerCookie))).status,403);await db.collection('users').updateOne({_id:'owner' as any},{$set:{deny:[]}});
 const originalFind=Collection.prototype.find;let revoked=false;
 try{
  (Collection.prototype as any).find=function(...args:any[]){const cursor=(originalFind as any).apply(this,args);if(this.collectionName==='supplier_intake_submissions'&&args[1]?.session){const originalToArray=cursor.toArray.bind(cursor);cursor.toArray=async()=>{const rows=await originalToArray();if(!revoked){revoked=true;await db.collection('auth_sessions').deleteMany({userId:'owner'});}return rows;};}return cursor;};
  assert.equal((await api.GET(request(ownerCookie))).status,403,'Revoking an owner session during the snapshot prevents publication');assert(revoked);
 }finally{Collection.prototype.find=originalFind;}
 assert.equal((await readStore('owner')).revision,1);assert.equal(await db.collection('kegs').countDocuments(),0);assert.equal(await db.collection('beers').countDocuments(),4);
 console.log('PASS: system management owner/password/permission/session gates, supplier realm isolation, decimal totals, stable-ID joins, safe DTO and write-free reads in a random database.');
}finally{await db.dropDatabase();await client.close();}
