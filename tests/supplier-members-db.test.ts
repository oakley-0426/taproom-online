import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
process.env.MONGODB_DB='taproom_supplier_members_'+randomUUID().replaceAll('-','');
process.env.APP_SESSION_COOKIE_NAME='supplier_members_employee';
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const core=await import('../lib/supplier-auth');
const employees=await import('../lib/auth');
const provision=await import('../app/api/supplier-accounts/route');
const auth=await import('../app/api/supplier/auth/route');
const password=await import('../app/api/supplier/password/route');
const members=await import('../app/api/supplier/members/route');
const media=await import('../lib/identity-media');
const {initial}=await import('../lib/domain');
const db=await getDb(),client=await getClient(),base='http://localhost:3000',initialPassword='Synthetic-Initial123',nextPassword='Synthetic-Changed456';
const request=(path:string,method='GET',input?:unknown,cookie='',key=randomUUID())=>new Request(base+path,{method,headers:{Origin:base,Host:'localhost:3000','Content-Type':'application/json','Idempotency-Key':key,...(cookie?{Cookie:cookie}:{})},...(input===undefined?{}:{body:JSON.stringify(input)})});
const token=(response:Response)=>{const c=response.headers.get('Set-Cookie');assert(c);return c.split(';')[0];};
async function login(name:string,pass=initialPassword){const response=await auth.POST(request('/api/supplier/auth','POST',{action:'login',loginName:name,password:pass}));assert.equal(response.status,200,await response.clone().text());return token(response);}
async function activate(name:string){const before=await login(name),response=await password.PATCH(request('/api/supplier/password','PATCH',{currentPassword:initialPassword,newPassword:nextPassword},before));assert.equal(response.status,200,await response.clone().text());return token(response);}
const mutate=(cookie:string,input:unknown,key=randomUUID())=>members.POST(request('/api/supplier/members','POST',input,cookie,key));
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
try{
 const state=initial('owner');await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});await db.collection('beers').insertMany(state.beers.map(beer=>({...beer,_id:beer.id as any})));
 await db.collection('users').insertOne({_id:'owner' as any,username:'boss',role:'admin',passwordHash:employees.passwordHash(initialPassword)});
 for(const id of ['alpha','beta','legacy'])await db.collection('suppliers').insertOne({_id:id as any,name:id+' supplier',status:'active',version:1,beerIds:[]});
 await db.collection('supplier_accounts').createIndex({supplierId:1},{unique:true,name:'unique_supplier_account'});
 const legacyHash=core.hashSupplierPassword(initialPassword);await db.collection('supplier_accounts').insertOne({_id:'legacy' as any,supplierId:'legacy',realm:'supplier',passwordHash:legacyHash,passwordVersion:1,version:1,disabled:false,mustChangePassword:false,createdAt:new Date(),createdBy:'owner'});
 await createIndexes(db);await createIndexes(db);assert(!(await db.collection('supplier_accounts').listIndexes().toArray()).some((index:any)=>index.name==='unique_supplier_account'));assert.equal((await db.collection('supplier_accounts').findOne({_id:'legacy' as any}))?.passwordHash,legacyHash);
 const legacyCookie=await login('legacy supplier');const legacyActor=await core.supplierActor(request('/supplier','GET',undefined,legacyCookie));assert.equal(legacyActor?.memberId,'legacy');assert.equal(legacyActor?.supplierRole,'admin');
 const employeeCookie=employees.cookieName+'='+await employees.createSession('owner');const ids:Record<string,string>={};
 for(const sid of ['alpha','beta']){const key=randomUUID(),body={action:'create',supplierId:sid,supplierVersion:1,loginName:sid+'.admin',password:initialPassword};const response=await provision.POST(request('/api/supplier-accounts','POST',body,employeeCookie,key));assert.equal(response.status,200,await response.clone().text());const data=await response.json();ids[sid]=data.account.id;assert.notEqual(ids[sid],sid);assert.equal((await provision.POST(request('/api/supplier-accounts','POST',body,employeeCookie,key))).status,200);}
 const alpha=await activate('alpha.admin'),beta=await activate('beta.admin');
 const suppliersApi=await import('../app/api/suppliers/route');const renameCollision=await suppliersApi.POST(request('/api/suppliers','POST',{id:'alpha',version:1,name:'legacy supplier',contact:'',phone:'',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'',leadMin:'',leadMax:'',beerIds:[],status:'active'},employeeCookie));assert.equal(renameCollision.status,400);assert.match((await renameCollision.json()).message,/历史登录账号同名/);

 await db.collection('suppliers').updateOne({_id:'alpha' as any},{$set:{name:'Renamed alpha'}});assert.equal((await core.supplierActor(request('/supplier','GET',undefined,await login('alpha.admin',nextPassword))))?.supplierId,'alpha');
 const create={action:'create',loginName:'alpha.operator',displayName:'合成运营',role:'operator',password:initialPassword},key=randomUUID();const opened=await mutate(alpha,create,key);assert.equal(opened.status,200,await opened.clone().text());const operatorId=(await opened.json()).member.id;const replay=await mutate(alpha,create,key);assert.equal((await replay.json()).reused,true);assert.equal((await mutate(alpha,{...create,displayName:'different'},key)).status,409);
 const operator=await activate('alpha.operator');assert.equal((await members.GET(request('/api/supplier/members','GET',undefined,operator))).status,403);assert.equal((await mutate(operator,create)).status,403);assert.equal((await mutate(alpha,{...create,supplierId:'beta'})).status,400);
 assert.equal((await mutate(alpha,{action:'disable',memberId:ids.beta,accountVersion:2,disabled:true})).status,409);
 assert.equal((await mutate(beta,{action:'disable',memberId:ids.beta,accountVersion:2,disabled:true})).status,400,'last active admin cannot disable itself');
 const upload={type:'image/png',dataBase64:png,version:0};
 assert.equal((await media.supplierMedia(request('/api/supplier/media/logo','PUT',upload,operator),'logo')).status,403);
 const logo=await media.supplierMedia(request('/api/supplier/media/logo','PUT',upload,alpha),'logo');assert.equal(logo.status,200,await logo.clone().text());assert.equal((await media.supplierMedia(request('/api/supplier/media/logo','GET',undefined,operator),'logo')).status,200);assert.equal((await media.supplierMedia(request('/api/supplier/media/logo','GET',undefined,beta),'logo')).status,404);
 assert.equal((await media.supplierMedia(request('/api/supplier/media/avatar','PUT',upload,operator),'avatar')).status,200);assert.equal((await media.supplierMedia(request('/api/supplier/media/avatar','GET',undefined,alpha),'avatar')).status,404);assert.equal((await media.supplierMedia(request('/api/supplier/media/avatar','GET',undefined,operator),'avatar')).status,200);
 assert.equal((await media.supplierMedia(request('/api/supplier/media/avatar','PUT',{...upload,type:'image/jpeg'},alpha),'avatar')).status,400);assert.equal((await media.supplierMedia(request('/api/supplier/media/avatar','PUT',{...upload,supplierId:'beta'},alpha),'avatar')).status,400);assert.equal((await media.internalAvatar(request('/api/account/avatar','PUT',upload,operator))).status,401);assert.equal((await media.internalAvatar(request('/api/account/avatar','PUT',upload,employeeCookie))).status,200);
 const stale=await core.supplierActor(request('/supplier','GET',undefined,operator));assert(stale);const promotion=await mutate(alpha,{action:'update',memberId:operatorId,accountVersion:2,displayName:'合成管理员',role:'admin'});assert.equal(promotion.status,200);assert.equal(await core.supplierActor(request('/supplier','GET',undefined,operator)),null);
 const txn=client.startSession();try{await assert.rejects(()=>txn.withTransaction(async()=>{await core.authorizeSupplierCommit(db,txn,stale);}));}finally{await txn.endSession();}
 const secondAdmin=await login('alpha.operator',nextPassword);const results=await Promise.all([mutate(alpha,{action:'disable',memberId:operatorId,accountVersion:3,disabled:true}),mutate(secondAdmin,{action:'disable',memberId:ids.alpha,accountVersion:2,disabled:true})]);assert.equal(results.filter(r=>r.status===200).length,1);assert.equal(await db.collection('supplier_accounts').countDocuments({supplierId:'alpha',disabled:false,supplierRole:'admin'}),1);
 assert.equal(await db.collection('kegs').countDocuments(),0);assert.equal((await db.collection('store_meta').findOne({_id:'main' as any}))?.revision,0);
 console.log('PASS supplier member IDs/logins, legacy preservation, roles, admin floor, concurrent revocation, direct API isolation, avatar/Logo ownership and image validation in random DB');
}finally{await db.dropDatabase();await client.close();}
