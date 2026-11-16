import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

process.env.MONGODB_DB='taproom_supplier_namespace_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial}=await import('../lib/domain');
const {staffOperationPermissions}=await import('../lib/permissions');
const {passwordHash,createSession,cookieName}=await import('../lib/auth');
const accounts=await import('../app/api/supplier-accounts/route');
const team=await import('../app/api/team/route');
const suppliers=await import('../app/api/suppliers/route');
const db=await getDb(),client=await getClient(),origin='http://localhost:3000';
const password='Synthetic-'+randomUUID()+'9';
const request=(path:string,body:unknown,token:string,key=randomUUID())=>new Request(origin+path,{method:'POST',headers:{Origin:origin,Host:'localhost:3000','Content-Type':'application/json',Cookie:cookieName+'='+token,'Idempotency-Key':key},body:JSON.stringify(body)});
const createMaster=async(id:string,name:string)=>{await db.collection('suppliers').insertOne({_id:id as any,name,status:'active',version:1,beerIds:[],contact:'',phone:'',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'',leadMin:null,leadMax:null});};
try{
 await createIndexes(db);const state=initial('owner');
 await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
 await db.collection('beers').insertMany(state.beers.map(beer=>({...beer,_id:beer.id as any})));
 await db.collection('users').insertMany([
  {_id:'owner' as any,username:'boss',role:'admin',passwordHash:passwordHash(password)},
  {_id:'manager' as any,username:'manager',role:'staff',templateId:'manager',allow:['employee.create'],deny:[],passwordHash:passwordHash(password)},
 ]);
 const owner=await createSession('owner'),manager=await createSession('manager');
 // Namespace checks require a creator authorized for every target grant.
 // The manager template's broader operational actions do not implicitly grant
 // either new, independently controlled staff operation permission.
 const ungrantable=await team.POST(request('/api/team',{username:'synthetic-before-grant',name:'合成员工',password,templateId:'staff',allow:[],deny:[]},manager));
 assert.equal(ungrantable.status,403);assert.equal(await db.collection('users').countDocuments({username:'synthetic-before-grant'}),0);
 await db.collection('users').updateOne({_id:'manager' as any},{$set:{allow:['employee.create',...staffOperationPermissions]}});
 const provision=(supplierId:string,extra:Record<string,unknown>={})=>accounts.POST(request('/api/supplier-accounts',{action:'create',supplierId,supplierVersion:1,password,...extra},owner));

 await createMaster('collision','BOSS');
 const collision=await provision('collision');assert.equal(collision.status,400);assert.match((await collision.json()).message,/内部登录名同名/);assert.equal(await db.collection('supplier_accounts').countDocuments({_id:'collision' as any}),0);

 await createMaster('vendor','Vendor.One');await createMaster('other','VendorXOne');
 const opened=await provision('vendor');assert.equal(opened.status,200,'punctuation in a supplier name is matched literally, not as regex syntax');
 const employee=await team.POST(request('/api/team',{username:'VENDOR.ONE',name:'合成员工',password,templateId:'staff',allow:[],deny:[]},manager));
 assert.equal(employee.status,400);assert.match((await employee.json()).message,/供应商账号同名/);assert.equal(await db.collection('users').countDocuments({username:'vendor.one'}),0);

 const rename=await suppliers.POST(request('/api/suppliers',{id:'vendor',version:1,name:'Boss',contact:'',phone:'',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'',leadMin:'',leadMax:'',beerIds:[],status:'active'},owner));
 assert.equal(rename.status,400);assert.match((await rename.json()).message,/内部登录名同名/);assert.equal((await db.collection('suppliers').findOne({_id:'vendor' as any}))?.name,'Vendor.One');

 await createMaster('case-duplicate','vendor.one');
 const reset=await provision('vendor',{action:'reset',accountVersion:1,password:password+'Reset9'});assert.equal(reset.status,400);assert.match((await reset.json()).message,/同名供应商/);
 const disabled=await provision('vendor',{action:'disable',accountVersion:1,disabled:true});assert.equal(disabled.status,200,'disabling an account remains possible even when its name is ambiguous');
 assert.equal((await db.collection('supplier_accounts').findOne({_id:'vendor' as any}))?.disabled,true);

 await createMaster('race','Concurrent.Vendor');
 const [supplierRace,employeeRace]=await Promise.all([
  provision('race'),
  team.POST(request('/api/team',{username:'concurrent.vendor',name:'并发合成员工',password,templateId:'staff',allow:[],deny:[]},manager)),
 ]);
 assert.equal([supplierRace,employeeRace].filter(result=>result.status===200).length,1,'the shared write fence must prevent cross-collection concurrent identity collisions');
 assert.equal(await db.collection('supplier_accounts').countDocuments({_id:'race' as any})+await db.collection('users').countDocuments({username:'concurrent.vendor'}),1);
 console.log('PASS: supplier/admin names remain disjoint across provision, reset, employee creation, supplier rename and concurrent transactions; regex punctuation stays literal and disabling remains available.');
}finally{await db.dropDatabase();await client.close();}
