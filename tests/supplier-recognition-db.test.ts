import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import sharp from 'sharp';

const uri=process.env.MONGODB_URI;assert(uri,'Pass an isolated loopback replica-set URI');assert(['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname));
process.env.MONGODB_DB='taproom_supplier_recognition_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const auth=await import('../lib/supplier-auth');
const {createSupplierLibraryImportHandler}=await import('../lib/supplier-library-import');
const db=await getDb(),client=await getClient(),origin='http://localhost:3000';
let modelCalls=0,failSecond=true;
const handler=createSupplierLibraryImportHandler({analyzeProducts:async(rows,images)=>{
 modelCalls++;assert(!JSON.stringify(rows).includes('PRIVATE'));assert.equal(images.length,0);if(failSecond&&modelCalls===2)throw Error('SYNTHETIC_PROVIDER_CREDIT_FAILURE');
 return {candidates:rows.map(source=>({fields:{...source.fields,abv:source.fields.abv.replace('%',''),liters:'20'},sourceRows:[{sheet:source.sheet,row:source.row,id:source.id}],warnings:[],evidence:[],requiresReview:true})),ignored:[],model:'deepseek/deepseek-flash',rulesVersion:'synthetic'};
}});
const request=(cookie:string,input:any)=>new Request(origin+'/api/supplier/library/import',{method:'POST',headers:{Origin:origin,Host:'localhost:3000','Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(input)});
const upload=(cookie:string,text:string,extra:Record<string,string>={})=>handler(new Request(origin+'/api/supplier/library/import',{method:'POST',headers:{Origin:origin,Host:'localhost:3000','Content-Type':'application/octet-stream',Cookie:cookie,'X-Supplier-File-Name':encodeURIComponent('合成资料.csv'),...extra},body:text}));
async function json(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
const csv='酒款名称,酒精度,包装规格,联系人,单桶价格\n'+Array.from({length:13},(_,i)=>`合成酒款${i+1},5%,20升一次性桶,PRIVATE_CONTACT,999`).join('\n');
const cookies:Record<string,string>={};
try{
 await createIndexes(db);
 for(const [id,name]of[['a','合成供应商甲'],['b','合成供应商乙']]){
  await db.collection('suppliers').insertOne({_id:id as any,name,status:'active',version:1,beerIds:[]});
  await db.collection('supplier_accounts').insertOne({_id:id+'-member' as any,supplierId:id,realm:'supplier',loginName:id+'-member',loginKey:id+'-member',supplierRole:'admin',passwordHash:auth.hashSupplierPassword('Synthetic-Supplier123'),passwordVersion:1,version:1,disabled:false,mustChangePassword:false,createdAt:new Date(),createdBy:'test'});
  cookies[id]=auth.supplierCookieName+'='+await auth.createSupplierSession(db,id,1,undefined,id+'-member');
 }
 await json(await upload('',csv),401);
 await json(await upload(cookies.a,csv,{'Origin':'http://other.invalid'}),403);
 await json(await upload(cookies.a,csv,{'Content-Length':String(256*1024*1024+1)}),413);
 const prepared=await json(await upload(cookies.a,csv));assert(prepared.prepared);assert.equal(modelCalls,0,'local preparation never calls a model');assert.equal(prepared.fieldPreview.length,13);assert(!JSON.stringify(prepared.fieldPreview).includes('PRIVATE'));assert.equal(prepared.fieldPreview[0].fields.quotedPrice,'999.00');assert.equal(prepared.fieldPreview[0].fields.quoteCurrency,'CNY');assert.match(prepared.fieldPreview[0].fields.quoteSource,/单桶价格.*999/);assert.equal(prepared.summary.productRows,13);
 await json(await handler(request(cookies.b,{importId:prepared.importId,cancel:true})),403);
 await json(await upload(cookies.a,csv),409);
 await json(await handler(request(cookies.a,{importId:prepared.importId,consent:false,approvedImageIds:[]})),400);assert.equal(modelCalls,0);
 const response=await handler(request(cookies.a,{importId:prepared.importId,consent:true,approvedImageIds:[]}));assert.match(response.headers.get('Content-Type')||'',/ndjson/);
 const events=(await response.text()).trim().split('\n').map(line=>JSON.parse(line)),first=events.find(event=>event.type==='candidates'),error=events.find(event=>event.type==='error');
 assert.equal(first.candidates.length,12);assert.equal(first.candidates[0].fields.quotedPrice,'999.00');assert.equal(first.candidates[0].fields.quoteCurrency,'CNY');assert(error.partial);assert(error.resumeAvailable);assert.equal(error.nextBatch,2);assert.equal(modelCalls,2);
 failSecond=false;
 const resumed=await handler(request(cookies.a,{importId:prepared.importId,consent:true,approvedImageIds:[]}));const resumedEvents=(await resumed.text()).trim().split('\n').map(line=>JSON.parse(line));
 assert.equal(modelCalls,3,'resuming calls only the failed batch, not the first twelve rows');assert(resumedEvents.find(event=>event.type==='candidates'&&event.replayed).candidates.length===12);assert.equal(resumedEvents.find(event=>event.type==='complete').summary.candidateCount,13);
 const cached=await handler(request(cookies.a,{importId:prepared.importId,consent:true,approvedImageIds:[]}));await cached.text();assert.equal(modelCalls,3,'completed replay does not make a provider call');
 await json(await handler(request(cookies.a,{importId:prepared.importId,cancel:true})));await json(await handler(request(cookies.a,{importId:prepared.importId,cancel:true})));await json(await handler(request(cookies.a,{importId:prepared.importId,consent:true,approvedImageIds:[]})),410);
 const next=await json(await upload(cookies.a,csv));await json(await handler(request(cookies.a,{importId:next.importId,cancel:true})));
 // Images without a matching product row survive local preparation and can only leave after exact association and consent.
 let imageModelCalls=0;const imageHandler=createSupplierLibraryImportHandler({extractWorkbook:async(_file,directory)=>{const path=join(directory,'unmatched.png');await writeFile(path,await sharp({create:{width:32,height:32,channels:3,background:'green'}}).png().toBuffer());return {sheets:[{name:'合成图表',rows:[{row:1,cells:[{column:1,address:'A1',value:'酒款名称'},{column:2,address:'B1',value:'包装规格'}]},{row:2,cells:[{column:1,address:'A2',value:'待关联酒甲'},{column:2,address:'B2',value:'20升钢桶'}]},{row:3,cells:[{column:1,address:'A3',value:'待关联酒乙'},{column:2,address:'B3',value:'20升钢桶'}]}]}],images:[{id:'orphan-image',name:'待关联图.png',sheet:'合成图表',row:99,path}]};},analyzeProducts:async(rows,images)=>{imageModelCalls++;if(images.length){assert.equal(images[0].id,'orphan-image');assert.equal(images[0].rowId,rows[0].id);assert.match(images[0].dataUrl,/^data:image\/jpeg;base64,/);}return {candidates:rows.map(source=>({fields:source.fields,sourceRows:[{sheet:source.sheet,row:source.row,id:source.id}],warnings:[],evidence:[],requiresReview:true})),ignored:[],model:'deepseek/deepseek-flash',rulesVersion:'synthetic'};}});
 const imageUpload=()=>imageHandler(new Request(origin+'/api/supplier/library/import',{method:'POST',headers:{Origin:origin,'Content-Type':'application/octet-stream',Cookie:cookies.a,'X-Supplier-File-Name':encodeURIComponent('合成未匹配.xlsx')},body:Buffer.from('synthetic local extraction fixture')}));
 let picture=await json(await imageUpload());assert.equal(picture.images.length,1);assert.equal(picture.images[0].rowId,'');assert.equal(picture.summary.unmatchedImages,1);assert.equal(typeof picture.fieldPreview[0].id,'string');assert.equal(imageModelCalls,0);
 await json(await imageHandler(request(cookies.a,{importId:picture.importId,consent:true,approvedImageIds:['orphan-image']})),400);assert.equal(imageModelCalls,0,'unassociated image consent cannot send a model request');
 const textOnly=await imageHandler(request(cookies.a,{importId:picture.importId,consent:true,approvedImageIds:[]}));assert((await textOnly.text()).includes('"type":"complete"'));assert.equal(imageModelCalls,1);await json(await imageHandler(request(cookies.a,{importId:picture.importId,cancel:true})));
 picture=await json(await imageUpload());const associations=[{imageId:'orphan-image',rowId:picture.fieldPreview[0].id}];
 await json(await imageHandler(request(cookies.a,{importId:picture.importId,consent:true,approvedImageIds:['orphan-image'],imageAssignments:[{imageId:'orphan-image',rowId:'other-supplier-row'}]})),400);assert.equal(imageModelCalls,1);
 const imageResult=await imageHandler(request(cookies.a,{importId:picture.importId,consent:true,approvedImageIds:['orphan-image'],imageAssignments:associations}));assert((await imageResult.text()).includes('"type":"complete"'));assert.equal(imageModelCalls,2);
 await json(await imageHandler(request(cookies.a,{importId:picture.importId,consent:true,approvedImageIds:['orphan-image'],imageAssignments:[{imageId:'orphan-image',rowId:picture.fieldPreview[1].id}]})),409);assert.equal(imageModelCalls,2,'resume never reuses cached results with changed image-row attribution');
 await json(await imageHandler(request(cookies.a,{importId:picture.importId,cancel:true})));
 for(const collection of ['supplier_library','beers','kegs','purchases','purchase_demands'])assert.equal(await db.collection(collection).countDocuments(),0,collection+' is never created by recognition');
 console.log('PASS isolated supplier recognition API: local-only preparation, complete disclosure preview, ownership, consent, upload limits, cancel/replacement, partial recovery and completed replay without duplicate model calls or business writes');
}finally{await db.dropDatabase();await client.close();}
