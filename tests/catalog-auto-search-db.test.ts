import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
process.env.BEER_IMAGE_VISION_ENABLED='false';
process.env.MONGODB_DB='taproom_auto_search_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs'),db=await getDb();await createIndexes(db);
const auth=await import('../app/api/auth/route'),api=await import('../app/api/catalog/search/route'),catalog=await import('../app/api/catalog/route'),images=await import('../app/api/beer-images/import/route');
const {readStore}=await import('../db/store'),{createSession}=await import('../lib/auth');
const envKeys=['BEER_SEARCH_PROVIDER','TENCENT_SEARCHPRO_API_KEY','TENCENTCLOUD_WSA_APIKEY','TENCENT_TOKENHUB_API_KEY','HUNYUAN_LOCAL_URL'];
const envBefore=Object.fromEntries(envKeys.map(k=>[k,process.env[k]])),originalFetch=globalThis.fetch;
const base='http://127.0.0.1:3000';
const request=(payload:any,cookie='',key=randomUUID(),path='/api/catalog/search',signal?:AbortSignal)=>new Request(base+path,{method:'POST',headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(payload),signal});
try{
 for(const k of envKeys)delete process.env[k];
 process.env.BEER_SEARCH_PROVIDER='searchpro';process.env.TENCENT_SEARCHPRO_API_KEY='test-search';process.env.TENCENT_TOKENHUB_API_KEY='test-model';
 const setup=await auth.POST(request({action:'setup',username:'auto-test',password:randomUUID()+'A1'},'',randomUUID(),'/api/auth'));assert.equal(setup.status,200);
 await db.collection('users').updateOne({_id:'admin' as any},{$set:{accountType:'developer'}});
 const cookie=setup.headers.get('set-cookie')!.split(';')[0];
 const before=await readStore('admin'),page='https://halfwaycrooks.beer/beer/test-draft/',image='https://cdn.halfwaycrooks.beer/test-draft.png',name='Test Draft';
 const sharp=(await import('sharp')).default,bytes=await sharp({create:{width:900,height:900,channels:3,background:'white'}}).png().toBuffer();
 const queries:string[]=[],models:any[]=[];
 const mockFetch:typeof fetch=async(input,init)=>{
  const url=String(input);
  if(url.includes('api.wsa.cloud.tencent.com')){queries.push(JSON.parse(String(init!.body)).Query);return Response.json({Response:{Pages:[JSON.stringify({url:page,title:name,passage:'Test Draft by Halfway Crooks Beer. ABV 5.2%. Dry and crisp.'})],Version:'standard',RequestId:'preview-query'}});}
  if(url.includes('tokenhub.tencentmaas.com')){const body=JSON.parse(String(init!.body));models.push(body);const checker=body.messages[0].content.includes('严格证据校验员');return Response.json({choices:[{message:{content:JSON.stringify(checker?{identity:'matched',approvedFields:[1,2]}:{identity:'matched',brewery:'Halfway Crooks Beer',name,fields:[{field:1,value:'5.2',url:page,quote:'ABV 5.2%'},{field:2,value:'清爽、干净。',url:page,quote:'Dry and crisp.'}]})}}]});}
  if(url===page)return new Response(`<img alt="Test Draft label" src="${image}">`,{headers:{'Content-Type':'text/html'}});
  if(url===image)return new Response(bytes,{headers:{'Content-Type':'image/png'}});
  throw Error('Unexpected provider request');
 };
 globalThis.fetch=mockFetch;
 assert.equal((await api.POST(request({name,preview:true}))).status,401);
 await db.collection('users').insertOne({_id:'preview-staff' as any,username:'preview-staff',role:'staff',passwordVersion:0});const staff=await createSession('preview-staff');assert.equal((await api.POST(request({name,preview:true},'taproom_session='+staff))).status,403);
 assert.equal((await api.POST(request({name,preview:true,hints:{brewery:{bad:true}}},cookie))).status,400);assert.equal(queries.length,0);
 const key=randomUUID(),payload={name,preview:true};
 const response=await api.POST(request(payload,cookie,key));assert.equal(response.status,200,await response.clone().text());const preview=await response.json();
 assert.equal(preview.draftKey,key);assert.equal(preview.outcome.values[1],'5.2');assert.equal(preview.outcome.identity.brewery,'Halfway Crooks Beer');assert.equal(preview.outcome.mediaCandidates[0].url,image);
 // Three text plans, one source-backed missing-rating follow-up and two image
 // plans. The follow-up is bounded and cannot turn this non-Untappd fixture into a rating.
 const callsPerFreshSearch=6,ratingFollowUp=name+' "Halfway Crooks Beer" site:untappd.com/b/ rating ratings -site:jiuhuar.com';
 assert.equal(queries.length,callsPerFreshSearch);assert.equal(queries[3],ratingFollowUp);assert.equal(queries.filter(query=>query===ratingFollowUp).length,1);
 assert.equal(preview.outcome.searchPro.runs.length,callsPerFreshSearch);assert.equal(preview.outcome.searchPro.runs.filter((run:any)=>run.purpose==='原文身份评分补查').length,1);assert.equal(preview.outcome.values[3],'');assert.equal(models.length,2,'The single rating lookup does not add extraction or verification model calls');
 assert.equal(await db.collection('catalog_research').countDocuments(),0);assert.equal(await db.collection('beer_images').countDocuments(),0);assert.equal(await db.collection('beer_image_files.files').countDocuments(),0);
 assert.deepEqual(await readStore('admin'),before,'Preview must not change global revision, master beers or stock');
 assert.equal((await api.POST(request(payload,cookie,key))).status,200);assert.equal(queries.length,callsPerFreshSearch);
 const reusedKey=randomUUID(),modelCount=models.length;
 const reused=await (await api.POST(request(payload,cookie,reusedKey))).json();assert.equal(reused.reused,true);assert.deepEqual(reused.outcome,preview.outcome);
 assert.equal(queries.length,callsPerFreshSearch);assert.equal(models.length,modelCount,'A different request key with identical recent input must not call paid providers');
 const originalDraft=await db.collection('catalog_search_drafts').findOne({hash:{$exists:true},name});
 const {searchDraftId}=await import('../lib/catalog-search-draft-db');
 const copiedDraft=await db.collection('catalog_search_drafts').findOne({_id:searchDraftId('admin',reusedKey) as any});
 assert.equal(copiedDraft!.createdAt.getTime(),originalDraft!.createdAt.getTime(),'Reusing a result must not extend its freshness');
 const foreignId='foreign-'+randomUUID();await db.collection('catalog_search_drafts').insertOne({...originalDraft!,_id:foreignId as any,createdBy:'other-admin',createdAt:new Date(Date.now()+1000),outcome:{...preview.outcome,values:preview.outcome.values.map((v:string,i:number)=>i===1?'99':v)}});
 const isolated=await (await api.POST(request(payload,cookie))).json();assert.equal(isolated.outcome.values[1],'5.2','A newer result owned by another account must never be reused');
 await db.collection('catalog_search_drafts').deleteOne({_id:foreignId as any});
 const {readSearchResponse}=await import('../lib/catalog-search-stream');
 const streamRequest=(data:any,key:ReturnType<typeof randomUUID>)=>{const old=request(data,cookie,key);old.headers.set('Accept','application/x-ndjson');return old;};
 const progress:any[]=[];const streamed=await readSearchResponse(await api.POST(streamRequest({...payload,refresh:true},randomUUID())),p=>progress.push(p));
 assert.equal(streamed.status,200);assert.equal(streamed.data.outcome!.values[1],'5.2');assert(progress.some(p=>p.sources?.length));assert(progress.some(p=>p.evidence?.some((e:any)=>e.field===1)));
 assert(progress.findIndex(p=>p.sources?.length)<progress.findIndex(p=>p.evidence?.length));
 assert.equal(await db.collection('catalog_research').countDocuments(),0);assert.deepEqual(await readStore('admin'),before);
 const cachedQueries=queries.length;assert.equal((await readSearchResponse(await api.POST(streamRequest(payload,key)),()=>{})).status,200);assert.equal(queries.length,cachedQueries);
 assert.equal((await api.POST(streamRequest({name,preview:false},randomUUID()))).status,400);
 assert.equal((await api.POST(request({...payload,refresh:false},cookie))).status,400);
 const freshQueryCount=queries.length;await db.collection('catalog_search_drafts').updateMany({name},{$set:{createdAt:new Date(Date.now()-11*60000)}});
 assert.equal((await api.POST(request(payload,cookie))).status,200);assert.equal(queries.length,freshQueryCount+callsPerFreshSearch,'Expired results require exactly one bounded fresh search');
 const failedQueryCount=queries.length;await db.collection('catalog_search_drafts').updateMany({name},{$set:{'outcome.review.mediaSearch.details.queries':[ {field:6,pages:0,failed:true} ]}});
 assert.equal((await api.POST(request(payload,cookie))).status,200);assert.equal(queries.length,failedQueryCount+callsPerFreshSearch,'A failed image provider query must not become a reusable result');

 assert.equal((await api.POST(request({...payload,hints:{brewery:'Other'}},cookie,key))).status,409);
 const queryStart=queries.length,modelStart=models.length;
 const hinted=await api.POST(request({...payload,hints:{english:name,brewery:'Halfway Crooks Beer',style:'拉格',origin:'美洲',abv:'5.2',notes:'计划订购2桶',context:[{field:2,value:'用户填写风味'},{field:14,value:'20L桶装'}]}},cookie));assert.equal(hinted.status,200);
 assert.match(queries[queryStart],/Halfway Crooks Beer/);assert.match(queries[queryStart],/拉格/);assert.match(queries[queryStart],/美洲/);assert.match(queries[queryStart],/5.2% ABV/);
 const extract=JSON.parse(models[modelStart].messages[1].content),check=JSON.parse(models[modelStart+1].messages[1].content);assert.equal(extract.target.hints.context[0].value,'用户填写风味');assert.equal(check.target.hints.notes,'计划订购2桶');
 // A preview's evidence is only usable by its owner and for the exact beer name.
 const values=Array(30).fill('');values[0]=name;values[1]='5.2';values[2]='用户保留的介绍';
 const save={id:randomUUID(),version:0,revision:before.revision,values,beerId:'',supplierId:'',cupId:'',quantity:'',createBeer:false,details:{brewery:'',style:'待分类',origin:'未知'},searchDraftKey:key};
 assert.equal((await catalog.POST(request({...save,searchDraftKey:'forged'},cookie,randomUUID(),'/api/catalog'))).status,400);
 assert.equal((await catalog.POST(request({...save,values:values.map((v,i)=>i===0?'Other Name':v)},cookie,randomUUID(),'/api/catalog'))).status,400);
 const imported=await images.POST(request({rowId:save.id,name,searchDraftKey:key,url:image,field:6},cookie,randomUUID(),'/api/beer-images/import'));assert.equal(imported.status,200,await imported.clone().text());values[6]=(await imported.json()).imageUrl;
 assert.equal(await db.collection('beer_image_files.files').countDocuments(),1);
 const saved=await catalog.POST(request(save,cookie,randomUUID(),'/api/catalog'));assert.equal(saved.status,200,await saved.clone().text());
 const row=await db.collection('catalog_research').findOne({_id:save.id as any});assert.equal(row!.values[2],values[2]);assert.equal(row!.values[6],values[6]);assert.equal(row!.sources[0].url,page);assert.equal(row!.review.identity,'matched');assert.equal(await db.collection('catalog_research').countDocuments(),1);
 const after=await readStore('admin');assert.deepEqual(after.state.beers,before.state.beers);assert.deepEqual(after.state.kegs,before.state.kegs);assert.equal(after.revision,before.revision+1);
 // Cancelling a name's search interrupts the provider and leaves no stale cache/catalog row.
 let entered!:()=>void;const enteredPromise=new Promise<void>(resolve=>{entered=resolve;});
 globalThis.fetch=async(_input,init)=>{entered();return new Promise((_resolve,reject)=>{init!.signal!.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});});};
 const abort=new AbortController(),cancelKey=randomUUID(),pending=api.POST(request({name:'Old Draft',preview:true},cookie,cancelKey,undefined,abort.signal));await enteredPromise;abort.abort();assert.equal((await pending).status,499);
 assert.equal(await db.collection('catalog_search_drafts').countDocuments({name:'Old Draft'}),0);assert.equal(await db.collection('catalog_research').countDocuments(),1);
 globalThis.fetch=mockFetch;assert.equal((await api.POST(request(payload,cookie))).status,200,'Cancellation must release the per-user search lock');
 await db.collection('catalog_search_drafts').updateMany({},{$set:{createdAt:new Date(Date.now()-8*86400000)}});
 const current=await readStore('admin');assert.equal((await catalog.POST(request({...save,id:randomUUID(),revision:current.revision},cookie,randomUUID(),'/api/catalog'))).status,400);
 assert.equal((await db.collection('catalog_search_drafts').indexes()).find((i:any)=>i.key.createdAt)?.expireAfterSeconds,604800);
 // Long searches must re-check the session before publishing their result.
 // Providers are held locally; this calls no external model/search service.
 delete process.env.TENCENT_TOKENHUB_API_KEY;
 const adminUser=await db.collection('users').findOne({_id:'admin' as any}),passwordVersion=adminUser!.passwordVersion||0;
 for(const [mode,preview] of [['logout',true],['disabled',true],['password-reset',false]] as const){
  let start!:()=>void,release!:()=>void;
  const started=new Promise<void>(resolve=>start=resolve),hold=new Promise<void>(resolve=>release=resolve);
  const revokedCookie='taproom_session='+await createSession('admin',passwordVersion),revokedName='Revoked '+mode,revokedKey=randomUUID(),priorState=await readStore('admin');
  globalThis.fetch=async()=>{start();await hold;return Response.json({Response:{Pages:[]}});};
  const pending=api.POST(request({name:revokedName,...(preview?{preview:true}:{})},revokedCookie,revokedKey));await started;
  if(mode==='logout')await auth.POST(request({action:'logout'},revokedCookie,randomUUID(),'/api/auth'));
  else if(mode==='disabled')await db.collection('users').updateOne({_id:'admin' as any},{$set:{disabled:true}});
  else await db.collection('users').updateOne({_id:'admin' as any},{$set:{passwordVersion:passwordVersion+1}});
  release();assert.equal((await pending).status,401,mode+' must revoke a running search before result publication');
  assert.equal(await db.collection('catalog_search_drafts').countDocuments({name:revokedName}),0);assert.equal(await db.collection('catalog_research').countDocuments({'values.0':revokedName}),0);assert.deepEqual(await readStore('admin'),priorState);
  await db.collection('users').updateOne({_id:'admin' as any},{$set:{passwordVersion},$unset:{disabled:''}});
 }
 console.log('PASS: logout, account disable and password reset revoke running preview/non-preview searches before any draft/catalog/revision writes.');
 console.log('PASS: authenticated name-only preview, auxiliary retrieval/model input, no automatic catalog/master/stock writes, deduplication, trusted evidence/image save, expired/renamed/forged rejection and cancelled-provider cleanup.');
}finally{globalThis.fetch=originalFetch;for(const k of envKeys){if(envBefore[k]===undefined)delete process.env[k];else process.env[k]=envBefore[k];}await db.dropDatabase();await (await getClient()).close();}
