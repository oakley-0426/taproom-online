/** Reviewable, opt-in migration. Default is a read-only plan; never invoked on startup. */
import {getDb,getClient} from './mongo.mjs';
import {builtInTemplates} from '../lib/permissions';
import {captureBackup,writeBackup} from './backup-store.mjs';
const apply=process.argv.includes('--apply');
const client=await getClient();
try{
 const db=await getDb(),meta=await db.collection('store_meta').findOne({_id:'main' as any});
 if(!meta)throw Error('缺少门店元数据，请先核查所有者');
 const users=await db.collection('users').find({}).toArray();
 if(!users.some((u:any)=>String(u._id)===meta.owner&&!u.disabled))throw Error('所有者账号不存在或已停用，禁止自动修复');
 const plan=users.filter((u:any)=>!u.templateId).map((u:any)=>({id:String(u._id),templateId:String(u._id)===meta.owner?(u.role==='admin'?'owner':'legacy-owner'):u.role==='admin'?'legacy-admin':'legacy-staff'}));
 console.log(JSON.stringify({database:db.databaseName,mode:apply?'apply':'read-only',changes:plan},null,2));
 if(apply){
  if(process.env.PERMISSION_MIGRATION_DB!==db.databaseName)throw Error('须设置 PERMISSION_MIGRATION_DB 与目标库名完全一致');
  const backup=await writeBackup(await captureBackup(db,client));console.log('迁移前备份已验证并保存：'+backup);
  const session=client.startSession();try{await session.withTransaction(async()=>{
   const currentMeta=await db.collection('store_meta').findOne({_id:'main' as any},{session});if(currentMeta?.owner!==meta.owner)throw Error('所有者已变化，请重新核查');
   if(!await db.collection('users').findOne({_id:meta.owner,disabled:{$ne:true}},{session}))throw Error('所有者账号不存在或已停用，禁止自动修复');
   for(const [id,t] of Object.entries(builtInTemplates))await db.collection('permission_templates').updateOne({_id:id as any},{$setOnInsert:{name:t.name,permissions:t.permissions,protected:!!t.protected,version:1}},{upsert:true,session});
   for(const item of plan){const user=await db.collection('users').findOne({_id:item.id as any},{session});if(!user||user.templateId)continue;const expected=String(user._id)===meta.owner?(user.role==='admin'?'owner':'legacy-owner'):user.role==='admin'?'legacy-admin':'legacy-staff';if(expected!==item.templateId)throw Error('账号在计划后变化，请重试');
    // Legacy reads treat absent, null and empty template fields alike. Match the
    // value just read so the applied changes agree with that compatibility plan.
    await db.collection('users').updateOne({_id:user._id,templateId:user.templateId===undefined?{$exists:false}:user.templateId},{$set:{templateId:item.templateId,displayName:user.displayName||user.username,allow:user.allow||[],deny:user.deny||[]},$inc:{permissionVersion:1}},{session});
   }
   await db.collection('permission_audit').insertOne({_id:crypto.randomUUID() as any,actorId:'migration',actorName:'显式权限迁移脚本',at:new Date(),action:'employee.migrate',target:'users',changes:plan},{session});
  });}finally{await session.endSession();}
 }
}finally{await client.close();}
