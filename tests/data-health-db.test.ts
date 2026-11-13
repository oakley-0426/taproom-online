import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {test} from 'node:test';
import {MongoClient,ObjectId,BSON} from 'mongodb';
import {analyzeDataHealth,healthCollections} from '../lib/data-health';
import {captureDataHealth} from '../lib/data-health-db';
import {createIndexes} from '../scripts/mongo.mjs';

const uri=process.env.MONGODB_URI||'';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'only a loopback test replica set is allowed');
const database='taproom_health_test_'+randomUUID().replaceAll('-',''),emptyDatabase=database+'_empty';
const client=new MongoClient(uri,{monitorCommands:true,serverSelectionTimeoutMS:5000}),db=client.db(database);
await client.connect();
const secret='SYNTHETIC_MUST_NOT_LOAD_'+randomUUID(),imageId=randomUUID(),imageFileId=new ObjectId();
let auditing=false;const observed:{name:string;command:Record<string,any>}[]=[];
client.on('commandStarted',event=>{if(auditing)observed.push({name:event.commandName,command:event.command});});
const run=promisify(execFile);
async function cli(args:string[],dbName=database){
 const env:NodeJS.ProcessEnv={PATH:process.env.PATH||'',NODE_ENV:'test',MONGODB_URI:uri,MONGODB_DB:dbName};
 try{const result=await run(process.execPath,['--import','tsx','scripts/data-health.mts',...args],{cwd:process.cwd(),env,maxBuffer:8*1024*1024});return {status:0,...result};}
 catch(error){const result=error as {code:number;stdout:string;stderr:string};return {status:result.code,stdout:result.stdout,stderr:result.stderr};}
}
async function fullSnapshot(target=db){
 const names=(await target.listCollections({},{nameOnly:true}).toArray()).map(item=>item.name).sort(),collections:Record<string,unknown>={};
 for(const name of names)collections[name]={documents:await target.collection(name).find().sort({_id:1}).toArray(),indexes:(await target.collection(name).listIndexes().toArray()).sort((a,b)=>a.name!.localeCompare(b.name!))};
 return BSON.EJSON.stringify(collections,{relaxed:false});
}
async function fixture(){
 await createIndexes(db);
 const values=Array(30).fill(secret);values[0]='Sample';values[6]='/api/beer-images/'+imageId;values[7]='';values[8]='';values[14]='20L keg';
 const records:Record<string,any[]>={
  store_meta:[{_id:'main',owner:'owner',revision:2,nextKeg:2,configuration:secret}],
  beers:[{_id:'beer-a',id:'beer-a',name:'Sample',brewery:'Brewery',style:'金色艾尔',origin:'中国',abv:'5',imageUrl:'/api/beer-images/'+imageId,privateConfiguration:secret},{_id:'beer-b',id:'beer-b',name:'Different',brewery:'Brewery',style:'拉格',origin:'中国',abv:'4'}],
  kegs:[{_id:'K-000001',id:'K-000001',beerId:'beer-a',slot:'A1',status:'active',liters:20,notes:secret}],
  tap_sessions:[{_id:'binding-a',id:'binding-a',kegId:'K-000001',beerId:'beer-a',sessionBeerId:'beer-a',tap:1,slot:'A1',end:null,active:true,paused:true}],
  keg_events:[{_id:'event-a',id:'event-a',kegId:'K-000001',actorId:'owner',summary:secret,reason:secret}],
  daily_reports:[{_id:'report-a',id:'report-a',day:'2026-10-18',version:1,text:secret}],
  stocktakes:[{_id:'count-a',id:'count-a',expected:[{id:'K-000001',tap:1,status:'active'}],seen:[{id:'K-000001',tap:1}],summary:secret}],
  idempotency_requests:[{_id:'owner:request-a',key:'owner:request-a',hash:'synthetic-fingerprint',result:{privateData:secret}}],
  users:[{_id:'owner',role:'staff',passwordHash:secret,username:secret,phoneE164:secret,displayName:secret,configuration:secret},{_id:'handler',role:'staff',templateId:'readonly',disabled:true,passwordHash:secret,username:'handler'}],
  auth_sessions:[{_id:secret,userId:'owner',expiresAt:new Date('2099-01-01')}],
  suppliers:[{_id:'supplier-a',beerIds:['beer-a'],status:'inactive',contact:secret,phone:secret,wechat:secret,notes:secret}],
  catalog_research:[{_id:'old-row',beerId:'beer-a',supplierId:'supplier-a',cupId:'cup-a',values,sources:[{url:secret}],notes:secret}],
  catalog_cups:[{_id:'cup-a',id:'cup-a',name:secret}],
  beer_images:[{_id:imageId,fileId:imageFileId,base64:secret,filename:secret}],
  'beer_image_files.files':[{_id:imageFileId,filename:secret,length:1,metadata:{secret}}],
  employee_feedback:[{_id:'feedback-a',reporterId:'owner',handlerUserIds:['handler'],hasScreenshot:true,title:secret,body:secret,pagePath:secret}],
  employee_feedback_replies:[{_id:'reply-a',feedbackId:'feedback-a',actorId:null,kind:'automatic',body:secret}],
  employee_feedback_attachments:[{_id:'feedback-a',feedbackId:'feedback-a',data:Buffer.from(secret),sha256:secret}],
  employee_feedback_notifications:[{_id:'notice-a',feedbackId:'feedback-a',recipientId:'handler',body:secret}],
 };
 for(const [name,documents] of Object.entries(records))await db.collection(name).insertMany(documents);
}
try{
 const hello=await db.admin().command({hello:1});assert(hello.isWritablePrimary&&hello.setName,'real writable MongoDB replica set required');
 await fixture();
 await test('readonly capture projects out credentials/content and leaves every business collection and index byte-identical',async()=>{
  const before=await fullSnapshot();observed.length=0;auditing=true;
  let input;try{input=await captureDataHealth(db,client);}finally{auditing=false;}
  const report=analyzeDataHealth(input);assert.equal(report.status,'noStructuralIssues');assert.equal(report.summary.errors,0);assert.equal(report.complete,true);
  assert(!BSON.EJSON.stringify(input).includes(secret),'excluded values must never be loaded, not merely removed from the report');
  assert(!JSON.stringify(report).includes(secret));assert.deepEqual(Object.keys(input.collections.catalog_research![0].values).sort(),['0','14','6','7','8']);
  assert(input.collections.auth_sessions!.every(item=>!Object.hasOwn(item,'_id')),'session token hashes must not be loaded');
  assert(observed.some(event=>event.name==='find'));assert(observed.some(event=>event.name==='aggregate'));
  for(const event of observed){assert(!['insert','update','delete','findAndModify','create','createIndexes','dropIndexes','drop','dropDatabase','collMod'].includes(event.name),event.name);if(event.name==='aggregate')assert(!(event.command.pipeline as any[]).some(stage=>stage.$out||stage.$merge));if(event.name==='listIndexes')assert(!event.command.autocommit,'listIndexes must be outside the snapshot transaction');}
  assert.equal(await fullSnapshot(),before);
 });
 await test('pending supplier order master association keeps only its source ID and is not diagnosed as an orphan',async()=>{
  const purchase={_id:'pending-source' as any,id:'pending-source',beerId:'',supplierId:'supplier-a',logistics:'reserved',paymentStatus:'unpaid',count:1,receiptIds:[],sourceItem:{submissionId:'supplier-submission-synthetic',itemId:'private-item',beerName:secret,notes:secret}};
  await db.collection('purchases').insertOne(purchase);
  try{
   const before=await fullSnapshot(),input=await captureDataHealth(db,client),report=analyzeDataHealth(input);
   assert.equal(report.summary.errors,0);assert.deepEqual(input.collections.purchases![0].sourceItem,{submissionId:'supplier-submission-synthetic'});assert(!BSON.EJSON.stringify(input).includes(secret));assert.equal(await fullSnapshot(),before);
   await db.collection('purchases').updateOne({_id:'pending-source' as any},{$unset:{sourceItem:''}});
   const invalidBefore=await fullSnapshot(),invalid=analyzeDataHealth(await captureDataHealth(db,client));assert(invalid.findings.some(item=>item.collection==='purchases'&&item.field==='beerId'&&item.code==='reference.invalid'));assert.equal(await fullSnapshot(),invalidBefore);
  }finally{await db.collection('purchases').deleteOne({_id:'pending-source' as any});}
 });
 await test('supplier feedback realm references are projected without credentials and stay read-only',async()=>{
  await db.collection('supplier_accounts').insertOne({_id:'member-a' as any,supplierId:'supplier-a',realm:'supplier',passwordHash:secret,loginName:secret});await db.collection('employee_feedback').insertOne({_id:'supplier-feedback' as any,reporterId:'supplier:supplier-a:member-a',handlerUserIds:['handler'],hasScreenshot:false,source:{realm:'supplier',supplierId:'supplier-a',memberId:'member-a',loginName:secret},what:secret});await db.collection('employee_feedback_replies').insertOne({_id:'supplier-feedback-reply' as any,feedbackId:'supplier-feedback',actorId:'supplier:supplier-a:member-a',kind:'human',text:secret});const before=await fullSnapshot(),input=await captureDataHealth(db,client),report=analyzeDataHealth(input);assert.equal(report.summary.errors,0);assert(!BSON.EJSON.stringify(input).includes(secret));assert.equal(await fullSnapshot(),before);await db.collection('employee_feedback_replies').deleteOne({_id:'supplier-feedback-reply' as any});await db.collection('employee_feedback').deleteOne({_id:'supplier-feedback' as any});await db.collection('supplier_accounts').deleteOne({_id:'member-a' as any});
 });
 await test('actual CLI JSON report requires an explicit target and makes no collection or index changes',async()=>{
  const before=await fullSnapshot(),result=await cli(['--json']);assert.equal(result.status,0,result.stderr);const report=JSON.parse(result.stdout);assert.equal(report.readOnly,true);assert.equal(report.status,'noStructuralIssues');
  assert(!result.stdout.includes(secret));assert(!result.stdout.includes(database));assert(!result.stdout.includes(uri));assert.equal(await fullSnapshot(),before);
 });
 await test('broken cross-module references are reported with exit 1 and remain untouched',async()=>{
  await db.collection('catalog_research').updateOne({_id:'old-row' as any},{$set:{beerId:'missing-beer'}});const before=await fullSnapshot();
  const result=await cli(['--json']);assert.equal(result.status,1,result.stderr);const report=JSON.parse(result.stdout);assert(report.findings.some((item:any)=>item.collection==='catalog_research'&&item.field==='beerId'&&item.target==='missing-beer'));
  assert.equal(await fullSnapshot(),before);await db.collection('catalog_research').updateOne({_id:'old-row' as any},{$set:{beerId:'beer-a'}});
 });
 await test('record limits explicitly produce an incomplete report with exit 2 and no repair',async()=>{
  const before=await fullSnapshot(),result=await cli(['--json','--max-records=1']);assert.equal(result.status,2,result.stderr);const report=JSON.parse(result.stdout);
  assert.equal(report.complete,false);assert.equal(report.status,'incomplete');assert(report.findings.some((item:any)=>item.code==='capture.truncated'));assert.equal(await fullSnapshot(),before);
 });
 await test('an explicitly selected empty database remains uninitialized with no implicit collection or index creation',async()=>{
  const target=client.db(emptyDatabase),before=await fullSnapshot(target),result=await cli(['--json'],emptyDatabase);assert.equal(result.status,0,result.stderr);assert.equal(JSON.parse(result.stdout).status,'notInitialized');
  assert.equal(await fullSnapshot(target),before);assert.deepEqual(await target.listCollections({},{nameOnly:true}).toArray(),[]);
 });
 await test('missing real uniqueness protection is diagnosed but never recreated by the checker',async()=>{
  await db.collection('tap_sessions').dropIndex('active_unique_beerId');const before=await fullSnapshot(),report=analyzeDataHealth(await captureDataHealth(db,client));
  assert(report.findings.some(item=>item.collection==='tap_sessions'&&item.code==='index.missingUniqueConstraint'&&item.field==='beerId'));assert.equal(await fullSnapshot(),before);
 });
}finally{
 // These two names were generated by this suite; no configured business DB is used.
 await db.dropDatabase();await client.db(emptyDatabase).dropDatabase();await client.close();
}
