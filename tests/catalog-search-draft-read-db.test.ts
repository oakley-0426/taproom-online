import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {Collection} from 'mongodb';

process.env.MONGODB_DB='taproom_catalog_draft_read_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const db=await getDb();await createIndexes(db,{deferSearchDraftTtl:true});
const auth=await import('../app/api/auth/route'),api=await import('../app/api/catalog/search/drafts/route');
const {actor,createSession,cookieName}=await import('../lib/auth');
const {researchMatchScope,researchCandidateFingerprint}=await import('../lib/catalog-match-db');
const {searchDraftId}=await import('../lib/catalog-search-draft-db'),{librarySignature}=await import('../lib/catalog-library');
const base='http://127.0.0.1:3000',originalFetch=globalThis.fetch;
let providerCalls=0;
globalThis.fetch=async()=>{providerCalls++;throw Error('Read-only draft API must not call a provider');};
const request=(parameters:Record<string,string>|string,cookie='')=>new Request(base+'/api/catalog/search/drafts?'+(typeof parameters==='string'?parameters:new URLSearchParams(parameters)),{headers:cookie?{Cookie:cookie}:{}});
const snapshot=async()=>{
 const result:Record<string,{count:number;sha256:string}>={};
 for(const {name} of await db.listCollections().toArray()){
  const rows=await db.collection(name).find().sort({_id:1}).toArray();
  result[name]={count:rows.length,sha256:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};
 }
 return result;
};
const body=async(response:Response,status=200)=>{assert.equal(response.status,status,await response.clone().text());assert.equal(response.headers.get('cache-control'),'no-store');return response.json();};
try{
 const setup=await auth.POST(new Request(base+'/api/auth',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({action:'setup',username:'synthetic-draft-reader',password:randomUUID()+'A1'})}));assert.equal(setup.status,200);
 await db.collection('users').insertOne({_id:'research-manager' as any,username:'research-manager',role:'staff',templateId:'manager'});
 const cookie='taproom_session='+await createSession('research-manager'),user=(await actor(new Request(base,{headers:{Cookie:cookie}})))!;
 const beer=await db.collection('beers').findOne({}),library=await librarySignature(db),name='Synthetic Alpine Windows Up IPA 20L';
 const values=Array(30).fill('');values[0]=name;values[5]='Windows Up IPA';
 const evidence=[{field:'beerEnglishName',value:'Windows Up IPA',url:'https://brewery.example/windows-up',quote:'Synthetic Alpine Windows Up IPA 20L'},{field:'breweryEnglishName',value:'Synthetic Alpine',url:'https://brewery.example/windows-up',quote:'Synthetic Alpine Windows Up IPA 20L'}];
 const candidate={key:'candidate:0',name:'Windows Up IPA',chineseName:'合成晴日',brewery:'Synthetic Alpine',version:'2026',specification:'20L',evidence:[],sources:[{url:'https://brewery.example/windows-up',label:'合成来源'}],nameEvidence:evidence,differences:[],decision:'pending',decisionVersion:0};
 const outcome={values,sources:candidate.sources,candidates:[],mode:'searchpro',status:'待核对',message:'合成缓存结果',nameEvidence:evidence,review:{nameEvidence:evidence,testedAt:new Date().toISOString(),identity:'ambiguous',warning:'版本待核对',evidence:[],approximateCandidates:[candidate]},internalSecret:'internal-secret-outcome'};
 const draft=async(key:string,options:any={})=>{
  const owner=options.createdBy||user.id,query=options.query||{name,hints:{english:'Windows Up IPA',breweryEnglish:'Synthetic Alpine'}},matchBeer=options.matchBeerId?beer:undefined;
  const document={_id:searchDraftId(owner,key) as any,name:query.name,createdBy:owner,createdAt:new Date(Date.now()-1000),permissionScope:JSON.stringify(user.permissions),matchQuery:query,matchBeerId:'',matchScope:researchMatchScope(query,user.permissions,library,matchBeer as any),outcome,hash:'internal-secret-request-hash',signature:'internal-secret-signature',originalKey:key,...options};
  await db.collection('catalog_search_drafts').insertOne(document);return document;
 };
 const selected=await draft('private-original-key-do-not-return');
 const old=await draft('expired-key',{createdAt:new Date(Date.now()-8*24*60*60*1000)});
 const future=await draft('future-key',{createdAt:new Date(Date.now()+24*60*60*1000)});
 const invalidScope=await draft('bad-scope',{matchScope:'wrong'});
 const foreign=await draft('foreign-key',{createdBy:'foreign-reader'});
 const master=await draft('master-key',{matchBeerId:beer!.id});
 // The read API must not repair a legacy row whose names were never persisted.
 await db.collection('catalog_research').insertOne({_id:'legacy-mixed-name' as any,id:'legacy-mixed-name',version:1,values,breweryEnglishName:'',review:{identity:'ambiguous',testedAt:'',warning:'',evidence:[]}});
 const scope=researchMatchScope(selected.matchQuery,user.permissions,library);
 await db.collection('permission_audit').insertOne({_id:randomUUID() as any,actorId:user.id,action:'catalog.match-decision',target:scope+':'+researchCandidateFingerprint(candidate as any),at:new Date(),changes:{decision:'matched',version:2}});

 const before=await snapshot();
 await body(await api.GET(request({name})),401);
 const invalidParameters:(Record<string,string>|string)[]=['',{name:''},{name:'x'.repeat(301)},{name:'bad\nname'},{id:'f'.repeat(63)},{id:'g'.repeat(64)},{name,id:selected._id},'name=a&name=b','id='+selected._id+'&extra=1'];
 for(const parameters of invalidParameters)await body(await api.GET(request(parameters,cookie)),400);
 const list=await body(await api.GET(request({name},cookie)));
 assert.equal(list.drafts.length,2);assert(list.drafts.every((item:any)=>[selected._id,master._id].includes(item.id)));
 for(const item of list.drafts){assert.deepEqual(Object.keys(item).sort(),['breweryEnglish','createdAt','english','id','identity','query']);assert.equal(item.query,name);assert.equal(item.identity,'ambiguous');assert.equal(item.english,'Windows Up IPA');assert.equal(item.breweryEnglish,'Synthetic Alpine');}
 assert.deepEqual((await body(await api.GET(request({name:name+' '},cookie)))).drafts,[],'Names are exact original queries, not a broad match');
 const detail=await body(await api.GET(request({id:selected._id},cookie)));
 assert.equal(detail.draft.id,selected._id);assert.equal(detail.outcome.nameEvidence.length,2);assert.equal(detail.outcome.review.approximateCandidates[0].decision,'matched');assert.equal(detail.outcome.review.approximateCandidates[0].decisionVersion,2);assert.equal(detail.outcome.review.identity,'ambiguous','Remembered candidate decisions never promote the whole identity');
 for(const forbidden of ['internal-secret','private-original-key-do-not-return','permissionScope','createdBy','matchScope','originalKey','authSessionId'])assert(!JSON.stringify(detail).includes(forbidden));
 for(const id of [foreign._id,old._id,future._id,invalidScope._id,'f'.repeat(64)])await body(await api.GET(request({id},cookie)),409);
 assert.equal(await db.collection('catalog_search_drafts').countDocuments({_id:old._id}),1,'GET does not remove expired records');
 assert.deepEqual(await snapshot(),before,'Successful and rejected reads write no row, audit, session, index or draft');

 await db.collection('users').insertOne({_id:'foreign-reader' as any,username:'synthetic-foreign-reader',role:'staff',templateId:'manager',passwordVersion:0,deny:['search.web']});
 const foreignCookie=cookieName+'='+await createSession('foreign-reader');
 await body(await api.GET(request({id:selected._id},foreignCookie)),409);
 assert.deepEqual((await body(await api.GET(request({name},foreignCookie)))).drafts,[],'A same-name draft cannot expose another user or a different permission scope');
 await db.collection('users').updateOne({_id:user.id as any},{$set:{deny:['files.read']}});await body(await api.GET(request({name},cookie)),403);await db.collection('users').updateOne({_id:user.id as any},{$unset:{deny:''}});
 await db.collection('users').updateOne({_id:user.id as any},{$set:{deny:['search.web']}});await body(await api.GET(request({id:selected._id},cookie)),409);assert.deepEqual((await body(await api.GET(request({name},cookie)))).drafts,[],'Any permission-scope change invalidates the saved result even when read permissions remain');await db.collection('users').updateOne({_id:user.id as any},{$unset:{deny:''}});

 await db.collection('catalog_files').insertOne({_id:'synthetic-library-change' as any,textStatus:'ready',indexedAt:new Date()});await body(await api.GET(request({id:selected._id},cookie)),409);assert.deepEqual((await body(await api.GET(request({name},cookie)))).drafts,[]);await db.collection('catalog_files').deleteOne({_id:'synthetic-library-change' as any});
 await db.collection('beers').updateOne({_id:beer!._id},{$set:{breweryEnglishName:'Changed Master Brewery'}});await body(await api.GET(request({id:master._id},cookie)),409);assert(!(await body(await api.GET(request({name},cookie)))).drafts.some((item:any)=>item.id===master._id));
 if(beer!.breweryEnglishName===undefined)await db.collection('beers').updateOne({_id:beer!._id},{$unset:{breweryEnglishName:''}});else await db.collection('beers').updateOne({_id:beer!._id},{$set:{breweryEnglishName:beer!.breweryEnglishName}});
 await db.collection('beers').deleteOne({_id:beer!._id});await body(await api.GET(request({id:master._id},cookie)),409);await db.collection('beers').insertOne(beer!);

 for(let i=0;i<12;i++)await draft('list-limit-'+i,{createdAt:new Date(Date.now()-(i+2)*1000),query:{name,hints:{english:'Variant '+i,breweryEnglish:'Synthetic Alpine'}}});
 const limited=await body(await api.GET(request({name},cookie)));assert.equal(limited.drafts.length,10);assert(limited.drafts.every((item:any,index:number)=>index===0||Date.parse(item.createdAt)<=Date.parse(limited.drafts[index-1].createdAt)));
 const originalFindOne=Collection.prototype.findOne;let revoked=false;
 try{
  (Collection.prototype as any).findOne=async function(...args:any[]){const result=await (originalFindOne as any).apply(this,args);if(!revoked&&this.collectionName==='catalog_search_drafts'&&args[0]?._id===selected._id){revoked=true;await db.collection('users').updateOne({_id:user.id as any},{$set:{deny:['files.read']}});}return result;};
  await body(await api.GET(request({id:selected._id},cookie)),403);assert(revoked,'The test revokes permission after the first actor and draft read');
 }finally{Collection.prototype.findOne=originalFindOne;await db.collection('users').updateOne({_id:user.id as any},{$unset:{deny:''}});}
 const originalFind=Collection.prototype.find;revoked=false;
 try{
  (Collection.prototype as any).find=function(...args:any[]){const cursor=(originalFind as any).apply(this,args);if(this.collectionName==='catalog_search_drafts'&&args[0]?.name===name){const next=cursor.next.bind(cursor);cursor.next=async()=>{const result=await next();if(result&&!revoked){revoked=true;await db.collection('users').updateOne({_id:user.id as any},{$set:{deny:['files.read']}});}return result;};}return cursor;};
  await body(await api.GET(request({name},cookie)),403);assert(revoked,'List delivery also checks fresh authorization after reading candidate summaries');
 }finally{Collection.prototype.find=originalFind;await db.collection('users').updateOne({_id:user.id as any},{$unset:{deny:''}});}
 const finalBefore=await snapshot();await body(await api.GET(request({id:selected._id},cookie)));await body(await api.GET(request({name},cookie)));assert.deepEqual(await snapshot(),finalBefore);assert.equal(providerCalls,0);
 console.log('PASS: private cached search list/detail, exact names, bounded summaries, remembered decisions, expiry/permissions/library/master fences and fresh authorization; no writes or provider calls.');
}finally{globalThis.fetch=originalFetch;await db.dropDatabase();await(await getClient()).close();}
