import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';

// This program never reads .env or an existing business database.
const mongoUri=process.env.MONGODB_URI;
assert(mongoUri,'Pass the isolated loopback MongoDB replica-set URI explicitly');
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(mongoUri).hostname),'Supplier catalog access tests require an isolated loopback replica set');
process.env.MONGODB_DB='taproom_catalog_access_'+randomUUID().replaceAll('-','');
process.env.APP_SESSION_COOKIE_NAME='supplier_catalog_access_internal';

const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const employee=await import('../lib/auth');
const supplier=await import('../lib/supplier-auth');
const library=await import('../lib/supplier-library');
const supplierRoute=await import('../app/api/supplier/library/route');
const supplierFileRoute=await import('../app/api/supplier/uploads/[id]/route');
const catalogRoute=await import('../app/api/supplier-catalog/route');
const demandRoute=await import('../app/api/purchase-demands/route');
const supplierDemandRoute=await import('../app/api/supplier/demands/route');
const {initial}=await import('../lib/domain');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
const request=(path:string,cookie='',input?:unknown,key=randomUUID())=>new Request(base+path,{
 method:input===undefined?'GET':'POST',
 headers:{Origin:base,Host:'localhost:3000','Content-Type':'application/json','Idempotency-Key':key,...(cookie?{Cookie:cookie}:{})},
 ...(input===undefined?{}:{body:JSON.stringify(input)}),
});
async function json(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
const fields=(supplierName:string,beerName:string,patch:Record<string,unknown>={})=>({
 supplierName,contactName:'SYNTHETIC-PRIVATE-CONTACT',contactPhone:'13800000000',wechat:'SYNTHETIC-PRIVATE-WECHAT',
 beerName,englishName:'Synthetic '+beerName,brewery:'Shared synthetic brewery',style:'金色艾尔',origin:'中国',abv:'0',ibu:'12.5',
 description:'Synthetic supplier-owned description',ingredients:'大麦、水',productVersion:'2026',storageAdvice:'冷藏',packageSpec:'钢桶',liters:'20',
 notes:'SYNTHETIC-PRIVATE-NOTES',...patch,
});
const catalogFieldKeys=['beerName','englishName','brewery','style','origin','abv','ibu','description','ingredients','productVersion','storageAdvice','packageSpec','liters','quotedPrice','quoteCurrency','quoteBasis','quoteSource','untappdRating','untappdRatingCount','untappdSource','packagedDate','bestBefore','availability','labelVolume'].sort();
const catalogItemKeys=['id','version','supplierId','supplierName','beerId','fields','source','updatedAt','images'].sort();
async function snapshot(){
 const names:string[]=(await db.listCollections({},{nameOnly:true}).toArray()).map((row:{name:string})=>row.name).sort();
 return Promise.all(names.map(async name=>[name,await db.collection(name).find({}).sort({_id:1}).toArray()]));
}

try{
 await createIndexes(db);
 const state=initial('owner');
 await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
 await db.collection('beers').insertMany(state.beers.map(beer=>({...beer,_id:beer.id as any})));
 const readPermissions=['supplier.view','beer.view','purchase.view'];
 const users=[
  {_id:'owner',username:'catalog-owner',role:'admin'},
  {_id:'reader',username:'catalog-reader',role:'staff',templateId:'readonly',allow:readPermissions},
  {_id:'no-supplier',username:'catalog-no-supplier',role:'staff',templateId:'readonly',allow:readPermissions,deny:['supplier.view']},
  {_id:'no-beer',username:'catalog-no-beer',role:'staff',templateId:'readonly',allow:readPermissions,deny:['beer.view']},
  {_id:'no-purchase',username:'catalog-no-purchase',role:'staff',templateId:'readonly',allow:readPermissions,deny:['purchase.view']},
 ].map(user=>({...user,passwordHash:employee.passwordHash('Synthetic-Internal123')}));
 await db.collection('users').insertMany(users as any);
 const internal:Record<string,string>={};
 for(const user of users)internal[user._id]=employee.cookieName+'='+await employee.createSession(user._id);
 const cookies:Record<string,string>={};
 for(const [id,name,status] of [['a','合成供应商甲','active'],['b','合成供应商乙','active'],['inactive','合成停用供应商','inactive']]){
  await db.collection('suppliers').insertOne({_id:id as any,name,status,version:1,beerIds:[],contact:'SYNTHETIC-MASTER-CONTACT',phone:'13811111111'});
  const memberId=id+'-member';
  await db.collection('supplier_accounts').insertOne({_id:memberId as any,supplierId:id,realm:'supplier',loginName:memberId,loginKey:memberId,supplierRole:'admin',passwordHash:supplier.hashSupplierPassword('Synthetic-Supplier123'),passwordVersion:1,version:1,disabled:false,mustChangePassword:false,createdAt:new Date(),createdBy:'owner'});
  cookies[id]=supplier.supplierCookieName+'='+await supplier.createSupplierSession(db,id,1,undefined,memberId);
 }

 // Same catalog identity under two suppliers must remain two independently owned records.
 const sharedName='共同酒款',aBody={fields:fields('合成供应商甲',sharedName)},aKey=randomUUID();
 const savedA=(await json(await supplierRoute.POST(request('/api/supplier/library',cookies.a,aBody,aKey)))).item;
 const savedB=(await json(await supplierRoute.POST(request('/api/supplier/library',cookies.b,{fields:fields('合成供应商乙',sharedName,{description:'B-SUPPLIER-ONLY'})})))).item;
 const secondA=(await json(await supplierRoute.POST(request('/api/supplier/library',cookies.a,{fields:fields('合成供应商甲','甲方第二款')})))).item;
 assert.notEqual(savedA.id,savedB.id);
 assert.equal((await json(await supplierRoute.POST(request('/api/supplier/library',cookies.a,aBody,aKey)))).item.id,savedA.id,'same-key retry retains the original catalog ID');
 await json(await supplierRoute.POST(request('/api/supplier/library',cookies.a,{fields:fields('合成供应商甲','changed')},aKey)),409);
 assert.equal(await db.collection('supplier_library').countDocuments(),3);
 const aActor=await supplier.supplierActor(request('/supplier',cookies.a));assert(aActor);
 assert.equal(await library.supplierLibraryReference(db,aActor,savedB.id),null,'direct reference lookup must include the authenticated supplier ID');
 assert.equal((await library.supplierLibraryReference(db,aActor,savedA.id))?.supplierId,'a');

 const beforeRejected=await snapshot();
 await json(await supplierRoute.POST(request('/api/supplier/library',cookies.a,{id:savedB.id,version:savedB.version,fields:fields('合成供应商甲','cross supplier edit')})),409);
 await json(await supplierRoute.POST(request('/api/supplier/library',cookies.a,{...aBody,supplierId:'b'})),400);
 await json(await supplierRoute.POST(request('/api/supplier/library',cookies.a,{fields:fields('合成供应商甲','nested forgery',{supplierId:'b'})})),400);
 await json(await supplierRoute.POST(request('/api/supplier/library',cookies.a,{fields:fields('合成供应商乙','name forgery')})),403);
 await json(await supplierRoute.POST(request('/api/supplier/library',cookies.a,{id:savedA.id,version:savedA.version-1,fields:fields('合成供应商甲','stale edit')})),409);
 await json(await supplierRoute.POST(request('/api/supplier/library',internal.owner,aBody)),401);
 assert.deepEqual(await snapshot(),beforeRejected,'rejected catalog edits leave both suppliers and authorization documents unchanged');

 // A valid foreign attachment remains foreign even when every submitted metadata field matches.
 const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'),fileId='supplier-file-'+createHash('sha256').update('b:product-image:fixture').digest('hex');
 const attachment={id:fileId,name:'synthetic-b.png',type:'image/png',size:image.length};
 await db.collection('supplier_intake_files').insertOne({_id:fileId as any,supplierId:'b',kind:'product-image',name:attachment.name,type:attachment.type,size:image.length,sha256:createHash('sha256').update(image).digest('hex'),dataBase64:image.toString('base64'),createdAt:new Date(),createdBy:'b',uploadedBy:'b-member'});
 await json(await supplierRoute.POST(request('/api/supplier/library',cookies.a,{id:savedA.id,version:savedA.version,fields:fields('合成供应商甲',sharedName,{attachments:[attachment]})})),409);

 // Persisted source-only/future fields must never leak through the internal selection DTO.
 await db.collection('supplier_library').updateOne({_id:savedB.id as any},{$set:{'fields.attachments':[attachment],privatePaymentToken:'SYNTHETIC-PRIVATE-PAYMENT',futurePrivateField:'SYNTHETIC-FUTURE-PRIVATE'}});
 const now=new Date();
 await db.collection('supplier_library').insertMany([
  {_id:'supplier-library-'+randomUUID() as any,supplierId:'inactive',fields:fields('合成停用供应商','不可选停用酒款'),version:1,createdAt:now,updatedAt:now,createdBy:'inactive-member'},
  {_id:'supplier-library-history-'+createHash('sha256').update('synthetic-version-zero').digest('hex') as any,supplierId:'a',fields:fields('合成供应商甲','未物化历史候选'),version:0,createdAt:now,updatedAt:now,createdBy:'a-member'},
 ]);
 // Display names come from the current supplier master, not stale row snapshots.
 await db.collection('suppliers').updateOne({_id:'a' as any},{$set:{name:'合成供应商甲（更名）'}});

 const beforeRead=await snapshot();
 const aList=await json(await supplierRoute.GET(request('/api/supplier/library',cookies.a))),bList=await json(await supplierRoute.GET(request('/api/supplier/library',cookies.b)));
 assert(aList.items.some((row:any)=>row.id===savedA.id));assert(!aList.items.some((row:any)=>row.id===savedB.id));
 assert.deepEqual(bList.items.map((row:any)=>row.id),[savedB.id]);
 assert(!JSON.stringify(aList).includes('B-SUPPLIER-ONLY'));
 const fileParams={params:Promise.resolve({id:fileId})};
 await json(await supplierFileRoute.GET(request('/api/supplier/uploads/'+fileId,cookies.a),fileParams),404);
 const ownImage=await supplierFileRoute.GET(request('/api/supplier/uploads/'+fileId,cookies.b),fileParams);
 assert.equal(ownImage.status,200);assert.deepEqual(Buffer.from(await ownImage.arrayBuffer()),image);assert.equal(ownImage.headers.get('Cache-Control'),'private, no-store');
 await json(await supplierFileRoute.GET(request('/api/supplier/uploads/'+fileId,internal.owner),fileParams),401);
 await json(await supplierRoute.GET(request('/api/supplier/library?supplierId=b',cookies.a)),400);
 await json(await supplierRoute.GET(request('/api/supplier/library',internal.owner)),401);
 await json(await supplierRoute.GET(request('/api/supplier/library')),401);
 const employeeToken=internal.owner.slice(internal.owner.indexOf('=')+1),supplierToken=cookies.a.slice(cookies.a.indexOf('=')+1);
 await json(await supplierRoute.GET(request('/api/supplier/library',supplier.supplierCookieName+'='+employeeToken)),401);
 await json(await catalogRoute.GET(request('/api/supplier-catalog',employee.cookieName+'='+supplierToken)),401);

 for(const cookie of ['',cookies.a,cookies.b])await json(await catalogRoute.GET(request('/api/supplier-catalog',cookie)),401);
 for(const id of ['no-supplier','no-beer','no-purchase'])await json(await catalogRoute.GET(request('/api/supplier-catalog',internal[id])),403);
 const all=await json(await catalogRoute.GET(request('/api/supplier-catalog?page=1&pageSize=50',internal.reader)));
 assert.equal(all.pagination.total,3,'only active suppliers and materialized catalog rows are selectable');
 assert.equal(all.pagination.page,1);assert.equal(all.pagination.pageSize,50);assert.equal(all.pagination.pages,1);
 assert.deepEqual(new Set(all.items.map((row:any)=>row.id)),new Set([savedA.id,secondA.id,savedB.id]));
 for(const item of all.items){
  assert.deepEqual(Object.keys(item).sort(),catalogItemKeys,'catalog row uses an explicit public DTO');
  assert.deepEqual(Object.keys(item.fields).sort(),catalogFieldKeys,'catalog text fields are strictly allowlisted');
  assert.equal(item.source,'supplier-maintained');
  assert(item.version>=1);
  if(item.supplierId==='a')assert.equal(item.supplierName,'合成供应商甲（更名）');
 }
 const serialized=JSON.stringify(all);
 for(const sentinel of ['SYNTHETIC-PRIVATE','SYNTHETIC-FUTURE','dataBase64','lastMutation','mutations','createdBy','uploadedBy','contactPhone','contactName','wechat','attachments'])assert(!serialized.includes(sentinel),'restricted catalog response field/sentinel: '+sentinel);
 const onlyA=await json(await catalogRoute.GET(request('/api/supplier-catalog?supplierId=a',internal.reader)));
 assert.equal(onlyA.pagination.total,2);assert(onlyA.items.every((row:any)=>row.supplierId==='a'));assert(!onlyA.items.some((row:any)=>row.id===savedB.id));
 const onlyB=await json(await catalogRoute.GET(request('/api/supplier-catalog?supplierId=b',internal.reader)));
 assert.deepEqual(onlyB.items.map((row:any)=>row.id),[savedB.id]);assert.equal(onlyB.pagination.total,1);
 const searched=await json(await catalogRoute.GET(request('/api/supplier-catalog?supplierId=a&q='+encodeURIComponent(sharedName),internal.reader)));
 assert.deepEqual(searched.items.map((row:any)=>row.id),[savedA.id]);
 const literal=await json(await catalogRoute.GET(request('/api/supplier-catalog?q='+encodeURIComponent('.*'),internal.reader)));
 assert.equal(literal.pagination.total,0,'search metacharacters remain literal text');
 const page1=await json(await catalogRoute.GET(request('/api/supplier-catalog?page=1&pageSize=1',internal.reader))),page2=await json(await catalogRoute.GET(request('/api/supplier-catalog?page=2&pageSize=1',internal.reader)));
 assert.equal(page1.items.length,1);assert.equal(page1.pagination.pages,3);assert.equal(page2.items.length,1);assert.notEqual(page1.items[0].id,page2.items[0].id);
 const empty=await json(await catalogRoute.GET(request('/api/supplier-catalog?supplierId=does-not-exist',internal.reader)));
 assert.equal(empty.items.length,0);assert.equal(empty.pagination.total,0);
 for(const query of ['supplierId=a&supplierId=b','supplierId%5B%24ne%5D=a','unknown=1','page=0','page=-1','page=1.5','pageSize=0','pageSize=51','pageSize=1&pageSize=2','q='+encodeURIComponent('a'.repeat(201))])await json(await catalogRoute.GET(request('/api/supplier-catalog?'+query,internal.reader)),400);
 assert.deepEqual(await snapshot(),beforeRead,'all supplier/internal catalog GETs are read-only, including denied requests');
 assert.equal(await db.collection('purchases').countDocuments(),0);assert.equal(await db.collection('kegs').countDocuments(),0);
 assert.equal((await db.collection('store_meta').findOne({_id:'main' as any}))?.revision,0,'catalog maintenance and selection do not create procurement or stock facts');

 // The catalog row keeps its stable ID; changing product identity clears the historical beer link (1.0.0).
 await db.collection('suppliers').updateOne({_id:'a' as any},{$set:{beerIds:['fixed-normal']}});
 const historicalId='supplier-library-history-'+createHash('sha256').update(JSON.stringify(['a','fixed-normal'])).digest('hex');
 const freshA=await supplier.supplierActor(request('/supplier',cookies.a));assert(freshA);
 const historical=await library.supplierLibraryReference(db,freshA,historicalId);assert(historical);assert.equal(historical.version,0);
 assert.equal(await db.collection('supplier_library').countDocuments({_id:historicalId as any}),0,'historical lookup does not materialize a catalog record');
 const savedHistorical=(await json(await supplierRoute.POST(request('/api/supplier/library',cookies.a,{id:historicalId,version:0,fields:fields(freshA.name,'确认保存历史酒款')})))).item;
 assert.equal(savedHistorical.id,historicalId);assert.equal(savedHistorical.version,1);assert.equal(savedHistorical.beerId,null,'a changed historical product must be relinked explicitly');
 const selectedHistorical=await json(await catalogRoute.GET(request('/api/supplier-catalog?supplierId=a&q='+encodeURIComponent('确认保存历史酒款'),internal.reader)));
 assert.equal(selectedHistorical.items[0]?.id,historicalId,'explicitly saved historical product is selectable without replacing its stable ID');
 const sendBody={action:'send',items:[{libraryId:historicalId,libraryVersion:1,supplierId:'a',count:2}],expectedArrivalDate:'2026-11-03',notes:''},sendKey=randomUUID();
 const beforeDeniedDemand=await snapshot();
 await json(await demandRoute.POST(request('/api/purchase-demands',cookies.a,sendBody)),401);
 await json(await demandRoute.POST(request('/api/purchase-demands',internal.reader,sendBody)),403);
 await json(await demandRoute.POST(request('/api/purchase-demands',internal.owner,{...sendBody,items:[{...sendBody.items[0],supplierId:'b'}]})),409);
 await json(await supplierDemandRoute.GET(request('/api/supplier/demands',internal.owner)),401);
 assert.deepEqual(await snapshot(),beforeDeniedDemand,'demand permission and catalog ownership failures roll back all writes');
 const [firstSend,retriedSend]=await Promise.all([
  demandRoute.POST(request('/api/purchase-demands',internal.owner,sendBody,sendKey)).then(response=>json(response)),
  demandRoute.POST(request('/api/purchase-demands',internal.owner,sendBody,sendKey)).then(response=>json(response)),
 ]);
 const demand=firstSend.items[0];assert.equal(retriedSend.items[0].id,demand.id);assert.equal(await db.collection('supplier_purchase_demands').countDocuments(),1);
 assert.equal(demand.items[0].libraryId,historicalId);assert.equal(demand.items[0].libraryVersion,1);assert.equal(demand.status,'sent');
 const ownDemand=await json(await supplierDemandRoute.GET(request('/api/supplier/demands?id='+demand.id,cookies.a))),foreignDemand=await json(await supplierDemandRoute.GET(request('/api/supplier/demands?id='+demand.id,cookies.b)));
 assert.equal(ownDemand.items.length,1);assert.equal(foreignDemand.items.length,0);
 const replyBody={action:'reply',id:demand.id,version:1,notes:'',items:[{id:demand.items[0].id,quotedPrice:'100.25',availableCount:2,expectedArrivalDate:'2026-11-03'}]};
 const beforeDeniedReply=await snapshot();
 await json(await supplierDemandRoute.POST(request('/api/supplier/demands',cookies.b,replyBody)),404);
 await json(await supplierDemandRoute.POST(request('/api/supplier/demands',internal.owner,replyBody)),401);
 await json(await supplierDemandRoute.GET(request('/api/supplier/demands?supplierId=a',cookies.b)),400);
 await json(await supplierDemandRoute.GET(request('/api/supplier/demands?id='+demand.id+'&id='+demand.id,cookies.a)),400);
 await json(await demandRoute.GET(request('/api/purchase-demands?supplierId=a&supplierId=b',internal.reader)),400);
 assert.deepEqual(await snapshot(),beforeDeniedReply,'foreign reply attempts and malformed demand reads leave all scopes unchanged');
 const replyKey=randomUUID(),[firstReply,retriedReply]=await Promise.all([
  supplierDemandRoute.POST(request('/api/supplier/demands',cookies.a,replyBody,replyKey)).then(response=>json(response)),
  supplierDemandRoute.POST(request('/api/supplier/demands',cookies.a,replyBody,replyKey)).then(response=>json(response)),
 ]);
 assert.equal(firstReply.item.submissionId,retriedReply.item.submissionId);assert.equal(firstReply.item.status,'replied');
 assert.equal(await db.collection('supplier_intake_submissions').countDocuments(),1,'simultaneous same-key replies produce exactly one original order source');
 const original=await db.collection('supplier_intake_submissions').findOne({_id:firstReply.item.submissionId as any});assert(original);
 assert.equal(original.supplierId,'a');assert.equal(original.realm,'supplier');assert.equal(original.purchaseDemandId,demand.id);assert.equal(original.status,'pending_review');
 assert.equal(original.items[0].libraryId,historicalId);assert.equal(original.items[0].libraryVersion,1);assert.equal(original.items[0].fields.orderedCount,'2');assert.equal(original.items[0].fields.quotedPrice,'100.25');
 const beforeReplayConflict=await snapshot();
 await json(await supplierDemandRoute.POST(request('/api/supplier/demands',cookies.a,{...replyBody,items:[{...replyBody.items[0],quotedPrice:'110'}]},replyKey)),409);
 await json(await demandRoute.POST(request('/api/purchase-demands',internal.owner,{...sendBody,notes:'changed content'},sendKey)),409);
 assert.deepEqual(await snapshot(),beforeReplayConflict,'same-key changed-content retries never overwrite demand or original source');
 assert.equal(await db.collection('purchases').countDocuments(),0);assert.equal(await db.collection('kegs').countDocuments(),0);assert.equal(await db.collection('supplier_preparation_tasks').countDocuments(),0);
 assert.equal((await db.collection('store_meta').findOne({_id:'main' as any}))?.revision,0,'supplier reply creates a pending original source; procurement and stock still require original explicit confirmations');

 console.log('PASS supplier catalog ownership/files/realms, strict read permissions/DTO/filtering, read-only facts, stable materialized historical products, demand isolation/concurrent idempotency and one pending original source in random DB');
}finally{await db.dropDatabase();await client.close();}
