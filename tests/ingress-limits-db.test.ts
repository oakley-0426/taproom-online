import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {MongoClient} from 'mongodb';
import {reserveLoginAttempt,LoginThrottleError} from '../lib/login-throttle';
import {reserveProviderWork,ProviderBudgetError} from '../lib/provider-budget';

// A random short-lived database on a separately supplied local synthetic replica set.
const address=new URL(process.env.MONGODB_URI||'');
assert.equal(address.protocol,'mongodb:');
assert(['localhost','127.0.0.1','[::1]'].includes(address.hostname)&&!address.username&&!address.password);
assert(address.searchParams.get('replicaSet'));
const client=new MongoClient(address.href);
const name='taproom_ingress_limits_'+randomUUID().replaceAll('-',''), db=client.db(name);
const now=new Date();
try{
 await client.connect();
 const attempts=await Promise.allSettled(Array.from({length:24},()=>reserveLoginAttempt(db,'fixture',{limit:3,windowMs:60000,now})));
 assert.equal(attempts.filter(a=>a.status==='fulfilled').length,3);
 for(const result of attempts)if(result.status==='rejected'){
  assert(result.reason instanceof LoginThrottleError);assert.equal(result.reason.retryAfter,60);
 }
 await reserveLoginAttempt(db,'fixture',{limit:3,windowMs:60000,now:new Date(+now+60001)});
 process.env.APP_PROVIDER_CONCURRENT='2';process.env.APP_PROVIDER_ACCOUNT_HOURLY='2';
 const request=new Request('http://localhost/provider');
 const slots=await Promise.allSettled(['a','b','c','d'].map(subject=>reserveProviderWork(request,subject,{db,now})));
 assert.equal(slots.filter(r=>r.status==='fulfilled').length,2);
 for(const slot of slots){if(slot.status==='fulfilled')await slot.value();else assert(slot.reason instanceof ProviderBudgetError);}
 for(let i=0;i<2;i++)await (await reserveProviderWork(request,'individual',{db,now}))();
 await assert.rejects(reserveProviderWork(request,'individual',{db,now}),ProviderBudgetError);
 await (await reserveProviderWork(request,'individual',{db,now:new Date(+now+3600001)}))();
 // An expired worker may release only its old lease. A replacement worker retains its reservations.
 const previous=await reserveProviderWork(request,'worker',{db,now});
 const replacement=await reserveProviderWork(request,'worker',{db,now:new Date(+now+16*60000)});
 await previous();
 assert.equal(await db.collection('login_attempts').countDocuments({leaseOwner:{$exists:true}}),2);
 await replacement();
 assert.equal(await db.collection('login_attempts').countDocuments({leaseOwner:{$exists:true}}),0);
 console.log('PASS atomic concurrent admission, cooldown, provider quotas and ownership-safe lease recovery.');
}finally{try{await db.dropDatabase();}finally{await client.close();}}
