import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';

// These fixtures are synthetic cloud-side records, never a user's local database.
const database='taproom_account_setup_'+randomUUID().replaceAll('-','');
process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial}=await import('../lib/domain');
const {passwordHash}=await import('../lib/auth');
const auth=await import('../app/api/auth/route');
const db=await getDb(),client=await getClient(),base='http://127.0.0.1:3000';
const password='synthetic-'+randomUUID();
const request=(body?:unknown,origin=base)=>new Request(origin+'/api/auth',{
 method:body?'POST':'GET',
 headers:{Origin:origin,Host:new URL(origin).host,'Content-Type':'application/json'},
 ...(body?{body:JSON.stringify(body)}:{})
});
const setup=(username:string,origin=base)=>auth.POST(request({action:'setup',username,password},origin));
const collections=['users','store_meta','beers','auth_sessions'] as const;
async function reset(){for(const name of collections)await db.collection(name).deleteMany({});}
async function snapshot(){return Promise.all(collections.map(async name=>[name,await db.collection(name).find({}).sort({_id:1}).toArray()]));}
async function hasSetup(){const response=await auth.GET(request());assert.equal(response.status,200);return (await response.json()).setup;}

try{
 await createIndexes(db);
 await test('An empty isolated database offers first administrator setup without writing records',async()=>{
  await reset();const before=await snapshot();assert.equal(await hasSetup(),true);assert.deepEqual(await snapshot(),before);
 });
 await test('First administrator setup still requires a loopback request origin',async()=>{
  await reset();assert.equal((await setup('remote-owner','http://test.example')).status,403);assert.equal(await hasSetup(),true);assert.equal(await db.collection('users').countDocuments(),0);
 });
 await test('Fresh setup commits one administrator and the shared store; a repeat cannot change either',async()=>{
  await reset();const response=await setup('first-owner');assert.equal(response.status,200);assert(response.headers.get('set-cookie'));
  const account=await db.collection('users').findOne({_id:'admin' as any});assert(account);assert.equal(account.username,'first-owner');assert.notEqual(account.mustChangePassword,true);
  assert.equal((await db.collection('store_meta').findOne({_id:'main' as any}))?.owner,'admin');
  assert.equal(await db.collection('beers').countDocuments(),4);assert.equal(await db.collection('auth_sessions').countDocuments(),1);assert.equal(await hasSetup(),false);
  const before=await snapshot();const repeated=await setup('unexpected-replacement');assert.equal(repeated.status,409);assert.equal(repeated.headers.get('set-cookie'),null);assert.deepEqual(await snapshot(),before);
 });
 await test('Store login issues an absolute 24-hour or 30-day session and logout revokes it',async()=>{
  await reset();
  const username='session-employee';
  await db.collection('users').insertOne({_id:'staff-test' as any,username,role:'staff',passwordHash:passwordHash(password)});
  const login=(choice:Record<string,unknown>)=>auth.POST(request({action:'login',username,password,...choice}));
  assert.equal((await login({rememberMe:'true'})).status,400);
  assert.equal(await db.collection('auth_sessions').countDocuments(),0);
  for(const [choice,seconds] of [[{},86400],[{rememberMe:false},86400],[{rememberMe:true},2592000]] as const){
   const before=Date.now();
   const response=await login(choice);
   assert.equal(response.status,200);
   const header=response.headers.get('set-cookie');
   assert(header);
   assert(header.split('; ').includes('Max-Age='+seconds));
   const cookie=header.split(';')[0];
   const signedRequest=request();
   signedRequest.headers.set('cookie',cookie);
   assert.equal((await (await auth.GET(signedRequest)).json()).user.id,'staff-test');
   const session=await db.collection('auth_sessions').findOne({userId:'staff-test'});
   assert(session);
   const expires=session.expiresAt.getTime();
   assert(expires>=before+seconds*1000 && expires<=Date.now()+seconds*1000);
   assert.equal((await (await auth.GET(signedRequest)).json()).user.id,'staff-test');
   assert.equal((await db.collection('auth_sessions').findOne({_id:session._id}))?.expiresAt.getTime(),expires);
   if(seconds===86400){
    await db.collection('auth_sessions').updateOne({_id:session._id},{$set:{expiresAt:new Date(Date.now()-1)}});
    assert.equal((await (await auth.GET(signedRequest)).json()).user,null);
   }
   const logout=request({action:'logout'});
   logout.headers.set('cookie',cookie);
   const loggedOut=await auth.POST(logout);
   assert.equal(loggedOut.status,200);
   assert.match(loggedOut.headers.get('set-cookie')||'',/Max-Age=0/);
   assert.equal((await (await auth.GET(signedRequest)).json()).user,null);
   assert.equal(await db.collection('auth_sessions').countDocuments(),0);
  }
 });
 await test('An initialized store with a non-admin owner ID never offers or accepts setup',async()=>{
  await reset();const state=initial('boss');
  await db.collection('store_meta').insertOne({_id:'main' as any,owner:'boss',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
  await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id as any,order})));
  await db.collection('users').insertOne({_id:'boss' as any,username:'existing-owner',role:'admin',passwordHash:passwordHash(password),mustChangePassword:false});
  const before=await snapshot();assert.equal(await hasSetup(),false);assert.equal((await setup('unexpected-admin')).status,409);assert.deepEqual(await snapshot(),before);
 });
 await test('Existing accounts without store metadata do not permit a second initialization',async()=>{
  await reset();await db.collection('users').insertOne({_id:'existing-worker' as any,username:'existing-worker',role:'staff',passwordHash:passwordHash(password),mustChangePassword:true});
  const before=await snapshot();assert.equal(await hasSetup(),false);assert.equal((await setup('unexpected-admin')).status,409);assert.deepEqual(await snapshot(),before);
  assert.equal((await db.collection('users').findOne({_id:'existing-worker' as any}))?.mustChangePassword,true);
 });
 await test('Existing store metadata without accounts fails closed instead of creating a new owner',async()=>{
  await reset();await db.collection('store_meta').insertOne({_id:'main' as any,owner:'missing-owner',revision:0});
  const before=await snapshot();assert.equal(await hasSetup(),false);assert.equal((await setup('unexpected-admin')).status,409);assert.deepEqual(await snapshot(),before);
 });
 await test('Concurrent first setup commits exactly one account, store and session',async()=>{
  await reset();const responses=await Promise.all([setup('race-owner-one'),setup('race-owner-two')]);assert.deepEqual(responses.map(response=>response.status).sort(),[200,409]);
  const winner=responses.findIndex(response=>response.status===200),loser=responses[1-winner];assert.equal(loser.headers.get('set-cookie'),null);
  assert.equal(await db.collection('users').countDocuments(),1);assert.equal(await db.collection('store_meta').countDocuments(),1);assert.equal(await db.collection('beers').countDocuments(),4);assert.equal(await db.collection('auth_sessions').countDocuments(),1);
  assert.equal((await db.collection('users').findOne({_id:'admin' as any}))?.username,winner===0?'race-owner-one':'race-owner-two');assert.equal(await hasSetup(),false);
 });
 await test('A store initialization write failure rolls back the administrator and issues no session',async()=>{
  await reset();const beer=initial('admin').beers[0];await db.collection('beers').insertOne({...beer,_id:beer.id as any,order:0});
  const before=await snapshot();const response=await setup('failed-owner');assert.equal(response.status,503);assert.equal(response.headers.get('set-cookie'),null);assert.deepEqual(await snapshot(),before);
  assert.equal(await db.collection('users').countDocuments(),0);assert.equal(await db.collection('store_meta').countDocuments(),0);assert.equal(await db.collection('auth_sessions').countDocuments(),0);
 });
}finally{
 assert.equal(db.databaseName,database);await db.dropDatabase();await client.close();
}
