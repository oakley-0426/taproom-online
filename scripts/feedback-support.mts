/** Explicit maintenance authorization, never run by health/status/start commands.
 * Supply only MONGODB_URI/MONGODB_DB; this command never loads service credentials. */
import {randomUUID} from 'node:crypto';
import {getDb,getClient} from './mongo.mjs';
const [action,userId,...rest]=process.argv.slice(2);
if(!['grant-lead','revoke-lead'].includes(action)||!userId||rest.length||!process.env.MONGODB_URI||!process.env.MONGODB_DB)throw Error('用法：显式设置 MONGODB_URI / MONGODB_DB 后，node --import tsx scripts/feedback-support.mts grant-lead|revoke-lead <稳定用户ID>');
if(action==='grant-lead')throw Error('旧支持负责人不再授予反馈访问权；请在员工与权限中明确选择开发人员分类。');
const db=await getDb(),client=await getClient(),session=client.startSession();
try{await session.withTransaction(async()=>{
 const user=await db.collection('users').findOne({_id:userId as any,...(action==='grant-lead'?{disabled:{$ne:true}}:{}),realm:{$ne:'supplier'},role:{$ne:'supplier'},passwordHash:{$not:/^supplier-scrypt-v1\$/}},{session,projection:{_id:1,feedbackSupportLead:1,mustChangePassword:1}});
 if(!user)throw Error('目标必须是现有门店账号；授予时须未停用，供应商身份不能获支持权限');
 if(action==='grant-lead'&&user.mustChangePassword)throw Error('目标账号须先修改初始密码');
 const enabled=action==='grant-lead';
 if(user.feedbackSupportLead===enabled)return;
 await db.collection('users').updateOne({_id:user._id},{$set:{feedbackSupportLead:enabled},$inc:{permissionVersion:1,authorizationFence:1}},{session});
 await db.collection('permission_audit').insertOne({_id:randomUUID() as any,actorId:'controlled-maintenance',actorName:'受控支持授权',action:'feedback.support-lead.'+(enabled?'grant':'revoke'),target:userId,at:new Date(),changes:{feedbackSupportLead:enabled}},{session});
 });console.log('支持负责人授权已更新；未改变经营权限。');
}finally{await session.endSession();await client.close();}
