import type {Db,Collection} from 'mongodb';
import {createHash} from 'node:crypto';
import {trustedClientKey} from './request-security';

export class LoginThrottleError extends Error {
 constructor(readonly retryAfter:number){super('尝试次数过多，请'+retryAfter+'秒后再试');}
}
type Attempt={_id:string;count:number;expiresAt:Date};
type Limits={limit?:number;windowMs?:number;now?:Date};
export const accountAttemptKey=(username:string)=>'login:account:'+createHash('sha256').update(username).digest('hex');

/** A missing record or expired window is reset by the same atomic write that reserves the attempt. */
export async function reserveAttempt(collection:Collection<Attempt>,key:string,{limit=10,windowMs=15*60000,now=new Date()}:Limits={}):Promise<void>{
 const active={$gt:['$expiresAt',now]};
 const update=[{$set:{
  count:{$cond:[active,{$add:[{$ifNull:['$count',0]},1]},1]},
  expiresAt:{$cond:[active,'$expiresAt',new Date(now.getTime()+windowMs)]},
 }}];
 let attempt:Attempt|null;
 try{
  attempt=await collection.findOneAndUpdate({_id:key},update,{upsert:true,returnDocument:'after'});
 }catch(error){
  if(!(error instanceof Error&&'code' in error&&error.code===11000))throw error;
  attempt=await collection.findOneAndUpdate({_id:key},update,{returnDocument:'after'});
 }
 if(!attempt||attempt.count>limit){
  const retryMs=attempt?attempt.expiresAt.getTime()-now.getTime():windowMs;
  throw new LoginThrottleError(Math.max(1,Math.ceil(retryMs/1000)));
 }
}
export function reserveLoginAttempt(db:Db,key:string,options?:Limits){
 return reserveAttempt(db.collection<Attempt>('login_attempts'),key,options);
}
export async function reserveEmployeeLogin(db:Db,request:Request,username:string){
 await reserveLoginAttempt(db,'login:global',{limit:200,windowMs:60000});
 const client=trustedClientKey(request);
 if(client)await reserveLoginAttempt(db,'login:ip:'+client,{limit:30});
 await reserveLoginAttempt(db,accountAttemptKey(username));
}
