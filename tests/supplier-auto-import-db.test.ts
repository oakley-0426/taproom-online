import assert from 'node:assert/strict';
import sharp from 'sharp';
import {randomUUID} from 'node:crypto';
const uri=process.env.MONGODB_URI;assert(uri&&['127.0.0.1','localhost'].includes(new URL(uri).hostname));
process.env.MONGODB_DB='taproom_supplier_auto_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const auth=await import('../lib/supplier-auth');
const {supplierUpload}=await import('../lib/supplier-intake');
const {saveSupplierLibrary,listSupplierLibrary}=await import('../lib/supplier-library');
const {readSupplierCatalog}=await import('../lib/supplier-catalog');
const {allPermissions}=await import('../lib/permissions');
const staff=await import('../lib/auth');
const db=await getDb(),client=await getClient(),origin='http://localhost:3000';
const request=(cookie:string,body:any,key:string=randomUUID())=>new Request(origin+'/api/supplier/library',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie,'Idempotency-Key':key},body:JSON.stringify(body)});
const get=(cookie:string,id:string)=>new Request(origin+'/api/supplier/library?id='+encodeURIComponent(id),{headers:{Cookie:cookie}});
async function json(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
try{
 await createIndexes(db);const cookies:Record<string,string>={};
 for(const id of ['a','b']){await db.collection('suppliers').insertOne({_id:id as any,name:'合成'+id,status:'active',version:1,beerIds:[]});await db.collection('supplier_accounts').insertOne({_id:id+'-member' as any,supplierId:id,realm:'supplier',loginName:id+'-member',loginKey:id+'-member',supplierRole:'admin',passwordHash:auth.hashSupplierPassword('Synthetic-Supplier123'),passwordVersion:1,version:1,disabled:false,mustChangePassword:false});cookies[id]=auth.supplierCookieName+'='+await auth.createSupplierSession(db,id,1,undefined,id+'-member');}
 const base={supplierName:'合成a',beerName:'同名酒',brewery:'合成厂',liters:'20',packageSpec:'一次性桶',quotedPrice:'630.00',quoteCurrency:'CNY',quoteBasis:'原表明确每桶',quoteSource:'单桶价格：630（D2）',untappdRating:'4.12345',untappdRatingCount:'1200',untappdSource:'原表待核对',packagedDate:'2026-11-01',bestBefore:'6个月',availability:'预售',ingredients:'麦芽',storageAdvice:'冷藏',productVersion:'2026'};
 const source={sourceHash:'a'.repeat(64),rowIds:['s1:r2']};
 const pixel=await sharp({create:{width:20,height:20,channels:3,background:'green'}}).png().toBuffer();
 const uploaded=await json(await supplierUpload(request(cookies.a,{kind:'product-image',name:'合成酒标.png',type:'image/png',dataBase64:pixel.toString('base64')})));
 const attachment=Object.fromEntries(['id','name','type','size'].map(key=>[key,uploaded.file[key]]));
 const images=[{attachmentId:attachment.id,sourceImageId:'image-row-2',sourceHash:source.sourceHash,sheet:'产品',row:2}];
 await json(await saveSupplierLibrary(request(cookies.a,{fields:{...base,attachments:[attachment]},importSource:{...source,rowIds:['s1:r4']},sourceImages:images})),409);
 const first=await json(await saveSupplierLibrary(request(cookies.a,{fields:{...base,attachments:[attachment]},importSource:source,sourceImages:images},'stable-import')));assert.equal(first.item.fields.quotedPrice,'630.00');assert.equal(first.item.sourceImages[0].confirmation,'source-row-auto-associated');assert.equal(first.item.sourceImages[0].attachmentId,attachment.id);
 const reread=await json(await listSupplierLibrary(get(cookies.a,first.item.id)));assert.deepEqual(reread.items[0].fields,first.item.fields);
 assert.equal((await json(await listSupplierLibrary(get(cookies.b,first.item.id)))).items.length,0);
 const edited=await json(await saveSupplierLibrary(request(cookies.a,{id:first.item.id,version:first.item.version,fields:{...base,description:'人工后续维护'}})));
 const replay=await json(await saveSupplierLibrary(request(cookies.a,{fields:base,importSource:source},'another-browser')));assert.equal(replay.item.id,first.item.id);assert.equal(replay.importReused,true);assert.equal(replay.item.fields.attachments.length,0,'Repeated source preserves later human image deletion');assert.equal(replay.item.fields.description,'人工后续维护');assert.equal(replay.item.version,edited.item.version);
 const parallel=await Promise.all([1,2].map(()=>saveSupplierLibrary(request(cookies.a,{fields:{...base,liters:'30',quotedPrice:'945.00'},importSource:{...source,rowIds:['s1:r3']}}))));const pair=await Promise.all(parallel.map(response=>json(response)));assert.equal(pair[0].item.id,pair[1].item.id);assert.notEqual(pair[0].item.id,first.item.id);
 await json(await saveSupplierLibrary(request(cookies.a,{id:first.item.id,version:1,fields:base})),409);
 const ownB=await json(await saveSupplierLibrary(request(cookies.b,{fields:{...base,supplierName:'合成b'},importSource:source})));assert.notEqual(ownB.item.id,first.item.id);
 await db.collection('users').insertOne({_id:'staff' as any,username:'synthetic-staff',role:'staff',templateId:'readonly',allow:allPermissions,passwordHash:'synthetic',passwordVersion:1,permissionVersion:1,permissions:allPermissions,disabled:false,mustChangePassword:false,createdAt:new Date()});
 const staffCookie=staff.cookieName+'='+await staff.createSession('staff',1);const catalog=await json(await readSupplierCatalog(new Request(origin+'/api/supplier-catalog',{headers:{Cookie:staffCookie}})));const linked=catalog.items.find((row:any)=>row.id===first.item.id);assert(linked);for(const field of ['quotedPrice','quoteSource','quoteBasis','quoteCurrency','untappdRating','untappdRatingCount','untappdSource','packagedDate','bestBefore','availability','ingredients','productVersion','storageAdvice'])assert.equal(linked.fields[field],edited.item.fields[field],field);
 for(const name of ['beers','kegs','purchases','supplier_intake_submissions'])assert.equal(await db.collection(name).countDocuments(),0,name+' untouched by library save');
 console.log('PASS durable auto-import: persistence and exact reread, cross-supplier fences, repeat file across browsers preserves later edits, concurrent identical import, same-name different specs, version conflict, full staff catalog fields and zero inventory/order writes');
}finally{await db.dropDatabase();await client.close();}
