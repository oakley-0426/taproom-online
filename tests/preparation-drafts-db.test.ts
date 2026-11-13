import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {Collection} from 'mongodb';

const uri=process.env.MONGODB_URI;
assert(uri&&['127.0.0.1','localhost','[::1]'].includes(new URL(uri).hostname),'Preparation tests require an explicit loopback MongoDB replica set');
const database='taproom_prep_test_'+randomUUID().replaceAll('-',''),restored=database+'_restore';
process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial}=await import('../lib/domain');
const {createSession,passwordHash,actor,cookieName}=await import('../lib/auth');
const {GET,POST,preparationDraftPermissions,savePreparationDraft}=await import('../lib/preparation-drafts');
const {runPreparationAutoSync,preparationSyncCollection}=await import('../lib/preparation-sync');
const {createFeishuApprovalHandlers,feishuApprovalPermissions}=await import('../lib/feishu-approval-db');
const {readFeishuApprovalConfig,FeishuApprovalError}=await import('../lib/feishu-approval-client');
const {backupCollections,captureBackup,writeBackup,readBackup,restoreBackup}=await import('../scripts/backup-store.mjs');
const db=await getDb(),client=await getClient(),directory=await mkdtemp(join(tmpdir(),'taproom-preparation-backup-'));
let tokens:Record<string,string>={};
const base='http://localhost:3140',key='source:stable-line-1';
const payload={activeStage:'information',forms:{beerName:'合成待核对酒',orderReview:JSON.stringify({documentKey:'stable-document',lines:[{beerName:'合成待核对酒',liters:'20',count:'2'}]})}};
function request(body?:unknown,who='worker',requestId=randomUUID()){
  return new Request(base+'/api/preparation/drafts?key='+encodeURIComponent(key),{method:body===undefined?'GET':'POST',headers:{Origin:base,Host:'localhost:3140',Cookie:cookieName+'='+(tokens[who]||'none'),'Content-Type':'application/json','Idempotency-Key':requestId},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
async function output(response:Response,status=200):Promise<any>{assert.equal(response.status,status,await response.clone().text());return response.json();}
async function fixture(){
  for(const collection of await db.collections())await collection.deleteMany({});
  const state=initial('admin');
  await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
  await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id as any,order})));
  tokens={};for(const id of ['admin','worker','other','reader']){
    await db.collection('users').insertOne({_id:id as any,username:id,role:id==='admin'?'admin':'staff',templateId:'readonly',allow:id==='worker'||id==='other'?[...new Set([...preparationDraftPermissions,...feishuApprovalPermissions])]:id==='reader'?['purchase.view']:[],deny:[],permissionVersion:0,passwordVersion:0,passwordHash:passwordHash(randomUUID())});tokens[id]=await createSession(id);
  }
}
const feishuEnv={FEISHU_AUTO_SYNC_ENABLED:'true',FEISHU_AUTO_SYNC_USER_ID:'worker',FEISHU_APPROVAL_ENABLED:'true',FEISHU_APP_ID:'synthetic-app',FEISHU_APP_SECRET:'synthetic-only',FEISHU_TENANT_KEY:'synthetic-tenant',FEISHU_PURCHASE_APPROVAL_CODE:'synthetic-purchase',FEISHU_PAYMENT_APPROVAL_CODE:'synthetic-payment'};
const config=readFeishuApprovalConfig(feishuEnv);assert(config.config);
const originalFetch=globalThis.fetch;let unexpectedFetches=0;
globalThis.fetch=async()=>{unexpectedFetches++;throw Error('Preparation fixtures must not access a provider');};
async function scenario(name:string,work:()=>Promise<void>){await test(name,{timeout:45000},async()=>{await fixture();try{await work();}catch(error){console.error(error);throw error;}assert.equal(unexpectedFetches,0);});}
try{
  await createIndexes(db);assert((await db.admin().command({hello:1})).setName);
  await scenario('drafts survive reload, isolate accounts, use CAS and fingerprinted replay without inventory changes',async()=>{
    assert.equal((await output(await GET(request()))).draft,null);
    const body={key,expectedVersion:0,payload},id=randomUUID();
    const saved=(await output(await POST(request(body,'worker',id)))).draft;assert.equal(saved.version,1);assert.deepEqual(saved.payload,payload);
    assert.deepEqual((await output(await GET(request()))).draft,saved);
    assert.equal((await output(await GET(request(undefined,'other')))).draft,null);
    assert.deepEqual((await output(await POST(request(body,'worker',id)))).draft,saved);
    await output(await POST(request({...body,payload:{...payload,activeStage:'ready'}},'worker',id)),409);
    await output(await POST(request(body)),409);
    const next={key,expectedVersion:1,payload:{...payload,activeStage:'pricing',forms:{...payload.forms,salePrice:'38',selectedCupId:'pint',manualPrices:JSON.stringify({C330:'46.5',C440:'4.',CAN:'0'})}}};
    const responses=await Promise.all([POST(request(next)),POST(request(next))]);assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
    const reloaded=(await output(await GET(request()))).draft;assert.equal(reloaded.version,2);assert.equal(reloaded.payload.forms.manualPrices,next.payload.forms.manualPrices,'manual price draft text survives reload without applying inventory changes');
    assert.equal(await db.collection('kegs').countDocuments(),0);assert.equal(await db.collection('purchases').countDocuments(),0);assert.equal(await db.collection('beers').countDocuments(),4);assert.equal((await db.collection('store_meta').findOne({_id:'main' as any}))!.revision,0);
  });
  await scenario('CSRF, unsupported fields, permissions and revoked sessions reject before saving',async()=>{
    const body={key,expectedVersion:0,payload};
    await output(await GET(request(undefined,'reader')),403);
    const foreign=request(body);foreign.headers.set('Origin','https://foreign.invalid');await output(await POST(foreign),403);
    await output(await POST(request({...body,payload:{...payload,forms:{completed:'true'}}})),400);
    const captured=await actor(request());assert(captured);
    await db.collection('users').updateOne({_id:'worker' as any},{$set:{allow:[]},$inc:{permissionVersion:1}});
    await assert.rejects(()=>savePreparationDraft(captured,body,randomUUID()),/权限/);
    await output(await POST(request(body)),403);assert.equal(await db.collection('preparation_drafts').countDocuments(),0);
    await db.collection('auth_sessions').deleteOne({_id:createHash('sha256').update(tokens.other).digest('hex') as any});
    await output(await POST(request(body,'other')),401);
  });
  await scenario('read-only module access restores a personal draft while save still requires edit permission',async()=>{
    await output(await POST(request({key,expectedVersion:0,payload},'other')));
    await db.collection('users').updateOne({_id:'other' as any},{$pull:{allow:'purchase.edit'} as any,$inc:{permissionVersion:1}});
    assert.equal((await output(await GET(request(undefined,'other')))).draft.version,1);
    await output(await POST(request({key,expectedVersion:1,payload},'other')),403);
  });
  await scenario('long saves contend with concurrent account revocation and never commit after revocation wins',async()=>{
    const captured=await actor(request());assert(captured);
    let release!:()=>void,entered!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),entry=new Promise<void>(resolve=>{entered=resolve;});
    const original=Collection.prototype.findOne;let paused=false;
    Collection.prototype.findOne=async function(this:Collection,filter?:any,options?:any){if(this.collectionName==='users'&&options?.session&&filter._id==='worker'&&!paused){paused=true;entered();await gate;}return original.call(this,filter,options);} as typeof original;
    try{const saving=savePreparationDraft(captured,{key,expectedVersion:0,payload},randomUUID());await entry;await db.collection('users').updateOne({_id:'worker' as any},{$set:{disabled:true},$inc:{permissionVersion:1}});release();await assert.rejects(()=>saving,/失效|权限/);}finally{release();Collection.prototype.findOne=original;}
    assert.equal(await db.collection('preparation_drafts').countDocuments(),0);
  });
  await scenario('background sync only archives approved pending sources, dedupes, paginates and leaves business data unchanged',async()=>{
    let query=0;const now=Date.now()-1000;
    const handlers=createFeishuApprovalHandlers({config:()=>config,client:()=>({async query(input){query++;return {items:[{instanceId:'synthetic-'+(input.pageToken||'first'),approvalCode:'synthetic-purchase',kind:'purchase',number:'合成采购',status:'APPROVED',startedAt:now,completedAt:now}],hasMore:!input.pageToken,...(!input.pageToken?{pageToken:'second'}:{})};},async detail(meta){return {...meta,fields:[{id:'wine',name:'酒款',type:'input',text:'合成待核对酒 20L 2桶'}],attachments:[],warnings:[]};}})});
    const beforeSessions=await db.collection('auth_sessions').countDocuments();
    assert.equal((await runPreparationAutoSync({env:feishuEnv,handlers})).state,'succeeded');
    assert.equal(query,2);assert.equal(await db.collection('feishu_approval_sources').countDocuments(),2);assert.equal(await db.collection('feishu_approval_versions').countDocuments(),2);
    assert.equal((await runPreparationAutoSync({env:feishuEnv,handlers})).state,'succeeded');assert.equal(await db.collection('feishu_approval_versions').countDocuments(),2);
    assert.equal(await db.collection('auth_sessions').countDocuments(),beforeSessions);
    assert.equal(await db.collection('kegs').countDocuments(),0);assert.equal(await db.collection('purchases').countDocuments(),0);assert.equal(await db.collection('beers').countDocuments(),4);
    assert((await db.collection('feishu_approval_sources').find().toArray()).every((source:any)=>source.links.length===0));
    const stored=await db.collection(preparationSyncCollection).findOne({_id:'purchase' as any});assert.equal(stored!.state,'succeeded');assert(!JSON.stringify(stored).includes(feishuEnv.FEISHU_APP_SECRET));
  });
  await scenario('worker lease, failed-provider retry and revoked service authorization are enforced',async()=>{
    let calls=0;const failure={async POST(){calls++;return Response.json({message:'https://untrusted.invalid/?access_token=secret'},{status:503});}};
    await assert.rejects(()=>runPreparationAutoSync({env:feishuEnv,handlers:failure}));
    assert.equal((await db.collection(preparationSyncCollection).findOne({_id:'purchase' as any}))!.state,'failed');
    assert(!JSON.stringify(await db.collection(preparationSyncCollection).findOne({_id:'purchase' as any})).includes('untrusted'));
    const success={async POST(){calls++;return Response.json({synced:0,warnings:[],pagination:{hasMore:false}});}};
    assert.equal((await runPreparationAutoSync({env:feishuEnv,handlers:success})).state,'succeeded');
    await db.collection(preparationSyncCollection).updateOne({_id:'purchase' as any},{$set:{state:'running',leaseUntil:new Date(Date.now()+600000).toISOString()}});
    const before=calls;assert.equal((await runPreparationAutoSync({env:feishuEnv,handlers:success})).state,'running');assert.equal(calls,before);
    await db.collection('users').updateOne({_id:'worker' as any},{$set:{allow:[]}});
    await assert.rejects(()=>runPreparationAutoSync({env:feishuEnv,handlers:success}),/权限/);assert.equal(calls,before);
  });
  await scenario('persistent creation windows find a late approval older than 30 days and recheck later reversion',async()=>{
    const now=Date.now(),scanFrom=now-45*86400000,createdAt=scanFrom+1000;
    const at=new Date(now-1000).toISOString();
    await db.collection(preparationSyncCollection).insertOne({_id:'purchase' as any,actorId:'worker',state:'succeeded',runId:'prior-run',leaseUntil:at,message:'合成历史状态',lastAttemptAt:at,lastSuccessAt:at,nextAttemptAt:at,synced:0,failures:0,scanFrom});
    let approved=false,reverted=false;const windows:{from:number;to:number}[]=[];
    const meta={instanceId:'synthetic-late',approvalCode:'synthetic-purchase',kind:'purchase' as const,number:'晚通过审批',status:'APPROVED',startedAt:createdAt,completedAt:now-500};
    const handlers=createFeishuApprovalHandlers({config:()=>config,client:()=>({async query(input){windows.push({from:input.from,to:input.to});return {items:approved&&!reverted&&createdAt>=input.from&&createdAt<input.to?[meta]:[],hasMore:false};},async detail(value){if(reverted)throw new FeishuApprovalError('审批已不再通过',409);return {...value,fields:[],attachments:[],warnings:[]};}})});
    const env={...feishuEnv,FEISHU_AUTO_SYNC_LOOKBACK_DAYS:'1'};
    assert.equal((await runPreparationAutoSync({env,handlers})).state,'succeeded');
    assert.equal(windows.length,2);assert.equal(windows[0].from,scanFrom);assert(windows.every(window=>window.to-window.from<=30*86400000));
    assert.equal(await db.collection('feishu_approval_sources').countDocuments(),0);
    approved=true;assert.equal((await runPreparationAutoSync({env,handlers})).state,'succeeded');
    assert.equal(await db.collection('feishu_approval_sources').countDocuments(),1);
    reverted=true;assert.equal((await runPreparationAutoSync({env,handlers})).state,'failed');
    assert.equal((await db.collection('feishu_approval_sources').findOne({}))!.status,'UNAVAILABLE');
  });
  await scenario('incomplete pagination and failed attachments never report full success',async()=>{
    await assert.rejects(()=>runPreparationAutoSync({env:{...feishuEnv,FEISHU_AUTO_SYNC_MAX_PAGES:'1'},handlers:{async POST(){return Response.json({synced:1,warnings:[],pagination:{hasMore:true,pageToken:'next-page'}});}}}),/分页上限/);
    let stored=await db.collection(preparationSyncCollection).findOne({_id:'purchase' as any});assert.equal(stored!.state,'failed');assert.equal(stored!.lastSuccessAt,undefined);
    const result=await runPreparationAutoSync({env:feishuEnv,handlers:{async POST(){return Response.json({synced:1,warnings:[],sources:[{id:'synthetic-pending',status:'APPROVED',files:[{status:'failed'}]}],pagination:{hasMore:false}});}}});
    assert.equal(result.state,'failed');assert((result.failures||0)>0);
    stored=await db.collection(preparationSyncCollection).findOne({_id:'purchase' as any});assert.equal(stored!.lastSuccessAt,undefined);
  });
  await scenario('new drafts and sync statuses survive stream backup/restore while older archives remain compatible',async()=>{
    await output(await POST(request({key,expectedVersion:0,payload})));
    await runPreparationAutoSync({env:feishuEnv,handlers:{async POST(){return Response.json({synced:0,warnings:[],pagination:{hasMore:false}});}}});
    await db.collection('v084_development_ownership').insertOne({_id:'main' as any,instanceId:'synthetic-backup-test',synthetic:true,createdAt:new Date()});
    assert(backupCollections.includes('preparation_drafts'));assert(backupCollections.includes(preparationSyncCollection));
    const archive=await captureBackup(db,client),file=await writeBackup(archive,directory),reloaded=await readBackup(file);
    await restoreBackup(client,reloaded,restored,database);
    for(const name of ['preparation_drafts',preparationSyncCollection])assert.deepEqual(await client.db(restored).collection(name).find().toArray(),await db.collection(name).find().toArray());
    assert.equal(await client.db(restored).collection('auth_sessions').countDocuments(),0);
    assert.equal(await client.db(restored).collection('v084_development_ownership').countDocuments(),0);
  });
}finally{globalThis.fetch=originalFetch;try{await client.db(restored).dropDatabase();await db.dropDatabase();}finally{await client.close();await rm(directory,{recursive:true,force:true});}}
console.log('Preparation API isolation, CAS, authorization, auto sync and backup/restore tests passed');
