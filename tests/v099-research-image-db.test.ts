import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
process.env.MONGODB_DB='taproom_v099_research_image_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs'),db=await getDb(),client=await getClient();
const auth=await import('../app/api/auth/route'),api=await import('../app/api/catalog/review/route'),{readStore}=await import('../db/store');
const {cookieName:managerCookieName,createSession:createManagerSession,passwordHash:managerPasswordHash}=await import('../lib/auth');
const base='http://127.0.0.1:3000',request=(payload:unknown,cookie='',key=randomUUID())=>new Request(base+'/api/catalog/review',{method:'POST',headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(payload)});
async function json(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
try{
 await createIndexes(db);const setup=await auth.POST(new Request(base+'/api/auth',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({action:'setup',username:'synthetic-image-owner',password:randomUUID()+'A1'})}));await json(setup);
 await db.collection('users').insertOne({_id:'catalog-manager' as any,username:'catalog-manager',role:'staff',templateId:'manager',passwordHash:managerPasswordHash(randomUUID()),passwordVersion:0});
const cookie=managerCookieName+'='+await createManagerSession('catalog-manager');
 const id=randomUUID(),url='/api/beer-images/'+id,png=await sharp({create:{width:900,height:900,channels:3,background:'#334422'}}).png().toBuffer();
 const vision={status:'reviewed',model:'synthetic',at:'synthetic',identity:'mismatch',kind:'product-packaging',reason:'年份与本款资料存在差异'},image={field:7,url,sourceUrl:'https://brewery.example/product-2025',label:'历史包装，版本待确认',kind:'product-photo',status:'needs_review',width:900,height:900,size:png.length,manualConfirmation:true,vision};
 await db.collection('catalog_research').insertOne({_id:'pending-version' as any,version:0,values:['合成酒',...Array(29).fill('')],review:{testedAt:'synthetic',identity:'ambiguous',warning:'版本存在差异',evidence:[],images:[image]}});
 const before=await readStore('admin'),payload={revision:before.revision,rows:[{id:'pending-version',version:0,keys:['image:0'],manualKeys:['image:0']}]};
 await json(await api.POST(request(payload,cookie)),400);assert.deepEqual(await readStore('admin'),before,'A manual confirmation cannot bypass a missing local image file');
 await db.collection('beer_images').insertOne({_id:id as any,width:900,height:900,size:png.length,type:'image/png',base64:png.toString('base64')});
 await json(await api.POST(request({...payload,rows:[{id:'pending-version',version:0,keys:['image:0']}]},cookie)),400);assert.deepEqual(await readStore('admin'),before,'Version-different images cannot be adopted without explicit field confirmation');
 const key=randomUUID(),saved=await json(await api.POST(request(payload,cookie,key))),row=await db.collection('catalog_research').findOne({_id:'pending-version' as any});assert.equal(row!.values[7],url);assert.equal(row!.review.identity,'ambiguous');assert.deepEqual(row!.review.images[0].vision,vision,'Manual adoption preserves the original identity discrepancy');assert.equal(row!.review.applied[0].manual,true);assert.equal(row!.review.applied[0].reviewState,'image_manual');assert.equal(saved.fieldCount,1);
 const after=await readStore('admin');assert.deepEqual(after.state.kegs,before.state.kegs);assert.deepEqual(after.state.beers,before.state.beers);await json(await api.POST(request(payload,cookie,key)));assert.equal((await readStore('admin')).revision,after.revision,'Original-key retries do not duplicate writes');
 await db.collection('catalog_research').insertOne({_id:'unsafe-source' as any,version:0,values:['无效来源',...Array(29).fill('')],review:{testedAt:'synthetic',identity:'ambiguous',warning:'',evidence:[],images:[{...image,sourceUrl:'javascript:alert(1)'}]}});
 await json(await api.POST(request({revision:after.revision,rows:[{id:'unsafe-source',version:0,keys:['image:0'],manualKeys:['image:0']}]},cookie)),400);assert.deepEqual(await readStore('admin'),after);
 console.log('PASS: explicit bulk image adoption accepts unresolved/different versions without forging matched, preserves evidence and idempotency, and rolls back missing-file/unsafe-source submissions in a random isolated database.');
}finally{await db.dropDatabase();await client.close();}
