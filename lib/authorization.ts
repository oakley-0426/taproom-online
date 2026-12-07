import type {ClientSession,Db} from 'mongodb';
import {randomUUID} from 'node:crypto';
import {observeAuthorizedCommit} from './operations-observation-server';
import {builtInTemplates,effectivePermissions,permissionTemplateBase,staffOperationsPolicyVersion,beerMaintenancePermissions,canPrepareOrder,type OrderPreparationGrant,can,hasAdministratorAccess,type Permission} from './permissions';
export type AuthorizedActor={orderPreparationGrants?:readonly OrderPreparationGrant[];authSessionId?:string;avatarVersion?:number;id:string;name:string;username:string;role:string;templateId:string;permissions:Permission[];permissionVersion:number;passwordVersion:number;mustChangePassword:boolean;isOwner:boolean;isDeveloper?:boolean;feedbackSupportLead?:boolean};
export class PermissionError extends Error {status=403;constructor(message='权限不足或已被撤销'){super(message);}}
export async function resolveUser(db:Db,user:any,session?:ClientSession):Promise<AuthorizedActor>{
 const meta=await db.collection('store_meta').findOne({_id:'main' as any},{session});const isOwner=String(user._id)===meta?.owner;
 const isDeveloper=user.accountType==='developer'&&user.disabled!==true&&user.realm!=='supplier'&&user.role!=='supplier';
 const templateId=isDeveloper?'developer':isOwner?(user.role==='admin'?'owner':'legacy-owner'):user.templateId||(user.role==='admin'?'legacy-admin':'legacy-staff');
 const template=await db.collection('permission_templates').findOne({_id:templateId as any},{session});
 const base=isDeveloper?builtInTemplates.developer.permissions:isOwner?builtInTemplates[templateId].permissions:['owner','legacy-owner','developer'].includes(templateId)?[]:permissionTemplateBase(templateId,template as {permissions?:string[];staffOperationsPolicyVersion?:number}|null);
 const grants=isDeveloper?[...builtInTemplates.developer.permissions]:effectivePermissions(base,user.allow||[],user.deny||[]);
 const orderPreparationGrants=grants.filter((p):p is OrderPreparationGrant=>p==='beer.edit'||p==='catalog.edit');
 return {orderPreparationGrants,id:String(user._id),...(user.avatar?.version ? {avatarVersion:user.avatar.version} : {}),name:user.displayName||user.username,username:user.username,role:isOwner||isDeveloper?'admin':'staff',templateId,isOwner,isDeveloper,feedbackSupportLead:user.feedbackSupportLead===true,permissions:grants.filter(p=>isDeveloper||isOwner&&templateId==='owner'||templateId==='manager'||!beerMaintenancePermissions.includes(p)),permissionVersion:user.permissionVersion||0,passwordVersion:user.passwordVersion||0,mustChangePassword:user.mustChangePassword===true};
}
export function requirePermissions(user:AuthorizedActor|null,permissions:readonly Permission[]){if(!user||permissions.some(p=>!can(user,p)))throw new PermissionError(user?.mustChangePassword?'请先修改初始密码':'权限不足或已被撤销');}
export function requireOrderPermissions(user:AuthorizedActor|null,permissions:readonly Permission[]){
 if(!user||permissions.some(p=>!canPrepareOrder(user,p)))throw new PermissionError();
}
export async function authorizeOrderCommit(db:Db,session:ClientSession,user:AuthorizedActor,permissions:readonly Permission[]){
 const fresh=await authorizeCommit(db,session,user,[]);
 requireOrderPermissions(fresh,permissions);
 return fresh;
}
/** Transactional authorization fence. All permission/template writers contend on these documents. */
export async function authorizeCommit(db:Db,session:ClientSession,user:AuthorizedActor,permissions:readonly Permission[]){
 if(user.authSessionId){const active=await db.collection('auth_sessions').findOne({_id:user.authSessionId as any,userId:user.id,expiresAt:{$gt:new Date()}},{session});if(!active)throw new PermissionError('登录已失效，请重新登录');await db.collection('auth_sessions').updateOne({_id:active._id},{$inc:{authorizationFence:1}},{session});}
 const current=await db.collection('users').findOne({_id:user.id as any,disabled:{$ne:true}},{session});
 if(!current||current.realm==='supplier'||current.role==='supplier'||String(current.passwordHash||'').startsWith('supplier-scrypt-v1$')||(current.passwordVersion||0)!==user.passwordVersion)throw new PermissionError('登录已失效，请重新登录');
 const fresh=await resolveUser(db,current,session);requirePermissions(fresh,permissions);
 await db.collection('users').updateOne({_id:current._id},{$inc:{authorizationFence:1}},{session});
 if(await db.collection('permission_templates').findOne({_id:fresh.templateId as any},{session}))await db.collection('permission_templates').updateOne({_id:fresh.templateId as any},{$inc:{authorizationFence:1}},{session});
 return fresh;
}
export async function audit(db:Db,session:ClientSession,user:AuthorizedActor,action:string,target:string,changes:unknown){await db.collection('permission_audit').insertOne({_id:randomUUID() as any,actorId:user.id,actorName:user.name,action,target,at:new Date(),changes},{session});}

export async function authorizedTransaction<T>(user:AuthorizedActor,permissions:readonly Permission[],action:string,target:string,changes:unknown,work:(db:Db,session:ClientSession,fresh:AuthorizedActor)=>Promise<T>){
 const {getDb,getClient}=await import('../scripts/mongo.mjs');const db=await getDb(),session=(await getClient()).startSession();
 try{const result=(await session.withTransaction(async()=>{const fresh=await authorizeCommit(db,session,user,permissions);const result=await work(db,session,fresh);await audit(db,session,fresh,action,target,changes);return result;}))!;observeAuthorizedCommit(user,action,target,changes);return result;}finally{await session.endSession();}
}

/** Lock the selected role even when its default has never been persisted. */
export async function lockPermissionTemplate(db:Db,session:ClientSession,id:string){
 const base=builtInTemplates[id];if(!base||base.protected)throw new PermissionError('岗位受保护');
 await db.collection('permission_templates').updateOne({_id:id as any},{$setOnInsert:{name:base.name,permissions:base.permissions,version:0,...(id==='staff'?{staffOperationsPolicyVersion}:{})},$inc:{authorizationFence:1}},{upsert:true,session});
 return (await db.collection('permission_templates').findOne({_id:id as any},{session}))!;
}

export function requireManageableTarget(manager:AuthorizedActor,target:AuthorizedActor,legacyRole?:string){
 if(target.isOwner)throw new PermissionError('所有者受保护；请使用我的账号改密，交接另行设计');
 if(target.id===manager.id)throw new PermissionError('不能通过员工管理修改自己');
 const senior=target.isDeveloper||target.templateId==='manager'||legacyRole==='admin';
 if(senior&&!can(manager,'employee.managers'))throw new PermissionError('未获管理店长授权');
 if(!hasAdministratorAccess(manager)&&(senior||target.permissions.some(p=>!manager.permissions.includes(p)||p.startsWith('employee.')||p==='template.edit')))throw new PermissionError('只能管理授权范围内的普通员工');
}
