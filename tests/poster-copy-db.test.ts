import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import sharp from 'sharp';
import templatesData from '../lib/poster-templates.json';
import {currentPosterTemplates} from '../lib/poster-template-versions';
import type {PosterTemplate} from '../lib/poster-renderer';
import {posterBeerOptions} from '../lib/poster-beers';
import {briefFromBeer,makeCopyRequest} from '../lib/poster-copy';

process.env.MONGODB_DB='taproom_poster_copy_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs'),db=await getDb();await createIndexes(db);
const auth=await import('../app/api/auth/route'),copy=await import('../app/api/posters/copy/route'),store=await import('../app/api/store/route'),upload=await import('../app/api/beer-images/route');
const {readStore}=await import('../db/store'),{createSession}=await import('../lib/auth'),{readBeerImageBytes}=await import('../lib/beer-image-db');
const base='http://127.0.0.1:3000',template=(templatesData as PosterTemplate[])[0];
const request=(path:string,body:unknown,cookie='',key=randomUUID(),origin=base,signal?:AbortSignal)=>new Request(base+path,{method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body),signal});
const originalFetch=globalThis.fetch,keys=['POSTER_COPY_ENABLED','POSTER_COPY_MODEL','TENCENT_TOKENHUB_API_KEY'] as const,saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
const copies=[{taste:'草本\n干爽',headline:'风吹过杯沿',tagline:'坐会儿再走'},{taste:'草本\n清爽',headline:'今天先清脆',tagline:'来点小不同'},{taste:'麦香\n干爽',headline:'好聊的一杯',tagline:'给朋友留杯'}];
try{
 const setup=await auth.POST(request('/api/auth',{action:'setup',username:'poster-test',password:randomUUID()+'A1'}));assert.equal(setup.status,200);const cookie=setup.headers.get('set-cookie')!.split(';')[0];
 await db.collection('users').insertOne({_id:'fixture-manager' as any,username:'fixture-manager',role:'staff',templateId:'manager',passwordVersion:0});
 const managerCookie='taproom_session='+await (await import('../lib/auth')).createSession('fixture-manager');
 let snapshot=await readStore('admin'),beer=snapshot.state.beers[0];
 const save=await store.POST(request('/api/store',{type:'beerSave',revision:snapshot.revision,payload:{...beer,abv:'5',catalog:{'2':'清爽麦香，草本气息，干爽收口。','26':'轻快的一杯。'}}},managerCookie));assert.equal(save.status,200);
 snapshot=await readStore('admin');beer=snapshot.state.beers[0];const option=posterBeerOptions([beer],[])[0],input=makeCopyRequest(briefFromBeer(option),template);
 const payload={templateId:template.id,brief:input.brief,requestKey:input.key,previous:[]};
 assert.equal((await copy.POST(request('/api/posters/copy',payload))).status,401);
 assert.equal((await copy.GET(new Request(base+'/api/posters/copy'))).status,401);
 assert.equal((await copy.POST(request('/api/posters/copy',payload,cookie,randomUUID(),'https://foreign.invalid'))).status,403);
 assert.equal((await copy.POST(request('/api/posters/copy',{...payload,requestKey:'wrong'},cookie))).status,400);
 const nonexistent=makeCopyRequest({...input.brief,beerId:'beer:missing'},template);assert.equal((await copy.POST(request('/api/posters/copy',{...payload,brief:nonexistent.brief,requestKey:nonexistent.key},cookie))).status,404);
 const forged=makeCopyRequest({...input.brief,facts:{...input.brief.facts!,description:'没有保存的芒果原料'}},template);assert.equal((await copy.POST(request('/api/posters/copy',{...payload,brief:forged.brief,requestKey:forged.key},cookie))).status,409);
 process.env.POSTER_COPY_ENABLED='true';process.env.POSTER_COPY_MODEL='deepseek/deepseek-v4-flash-vision-exp';process.env.TENCENT_TOKENHUB_API_KEY='fake-model-key';
 let calls=0;
 const model=()=>Response.json({choices:[{message:{content:JSON.stringify({candidates:copies.map(copy=>({copy}))})}}]});
 globalThis.fetch=async(input,options)=>{calls++;assert.equal(String(input),'https://tokenhub.tencentmaas.com/v1/chat/completions');assert.equal(JSON.parse(String(options?.body)).web_search_options,undefined);return model();};
 const modelStatus=await copy.GET(new Request(base+'/api/posters/copy',{headers:{Cookie:cookie}}));assert.equal(modelStatus.status,200);const statusBody=await modelStatus.json();assert.equal(statusBody.enabled,true);assert(!JSON.stringify(statusBody).includes('fake-model-key'));assert.equal(calls,0,'Configuration status never contacts the model');
 const key=randomUUID(),before=await readStore('admin'),response=await copy.POST(request('/api/posters/copy',payload,cookie,key));assert.equal(response.status,200);assert.equal((await response.json()).candidates.length,3);
 assert.equal((await copy.POST(request('/api/posters/copy',payload,cookie,key))).status,200);assert.equal(calls,1);
 const changed=makeCopyRequest({...input.brief,instruction:'再自然一点'},template);assert.equal((await copy.POST(request('/api/posters/copy',{...payload,brief:changed.brief,requestKey:changed.key},cookie,key))).status,409);
 let started!:()=>void,release!:()=>void;const startedPromise=new Promise<void>(r=>started=r),hold=new Promise<void>(r=>release=r);
 globalThis.fetch=async()=>{calls++;started();await hold;return model();};
 const pending=copy.POST(request('/api/posters/copy',payload,cookie));await startedPromise;assert.equal((await copy.POST(request('/api/posters/copy',payload,cookie))).status,429);release();assert.equal((await pending).status,200);
 globalThis.fetch=async()=>new Response('private fake-model-key',{status:429});const failure=await copy.POST(request('/api/posters/copy',payload,cookie));assert.equal(failure.status,502);assert(!(await failure.text()).includes('fake-model-key'));
 await db.collection('users').insertOne({_id:'poster-staff' as any,username:'poster-staff',role:'staff',passwordVersion:0});const staffCookie='taproom_session='+await createSession('poster-staff');globalThis.fetch=async()=>model();assert.equal((await copy.POST(request('/api/posters/copy',payload,staffCookie))).status,200);
 const revokeStarted=new Promise<void>(r=>started=r),revokeHold=new Promise<void>(r=>release=r);
 globalThis.fetch=async()=>{started();await revokeHold;return model();};const revoked=copy.POST(request('/api/posters/copy',payload,staffCookie));await revokeStarted;
 await db.collection('users').updateOne({_id:'poster-staff' as any},{$set:{deny:['model.call']},$inc:{permissionVersion:1}});release();assert.equal((await revoked).status,403);
 assert.equal((await copy.GET(new Request(base+'/api/posters/copy',{headers:{Cookie:staffCookie}}))).status,403);
 await db.collection('users').updateOne({_id:'poster-staff' as any},{$set:{deny:[]}});
 const after=await readStore('admin');assert.deepEqual(after,before,'Model creation must not alter catalog/master/inventory/revision');
 // A different tab can save facts while the model is still responding.
 const staleStarted=new Promise<void>(r=>started=r),staleHold=new Promise<void>(r=>release=r);
 globalThis.fetch=async()=>{started();await staleHold;return model();};
 const staleRequest=copy.POST(request('/api/posters/copy',payload,cookie));await staleStarted;
 const factEdit=await store.POST(request('/api/store',{type:'beerSave',revision:after.revision,payload:{id:beer.id,name:beer.name,brewery:beer.brewery,style:beer.style,origin:beer.origin,abv:beer.abv,tags:beer.tags,styleLabel:'',originLabel:'',catalog:{'2':'清爽麦香，草本气息，干爽收口。已确认新资料。','26':'轻快的一杯。'}}},managerCookie));assert.equal(factEdit.status,200,await factEdit.text());release();assert.equal((await staleRequest).status,409);
 async function labelFile(width:number,height:number,noise=false){const image=noise?sharp(randomBytes(width*height*4),{raw:{width,height,channels:4}}):sharp({create:{width,height,channels:4,background:{r:40,g:120,b:80,alpha:.5}}});const bytes=await image.png().toBuffer();const form=new FormData();form.set('purpose','poster-label');form.set('image',new File([new Uint8Array(bytes)],'酒标.png',{type:'image/png'}));return {bytes,request:new Request(base+'/api/beer-images',{method:'POST',headers:{Origin:base,Cookie:managerCookie},body:form})};}
 const tooSmall=await labelFile(799,800),count=await db.collection('beer_images').countDocuments();assert.equal((await upload.POST(tooSmall.request)).status,400);assert.equal(await db.collection('beer_images').countDocuments(),count);
 const valid=await labelFile(800,800,true);assert(valid.bytes.length>2*1024*1024);const uploaded=await upload.POST(valid.request);assert.equal(uploaded.status,200);const image=await uploaded.json();assert.equal(image.width,800);assert.equal(image.height,800);
 const doc=await db.collection('beer_images').findOne({_id:image.imageUrl.split('/').at(-1) as any});assert.deepEqual(await readBeerImageBytes(db,doc),valid.bytes,'Original image bytes and transparency are preserved');
 const labelBefore=await readStore('admin'),labelPayload={type:'beerLabel',revision:labelBefore.revision,payload:{beerId:beer.id,imageUrl:image.imageUrl}};
 assert.equal((await store.POST(request('/api/store',labelPayload,staffCookie))).status,403);
 const labelKey=randomUUID();assert.equal((await store.POST(request('/api/store',labelPayload,managerCookie,labelKey))).status,200);assert.equal((await store.POST(request('/api/store',labelPayload,managerCookie,labelKey))).status,200);
 const labelAfter=await readStore('admin');assert.equal(labelAfter.state.beers[0].catalog?.['6'],image.imageUrl);assert.equal(labelAfter.state.beers[0].catalog?.['7'],labelBefore.state.beers[0].catalog?.['7']);assert.deepEqual(labelAfter.state.kegs,labelBefore.state.kegs);assert.deepEqual(labelAfter.state.sessions,labelBefore.state.sessions);assert.equal(labelAfter.revision,labelBefore.revision+1);
 // Multiple worksheet rows collapse to the same current master identity.
 // Historical worksheet copies are retained, but never override a blank or
 // changed master. Explicitly save the shared English fact through the core API.
 const sharedMaster=labelAfter.state.beers.find(item=>item.id===beer.id)!;
 const savedMaster=await store.POST(request('/api/store',{type:'beerSave',revision:labelAfter.revision,payload:{...sharedMaster,imageUrl:undefined,catalog:{...sharedMaster.catalog,'5':'First saved source'}}},managerCookie));assert.equal(savedMaster.status,200,await savedMaster.clone().text());
 const catalog=await import('../app/api/catalog/route');
 const linkedValues=Array(30).fill('');linkedValues[0]=beer.name;linkedValues[5]='First saved source';
 await db.collection('catalog_research').insertMany([{_id:'a-copy-source' as any,id:'a-copy-source',version:1,beerId:beer.id,values:linkedValues},{_id:'z-copy-source' as any,id:'z-copy-source',version:1,beerId:beer.id,values:linkedValues.map((value,index)=>index===5?'Other saved source':value)}]);
 const linkedPage=await (await catalog.GET(new Request(base+'/api/catalog',{headers:{Cookie:cookie}}))).json(),currentBeer=(await readStore('admin')).state.beers.find(b=>b.id===beer.id)!;
 assert.equal(linkedPage.rows.find((row:any)=>row.id==='z-copy-source').values[5],'First saved source');assert.equal((await db.collection('catalog_research').findOne({_id:'z-copy-source' as any}))!.values[5],'Other saved source','Shared projection preserves historical row storage');
 const merged=posterBeerOptions([currentBeer],linkedPage.rows.filter((row:any)=>row.beerId===beer.id));assert.equal(merged.length,1);assert.equal(merged[0].id,'beer:'+beer.id);assert.equal(merged[0].english,'First saved source');
 globalThis.fetch=async(_input,options)=>{const body=JSON.parse(String(options?.body)),facts=JSON.parse(body.messages[1].content).savedFacts;assert.equal(facts.english,'First saved source');return model();};
 const mergedInput=makeCopyRequest(briefFromBeer(merged[0]),template),mergedResponse=await copy.POST(request('/api/posters/copy',{templateId:template.id,brief:mergedInput.brief,requestKey:mergedInput.key,previous:[]},cookie));assert.equal(mergedResponse.status,200,await mergedResponse.clone().text());
 const legacyOption={...posterBeerOptions([currentBeer],linkedPage.rows.filter((row:any)=>row.id==='z-copy-source'))[0],id:'row:z-copy-source'};
 globalThis.fetch=async(_input,options)=>{const body=JSON.parse(String(options?.body)),facts=JSON.parse(body.messages[1].content).savedFacts;assert.equal(facts.english,'First saved source');return model();};
 const legacyInput=makeCopyRequest(briefFromBeer(legacyOption),template),legacyResponse=await copy.POST(request('/api/posters/copy',{templateId:template.id,brief:legacyInput.brief,requestKey:legacyInput.key,previous:[]},cookie));assert.equal(legacyResponse.status,200,await legacyResponse.clone().text());
 const staleLegacyInput=makeCopyRequest(briefFromBeer({...legacyOption,english:'Other saved source'}),template);assert.equal((await copy.POST(request('/api/posters/copy',{templateId:template.id,brief:staleLegacyInput.brief,requestKey:staleLegacyInput.key,previous:[]},cookie))).status,409,'A legacy row alias cannot adopt obsolete historical worksheet facts');
 // The new layout is accepted by the same permission, fact and model pipeline.
 const modern=currentPosterTemplates[0],modernInput=makeCopyRequest(briefFromBeer(merged[0]),modern),modernPayload={templateId:modern.id,brief:modernInput.brief,requestKey:modernInput.key,previous:[]};
 const content=JSON.stringify({candidates:copies.map(copy=>({copy}))});
 globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:[{type:'text',text:content}]}}]});
 assert.equal((await copy.POST(request('/api/posters/copy',modernPayload,cookie))).status,200,'New layout supports complete typed text model responses');
 const beforeMalformed=await readStore('admin');
 for(const [finish_reason,value,reasonCode] of [['length',content,'truncated'],['stop','  ','empty'],['stop','{bad json','format']] as const){
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason,message:{content:value}}]});
  const malformed=await copy.POST(request('/api/posters/copy',modernPayload,cookie)),body=await malformed.json();assert.equal(malformed.status,502);assert.equal(body.reasonCode,reasonCode);assert.match(body.message,/当前海报已保留/);
 }
 assert.deepEqual(await readStore('admin'),beforeMalformed,'Malformed model content never changes saved facts, stock or revision');
 console.log('PASS: merged beer identities and older row-based browser aliases use the same saved master facts; obsolete row copies remain stored and cannot override the current master.');
 console.log('PASS: poster API authentication/origin, server-owned facts, 3 options, idempotent retry, concurrency, sanitized failure, staff design, no business writes; 800px label gate/original bytes and admin CAS/idempotent logo save without body/stock changes.');
}finally{globalThis.fetch=originalFetch;for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}await db.dropDatabase();await(await getClient()).close();}
