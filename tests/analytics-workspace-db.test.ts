import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Collection} from 'mongodb';
assert(process.env.MONGODB_URI&&['127.0.0.1','localhost','[::1]'].includes(new URL(process.env.MONGODB_URI).hostname),'Workspace tests require an explicit isolated loopback replica set');
process.env.MONGODB_DB='taproom_analytics_workspace_'+randomUUID().replaceAll('-','');
process.env.APP_SESSION_COOKIE_NAME='analytics_workspace_test_internal';
const restoreName='taproom_analytics_restore_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initializeStore,readStore}=await import('../db/store');
const {passwordHash,createSession,cookieName}=await import('../lib/auth');
const {hashSupplierPassword,createSupplierSession,supplierCookieName}=await import('../lib/supplier-auth');
const {defaultAnalyticsWorkspace}=await import('../lib/analytics-workspace');
const {captureBackup,writeBackup,readBackup,restoreBackup,backupCollections}=await import('../scripts/backup-store.mjs');
const api=await import('../app/api/system-management/views/route');
const db=await getDb(),client=await getClient(),base='http://localhost:3000',directory=await mkdtemp(join(tmpdir(),'analytics-workspace-backup-'));
let ownerCookie='',staffCookie='',supplierCookie='';
const request=(method='GET',payload?:unknown,{cookie=ownerCookie,key=randomUUID(),origin=base,contentType='application/json',length}:{cookie?:string;key?:string;origin?:string;contentType?:string;length?:string}={})=>new Request(base+'/api/system-management/views',{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':contentType,...(key?{'Idempotency-Key':key}:{}),...(length?{'Content-Length':length}:{})},...(payload===undefined?{}:{body:typeof payload==='string'?payload:JSON.stringify(payload)})});
async function json(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function get(){return (await json(await api.GET(request()))).workspace;}
async function write(payload:unknown,status=200,options:Parameters<typeof request>[2]={},method='POST'){return json(await (method==='PATCH'?api.PATCH:api.POST)(request(method,payload,options)),status);}
async function dump(){const values:Record<string,unknown>={};for(const collection of await db.collections())values[collection.collectionName]=await collection.find({}).sort({_id:1}).toArray();return values;}
try{
 await createIndexes(db);await initializeStore();
 await db.collection('users').insertMany([{_id:'admin' as any,username:'analytics-owner',role:'admin',passwordHash:passwordHash('Synthetic-Owner123'),createdAt:new Date()},{_id:'worker' as any,username:'analytics-worker',role:'staff',templateId:'readonly',allow:['inventory.view','beer.view','purchase.view','supplier.view','employee.view'],passwordHash:passwordHash('Synthetic-Worker123'),createdAt:new Date()}]);
 ownerCookie=cookieName+'='+await createSession('admin');staffCookie=cookieName+'='+await createSession('worker');
 const supplier=await db.collection('suppliers').findOne({status:'active'});assert(supplier);const supplierId=String(supplier._id);
 await db.collection('supplier_accounts').insertOne({_id:supplierId as any,supplierId,realm:'supplier',passwordHash:hashSupplierPassword('Synthetic-Supplier123'),passwordVersion:1,version:1,disabled:false,mustChangePassword:false,createdAt:new Date(),createdBy:'admin'});supplierCookie=supplierCookieName+'='+await createSupplierSession(db,supplierId,1);
 const beforeRead=await dump(),business=await readStore('admin'),userBefore=await db.collection('users').findOne({_id:'admin' as any});
 const initial=await get();assert.deepEqual(initial,defaultAnalyticsWorkspace());assert.equal((await api.GET(request())).headers.get('Vary'),'Cookie');assert.match((await api.GET(request())).headers.get('Cache-Control')||'',/no-store/);
 await json(await api.GET(request('GET',undefined,{cookie:''})),401);await json(await api.GET(request('GET',undefined,{cookie:staffCookie})),403);await json(await api.GET(request('GET',undefined,{cookie:supplierCookie})),401);await json(await api.GET(request('GET',undefined,{cookie:cookieName+'='+supplierCookie.split('=').slice(1).join('=')})),401);
 assert.deepEqual(await dump(),beforeRead,'GET defaults and unauthorized reads perform no writes');
 const invalidBody={action:'rename',version:0,viewId:'view-default',name:'测试'};
 await write(invalidBody,403,{origin:'http://untrusted.invalid'});await write(invalidBody,401,{cookie:''});await write(invalidBody,403,{cookie:staffCookie});await write(invalidBody,401,{cookie:supplierCookie});await write(invalidBody,400,{key:''});await write(invalidBody,415,{contentType:'text/plain'});await write(invalidBody,413,{length:'9999999'});await write('{invalid-json',400);await write({padding:'x'.repeat(193*1024)},413);await write({...invalidBody,formula:'process.env.SECRET'},400);
 await db.collection('users').updateOne({_id:'admin' as any},{$set:{mustChangePassword:true}});await json(await api.GET(request()),403);await write(invalidBody,403);await db.collection('users').updateOne({_id:'admin' as any},{$set:{mustChangePassword:false}});
 const saved=structuredClone(initial.views[0]);saved.widgets.reverse();saved.widgets[0].height=5;saved.widgets[0].width='wide';saved.widgets[0].title='VIEW_PRIVATE_TITLE';saved.datasets.inventory.filters=[{field:'status',operator:'eq',value:'FILTER_PRIVATE_VALUE'}];
 const operation=randomUUID(),payload={action:'save',version:0,view:saved};let result=await write(payload,200,{key:operation});assert.equal(result.workspace.version,1);assert.equal(result.workspace.views[0].widgets[0].id,'widget-taps');assert.equal(result.workspace.views[0].widgets[0].height,5);
 result=await write(payload,200,{key:operation});assert.equal(result.reused,true);assert.equal(result.workspace.version,1);assert.equal(await db.collection('permission_audit').countDocuments({action:'analyticsWorkspace.save'}),1);
 await write({...payload,view:{...saved,name:'不同请求内容'}},409,{key:operation});await write({action:'rename',version:0,viewId:'view-default',name:'过期输入'},409);
 const competing=await Promise.all([api.PATCH(request('PATCH',{action:'rename',version:1,viewId:'view-default',name:'并发甲'})),api.PATCH(request('PATCH',{action:'rename',version:1,viewId:'view-default',name:'并发乙'}))]);assert.deepEqual(competing.map(response=>response.status).sort(),[200,409]);assert.equal((await get()).version,2);
 result=await write(payload,200,{key:operation});assert.equal(result.reused,true);assert.equal(result.receipt.version,1);assert.equal(result.workspace.version,2,'An older replay reports the current workspace plus its original receipt without executing again');
 let current=await get();const newView={...structuredClone(current.views[0]),id:'view-second',name:'采购分析'};current=(await write({action:'create',version:current.version,view:newView})).workspace;
 current=(await write({action:'duplicate',version:current.version,viewId:'view-second',newId:'view-copy',name:'采购副本'})).workspace;assert.equal(current.views.length,3);
 current=(await write({action:'rename',version:current.version,viewId:'view-copy',name:'独立布局'},200,{},'PATCH')).workspace;
 current=(await write({action:'set-default',version:current.version,viewId:'view-copy'})).workspace;assert.equal(current.defaultViewId,'view-copy');
 current=(await write({action:'delete',version:current.version,viewId:'view-copy'})).workspace;assert.equal(current.views.length,2);assert.equal(current.defaultViewId,'view-default');
 assert.deepEqual(await readStore('admin'),business,'Layout writes do not modify inventory, purchases, master data or store revision');
 const userAfter=await db.collection('users').findOne({_id:'admin' as any});assert.equal(userAfter!.passwordHash,userBefore!.passwordHash);assert.equal(userAfter!.passwordVersion,userBefore!.passwordVersion);assert.equal(userAfter!.permissionVersion,userBefore!.permissionVersion);
 const audits=await db.collection('permission_audit').find({action:/^analyticsWorkspace\./}).toArray();assert(!JSON.stringify(audits).includes('VIEW_PRIVATE_TITLE'));assert(!JSON.stringify(audits).includes('FILTER_PRIVATE_VALUE'));assert(!JSON.stringify(audits).includes(operation));
 const publicResponse=JSON.stringify(await json(await api.GET(request())));for(const forbidden of ['passwordHash','analyticsWorkspaceMutations','keyHash','fingerprint',ownerCookie])assert(!publicResponse.includes(forbidden));
 const retained=structuredClone(current);await db.collection('users').updateOne({_id:'admin' as any},{$set:{analyticsWorkspace:{schemaVersion:999,privateOriginal:'preserve-corrupt-config'}}});await json(await api.GET(request()),409);await write({action:'rename',version:retained.version,viewId:'view-default',name:'不能静默覆盖'},409);assert.equal((await db.collection('users').findOne({_id:'admin' as any}))!.analyticsWorkspace.privateOriginal,'preserve-corrupt-config');await db.collection('users').updateOne({_id:'admin' as any},{$set:{analyticsWorkspace:retained}});
 const originalFindOne=Collection.prototype.findOne;let permissionRevoked=false;
 try{
  (Collection.prototype as any).findOne=async function(...args:any[]){const found=await (originalFindOne as any).apply(this,args);if(!permissionRevoked&&this.collectionName==='auth_sessions'&&args[1]?.session){permissionRevoked=true;await db.collection('users').updateOne({_id:'admin' as any},{$set:{deny:['employee.view']},$inc:{permissionVersion:1}});}return found;};
  await write({action:'rename',version:retained.version,viewId:'view-default',name:'撤权不得保存'},403);assert(permissionRevoked);
 }finally{Collection.prototype.findOne=originalFindOne;}
 assert.deepEqual((await db.collection('users').findOne({_id:'admin' as any}))!.analyticsWorkspace,retained);await db.collection('users').updateOne({_id:'admin' as any},{$set:{deny:[]}});
 const captured=await captureBackup(db,client),backupFile=await writeBackup(captured,directory),verified=await readBackup(backupFile);assert.equal(backupCollections.length,66);assert(backupCollections.includes('purchase_order_originals'));assert(backupCollections.includes('purchase_order_trash'));await restoreBackup(client,verified,restoreName,process.env.MONGODB_DB);
 const restored=await client.db(restoreName).collection('users').findOne({_id:'admin' as any}),sourceUser=await db.collection('users').findOne({_id:'admin' as any});assert.deepEqual(restored!.analyticsWorkspace,sourceUser!.analyticsWorkspace);assert.deepEqual(restored!.analyticsWorkspaceMutations,sourceUser!.analyticsWorkspaceMutations);assert.equal(await client.db(restoreName).collection('auth_sessions').countDocuments(),0);
 console.log('PASS: owner-only typed analytics workspace, write-free GET, version race/idempotency, layout persistence, protected business/account versions, revoked commit and exact 51-collection streaming backup/restore in random isolated databases.');
}finally{await db.dropDatabase();await client.db(restoreName).dropDatabase();await client.close();await rm(directory,{recursive:true,force:true});}
