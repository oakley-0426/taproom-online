import {createHash} from 'node:crypto';
import type {ClientSession,Db} from 'mongodb';
import {boundedFeishuJson,feishuAccessToken,invalidateFeishuAccessToken} from './feishu-approval-client';
import {audit,authorizeCommit,PermissionError,requirePermissions,type AuthorizedActor} from './authorization';
import {hasAdministratorAccess} from './permissions';
import {getClient,getDb} from '../scripts/mongo.mjs';

type Environment=Record<string,string|undefined>;
import type {FeishuPerson,FeishuIdentity,FeishuAccount,FeishuIdentityWorkspace} from './feishu-identity-matching';
export {normalizeIdentityName,uniqueFeishuCandidate} from './feishu-identity-matching';
export type {FeishuPerson,FeishuIdentity,FeishuAccount,FeishuIdentityWorkspace} from './feishu-identity-matching';
const idPattern=/^[A-Za-z0-9_-]{1,180}$/;
const openIdPattern=/^ou_[A-Za-z0-9_-]{1,176}$/;
export class FeishuIdentityError extends Error {constructor(message:string,public status=400){super(message);}}
const text=(value:unknown,max=120)=>typeof value==='string'?value.normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max):'';
const internal=(u:any)=>!!u&&u.realm!=='supplier'&&u.role!=='supplier'&&!String(u.passwordHash||'').startsWith('supplier-scrypt-v1$');
export function feishuIdentityFingerprint(env:Environment=process.env){
 const appId=env.FEISHU_APP_ID?.trim(),tenant=env.FEISHU_TENANT_KEY?.trim();
 return appId&&tenant?createHash('sha256').update(JSON.stringify([appId,tenant])).digest('hex'):'';
}
export function requireFeishuIdentityAdministrator(user:AuthorizedActor|null){
 requirePermissions(user,['employee.view','employee.grant']);
 if(!hasAdministratorAccess(user))throw new PermissionError('只有管理员可以维护飞书账号关联');
}
function readBinding(value:any):FeishuIdentity|null {
 return value&&openIdPattern.test(value.openId)&&/^[a-f0-9]{64}$/.test(value.appFingerprint)&&text(value.name)
  ?{openId:value.openId,appFingerprint:value.appFingerprint,name:text(value.name)}:null;
}
/** Stable identity only: a name or pinyin is never treated as a Feishu ID. */
export async function resolveFeishuApplicant(userId:string,db?:Db,session?:ClientSession,env:Environment=process.env):Promise<FeishuIdentity|undefined>{
 const fingerprint=feishuIdentityFingerprint(env);
 if(!fingerprint||typeof userId!=='string'||!idPattern.test(userId))return;
 const database=db||await getDb();
 const user=await database.collection('users').findOne({_id:userId as any},{session,projection:{_id:1,disabled:1,realm:1,role:1,passwordHash:1,feishuIdentity:1}});
 if(!internal(user)||user!.disabled===true)return;
 const binding=readBinding(user!.feishuIdentity);
 if(!binding||binding.appFingerprint!==fingerprint)return;
 const duplicate=await database.collection('users').findOne({_id:{$ne:userId} as any,'feishuIdentity.appFingerprint':fingerprint,'feishuIdentity.openId':binding.openId},{session,projection:{_id:1}});
 if(duplicate)return;
 return binding;
}
function credentials(env:Environment){
 const appId=env.FEISHU_APP_ID?.trim(),appSecret=env.FEISHU_APP_SECRET?.trim(),tenantKey=env.FEISHU_TENANT_KEY?.trim();
 if(env.FEISHU_APPROVAL_ENABLED!=='true'||!appId||!appSecret||!tenantKey)throw new FeishuIdentityError('飞书应用配置尚未加载，请联系管理员',503);
 if(!idPattern.test(appId)||!idPattern.test(tenantKey)||appSecret.length>4096||/[\r\n]/.test(appSecret))throw new FeishuIdentityError('飞书应用配置格式无效',503);
 return {appId,appSecret,tenantKey};
}
export function feishuIdentityClient(env:Environment=process.env,fetcher:typeof fetch=fetch){
 let deadline=0,calls=0;
 const request=async(path:string,params:Record<string,string>={})=>{
  if(!deadline)deadline=Date.now()+45000;
  if(Date.now()>deadline||++calls>160)throw new FeishuIdentityError('通讯录读取范围较大，请缩小至门店员工后重试',503);
  const config=credentials(env),token=await feishuAccessToken(config,fetcher);
  const url=new URL('https://open.feishu.cn/open-apis/contact/v3/'+path);
  for(const [key,value]of Object.entries(params))url.searchParams.set(key,value);
  const signal=AbortSignal.timeout(Math.max(1,Math.min(12000,deadline-Date.now())));
  let payload:any;
  try{const response=await fetcher(url,{method:'GET',headers:{Authorization:'Bearer '+token},redirect:'error',cache:'no-store',signal});payload=await boundedFeishuJson(response,signal);if(!response.ok&&payload.code===0)throw Error('HTTP');}
  catch(error){if(error instanceof FeishuIdentityError)throw error;throw new FeishuIdentityError('读取飞书人员失败，请稍后重试',503);}
  if(payload.code!==0){
   if([99991663,99991664,99991668,99991672,99991679].includes(Number(payload.code)))throw new FeishuIdentityError('缺少飞书通讯录读取权限。请开通获取通讯录基本信息和获取用户基本信息，并将门店员工加入可访问范围。',503);
   if([40004,40014,41050,99991671].includes(Number(payload.code)))throw new FeishuIdentityError('该人员或部门不在飞书应用可访问范围内，请管理员核对通讯录范围',403);
   throw new FeishuIdentityError('飞书人员资料暂不可读取，请核对应用权限与可访问范围',503);
  }
  if(!payload.data||typeof payload.data!=='object')throw new FeishuIdentityError('飞书人员响应不完整，请重试',502);
  return payload.data;
 };
 const person=(raw:any):FeishuPerson=>{
  if(!raw||!openIdPattern.test(raw.open_id))throw new FeishuIdentityError('飞书人员标识不完整',502);
  if(!text(raw.name))throw new FeishuIdentityError('飞书未返回姓名，请开通获取用户基本信息权限',503);
  const s=raw.status||{};
  return {openId:raw.open_id,name:text(raw.name),englishName:text(raw.en_name),available:raw.is_frozen!==true&&s.is_frozen!==true&&s.is_resigned!==true&&s.is_exited!==true&&s.is_unjoin!==true&&s.is_activated!==false};
 };
 const readPerson=async(openId:string)=>{
  if(!openIdPattern.test(openId))throw new FeishuIdentityError('请选择有效的飞书人员');
  let data;
  try{data=await request('users/'+encodeURIComponent(openId),{user_id_type:'open_id'});}
  catch(error){if(!(error instanceof FeishuIdentityError)||!error.message.includes('缺少飞书通讯录读取权限'))throw error;invalidateFeishuAccessToken(credentials(env));data=await request('users/'+encodeURIComponent(openId),{user_id_type:'open_id'});}
  const result=person(data.user);
  if(result.openId!==openId)throw new FeishuIdentityError('飞书人员回执与所选人员不一致',502);
  if(!result.available)throw new FeishuIdentityError('该飞书人员已停用、离职或未激活，不能关联');
  return result;
 };
 const pages=async(path:string,params:Record<string,string>,visit:(data:any)=>void)=>{
  let cursor='',count=0;const seen=new Set<string>();
  do{
   if(++count>40)throw new FeishuIdentityError('可见人员数量较多，请将通讯录范围缩小到门店员工后重试',400);
   const data=await request(path,{...params,page_size:'50',...(cursor?{page_token:cursor}:{})});visit(data);
   if(data.has_more===true){if(typeof data.page_token!=='string'||!data.page_token||data.page_token.length>2048||seen.has(data.page_token))throw new FeishuIdentityError('飞书通讯录分页响应不完整',502);cursor=data.page_token;seen.add(cursor);}else cursor='';
  }while(cursor);
 };
 const listPeople=async()=>{
  invalidateFeishuAccessToken(credentials(env));
  const userIds=new Set<string>(),departmentIds=new Set<string>(),people=new Map<string,FeishuPerson>();
  await pages('scopes',{user_id_type:'open_id',department_id_type:'open_department_id'},data=>{
   for(const id of data.user_ids||[])if(openIdPattern.test(id))userIds.add(id);
   for(const id of data.department_ids||[])if(typeof id==='string'&&idPattern.test(id))departmentIds.add(id);
   if((data.group_ids||[]).length)throw new FeishuIdentityError('当前通讯录范围包含用户组，请管理员将待关联员工或其部门直接加入可访问范围',400);
  });
  const initial=[...departmentIds];
  for(const id of initial){
   await pages('departments/'+encodeURIComponent(id)+'/children',{department_id_type:'open_department_id',fetch_child:'true'},data=>{
    for(const d of data.items||[])if(typeof d.open_department_id==='string'&&idPattern.test(d.open_department_id))departmentIds.add(d.open_department_id);
   });
  }
  if(departmentIds.size>100||userIds.size>1000)throw new FeishuIdentityError('通讯录范围过大，请缩小到门店员工后重试');
  for(const id of departmentIds){
   await pages('users/find_by_department',{user_id_type:'open_id',department_id_type:'open_department_id',department_id:id},data=>{
    if(!Array.isArray(data.items))throw new FeishuIdentityError('飞书通讯录响应不完整',502);
    for(const raw of data.items){const p=person(raw);people.set(p.openId,p);}
    if(people.size>1000)throw new FeishuIdentityError('通讯录范围过大，请缩小到门店员工后重试');
   });
  }
  for(const id of userIds)if(!people.has(id)){const data=await request('users/'+encodeURIComponent(id),{user_id_type:'open_id'});const p=person(data.user);if(p.openId!==id)throw new FeishuIdentityError('飞书人员回执不一致',502);people.set(id,p);}
  return [...people.values()].sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
 };
 return {readPerson,listPeople};
}
export async function readFeishuIdentityWorkspace(user:AuthorizedActor,options:{env?:Environment;fetcher?:typeof fetch;directory?:boolean}={}):Promise<FeishuIdentityWorkspace>{
 requireFeishuIdentityAdministrator(user);
 const env=options.env||process.env,fingerprint=feishuIdentityFingerprint(env);
 const db:Db=await getDb();
 const docs=await db.collection('users').find({realm:{$ne:'supplier'},role:{$ne:'supplier'}},{projection:{_id:1,username:1,displayName:1,disabled:1,feishuIdentity:1,feishuIdentityVersion:1}}).toArray();
 const accounts=docs.map(u=>{const binding=readBinding(u.feishuIdentity);return {id:String(u._id),username:String(u.username||''),name:text(u.displayName||u.username),disabled:u.disabled===true,version:u.feishuIdentityVersion||0,binding,bindingCurrent:!!binding&&binding.appFingerprint===fingerprint};});
 let people:FeishuPerson[]=[],directory={ready:false,message:'点击读取飞书人员，按姓名核对后关联'};
 if(options.directory){try{people=await feishuIdentityClient(env,options.fetcher).listPeople();directory={ready:true,message:people.length?'已读取应用可见的飞书人员':'应用可见范围内没有人员，请核对通讯录授权范围'};}catch(error){directory={ready:false,message:error instanceof FeishuIdentityError?error.message:'读取飞书人员失败，请稍后重试'};}}
 return {accounts,people,appFingerprint:fingerprint,directory};
}
export async function bindFeishuIdentity(user:AuthorizedActor,input:unknown,options:{env?:Environment;fetcher?:typeof fetch}={}){
 requireFeishuIdentityAdministrator(user);
 const p=input as any;
 if(!p||Object.keys(p).some(k=>!['action','userId','openId','version','confirmed','appFingerprint'].includes(k))||!['bind','unbind'].includes(p.action)||typeof p.userId!=='string'||!idPattern.test(p.userId)||!Number.isSafeInteger(p.version)||p.version<0||p.confirmed!==true)throw new FeishuIdentityError('请核对账号关联后明确确认');
 const env=options.env||process.env,fingerprint=feishuIdentityFingerprint(env);
 if(!fingerprint||p.appFingerprint!==fingerprint)throw new FeishuIdentityError('飞书应用已变化，请重新读取账号列表',409);
 const person=p.action==='bind'?await feishuIdentityClient(env,options.fetcher).readPerson(p.openId):null;
 const db=await getDb(),session=(await getClient()).startSession();
 try{
  return await session.withTransaction(async()=>{
   const fresh=await authorizeCommit(db,session,user,['employee.view','employee.grant']);requireFeishuIdentityAdministrator(fresh);
   await db.collection('store_meta').updateOne({_id:'main' as any},{$inc:{feishuIdentityFence:1}},{session});
   const target=await db.collection('users').findOne({_id:p.userId as any},{session});
   if(!internal(target)||target!.disabled===true&&p.action==='bind')throw new FeishuIdentityError('请选择启用的内部系统账号');
   const before=readBinding(target!.feishuIdentity),same=person?before?.openId===person.openId&&before.appFingerprint===fingerprint:!before;
   if(person&&await db.collection('users').findOne({_id:{$ne:p.userId} as any,'feishuIdentity.appFingerprint':fingerprint,'feishuIdentity.openId':person.openId},{session,projection:{_id:1}}))throw new FeishuIdentityError('该飞书人员已经关联其他系统账号，请先核对原关联',409);
   if(same)return {ok:true,unchanged:true};
   if((target!.feishuIdentityVersion||0)!==p.version)throw new FeishuIdentityError('账号关联已被更新，请重新读取后核对',409);
   const binding=person?{openId:person.openId,name:person.name,appFingerprint:fingerprint,boundAt:new Date().toISOString(),boundBy:fresh.id}:null;
   await db.collection('users').updateOne({_id:p.userId as any},{...(binding?{$set:{feishuIdentity:binding}}:{$unset:{feishuIdentity:''}}),$inc:{feishuIdentityVersion:1}},{session});
   await audit(db,session,fresh,'employee.feishu.'+p.action,p.userId,{before,after:binding});
   return {ok:true,unchanged:false};
  });
 }finally{await session.endSession();}
}
