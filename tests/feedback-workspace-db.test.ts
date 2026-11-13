import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {execFileSync} from 'node:child_process';
const uri=process.env.MONGODB_URI||'';assert(['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname));
const database='taproom_feedback_workspace_'+randomUUID().replaceAll('-','');process.env.MONGODB_DB=database;process.env.FEEDBACK_HANDLER_USER_IDS='h1,h2';
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {createSession,passwordHash,actor}=await import('../lib/auth');
const {allPermissions}=await import('../lib/permissions');
const api=await import('../app/api/feedback/route');const detail=await import('../app/api/feedback/[id]/route');const image=await import('../app/api/feedback/[id]/screenshot/route');const notice=await import('../app/api/feedback/notifications/route');const management=await import('../app/api/system-management/route');const team=await import('../app/api/team/route');const views=await import('../app/api/system-management/views/route');const suppliers=await import('../app/api/supplier-accounts/route');
const db=await getDb(),client=await getClient(),tokens:Record<string,string>={},base='http://localhost:3000';
function req(path:string,who='lead',method='GET',body?:unknown,key=randomUUID()){return new Request(base+path,{method,headers:{Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+tokens[who],'Idempotency-Key':key,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});}
async function json(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function patch(id:string,body:unknown,who='lead',key=randomUUID()){return detail.PATCH(req('/api/feedback/'+id,who,'PATCH',body,key),{params:Promise.resolve({id})});}
async function read(id:string,who='lead'){return detail.GET(req('/api/feedback/'+id,who),{params:Promise.resolve({id})});}
try{
 await createIndexes(db);const {initial}=await import('../lib/domain');const state=initial('owner');await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',revision:0,businessDay:state.businessDay,closedDays:[],nextKeg:1});await db.collection('beers').insertMany(state.beers.map(beer=>({...beer,_id:beer.id as any})));
 for(const id of ['owner','lead','h1','h2','reporter','peer']){await db.collection('users').insertOne({_id:id as any,username:id,displayName:id,role:id==='owner'?'admin':'staff',templateId:id==='lead'||id==='h1'?'developer':'readonly',accountType:id==='lead'||id==='h1'?'developer':'internal',feedbackSupportLead:id==='h2',allow:id.startsWith('h')?['feedback.handle']:[],permissionVersion:0,passwordVersion:0,passwordHash:passwordHash(randomUUID())});tokens[id]=await createSession(id);}
 const ids:string[]=[];
 for(let i=0;i<65;i++){const id=i.toString(16).padStart(64,'0');ids.push(id);await db.collection('employee_feedback').insertOne({_id:id as any,requestId:'FB-'+String(i).padStart(4,'0'),reporterId:'reporter',reporterName:'reporter',handlerUserIds:i%2?['h2']:[],what:'work item '+i,actual:'synthetic only',page:'/',appVersion:'synthetic',status:i===64?'resolved':'pending',version:1,creationHash:id,hasScreenshot:false,createdAt:new Date(i*1000),updatedAt:new Date(i*1000),...(i===1?{source:{realm:'supplier',supplierId:'never-return-this-private-id',memberId:'private-member',page:'/supplier'}}:{})});}
 await test('developer classification grants all administrator capabilities without impersonating the store owner',async()=>{
  const user=await actor(req('/api/account'));assert(user);assert.equal(user.isOwner,false);assert.equal(user.isDeveloper,true);assert.equal(user.role,'admin');assert.deepEqual(user.permissions,allPermissions);
  assert.equal((await db.collection('store_meta').findOne({_id:'main' as any}))?.owner,'owner');
  await json(await management.GET(req('/api/system-management')));await json(await team.GET(req('/api/team')));await json(await views.GET(req('/api/system-management/views')));await json(await suppliers.GET(req('/api/supplier-accounts')));
  const update={action:'template',templateId:'readonly',version:0,permissions:['beer.view']};await json(await team.PATCH(req('/api/team','lead','PATCH',update)));
  const body={action:'grant',userId:'peer',version:1,name:'peer',templateId:'developer',allow:[],deny:[]};
  await json(await team.PATCH(req('/api/team','peer','PATCH',body)),403);
  await json(await team.PATCH(req('/api/team','lead','PATCH',{...body,userId:'owner'})),403);
  await json(await team.PATCH(req('/api/team','lead','PATCH',body)));assert.equal((await db.collection('users').findOne({_id:'peer' as any}))?.accountType,'developer');
  await json(await team.PATCH(req('/api/team','lead','PATCH',{...body,version:2,templateId:'staff'})));assert.equal((await db.collection('users').findOne({_id:'peer' as any}))?.accountType,'internal');
 });
 await test('both developers see full server-paged queue; ordinary owner and legacy support/handler identities do not',async()=>{
  for(const who of ['lead','h1']){const first=await json(await api.GET(req('/api/feedback?workspace=1',who)));assert.equal(first.total,65);assert.equal(first.feedbacks.length,30);assert.equal(first.support.isLead,true);assert.deepEqual(first.support.handlers.map((x:any)=>x.id).sort(),['h1','lead']);}
  assert.equal((await json(await api.GET(req('/api/feedback?workspace=1&page=3')))).feedbacks.length,5);
  for(const who of ['owner','h2','peer','reporter'])await json(await api.GET(req('/api/feedback?workspace=1',who)),403);
  assert.equal((await json(await api.GET(req('/api/feedback','reporter')))).feedbacks.length,65);
  assert.equal((await json(await api.GET(req('/api/feedback','h2')))).feedbacks.length,0);
 });
 await test('search, source, status and unassigned counts use complete authorized query; regex input is literal',async()=>{
  const result=await json(await api.GET(req('/api/feedback?workspace=1&source=supplier&search=work%20item%201')));assert.equal(result.total,1);assert(!JSON.stringify(result).includes('never-return-this-private-id'));
  assert.equal((await json(await api.GET(req('/api/feedback?workspace=1&status=resolved')))).total,1);
  assert.equal((await json(await api.GET(req('/api/feedback?workspace=1&unassigned=1')))).total,65);
  assert.equal((await json(await api.GET(req('/api/feedback?workspace=1&search=.*')))).total,0);
 });
 await test('assignment is versioned and idempotent; all developers keep access to unassigned and reassigned history',async()=>{
  const id=ids[0],key=randomUUID();const assigned=await json(await patch(id,{action:'assign',handlerUserId:'h1',version:1},'lead',key));assert.equal(assigned.feedback.version,2);
  assert.equal((await json(await patch(id,{action:'assign',handlerUserId:'h1',version:1},'lead',key))).replayed,true);
  await json(await read(id,'h1'));await json(await read(id,'h2'),404);
  await json(await patch(id,{action:'assign',handlerUserId:null,version:2}));await json(await read(id,'h1'));
  for(const action of ['reply','status','dispatch','retest','claim','assign'])await json(await patch(id,{action,text:'cannot change',status:'resolved',version:3},'reporter'),403);
  await json(await image.GET(req('/api/feedback/'+id+'/screenshot','h2'),{params:Promise.resolve({id})}),404);
  assert((await json(await notice.GET(req('/api/feedback/notifications','h1')))).notifications.some((x:any)=>x.feedbackId===id));
  await json(await patch(id,{action:'assign',handlerUserId:'h2',version:3}),409);
 });
 await test('concurrent transfer is protected; developer can reply and close across portals without submitter action',async()=>{
  const id=ids[2];const responses=await Promise.all([patch(id,{action:'claim',version:1}),patch(id,{action:'assign',handlerUserId:'h1',version:1})]);assert.deepEqual(responses.map(x=>x.status).sort(),[200,409]);
  const current=(await json(await read(ids[1]))).feedback;const working=await json(await patch(ids[1],{action:'reply',text:'跨端回复',status:'retest',version:current.version},'h1'));
  assert.equal(working.feedback.status,'retest');await json(await patch(ids[1],{action:'retest',status:'resolved',version:working.feedback.version},'reporter'),403);
  const done=await json(await patch(ids[1],{action:'reply',text:'修复已验证，结案',status:'resolved',version:working.feedback.version}));assert.equal(done.feedback.status,'resolved');assert.equal(done.feedback.canHandle,true);
  assert.equal((await json(await read(ids[1],'reporter'))).feedback.canRetest,false);
  const closed=await json(await patch(ids[64],{action:'claim',version:1}));assert.equal(closed.feedback.status,'resolved');
 });
 await test('revoking developer classification removes queue, others detail, attachments, handling and notifications on the same session',async()=>{
  const stale=await actor(req('/api/account'));assert(stale);await db.collection('users').updateOne({_id:'lead' as any},{$set:{accountType:'internal'},$inc:{permissionVersion:1}});
  await json(await api.GET(req('/api/feedback?workspace=1')),403);await json(await read(ids[4]),404);await json(await patch(ids[4],{action:'claim',version:1}),404);
  assert.equal((await json(await notice.GET(req('/api/feedback/notifications')))).unreadCount,0);
  await json(await views.GET(req('/api/system-management/views')),403);await json(await suppliers.GET(req('/api/supplier-accounts')),403);
  const {changeFeedback}=await import('../lib/feedback-db');await assert.rejects(()=>changeFeedback(stale,ids[4],{action:'claim',version:1},randomUUID()));
  await db.collection('users').updateOne({_id:'h1' as any},{$set:{disabled:true}});await json(await api.GET(req('/api/feedback?workspace=1','h1')),401);
 });
 await test('legacy controlled grant cannot bypass explicit developer classification',async()=>{
  const invoke=(action:string)=>execFileSync(process.execPath,['--import','tsx','scripts/feedback-support.mts',action,'lead'],{env:{NODE_ENV:'test',PATH:process.env.PATH,MONGODB_URI:uri,MONGODB_DB:database},stdio:'pipe',encoding:'utf8'});
  assert.throws(()=>invoke('grant-lead'),/旧支持负责人/);assert.match(invoke('revoke-lead'),/授权已更新/);await json(await api.GET(req('/api/feedback?workspace=1')),403);
 });
}finally{assert(database.startsWith('taproom_feedback_workspace_'));await db.dropDatabase();await client.close();}
