import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import sharp from 'sharp';

// A real loopback replica set and a fresh random database; every external response is fake.
const uri=process.env.MONGODB_URI||'';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'Tencent route tests require loopback MongoDB');
const database='taproom_tencent_route_'+randomUUID().replaceAll('-','');process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {createSession,passwordHash}=await import('../lib/auth');
const {initial,command}=await import('../lib/domain');
const {readStore,saveStore}=await import('../db/store');
const tap=await import('../app/api/tap-control/route');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
const tokens:Record<string,string>={};
const settings={TAP_CONTROL_TENCENT_ENABLED:'true',TAP_CONTROL_TOKENHUB_API_KEY:'SYNTHETIC_TOKENHUB_ONLY',
  TAP_CONTROL_TOKENHUB_REGION:'ap-guangzhou',TAP_CONTROL_TEXT_MODEL:'hy3',TAP_CONTROL_VISION_MODEL:'hy-vision-2.0-instruct',
  TAP_CONTROL_ASR_SECRET_ID:'SYNTHETIC_ASR_ID',TAP_CONTROL_ASR_SECRET_KEY:'SYNTHETIC_ASR_KEY',TAP_CONTROL_ASR_SESSION_TOKEN:''};
const prior=Object.fromEntries(Object.keys(settings).map(key=>[key,process.env[key]]));
Object.assign(process.env,settings);
const originalFetch=globalThis.fetch;let calls=0;
type FakeProvider=(url:string,init:RequestInit)=>Promise<Response>;
const defaultProvider:FakeProvider=async(url,init)=>{
  assert(['https://asr.tencentcloudapi.com/','https://tokenhub.tencentmaas.com/v1/chat/completions'].includes(url));
  const body=JSON.parse(String(init.body));
  return Response.json(body.EngSerViceType?{Response:{Result:'K-000001 上枪到1号酒头'}}:
    {choices:[{index:0,message:{role:'assistant',content:JSON.stringify({intent:{action:'mount',kegId:'K-000001',tap:1},questions:[]})},finish_reason:'stop'}]});
};
let provider=defaultProvider;
globalThis.fetch=async(url,init)=>{calls++;return provider(String(url),init!);};
function wav(){
  const bytes=Buffer.alloc(364);bytes.write('RIFF',0);bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);bytes.writeUInt32LE(16,16);
  bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);bytes.writeUInt32LE(16000,24);bytes.writeUInt32LE(32000,28);
  bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);bytes.write('data',36);bytes.writeUInt32LE(320,40);return bytes;
}
const audio={data:wav().toString('base64'),mimeType:'audio/wav',durationMs:10};
const png=await sharp({create:{width:3,height:3,channels:3,background:'#456'}}).png().toBuffer();
const image={data:png.toString('base64'),mimeType:'image/png'};
function request(body?:unknown,who='worker',options:{id?:string;origin?:string;identity?:string;signal?:AbortSignal;media?:string|null}={}){
  const mode=(body as any)?.mode,media=options.media===undefined?(mode==='transcribe'?'audio':mode==='image'?'image':null):options.media;
  return new Request(base+'/api/tap-control',{method:body===undefined?'GET':'POST',
    headers:{Origin:options.origin||base,Host:'localhost:3000',Cookie:'taproom_session='+(tokens[who]||''),'Content-Type':'application/json',
      'X-Tap-Control-User-Id':options.identity??who,'X-Tap-Control-Request-Id':options.id||randomUUID(),...(media?{'X-Tap-Control-Media':media}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),...(options.signal?{signal:options.signal}:{})});
}
async function expect(response:Response,status:number){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function business(){return readStore('owner');}
async function fixture(){
  assert.equal(db.databaseName,database);for(const collection of await db.collections())await collection.deleteMany({});
  let state=initial('owner');state=command(state,'receive',{beerId:'fixed-normal',produced:state.businessDay,expires:'2099-01-01',arrived:state.businessDay,count:2,liters:20,slot:'A1'},{id:'owner',name:'Synthetic Owner'}).state;
  await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});assert(await saveStore(state,0));
  for(const who of ['owner','worker','peer','localworker','readonly']){
    await db.collection('users').insertOne({_id:who as any,username:who,displayName:'Synthetic '+who,role:who==='owner'?'admin':'staff',
      templateId:['worker','peer','localworker'].includes(who)?'staff':'readonly',allow:['worker','peer'].includes(who)?['model.call']:[],deny:[],passwordHash:passwordHash(randomUUID()),permissionVersion:0,passwordVersion:0});tokens[who]=await createSession(who);
  }
  calls=0;provider=defaultProvider;Object.assign(process.env,settings);
}
async function scenario(name:string,run:()=>Promise<void>){await test(name,{timeout:30000},async()=>{await fixture();await run();});}
function deferred(){let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r;});return {promise,resolve};}

try{
  await createIndexes(db);const hello=await db.admin().command({hello:1});assert(hello.setName&&hello.isWritablePrimary);
  await scenario('default off and missing dedicated keys keep local text and never upload media',async()=>{
    process.env.TAP_CONTROL_TENCENT_ENABLED='false';
    const result=await expect(await tap.GET(request()),200);assert.deepEqual(result.capabilities,{text:'local',audio:false,image:false});
    await expect(await tap.POST(request({mode:'transcribe',audio})),503);
    await expect(await tap.POST(request({mode:'image',image})),503);
    await expect(await tap.POST(request({mode:'recognize',text:'将 K-000001 上枪到1号酒头'})),200);assert.equal(calls,0);
    process.env.TAP_CONTROL_TENCENT_ENABLED='true';delete process.env.TAP_CONTROL_ASR_SECRET_KEY;delete process.env.TAP_CONTROL_TOKENHUB_API_KEY;
    assert.deepEqual((await expect(await tap.GET(request()),200)).capabilities,{text:'local',audio:false,image:false});assert.equal(calls,0);
  });
  await scenario('authentication, action access, origin, account, media envelopes and actual WAV are checked before an upload',async()=>{
    const before=await business();
    await expect(await tap.POST(request({mode:'transcribe',audio},'anonymous')),401);
    await expect(await tap.POST(request({mode:'transcribe',audio},'readonly')),403);
    await expect(await tap.POST(request({mode:'transcribe',audio},'worker',{origin:'https://untrusted.invalid'})),403);
    await expect(await tap.POST(request({mode:'transcribe',audio},'worker',{identity:'owner'})),409);
    for(const [body,options]of [
      [{mode:'transcribe',audio},{media:null}],[{mode:'transcribe',audio},{media:'image'}],
      [{mode:'transcribe',audio:{...audio,data:Buffer.from('not WAV').toString('base64')}},{}],
      [{mode:'transcribe',audio:{...audio,execute:true}},{}],[{mode:'image',image:'not a media object'},{}],
      [{mode:'recognize',text:'将 K-000001 上枪到1号酒头'},{media:'audio'}],
    ]as const)await expect(await tap.POST(request(body,'worker',options)),400);
    const cancelled=new AbortController();cancelled.abort();await expect(await tap.POST(request({mode:'transcribe',audio},'worker',{signal:cancelled.signal})),499);
    assert.equal(calls,0);assert.deepEqual(await business(),before);
  });
  await scenario('staff without existing model.call permission retain local text and cannot upload audio or images',async()=>{
    const before=await business();
    assert.deepEqual((await expect(await tap.GET(request(undefined,'localworker')),200)).capabilities,{text:'local',audio:false,image:false});
    await expect(await tap.POST(request({mode:'transcribe',audio},'localworker')),403);
    await expect(await tap.POST(request({mode:'image',image},'localworker')),403);
    const text=await expect(await tap.POST(request({mode:'recognize',text:'将 K-000001 上枪到1号酒头'},'localworker')),200);
    assert.equal(text.provider,'local-rules-v1');assert(text.proposal);assert.equal(calls,0);assert.deepEqual(await business(),before);
  });
  await scenario('ASR returns editable text only; confirmed text and pictures can preview but cannot write without explicit confirmation',async()=>{
    const before=await business();const transcript=await expect(await tap.POST(request({mode:'transcribe',audio})),200);
    assert.equal(transcript.text,'K-000001 上枪到1号酒头');assert(!('intent'in transcript)&&!('proposal'in transcript));assert.deepEqual(await business(),before);
    const recognized=await expect(await tap.POST(request({mode:'recognize',text:transcript.text})),200);assert(recognized.proposal);assert.equal(recognized.provider,'tencent-tokenhub.hy3');
    const fromImage=await expect(await tap.POST(request({mode:'image',image})),200);assert(!fromImage.proposal);assert.equal(fromImage.text,'K-000001 上枪到1号酒头');assert.equal(fromImage.reviewSource,'structured_candidate');assert.deepEqual(await business(),before);
    const item=recognized.proposal;
    await expect(await tap.POST(request({mode:'execute',token:item.token,confirmed:false,scannedCode:item.kegId,connectionConfirmed:true})),400);assert.deepEqual(await business(),before);
    const confirmed={mode:'execute',token:item.token,confirmed:true,scannedCode:item.kegId,connectionConfirmed:true};
    await expect(await tap.POST(request(confirmed)),200);await expect(await tap.POST(request(confirmed)),200);
    const after=await business();assert.equal(after.revision,before.revision+1);assert.equal(after.state.sessions.length,1);assert.equal(after.state.processed.length,1);assert.equal(calls,3,'execution never invokes Tencent');
  });
  await scenario('model instructions cannot add actions, permissions or invented text identities',async()=>{
    const before=await business();
    for(const intent of [{action:'discard',kegId:'K-000001'},{action:'mount',kegId:'K-000001',tap:1,execute:true},
      {action:'mount',kegId:'K-000002',tap:1},{action:'mount',kegId:'K-000001',tap:1,permissions:['all']}]){
      provider=async()=>Response.json({choices:[{index:0,message:{role:'assistant',content:JSON.stringify({intent,questions:[]})},finish_reason:'stop'}]});
      await expect(await tap.POST(request({mode:'recognize',text:'将 K-000001 上枪到1号酒头'})),503);
    }
    assert.deepEqual(await business(),before);assert.equal(calls,4);
  });
  await scenario('Tencent text wiring rejects missing and repeated request IDs before any repeated outbound call',async()=>{
    const before=await business(),body={mode:'recognize',text:'将 K-000001 上枪到1号酒头'};
    const missing=request(body);missing.headers.delete('X-Tap-Control-Request-Id');
    await expect(await tap.POST(missing),400);assert.equal(calls,0);
    const id=randomUUID(),result=await expect(await tap.POST(request(body,'worker',{id})),200);
    assert.equal(result.provider,'tencent-tokenhub.hy3');assert(result.proposal);assert.equal(calls,1);
    await expect(await tap.POST(request(body,'worker',{id})),409);assert.equal(calls,1);assert.deepEqual(await business(),before);
  });
  await scenario('duplicate submissions never duplicate uploads, same account overlaps are rejected and another employee can proceed',async()=>{
    const started=deferred(),finish=deferred();const id=randomUUID();let first=true;
    provider=async(url,init)=>{if(first){first=false;started.resolve();await finish.promise;}return defaultProvider(url,init);};
    const before=await business(),pending=tap.POST(request({mode:'transcribe',audio},'worker',{id}));
    try{
      await started.promise;
      await expect(await tap.POST(request({mode:'transcribe',audio},'worker',{id})),409);
      await expect(await tap.POST(request({mode:'transcribe',audio},'worker')),409);
      await expect(await tap.POST(request({mode:'transcribe',audio},'peer')),200);assert.equal(calls,2);
    }finally{finish.resolve();await expect(await pending,200);}
    await expect(await tap.POST(request({mode:'transcribe',audio},'worker',{id})),409);assert.equal(calls,2);assert.deepEqual(await business(),before);
  });
  for(const kind of ['revoke','logout','cancel']as const)await scenario(`in-flight ${kind} discards the transcript and cannot create a proposal`,async()=>{
    const started=deferred(),finish=deferred(),controller=new AbortController();
    provider=async(url,init)=>{started.resolve();await finish.promise;return defaultProvider(url,init);};
    const before=await business(),pending=tap.POST(request({mode:'transcribe',audio},'worker',{signal:controller.signal}));
    try{
      await started.promise;
      if(kind==='revoke')await db.collection('users').updateOne({_id:'worker' as any},{$set:{allow:[]},$inc:{permissionVersion:1}});
      else if(kind==='logout')await db.collection('auth_sessions').deleteMany({userId:'worker'});
      else controller.abort();
    }finally{finish.resolve();}
    const response=await pending;assert(kind==='cancel'?response.status===499:[401,403,409].includes(response.status));
    const data=await response.json();assert(!data.text&&!data.proposal);assert.equal(calls,1);assert.deepEqual(await business(),before);
  });
  console.log('PASS: V0.7 actual API and isolated writable MongoDB replica-set flow: default-disabled integration, pre-upload authentication/permissions/origin/account/WAV checks, transcription-only editing boundary, text/image proposal without inventory writes, explicit idempotent transaction execution, injection rejection, duplicate/concurrent uploads, and in-flight revoke/logout/cancel. Synthetic responses only; no Tencent endpoint called.');
}finally{
  globalThis.fetch=originalFetch;for(const [key,value]of Object.entries(prior)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  await db.dropDatabase();await client.close();
}
