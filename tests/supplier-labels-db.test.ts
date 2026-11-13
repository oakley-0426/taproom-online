import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {SUPPLIER_LABELS,SUPPLIER_LABEL_SOURCE,supplierLabelOptions} from '../lib/supplier-labels';

const uri=process.env.MONGODB_URI||'';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'supplier label tests require loopback MongoDB');
const database='taproom_supplier_labels_'+randomUUID().replaceAll('-','');process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {createSession,passwordHash}=await import('../lib/auth');
const {initial}=await import('../lib/domain');
const {readStore}=await import('../db/store');
const api=await import('../app/api/suppliers/route');
const store=await import('../app/api/store/route');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
const tokens:Record<string,string>={};
const originalFetch=globalThis.fetch;let externalCalls=0;
globalThis.fetch=async()=>{externalCalls++;throw Error('External calls are forbidden in supplier label tests');};
const fixtureSupplier={_id:'existing-supplier',name:'历史供应商资料（合成）',contact:'合成联系人',phone:'',wechat:'',
  orderCycle:'',orderCutoff:'',leadMin:null,leadMax:null,logistics:'',notes:'保留原资料',beerIds:['fixed-normal'],
  status:'active',settlementTerms:'monthly',supplierLabel:'候选外旧标签',version:1};
function request(body?:unknown,who='owner',options:{origin?:string;key?:string}={}){
  return new Request(base+'/api/suppliers',{method:body===undefined?'GET':'POST',headers:{Origin:options.origin||base,Host:'localhost:3000',
    Cookie:'taproom_session='+(tokens[who]||''),'Content-Type':'application/json','Idempotency-Key':options.key||randomUUID()},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
}
async function expect(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
function form(item:any=fixtureSupplier){return {id:item._id,version:item.version,name:item.name,contact:item.contact,phone:item.phone,wechat:item.wechat,
  orderCycle:item.orderCycle,orderCutoff:item.orderCutoff,leadMin:item.leadMin??'',leadMax:item.leadMax??'',logistics:item.logistics,notes:item.notes,
  beerIds:item.beerIds,status:item.status,settlementTerms:item.settlementTerms};}
async function snapshot(){return Object.fromEntries(await Promise.all(['store_meta','beers','kegs','purchases','suppliers','keg_events','idempotency_requests','permission_audit']
  .map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));}
function assertSupplierFenceOnly(before:any[],after:any[],increments=1){
  assert.equal(before.length,1);assert.equal(after.length,1);assert.equal(before[0]._id,'main');assert.equal(after[0]._id,'main');
  const {supplierMasterFence:previousFence,...previousBusinessMeta}=before[0],{supplierMasterFence:currentFence,...currentBusinessMeta}=after[0];
  assert(previousFence===undefined||Number.isSafeInteger(previousFence)&&previousFence>=0,'previous supplier fence must be an optional nonnegative safe integer');
  assert(Number.isSafeInteger(currentFence)&&currentFence>=0,'supplier fence must be a nonnegative safe integer');
  assert.equal(currentFence,(previousFence??0)+increments,'only committed supplier saves advance their concurrency fence, exactly once each');
  assert.equal(after[0].revision,before[0].revision,'supplier maintenance must not advance the business revision');
  assert.deepEqual(currentBusinessMeta,previousBusinessMeta,'every other store_meta field, including owner, business day, keg sequence and revision, must stay unchanged');
}
async function fixture(){
  for(const collection of await db.collections())await collection.deleteMany({});const state=initial('owner');
  await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
  await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id as any,order})));
  for(const who of ['owner','viewer','staff']){
    await db.collection('users').insertOne({_id:who as any,username:who,displayName:'Synthetic '+who,role:who==='owner'?'admin':'staff',
      templateId:'readonly',allow:who==='viewer'?['supplier.view']:[],deny:[],permissionVersion:0,passwordVersion:0,passwordHash:passwordHash(randomUUID())});
    tokens[who]=await createSession(who);
  }
  await db.collection('suppliers').insertOne({...fixtureSupplier,_id:fixtureSupplier._id as any});
}
async function scenario(name:string,run:()=>Promise<void>){await test(name,{timeout:30000},async()=>{await fixture();await run();});}
try{
  await createIndexes(db);const hello=await db.admin().command({hello:1});assert(hello.setName&&hello.isWritablePrimary);
  await scenario('exact authorized 20-label dictionary is read-only and never creates business suppliers or imports workbook rows',async()=>{
    const expected=['壹田','欧赐','麦客','楚门','万多吉','18号','欧华','惠同学','玖璋','啤迢客','Terry','拖船酿造','蜘蛛酿造','潮白河精酿','立吞','Overtone','狸造','自采供应商','顽啤猴','饮可 老莫'];
    assert.deepEqual([...SUPPLIER_LABELS],expected);assert.equal(new Set(SUPPLIER_LABELS).size,20);assert(Object.isFrozen(SUPPLIER_LABELS));
    assert.equal(SUPPLIER_LABEL_SOURCE.range,'L2:L3');assert.equal(SUPPLIER_LABEL_SOURCE.sha256,'f22753bd2fac7e65cc438eead1940fecd59b1b1874e03214f30bea93573ae8ed');
    const before=await snapshot();
    for(let i=0;i<3;i++){const data=await expect(await api.GET(request()));assert.deepEqual(data.labelOptions,expected);assert.equal(data.suppliers.length,1);assert.equal(data.suppliers[0].supplierLabel,'候选外旧标签');}
    assert.deepEqual(await snapshot(),before,'GET labels and records is read-only');assert.equal(await db.collection('suppliers').countDocuments(),1);
    assert.equal((await readStore('owner')).state.beers.length,4);assert.equal(await db.collection('kegs').countDocuments(),0);assert.equal(await db.collection('purchases').countDocuments(),0);
  });
  await scenario('manual mapping changes only the selected record label, keeps business ID and settlement, and leaves existing purchase snapshots intact',async()=>{
    const purchase={type:'purchaseCreate',revision:(await readStore('owner')).revision,payload:{beerId:'fixed-normal',supplierId:'existing-supplier',liters:20,count:1,logistics:'reserved',purchasePrice:''}};
    const r=request(purchase),headers=new Headers(r.headers);await expect(await store.POST(new Request(base+'/api/store',{method:'POST',headers,body:JSON.stringify(purchase)})));
    const before=await snapshot();const saved=await expect(await api.POST(request({...form(),supplierLabel:'饮可 老莫'})));
    assert.equal(saved.id,'existing-supplier');const item=await db.collection('suppliers').findOne({_id:'existing-supplier' as any});
    assert.equal(item!.supplierLabel,'饮可 老莫');assert.equal(item!.name,fixtureSupplier.name);assert.equal(item!.settlementTerms,'monthly');assert.equal(item!.version,2);
    const after=await snapshot();assertSupplierFenceOnly(before.store_meta,after.store_meta);
    for(const key of ['beers','kegs','purchases','keg_events','idempotency_requests'])assert.deepEqual(after[key],before[key],key+' must stay unchanged');
    assert.equal((await readStore('owner')).state.purchases[0].supplierId,'existing-supplier');assert.equal(await db.collection('suppliers').countDocuments(),1);
  });
  await scenario('omitted labels and settlement do not modify existing values; unchanged legacy labels remain valid and selectable',async()=>{
    assert.deepEqual(supplierLabelOptions('候选外旧标签'),[...SUPPLIER_LABELS,'候选外旧标签']);assert.deepEqual(supplierLabelOptions('Terry'),SUPPLIER_LABELS);
    const before=await snapshot();
    const without=form();delete (without as any).settlementTerms;await expect(await api.POST(request(without)));
    let item=await db.collection('suppliers').findOne({_id:'existing-supplier' as any});assert.equal(item!.supplierLabel,'候选外旧标签');assert.equal(item!.settlementTerms,'monthly');
    await expect(await api.POST(request({...form(item),supplierLabel:'候选外旧标签',notes:'仅修改合成备注'})));
    item=await db.collection('suppliers').findOne({_id:'existing-supplier' as any});assert.equal(item!.supplierLabel,'候选外旧标签');assert.equal(item!.settlementTerms,'monthly');
    assertSupplierFenceOnly(before.store_meta,(await snapshot()).store_meta,2);
  });
  await scenario('new arbitrary values, wrong case, collapsed spaces and stale versions fail without deleting or remapping historical records',async()=>{
    const before=await snapshot();
    for(const supplierLabel of ['自行新增未确认','terry','饮可老莫',' Terry',null,{label:'壹田'}])await expect(await api.POST(request({...form(),supplierLabel})),400);
    await expect(await api.POST(request({...form(),version:0,supplierLabel:'壹田'})),409);
    const create={...form(),id:'',version:0,supplierLabel:'候选外旧标签'};await expect(await api.POST(request(create)),400);
    assert.deepEqual(await snapshot(),before);assert.equal(await db.collection('suppliers').countDocuments(),1);
  });
  await scenario('view/edit permissions and same-origin checks remain enforced, with contact data still hidden from a view-only employee',async()=>{
    const before=await snapshot();await expect(await api.GET(request(undefined,'anonymous')),401);await expect(await api.GET(request(undefined,'staff')),403);
    const viewer=await expect(await api.GET(request(undefined,'viewer')));assert.deepEqual(viewer.labelOptions,SUPPLIER_LABELS);assert.equal(viewer.admin,false);assert(!('contact'in viewer.suppliers[0]));
    await expect(await api.POST(request({...form(),supplierLabel:'壹田'},'viewer')),403);
    await expect(await api.POST(request({...form(),supplierLabel:'壹田'},'owner',{origin:'https://untrusted.invalid'})),403);assert.deepEqual(await snapshot(),before);
  });
  assert.equal(externalCalls,0);
  console.log('PASS: Supplier label dictionary matches the authorized 20 Excel options exactly; GET writes nothing, no workbook business rows or suppliers are auto-created; explicit mapping preserves supplier ID, settlement, beer associations and purchase snapshots; omitted and legacy labels remain compatible; invalid values, stale versions and unauthorized writes fail. Isolated synthetic MongoDB replica set only.');
}finally{globalThis.fetch=originalFetch;await db.dropDatabase();await client.close();}
