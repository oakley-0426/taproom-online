import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
process.env.MONGODB_DB='taproom_v091_information_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const db=await getDb();await createIndexes(db);
const auth=await import('../app/api/auth/route'),catalog=await import('../app/api/catalog/route'),store=await import('../app/api/store/route'),reviewApi=await import('../app/api/catalog/review/route');
const {readStore}=await import('../db/store'),{createSession}=await import('../lib/auth');
const {cookieName:managerCookieName,createSession:createManagerSession,passwordHash:managerPasswordHash}=await import('../lib/auth');
const base='http://127.0.0.1:3000',req=(path:string,payload?:unknown,cookie='',origin=base)=>new Request(base+path,{method:payload===undefined?'GET':'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(payload===undefined?{}:{body:JSON.stringify(payload)})});
try{
 const setup=await auth.POST(req('/api/auth',{action:'setup',username:'information-test',password:randomUUID()+'A1'}));assert.equal(setup.status,200);
 await db.collection('users').insertOne({_id:'catalog-manager' as any,username:'catalog-manager',role:'staff',templateId:'manager',passwordHash:managerPasswordHash(randomUUID()),passwordVersion:0});
const cookie=managerCookieName+'='+await createManagerSession('catalog-manager');
 const initial=await readStore('admin'),values=Array(30).fill('');values[0]='合成零酒精英文资料';values[4]='中国';values[5]='Synthetic Zero';
 const payload={id:randomUUID(),version:0,revision:initial.revision,values,createBeer:true,details:{brewery:'合成酒厂',breweryEnglishName:'Synthetic Brewery',style:'拉格',origin:'中国'}};
 for(const abv of ['','  ','bad','101']){const response=await catalog.POST(req('/api/catalog',{...payload,values:values.map((value,index)=>index===1?abv:value)},cookie));assert.equal(response.status,400,await response.clone().text());assert.match((await response.json()).message,/酒精度/);}
 assert.equal((await catalog.POST(req('/api/catalog',payload))).status,401);
 await db.collection('users').insertOne({_id:'staff-information' as any,username:'staff-information',role:'staff',passwordVersion:0});const staff=await createSession('staff-information');
 assert.equal((await catalog.POST(req('/api/catalog',payload,'taproom_session='+staff))).status,403);
 const failed=await readStore('admin');assert.equal(failed.revision,initial.revision);assert.deepEqual(failed.state,initial.state);
 values[1]='0';const saved=await catalog.POST(req('/api/catalog',payload,cookie));assert.equal(saved.status,200,await saved.clone().text());const result=await saved.json();
 const after=await readStore('admin'),beer=after.state.beers.find(item=>item.id===result.beerId)!;assert.equal(beer.abv,'0');assert.equal(beer.catalog?.['5'],'Synthetic Zero');assert.equal(beer.breweryEnglishName,'Synthetic Brewery');assert.equal(after.state.kegs.length,0);assert.equal(after.state.beers[0].abv,'');
 const page=await (await catalog.GET(req('/api/catalog',undefined,cookie))).json(),row=page.rows.find((item:any)=>item.id===payload.id);assert.equal(row.breweryEnglishName,beer.breweryEnglishName);assert.equal(row.values[5],beer.catalog?.['5']);
 const manual=await store.POST(req('/api/store',{type:'beerSave',revision:after.revision,payload:{...beer,imageUrl:undefined,breweryEnglishName:'Hand Edited Brewery',catalog:{...beer.catalog,'5':'Hand Edited Beer'}}},cookie));assert.equal(manual.status,200,await manual.clone().text());
 const refreshed=await (await catalog.GET(req('/api/catalog',undefined,cookie))).json(),refreshedRow=refreshed.rows.find((item:any)=>item.id===row.id);assert.equal(refreshedRow.breweryEnglishName,'Hand Edited Brewery');assert.equal(refreshedRow.values[5],'Hand Edited Beer');
 const oldClient=await catalog.POST(req('/api/catalog',{...payload,beerId:beer.id,createBeer:false,revision:refreshed.revision,version:refreshedRow.version,values:refreshedRow.values,details:{brewery:beer.brewery,style:beer.style,origin:beer.origin}},cookie));assert.equal(oldClient.status,200,await oldClient.clone().text());assert.equal((await readStore('admin')).state.beers.find(item=>item.id===beer.id)!.breweryEnglishName,'Hand Edited Brewery','Omitted optional translation remains compatible');
 const latest=await readStore('admin'),attempt=await store.POST(req('/api/store',{type:'beerSave',revision:latest.revision,payload:{...beer,abv:' ',beerInformation:'draft'}},cookie));assert.equal(attempt.status,400);assert.match((await attempt.json()).message,/酒精度/);assert.equal((await readStore('admin')).revision,latest.revision);
 const draftValues=Array(30).fill('');draftValues[0]='合成未完成独立资料草稿';const draft=await catalog.POST(req('/api/catalog',{id:randomUUID(),version:0,revision:latest.revision,values:draftValues,createBeer:false,details:{brewery:'',breweryEnglishName:'Draft Brewery',style:'待分类',origin:'未知'}},cookie));assert.equal(draft.status,200,await draft.clone().text());const draftResult=await draft.json();assert(!draftResult.beerId);const end=await readStore('admin');assert.equal(end.state.beers.length,after.state.beers.length);assert.equal(end.state.kegs.length,0);
 const reviewRowId=randomUUID(),descriptionEvidence={field:2,value:'合成资料候选介绍',url:'https://synthetic.example/beer',quote:'合成资料候选介绍',state:'needs_review'};
 await db.collection('catalog_research').insertOne({_id:reviewRowId as any,version:0,beerId:'fixed-normal',values:Array(30).fill(''),review:{identity:'matched',testedAt:'2026-10-24',warning:'',evidence:[descriptionEvidence]}});
 const incompleteAdoption=await reviewApi.POST(req('/api/catalog/review',{revision:end.revision,rows:[{id:reviewRowId,version:0,keys:['field:0']}]},cookie));assert.equal(incompleteAdoption.status,400);assert.match((await incompleteAdoption.json()).message,/先补全酒精度/);assert.equal((await readStore('admin')).revision,end.revision);assert.equal((await db.collection('catalog_research').findOne({_id:reviewRowId as any}))!.version,0);
 await db.collection('catalog_research').updateOne({_id:reviewRowId as any},{$push:{'review.evidence':{field:1,value:'0',url:'https://synthetic.example/beer',quote:'0 percent ABV',state:'needs_review'}}} as any);
 const completeAdoption=await reviewApi.POST(req('/api/catalog/review',{revision:end.revision,rows:[{id:reviewRowId,version:0,keys:['field:0','field:1']}]},cookie));assert.equal(completeAdoption.status,200,await completeAdoption.clone().text());const completed=(await readStore('admin')).state;assert.equal(completed.beers[0].abv,'0');assert.equal(completed.beers[0].catalog?.['2'],descriptionEvidence.value);assert.equal(completed.kegs.length,0);
 console.log('PASS: isolated API ABV validation and authorization, bilingual shared save/read across entries, old-client retention, incomplete draft boundary and legacy adoption recovery.');
}finally{await db.dropDatabase();await (await getClient()).close();}
