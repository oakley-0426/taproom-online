import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {NextRequest} from 'next/server';
import {prepareCatalogFile} from '../lib/catalog-files';
process.env.MONGODB_DB='taproom_files_test_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs'),db=await getDb();await createIndexes(db);
const auth=await import('../app/api/auth/route'),library=await import('../app/api/catalog/files/route'),download=await import('../app/api/catalog/files/[id]/route');
const base='http://127.0.0.1:3000';
try{
 const setup=await auth.POST(new NextRequest(base+'/api/auth',{method:'POST',headers:{Host:new URL(base).host,Origin:base,'Content-Type':'application/json'},body:JSON.stringify({action:'setup',username:'file-check',password:randomUUID()+'A1'})}));assert.equal(setup.status,200);const cookie=setup.headers.get('set-cookie')!.split(';')[0];
 const before=await Promise.all(['beers','kegs','catalog_research','store_meta'].map(n=>db.collection(n).find().toArray()));
 const bytes=Buffer.from('酒名,酒精度,介绍\nChapter & Verse,7.4,油桃与蜂蜜酿造的野菌艾尔'),info=prepareCatalogFile('资料.csv',bytes);
 assert.throws(()=>prepareCatalogFile('bad.pdf',Buffer.from('bad')));assert.throws(()=>prepareCatalogFile('bad.exe',bytes));assert.equal(prepareCatalogFile('large.txt',Buffer.alloc(17*1024*1024,32)).size,17*1024*1024);
 const post=(c=cookie,origin=base)=>{return library.POST(new Request(base+'/api/catalog/files',{method:'POST',headers:{Cookie:c,Origin:origin,'X-Catalog-Filename':encodeURIComponent('资料.csv')},body:bytes}));};
 assert.equal((await library.GET(new Request(base+'/api/catalog/files'))).status,401);assert.equal((await post('')).status,401);assert.equal((await post(cookie,'https://other.invalid')).status,403);
 assert.equal((await post()).status,200);assert.equal((await(await post()).json()).duplicate,true);assert.equal(await db.collection('catalog_files').countDocuments(),1);
 const list=await(await library.GET(new Request(base+'/api/catalog/files',{headers:{Cookie:cookie}}))).json();assert.equal(list.files[0].name,'资料.csv');assert.equal(list.files[0].textStatus,'ready');assert.equal(list.files[0].fileId,undefined);assert.equal(list.files[0].bytes,undefined);assert.equal(list.files[0].createdBy,undefined);
 const get=(c=cookie)=>download.GET(new Request(base+'/api/catalog/files/'+info.id,{headers:{Cookie:c}}),{params:Promise.resolve({id:info.id})});assert.equal((await get('')).status,401);const result=await get();assert.deepEqual(Buffer.from(await result.arrayBuffer()),bytes);assert(result.headers.get('content-disposition')!.startsWith('attachment;'));
 const {searchCatalogLibrary,librarySignature}=await import('../lib/catalog-library');
 const firstSignature=await librarySignature(db),passages=await searchCatalogLibrary(db,{name:'Chapter & Verse'});assert.equal(passages.length,1);assert.equal((await searchCatalogLibrary(db,{name:'章节与诗篇',hints:{english:'Chapter & Verse'}})).length,1);assert(passages[0].snippet.includes('7.4'));assert(passages[0].url.startsWith('/api/catalog/files/'+info.id));assert.equal((await searchCatalogLibrary(db,{name:'Unrelated Beer'})).length,0);
 const large=Buffer.concat([Buffer.alloc(17*1024*1024,32),Buffer.from('Large Beer ABV 6.5%')]);
 const bigResponse=await library.POST(new Request(base+'/api/catalog/files',{method:'POST',headers:{Cookie:cookie,Origin:base,'X-Catalog-Filename':'large.txt'},body:large}));assert.equal(bigResponse.status,200,await bigResponse.clone().text());assert.equal((await bigResponse.json()).textStatus,'ready');
 const bigInfo=prepareCatalogFile('large.txt',large),bigDownload=await download.GET(new Request(base+'/api/catalog/files/'+bigInfo.id,{headers:{Cookie:cookie}}),{params:Promise.resolve({id:bigInfo.id})});assert.deepEqual(Buffer.from(await bigDownload.arrayBuffer()),large);assert.equal((await searchCatalogLibrary(db,{name:'Large Beer'})).length,1);assert.notEqual(await librarySignature(db),firstSignature);
 const {Binary}=await import('mongodb'),legacyBytes=Buffer.from('Legacy Beer ABV 5%'),legacy=prepareCatalogFile('legacy.txt',legacyBytes);await db.collection('catalog_files').insertOne({_id:legacy.id as any,...legacy,bytes:new Binary(legacyBytes)});assert.equal((await searchCatalogLibrary(db,{name:'Legacy Beer'})).length,0,'Searching never writes an index without files.write');assert.equal((await download.POST(new Request(base+'/api/catalog/files/'+legacy.id,{method:'POST',headers:{Cookie:cookie,Origin:base}}),{params:Promise.resolve({id:legacy.id})})).status,200);assert.equal((await searchCatalogLibrary(db,{name:'Legacy Beer'})).length,1);
 const legacyDownload=await download.GET(new Request(base+'/api/catalog/files/'+legacy.id,{headers:{Cookie:cookie}}),{params:Promise.resolve({id:legacy.id})});assert.deepEqual(Buffer.from(await legacyDownload.arrayBuffer()),legacyBytes);
 // Keep pull lazy so authentication passes before the upload itself revokes
 // this new session. Completing the body must not publish any original or index.
 const {createSession}=await import('../lib/auth'),adminUser=await db.collection('users').findOne({_id:'admin' as any}),uploadToken=await createSession('admin',adminUser!.passwordVersion||0);
 const archiveCollections=['catalog_files','catalog_file_data.files','catalog_file_data.chunks','catalog_file_text'];
 const archiveBefore=await Promise.all(archiveCollections.map(name=>db.collection(name).countDocuments()));let pulled=false;
 const revokedBytes=Buffer.from('Revoked Upload '+randomUUID()),revokedBody=new ReadableStream<Uint8Array>({async pull(controller){pulled=true;await db.collection('auth_sessions').deleteOne({_id:createHash('sha256').update(uploadToken).digest('hex') as any});controller.enqueue(new Uint8Array(revokedBytes));controller.close();}},{highWaterMark:0});
 const revokedUpload=await library.POST(new Request(base+'/api/catalog/files',{method:'POST',headers:{Cookie:'taproom_session='+uploadToken,Origin:base,'X-Catalog-Filename':'revoked.txt'},body:revokedBody,duplex:'half'} as RequestInit&{duplex:'half'}));
 assert.equal(pulled,true,'The original session must pass authentication before body consumption revokes it');assert.equal(revokedUpload.status,401,await revokedUpload.clone().text());
 assert.deepEqual(await Promise.all(archiveCollections.map(name=>db.collection(name).countDocuments())),archiveBefore,'Revoked uploads must clean metadata and all GridFS chunks without creating an index');
 console.log('PASS: session revoked during raw streaming upload prevents archive publication and cleans GridFS file metadata/chunks without affecting the original login.');
 await db.collection('users').updateOne({username:'file-check'},{$set:{deny:['files.write']}});assert.equal((await post()).status,403);assert.equal((await get()).status,200);
 await db.collection('restore_status').insertOne({_id:'main' as any,status:'failed'});await assert.rejects(()=>getDb(),/恢复尚未验证通过/);await db.collection('restore_status').deleteOne({_id:'main' as any});
 const after=await Promise.all(['beers','kegs','catalog_research','store_meta'].map(n=>db.collection(n).find().toArray()));assert.deepEqual(after,before);
 console.log('PASS: file archive authentication, admin upload, origin, deduplication, original download, >16MiB streaming archive, searchable complete text, legacy compatibility, cache invalidation and unchanged business records.');
}finally{await db.dropDatabase();await(await getClient()).close();}
