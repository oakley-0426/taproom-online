import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
process.env.MONGODB_DB='taproom_catalog_fields_r007_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs'),db=await getDb();await createIndexes(db);
const auth=await import('../app/api/auth/route'),api=await import('../app/api/catalog/route');
const {readStore}=await import('../db/store');
const {catalogExportRows,catalogDisplayValue}=await import('../lib/catalog-display');
const base='http://127.0.0.1:3000';let cookie='';
const request=(payload:any,key=randomUUID())=>new Request(base+'/api/catalog',{method:'POST',headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(payload)});
const get=async()=>{const response=await api.GET(new Request(base+'/api/catalog',{headers:{Cookie:cookie}}));assert.equal(response.status,200,await response.clone().text());return response.json();};
const post=async(payload:any,status=200,key=randomUUID())=>{const response=await api.POST(request(payload,key));assert.equal(response.status,status,await response.clone().text());return response.json();};
try{
 const setup=await auth.POST(new Request(base+'/api/auth',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({action:'setup',username:'r007-fields',password:'Synthetic-'+randomUUID()+'A1'})}));assert.equal(setup.status,200);
 await db.collection('users').updateOne({_id:'admin' as any},{$set:{accountType:'developer'}});
 cookie=setup.headers.get('set-cookie')!.split(';')[0];
 const first=await get(),values=Array(30).fill('');values[0]='R007合成共享酒款';values[1]='5.0';values[4]='日本';values[16]='历史仓储文字';values[18]='历史物流文字';values[23]='历史填写人';values[24]='历史父记录';
 const input={id:randomUUID(),version:0,revision:first.revision,values,beerId:'',supplierId:'',cupId:'',quantity:'',createBeer:true,details:{brewery:'R007合成酒厂',breweryEnglishName:'R007 Synthetic Brewery',style:'酸啤',origin:'日本',tags:['果泥','酸','偏酸','偏甜'],ibu:'0',board:'special'}},key=randomUUID();
 const created=await post(input,200,key);const duplicate=await post(input,200,key);assert.equal(duplicate.revision,created.revision);
 let page=await get(),row=page.rows.find((r:any)=>r.id===input.id),master=(await readStore('admin')).state.beers.find(b=>b.id===created.beerId)!;
 assert.equal(row.ibu,'0');assert.equal(row.board,'special');assert.equal(master.board,'special');assert.equal(row.breweryEnglishName,input.details.breweryEnglishName);assert.deepEqual(row.tags,input.details.tags);assert.equal(master.ibu,'0');assert.deepEqual(master.tags,input.details.tags);assert.equal(row.values.length,30);assert.equal(row.values[23],values[23]);assert.equal(row.values[24],values[24]);assert.equal(catalogExportRows([row])[1][catalogExportRows([row])[0].indexOf('苦度 IBU')],'0');
 // An older client does not send the five new visible metadata columns.
 const oldPayload={...input,createBeer:false,beerId:created.beerId,version:row.version,revision:page.revision,values:row.values.map((v:string,i:number)=>i===27?'旧客户端无关备注':v),details:{brewery:master.brewery,style:master.style,origin:master.origin}};
 await post(oldPayload);page=await get();row=page.rows.find((r:any)=>r.id===input.id);assert.equal(row.ibu,'0');assert.equal(row.board,'special');assert.deepEqual(row.tags,input.details.tags);assert.equal(row.breweryEnglishName,input.details.breweryEnglishName);
 const precise={...oldPayload,version:row.version,revision:page.revision,values:row.values,details:{...input.details,ibu:'12.500',tags:['酸','偏甜']}};await post(precise);page=await get();row=page.rows.find((r:any)=>r.id===input.id);assert.equal(row.ibu,'12.500');assert.deepEqual(row.tags,['酸','偏甜']);assert.equal(row.beerId,created.beerId);
 const unchanged=await readStore('admin');for(const details of [{...precise.details,ibu:'-1'},{...precise.details,tags:['未经批准标签']},{...precise.details,board:'unknown'},{...precise.details,board:{$ne:'special'}}])await post({...precise,version:row.version,revision:page.revision,values:row.values,details},400);assert.equal((await readStore('admin')).revision,unchanged.revision);assert.deepEqual((await readStore('admin')).state.beers,unchanged.state.beers);
 await post({...precise,version:row.version-1,revision:page.revision,values:row.values},409);
 // Explicit legacy synthetic values test compatibility, not a data migration.
 await db.collection('catalog_research').updateOne({_id:input.id as any},{$set:{'values.15':'90','values.25':'100'}});page=await get();row=page.rows.find((r:any)=>r.id===input.id);assert.match(catalogDisplayValue(row,15),/90.*100/);assert.match(catalogDisplayValue(row,18),/历史仓储文字.*历史物流文字/);
 await post({...oldPayload,version:row.version,revision:page.revision,values:row.values});const raw=await db.collection('catalog_research').findOne({_id:input.id as any});assert.equal(raw!.values[15],'90');assert.equal(raw!.values[25],'100');assert.equal(raw!.values[23],values[23]);assert.equal(raw!.values[24],values[24]);
 page=await get();row=page.rows.find((r:any)=>r.id===input.id);await post({...precise,version:row.version,revision:page.revision,values:row.values,details:{...precise.details,ibu:'',breweryEnglishName:'',tags:[]}});page=await get();row=page.rows.find((r:any)=>r.id===input.id);assert.equal(row.ibu,'');assert.equal(row.breweryEnglishName,'');assert.deepEqual(row.tags,[]);
 const {preparationBeerForm,preparationBeerSave}=await import('../lib/preparation-beer'),storeApi=await import('../app/api/store/route');
 const preparationSnapshot=await readStore('admin'),preparationMaster=preparationSnapshot.state.beers.find(beer=>beer.id===created.beerId)!;
 const prep=await storeApi.POST(new Request(base+'/api/store',{method:'POST',headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:JSON.stringify({type:'beerSave',revision:preparationSnapshot.revision,payload:preparationBeerSave(preparationMaster,{...preparationBeerForm(preparationMaster),board:'crisp'})})}));assert.equal(prep.status,200,await prep.clone().text());
 page=await get();row=page.rows.find((r:any)=>r.id===input.id);assert.equal(row.board,'crisp');assert.equal(catalogExportRows([row])[1][catalogExportRows([row])[0].indexOf('所属酒板')],'B板');
 const final=(await readStore('admin')).state;assert.equal(final.beers.length,5);assert.equal(final.kegs.length,0);assert.equal(final.purchases.length,0);assert.equal(final.sessions.length,0);
 console.log('PASS R007 catalog shared metadata same-ID save/reread/export, IBU zero/precision/clear, four tags, legacy omission, old audit/logistics/price conflict retention, idempotency, revision/version failures and no inventory creation.');
}finally{await db.dropDatabase();await (await getClient()).close();}
