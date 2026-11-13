import {createHash,randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
import type {ClientSession,Db} from 'mongodb';
import {getClient,getDb} from '../scripts/mongo.mjs';
import {sameOrigin} from './request-origin';
import {LoginThrottleError,reserveAttempt} from './login-throttle';
import {trustedClientKey,privateSupplierProxy} from './request-security';

export const SUPPLIER_REALM='supplier' as const;
export const SUPPLIER_SESSION_SECONDS=8*60*60;
const PASSWORD_FORMAT='supplier-scrypt-v1';
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const internalCookie=process.env.APP_SESSION_COOKIE_NAME??(process.env.USABILITY_PREVIEW_INSTANCE_ID?'taproom_usability_preview_session':'taproom_session');
const configuredCookie=process.env.APP_SUPPLIER_SESSION_COOKIE_NAME;
export const supplierCookieName=configuredCookie??(process.env.APP_SESSION_COOKIE_NAME?`taproom_supplier_${digest(internalCookie).slice(0,16)}`:'taproom_supplier_session');
if(!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(supplierCookieName)||[internalCookie,'taproom_session','taproom_usability_preview_session'].includes(supplierCookieName))throw Error('APP_SUPPLIER_SESSION_COOKIE_NAME must be a distinct supplier-only cookie name.');

export type SupplierAccount={
  _id:string;supplierId:string;realm:typeof SUPPLIER_REALM;passwordHash:string;
  loginName?:string;loginKey?:string;displayName?:string;supplierRole?:SupplierRole;
  passwordVersion:number;version:number;disabled:boolean;mustChangePassword:boolean;
  createdAt:Date;createdBy:string;updatedAt?:Date;updatedBy?:string;
  passwordChangedAt?:Date;passwordChangedBy?:string;lastLoginAt?:Date;authorizationFence?:number;
};
type SupplierSession={_id:string;realm:typeof SUPPLIER_REALM;supplierId:string;memberId?:string;accountVersion?:number;passwordVersion:number;createdAt:Date;expiresAt:Date;authorizationFence?:number};
type SupplierMaster={_id:string;name:string;status:string;authorizationFence?:number};
type SupplierAttempt={_id:string;count:number;expiresAt:Date};
export type SupplierRole='admin'|'operator';
export type SupplierActor={legacyAccount?:boolean;realm:typeof SUPPLIER_REALM;supplierId:string;memberId:string;loginName:string;supplierRole:SupplierRole;name:string;mustChangePassword:boolean;passwordVersion:number;accountVersion:number;authSessionId:string};
export class SupplierAuthError extends Error{constructor(message:string,public status=401,readonly retryAfter?:number){super(message);this.name='SupplierAuthError';}}

export function validateSupplierPassword(value:unknown):string|null{
  return typeof value==='string'&&value.length>=12&&value.length<=128&&/[A-Za-z]/.test(value)&&/[0-9]/.test(value)&&!/[\u0000-\u001f\u007f]/.test(value)?null:'密码须为12—128位，并同时包含字母和数字';
}
export function hashSupplierPassword(password:string):string{
  const invalid=validateSupplierPassword(password);if(invalid)throw new SupplierAuthError(invalid,400);
  const salt=randomBytes(16).toString('hex');
  const hash=scryptSync(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024}).toString('hex');
  return `${PASSWORD_FORMAT}$${salt}$${hash}`;
}
export function verifySupplierPassword(password:string,stored:unknown):boolean{
  if(typeof password!=='string'||password.length<1||password.length>128||typeof stored!=='string')return false;
  const parts=stored.split('$');
  if(parts.length!==3||parts[0]!==PASSWORD_FORMAT||!/^[a-f0-9]{32}$/.test(parts[1])||!/^[a-f0-9]{128}$/.test(parts[2]))return false;
  try{return timingSafeEqual(scryptSync(password,parts[1],64,{N:32768,r:8,p:1,maxmem:64*1024*1024}),Buffer.from(parts[2],'hex'));}catch{return false;}
}
// The same expensive verification runs for unknown, disabled and non-provisioned names.
const dummyPasswordHash=hashSupplierPassword(`Dummy-${randomBytes(24).toString('hex')}`);

export function normalizeSupplierLoginName(value:unknown):string|null{
  if(typeof value!=='string')return null;const name=value.normalize('NFC').trim();
  return name.length>=1&&name.length<=200&&!/[\u0000-\u001f\u007f]/.test(name)?name:null;
}
export function supplierSessionToken(request:Request):string|null{
  const values=(request.headers.get('cookie')??'').split(';').map(item=>item.trim()).filter(item=>item.startsWith(supplierCookieName+'='));
  if(values.length!==1)return null;const value=values[0].slice(supplierCookieName.length+1);
  return /^supplier_[a-f0-9]{64}$/.test(value)?value:null;
}
export function supplierCookie(token:string,request:Request,maxAge=SUPPLIER_SESSION_SECONDS):string{
  if(token!==''&&!/^supplier_[a-f0-9]{64}$/.test(token))throw Error('Invalid supplier session token');
  const url=new URL(request.url),loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  const secure=!privateSupplierProxy(request)&&(process.env.APP_SECURE_COOKIES==='true'||url.protocol==='https:'||process.env.NODE_ENV==='production'&&!loopback);
  return `${supplierCookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.max(0,Math.min(SUPPLIER_SESSION_SECONDS,Math.floor(maxAge)))}${secure?'; Secure':''}`;
}
export function publicSupplierIdentity(actor:SupplierActor){return {name:actor.name,memberId:digest('supplier-member:'+actor.memberId),loginName:actor.loginName,role:actor.supplierRole,mustChangePassword:actor.mustChangePassword,scopeId:digest('supplier-browser:'+actor.supplierId+':'+actor.memberId),...(actor.legacyAccount&&actor.memberId===actor.supplierId?{legacyScopeId:digest('supplier-browser:'+actor.supplierId)}:{}),logoUrl:'/api/supplier/media/logo',avatarUrl:'/api/supplier/media/avatar'};}
export const supplierRoleOf=(account:SupplierAccount):SupplierRole=>account.supplierRole??'admin';
export function validSupplierAccount(account:SupplierAccount|null,supplierId:string):account is SupplierAccount{
  return !!account&&account.realm===SUPPLIER_REALM&&account.supplierId===supplierId&&typeof account._id==='string'&&account.disabled===false&&typeof account.mustChangePassword==='boolean'&&Number.isSafeInteger(account.passwordVersion)&&account.passwordVersion>=1&&Number.isSafeInteger(account.version)&&account.version>=1&&(account.supplierRole===undefined||['admin','operator'].includes(account.supplierRole))&&((account.loginName&&account.loginKey===account.loginName.normalize('NFC').trim().toLocaleLowerCase('en-US'))||account._id===supplierId&&!account.loginName);
}
function identityOf(account:SupplierAccount,supplier:SupplierMaster,sessionId:string):SupplierActor{return {legacyAccount:account._id===account.supplierId&&account.loginName===undefined,realm:SUPPLIER_REALM,supplierId:account.supplierId,memberId:account._id,loginName:account.loginName??supplier.name,supplierRole:supplierRoleOf(account),name:supplier.name,mustChangePassword:account.mustChangePassword,passwordVersion:account.passwordVersion,accountVersion:account.version,authSessionId:sessionId};}
export async function supplierActor(request:Request,options:{allowPasswordChange?:boolean;db?:Db;session?:ClientSession}={}):Promise<SupplierActor|null>{
  const token=supplierSessionToken(request);if(!token)return null;
  const db:Db=options.db??await getDb(),now=new Date();
  const session=await db.collection<SupplierSession>('supplier_auth_sessions').findOne({_id:digest(token),realm:SUPPLIER_REALM,expiresAt:{$gt:now}},{session:options.session});
  if(!session||typeof session.supplierId!=='string'||!Number.isSafeInteger(session.passwordVersion))return null;
  const account=await db.collection<SupplierAccount>('supplier_accounts').findOne({_id:session.memberId??session.supplierId,supplierId:session.supplierId},{session:options.session});
  if(!validSupplierAccount(account,session.supplierId)||account.passwordVersion!==session.passwordVersion||session.accountVersion!==undefined&&account.version!==session.accountVersion||account.mustChangePassword&&!options.allowPasswordChange)return null;
  const supplier=await db.collection<SupplierMaster>('suppliers').findOne({_id:session.supplierId,status:'active'},{session:options.session,projection:{name:1}});
  if(!supplier||typeof supplier.name!=='string'||!supplier.name.trim())return null;
  return identityOf(account,supplier,session._id);
}

/** Writes all authority documents so role changes, disable and logout contend with in-flight writes. */
export async function authorizeSupplierCommit(db:Db,session:ClientSession,actor:SupplierActor,options:{allowPasswordChange?:boolean;role?:SupplierRole}={}):Promise<SupplierActor>{
  if(actor.realm!==SUPPLIER_REALM)throw new SupplierAuthError('供应商登录已失效，请重新登录');
  const now=new Date(),sessions=db.collection<SupplierSession>('supplier_auth_sessions'),accounts=db.collection<SupplierAccount>('supplier_accounts'),suppliers=db.collection<SupplierMaster>('suppliers');
  const active=await sessions.findOne({_id:actor.authSessionId,realm:SUPPLIER_REALM,supplierId:actor.supplierId,passwordVersion:actor.passwordVersion,expiresAt:{$gt:now}},{session});
  const account=await accounts.findOne({_id:actor.memberId,supplierId:actor.supplierId},{session});
  if(!active||(active.memberId??active.supplierId)!==actor.memberId||!validSupplierAccount(account,actor.supplierId)||account.passwordVersion!==actor.passwordVersion||account.version!==actor.accountVersion||supplierRoleOf(account)!==actor.supplierRole)throw new SupplierAuthError('供应商登录已失效，请重新登录');
  if(account.mustChangePassword&&!options.allowPasswordChange)throw new SupplierAuthError('请先修改初始密码',403);
  if(options.role&&supplierRoleOf(account)!==options.role)throw new SupplierAuthError('仅供应商管理员可执行此操作',403);
  const supplier=await suppliers.findOne({_id:actor.supplierId,status:'active'},{session});
  if(!supplier||!supplier.name)throw new SupplierAuthError('供应商登录已失效，请重新登录');
  const sessionFence=await sessions.updateOne({_id:active._id,realm:SUPPLIER_REALM,passwordVersion:actor.passwordVersion,expiresAt:{$gt:now}},{$inc:{authorizationFence:1}},{session});
  const accountFence=await accounts.updateOne({_id:account._id,realm:SUPPLIER_REALM,passwordVersion:actor.passwordVersion,version:account.version,disabled:false},{$inc:{authorizationFence:1}},{session});
  const masterFence=await suppliers.updateOne({_id:supplier._id,status:'active'},{$inc:{authorizationFence:1}},{session});
  if(!sessionFence.matchedCount||!accountFence.matchedCount||!masterFence.matchedCount)throw new SupplierAuthError('供应商登录已变化，请重新登录');
  return identityOf(account,supplier,actor.authSessionId);
}
export async function requireSupplierAdmin(request:Request){const me=await supplierActor(request);if(!me)throw new SupplierAuthError('请先登录供应商账号');if(me.supplierRole!=='admin')throw new SupplierAuthError('仅供应商管理员可执行此操作',403);return me;}
export async function revokeSupplierSessions(db:Db,supplierId:string,session?:ClientSession){await db.collection<SupplierSession>('supplier_auth_sessions').deleteMany({supplierId,realm:SUPPLIER_REALM},{session});}
export async function revokeSupplierMemberSessions(db:Db,supplierId:string,memberId:string,session?:ClientSession){await db.collection<SupplierSession>('supplier_auth_sessions').deleteMany({supplierId,realm:SUPPLIER_REALM,$or:[{memberId},{memberId:{$exists:false},supplierId:memberId}]},{session});}
export async function createSupplierSession(db:Db,supplierId:string,passwordVersion:number,session?:ClientSession,memberId=supplierId):Promise<string>{
  const token='supplier_'+randomBytes(32).toString('hex'),now=new Date(),account=await db.collection<SupplierAccount>('supplier_accounts').findOne({_id:memberId,supplierId},{session});
  if(!validSupplierAccount(account,supplierId)||account.passwordVersion!==passwordVersion)throw new SupplierAuthError('账号已变化，请重新登录');
  await db.collection<SupplierSession>('supplier_auth_sessions').insertOne({_id:digest(token),realm:SUPPLIER_REALM,supplierId,memberId,accountVersion:account.version,passwordVersion,createdAt:now,expiresAt:new Date(now.getTime()+SUPPLIER_SESSION_SECONDS*1000)},{session});
  return token;
}

/** Persist an atomic reservation before password verification; concurrent requests cannot skip it. */
export async function reserveSupplierAttempt(db:Db,key:string,{limit=8,windowMs=15*60000}={}):Promise<void>{
  try{
    await reserveAttempt(db.collection<SupplierAttempt>('supplier_login_attempts'),key,{limit,windowMs});
  }catch(error){
    if(error instanceof LoginThrottleError)throw new SupplierAuthError(error.message,429,error.retryAfter);
    throw error;
  }
}
export async function readSupplierJson(request:Request,maxBytes=4096):Promise<Record<string,unknown>>{
  if(!sameOrigin(request))throw new SupplierAuthError('来源不匹配',403);
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))throw new SupplierAuthError('请使用JSON提交',415);
  const size=request.headers.get('content-length');
  if(size&&(!/^\d+$/.test(size)||Number(size)>maxBytes))throw new SupplierAuthError('请求过大',413);
  const reader=request.body?.getReader();if(!reader)throw new SupplierAuthError('提交内容格式不正确',400);
  const chunks:Uint8Array[]=[];let bytes=0;
  try{while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>maxBytes){await reader.cancel();throw new SupplierAuthError('请求过大',413);}chunks.push(part.value);}}finally{reader.releaseLock();}
  try{const combined=new Uint8Array(bytes);let offset=0;for(const chunk of chunks){combined.set(chunk,offset);offset+=chunk.byteLength;}const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(combined));if(data===null||typeof data!=='object'||Array.isArray(data))throw Error();return data;}catch{throw new SupplierAuthError('提交内容格式不正确',400);}
}

export async function loginSupplier(request:Request,input:Record<string,unknown>):Promise<{actor:SupplierActor;token:string}>{
  if(Object.keys(input).some(key=>!['action','supplierName','loginName','password'].includes(key)))throw new SupplierAuthError('提交内容格式不正确',400);
  const name=normalizeSupplierLoginName(input.loginName??input.supplierName),password=typeof input.password==='string'?input.password:'';
  const db:Db=await getDb();
  await reserveSupplierAttempt(db,'supplier:login:global',{limit:200,windowMs:60000});
  const clientKey=trustedClientKey(request);if(clientKey)await reserveSupplierAttempt(db,'supplier:login:ip:'+clientKey,{limit:30});
  const accountKey='supplier:login:account:'+digest((name??'invalid').toLocaleLowerCase('en-US'));
  await reserveSupplierAttempt(db,accountKey);
  const pattern=name?'^'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$':null;
  const explicit=name?await db.collection<SupplierAccount>('supplier_accounts').findOne({realm:SUPPLIER_REALM,loginKey:name.toLocaleLowerCase('en-US')}):null;
  // Legacy records retain their verified supplier binding and password; never guess a new subject.
  const matches=!explicit&&pattern?await db.collection<SupplierMaster>('suppliers').find({name:{$regex:pattern,$options:'i'},status:'active'},{projection:{name:1,status:1}}).limit(2).toArray():[];
  const legacy=matches.length===1?await db.collection<SupplierAccount>('supplier_accounts').findOne({_id:String(matches[0]._id),supplierId:String(matches[0]._id),loginName:{$exists:false}}):null;
  const account=explicit??legacy;
  const master=account?await db.collection<SupplierMaster>('suppliers').findOne({_id:account.supplierId,status:'active'}):null;
  const usable=!!master&&validSupplierAccount(account,String(master._id));
  const verified=verifySupplierPassword(password,usable?account.passwordHash:dummyPasswordHash);
  if(!usable||!verified)throw new SupplierAuthError('供应商账号或密码不正确',401);
  const client=await getClient(),session=client.startSession();let token='',identity:SupplierActor|null=null;
  try{await session.withTransaction(async()=>{
    const current=await db.collection<SupplierAccount>('supplier_accounts').findOne({_id:account._id},{session});
    const supplier=await db.collection<SupplierMaster>('suppliers').findOne({_id:account.supplierId,status:'active',name:master.name},{session});
    if(!validSupplierAccount(current,account.supplierId)||!supplier||current.passwordHash!==account.passwordHash||current.passwordVersion!==account.passwordVersion||current.version!==account.version)throw new SupplierAuthError('供应商名称或密码不正确',401);
    await db.collection<SupplierMaster>('suppliers').updateOne({_id:supplier._id,status:'active'},{$inc:{authorizationFence:1}},{session});
    const fenced=await db.collection<SupplierAccount>('supplier_accounts').updateOne({_id:current._id,realm:SUPPLIER_REALM,passwordVersion:current.passwordVersion,version:current.version,disabled:false},{$set:{lastLoginAt:new Date()},$inc:{authorizationFence:1}},{session});
    if(!fenced.matchedCount)throw new SupplierAuthError('供应商名称或密码不正确',401);
    token=await createSupplierSession(db,current.supplierId,current.passwordVersion,session,current._id);
    identity=identityOf(current,supplier,digest(token));
    await db.collection<SupplierAttempt>('supplier_login_attempts').deleteOne({_id:accountKey},{session});
  });}finally{await session.endSession();}
  if(!identity||!token)throw new SupplierAuthError('供应商名称或密码不正确',401);
  return {actor:identity,token};
}

export async function changeSupplierPassword(request:Request,input:Record<string,unknown>):Promise<string>{
  if(Object.keys(input).some(key=>!['currentPassword','newPassword'].includes(key)))throw new SupplierAuthError('提交内容格式不正确',400);
  const db:Db=await getDb(),me=await supplierActor(request,{allowPasswordChange:true,db});if(!me)throw new SupplierAuthError('请先登录供应商账号',401);
  if(typeof input.currentPassword!=='string'||input.currentPassword.length<1||input.currentPassword.length>128)throw new SupplierAuthError('当前密码格式不正确',400);
  const invalid=validateSupplierPassword(input.newPassword);if(invalid)throw new SupplierAuthError(invalid,400);
  await reserveSupplierAttempt(db,'supplier:password:'+digest(me.memberId+':'+me.passwordVersion),{limit:5});
  const account=await db.collection<SupplierAccount>('supplier_accounts').findOne({_id:me.memberId,supplierId:me.supplierId});
  if(!validSupplierAccount(account,me.supplierId)||account.passwordVersion!==me.passwordVersion||!verifySupplierPassword(input.currentPassword,account.passwordHash))throw new SupplierAuthError('当前密码不正确',400);
  if(input.currentPassword===input.newPassword)throw new SupplierAuthError('新密码不能与当前密码相同',400);
  const nextHash=hashSupplierPassword(input.newPassword as string),session=(await getClient()).startSession();let token='';
  try{await session.withTransaction(async()=>{
    await authorizeSupplierCommit(db,session,me,{allowPasswordChange:true});
    const changed=await db.collection<SupplierAccount>('supplier_accounts').updateOne({_id:me.memberId,supplierId:me.supplierId,realm:SUPPLIER_REALM,passwordHash:account.passwordHash,passwordVersion:me.passwordVersion,disabled:false},{$set:{passwordHash:nextHash,mustChangePassword:false,passwordChangedAt:new Date(),passwordChangedBy:me.memberId,updatedAt:new Date(),updatedBy:me.memberId},$inc:{passwordVersion:1,version:1}},{session});
    if(!changed.matchedCount)throw new SupplierAuthError('账号已变化，请重新登录',401);
    await revokeSupplierMemberSessions(db,me.supplierId,me.memberId,session);
    token=await createSupplierSession(db,me.supplierId,me.passwordVersion+1,session,me.memberId);
  });}finally{await session.endSession();}
  return token;
}
