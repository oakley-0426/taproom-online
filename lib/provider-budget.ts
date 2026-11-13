import type {Db} from 'mongodb';
import {createHash,randomUUID} from 'node:crypto';
import {getDb} from '../scripts/mongo.mjs';
import {reserveLoginAttempt,LoginThrottleError} from './login-throttle';
import {trustedClientKey} from './request-security';

export class ProviderBudgetError extends Error{readonly status=429;constructor(){super('联网处理繁忙或已达本时段请求预算，请稍后重试；当前填写内容已保留');}}
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const limit=(key:string,fallback:number,maximum:number)=>{const raw=process.env[key];if(raw===undefined||raw==='')return fallback;const value=Number(raw);if(!/^\d+$/.test(raw)||!Number.isSafeInteger(value)||value<1||value>maximum)throw Error('联网预算配置无效');return value;};
export function providerBudgetPolicy(){return {
 accountHourly:limit('APP_PROVIDER_ACCOUNT_HOURLY',120,1000),sourceHourly:limit('APP_PROVIDER_SOURCE_HOURLY',240,2000),globalDaily:limit('APP_PROVIDER_GLOBAL_DAILY',1200,10000),concurrent:limit('APP_PROVIDER_CONCURRENT',4,16),leaseMs:15*60000,
};}
type Lease={_id:string;count:number;expiresAt:Date;leaseOwner?:string};
/** Persisted slots survive workers/restarts. A crashed holder expires after the bounded lease. */
async function lease(db:Db,prefix:string,slots:number,owner:string,now:Date,leaseMs:number){
 const collection=db.collection<Lease>('login_attempts');
 for(let slot=0;slot<slots;slot++){
  const id=prefix+':'+slot,expired={$lte:[{$ifNull:['$expiresAt',new Date(0)]},now]};
  const update=[{$set:{leaseOwner:{$cond:[expired,owner,'$leaseOwner']},expiresAt:{$cond:[expired,new Date(now.getTime()+leaseMs),'$expiresAt']},count:1}}];
  let result:Lease|null;
  try{result=await collection.findOneAndUpdate({_id:id},update,{upsert:true,returnDocument:'after'});}catch(error:any){if(error?.code!==11000)throw error;result=await collection.findOneAndUpdate({_id:id},update,{returnDocument:'after'});}
  if(result?.leaseOwner===owner)return id;
 }
 throw new ProviderBudgetError();
}
/** Call only after authentication and duplicate/cache checks, immediately before provider work. */
export async function reserveProviderWork(request:Request,subject:string,options:{db?:Db;now?:Date}={}):Promise<()=>Promise<void>>{
 if(!process.env.APP_PUBLIC_ORIGIN&&process.env.APP_DEPLOYMENT_ENV!=='production'&&!options.db)return async()=>{};
 request.signal.throwIfAborted();const db=options.db??await getDb(),policy=providerBudgetPolicy(),now=options.now??new Date(),owner=randomUUID(),ids:string[]=[];
 const release=async()=>{await db.collection('login_attempts').deleteMany({_id:{$in:ids as any},leaseOwner:owner});};
 try{
  ids.push(await lease(db,'provider:lease:global',policy.concurrent,owner,now,policy.leaseMs));
  ids.push(await lease(db,'provider:lease:account:'+hash(subject),2,owner,now,policy.leaseMs));
  await reserveLoginAttempt(db,'provider:requests:account:'+hash(subject),{limit:policy.accountHourly,windowMs:3600000,now});
  const source=trustedClientKey(request);if(source)await reserveLoginAttempt(db,'provider:requests:source:'+source,{limit:policy.sourceHourly,windowMs:3600000,now});
  await reserveLoginAttempt(db,'provider:requests:global',{limit:policy.globalDaily,windowMs:24*3600000,now});
  request.signal.throwIfAborted();return release;
 }catch(error){await release().catch(()=>{});if(error instanceof LoginThrottleError)throw new ProviderBudgetError();throw error;}
}

export async function withProviderBudget<T>(request:Request,subject:string,work:()=>Promise<T>):Promise<T>{
 const release=await reserveProviderWork(request,subject);
 try{return await work();}finally{await release().catch(()=>{});}
}
