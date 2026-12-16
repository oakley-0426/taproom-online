import './mock-publisher-transport.mjs';
import {allPermissions} from '../lib/permissions';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
process.env.MONGODB_DB='taproom_catalog_editor_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const db=await getDb();await createIndexes(db);
const auth=await import('../app/api/auth/route'),api=await import('../app/api/catalog/route');
const {readStore}=await import('../db/store'),{createSession}=await import('../lib/auth');
const base='http://127.0.0.1:3000';
const request=(payload:any,cookie='',key=randomUUID(),origin=base)=>new Request(base+'/api/catalog',{method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(payload)});
try{
 const setup=await auth.POST(new Request(base+'/api/auth',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({action:'setup',username:'editor-test',password:randomUUID()+'A1'})}));assert.equal(setup.status,200);
 await db.collection('users').updateOne({_id:'admin' as any},{$set:{accountType:'developer'}});
 const cookie=setup.headers.get('set-cookie')!.split(';')[0],option={action:'classification',kind:'origin',name:'德国',base:'欧洲'};
 assert.equal((await api.POST(request(option))).status,401);
 assert.equal((await api.POST(request(option,cookie,randomUUID(),'http://foreign.invalid'))).status,403);
 await db.collection('users').insertOne({_id:'staff-editor' as any,username:'staff-editor',role:'staff',passwordVersion:0});const staff=await createSession('staff-editor');
 assert.equal((await api.POST(request(option,'taproom_session='+staff))).status,403);
 assert.equal((await api.POST(request({...option,base:'自由填写'},cookie))).status,400);
 assert.equal(await db.collection('catalog_options').countDocuments(),0);
 assert.equal((await api.POST(request({action:'classification',kind:'origin',name:'欧洲'},cookie))).status,200);
 assert.equal((await api.POST(request(option,cookie))).status,200);
 assert.equal((await api.POST(request(option,cookie))).status,200);
 assert.equal((await api.POST(request({...option,base:'美洲'},cookie))).status,409);
 assert.equal((await api.POST(request({action:'classification',kind:'style',name:'柏林酸小麦',base:'酸啤'},cookie))).status,200);
 assert.equal((await api.POST(request({action:'classification',kind:'brewery',name:'试酿酒厂'},cookie))).status,200);
 assert.equal(await db.collection('catalog_options').countDocuments(),4);
 const initial=await readStore('admin'),values=Array(30).fill('');values[0]='测试酸小麦';values[1]='5.5';values[4]='欧洲';
 const payload={id:randomUUID(),version:0,revision:initial.revision,values,beerId:'',supplierId:'',cupId:'',quantity:2,createBeer:true,details:{brewery:'试酿酒厂',style:'酸啤',styleLabel:'柏林酸小麦',origin:'欧洲',originLabel:'德国'}};
 assert.equal((await api.POST(request({...payload,values:values.map((v,i)=>i===0?' ':v)},cookie))).status,400);
 assert.equal((await api.POST(request({...payload,details:{...payload.details,brewery:''}},cookie))).status,400);
 assert.equal((await api.POST(request({...payload,details:{...payload.details,originLabel:'法国'}},cookie))).status,400);
 assert.equal((await api.POST(request({...payload,details:{...payload.details,style:'世涛'}},cookie))).status,400);
 const key=randomUUID(),saved=await api.POST(request(payload,cookie,key));assert.equal(saved.status,200,await saved.clone().text());const result=await saved.json();
 assert.equal((await api.POST(request(payload,cookie,key))).status,200);
 const after=await readStore('admin'),beer=after.state.beers.find(b=>b.id===result.beerId)!;
 assert.equal(after.state.beers.length,initial.state.beers.length+1);assert.equal(beer.name,values[0]);assert.equal(beer.style,'酸啤');assert.equal(beer.styleLabel,'柏林酸小麦');assert.equal(beer.origin,'欧洲');assert.equal(beer.originLabel,'德国');
 assert.deepEqual(after.state.kegs,initial.state.kegs);assert.deepEqual(after.state.sessions,initial.state.sessions);assert.deepEqual(after.state.beers.slice(0,4),initial.state.beers);
 const get=async()=>await (await api.GET(new Request(base+'/api/catalog',{headers:{Cookie:cookie}}))).json();
 const page=await get(),row=page.rows.find((r:any)=>r.id===payload.id);assert.equal(row.originLabel,'德国');assert.equal(row.styleLabel,'柏林酸小麦');assert.equal(row.values[4],'欧洲');assert.equal(row.values[28],'0');assert.equal(row.quantity,2);assert.equal(page.classifications.length,4);
 // Older callers that omit optional display names retain them while the base classifications remain the same.
 const update={...payload,beerId:beer.id,createBeer:false,revision:page.revision,version:row.version,values:row.values,details:{brewery:beer.brewery,style:beer.style,origin:beer.origin}};
 const changed=await api.POST(request(update,cookie));assert.equal(changed.status,200,await changed.clone().text());
 const retained=(await readStore('admin')).state.beers.find(b=>b.id===beer.id)!;assert.equal(retained.styleLabel,beer.styleLabel);assert.equal(retained.originLabel,beer.originLabel);
 const supplier=await (await api.POST(request({action:'supplier',name:'测试供应商'},cookie))).json(),cup=await (await api.POST(request({action:'cup',name:'试饮杯'},cookie))).json();
 assert.equal((await api.POST(request({action:'option',field:14,name:'20L桶装'},cookie))).status,200);
 const latest=await get(),latestRow=latest.rows.find((r:any)=>r.id===payload.id),latestValues=[...latestRow.values];latestValues[9]=supplier.name;latestValues[10]=cup.name;latestValues[14]='20L桶装';
 const withReferences=await api.POST(request({...update,revision:latest.revision,version:latestRow.version,values:latestValues,supplierId:supplier.id,cupId:cup.id},cookie));assert.equal(withReferences.status,200,await withReferences.clone().text());
 const final=await get(),finalRow=final.rows.find((r:any)=>r.id===payload.id);assert.equal(finalRow.values[14],'20L桶装');assert.equal(finalRow.supplierId,supplier.id);assert.equal(finalRow.cupId,cup.id);assert.equal(finalRow.beerId,beer.id);
 const supplierBefore=await db.collection('suppliers').findOne({_id:supplier.id as any});
 assert(supplierBefore!.beerIds.includes(beer.id));
 await db.collection('suppliers').updateOne({_id:supplier.id as any},{$set:{status:'inactive'},$inc:{version:1}});
 const historicalValues=[...finalRow.values];historicalValues[27]='原供应商停用后，补充无关备注';
 const historicalPayload={...update,revision:final.revision,version:finalRow.version,values:historicalValues,supplierId:supplier.id,cupId:cup.id};
 const historical=await api.POST(request(historicalPayload,cookie));assert.equal(historical.status,200,await historical.clone().text());
 assert.equal((await db.collection('catalog_research').findOne({_id:payload.id as any}))!.values[27],historicalValues[27]);
 const inactiveAfter=await db.collection('suppliers').findOne({_id:supplier.id as any});assert.equal(inactiveAfter!.version,supplierBefore!.version+1);assert.deepEqual(inactiveAfter!.beerIds,supplierBefore!.beerIds);
 const inactivePage=await get(),inactiveRow=inactivePage.rows.find((r:any)=>r.id===payload.id);
 const newValues=Array(30).fill('');newValues[0]='新的资料行';
 assert.equal((await api.POST(request({id:randomUUID(),revision:inactivePage.revision,version:0,values:newValues,supplierId:supplier.id},cookie))).status,400,'An inactive historical supplier cannot be newly selected');
 assert.equal((await api.POST(request({...historicalPayload,revision:inactivePage.revision,version:inactiveRow.version,values:inactiveRow.values,cupId:'missing-cup'},cookie))).status,400);
 const secondSupplier=await (await api.POST(request({action:'supplier',name:'第二供应商'},cookie))).json();
 const switched=await api.POST(request({...historicalPayload,revision:inactivePage.revision,version:inactiveRow.version,values:inactiveRow.values,supplierId:secondSupplier.id},cookie));assert.equal(switched.status,200,await switched.clone().text());
 assert.deepEqual((await db.collection('suppliers').findOne({_id:supplier.id as any}))!.beerIds,supplierBefore!.beerIds,'Selecting another supplier retains the original supply capability');
 const switchedPage=await get(),switchedRow=switchedPage.rows.find((r:any)=>r.id===payload.id),secondBefore=await db.collection('suppliers').findOne({_id:secondSupplier.id as any});
 const repeatedReference=await api.POST(request({...historicalPayload,revision:switchedPage.revision,version:switchedRow.version,values:switchedRow.values,supplierId:secondSupplier.id},cookie));assert.equal(repeatedReference.status,200,await repeatedReference.clone().text());
 assert.equal((await db.collection('suppliers').findOne({_id:secondSupplier.id as any}))!.version,secondBefore!.version,'Unrelated row saves do not bump an unchanged supplier version');
 console.log('PASS: inactive supplier references survive unrelated edits, new inactive selections and broken cups are rejected, supply capabilities survive row changes, independent versions only change with capabilities.');
 // Single-card confirmation uses server-owned candidates, preserves the other fields,
 // supports conflict choices and same-value audit, and keeps stock unchanged.
 const {searchDraftId}=await import('../lib/catalog-search-draft-db');
 const draftKey=randomUUID(),confirmId=randomUUID(),confirmName='Electric Limbs',source='https://brewery.example/electric';
 const candidateValues=Array(30).fill('');candidateValues[0]=confirmName;candidateValues[1]='6.7';candidateValues[2]='资料介绍';candidateValues[5]='Electric Limbs';
 const evidence=[{field:1,value:'6.7',url:source,quote:'6.7% ABV',state:'conflict'},{field:1,value:'6.5',url:source,quote:'6.5% ABV',state:'conflict'},{field:2,value:'资料介绍',url:source,quote:'Product description',state:'rejected'},{field:5,value:'Electric Limbs',url:source,quote:'Electric Limbs',state:'needs_review'}];
 await db.collection('catalog_search_drafts').insertOne({_id:searchDraftId('admin',draftKey) as any,name:confirmName,createdBy:'admin',createdAt:new Date(),permissionScope:JSON.stringify(allPermissions),outcome:{values:candidateValues,sources:[{url:source,label:'官网'}],review:{identity:'matched',evidence},mediaCandidates:[]}});
 const beforeConfirm=await readStore('admin');
 const confirmPayload={id:confirmId,version:0,revision:beforeConfirm.revision,values:[...candidateValues],createBeer:false,beerId:'',supplierId:'',cupId:'',searchDraftKey:draftKey,confirmResearchKey:'field:0'};
 const confirmationKey=randomUUID(),confirmation=await api.POST(request(confirmPayload,cookie,confirmationKey));assert.equal(confirmation.status,200,await confirmation.clone().text());
 assert.equal((await api.POST(request(confirmPayload,cookie,confirmationKey))).status,200);
 const firstConfirm=await db.collection('catalog_research').findOne({_id:confirmId as any});assert.equal(firstConfirm!.values[1],'6.7');assert.equal(firstConfirm!.values[2],'');assert.equal(firstConfirm!.values[5],'');assert.equal(firstConfirm!.review.applied[0].manual,true);
 assert.equal((await api.POST(request({...confirmPayload,confirmResearchKey:'field:1'},cookie))).status,409);
 let confirmState=await readStore('admin');
 const replacement=await api.POST(request({...confirmPayload,searchDraftKey:undefined,version:firstConfirm!.version,revision:confirmState.revision,values:firstConfirm!.values,confirmResearchKey:'field:1'},cookie));assert.equal(replacement.status,200,await replacement.clone().text());
 const secondConfirm=await db.collection('catalog_research').findOne({_id:confirmId as any});assert.equal(secondConfirm!.values[1],'6.5');assert.equal(secondConfirm!.review.evidence[0].state,'conflict');assert.equal(secondConfirm!.review.applied.length,2);
 confirmState=await readStore('admin');
 const same=await api.POST(request({...confirmPayload,searchDraftKey:undefined,version:secondConfirm!.version,revision:confirmState.revision,values:secondConfirm!.values,confirmResearchKey:'field:1'},cookie));assert.equal(same.status,200,await same.clone().text());
 const sameRow=await db.collection('catalog_research').findOne({_id:confirmId as any});assert.equal(sameRow!.review.applied.at(-1).action,'confirmed');
 assert.equal((await api.POST(request({...confirmPayload,searchDraftKey:undefined,version:sameRow!.version,revision:(await readStore('admin')).revision,values:sameRow!.values,confirmResearchKey:'field:99'},cookie))).status,400);
 // Missing provenance and unverified identity still require a deliberate single-card action.
 await db.collection('catalog_research').updateOne({_id:confirmId as any},{$set:{'review.identity':'missing'},$push:{'review.evidence':{field:2,value:'人工确认无引用的介绍',url:'',quote:'',state:'rejected'}}} as any);
 const noSource=await api.POST(request({...confirmPayload,searchDraftKey:undefined,version:sameRow!.version,revision:(await readStore('admin')).revision,values:sameRow!.values,confirmResearchKey:'field:4'},cookie));assert.equal(noSource.status,200,await noSource.clone().text());
 const noSourceRow=await db.collection('catalog_research').findOne({_id:confirmId as any});assert.equal(noSourceRow!.values[2],'人工确认无引用的介绍');assert.equal(noSourceRow!.review.applied.at(-1).sourceUrl,'');assert.equal(noSourceRow!.review.applied.at(-1).manual,true);assert.equal(noSourceRow!.review.identity,'missing');assert.equal(noSourceRow!.review.evidence.at(-1).state,'rejected');
 const legacyId=randomUUID(),legacyValues=Array(30).fill('');legacyValues[0]='Legacy Candidate';legacyValues[2]='服务端已有介绍';
 await db.collection('catalog_research').insertOne({_id:legacyId as any,version:0,values:legacyValues,review:{identity:'missing',evidence:[]}});
 const legacyPage=await get(),legacyRow=legacyPage.rows.find((r:any)=>r.id===legacyId);
 const legacyConfirm=await api.POST(request({...confirmPayload,id:legacyId,searchDraftKey:undefined,version:0,revision:legacyPage.revision,values:legacyRow.values.map((v:string,i:number)=>i===2?'客户端伪造的介绍':v),confirmResearchKey:'field:0'},cookie));assert.equal(legacyConfirm.status,200,await legacyConfirm.clone().text());
 const savedLegacy=await db.collection('catalog_research').findOne({_id:legacyId as any});assert.equal(savedLegacy!.values[2],'服务端已有介绍');assert.equal(savedLegacy!.review.applied[0].reviewState,'unverified_saved');assert.equal(savedLegacy!.review.applied[0].manual,true);assert.deepEqual(savedLegacy!.review.evidence,[]);
 const afterConfirm=await readStore('admin');assert.deepEqual(afterConfirm.state.beers,beforeConfirm.state.beers);assert.deepEqual(afterConfirm.state.kegs,beforeConfirm.state.kegs);assert.deepEqual(afterConfirm.state.sessions,beforeConfirm.state.sessions);

 // A permitted product image can be manually assigned a use. A known mismatch or brewery logo cannot.
 const sharp=(await import('sharp')).default,{readBeerImageBytes}=await import('../lib/beer-image-db');
 const picture=await sharp({create:{width:1800,height:1400,channels:4,background:{r:120,g:60,b:20,alpha:0.5}}}).png().toBuffer();
 const remote='https://static.wixstatic.com/media/electric-limbs.png',sourcePage='https://www.leftfieldbeer.co.uk/product-page/electric-limbs',imageDraft=randomUUID(),imageId=randomUUID();
 await db.collection('catalog_search_drafts').insertOne({_id:searchDraftId('admin',imageDraft) as any,name:confirmName,createdBy:'admin',createdAt:new Date(),permissionScope:JSON.stringify(allPermissions),outcome:{values:candidateValues,sources:[{url:sourcePage,label:'来源'}],review:{identity:'missing',evidence:[]},mediaCandidates:[{field:7,url:remote,sourceUrl:sourcePage,label:'Electric Limbs product image',kind:'product-photo',productScoped:true,vision:{status:'reviewed',identity:'uncertain',kind:'product-packaging'},status:'needs_review',manualConfirmation:true},{field:7,url:'https://public-source.example/second.png',sourceUrl:'https://public-source.example/beer',label:'外部原图',kind:'product-photo',status:'needs_review'}]}});
 const imagePayload={...confirmPayload,id:imageId,revision:(await readStore('admin')).revision,searchDraftKey:imageDraft,confirmResearchKey:'image:0:6'};
 const originalFetch=globalThis.fetch;let downloads=0;
 try{
  globalThis.fetch=async(input)=>{assert.equal(String(input),remote);downloads++;return new Response(picture,{headers:{'Content-Type':'image/png'}});};
  assert.equal((await api.POST(request(imagePayload,'taproom_session='+staff))).status,403);
  const candidateDoc=await db.collection('catalog_search_drafts').findOne({_id:searchDraftId('admin',imageDraft) as any});
  for(const vision of [{status:'reviewed',identity:'mismatch',kind:'product-packaging'},{status:'reviewed',identity:'matched',kind:'brewery-logo'}]){
   const blockedDraft=randomUUID(),clue={...candidateDoc!.outcome.mediaCandidates[0],vision};
   await db.collection('catalog_search_drafts').insertOne({...candidateDoc!,_id:searchDraftId('admin',blockedDraft) as any,outcome:{...candidateDoc!.outcome,mediaCandidates:[clue]}});
   const refused=await api.POST(request({...imagePayload,searchDraftKey:blockedDraft},cookie));
   assert.equal(refused.status,400);assert.equal(downloads,0,'A mismatched image must not be downloaded');
  }
  const imageKey=randomUUID(),imageSave=await api.POST(request(imagePayload,cookie,imageKey));assert.equal(imageSave.status,200,await imageSave.clone().text());
  assert.equal((await api.POST(request(imagePayload,cookie,imageKey))).status,200);assert.equal(downloads,1);
  let imageRow=await db.collection('catalog_research').findOne({_id:imageId as any});assert(imageRow!.values[6].startsWith('/api/beer-images/'));assert.equal(imageRow!.values[1],'');assert.equal(imageRow!.values[2],'');assert.equal(imageRow!.values[7],'');assert.equal(imageRow!.review.applied[0].sourceValue,remote);
  const file=await db.collection('beer_images').findOne({_id:imageRow!.values[6].split('/').at(-1) as any});assert.equal(file!.width,1800);assert.deepEqual(await readBeerImageBytes(db,file),picture);
  const nextImage=()=>({...imagePayload,version:imageRow!.version,revision:0,values:imageRow!.values,searchDraftKey:undefined});
  assert.equal((await api.POST(request({...nextImage(),revision:(await readStore('admin')).revision,confirmResearchKey:'image:99:6'},cookie))).status,400);
  const bodySave=await api.POST(request({...nextImage(),revision:(await readStore('admin')).revision,confirmResearchKey:'image:0:7'},cookie));assert.equal(bodySave.status,200,await bodySave.clone().text());
  imageRow=await db.collection('catalog_research').findOne({_id:imageId as any});assert(imageRow!.values[7].startsWith('/api/beer-images/'));assert.equal(imageRow!.review.applied.at(-1).field,7);
  const beforeExternal=structuredClone(imageRow),externalSave=await api.POST(request({...nextImage(),revision:(await readStore('admin')).revision,confirmResearchKey:'image:1:7'},cookie));assert.equal(externalSave.status,400,await externalSave.clone().text());
  imageRow=await db.collection('catalog_research').findOne({_id:imageId as any});assert.deepEqual(imageRow,beforeExternal,'Unsupported, non-product-scoped candidates preserve the current image, edits and version');assert.equal(downloads,2,'Unreviewed external origins are rejected without server fetching');
  const filesBefore=await db.collection('beer_image_files.files').countDocuments(),imagesBefore=await db.collection('beer_images').countDocuments();
  const invalidMaster=await api.POST(request({...nextImage(),revision:(await readStore('admin')).revision,confirmResearchKey:'image:0:7',createBeer:true,details:{brewery:'',style:'待分类',origin:'未知'}},cookie));assert.equal(invalidMaster.status,400);
  assert.equal(await db.collection('beer_image_files.files').countDocuments(),filesBefore,'Failed confirmation removes staged originals');assert.equal(await db.collection('beer_images').countDocuments(),imagesBefore);
  const referenceValues=Array(30).fill('');referenceValues[0]='手工图片关联';
  const referencePayload={id:randomUUID(),version:0,revision:(await readStore('admin')).revision,values:referenceValues};
  for(const field of [6,7,8]){
   const response=await api.POST(request({...referencePayload,values:referenceValues.map((v,i)=>i===field?'/api/beer-images/'+randomUUID():v)},cookie));assert.equal(response.status,400,'Manual local image references must exist for each image role');
  }
  const validValues=referenceValues.map((v,i)=>[6,7,8].includes(i)?imageRow!.values[6]:v);
  const validReference=await api.POST(request({...referencePayload,values:validValues},cookie));assert.equal(validReference.status,200,await validReference.clone().text());
  const referencedImage=await db.collection('beer_images').findOne({_id:imageRow!.values[6].split('/').at(-1) as any});
  await db.collection('beer_image_files.chunks').deleteOne({files_id:referencedImage!.fileId,n:0});
  const corruptReference=await api.POST(request({...referencePayload,id:randomUUID(),revision:(await readStore('admin')).revision,values:validValues},cookie));assert.equal(corruptReference.status,400,'A metadata/file record with a missing GridFS chunk cannot be linked');
  assert.equal(await db.collection('catalog_research').countDocuments({_id:referencePayload.id as any}),1);
  console.log('PASS: manual label/body/poster references check original existence and GridFS completeness before committing without paid dependencies.');
 }finally{globalThis.fetch=originalFetch;}
 const imageState=await readStore('admin');assert.deepEqual(imageState.state.beers,afterConfirm.state.beers);assert.deepEqual(imageState.state.kegs,afterConfirm.state.kegs);assert.deepEqual(imageState.state.sessions,afterConfirm.state.sessions);
 console.log('PASS: image direct confirmation, human field choice, model mismatch ignored, original bytes, external references, permissions, idempotency, candidate isolation and failed-file cleanup.');
 console.log('PASS: direct field confirmation, conflicts, saved candidates, isolated adoption, same-value audit, idempotency and stale-version rejection without stock changes.');
 console.log('PASS: editable catalog options protect permissions, reject invalid/conflicting classifications, persist labels with canonical slot rules, create without stock, retain stable IDs and preserve references.');
}finally{await db.dropDatabase();await (await getClient()).close();}
