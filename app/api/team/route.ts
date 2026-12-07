import {randomUUID} from 'node:crypto';
import {getDb,getClient} from '@/scripts/mongo.mjs';
import {actor,passwordHash,sameOrigin} from '@/lib/auth';
import {normalizeSupplierLoginName} from '@/lib/supplier-auth';
import {allPermissions,readonlyGrantablePermissions,builtInTemplates,permissionList,effectivePermissions,permissionTemplateBase,staffOperationsPolicyVersion,staffOperationPermissions,roleAllowsPermission,can,hasAdministratorAccess,type Permission} from '@/lib/permissions';
import {requireManageableTarget,lockPermissionTemplate,resolveUser,requirePermissions,authorizeCommit,audit,PermissionError,type AuthorizedActor} from '@/lib/authorization';
export const runtime='nodejs';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const safe=(u:any,a:AuthorizedActor)=>({id:a.id,_id:a.id,username:u.username,name:a.name,templateId:a.templateId,disabled:!!u.disabled,permissions:a.permissions,allow:u.allow||[],deny:u.deny||[],permissionVersion:u.permissionVersion||0,lastLoginAt:u.lastLoginAt||null,isOwner:a.isOwner,isDeveloper:a.isDeveloper,accountType:a.isDeveloper?'developer':'internal',mustChangePassword:a.mustChangePassword});
export async function GET(r:Request){try{const me=await actor(r);requirePermissions(me,['employee.view']);const db=await getDb(),docs=await db.collection('users').find({}).toArray();const users=await Promise.all(docs.map(async (u:any)=>safe(u,await resolveUser(db,u))));const saved=await db.collection('permission_templates').find({}).toArray();const templates=Object.entries(builtInTemplates).map(([id,t])=>{const stored=saved.find((s:any)=>s._id===id);return {id,...t,...stored,permissions:permissionTemplateBase(id,stored as {permissions?:string[];staffOperationsPolicyVersion?:number}|undefined),version:stored?.version||0,...(id==='staff'?{staffOperationsPolicyVersion}:{})};});const changes=await db.collection('permission_audit').find({action:{$regex:/^(employee|template)\./}}).sort({at:-1}).limit(100).toArray();requirePermissions(await actor(r),['employee.view']);return reply({users,templates,changes,me});}catch(e){return reply({message:e instanceof Error?e.message:'读取失败'},e instanceof PermissionError?403:503);}}
async function change(r:Request,create:boolean){
 if(!sameOrigin(r))return reply({message:'来源不匹配'},403);
 const me=await actor(r);if(!me)return reply({message:'请先登录'},401);
 let session:import('mongodb').ClientSession|undefined;
 try{
  const raw=await r.text();if(raw.length>16000)return reply({message:'请求过大'},413);const p=JSON.parse(raw);
  const action=create?'create':p.action||'reset';if(!create&&action!=='template'&&(typeof p.userId!=='string'||!p.userId||p.userId.length>150))throw Error('员工标识无效');
  const capability:Record<string,Permission>={create:'employee.create',reset:'employee.reset',disable:'employee.disable',revoke:'employee.disable',grant:'employee.grant',template:'template.edit'};
  if(!capability[action])throw Error('操作无效');requirePermissions(me,[capability[action]]);
  const db=await getDb();session=(await getClient()).startSession();
  const result=await session!.withTransaction(async()=>{
   const fresh=await authorizeCommit(db,session!,me,[capability[action]]);
   if(action==='template'){
    if(!hasAdministratorAccess(fresh))throw new PermissionError('只有所有者可以编辑岗位模板');
    if(!['manager','staff','readonly'].includes(p.templateId))throw new PermissionError('此岗位模板受保护');
    const requested=permissionList(p.permissions),base=builtInTemplates[p.templateId],old=await db.collection('permission_templates').findOne({_id:p.templateId as any},{session});
    if(p.version!==(old?.version||0))throw Error('岗位版本冲突，请刷新');
    const before=permissionTemplateBase(p.templateId,old as {permissions?:string[];staffOperationsPolicyVersion?:number}|null);
    // A pre-rollout tab cannot silently disable grants it has never displayed.
    const permissions=p.templateId==='staff'&&p.staffOperationsPolicyVersion!==staffOperationsPolicyVersion
     ?[...new Set([...requested,...staffOperationPermissions.filter(permission=>before.includes(permission))])]
     :requested;
    if(p.templateId==='readonly'&&permissions.some(x=>!readonlyGrantablePermissions.includes(x)))throw Error('只读岗位不可配置操作权限');
    if(permissions.some(permission=>!roleAllowsPermission(p.templateId,permission)))throw new PermissionError('仅店主、店长和开发人员可以维护酒款资料');
    await db.collection('permission_templates').updateOne({_id:p.templateId as any},{$set:{name:base.name,permissions,updatedAt:new Date(),...(p.templateId==='staff'?{staffOperationsPolicyVersion}:{})},$inc:{version:1}},{upsert:true,session});
    await db.collection('users').updateMany({templateId:p.templateId},{$inc:{permissionVersion:1}},{session});
    await audit(db,session!,fresh,'template.update',p.templateId,{before,after:permissions});return {ok:true};
   }
   let target=create?null:await db.collection('users').findOne({_id:p.userId as any},{session});
   if(!create&&!target)throw Error('账号不存在');
   const targetActor=target?await resolveUser(db,target,session):null;
   if(targetActor)requireManageableTarget(fresh,targetActor,target.role);
   if(target&&p.version!==(target.permissionVersion||0))throw Error('员工版本冲突，请刷新');
   const id=targetActor?.id||randomUUID();const update:any={};
   if(create||action==='grant'){
    if(!['developer','manager','staff','readonly'].includes(p.templateId))throw Error('请选择有效岗位');
    if(['developer','manager'].includes(p.templateId)&&(!hasAdministratorAccess(fresh)||!can(fresh,'employee.managers')))throw new PermissionError('未获管理店长授权');
    const template=p.templateId==='developer'?null:await lockPermissionTemplate(db,session!,p.templateId);
    const allow=permissionList(p.allow||[]),deny=permissionList(p.deny||[]),base=permissionTemplateBase(p.templateId,template as {permissions?:string[];staffOperationsPolicyVersion?:number}|null);
    const effective=effectivePermissions(base,allow,deny);
    if(!hasAdministratorAccess(fresh)&&(effective.some(x=>!fresh.permissions.includes(x))||effective.some(x=>x.startsWith('employee.')||x==='template.edit')))throw new PermissionError('不得超出自己的授权范围或授予员工管理权限');
    if(p.templateId==='readonly'&&effective.some(x=>!readonlyGrantablePermissions.includes(x)))throw Error('只读员工不可授予操作权限');
    if(effective.some(permission=>!roleAllowsPermission(p.templateId,permission)))throw new PermissionError('仅店主、店长和开发人员可以维护酒款资料');
    if(p.templateId==='developer'&&(allow.length||deny.length))throw Error('开发人员固定拥有完整管理员能力，无需个人权限覆盖');
    update.templateId=p.templateId;update.accountType=p.templateId==='developer'?'developer':'internal';update.allow=allow;update.deny=deny;
    if(typeof p.name!=='string'||!p.name.trim()||p.name.length>80)throw Error('姓名须为1—80字');update.displayName=p.name.trim();
   }
   if(create||action==='reset'){
    if(typeof p.password!=='string'||p.password.length<10||p.password.length>128)throw Error('密码须为10—128位');
    update.passwordHash=passwordHash(p.password);update.mustChangePassword=true;update.passwordChangedAt=new Date();
   }
   if(action==='disable'){if(typeof p.disabled!=='boolean')throw Error('状态无效');update.disabled=p.disabled;}
   const before=target?{name:targetActor!.name,templateId:targetActor!.templateId,allow:target.allow||[],deny:target.deny||[],disabled:!!target.disabled,permissions:targetActor!.permissions}:null;
   if(create){
    const username=String(p.username||'').trim().toLowerCase();if(!/^[a-z0-9_.@-]{3,60}$/.test(username))throw Error('登录名须为3—60位英文、数字或_.@-');
    await db.collection('store_meta').updateOne({_id:'main' as any},{$inc:{supplierMasterFence:1}},{session});
    const normalized=normalizeSupplierLoginName(username)!,pattern='^'+normalized.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$';
    const supplierIds=(await db.collection('suppliers').find({name:{$regex:pattern,$options:'i'}},{session,projection:{_id:1}}).toArray()).map((supplier:{_id:unknown})=>String(supplier._id));
    if(await db.collection('supplier_accounts').findOne({realm:'supplier',$or:[{loginKey:normalized.toLocaleLowerCase('en-US')},{supplierId:{$in:supplierIds},loginName:{$exists:false}}]},{session,projection:{_id:1}}))throw Error('登录名与已开通的供应商账号同名，请使用其他内部登录名');
    await db.collection('users').insertOne({_id:id as any,username,role:'staff',...update,permissionVersion:1,passwordVersion:0,createdAt:new Date()},{session});
   }else{
    await db.collection('users').updateOne({_id:id as any},{$set:update,$inc:{permissionVersion:1,...(['reset','disable','revoke'].includes(action)?{passwordVersion:1}:{})}},{session});
    if(['reset','disable','revoke'].includes(action))await db.collection('auth_sessions').deleteMany({userId:id},{session});
   }
   const {passwordHash:secret,...publicChanges}=update;
   await audit(db,session!,fresh,'employee.'+action,id,{before,after:publicChanges,...(secret?{passwordChanged:true}:{})});return {ok:true,id};
  });return reply(result);
 }catch(e:any){return reply({message:e.code===11000?'登录名已存在':e.message||'保存失败'},e instanceof PermissionError?403:/冲突/.test(e.message)?409:400);}finally{await session?.endSession();}
}
export async function POST(r:Request){return change(r,true);}
export async function PATCH(r:Request){return change(r,false);}
