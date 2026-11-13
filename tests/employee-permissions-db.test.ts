import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
process.env.MONGODB_DB='taproom_permissions_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {createSession,passwordHash,actor}=await import('../lib/auth');
const {initial}=await import('../lib/domain');
const team=await import('../app/api/team/route');
const store=await import('../app/api/store/route');
const account=await import('../app/api/account/route');
const {authorizeCommit}=await import('../lib/authorization');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
const req=(path:string,method:string,body:any,token:string)=>new Request(base+path,{method,headers:{Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+token,'Idempotency-Key':randomUUID()},...(body===undefined?{}:{body:JSON.stringify(body)})});
try{
 await createIndexes(db);const s=initial('boss');await db.collection('store_meta').insertOne({_id:'main' as any,owner:s.owner,businessDay:s.businessDay,closedDays:[],nextKeg:1,revision:0});await db.collection('beers').insertMany(s.beers.map(b=>({...b,_id:b.id as any})));
 await db.collection('users').insertOne({_id:'boss' as any,username:'boss',role:'admin',passwordHash:passwordHash(randomUUID())});
 const boss=await createSession('boss'),password=randomUUID(),send=(p:any,method='PATCH',token=boss)=>team[method as 'POST'|'PATCH'](req('/api/team',method,p,token));
 assert.equal((await send({username:'worker',name:'员工',password,templateId:'staff',allow:['inventory.receive'],deny:[]},'POST')).status,200);
 let worker:any=await db.collection('users').findOne({username:'worker'});const old=await createSession(String(worker._id));
 assert.equal((await store.GET(req('/api/store','GET',undefined,old))).status,403);
 assert.equal((await account.PATCH(req('/api/account','PATCH',{currentPassword:password,newPassword:password+'new'},old))).status,200);
 assert.equal(await actor(req('/api/account','GET',undefined,old)),null);
 const token=await createSession(String(worker._id),1);const u=await actor(req('/api/account','GET',undefined,token));assert(u);
 assert.equal((await send({action:'grant',userId:worker._id,version:1,name:'员工',templateId:'staff',allow:['inventory.receive'],deny:['inventory.receive']})).status,200);
 assert(!(await actor(req('/api/account','GET',undefined,token)))!.permissions.includes('inventory.receive'));
 const session=client.startSession();try{await assert.rejects(()=>session.withTransaction(()=>authorizeCommit(db,session,u!,['inventory.receive'])),/权限/);}finally{await session.endSession();}
 const receipt={type:'receive',revision:0,payload:{beerId:'fixed-normal',produced:s.businessDay,expires:'2099-01-01',arrived:s.businessDay,liters:20,count:1}};
 assert.equal((await store.POST(req('/api/store','POST',receipt,token))).status,403);assert.equal(await db.collection('kegs').countDocuments(),0);
 assert.equal((await send({action:'reset',userId:'boss',version:0,password:randomUUID()})).status,403);
 assert.equal((await send({username:'manager',name:'店长',password:randomUUID(),templateId:'manager',allow:['employee.create','employee.grant','employee.reset','employee.disable','employee.view'],deny:[]},'POST')).status,200);
 const manager:any=await db.collection('users').findOne({username:'manager'});await db.collection('users').updateOne({_id:manager._id},{$set:{mustChangePassword:false}});const managerToken=await createSession(String(manager._id));
 assert.equal((await send({action:'reset',userId:'boss',version:0,password:randomUUID()},'PATCH',managerToken)).status,403);
 assert.equal((await send({action:'grant',userId:manager._id,version:1,name:'提权',templateId:'manager',allow:['employee.managers'],deny:[]},'PATCH',managerToken)).status,403);
 worker=await db.collection('users').findOne({username:'worker'});
 assert.equal((await send({action:'grant',userId:worker._id,version:worker.permissionVersion,name:'员工',templateId:'staff',allow:['inventory.receive'],deny:[]})).status,200);
 for(const extra of [{beerId:'',name:'new',brewery:'brew'}, {imageUrl:'/api/beer-images/'+randomUUID()}, {slot:'A1'}]){
  assert.equal((await store.POST(req('/api/store','POST',{...receipt,payload:{...receipt.payload,...extra}},token))).status,403);
  assert.equal(await db.collection('kegs').countDocuments(),0);assert.equal(await db.collection('beers').countDocuments(),4);
 }
 await db.collection('users').insertOne({_id:'viewer' as any,username:'viewer',templateId:'readonly',allow:['catalog.view','supplier.view'],deny:[],role:'staff'});const viewer=await createSession('viewer');
 const catalog=await import('../app/api/catalog/route'),suppliers=await import('../app/api/suppliers/route'),files=await import('../app/api/catalog/files/[id]/route');
 await db.collection('suppliers').insertOne({_id:'secret-supplier' as any,name:'supplier',contact:'SECRET_CONTACT',phone:'SECRET_PHONE',notes:'SECRET_NOTE'});
 const response=await suppliers.GET(req('/api/suppliers','GET',undefined,viewer));assert.equal(response.status,200);assert(!JSON.stringify(await response.json()).includes('SECRET'));
 const worksheet=await catalog.GET(req('/api/catalog','GET',undefined,viewer));assert.equal(worksheet.status,200);const rows=(await worksheet.json()).rows;assert(rows.every((r:any)=>r.values[28]===''&&r.values[29]===''));
 assert.equal((await files.GET(req('/api/catalog/files/'+('0'.repeat(64)),'GET',undefined,viewer),{params:Promise.resolve({id:'0'.repeat(64)})})).status,403);
 worker=await db.collection('users').findOne({username:'worker'});
 assert.equal((await send({action:'disable',userId:worker._id,version:worker.permissionVersion,disabled:true})).status,200);assert.equal(await actor(req('/api/account','GET',undefined,token)),null);
 assert.equal(await db.collection('auth_sessions').countDocuments({userId:worker._id}),0);
 const audits=await db.collection('permission_audit').find({}).toArray();assert(audits.length>=4);assert(!JSON.stringify(audits).includes(password));assert(!JSON.stringify(audits).includes('passwordHash'));
 console.log('PASS: isolated Mongo employee lifecycle, initial password, deny on old sessions, long-task revoke fence, atomic rejection, owner/self-escalation protection and password-free audit.');
}finally{await db.dropDatabase();await client.close();}
