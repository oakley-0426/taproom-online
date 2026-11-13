import {getDb,getClient} from '@/scripts/mongo.mjs';
import type {Db,ClientSession} from 'mongodb';
import {initializeStore} from '@/db/store';
import {FixedSupplierConflictError} from '@/lib/fixed-suppliers-db';
import {actor,passwordHash,verifyPassword,loginCookie,sessionCookie,revoke,sameOrigin} from '@/lib/auth';
import {readBoundedJson,RequestInputError,localSetupRequest} from '@/lib/request-security';
import {reserveEmployeeLogin,accountAttemptKey,LoginThrottleError} from '@/lib/login-throttle';
import {randomBytes} from 'node:crypto';
export const runtime='nodejs';export const dynamic='force-dynamic';
const reply=(x:any,status=200,headers:any={})=>Response.json(x,{status,headers:{'Cache-Control':'no-store',...headers}});
async function initialized(db:Db,session?:ClientSession){
 if(await db.collection('store_meta').findOne({_id:'main' as any},{projection:{_id:1},session}))return true;
 return !!await db.collection('users').findOne({},{projection:{_id:1},session});
}
class AlreadyInitialized extends Error {}
const dummyPasswordHash=passwordHash(randomBytes(32).toString('hex'));
export async function GET(r:Request){try{const user=await actor(r),setup=localSetupRequest(r)&&!await initialized(await getDb());return reply({user,setup});}catch{return reply({message:'无法连接本地 MongoDB，请先启动数据库。'},503);}}
export async function POST(r:Request){if(!sameOrigin(r))return reply({message:'来源不匹配'},403);try{const p=await readBoundedJson(r,2000,true);if(Object.keys(p).some(key=>!['action','username','password','rememberMe'].includes(key))||(p.rememberMe!==undefined&&typeof p.rememberMe!=='boolean'))return reply({message:'提交内容格式不正确'},400);if(p.action==='logout'){await revoke(r);return reply({ok:true},200,{'Set-Cookie':sessionCookie('',0)});}
 const username=typeof p.username==='string'?p.username.trim().toLowerCase():'',password=typeof p.password==='string'?p.password:'';if(!/^[a-z0-9_.@-]{3,60}$/.test(username)||password.length<10||password.length>128)return reply({message:'账号须为3—60位英文、数字或_.@-；密码须为10—128位'},400);
 const db=await getDb();if(p.action==='setup'){
 if(!localSetupRequest(r))return reply({message:'首次管理员设置只能在服务器本机完成'},403);
 const session=(await getClient()).startSession();
 try{await session.withTransaction(async()=>{
  if(await initialized(db,session))throw new AlreadyInitialized();
  await db.collection('users').insertOne({_id:'admin' as any,username,passwordHash:passwordHash(password),role:'admin',createdAt:new Date()},{session});
  await initializeStore(session);
 },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}catch(e:any){if(e instanceof AlreadyInitialized||e.code===11000&&await initialized(db))return reply({message:'管理员已设置，请登录'},409);throw e;}finally{await session.endSession();}
 }else if(p.action==='login'){
 await reserveEmployeeLogin(db,r,username);
 const user=await db.collection('users').findOne({username,disabled:{$ne:true}}),usable=!!user&&user.realm!=='supplier'&&user.role!=='supplier'&&!String(user.passwordHash||'').startsWith('supplier-scrypt-v1$');
 const verified=verifyPassword(password,usable?user.passwordHash:dummyPasswordHash);if(!usable||!verified){
 return reply({message:'账号或密码不正确'},401);}
 let warning:string|undefined;
 if(user.role==='admin'&&process.env.APP_DEPLOYMENT_ENV!=='production')try{await initializeStore();}catch(error){if(!(error instanceof FixedSupplierConflictError))throw error;warning='固定供应商初始化待核对，请联系管理员；现有资料未修改';}
 const current=await db.collection('users').updateOne({_id:user._id,passwordHash:user.passwordHash,disabled:{$ne:true},passwordVersion:user.passwordVersion===undefined?{$exists:false}:user.passwordVersion},{$set:{lastLoginAt:new Date()}});if(!current.matchedCount)return reply({message:'账号或密码不正确'},401);
 await db.collection('login_attempts').deleteOne({_id:accountAttemptKey(username) as any});
 const cookie=await loginCookie(String(user._id),user.passwordVersion||0,p.rememberMe===true);
 return reply({ok:true,...(warning?{warning}:{})},200,{'Set-Cookie':cookie});
 }else return reply({message:'无效操作'},400);
 const cookie=await loginCookie('admin',0,p.rememberMe===true);
 return reply({ok:true},200,{'Set-Cookie':cookie});
 }catch(e){if(e instanceof RequestInputError)return reply({message:e.message},e.status);if(e instanceof LoginThrottleError)return reply({message:e.message},429,{'Retry-After':String(e.retryAfter)});console.error('Auth request failed');return reply({message:'保存失败，请确认 MongoDB 已启动'},503);}}
