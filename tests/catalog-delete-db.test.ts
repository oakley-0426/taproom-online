import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
process.env.MONGODB_DB='taproom_delete_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs'),db=await getDb();await createIndexes(db);
const auth=await import('../app/api/auth/route'),api=await import('../app/api/catalog/route'),{readStore}=await import('../db/store');
const base='http://127.0.0.1:3000';
const req=(body:any,cookie='',key:string=randomUUID())=>new Request(base+'/api/catalog',{method:'POST',headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)});
try{
 const setup=await auth.POST(req({action:'setup',username:'delete-test',password:randomUUID()+'A1'}));assert.equal(setup.status,200);const cookie=setup.headers.get('set-cookie')!.split(';')[0];
 const before=await readStore('admin'),beer=before.state.beers[0],id=randomUUID();
 await db.collection('catalog_research').insertOne({_id:id as any,beerId:beer.id,version:1,values:Array(30).fill('')});
 const body={action:'delete',id,version:1,revision:before.revision},key=randomUUID();
 assert.equal((await api.POST(req(body))).status,401);
 assert.equal((await api.POST(req({...body,version:0},cookie))).status,409);
 assert.equal((await api.POST(req({...body,revision:before.revision+1},cookie))).status,409);
 const response=await api.POST(req(body,cookie,key));assert.equal(response.status,200,await response.clone().text());
 const after=await readStore('admin');assert.deepEqual(after.state.beers,before.state.beers);assert.deepEqual(after.state.kegs,before.state.kegs);assert.deepEqual(after.state.sessions,before.state.sessions);assert.equal(after.revision,before.revision+1);
 assert.equal(await db.collection('catalog_research').countDocuments({_id:id as any}),0);assert.equal(await db.collection('catalog_deleted_rows').countDocuments({rowId:id}),1);
 const get=()=>api.GET(new Request(base+'/api/catalog',{headers:{Cookie:cookie}}));
 assert(!(await (await get()).json()).rows.some((r:any)=>r.beerId===beer.id),'Deleted row must not reappear as a projected master row');
 assert.equal((await api.POST(req(body,cookie,key))).status,200);assert.equal((await readStore('admin')).revision,after.revision);
 assert.equal((await api.POST(req({...body,revision:after.revision},cookie))).status,404);
 assert.equal((await api.POST(req({action:'delete',id:'beer:'+beer.id,version:0,revision:after.revision},cookie))).status,404);
 const second=before.state.beers[1];assert.equal((await api.POST(req({action:'delete',id:'beer:'+second.id,version:0,revision:after.revision},cookie))).status,200);
 assert(!(await (await get()).json()).rows.some((r:any)=>r.beerId===second.id));
 assert.deepEqual((await readStore('admin')).state.beers,before.state.beers);
 console.log('PASS: row deletion authorization, version/revision conflicts, archive, idempotency and hidden projections; master beers and inventory preserved.');
}finally{await db.dropDatabase();await (await getClient()).close();}
