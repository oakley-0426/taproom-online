import {createHash} from 'node:crypto';
import type {ClientSession,Db} from 'mongodb';
import {getDb} from '../scripts/mongo.mjs';
import {readStoreWithRelated,saveStore} from '../db/store';
import {actor,sameOrigin} from './auth';
import {audit,authorizeCommit,authorizedTransaction,PermissionError,requirePermissions,type AuthorizedActor} from './authorization';
import {purchaseOrders,type PurchaseOrderImport} from './purchase-orders';
import {PurchaseImportError,readPurchaseImportBody} from './purchase-import-db';
import {createFeishuApprovalClient,FeishuApprovalError,readFeishuApprovalConfig} from './feishu-approval-client';
import {createFeishuApprovalDownloader} from './feishu-approval-download';
import type {FeishuApprovalConfig,FeishuApprovalDetail,FeishuApprovalMeta,FeishuApprovalSourceView,FeishuApprovalWorkspace,FeishuAttachmentCandidate} from './feishu-approval-types';
import type {FeishuApprovalSource,FeishuApprovalStoredFile,FeishuApprovalVersion} from './feishu-approval-store-types';

export const feishuApprovalPermissions=['purchase.view','purchase.edit','supplier.view','beer.view'] as const;
const heads='feishu_approval_sources',versions='feishu_approval_versions';
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
export const feishuApprovalSourceId=(tenantKey:string,approvalCode:string,instanceId:string)=>hash(JSON.stringify([tenantKey,approvalCode,instanceId]));
const validId=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const response=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const sourceView=(source:FeishuApprovalSource,version:FeishuApprovalVersion):FeishuApprovalSourceView=>({
  id:source._id,kind:source.kind,instanceId:source.instanceId,number:source.number,status:source.status,
  completedAt:source.completedAt,versionId:version._id,fields:version.fields,warnings:version.warnings,
  files:version.files.map(({dataBase64:_,sha256:__,...file})=>({...file,...(file.status==='saved'?{url:`/api/procurement/imports/feishu/${source._id}/files/${file.id}?version=${version._id}`}:{})})),
  links:source.links,needsReview:source.status!=='APPROVED'||source.links.some(link=>link.versionId!==source.latestVersionId),updatedAt:source.updatedAt,
});

async function requireActor(request:Request){
  const user=await actor(request);if(!user)throw new FeishuApprovalError('请先登录',401);
  requirePermissions(user,feishuApprovalPermissions);return user;
}
async function importsIn(db:Db,session?:ClientSession){
  return await db.collection('purchase_import_sources').find({'registered.purchaseIds':{$exists:true}},{session,projection:{_id:1,name:1,'registered.purchaseIds':1}}).toArray() as unknown as PurchaseOrderImport[];
}
async function workspace(user:AuthorizedActor,capability=readFeishuApprovalConfig().capability):Promise<FeishuApprovalWorkspace>{
  requirePermissions(user,feishuApprovalPermissions);
  const snapshot=await readStoreWithRelated(user.id,async(db,session)=>{
    const sources=await db.collection<FeishuApprovalSource>(heads).aggregate<FeishuApprovalSource>([
      // Legacy snapshots may store seconds while newer instances return milliseconds.
      {$set:{sortCompletedAt:{$cond:[
        {$and:[{$isNumber:'$completedAt'},{$gt:['$completedAt',0]},{$lte:['$completedAt',8640000000000000]}]},
        {$cond:[{$lt:['$completedAt',1e12]},{$multiply:['$completedAt',1000]},'$completedAt']},0,
      ]}}},
      {$sort:{sortCompletedAt:-1,_id:1}},{$limit:50},{$unset:'sortCompletedAt'},
    ],{session}).toArray();
    const snapshots=await db.collection<FeishuApprovalVersion>(versions).find({_id:{$in:sources.map(source=>source.latestVersionId)}},{session,projection:{'files.dataBase64':0}}).toArray();
    return {sources,snapshots,imports:await importsIn(db,session)};
  });
  const byId=new Map(snapshot.related.snapshots.map(version=>[version._id,version]));
  return {capability,revision:snapshot.revision,sources:snapshot.related.sources.flatMap(source=>{
    const version=byId.get(source.latestVersionId);if(!version||version.sourceId!==source._id)throw new FeishuApprovalError('审批来源版本不完整，请核对备份或重新同步',409);
    return [sourceView(source,version)];
  }),orders:purchaseOrders(snapshot.state,{imports:snapshot.related.imports.map(row=>({...row,id:String((row as any)._id||row.id)}))}).map(order=>({id:order.id,number:order.number,lineCount:order.lines.length}))};
}

type Client=ReturnType<typeof createFeishuApprovalClient>;
type Downloader=(candidate:FeishuAttachmentCandidate,signal?:AbortSignal,limitBytes?:number)=>Promise<{bytes:Buffer;name:string;mimeType:string;sha256:string}>;
type Dependencies={config?:()=>ReturnType<typeof readFeishuApprovalConfig>;client?:(config:FeishuApprovalConfig)=>Client;download?:(config:FeishuApprovalConfig)=>Downloader};

/** Only safe normalized fields and locally verified bytes are persisted. Signed provider URLs remain in memory. */
async function saveDetail(user:AuthorizedActor,config:FeishuApprovalConfig,detail:FeishuApprovalDetail,download:Downloader,observed:FeishuApprovalSource|null,signal:AbortSignal,scheduled=false){
  const id=feishuApprovalSourceId(config.tenantKey,detail.approvalCode,detail.instanceId),files:FeishuApprovalStoredFile[]=[];
  if(detail.status!=='APPROVED'||!Number.isFinite(detail.completedAt)||detail.completedAt<=0)throw new FeishuApprovalError('审批尚未整单通过，不读取完整资料',409);
  if(detail.fields.length>200||detail.fields.reduce((count,field)=>count+field.text.length,0)>160000||detail.attachments.length>20)throw new FeishuApprovalError('审批资料超出本次处理范围，请缩小单据或人工核对',422);
  let total=0,attempted=0;
  for(const [index,candidate] of detail.attachments.entries()){
    const fileId=hash(id+':'+candidate.id+':'+index),name=candidate.name.replace(/https?:\S+/gi,'[外部链接]').replace(/[\u0000-\u001f\u007f/\\]/g,' ').slice(0,160)||'审批附件';
    const limit=Math.min(5*1024*1024,8*1024*1024-attempted);
    try{
      if(signal.aborted)throw new FeishuApprovalError('本次手动同步已到时间上限，剩余附件待补采',503);
      if(limit<=0)throw new FeishuApprovalError('本单附件读取预算已用完，剩余附件待补采',413);
      const file=await download(candidate,signal,limit);
      if(!file.bytes.length||file.bytes.length>limit||file.bytes.length>5*1024*1024||total+file.bytes.length>8*1024*1024)throw new FeishuApprovalError('本单附件总量超过8MiB，剩余附件待补采',413);
      if(!['image/png','image/jpeg','image/webp','application/pdf'].includes(file.mimeType))throw new FeishuApprovalError('附件格式无效',422);
      const digest=createHash('sha256').update(file.bytes).digest('hex');if(digest!==file.sha256)throw new FeishuApprovalError('附件完整性校验失败',422);
      attempted+=file.bytes.length;total+=file.bytes.length;files.push({id:fileId,name:file.name,mimeType:file.mimeType,size:file.bytes.length,sha256:digest,status:'saved',dataBase64:file.bytes.toString('base64'),...(candidate.paymentComment?{paymentComment:true}:{})});
    }catch(error){attempted+=Math.max(0,limit);files.push({id:fileId,name,mimeType:'',size:0,sha256:'',status:'failed',...(candidate.paymentComment?{paymentComment:true}:{}),message:error instanceof FeishuApprovalError?error.message:'附件未能保存，请重新同步补采'});}
  }
  const warnings=[...detail.warnings,...(files.some(file=>file.status==='failed')?['部分附件未保存；请查看失败原因并重新同步补采，不能视为图文资料齐全']:[])].slice(0,40);
  const fields=detail.fields,fingerprint=hash(JSON.stringify({fields,files,warnings})),versionId=hash(id+':'+fingerprint),now=new Date().toISOString();
  await authorizedTransaction(user,feishuApprovalPermissions,scheduled?'feishuPaymentCommentsScheduled':'feishuApprovalSync',id,{kind:detail.kind,instanceId:detail.instanceId,versionId,files:files.map(file=>({id:file.id,status:file.status,size:file.size}))},async(db,session)=>{
    const current=await db.collection<FeishuApprovalSource>(heads).findOne({_id:id},{session});
    if(current&&current.sourceRevision!==observed?.sourceRevision){
      if(current.status==='APPROVED'&&current.latestVersionId===versionId)return;
      throw new FeishuApprovalError('同一来源状态或版本已被另一项操作更新，请刷新后重试',409);
    }
    if(current?.status==='APPROVED'&&current.latestVersionId===versionId&&current.completedAt===detail.completedAt&&current.number===detail.number)return;
    const version:FeishuApprovalVersion={_id:versionId,sourceId:id,fingerprint,fields,files,warnings,createdAt:now,createdBy:user.id};
    await db.collection<FeishuApprovalVersion>(versions).updateOne({_id:versionId},{$setOnInsert:version},{upsert:true,session});
    const source:FeishuApprovalSource={_id:id,tenantKey:config.tenantKey,approvalCode:detail.approvalCode,instanceId:detail.instanceId,kind:detail.kind,number:detail.number,status:'APPROVED',startedAt:detail.startedAt,completedAt:detail.completedAt,latestVersionId:versionId,createdAt:current?.createdAt||now,createdBy:current?.createdBy||user.id,updatedAt:now,sourceRevision:(current?.sourceRevision||0)+1,links:current?.links||[]};
    await db.collection<FeishuApprovalSource>(heads).replaceOne({_id:id},source,{upsert:true,session});
  });
  return id;
}

async function importInstance(user:AuthorizedActor,config:FeishuApprovalConfig,meta:FeishuApprovalMeta,client:Client,download:Downloader,signal:AbortSignal,scheduled=false){
  if(signal.aborted)throw new FeishuApprovalError('本次手动同步已到时间上限，未处理来源请重新查询',503);
  const db:Db=await getDb(),id=feishuApprovalSourceId(config.tenantKey,meta.approvalCode,meta.instanceId),observed=await db.collection<FeishuApprovalSource>(heads).findOne({_id:id});
  let detail:FeishuApprovalDetail;
  try{detail=await client.detail(meta);}catch(error){
    if(observed&&error instanceof FeishuApprovalError&&[409,410].includes(error.status))await authorizedTransaction(user,feishuApprovalPermissions,'feishuApprovalUnavailable',id,{status:'UNAVAILABLE'},async(transactionDb,session)=>{
      // Explicit invalidation is conservative even if another sync committed meanwhile.
      // A valid restore must begin from this new source revision and recheck the provider.
      const current=await transactionDb.collection<FeishuApprovalSource>(heads).findOne({_id:id},{session});
      if(current)await transactionDb.collection<FeishuApprovalSource>(heads).updateOne({_id:id,sourceRevision:current.sourceRevision},{$set:{status:'UNAVAILABLE',updatedAt:new Date().toISOString()},$inc:{sourceRevision:1}},{session});
    });
    throw error;
  }
  if(detail.approvalCode!==meta.approvalCode||detail.instanceId!==meta.instanceId||detail.kind!==meta.kind)throw new FeishuApprovalError('审批来源与本次查询不一致，未保存',409);
  return saveDetail(user,config,detail,download,observed,signal,scheduled);
}

/** Read only the already archived payment instance for this tenant and definition. No order or payment writes. */
export async function refreshArchivedPayment(user:AuthorizedActor,source:FeishuApprovalSource,config:FeishuApprovalConfig){
  requirePermissions(user,feishuApprovalPermissions);
  if(source.kind!=='payment'||source.tenantKey!==config.tenantKey||source.approvalCode!==config.paymentApprovalCode)throw new FeishuApprovalError('付款审批来源与当前企业配置不符',403);
  const signal=AbortSignal.timeout(60000);
  const client=createFeishuApprovalClient(config,(url,init)=>fetch(url,{...init,signal:AbortSignal.any([signal,...(init?.signal?[init.signal]:[])])}));
  await importInstance(user,config,{instanceId:source.instanceId,approvalCode:source.approvalCode,kind:'payment',number:source.number,status:'APPROVED',startedAt:source.startedAt,completedAt:source.completedAt},client,createFeishuApprovalDownloader(config),signal,true);
  const db:Db=await getDb();
  const head=await db.collection<FeishuApprovalSource>(heads).findOne({_id:source._id},{projection:{latestVersionId:1}});
  if(!head||await db.collection<FeishuApprovalVersion>(versions).findOne({_id:head.latestVersionId,files:{$elemMatch:{status:'failed',paymentComment:true}}},{projection:{_id:1}}))throw new FeishuApprovalError('部分评论附件未能保存，需重新读取',503);
  return source._id;
}

/** Metadata-only association reuses the existing revision/idempotency/authorization transaction. */
async function associate(user:AuthorizedActor,input:any,key:string,unlink=false){
  const allowed=['action','sourceId','versionId','orderId','revision','confirmed'];
  if(Object.keys(input).some(name=>!allowed.includes(name))||!validId(input.sourceId)||!validId(input.versionId)||typeof input.orderId!=='string'||!input.orderId||input.orderId.length>200||input.confirmed!==true||!Number.isSafeInteger(input.revision)||input.revision<0)throw new FeishuApprovalError('请明确核对来源版本和原订购单后确认关联',400);
  if(!key||key.length>120||/[\u0000-\u001f\u007f]/.test(key))throw new FeishuApprovalError('请提供有效的请求标识',400);
  const fingerprint=hash(JSON.stringify({unlink,sourceId:input.sourceId,versionId:input.versionId,orderId:input.orderId})),token=user.id+':feishu-link:'+key;
  const snap=await readStoreWithRelated(user.id,async(db,session)=>({source:await db.collection<FeishuApprovalSource>(heads).findOne({_id:input.sourceId},{session}),imports:await importsIn(db,session)}));
  const prior=snap.state.processed.find(item=>item.key===token);
  if(prior){if(prior.hash!==fingerprint)throw new FeishuApprovalError('同一请求标识不能提交不同关联',409);return;}
  const source=snap.related.source;if(!source)throw new FeishuApprovalError('审批来源不存在',404);
  if(input.revision!==snap.revision)throw new FeishuApprovalError('系统资料已更新，请刷新后重新核对',409);
  const previous=source.links.find(link=>link.orderId===input.orderId);
  if(unlink){if(previous&&previous.versionId!==input.versionId)throw new FeishuApprovalError('关联版本已变化，请刷新后核对',409);}
  else if(source.status!=='APPROVED'||source.latestVersionId!==input.versionId)throw new FeishuApprovalError('来源已更新或不再通过，请重新同步核对',409);
  const order=purchaseOrders(snap.state,{imports:snap.related.imports.map(row=>({...row,id:String((row as any)._id||row.id)}))}).find(item=>item.id===input.orderId);
  if(!order&&!unlink)throw new FeishuApprovalError('请选择已有订购单；不按名称、图片或金额自动认领',404);
  if(!previous&&!unlink&&source.links.length>=50)throw new FeishuApprovalError('本单关联数量超过本次处理范围',422);
  const next={...snap.state,processed:[...snap.state.processed,{key:token,hash:fingerprint,result:{sourceId:source._id,orderId:input.orderId,unlinked:unlink}}]};
  const saved=await saveStore(next,snap.revision,async(db,session)=>{
    const fresh=await authorizeCommit(db,session,user,feishuApprovalPermissions),current=await db.collection<FeishuApprovalSource>(heads).findOne({_id:source._id},{session});
    if(!current||current.sourceRevision!==source.sourceRevision||current.latestVersionId!==source.latestVersionId)throw new FeishuApprovalError('来源或关联已变化，请刷新后核对',409);
    const links=current.links.filter(link=>link.orderId!==input.orderId);
    if(!unlink)links.push({orderId:order!.id,orderNumber:order!.number,purchaseIds:order!.purchaseIds,versionId:source.latestVersionId,at:new Date().toISOString(),by:fresh.id});
    await db.collection<FeishuApprovalSource>(heads).updateOne({_id:source._id,sourceRevision:source.sourceRevision},{$set:{links,updatedAt:new Date().toISOString()},$inc:{sourceRevision:1}},{session});
    await audit(db,session,fresh,unlink?'feishuApprovalUnlink':'feishuApprovalLink',source._id,{orderId:input.orderId,versionId:input.versionId,revision:snap.revision});
  });
  if(!saved){const latest=await readStoreWithRelated(user.id,async()=>null),previousResult=latest.state.processed.find(item=>item.key===token);if(previousResult?.hash===fingerprint)return;throw new FeishuApprovalError('另一项操作已先完成，请刷新后核对',409);}
}

export function createFeishuApprovalHandlers(dependencies:Dependencies={}){
  const getConfig=dependencies.config||readFeishuApprovalConfig;
  const currentConfig=()=>{const result=getConfig();if(!result.config||!result.capability.enabled||!result.capability.ready)throw new FeishuApprovalError(result.capability.message,501);return result.config;};
  async function deliver(request:Request,extras:Record<string,unknown>={}){const user=await requireActor(request),result=await workspace(user,getConfig().capability);return response({...result,...result.capability,...extras});}
  return {
    async GET(request:Request){try{return await deliver(request);}catch(error){return failure(error);}},
    async POST(request:Request){
      if(!sameOrigin(request))return response({message:'来源不匹配'},403);
      try{
        const user=await requireActor(request);
        const bytes=await readPurchaseImportBody(request,12000),input=JSON.parse(bytes.toString('utf8'));
        if(!input||typeof input!=='object'||Array.isArray(input))throw new FeishuApprovalError('请求格式错误',400);
        if(input.action==='link'||input.action==='unlink'){
          await associate(user,input,request.headers.get('Idempotency-Key')||'',input.action==='unlink');return await deliver(request,{message:input.action==='unlink'?'信息关联已解除；原订购单、付款及库存保持原记录':'信息已关联原订购单；实际付款和实收仍分别办理'});
        }
        // Local archive associations work offline; only external reads require opt-in.
        if(!getConfig().capability.enabled)throw new FeishuApprovalError(getConfig().capability.message,501);
        const config=currentConfig(),signal=AbortSignal.any([request.signal,AbortSignal.timeout(60000)]);
        const client=dependencies.client?dependencies.client(config):createFeishuApprovalClient(config,(url,init)=>fetch(url,{...init,signal:AbortSignal.any([signal,...(init?.signal?[init.signal]:[])])}));
        const download=(dependencies.download||createFeishuApprovalDownloader)(config);
        if(input.action==='refresh'){
          if(Object.keys(input).some(name=>!['action','id'].includes(name))||!validId(input.id))throw new FeishuApprovalError('请选择已保存的审批来源',400);
          const db:Db=await getDb(),source=await db.collection<FeishuApprovalSource>(heads).findOne({_id:input.id});if(!source)throw new FeishuApprovalError('审批来源不存在',404);
          if(source.tenantKey!==config.tenantKey||source.approvalCode!==(source.kind==='purchase'?config.purchaseApprovalCode:config.paymentApprovalCode))throw new FeishuApprovalError('此来源不属于当前企业和审批定义白名单',403);
          await importInstance(user,config,{instanceId:source.instanceId,approvalCode:source.approvalCode,kind:source.kind,number:source.number,status:'APPROVED',startedAt:source.startedAt,completedAt:source.completedAt},client,download,signal);
          return await deliver(request,{message:'来源已重新读取；请核对本地附件状态及已有订单关联'});
        }
        if(input.action!=='sync'||Object.keys(input).some(name=>!['action','kind','from','to','pageToken'].includes(name))||!['purchase','payment'].includes(input.kind)||!Number.isSafeInteger(input.from)||!Number.isSafeInteger(input.to)||input.from<0||input.to<=input.from||input.to-input.from>30*86400000||input.to>Date.now()+86400000||input.pageToken!==undefined&&(typeof input.pageToken!=='string'||!input.pageToken||input.pageToken.length>2000))throw new FeishuApprovalError('请选择采购或付款审批，查询创建日期范围须在30天以内',400);
        const page=await client.query({kind:input.kind,from:input.from,to:input.to,pageToken:input.pageToken}),warnings:string[]=[];
        if(page.items.length>10||page.hasMore&&(!page.pageToken||page.pageToken===input.pageToken))throw new FeishuApprovalError('审批分页结果无效，请重新查询，未读取本页详情',502);
        let synced=0;
        for(const meta of page.items){
          try{await requireActor(request);await importInstance(user,config,meta,client,download,signal);synced++;}
          catch(error){if(error instanceof PermissionError)throw error;warnings.push(error instanceof FeishuApprovalError?error.message:'一张审批资料暂未保存，请重新查询或补采');}
        }
        return await deliver(request,{synced,warnings,pagination:{hasMore:page.hasMore,...(page.pageToken?{pageToken:page.pageToken}:{})},message:`本页保存 ${synced} 张审批资料；未改变订购、付款或实物库存`});
      }catch(error){return failure(error);}
    },
  };
}

export async function readFeishuApprovalFile(request:Request,sourceId:string,fileId:string){
  try{
    await requireActor(request);if(!validId(sourceId)||!validId(fileId))throw new FeishuApprovalError('附件不存在',404);
    const db:Db=await getDb(),source=await db.collection<FeishuApprovalSource>(heads).findOne({_id:sourceId});
    if(!source)throw new FeishuApprovalError('审批来源不存在',404);
    const versionId=new URL(request.url).searchParams.get('version')||source.latestVersionId;if(!validId(versionId))throw new FeishuApprovalError('附件版本不存在',404);
    const version=await db.collection<FeishuApprovalVersion>(versions).findOne({_id:versionId,sourceId}),file=version?.files.find(item=>item.id===fileId&&item.status==='saved');
    if(!file?.dataBase64)throw new FeishuApprovalError('附件尚未保存，请重新同步补采',404);
    const bytes=Buffer.from(file.dataBase64,'base64');if(bytes.length!==file.size||createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw new FeishuApprovalError('附件完整性校验失败，请核对备份',409);
    await requireActor(request);
    return new Response(new Uint8Array(bytes),{headers:{'Content-Type':file.mimeType,'Content-Length':String(bytes.length),'Content-Disposition':`inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});
  }catch(error){return failure(error);}
}

function failure(error:unknown){
  if(error instanceof FeishuApprovalError)return response({message:error.message,code:error.status===403?'feishu_access_unavailable':'feishu_error'},error.status);
  if(error instanceof PurchaseImportError)return response({message:error.message},error.status);
  if(error instanceof PermissionError)return response({message:error.message,code:'permission_denied'},403);
  if(error instanceof SyntaxError)return response({message:'请求格式错误'},400);
  return response({message:'审批资料处理暂不可用，请保留当前选择，查询本地结果后重试'},503);
}
