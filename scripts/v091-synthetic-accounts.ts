import {randomUUID} from 'node:crypto';
import {writeFile,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import type {Db} from 'mongodb';
import {passwordHash} from '../lib/auth';
import type {Permission} from '../lib/permissions';
/** Only the two explicitly synthetic 0.9.1 profiles may receive these QA roles. */
export async function createV091SyntheticAccounts(db:Db,directory:string){
 if(!['taproom_v091_qa','taproom_v091_local'].includes(db.databaseName)||!await db.collection('v084_development_ownership').findOne({_id:'main' as any,synthetic:true})||!(await db.collection('store_meta').findOne({_id:'main' as any,owner:'v091-synthetic-admin'})))throw Error('拒绝在非0.9.1专属合成库创建测试角色。');
 const file=join(directory,'QA-ACCOUNTS.md');
 try{const stat=await lstat(file);if(!stat.isFile()||stat.isSymbolicLink()||(stat.mode&0o077))throw Error('测试账号私有记录归属异常。');return;}catch(error:any){if(error.code!=='ENOENT')throw error;}
 const roles:{id:string;username:string;displayName:string;templateId:string;allow:Permission[]}[]=[
 {id:'v091-synthetic-staff',username:'v091_staff_'+randomUUID().slice(0,8),displayName:'0.9.1 合成普通店员',templateId:'staff',allow:[]},
 {id:'v091-synthetic-preparer',username:'v091_preparer_'+randomUUID().slice(0,8),displayName:'0.9.1 合成采购资料员',templateId:'readonly',allow:['purchase.view','purchase.edit','purchase.receive','inventory.view','inventory.receive','beer.view','beer.edit','beer.image','beer.label','supplier.view','supplier.edit','catalog.view','catalog.edit','files.read','files.write','search.web','model.call']},
 {id:'v091-synthetic-viewer',username:'v091_viewer_'+randomUUID().slice(0,8),displayName:'0.9.1 合成仅查看',templateId:'readonly',allow:['purchase.view','inventory.view','beer.view','supplier.view','catalog.view','files.read','report.view']},
 {id:'v091-synthetic-handler',username:'v091_handler_'+randomUUID().slice(0,8),displayName:'0.9.1 合成反馈处理人',templateId:'readonly',allow:['beer.view','feedback.handle']},
 ];
 const passwords=roles.map(()=>randomUUID()+'Aa!');
 if(await db.collection('users').countDocuments({_id:{$in:roles.map(role=>role.id)} as any}))throw Error('测试角色已存在但私有记录缺失；拒绝重置密码或覆盖。');
 await db.collection('users').insertMany(roles.map((role,index)=>({...role,_id:role.id as any,id:undefined,role:'staff',passwordHash:passwordHash(passwords[index]),passwordVersion:0,permissionVersion:0,mustChangePassword:false,disabled:false,deny:[]})));
 await writeFile(file,'# 0.9.1 合成验收角色（仅本机）\n\n老板账号在同目录 ACCESS.md。以下账号仅本库使用，勿拍摄本页、令牌或密码。\n\n'+roles.map((role,index)=>role.displayName+'\n账号：'+role.username+'\n密码：'+passwords[index]+'\n岗位：'+role.templateId+'；单独授权：'+(role.allow.join('、')||'无')+'\n').join('\n')+'\n反馈处理人仅用于本地站内流程，不开启外发通知。\n',{flag:'wx',mode:0o600});
}
