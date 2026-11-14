import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
process.env.MONGODB_DB='taproom_image_satisfaction_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs'),db=await getDb(),client=await getClient();
const auth=await import('../app/api/auth/route'),api=await import('../app/api/catalog/search/decision/route'),{actor,createSession,cookieName}=await import('../lib/auth');
const {researchMatchScope}=await import('../lib/catalog-match-db'),{librarySignature}=await import('../lib/catalog-library'),{searchDraftId}=await import('../lib/catalog-search-draft-db');
const {captureBackup,validateBackup,restoreBackup}=await import('../scripts/backup-store.mjs');
const base='http://127.0.0.1:3000',restore='taproom_imgsat_restore_'+randomUUID().replaceAll('-','');
const req=(cookie:string,body?:unknown,key=randomUUID())=>new Request(base+'/api/catalog/search/decision',{method:body?'POST':'GET',headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':key},...(body?{body:JSON.stringify(body)}:{})});
const json=async(r:Response,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json();};
try{
 await createIndexes(db);const setup=await auth.POST(new Request(base+'/api/auth',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({action:'setup',username:'synthetic-satisfaction',password:randomUUID()+'Aa1'})}));await json(setup);
 await db.collection('users').insertOne({_id:'reviewer' as any,username:'reviewer',passwordHash:'a'.repeat(32)+':'+'b'.repeat(128),passwordVersion:0,role:'staff',templateId:'manager'});
 const cookie=cookieName+'='+await createSession('reviewer'),user=(await actor(req(cookie)))!,query={name:'Synthetic Amber Ale'},draftKey=randomUUID(),id=searchDraftId(user.id,draftKey),candidate={field:7,url:'https://cdn.beeradvocate.com/test.png',sourceUrl:'https://www.beeradvocate.com/beer/profile/1/2',label:query.name,kind:'product-photo',status:'needs_review',productScoped:true};
 await db.collection('catalog_search_drafts').insertOne({_id:id as any,name:query.name,createdBy:user.id,createdAt:new Date(Date.now()-1000),permissionScope:JSON.stringify(user.permissions),matchQuery:query,matchBeerId:'',matchScope:researchMatchScope(query,user.permissions,await librarySignature(db)),outcome:{values:[],sources:[],mediaCandidates:[candidate],review:{identity:'matched'}}});
 const payload={event:'image-satisfaction',draftKey,satisfied:true},key=randomUUID();await json(await api.POST(req(cookie,payload,key)));await json(await api.POST(req(cookie,payload,key)));
 assert.equal(await db.collection('permission_audit').countDocuments({action:'catalog.image-satisfaction'}),1);
 await json(await api.POST(req(cookie,{...payload,satisfied:false},key)),409);await json(await api.POST(req(cookie,{...payload,satisfied:false})));
 let record=await db.collection('permission_audit').findOne({action:'catalog.image-satisfaction'});assert.equal(record!.changes.satisfied,false);assert.deepEqual(record!.changes.candidates,[{field:candidate.field,url:candidate.url,sourceUrl:candidate.sourceUrl,label:candidate.label,kind:candidate.kind}]);
 await json(await api.POST(req(cookie,{...payload,candidates:[]})),400);
 await db.collection('users').insertOne({_id:'other' as any,username:'other',passwordHash:'a'.repeat(32)+':'+ 'b'.repeat(128),role:'staff',templateId:'manager',allow:[],passwordVersion:0});const foreign=cookieName+'='+await createSession('other');
 await json(await api.POST(req(foreign,{event:'image-satisfaction',savedDraftId:id,satisfied:true})),400);
 const get=(cookie:string)=>new Request(base+'/api/catalog/search/decision?savedDraftId='+id,{headers:{Cookie:cookie}});
 assert.equal((await json(await api.GET(get(foreign)))).satisfied,null);
 await db.collection('catalog_search_drafts').deleteOne({_id:id as any});assert.equal((await json(await api.GET(get(cookie)))).satisfied,false);
 const backup=await captureBackup(db,client);validateBackup(backup);await restoreBackup(client,backup,restore,process.env.MONGODB_DB);const restored=await client.db(restore).collection('permission_audit').findOne({action:'catalog.image-satisfaction'});assert.deepEqual(restored!.changes,record!.changes);
 console.log('PASS yes/no update, stable sample count/idempotency, server-owned context, forged/foreign denial, TTL-independent read and full backup restore');
}finally{await db.dropDatabase();await client.db(restore).dropDatabase();await client.close();}
