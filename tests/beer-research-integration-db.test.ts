import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Collection} from 'mongodb';
import sharp from 'sharp';
const uri=process.env.MONGODB_URI;
assert(uri&&['127.0.0.1','localhost','[::1]'].includes(new URL(uri).hostname),'An explicitly isolated loopback replica set is required');
process.env.MONGODB_DB='taproom_research_integration_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const db=await getDb();await createIndexes(db);
const auth=await import('../app/api/auth/route'),store=await import('../app/api/store/route');
const savedSearch=await import('../app/api/catalog/search/drafts/route'),decision=await import('../app/api/catalog/search/decision/route');
const imageImport=await import('../app/api/beer-images/import/route');
const {actor}=await import('../lib/auth');
const {readStore}=await import('../db/store');
const {preparationBeerForm,preparationBeerSave}=await import('../lib/preparation-beer');
const {searchDraftId}=await import('../lib/catalog-search-draft-db');
const {researchMatchScope}=await import('../lib/catalog-match-db');
const {librarySignature}=await import('../lib/catalog-library');
const {readScopedSavedSearch}=await import('../lib/catalog-saved-search-db');
const {readBeerImageBytes}=await import('../lib/beer-image-db');
const {cookieName:managerCookieName,createSession:createManagerSession,passwordHash:managerPasswordHash}=await import('../lib/auth');
const base='http://127.0.0.1:3000';let cookie='';
const originalFetch=globalThis.fetch;
const request=(path:string,payload?:unknown,key=randomUUID())=>new Request(base+path,{method:payload===undefined?'GET':'POST',headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':key},...(payload===undefined?{}:{body:JSON.stringify(payload)})});
try{
 const setup=await auth.POST(request('/api/auth',{action:'setup',username:'synthetic-research-admin',password:randomUUID()+'A1'}));assert.equal(setup.status,200);
 await db.collection('users').insertOne({_id:'catalog-manager' as any,username:'catalog-manager',role:'staff',templateId:'manager',passwordHash:managerPasswordHash(randomUUID()),passwordVersion:0});
cookie=managerCookieName+'='+await createManagerSession('catalog-manager');
 const user=(await actor(request('/api/store')))!;
 const initial=await readStore(user.id),beer=initial.state.beers[0];
 const payload={type:'beerSave',revision:initial.revision,payload:preparationBeerSave(beer,{...preparationBeerForm(beer),abv:'5.2',ibu:'70'})},operation=randomUUID();
 const save=await store.POST(request('/api/store',payload,operation));assert.equal(save.status,200,await save.clone().text());
 assert.equal((await store.POST(request('/api/store',payload,operation))).status,200);
 const after=await readStore(user.id),shared=after.state.beers[0];assert.equal(shared.ibu,'70');assert.deepEqual(after.state.kegs,initial.state.kegs);assert.deepEqual(after.state.purchases,initial.state.purchases);assert.deepEqual(after.state.sessions,initial.state.sessions);
 const query={name:shared.name},draftId=searchDraftId(user.id,'synthetic-history'),source='https://www.jiuhuar.com/craftbeer/synthetic.html';
 const outcome={status:'待核对',values:[shared.name,...Array(29).fill('')],sources:[{url:source,label:'Synthetic source'}],candidates:[],mode:'searchpro',identity:{name:shared.name,brewery:shared.brewery},review:{testedAt:new Date().toISOString(),identity:'matched',warning:'',evidence:[]},mediaCandidates:[{field:6,url:'http://127.0.0.1/not-public',sourceUrl:source,label:'Synthetic unsafe candidate',kind:'label',status:'needs_review'}],searchPro:{pages:[{url:source,label:shared.brewery+' '+shared.name,snippet:shared.brewery+' '+shared.name+' 苦度(IBU): 70',images:[]}]}};
 const createdAt=new Date(),matchScope=researchMatchScope(query,user.permissions,await librarySignature(db),shared);
 await db.collection('catalog_search_drafts').insertOne({_id:draftId as any,name:query.name,createdBy:user.id,permissionScope:JSON.stringify(user.permissions),createdAt,matchQuery:query,matchBeerId:shared.id,matchScope,outcome});
 const read=await savedSearch.GET(request('/api/catalog/search/drafts?id='+draftId));assert.equal(read.status,200,await read.clone().text());
 const data=await read.json();assert.equal(data.outcome.ibuEvidence[0].value,'70');assert.equal((await db.collection('catalog_search_drafts').findOne({_id:draftId as any}))!.outcome.ibuEvidence,undefined);
 assert.equal((await readScopedSavedSearch(db,draftId,user)).summary.id,draftId);
 await assert.rejects(readScopedSavedSearch(db,draftId,{...user,id:'another-user'}));
 await assert.rejects(readScopedSavedSearch(db,draftId,{...user,permissions:[]}));
 const feedback={event:'adopted',savedDraftId:draftId,resultId:'online',field:'ibu',value:'70'},feedbackKey=randomUUID();
 const adoption=await decision.POST(request('/api/catalog/search/decision',feedback,feedbackKey));assert.equal(adoption.status,200,await adoption.clone().text());assert.equal((await decision.POST(request('/api/catalog/search/decision',feedback,feedbackKey))).status,200);
 assert.equal(await db.collection('permission_audit').countDocuments({action:'catalog.search-feedback','changes.operationKey':feedbackKey}),1);
 const rejected=await imageImport.POST(request('/api/beer-images/import',{rowId:'online',savedDraftId:draftId,url:outcome.mediaCandidates[0].url,field:6}));assert.equal(rejected.status,400,'A saved result must not bypass the existing public-image fetch boundary');assert.equal(await db.collection('beer_images').countDocuments({}),0);
 const mixed=await imageImport.POST(request('/api/beer-images/import',{rowId:'online',savedDraftId:draftId,searchDraftKey:'conflicting-live-key',url:outcome.mediaCandidates[0].url,field:6}));assert.equal(mixed.status,400);

 // Use the real allowed-CDN reader and GridFS pipeline, replacing only its public
 // HTTP response with generated pixels. No request can leave this process.
 const imageUrl='https://file1.jiuhuar.com/synthetic-research-photo.png';
 const imageBytes=await sharp({create:{width:960,height:900,channels:3,background:'#286244'}}).png().toBuffer();
 const imageCandidate={field:7,url:imageUrl,sourceUrl:source,label:shared.name+' synthetic product photo',kind:'product-photo',status:'needs_review',productScoped:true,manualConfirmation:true};
 await db.collection('catalog_search_drafts').updateOne({_id:draftId as any},{$push:{'outcome.mediaCandidates':imageCandidate}});
 const storedBeforeImport=(await db.collection('catalog_search_drafts').findOne({_id:draftId as any}))!;
 const businessBeforeImport=await readStore(user.id);
 let mockedImageReads=0;
 globalThis.fetch=async(input)=>{assert.equal(String(input),imageUrl,'Only the explicitly synthetic CDN image may be requested');mockedImageReads++;return new Response(imageBytes,{headers:{'Content-Type':'image/png'}});};
 const imported=await imageImport.POST(request('/api/beer-images/import',{rowId:'online',savedDraftId:draftId,url:imageUrl,field:7}));assert.equal(imported.status,200,await imported.clone().text());
 const importedImage=await imported.json(),imageId=importedImage.imageUrl.split('/').at(-1);
 const metadata=(await db.collection('beer_images').findOne({_id:imageId as any}))!;
 assert(metadata.fileId,'A successful saved-result import must publish GridFS metadata');
 assert.equal(metadata.createdBy,user.id);assert.equal(metadata.sourceUrl,imageUrl);assert.equal(metadata.sourcePage,source);assert.equal(metadata.mime,'image/png');assert.equal(metadata.width,960);assert.equal(metadata.height,900);
 assert.equal(importedImage.size,imageBytes.length);assert.deepEqual(await readBeerImageBytes(db,metadata),imageBytes);
 assert.equal(await db.collection('beer_image_files.files').countDocuments({_id:metadata.fileId}),1);assert((await db.collection('beer_image_files.chunks').countDocuments({files_id:metadata.fileId}))>0);
 assert.deepEqual((await db.collection('catalog_search_drafts').findOne({_id:draftId as any}))!.outcome,storedBeforeImport.outcome,'Importing a candidate must not rewrite the retained search result');
 assert.deepEqual(await readStore(user.id),businessBeforeImport,'Image import does not adopt a shared field or change inventory');

 // Change an unrelated permission after beforePublish has finished, at the first
 // transactional authorization read. The needed image/read permissions remain.
 // The authorization fence may retry the transaction; its fresh identity must
 // still reject the changed full scope and remove staged GridFS bytes.
 const imageCountBeforeRace=await db.collection('beer_images').countDocuments({}),fileCountBeforeRace=await db.collection('beer_image_files.files').countDocuments({}),chunkCountBeforeRace=await db.collection('beer_image_files.chunks').countDocuments({});
 const originalFindOne=Collection.prototype.findOne;let changedScope=false;
 try{
  (Collection.prototype as any).findOne=async function(...args:any[]){
   const result=await (originalFindOne as any).apply(this,args);
   if(!changedScope&&this.collectionName==='auth_sessions'&&args[1]?.session){changedScope=true;await db.collection('users').updateOne({_id:user.id as any},{$set:{deny:['search.web']}});}
   return result;
  };
  const raced=await imageImport.POST(request('/api/beer-images/import',{rowId:'online',savedDraftId:draftId,url:imageUrl,field:7}));
  assert(changedScope,'Exercise a scope change inside transactional authorization, after the download and pre-publication checks');
  assert.equal(raced.status,403,await raced.clone().text());
  const changedUser=await actor(request('/api/store'));assert(changedUser);assert(!changedUser.permissions.includes('search.web'));
  assert((['beer.image','catalog.view','catalog.edit','files.read'] as const).every(permission=>changedUser.permissions.includes(permission)),'The rejection is due to full-scope drift, not a missing required image/read permission');
 }finally{Collection.prototype.findOne=originalFindOne;await db.collection('users').updateOne({_id:user.id as any},{$unset:{deny:''}});}
 assert.equal(await db.collection('beer_images').countDocuments({}),imageCountBeforeRace);assert.equal(await db.collection('beer_image_files.files').countDocuments({}),fileCountBeforeRace);assert.equal(await db.collection('beer_image_files.chunks').countDocuments({}),chunkCountBeforeRace);
 assert.equal(mockedImageReads,2,'Success and the rejected race each read exactly the synthetic response');
 assert.deepEqual(await readStore(user.id),businessBeforeImport);
 globalThis.fetch=originalFetch;

 await db.collection('catalog_research').insertOne({_id:'synthetic-other-row' as any,values:Array(30).fill(''),mediaCandidates:outcome.mediaCandidates});
 await db.collection('catalog_search_drafts').updateOne({_id:draftId as any},{$unset:{'outcome.mediaCandidates':''}});
 const unrelated=await imageImport.POST(request('/api/beer-images/import',{rowId:'synthetic-other-row',savedDraftId:draftId,url:outcome.mediaCandidates[0].url,field:6}));assert.equal(unrelated.status,400);assert.match((await unrelated.json()).message,/请使用本行已检索/,'A saved draft without images must not borrow another row\'s candidate');
 await db.collection('catalog_search_drafts').updateOne({_id:draftId as any},{$set:{createdAt:new Date(Date.now()-8*24*60*60*1000)}});
 assert.equal((await savedSearch.GET(request('/api/catalog/search/drafts?id='+draftId))).status,409);
 await db.collection('catalog_search_drafts').updateOne({_id:draftId as any},{$set:{createdAt}});
 await db.collection('beers').updateOne({_id:shared.id as any},{$set:{name:'Changed source identity'}});
 assert.equal((await savedSearch.GET(request('/api/catalog/search/drafts?id='+draftId))).status,409);
 const anonymous=request('/api/catalog/search/drafts?id='+draftId);anonymous.headers.delete('Cookie');assert.equal((await savedSearch.GET(anonymous)).status,401);
 const final=await readStore(user.id);assert.deepEqual(final.state.kegs,initial.state.kegs);assert.deepEqual(final.state.purchases,initial.state.purchases);assert.deepEqual(final.state.sessions,initial.state.sessions);
 console.log('PASS: isolated DB IBU save/replay, old-result extraction/read without mutation, saved-ID feedback replay, scoped saved-image import with original bytes/metadata/GridFS, transactional permission-race cleanup, ownership/permission/age/source guards, SSRF refusal and unchanged inventory.');
}finally{globalThis.fetch=originalFetch;await db.dropDatabase();await (await getClient()).close();}
