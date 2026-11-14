import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const uri=process.env.MONGODB_URI||'';assert(['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname));
process.env.MONGODB_DB='taproom_satisfaction_retry_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs'),auth=await import('../lib/auth'),api=await import('../app/api/catalog/search/decision/route'),{researchMatchScope}=await import('../lib/catalog-match-db'),{librarySignature}=await import('../lib/catalog-library'),{searchDraftId}=await import('../lib/catalog-search-draft-db');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
try{
 await createIndexes(db);await db.collection('store_meta').insertOne({_id:'main' as any,owner:'synthetic-owner',revision:0});await db.collection('users').insertOne({_id:'review-manager' as any,username:'review-manager',role:'staff',templateId:'manager',passwordHash:auth.passwordHash(randomUUID()),passwordVersion:0});
 const cookie=auth.cookieName+'='+await auth.createSession('review-manager'),req=(body?:unknown,key=randomUUID())=>new Request(base+'/api/catalog/search/decision',{method:body?'POST':'GET',headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':key},...(body?{body:JSON.stringify(body)}:{})}),user=(await auth.actor(req()))!,query={name:'Synthetic Long Lived Search'},draftKey=randomUUID(),id=searchDraftId(user.id,draftKey),payload={event:'image-satisfaction',draftKey,satisfied:true};
 await db.collection('catalog_search_drafts').insertOne({_id:id as any,name:query.name,createdBy:user.id,createdAt:new Date(Date.now()-1000),permissionScope:JSON.stringify(user.permissions),matchQuery:query,matchBeerId:'',matchScope:researchMatchScope(query,user.permissions,await librarySignature(db)),outcome:{values:[],sources:[],mediaCandidates:[],review:{identity:'matched'}}});
 const firstKey=randomUUID(),secondKey=randomUUID();assert.equal((await api.POST(req(payload,firstKey))).status,200);assert.equal((await api.POST(req({...payload,satisfied:false},secondKey))).status,200);
 assert.equal((await api.POST(req(payload,firstKey))).status,409,'an old retry must not revert a more recent vote');
 await db.collection('catalog_search_drafts').deleteOne({_id:id as any});const replay=await api.POST(req({...payload,satisfied:false},secondKey));assert.equal(replay.status,200,await replay.clone().text());assert.equal((await replay.json()).reused,true,'confirmed request remains idempotent after temporary source TTL/deletion');
 assert.equal((await api.POST(req({...payload,satisfied:false},randomUUID()))).status,400,'a new write cannot skip scoped source validation');
 assert.equal(await db.collection('permission_audit').countDocuments({action:'catalog.image-satisfaction'}),1);const saved=await db.collection('permission_audit').findOne({action:'catalog.image-satisfaction'});assert.equal(saved?.changes.satisfied,false);
 await db.collection('users').updateOne({_id:'review-manager' as any},{$set:{deny:['catalog.edit']},$inc:{permissionVersion:1}});assert.equal((await api.POST(req({...payload,satisfied:false},secondKey))).status,403,'durable replay never bypasses current permission checks');
 console.log('PASS old request cannot overwrite new vote; TTL-independent idempotent replay; new writes require live scoped source; one canonical sample and revoked permission denial');
}finally{await db.dropDatabase();await client.close();}
