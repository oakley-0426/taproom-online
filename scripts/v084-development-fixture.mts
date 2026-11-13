import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import type {ClientSession,Db} from 'mongodb';
import type {FeishuApprovalSource,FeishuApprovalVersion,FeishuApprovalStoredFile} from '../lib/feishu-approval-store-types';
import {v084RuntimeProfile,matchesV084DatabaseEnvironment} from './v084-development-settings.mjs';

const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
export async function createV084SyntheticFeishuFixture(actorId='v084-synthetic-admin'){
 const bytes=await readFile(resolve('tests/fixtures/v084-synthetic-order.png'));
 if(bytes.length>5*1024*1024||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('合成订单PNG格式或大小无效。');
 const tenantKey='synthetic-v084-tenant',approvalCode='synthetic-v084-purchase',instanceId='synthetic-v084-pending-003';
 const sourceId=hash(JSON.stringify([tenantKey,approvalCode,instanceId])),fileId=hash(sourceId+':synthetic-order-image:0');
 const fields=[
  {id:'supplier',name:'供应商',type:'input',text:'V0.8.4 合成供应商'},
  {id:'number',name:'订单编号',type:'input',text:'合成待核对单-084-003'},
  {id:'lines',name:'订单明细',type:'textarea',text:'正常人：20L，2桶，每桶680元，小计1360元；聊天记录：20L，1桶，每桶980元，小计980元。合计3桶，2340元。'},
  {id:'synthetic',name:'合成测试说明',type:'textarea',text:'本地生成的合成审批归档，不对应真实飞书租户或经营订单；等待人工核对，未正式登记、未入库、未付款。'},
 ];
 const files:FeishuApprovalStoredFile[]=[{id:fileId,name:'合成待核对订单-084-003.png',mimeType:'image/png',size:bytes.length,sha256:hash(bytes),status:'saved',dataBase64:bytes.toString('base64')}];
 const warnings=['本地合成测试归档：没有调用外部飞书或模型，明细尚未正式登记。'];
 const fingerprint=hash(JSON.stringify({fields,files,warnings})),versionId=hash(sourceId+':'+fingerprint),now=new Date().toISOString(),at=Date.now();
 const source:FeishuApprovalSource={_id:sourceId,tenantKey,approvalCode,instanceId,kind:'purchase',number:'合成待核对单-084-003',status:'APPROVED',startedAt:at-3600000,completedAt:at,latestVersionId:versionId,createdAt:now,updatedAt:now,createdBy:actorId,sourceRevision:1,links:[]};
 const version:FeishuApprovalVersion={_id:versionId,sourceId,fingerprint,fields,files,warnings,createdAt:now,createdBy:actorId};
 return {source,version};
}

export async function storeV084SyntheticFeishuFixture(db:Db,session:ClientSession,fixture:Awaited<ReturnType<typeof createV084SyntheticFeishuFixture>>){
 if(!matchesV084DatabaseEnvironment(process.env)||db.databaseName!==v084RuntimeProfile(process.env.TAPROOM_PREPARATION_PROFILE).settings.database)throw Error('合成飞书归档只能写入所选profile的专属测试库。');
 const ownership=await db.collection('v084_development_ownership').findOne({_id:'main' as any},{session});
 if(ownership?.synthetic!==true||ownership.instanceId!==process.env.V084_DATABASE_INSTANCE_ID)throw Error('专属合成库归属不匹配。');
 const sources=db.collection<FeishuApprovalSource>('feishu_approval_sources'),versions=db.collection<FeishuApprovalVersion>('feishu_approval_versions');
 if(await sources.findOne({_id:fixture.source._id},{session}))throw Error('此合成待核对单已存在，不覆盖其人工核对结果。');
 await versions.insertOne(fixture.version,{session});await sources.insertOne(fixture.source,{session});
}
