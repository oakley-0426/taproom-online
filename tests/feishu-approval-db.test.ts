import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Collection} from 'mongodb';
import type {FeishuApprovalKind,FeishuApprovalMeta,FeishuApprovalDetail,FeishuAttachmentCandidate} from '../lib/feishu-approval-types';

const mongoUri=process.env.MONGODB_URI;
assert(mongoUri&&['127.0.0.1','localhost','[::1]'].includes(new URL(mongoUri).hostname),'Feishu tests require an explicit loopback MongoDB replica set');
const database='taproom_feishu_test_'+randomUUID().replaceAll('-',''),restoreName=database+'_restore';
process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial}=await import('../lib/domain');
const {readStore}=await import('../db/store');
const {createSession,passwordHash}=await import('../lib/auth');
const {createFeishuApprovalHandlers,readFeishuApprovalFile,feishuApprovalPermissions}=await import('../lib/feishu-approval-db');
const {readFeishuApprovalConfig,FeishuApprovalError}=await import('../lib/feishu-approval-client');
const {backupCollections,captureBackup,writeBackup,readBackup,restoreBackup}=await import('../scripts/backup-store.mjs');
const orders=await import('../app/api/procurement/orders/route');
const store=await import('../app/api/store/route');
const db=await getDb(),client=await getClient(),base='http://localhost:3000',path='/api/procurement/imports/feishu';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const digest=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
const started=Date.now()-60000,from=started-3600000,to=started+3600000;
const configResult=readFeishuApprovalConfig({FEISHU_APPROVAL_ENABLED:'true',FEISHU_APP_ID:'synthetic-app',FEISHU_APP_SECRET:'synthetic-only-secret',FEISHU_TENANT_KEY:'synthetic-tenant',FEISHU_PURCHASE_APPROVAL_CODE:'synthetic-purchase',FEISHU_PAYMENT_APPROVAL_CODE:'synthetic-payment',FEISHU_APPROVAL_DOWNLOAD_HOSTS:'files.synthetic.invalid'});
assert(configResult.config&&configResult.capability.ready);
let tokens:Record<string,string>={},orderId='',purchaseIds:string[]=[];
const originalFetch=globalThis.fetch;let unexpectedFetches=0;
globalThis.fetch=async()=>{unexpectedFetches++;throw Error('Feishu DB fixtures must never make an external fetch');};
const directory=await mkdtemp(join(tmpdir(),'taproom-feishu-backup-test-'));

function request(body?:unknown,who='admin',key:string|undefined=randomUUID(),requestPath=path){
  return new Request(base+requestPath,{method:body===undefined?'GET':'POST',headers:{Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+(tokens[who]||'unknown'),'Content-Type':'application/json',...(key===undefined?{}:{'Idempotency-Key':key})},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
async function output(response:Response,status=200):Promise<any>{assert.equal(response.status,status,await response.clone().text());return response.json();}
async function documents(names:string[]){return Object.fromEntries(await Promise.all(names.map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));}
const economicNames=['beers','kegs','tap_sessions','keg_events','daily_reports','stocktakes','purchases','suppliers'];
async function economicSnapshot(){return documents(economicNames);}
async function stateSnapshot(){return documents([...economicNames,'store_meta','idempotency_requests','permission_audit','feishu_approval_sources','feishu_approval_versions']);}
async function sourceDocument(id:string){const source=await db.collection('feishu_approval_sources').findOne({_id:id as any});assert(source);return source;}
async function versionDocument(id:string){const version=await db.collection('feishu_approval_versions').findOne({_id:id as any});assert(version);return version;}
async function setStaffPermissions(allow:readonly string[]){await db.collection('users').updateOne({_id:'worker' as any},{$set:{allow:[...allow]},$inc:{permissionVersion:1}});}

async function fixture(){
  for(const collection of await db.collections())await collection.deleteMany({});
  const state=initial('admin');
  await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
  await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id as any,order})));
  tokens={};
  for(const id of ['admin','worker','reader']){
    await db.collection('users').insertOne({_id:id as any,username:id,role:id==='admin'?'admin':'staff',templateId:'readonly',allow:id==='worker'?[...feishuApprovalPermissions]:id==='reader'?['purchase.view']:[],deny:[],permissionVersion:0,passwordVersion:0,passwordHash:passwordHash(randomUUID())});
    tokens[id]=await createSession(id);
  }
  await db.collection('suppliers').insertOne({_id:'supplier' as any,name:'合成供应商',beerIds:['fixed-normal','fixed-chat'],status:'active',version:1,settlementTerms:'monthly'});
  const line=(beerId:string,count:number)=>({beerId,supplierId:'supplier',supplierVersion:1,liters:20,count,purchasePrice:'680',logistics:'transit',settlementTerms:'monthly'});
  const created=await output(await orders.POST(request({number:'合成订购单 A',revision:0,confirmed:true,lines:[line('fixed-normal',2),line('fixed-chat',3)]},'admin',randomUUID(),'/api/procurement/orders')));
  orderId=created.result.orderId;purchaseIds=created.result.purchaseIds;
  let revision=(await readStore('admin')).revision;
  await output(await store.POST(request({type:'purchasePayment',payload:{purchaseId:purchaseIds[0],paymentStatus:'paid'},revision},'admin',randomUUID(),'/api/store')));
  revision=(await readStore('admin')).revision;
  await output(await store.POST(request({type:'purchaseReceive',payload:{purchaseId:purchaseIds[0],count:1,confirmed:true},revision},'admin',randomUUID(),'/api/store')));
  const ready=await readStore('admin');assert.equal(ready.state.purchases.length,2);assert.equal(ready.state.kegs.length,1);assert.equal(ready.state.purchases.find(item=>item.id===purchaseIds[0])?.paymentStatus,'paid');
}

function provider(){
  const calls={query:0,detail:0,download:0};
  const controls={urlVersion:1,contentVersion:1,paymentComment:false,failDownload:false,detailError:undefined as InstanceType<typeof FeishuApprovalError>|undefined,detailWait:undefined as (()=>Promise<void>)|undefined};
  const metadata=(kind:FeishuApprovalKind):FeishuApprovalMeta=>({instanceId:'synthetic-'+kind+'-instance',approvalCode:kind==='purchase'?'synthetic-purchase':'synthetic-payment',kind,number:kind==='purchase'?'合成采购审批001':'合成付款审批001',status:'APPROVED',startedAt:started,completedAt:started+1000});
  const mockClient={
    async query(input:{kind:FeishuApprovalKind;from:number;to:number;pageToken?:string}){calls.query++;return {items:[metadata(input.kind)],hasMore:false};},
    async detail(meta:FeishuApprovalMeta):Promise<FeishuApprovalDetail>{
      calls.detail++;if(controls.detailError)throw controls.detailError;
      const detail={...meta,fields:[{id:'item',name:'桶装酒订购明细',type:'input',text:'合成酒20L，每桶680元，资料版本'+controls.contentVersion}],attachments:[...(controls.paymentComment?[{id:'comment-proof',name:'合成水单.png',sourceUrl:'https://files.synthetic.invalid/comment.png',paymentComment:true as const}]:[]),{id:'stable-attachment',name:'合成订购图片.png',sourceUrl:'https://files.synthetic.invalid/order.png?signature=signed-only-'+controls.urlVersion}],warnings:[]};
      await controls.detailWait?.();return detail;
    },
  };
  const api=createFeishuApprovalHandlers({config:()=>configResult,client:()=>mockClient,download:()=>async(_candidate:FeishuAttachmentCandidate)=>{calls.download++;if(controls.failDownload)throw new FeishuApprovalError('合成附件暂不可读取，请重试',503);return {bytes:png,name:'合成订购图片.png',mimeType:'image/png',sha256:digest(png)};}});
  return {api,calls,controls};
}
async function sync(mock:ReturnType<typeof provider>,kind:FeishuApprovalKind='purchase',who='worker'){
  const result=await output(await mock.api.POST(request({action:'sync',kind,from,to},who)));assert.equal(result.synced,1);return result;
}
async function scenario(name:string,run:()=>Promise<void>,timeout=45000){await test(name,{timeout},async()=>{await fixture();await run();assert.equal(unexpectedFetches,0);});}

try{
  await createIndexes(db);assert((await db.admin().command({hello:1})).setName,'Feishu transaction tests require a replica set');
  await scenario('default-disabled reads, every required staff grant and CSRF reject before provider access or writes',async()=>{
    let providerCalls=0;
    const disabled=createFeishuApprovalHandlers({config:()=>readFeishuApprovalConfig({}),client:()=>{providerCalls++;throw Error('disabled provider');},download:()=>{providerCalls++;throw Error('disabled downloader');}});
    const before=await stateSnapshot(),workspace=await output(await disabled.GET(request()));
    assert.equal(workspace.enabled,false);assert.equal(workspace.ready,false);assert.deepEqual(workspace.sources,[]);assert.equal(workspace.orders.length,1);
    await output(await disabled.POST(request({action:'sync',kind:'purchase',from,to})),501);
    await output(await disabled.GET(request(undefined,'reader')),403);await output(await disabled.GET(request(undefined,'unknown')),401);
    const mock=provider();
    for(const missing of feishuApprovalPermissions){await setStaffPermissions(feishuApprovalPermissions.filter(permission=>permission!==missing));await output(await mock.api.GET(request(undefined,'worker')),403);await output(await mock.api.POST(request({action:'sync',kind:'purchase',from,to},'worker')),403);}
    await setStaffPermissions(feishuApprovalPermissions);
    const foreign=request({action:'sync',kind:'purchase',from,to},'worker');foreign.headers.set('Origin','https://foreign.synthetic.invalid');await output(await mock.api.POST(foreign),403);
    assert.equal(providerCalls,0);assert.deepEqual(mock.calls,{query:0,detail:0,download:0});assert.deepEqual(await stateSnapshot(),before);
  });

  await scenario('both approval kinds archive once, signed URL rotation does not change identity, stock or actual payment',async()=>{
    const mock=provider(),before=await economicSnapshot(),revision=(await readStore('admin')).revision;
    const purchase=await sync(mock),payment=await sync(mock,'payment');assert.equal(payment.sources.length,2);assert.deepEqual(payment.sources.map((source:any)=>source.kind).sort(),['payment','purchase']);
    const original=purchase.sources[0],version=await versionDocument(original.versionId);mock.controls.urlVersion=2;
    const repeated=await sync(mock);assert.equal(repeated.sources.find((source:any)=>source.id===original.id).versionId,original.versionId);
    assert.equal(await db.collection('feishu_approval_sources').countDocuments(),2);assert.equal(await db.collection('feishu_approval_versions').countDocuments(),2);assert.deepEqual(await versionDocument(original.versionId),version);
    const calls={...mock.calls};await output(await mock.api.GET(request(undefined,'worker')));assert.deepEqual(mock.calls,calls,'GET must read local archives without a provider call');
    assert.deepEqual(await economicSnapshot(),before);assert.equal((await readStore('admin')).revision,revision);
    const persisted=JSON.stringify(await documents(['feishu_approval_sources','feishu_approval_versions']));assert(!persisted.includes('signed-only-'));assert(!persisted.includes('files.synthetic.invalid'));assert(!persisted.includes('synthetic-only-secret'));assert(!persisted.includes('sourceUrl'));
    assert(!JSON.stringify(repeated).match(/dataBase64|sha256|sourceUrl|synthetic-only-secret/));
  });

  await scenario('archive orders all sources by completion before the first fifty, across seconds and milliseconds',async()=>{
    const mock=provider(),current=(await sync(mock)).sources[0];
    const original=await sourceDocument(current.id),version=await versionDocument(current.versionId);
    const base=Math.ceil(started/1000)+86400;
    async function insert(label:string,completedAt:number|null) {
      const id=digest(label),versionId=digest('version-'+label);
      await db.collection('feishu_approval_versions').insertOne({...version,_id:versionId as any,sourceId:id});
      await db.collection('feishu_approval_sources').insertOne({...original,_id:id as any,instanceId:label,latestVersionId:versionId,completedAt});
      return id;
    }
    const missing=await insert('no completion',null),tied=await Promise.all([insert('tie B',base),insert('tie A',base*1000)]);
    const readIds=async()=>(await output(await mock.api.GET(request()))).sources.map((source:{id:string})=>source.id);
    assert.deepEqual(await readIds(),[...tied.sort(),current.id,missing]);
    const newest=[];
    for(let i=1;i<=52;i++)newest.unshift(await insert('next-'+i,i%2?base+i:(base+i)*1000));
    await output(await mock.api.POST(request({action:'refresh',id:current.id})));
    assert.deepEqual(await readIds(),newest.slice(0,50));
  });

  await scenario('failed attachment keeps normalized fields, and refresh fills bytes in a new immutable version',async()=>{
    const mock=provider(),before=await economicSnapshot();mock.controls.failDownload=true;
    const failed=(await sync(mock)).sources[0],historical=await versionDocument(failed.versionId);assert.equal(failed.fields.length,1);assert.equal(failed.files[0].status,'failed');assert.match(failed.warnings.join(''),/部分附件/);
    mock.controls.failDownload=false;const refreshed=await output(await mock.api.POST(request({action:'refresh',id:failed.id},'worker'))),current=refreshed.sources[0];
    assert.notEqual(current.versionId,failed.versionId);assert.deepEqual(current.fields,failed.fields);assert.equal(current.files[0].status,'saved');assert.equal(await db.collection('feishu_approval_sources').countDocuments(),1);assert.equal(await db.collection('feishu_approval_versions').countDocuments(),2);assert.deepEqual(await versionDocument(failed.versionId),historical);
    const downloaded=await readFeishuApprovalFile(request(undefined,'worker',undefined,current.files[0].url),current.id,current.files[0].id);assert.equal(downloaded.status,200);assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),png);assert.deepEqual(await economicSnapshot(),before);
  });

  await scenario('payment comment batches select linked private receipts only and preserve paid balances until human confirmation',async()=>{
    const {listFeishuPaymentReceipts,resolveFeishuPaymentReceipt,readFeishuPaymentReceipt}=await import('../lib/feishu-payment-receipts');
    const {runPaymentCommentSlot}=await import('../lib/feishu-payment-comment-worker');
    const mock=provider(),source=(await sync(mock,'payment')).sources[0];
    const before=await economicSnapshot();
    const link=async(versionId:string)=>output(await mock.api.POST(request({action:'link',sourceId:source.id,versionId,orderId,revision:(await readStore('admin')).revision,confirmed:true},'worker')));
    const readCandidates=()=>listFeishuPaymentReceipts(db,purchaseIds[0]);
    await link(source.versionId);
    assert.deepEqual(await readCandidates(),[]);
    let calls=0;
    const batch=(at:string)=>runPaymentCommentSlot(new Date(at+'+08:00'),async(_who,s)=>{
      calls++;
      const result=await output(await mock.api.POST(request({action:'refresh',id:s._id},'worker')));
      return result.sources[0].id;
    },configResult.config);
    mock.controls.paymentComment=true;
    assert.equal(await batch('2026-11-12T17:55:00'),undefined);
    await Promise.all([batch('2026-11-12T18:00:00'),batch('2026-11-12T18:00:00')]);
    assert.equal(calls,1);
    const [pending]=await readCandidates(),[other]=await listFeishuPaymentReceipts(db,purchaseIds[1]);
    assert(pending.needsReview);assert.equal(other.sha256,pending.sha256);
    assert.deepEqual(await listFeishuPaymentReceipts(db,'unrelated-purchase'),[]);
    assert.equal((await readFeishuPaymentReceipt(request(undefined,'worker',undefined,pending.url))).status,403);
    const preview=await readFeishuPaymentReceipt(request(undefined,'admin',undefined,pending.url));
    assert.equal(preview.status,200);assert.deepEqual(Buffer.from(await preview.arrayBuffer()),png);
    const session=client.startSession();
    try{
      await assert.rejects(()=>session.withTransaction(()=>resolveFeishuPaymentReceipt(db,purchaseIds,pending,session)),/关联已变化/);
      await link(pending.versionId);
      const [ready]=await readCandidates();
      const accepted=await session.withTransaction(()=>resolveFeishuPaymentReceipt(db,purchaseIds,ready,session));
      assert.equal(accepted?.dataBase64,png.toString('base64'));assert.equal((await readCandidates())[0].sourceRevision,ready.sourceRevision);
      await assert.rejects(()=>session.withTransaction(()=>resolveFeishuPaymentReceipt(db,[...purchaseIds,'unrelated'],ready,session)),/关联已变化/);
    }finally{await session.endSession();}
    assert.equal(await batch('2026-11-12T18:05:00'),undefined);
    await batch('2026-11-12T22:00:00');assert.equal(calls,2);
    assert.equal(await batch('2026-11-12T22:01:00'),undefined);
    await batch('2026-11-13T18:00:00');assert.equal(calls,3);
    assert.equal((await readCandidates()).length,1);assert.deepEqual(await economicSnapshot(),before);
  });

  await scenario('confirmed association and unlink reuse revision/idempotency while stale source versions cannot claim an order',async()=>{
    const mock=provider(),first=(await sync(mock)).sources[0],before=await economicSnapshot(),revision=(await readStore('admin')).revision;
    const input={action:'link',sourceId:first.id,versionId:first.versionId,orderId,revision,confirmed:true},key=randomUUID();
    const unchanged=await stateSnapshot();await output(await mock.api.POST(request({...input,confirmed:false},'worker')),400);await output(await mock.api.POST(request({...input,revision:revision-1},'worker')),409);await output(await mock.api.POST(request(input,'worker','')),400);await output(await mock.api.POST(request({...input,orderId:'unknown-order'},'worker')),404);await output(await mock.api.POST(request({...input,paymentStatus:'paid'},'worker')),400);assert.deepEqual(await stateSnapshot(),unchanged);
    const linked=await output(await mock.api.POST(request(input,'worker',key))),source=linked.sources.find((item:any)=>item.id===first.id);assert.equal(source.links.length,1);assert.deepEqual(source.links[0].purchaseIds,purchaseIds);assert.equal(source.links[0].orderId,orderId);assert.equal(source.links[0].versionId,first.versionId);assert.equal(linked.revision,revision+1);
    const afterLink=await stateSnapshot();await output(await mock.api.POST(request(input,'worker',key)));assert.deepEqual(await stateSnapshot(),afterLink);await output(await mock.api.POST(request({...input,action:'unlink'},'worker',key)),409);
    const oldVersion=await versionDocument(first.versionId);mock.controls.contentVersion=2;
    const refreshed=await output(await mock.api.POST(request({action:'refresh',id:first.id},'worker'))),current=refreshed.sources[0];assert.equal(current.needsReview,true);assert.notEqual(current.versionId,first.versionId);assert.equal(current.links[0].versionId,first.versionId);assert.deepEqual(await versionDocument(first.versionId),oldVersion);
    await output(await mock.api.POST(request({...input,revision:refreshed.revision},'worker')),409);
    const relinked=await output(await mock.api.POST(request({...input,versionId:current.versionId,revision:refreshed.revision},'worker')));assert.equal(relinked.sources[0].links[0].versionId,current.versionId);assert.equal(relinked.sources[0].links.length,1);
    const unlink={...input,action:'unlink',versionId:current.versionId,revision:relinked.revision},unlinkKey=randomUUID();const unlinked=await output(await mock.api.POST(request(unlink,'worker',unlinkKey)));assert.deepEqual(unlinked.sources[0].links,[]);const afterUnlink=await stateSnapshot();await output(await mock.api.POST(request(unlink,'worker',unlinkKey)));assert.deepEqual(await stateSnapshot(),afterUnlink);
    const historicalFile=await readFeishuApprovalFile(request(undefined,'worker',undefined,path+'/'+first.id+'/files/'+first.files[0].id+'?version='+first.versionId),first.id,first.files[0].id);assert.equal(historicalFile.status,200);assert.deepEqual(Buffer.from(await historicalFile.arrayBuffer()),png);assert.deepEqual(await economicSnapshot(),before);
  });

  await scenario('explicit terminal-state 409 marks unavailable while transient 503 and permission 403 keep the last approved source',async()=>{
    const mock=provider(),source=(await sync(mock)).sources[0],original=await versionDocument(source.versionId),before=await economicSnapshot();
    for(const status of [503,403]){mock.controls.detailError=new FeishuApprovalError('合成读取失败',status);await output(await mock.api.POST(request({action:'refresh',id:source.id},'worker')),status);assert.equal((await sourceDocument(source.id)).status,'APPROVED');assert.equal((await sourceDocument(source.id)).latestVersionId,source.versionId);}
    mock.controls.detailError=new FeishuApprovalError('合成审批已不处于整单通过状态',409);await output(await mock.api.POST(request({action:'refresh',id:source.id},'worker')),409);assert.equal((await sourceDocument(source.id)).status,'UNAVAILABLE');assert.deepEqual(await versionDocument(source.versionId),original);
    const revision=(await readStore('admin')).revision;await output(await mock.api.POST(request({action:'link',sourceId:source.id,versionId:source.versionId,orderId,revision,confirmed:true},'worker')),409);
    mock.controls.detailError=undefined;await output(await mock.api.POST(request({action:'refresh',id:source.id},'worker')));assert.equal((await sourceDocument(source.id)).status,'APPROVED');assert.equal(await db.collection('feishu_approval_versions').countDocuments(),1);assert.deepEqual(await economicSnapshot(),before);
  });

  await scenario('a stale approved refresh cannot overwrite a same-millisecond unavailable result; a fresh observed read can recover',async()=>{
    const approved=provider(),source=(await sync(approved)).sources[0],initialSource=await sourceDocument(source.id),before=await economicSnapshot();
    assert.equal(initialSource.sourceRevision,1);
    const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
    approved.controls.detailWait=async()=>{entered.resolve();await release.promise;};
    const pending=approved.api.POST(request({action:'refresh',id:source.id},'worker'));
    const unavailable=provider();unavailable.controls.detailError=new FeishuApprovalError('合成审批已撤回',409);
    const originalUpdate=Collection.prototype.updateOne;let sameMillisecond=false,timer:ReturnType<typeof setTimeout>|undefined;
    Collection.prototype.updateOne=async function(this:Collection,...args:any[]){
      if(this.dbName===database&&this.collectionName==='feishu_approval_sources'&&args[0]?._id===source.id&&args[1]?.$set?.status==='UNAVAILABLE'){
        // Force equal timestamps so only the persisted revision can detect this stale observation.
        sameMillisecond=true;args[1]={...args[1],$set:{...args[1].$set,updatedAt:initialSource.updatedAt}};
      }
      return originalUpdate.apply(this,args as any);
    } as typeof originalUpdate;
    try{
      await Promise.race([entered.promise,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('approved refresh did not reach the provider gate')),10000);})]);
      await output(await unavailable.api.POST(request({action:'refresh',id:source.id},'worker')),409);
      const changed=await sourceDocument(source.id);assert.equal(sameMillisecond,true);assert.equal(changed.status,'UNAVAILABLE');assert.equal(changed.updatedAt,initialSource.updatedAt);assert.equal(changed.sourceRevision,initialSource.sourceRevision+1);assert.equal(changed.latestVersionId,initialSource.latestVersionId);
      release.resolve();await output(await pending,409);
      const protectedSource=await sourceDocument(source.id);assert.equal(protectedSource.status,'UNAVAILABLE');assert.equal(protectedSource.sourceRevision,changed.sourceRevision);assert.equal(protectedSource.latestVersionId,source.versionId);assert.equal(await db.collection('feishu_approval_versions').countDocuments(),1);
    }finally{clearTimeout(timer);release.resolve();Collection.prototype.updateOne=originalUpdate;await pending.catch(()=>{});}
    approved.controls.detailWait=undefined;
    await output(await approved.api.POST(request({action:'refresh',id:source.id},'worker')));
    const recovered=await sourceDocument(source.id);assert.equal(recovered.status,'APPROVED');assert.equal(recovered.sourceRevision,initialSource.sourceRevision+2);assert.equal(recovered.latestVersionId,source.versionId);assert.equal(await db.collection('feishu_approval_versions').countDocuments(),1);assert.deepEqual(await economicSnapshot(),before);
  });

  await scenario('private downloads reject cross-source versions and recheck revocation; association commit fence rolls back',async()=>{
    const mock=provider(),purchase=(await sync(mock)).sources[0],both=await sync(mock,'payment'),payment=both.sources.find((source:any)=>source.kind==='payment'),file=purchase.files[0],filePath=path+'/'+purchase.id+'/files/'+file.id+'?version='+purchase.versionId;
    const response=await readFeishuApprovalFile(request(undefined,'worker',undefined,filePath),purchase.id,file.id);assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'private, no-store');assert.equal(response.headers.get('X-Content-Type-Options'),'nosniff');assert.match(response.headers.get('Content-Security-Policy')||'',/sandbox/);assert.deepEqual(Buffer.from(await response.arrayBuffer()),png);
    await output(await readFeishuApprovalFile(request(undefined,'unknown',undefined,filePath),purchase.id,file.id),401);await output(await readFeishuApprovalFile(request(undefined,'reader',undefined,filePath),purchase.id,file.id),403);
    await output(await readFeishuApprovalFile(request(undefined,'worker',undefined,filePath.replace(purchase.versionId,payment.versionId)),purchase.id,file.id),404);
    const originalFind=Collection.prototype.findOne;let downloadFence=false;
    Collection.prototype.findOne=async function(this:Collection,...args:any[]){const result=await originalFind.apply(this,args as any);if(!downloadFence&&this.dbName===database&&this.collectionName==='feishu_approval_versions'&&args[0]?._id===purchase.versionId){downloadFence=true;await setStaffPermissions([]);}return result;} as typeof originalFind;
    try{const denied=await output(await readFeishuApprovalFile(request(undefined,'worker',undefined,filePath),purchase.id,file.id),403);assert(!JSON.stringify(denied).includes(png.toString('base64')));}finally{Collection.prototype.findOne=originalFind;}
    assert.equal(downloadFence,true);await setStaffPermissions(feishuApprovalPermissions);
    const before=await stateSnapshot(),revision=(await readStore('admin')).revision,originalUpdate=Collection.prototype.findOneAndUpdate;let commitFence=false;
    Collection.prototype.findOneAndUpdate=async function(this:Collection,...args:any[]){if(!commitFence&&this.dbName===database&&this.collectionName==='store_meta'){commitFence=true;await setStaffPermissions([]);}return originalUpdate.apply(this,args as any);} as typeof originalUpdate;
    try{await output(await mock.api.POST(request({action:'link',sourceId:purchase.id,versionId:purchase.versionId,orderId,revision,confirmed:true},'worker')),403);}finally{Collection.prototype.findOneAndUpdate=originalUpdate;}
    assert.equal(commitFence,true);assert.deepEqual(await stateSnapshot(),before);assert.equal((await readStore('admin')).revision,revision);
  });

  await scenario('source, linked order and two immutable byte-bearing versions survive a full isolated backup restore',async()=>{
    const mock=provider(),first=(await sync(mock)).sources[0];mock.controls.contentVersion=2;
    const refreshed=await output(await mock.api.POST(request({action:'refresh',id:first.id},'worker'))),latest=refreshed.sources[0];
    await output(await mock.api.POST(request({action:'link',sourceId:first.id,versionId:latest.versionId,orderId,revision:refreshed.revision,confirmed:true},'worker')));
    const expectedSources=await db.collection('feishu_approval_sources').find().sort({_id:1}).toArray(),expectedVersions=await db.collection('feishu_approval_versions').find().sort({_id:1}).toArray(),before=await economicSnapshot();
    const backup=await captureBackup(db,client),archivePath=await writeBackup(backup,directory),checked=await readBackup(archivePath),restored=await restoreBackup(client,checked,restoreName,database),target=client.db(restoreName);
    assert.equal(backupCollections.length,66);assert(backupCollections.includes('purchase_order_originals'));assert(backupCollections.includes('purchase_order_trash'));for(const name of ['supplier_accounts','supplier_intake_submissions','supplier_intake_files'])assert(backupCollections.includes(name),`${name} must be included in current backups`);assert.equal(restored.counts.feishu_approval_sources,1);assert.equal(restored.counts.feishu_approval_versions,2);assert.deepEqual(await target.collection('feishu_approval_sources').find().sort({_id:1}).toArray(),expectedSources);assert.deepEqual(await target.collection('feishu_approval_versions').find().sort({_id:1}).toArray(),expectedVersions);
    for(const version of expectedVersions)for(const file of version.files){assert.equal(file.status,'saved');assert.deepEqual(Buffer.from(file.dataBase64,'base64'),png);assert.equal(digest(Buffer.from(file.dataBase64,'base64')),file.sha256);}
    const restoredSource=await target.collection('feishu_approval_sources').findOne({_id:first.id as any});assert.deepEqual(restoredSource?.links[0].purchaseIds,purchaseIds);assert.equal(restoredSource?.latestVersionId,latest.versionId);assert.equal(await target.collection('purchases').countDocuments(),2);assert.equal(await target.collection('kegs').countDocuments(),1);assert.equal((await target.collection('purchases').findOne({_id:purchaseIds[0] as any}))?.paymentStatus,'paid');assert.equal(await target.collection('auth_sessions').countDocuments(),0);assert.deepEqual(await economicSnapshot(),before);
  // Restoring all 51 collections also creates and verifies their indexes. Keep
  // this I/O-heavy fixture bounded independently of the ordinary API scenarios.
  },180000);
}finally{
  globalThis.fetch=originalFetch;
  try{await db.dropDatabase();await client.db(restoreName).dropDatabase();}finally{await client.close();await rm(directory,{recursive:true,force:true});}
}
