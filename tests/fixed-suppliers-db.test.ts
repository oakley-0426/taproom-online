import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {FIXED_SUPPLIERS,FIXED_SUPPLIER_IDS,fixedSupplierCleanupFilter} from '../lib/fixed-suppliers';

// Never load an instance env or accept a non-local database. Every mutation and
// final drop is restricted to this newly generated synthetic database name.
const uri=process.env.MONGODB_URI||'';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'fixed supplier tests require an explicit loopback MongoDB replica set');
const database='taproom_fixed_suppliers_'+randomUUID().replaceAll('-','');
process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {installFixedSuppliers}=await import('../lib/fixed-suppliers-db');
const {initializeStore,readStore}=await import('../db/store');
const {createSession,passwordHash,cookieName,actor}=await import('../lib/auth');
const supplierApi=await import('../app/api/suppliers/route');
const storeApi=await import('../app/api/store/route');
const authApi=await import('../app/api/auth/route');
const catalogApi=await import('../app/api/catalog/route');
const {savePurchaseImportSource}=await import('../lib/purchase-import-db');
const purchaseImportApi=await import('../app/api/procurement/imports/[id]/confirm/route');
const {insertReviewedPurchaseSuppliers}=await import('../lib/purchase-document-order-db');
const db=await getDb(),client=await getClient(),base='http://127.0.0.1:3000';
const password='synthetic-'+randomUUID();let tokens:Record<string,string>={};
const originalFetch=globalThis.fetch;let externalCalls=0;
globalThis.fetch=async()=>{externalCalls++;throw Error('External calls are forbidden in fixed supplier regression tests');};

function req(path:string,body?:unknown,who='admin',origin=base){return new Request(base+path,{
 method:body===undefined?'GET':'POST',headers:{Origin:origin,Host:'127.0.0.1:3000',Cookie:cookieName+'='+(tokens[who]||''),
 'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(body===undefined?{}:{body:JSON.stringify(body)})});}
async function output(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function records(){return db.collection('suppliers').find().sort({_id:1}).toArray();}
async function business(){return Object.fromEntries(await Promise.all(['store_meta','beers','kegs','purchases','keg_events','idempotency_requests','permission_audit']
 .map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));}
async function reset(){assert.equal(db.databaseName,database);for(const collection of await db.collections())await collection.deleteMany({});tokens={};}
async function install(){const session=client.startSession();try{return await session.withTransaction(()=>installFixedSuppliers(db,session));}finally{await session.endSession();}}
async function fixedRecord(index=0){const item=await db.collection('suppliers').findOne({_id:FIXED_SUPPLIERS[index].id as any});assert(item);return item;}
function form(item:any){return {id:item._id,version:item.version,name:item.name,contact:item.contact??'',phone:item.phone??'',wechat:item.wechat??'',
 orderCycle:item.orderCycle??'',orderCutoff:item.orderCutoff??'',leadMin:item.leadMin??'',leadMax:item.leadMax??'',logistics:item.logistics??'',
 notes:item.notes??'',beerIds:item.beerIds??[],status:item.status??'active',settlementTerms:item.settlementTerms??''};}
async function fixture(){await reset();await initializeStore();for(const who of ['admin','viewer','blocked']){
 await db.collection('users').insertOne({_id:who as any,username:who,role:who==='admin'?'admin':'staff',templateId:'readonly',
 allow:who==='viewer'?['supplier.view']:[],deny:[],permissionVersion:0,passwordVersion:0,passwordHash:passwordHash(password)});
 tokens[who]=await createSession(who);
}}
async function scenario(name:string,run:()=>Promise<void>){await test(name,{timeout:30000},async()=>{await fixture();await run();});}

try{
 await createIndexes(db);const hello=await db.admin().command({hello:1});assert(hello.setName&&hello.isWritablePrimary,'tests require a writable replica set');
 await test('index preparation remains read-only for master data; explicit transactional install creates 24 records only',async()=>{
  await reset();await createIndexes(db);assert.equal(await db.collection('suppliers').countDocuments(),0);
  assert.equal(await db.collection('store_meta').countDocuments(),0);
  await assert.rejects(async()=>installFixedSuppliers(db,undefined as any),'installer requires the caller transaction session');
  assert.equal(await db.collection('suppliers').countDocuments(),0);
  const result=await install();assert.equal(result?.inserted,24);assert.equal(result?.existing,0);
  const rows=await records();assert.equal(rows.length,24);
  for(const expected of FIXED_SUPPLIERS){const row=rows.find((item:any)=>item._id===expected.id);assert(row);assert.equal(row.name,expected.name);
   assert.equal(row.version,1);assert.equal(row.fixedSupplier,true);assert.equal(row.status,'active');assert.deepEqual(row.beerIds,[]);}
  assert.equal(await db.collection('kegs').countDocuments(),0);assert.equal(await db.collection('purchases').countDocuments(),0);
 });
 await test('repeat installation preserves contact, settlement, state and version without overwriting records',async()=>{
  await reset();await install();const selected=FIXED_SUPPLIERS[4];
  await db.collection('suppliers').updateOne({_id:selected.id as any},{$set:{contact:'合成联系人',phone:'synthetic-phone',settlementTerms:'monthly',status:'inactive',notes:'合成维护内容',version:7}});
  const before=await records(),beforeBusiness=await business();const result=await install();
  assert.equal(result?.inserted,0);assert.equal(result?.existing,24);assert.deepEqual(await records(),before);assert.deepEqual(await business(),beforeBusiness);
 });
 await test('a matching canonical name under another ID rolls back the whole install instead of merging or renaming',async()=>{
  await reset();const expected=FIXED_SUPPLIERS.at(-1)!;
  await db.collection('suppliers').insertOne({_id:'synthetic-unrelated-id' as any,name:expected.name,contact:'合成旧资料',version:8,status:'active',beerIds:[]});
  const before=await records();await assert.rejects(install);assert.deepEqual(await records(),before,'no earlier baseline inserts survive the failed transaction');
 });
 await test('a canonical ID with a different name fails without overwriting any existing record',async()=>{
  await reset();const expected=FIXED_SUPPLIERS.at(-1)!;
  await db.collection('suppliers').insertOne({_id:expected.id as any,name:'合成错误名称',version:3,status:'active',beerIds:[]});
  const before=await records();await assert.rejects(install);assert.deepEqual(await records(),before);
 });
 await test('fresh administrator setup installs permanent suppliers and repeated initialization preserves edited data and business revision',async()=>{
  await reset();await output(await authApi.POST(req('/api/auth',{action:'setup',username:'synthetic-owner',password})));
  assert.equal(await db.collection('suppliers').countDocuments(),24);assert.equal(await db.collection('beers').countDocuments(),4);
  await db.collection('suppliers').updateOne({_id:FIXED_SUPPLIERS[0].id as any},{$set:{contact:'合成修改联系人',settlementTerms:'monthly',version:5}});
  const before=await records(),beforeBusiness=await business();await initializeStore();await initializeStore();
  assert.deepEqual(await records(),before);assert.deepEqual(await business(),beforeBusiness);
  await output(await authApi.POST(req('/api/auth',{action:'setup',username:'replacement-owner',password})),409);
  assert.deepEqual(await records(),before);
 });
 await scenario('reads do not seed missing masters; explicit initialization also installs them when store metadata already exists',async()=>{
  await db.collection('suppliers').deleteMany({});const before=await business();
  const listed=await output(await supplierApi.GET(req('/api/suppliers')));assert.deepEqual(listed.suppliers,[]);
  assert.equal(await db.collection('suppliers').countDocuments(),0);assert.deepEqual(await business(),before);
  await initializeStore();assert.equal(await db.collection('suppliers').countDocuments(),24);
  const after=await business(),{supplierMasterFence:oldFence,...oldMeta}=before.store_meta[0],{supplierMasterFence:newFence,...newMeta}=after.store_meta[0];
  assert.deepEqual(newMeta,oldMeta,'existing owner, inventory revision and business day are unchanged');assert.equal(newFence,(oldFence??0)+1);
  for(const name of ['beers','kegs','purchases','keg_events','idempotency_requests','permission_audit'])assert.deepEqual(after[name],before[name]);
  const stable=await records();await initializeStore();assert.deepEqual(await records(),stable);assert.deepEqual(await business(),after);
 });
 await scenario('an existing administrator can log in with a fixed-master conflict warning without partial master installation',async()=>{
  const selected=FIXED_SUPPLIERS.at(-1)!;
  for(const conflict of ['same-name-other-id','fixed-id-other-name']){
   await fixture();await db.collection('suppliers').deleteOne({_id:selected.id as any});
   await db.collection('suppliers').insertOne({_id:(conflict==='same-name-other-id'?'synthetic-legacy-id':selected.id) as any,
    name:conflict==='same-name-other-id'?selected.name:'合成独立旧名称',version:8,status:'active',beerIds:[],contact:'合成保留联系人'});
   const before=await records(),beforeBusiness=await business();
   const response=await authApi.POST(req('/api/auth',{action:'login',username:'admin',password}));
   const loggedIn=await output(response);assert.equal(loggedIn.ok,true);assert(response.headers.get('set-cookie'));
   assert.match(loggedIn.warning,/^固定供应商初始化待核对，请联系管理员；现有资料未修改。?$/);
   assert.deepEqual(await records(),before);assert.deepEqual(await business(),beforeBusiness,'failed baseline transaction must not advance any business fence');
   await output(await authApi.POST(req('/api/auth',{action:'setup',username:'replacement-owner',password})),409);
   assert.deepEqual(await records(),before);
  }
 });
 await scenario('catalog supplier creation rejects a missing canonical master and reuses its stable ID after explicit installation',async()=>{
 await db.collection('users').insertOne({_id:'beer-manager' as any,username:'beer-manager',role:'staff',templateId:'manager'});
 tokens.manager=await createSession('beer-manager');
  const selected=FIXED_SUPPLIERS[4];await db.collection('suppliers').deleteOne({_id:selected.id as any});
  const before=await records(),beforeBusiness=await business();
  const failed=await output(await catalogApi.POST(req('/api/catalog',{action:'supplier',name:selected.name},'manager')),400);
  assert.match(failed.message,/固定供应商/);assert.deepEqual(await records(),before);assert.deepEqual(await business(),beforeBusiness);
  await install();const stable=await records();
  const reused=await output(await catalogApi.POST(req('/api/catalog',{action:'supplier',name:selected.name},'manager')));
  assert.equal(reused.id,selected.id);assert.deepEqual(await records(),stable);
  assert.equal(await db.collection('suppliers').countDocuments({name:selected.name}),1);
  assert.equal(await db.collection('kegs').countDocuments(),0);assert.equal(await db.collection('purchases').countDocuments(),0);
 });
 await scenario('inline image confirmation rejects a missing canonical supplier without partial writes and later reuses the installed master',async()=>{
  const selected=FIXED_SUPPLIERS[17];await db.collection('suppliers').deleteOne({_id:selected.id as any});
  const user=await actor(req('/api/procurement/imports'));assert(user);
  const {default:sharp}=await import('sharp'),bytes=await sharp({create:{width:4,height:4,channels:3,background:'#456'}}).png().toBuffer();
  const source=await savePurchaseImportSource(user,{bytes,mimeType:'image/png',name:'合成固定供应商原图.png',sha256:createHash('sha256').update(bytes).digest('hex'),text:'合成待核对桶装酒明细'});
  const row={sourceRowId:'fixed-supplier-row-1',beerId:'fixed-normal',supplierId:'',supplierVersion:0,liters:20,count:1,purchasePrice:'',
   logistics:'reserved',settlementTerms:'',settlementOverrideConfirmed:false,identityConfirmed:true,packagingConfirmed:true,priceBasisConfirmed:true,newSupplier:{name:selected.name}};
  const context={params:Promise.resolve({id:source._id})};
  const confirmation=()=>purchaseImportApi.POST(req('/api/procurement/imports/'+source._id+'/confirm',{revision:0,confirmed:true,rows:[row]}),context);
  const before=await records(),beforeBusiness=await business(),beforeSource=await db.collection('purchase_import_sources').findOne({_id:source._id});
  const failed=await output(await confirmation(),400);assert.match(failed.message,/固定供应商/);
  assert.deepEqual(await records(),before);assert.deepEqual(await business(),beforeBusiness);
  assert.deepEqual(await db.collection('purchase_import_sources').findOne({_id:source._id}),beforeSource);
  const session=client.startSession();try{
   await assert.rejects(()=>session.withTransaction(()=>insertReviewedPurchaseSuppliers(db,session,[{id:'synthetic-forged-fixed-name',name:selected.name}],user)),/固定供应商/);
  }finally{await session.endSession();}
  assert.deepEqual(await records(),before);assert.deepEqual(await business(),beforeBusiness,'the commit guard cannot create a parallel ID for a fixed name');
  await install();const stable=await records();const created=await output(await confirmation());
  assert.deepEqual(created.result.createdSupplierIds,[]);assert.equal(created.state.purchases.length,1);
  assert.equal(created.state.purchases[0].supplierId,selected.id);assert.equal(created.state.purchases[0].supplierName,selected.name);
  const after=await records();assert.equal(after.length,stable.length);
  for(const original of stable){const saved=after.find((item:any)=>item._id===original._id);assert(saved);
   if(original._id===selected.id){
    assert(saved.updatedAt instanceof Date);
    assert.deepEqual(saved,{...original,beerIds:[...original.beerIds,row.beerId],version:original.version+1,
     purchaseLinkRevisions:(original.purchaseLinkRevisions??0)+1,purchaseAuthorizationFence:(original.purchaseAuthorizationFence??0)+1,
     updatedAt:saved.updatedAt,updatedBy:user.id},'the first confirmed supply link updates only its canonical supplier');
   }else assert.deepEqual(saved,original);
  }
  assert.equal(await db.collection('suppliers').countDocuments({name:selected.name}),1);
  assert.equal(created.state.kegs.length,0);assert.equal(await db.collection('kegs').countDocuments(),0);
 });
 await scenario('supplier reads derive the fixed marker, enforce view permissions and never write or disclose contacts to view-only staff',async()=>{
  await db.collection('suppliers').updateOne({_id:FIXED_SUPPLIERS[0].id as any},{$set:{contact:'合成私密联系人',phone:'synthetic-phone',wechat:'synthetic-wechat',notes:'合成私密备注'},$unset:{fixedSupplier:''}});
  await db.collection('suppliers').updateOne({_id:FIXED_SUPPLIERS[1].id as any},{$set:{status:'inactive'}});
  const before=await records(),beforeBusiness=await business();
  const optionsPath='/api/suppliers?view=order-options';
  await output(await supplierApi.GET(req(optionsPath,undefined,'anonymous')),401);
  await output(await supplierApi.GET(req(optionsPath,undefined,'blocked')),403);
  const options=await output(await supplierApi.GET(req(optionsPath,undefined,'viewer')));
  type OrderOption={_id:string;name:string;status:string;version:number;settlementTerms:string};
  const expected:OrderOption[]=before;
  const activeOptions=expected.filter(row=>row.status==='active')
   .map(({_id,name,status,version,settlementTerms})=>({_id,name,status,version,settlementTerms}))
   .sort((a,b)=>Buffer.compare(Buffer.from(a.name),Buffer.from(b.name)));
  assert.deepEqual(options.suppliers,activeOptions);
  await output(await supplierApi.GET(req('/api/suppliers',undefined,'anonymous')),401);
  await output(await supplierApi.GET(req('/api/suppliers',undefined,'blocked')),403);
  for(const who of ['admin','viewer']){const data=await output(await supplierApi.GET(req('/api/suppliers',undefined,who)));
   assert.equal(data.suppliers.length,24);assert.equal(data.admin,who==='admin');
   for(const expected of FIXED_SUPPLIERS){const shown=data.suppliers.find((row:any)=>row._id===expected.id);assert(shown);assert.equal(shown.fixedSupplier,true);assert.equal(shown.name,expected.name);}
   if(who==='viewer')for(const row of data.suppliers)for(const field of ['contact','phone','wechat','notes'])assert(!Object.hasOwn(row,field));
  }
  assert.deepEqual(await records(),before);assert.deepEqual(await business(),beforeBusiness);
 });
 await scenario('fixed names cannot change while contacts and settlement retain ordinary permissions, versioning and same-origin checks',async()=>{
  const selected=await fixedRecord(4),before=await records(),beforeBusiness=await business();
  await output(await supplierApi.POST(req('/api/suppliers',{...form(selected),name:'合成改名'})),400);
  await output(await supplierApi.POST(req('/api/suppliers',{...form(selected),contact:'无权限修改'},'viewer')),403);
  await output(await supplierApi.POST(req('/api/suppliers',form(selected),'admin','https://untrusted.invalid')),403);
  assert.deepEqual(await records(),before);assert.deepEqual(await business(),beforeBusiness);
  const updated={...form(selected),contact:'合成联系人',settlementTerms:'monthly',notes:'合成维护备注'};
  await output(await supplierApi.POST(req('/api/suppliers',updated)));
  const saved=await fixedRecord(4);assert.equal(saved.name,selected.name);assert.equal(saved.version,selected.version+1);
  assert.equal(saved.contact,'合成联系人');assert.equal(saved.settlementTerms,'monthly');
  const stable=await records(),stableBusiness=await business();await output(await supplierApi.POST(req('/api/suppliers',updated)),409);
  assert.deepEqual(await records(),stable);assert.deepEqual(await business(),stableBusiness);
 });
 await scenario('the original order API accepts a permanent supplier without receiving inventory, and synthetic cleanup/login preserve fixed records',async()=>{
  const selected=await fixedRecord(17);await output(await supplierApi.POST(req('/api/suppliers',{...form(selected),contact:'合成永久联系人',settlementTerms:'monthly'})));
  const custom=await output(await supplierApi.POST(req('/api/suppliers',{...form(selected),id:'',version:0,name:'合成待清理供应商',contact:'',settlementTerms:''})));
  assert(custom.id&&!FIXED_SUPPLIER_IDS.includes(custom.id));
  const revision=(await readStore('admin')).revision;
  const created=await output(await storeApi.POST(req('/api/store',{type:'purchaseCreate',revision,payload:{beerId:'fixed-normal',supplierId:selected._id,liters:20,count:2,logistics:'reserved',purchasePrice:''}})));
  assert.equal(created.state.purchases.length,1);assert.equal(created.state.purchases[0].supplierId,selected._id);
  assert.equal(created.state.purchases[0].supplierName,selected.name);assert.equal(created.state.purchases[0].settlementTerms,'monthly');
  assert.equal(created.state.kegs.length,0);assert.equal(await db.collection('kegs').countDocuments(),0);
  const before=await db.collection('suppliers').find({_id:{$in:[...FIXED_SUPPLIER_IDS]} as any}).sort({_id:1}).toArray();
  await db.collection('suppliers').deleteMany(fixedSupplierCleanupFilter() as any);
  assert.equal(await db.collection('suppliers').countDocuments(),24);assert.equal(await db.collection('suppliers').countDocuments({_id:custom.id}),0);
  const beforeBusiness=await business();await initializeStore();
  await output(await authApi.POST(req('/api/auth',{action:'login',username:'admin',password})));
  await output(await authApi.POST(req('/api/auth',{action:'setup',username:'replacement-owner',password})),409);
  assert.deepEqual(await records(),before);assert.deepEqual(await business(),beforeBusiness);
  assert.equal((await readStore('admin')).state.purchases[0].supplierId,selected._id);
 });
 assert.equal(externalCalls,0);console.log('PASS fixed suppliers: immutable 24 masters, transactional insert-only installation, conflicts roll back, original supplier/order permissions and versions, cleanup and login preservation. Random isolated loopback database only.');
}finally{globalThis.fetch=originalFetch;assert.equal(db.databaseName,database);await db.dropDatabase();await client.close();}
