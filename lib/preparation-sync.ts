import {createHash,randomUUID} from 'node:crypto';
import type {Db} from 'mongodb';
import {getDb} from '../scripts/mongo.mjs';
import {actor,cookieName,createSession} from './auth';
import {authorizedTransaction,requirePermissions,resolveUser} from './authorization';
import {createFeishuApprovalHandlers,feishuApprovalPermissions} from './feishu-approval-db';
import {readFeishuApprovalConfig} from './feishu-approval-client';
import {PreparationError} from './preparation-validation';
import type {PreparationSyncStatus} from './preparation-types';

export const preparationSyncCollection='preparation_sync_status';
const leaseMs=10*60000;
type SyncDocument={
  _id:string;actorId:string;state:'running'|'succeeded'|'failed';runId:string;leaseUntil:string;
  message:string;lastAttemptAt:string;lastSuccessAt?:string;nextAttemptAt:string;synced:number;failures:number;scanFrom:number;
};
export function preparationAutoSyncConfig(env:Record<string,string|undefined>=process.env){
  if(env.FEISHU_AUTO_SYNC_ENABLED!=='true')return {enabled:false as const};
  const userId=env.FEISHU_AUTO_SYNC_USER_ID||'',intervalSeconds=Number(env.FEISHU_AUTO_SYNC_INTERVAL_SECONDS||120),lookbackDays=Number(env.FEISHU_AUTO_SYNC_LOOKBACK_DAYS||30),maxPages=Number(env.FEISHU_AUTO_SYNC_MAX_PAGES||100);
  if(!userId||userId.length>200||/[\u0000-\u001f\u007f]/.test(userId)||!Number.isSafeInteger(intervalSeconds)||intervalSeconds<60||intervalSeconds>86400||!Number.isSafeInteger(lookbackDays)||lookbackDays<1||lookbackDays>30||!Number.isSafeInteger(maxPages)||maxPages<1||maxPages>1000)throw new PreparationError('自动同步配置无效：请指定授权账号，间隔60—86400秒，回查1—30天，每轮1—1000页');
  const startAt=env.FEISHU_AUTO_SYNC_START_AT?Date.parse(env.FEISHU_AUTO_SYNC_START_AT):undefined;
  if(startAt!==undefined&&(!Number.isSafeInteger(startAt)||startAt<0||startAt>Date.now()))throw new PreparationError('自动同步起始日期无效');
  return {enabled:true as const,userId,intervalSeconds,lookbackDays,maxPages,...(startAt!==undefined?{startAt}:{})};
}
export async function readPreparationSyncStatus(env:Record<string,string|undefined>=process.env):Promise<PreparationSyncStatus>{
  let settings:ReturnType<typeof preparationAutoSyncConfig>;
  try{settings=preparationAutoSyncConfig(env);}catch{return {enabled:true,state:'failed',message:'飞书自动同步配置无效，请检查后台配置'};}
  if(!settings.enabled)return {enabled:false,state:'disabled',message:'飞书后台自动同步尚未启用'};
  if(!readFeishuApprovalConfig(env).capability.ready)return {enabled:true,state:'failed',message:'飞书只读连接配置尚未完整，自动同步等待重试'};
  const db:Db=await getDb(),document=await db.collection<SyncDocument>(preparationSyncCollection).findOne({_id:'purchase'});
  if(!document)return {enabled:true,state:'idle',message:'自动同步已配置，等待后台工作进程运行'};
  const expired=document.state==='running'&&Date.parse(document.leaseUntil)<=Date.now();
  return {enabled:true,state:expired?'failed':document.state,message:expired?'上次同步中断，后台将在下一轮重试':document.message,lastAttemptAt:document.lastAttemptAt,...(document.lastSuccessAt?{lastSuccessAt:document.lastSuccessAt}:{}),nextAttemptAt:document.nextAttemptAt,synced:document.synced,failures:document.failures};
}

/** A separately supervised worker. It only archives provider sources, never registers orders or inventory. */
export async function runPreparationAutoSync(options:{env?:Record<string,string|undefined>;handlers?:Pick<ReturnType<typeof createFeishuApprovalHandlers>,'POST'>;signal?:AbortSignal}={}):Promise<PreparationSyncStatus>{
  const env=options.env||process.env,settings=preparationAutoSyncConfig(env);
  if(!settings.enabled)return {enabled:false,state:'disabled',message:'飞书后台自动同步尚未启用'};
  const providerConfig=readFeishuApprovalConfig(env).config;
  if(!providerConfig)throw new PreparationError('飞书只读连接配置尚未完整，未启动自动同步');
  const db:Db=await getDb(),user=await db.collection('users').findOne({_id:settings.userId as any,disabled:{$ne:true}});
  if(!user)throw new PreparationError('自动同步授权账号不可用',403);
  const resolved=await resolveUser(db,user);requirePermissions(resolved,feishuApprovalPermissions);
  const token=await createSession(resolved.id,resolved.passwordVersion),base='http://preparation-worker.invalid';
  const request=(body:unknown)=>new Request(base+'/api/procurement/imports/feishu',{method:'POST',headers:{Origin:base,Host:'preparation-worker.invalid',Cookie:cookieName+'='+token,'Content-Type':'application/json'},body:JSON.stringify(body),...(options.signal?{signal:options.signal}:{})});
  const serviceActor=await actor(request({}));if(!serviceActor){await db.collection('auth_sessions').deleteOne({_id:createHash('sha256').update(token).digest('hex') as any});throw new PreparationError('自动同步会话不可用',403);}
  const runId=randomUUID(),startedAt=Date.now(),nextAttemptAt=new Date(startedAt+settings.intervalSeconds*1000).toISOString();
  let leased=false,synced=0,failures=0,scanFrom=startedAt-settings.lookbackDays*86400000;
  const update=async(state:SyncDocument['state'],message:string)=>{
    const result=await db.collection<SyncDocument>(preparationSyncCollection).updateOne({_id:'purchase',runId},{$set:{state,message,synced,failures,nextAttemptAt,leaseUntil:new Date(state==='running'?Date.now()+leaseMs:Date.now()).toISOString(),...(state==='succeeded'?{lastSuccessAt:new Date().toISOString()}:{})}});
    if(!result.matchedCount)throw new PreparationError('后台同步执行归属已变化，当前进程停止重试',409);
  };
  try{
    leased=await authorizedTransaction(serviceActor,feishuApprovalPermissions,'feishuAutoSyncStart','purchase',{},async(transactionDb,session)=>{
      const current=await transactionDb.collection<SyncDocument>(preparationSyncCollection).findOne({_id:'purchase'},{session});
      if(current?.state==='running'&&Date.parse(current.leaseUntil)>Date.now())return false;
      // Keep the initial lower bound across runs. A long approval may complete
      // after 30 days; sliding the window would silently miss that completion.
      scanFrom=settings.startAt??current?.scanFrom??scanFrom;
      const now=new Date().toISOString();
      const document:SyncDocument={_id:'purchase',actorId:serviceActor.id,state:'running',runId,leaseUntil:new Date(Date.now()+leaseMs).toISOString(),message:'正在读取已通过的采购审批，完成后等待人工核对',lastAttemptAt:now,...(current?.lastSuccessAt?{lastSuccessAt:current.lastSuccessAt}:{}),nextAttemptAt,synced:0,failures:0,scanFrom};
      await transactionDb.collection<SyncDocument>(preparationSyncCollection).replaceOne({_id:'purchase'},document,{upsert:true,session});return true;
    });
    if(!leased)return {enabled:true,state:'running',message:'另一后台进程正在同步，本轮已跳过'};
    const handlers=options.handlers||createFeishuApprovalHandlers({config:()=>readFeishuApprovalConfig(env)}),incompleteSources=new Set<string>();
    const existingSources=await db.collection('feishu_approval_sources').find({tenantKey:providerConfig.tenantKey,approvalCode:providerConfig.purchaseApprovalCode,kind:'purchase'},{projection:{_id:1}}).sort({_id:1}).limit(settings.maxPages*10+1).toArray();
    if(existingSources.length>settings.maxPages*10)throw new PreparationError('已有审批数量超过本轮复核上限，请提高后台分页设置后重试',422);
    let from=scanFrom,to=Math.min(scanFrom+30*86400000,startedAt);
    let pageToken:string|undefined,hasMore=false;
    for(let page=0;page<settings.maxPages&&from<startedAt;page++){
      options.signal?.throwIfAborted();
      if(!await actor(request({})))throw new PreparationError('自动同步授权已撤销',403);
      const response=await handlers.POST(request({action:'sync',kind:'purchase',from,to,...(pageToken?{pageToken}:{})}));
      // Never store provider errors, tokens or external URLs in the status collection.
      if(!response.ok)throw new PreparationError(response.status===403||response.status===401?'自动同步授权已失效，等待重新配置':'飞书读取暂时失败，后台将在下一轮自动重试',response.status);
      const result=await response.json();
      if(!Number.isSafeInteger(result.synced)||result.synced<0||!result.pagination||typeof result.pagination.hasMore!=='boolean')throw new PreparationError('飞书分页回执无效，后台将在下一轮重试',502);
      synced+=result.synced;failures+=Array.isArray(result.warnings)?result.warnings.length:0;hasMore=result.pagination.hasMore;
      for(const source of Array.isArray(result.sources)?result.sources:[])if(source.status==='APPROVED'&&source.files?.some((file:any)=>file.status==='failed'))incompleteSources.add(source.id);
      await update('running','正在读取已通过的采购审批，完成后等待人工核对');
      if(!hasMore){
        if(to>=startedAt)break;
        from=to;to=Math.min(from+30*86400000,startedAt);pageToken=undefined;
        // Another creation-date window remains even though this page ended.
        hasMore=true;continue;
      }
      const next=result.pagination.pageToken;
      if(typeof next!=='string'||!next||next.length>2000||next===pageToken)throw new PreparationError('飞书分页回执无效，后台将在下一轮重试',502);pageToken=next;
    }
    failures+=incompleteSources.size;
    if(hasMore){failures++;throw new PreparationError('本轮已达到分页上限，请提高后台分页设置后重试',422);}
    // APPROVED-only search no longer returns a reverted instance. Recheck the
    // existing archive explicitly so its local state cannot stay approved forever.
    for(const source of existingSources){
      options.signal?.throwIfAborted();
      const response=await handlers.POST(request({action:'refresh',id:String(source._id)}));
      if(!response.ok){
        if([409,410].includes(response.status)){failures++;await update('running','部分已归档审批状态已变化，继续复核其余来源');continue;}
        throw new PreparationError(response.status===401||response.status===403?'自动同步授权已失效，等待重新配置':'已有审批状态复核失败，后台将在下一轮自动重试',response.status);
      }
      const result=await response.json();
      const refreshed=Array.isArray(result.sources)?result.sources.find((item:any)=>item.id===String(source._id)):undefined;
      if(refreshed?.files?.some((file:any)=>file.status==='failed'))failures++;
      await update('running','正在复核已归档采购审批的最新状态');
    }
    if(failures){await update('failed','部分审批或附件未保存完整，后台将在下一轮自动重试；现有来源仍须人工核对');return {enabled:true,state:'failed',message:'部分审批或附件待重试',synced,failures,nextAttemptAt};}
    await update('succeeded','已同步为待核对来源；请人工核对后正式登记');
    return {enabled:true,state:'succeeded',message:'已同步为待核对来源；请人工核对后正式登记',synced,failures:0,nextAttemptAt};
  }catch(error){
    if(leased){failures++;await update('failed',error instanceof PreparationError?error.message:'飞书读取暂时失败，后台将在下一轮自动重试').catch(()=>{});}
    if(error instanceof PreparationError)throw error;
    throw new PreparationError('飞书后台同步暂时失败，下一轮会自动重试',503);
  }finally{await db.collection('auth_sessions').deleteOne({_id:createHash('sha256').update(token).digest('hex') as any}).catch(()=>{});}
}
