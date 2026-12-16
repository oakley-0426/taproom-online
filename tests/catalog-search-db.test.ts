import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
process.env.BEER_IMAGE_VISION_ENABLED='false';
process.env.MONGODB_DB='taproom_search_verification_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');const db=await getDb();await createIndexes(db);
const auth=await import('../app/api/auth/route'),api=await import('../app/api/catalog/search/route'),{readStore}=await import('../db/store'),{createSession}=await import('../lib/auth');
const base='http://127.0.0.1:3000';
const request=(payload:any,cookie='',key=randomUUID(),origin=base)=>new Request(base+'/api/catalog/search',{method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(payload)});
const oldFetch=globalThis.fetch;
const envKeys=['BEER_SEARCH_PROVIDER','TENCENT_SEARCHPRO_API_KEY','TENCENTCLOUD_WSA_APIKEY','TENCENT_TOKENHUB_API_KEY','UNTAPPD_CLIENT_ID','UNTAPPD_CLIENT_SECRET'];
const envBefore=Object.fromEntries(envKeys.map(k=>[k,process.env[k]]));
try{
 for(const k of envKeys)delete process.env[k];
 const setup=await auth.POST(new Request(base+'/api/auth',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({action:'setup',username:'search-test',password:randomUUID()+'A1'})}));assert.equal(setup.status,200);
 // Use a non-owner developer. Removing developer status must genuinely revoke maintenance access.
 await db.collection('users').insertOne({_id:'search-dev' as any,username:'search-dev',role:'staff',templateId:'staff',accountType:'developer',passwordVersion:0});
 const cookie='taproom_session='+await createSession('search-dev');
 assert.equal((await api.GET(new Request(base+'/api/catalog/search'))).status,401);
 assert.equal((await api.POST(request({name:'酒款'}))).status,401);assert.equal((await api.POST(request({name:'酒款'},cookie,randomUUID(),'http://foreign.invalid'))).status,403);
 await db.collection('users').insertOne({_id:'staff-search' as any,username:'staff-search',role:'staff',passwordVersion:0});const staff=await createSession('staff-search');
 assert.equal((await api.POST(request({name:'酒款'},'taproom_session='+staff))).status,403);
 const key=randomUUID(),before=await readStore('admin');
 const first=await api.POST(request({name:'仅名字测试',quantity:2},cookie,key));assert.equal(first.status,200);const data=await first.json();assert.equal(data.mode,'unconfigured');assert.equal((await api.POST(request({name:'仅名字测试',quantity:2},cookie,key))).status,200);
 assert.equal((await api.POST(request({name:'另一个名字'},cookie,key))).status,409);assert.equal(await db.collection('catalog_research').countDocuments(),1);
 const row=await db.collection('catalog_research').findOne({_id:data.id});assert.equal(row!.values[0],'仅名字测试');assert.equal(row!.quantity,2);assert.equal(row!.beerId,null);assert.equal(await db.collection('kegs').countDocuments(),0);
 const after=await readStore('admin');assert.deepEqual(after.state.beers,before.state.beers);assert.equal(after.revision,before.revision+1);
 process.env.BEER_SEARCH_PROVIDER='searchpro-serpapi';process.env.TENCENT_SEARCHPRO_API_KEY='searchpro-test-secret';
 globalThis.fetch=async(input:any)=>{assert.equal(String(input),'https://api.wsa.cloud.tencent.com/SearchPro');return Response.json({Response:{Pages:[]}});};
 const searched=await api.POST(request({name:'Exact Beer'},cookie));assert.equal(searched.status,200);const saved=await db.collection('catalog_research').findOne({_id:(await searched.json()).id});assert.equal(saved!.values[2],'');assert.equal(saved!.values[1],'');assert.equal(saved!.searchPro.runs.length,5);assert(saved!.searchPro.runs.every((r:any)=>r.provider==='searchpro'));
 const countBeforeFailure=await db.collection('catalog_research').countDocuments();globalThis.fetch=async()=>new Response('',{status:429});assert.equal((await api.POST(request({name:'Should Fail'},cookie))).status,502);assert.equal(await db.collection('catalog_research').countDocuments(),countBeforeFailure);
 process.env.BEER_SEARCH_PROVIDER='searchpro';process.env.TENCENT_SEARCHPRO_API_KEY='searchpro-test-secret';
 const config=await (await api.GET(new Request(base+'/api/catalog/search',{headers:{Cookie:cookie}}))).json();assert.equal(config.provider,'腾讯SearchPro');assert.equal(config.configured,true);assert.equal(config.modelConfigured,false);assert.equal(JSON.stringify(config).includes('searchpro-test-secret'),false);
 let calls=0;globalThis.fetch=async()=>{calls++;return Response.json({Response:{Pages:[JSON.stringify({url:'https://brewery.example/exact',title:'Exact Beer',passage:'ABV 5%',pics:[{caption:'label',origin_url:'https://images.example/original.jpg'}]})],Version:'standard',RequestId:'db-searchpro-id'}});};
 const searchKey=randomUUID(),sp=await api.POST(request({name:'SearchPro Beer'},cookie,searchKey));assert.equal(sp.status,200);const spResult=await sp.json();assert.equal(spResult.mode,'searchpro');
 const spRow=await db.collection('catalog_research').findOne({_id:spResult.id});assert.equal(spRow!.searchPro.runs[0].requestId,'db-searchpro-id');assert.equal(spRow!.searchPro.runs.length,5);assert.equal(spRow!.searchPro.pages[0].images[0].url,'https://images.example/original.jpg');assert.equal(spRow!.values[1],'');assert.equal(spRow!.beerId,null);
 assert.equal((await api.POST(request({name:'SearchPro Beer'},cookie,searchKey))).status,200);assert.equal(calls,5);
 process.env.TENCENT_TOKENHUB_API_KEY='model-test-secret';
 const sharp=(await import('sharp')).default,bytes=await sharp({create:{width:900,height:900,channels:3,background:'white'}}).png().toBuffer();
 const imagePage='https://halfwaycrooks.beer/beer/test-verified/',imageUrl='https://cdn.halfwaycrooks.beer/test-verified.png';let modelCalls=0,revokeMaintenance=false;
 globalThis.fetch=async(input)=>{
  const url=String(input);
  if(url.includes('api.wsa.cloud.tencent.com'))return Response.json({Response:{Pages:[JSON.stringify({url:imagePage,title:'Test Verified',passage:'Test Verified by Halfway Crooks Beer. ABV 5.2%'})],Version:'standard',RequestId:'image-search'}});
  if(url.includes('tokenhub.tencentmaas.com')){modelCalls++;return Response.json({choices:[{message:{content:JSON.stringify(modelCalls%2?{identity:'matched',brewery:'Halfway Crooks Beer',name:'Test Verified',fields:[{field:1,value:'5.2',url:imagePage,quote:'ABV 5.2%'}]}:{identity:'matched',approvedFields:[1]})}}]});}
  if(url===imagePage)return new Response(`<img alt="Test Verified" src="${imageUrl}">`,{headers:{'Content-Type':'text/html'}});
  if(url===imageUrl){if(revokeMaintenance)await db.collection('users').updateOne({_id:'search-dev' as any},{$unset:{accountType:''}});return new Response(bytes,{headers:{'Content-Type':'image/png'}});}
  throw Error('Unexpected test fetch');
 };
 const withImage=await api.POST(request({name:'Test Verified'},cookie));assert.equal(withImage.status,200);
 const imageRow=await db.collection('catalog_research').findOne({_id:(await withImage.json()).id});
 assert.equal(imageRow!.review.images[0].width,900);assert(imageRow!.review.images[0].url.startsWith('/api/beer-images/'));assert.equal(await db.collection('beer_image_files.files').countDocuments(),1);
 revokeMaintenance=true;const filesBefore=await db.collection('beer_image_files.files').countDocuments();
 // A model response for a different product must never trigger a download.
 const wrong=await api.POST(request({name:'Test Verified Fail'},cookie));
 assert.equal(wrong.status,200);
 const unrelated=await db.collection('catalog_research').findOne({_id:(await wrong.json()).id});
 assert.deepEqual(unrelated!.mediaCandidates,[]);
 assert.equal(await db.collection('beer_image_files.files').countDocuments(),filesBefore);
 // Use the actual matching name with fresh request IDs to reach both revocation cases.
 const orphan=await api.POST(request({name:'Test Verified'},cookie));assert.equal(orphan.status,403);assert.equal(await db.collection('beer_image_files.files').countDocuments(),filesBefore);
 await db.collection('users').updateOne({_id:'search-dev' as any},{$set:{accountType:'developer'}});
 // A storage cleanup failure must preserve the business response and release
 // the per-user search lock. Deliberately left files stay in this isolated DB.
 const {GridFSBucket}=await import('mongodb'),originalDelete=GridFSBucket.prototype.delete,originalError=console.error,cleanupErrors:string[]=[];
 try{
  GridFSBucket.prototype.delete=async()=>{throw Error('simulated cleanup failure');};console.error=(message)=>cleanupErrors.push(String(message));
  const cleanupFailure=await api.POST(request({name:'Test Verified'},cookie));assert.equal(cleanupFailure.status,403);assert(cleanupErrors.includes('[catalog-search] staged image cleanup failed'));
 }finally{GridFSBucket.prototype.delete=originalDelete;console.error=originalError;await db.collection('users').updateOne({_id:'search-dev' as any},{$set:{accountType:'developer'}});}
 revokeMaintenance=false;
 assert.equal((await api.POST(request({name:'After Cleanup Failure',preview:true},cookie))).status,200,'Cleanup failure must release the search lock for the next request');
 console.log('PASS: failed staged-image cleanup preserves the business response, logs no private error details and releases the per-user search lock.');
 delete process.env.TENCENT_TOKENHUB_API_KEY;
 const beforeSpFailure=await db.collection('catalog_research').countDocuments();globalThis.fetch=async()=>Response.json({Response:{Error:{Code:'ResourceUnavailable',Message:'searchpro-test-secret'}}});
 const spError=await api.POST(request({name:'SearchPro Fail'},cookie));assert.equal(spError.status,502);assert.ok(!(await spError.text()).includes('searchpro-test-secret'));assert.equal(await db.collection('catalog_research').countDocuments(),beforeSpFailure);
 assert.deepEqual((await readStore('admin')).state.beers,before.state.beers);assert.equal(await db.collection('kegs').countDocuments(),0);
 console.log('PASS: name search admin/origin protection, automatic persistence, idempotency/fingerprint, unchanged master/stock and failed-provider no-write.');
}finally{globalThis.fetch=oldFetch;for(const k of envKeys){if(envBefore[k]===undefined)delete process.env[k];else process.env[k]=envBefore[k];}await db.dropDatabase();await (await getClient()).close();}
