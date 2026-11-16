import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Collection} from 'mongodb';
import sharp from 'sharp';
import {readPsd,writePsdUint8Array} from 'ag-psd';
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname),'lifecycle tests require explicit loopback MongoDB');
const database='taproom_lifecycle_test_'+randomUUID().replaceAll('-',''),restoreName='taproom_lifecycle_restore_'+randomUUID().replaceAll('-','');process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial,command}=await import('../lib/domain');
const {readStore,saveStore}=await import('../db/store');
const {createSession,passwordHash}=await import('../lib/auth');
const {lifecyclePurchaseVersion}=await import('../lib/lifecycle');
const {lifecyclePosterPriceText}=await import('../lib/lifecycle-poster');
const {pricingCupTemplateGroup}=await import('../lib/cup-template-link');
const {LIFECYCLE_READ_PERMISSIONS}=await import('../lib/lifecycle-db');
const lifecycle=await import('../app/api/lifecycle/route');
const scopedPrep=await import('../app/api/preparation/orders/route');
const pricingApi=await import('../app/api/pricing/route');
const {PRICING_RULE_VERSION}=await import('../lib/pricing');
const assetApi=await import('../app/api/lifecycle/assets/[id]/route');
const storeApi=await import('../app/api/store/route');
const {captureBackup,writeBackup,readBackup,restoreBackup}=await import('../scripts/backup-store.mjs');
const templates=(await import('../lib/poster-templates.json')).default;
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
const directory=await mkdtemp(join(tmpdir(),'taproom-lifecycle-backup-'));
let tokens:Record<string,string>={};
const editorPermissions=[...LIFECYCLE_READ_PERMISSIONS,'purchase.edit','beer.edit','catalog.edit','files.write','files.read'];
function request(path='/api/lifecycle',body?:unknown,who='admin',key:string=randomUUID()){return new Request(base+path,{method:body===undefined?'GET':'POST',headers:{Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+tokens[who],'Content-Type':'application/json','Idempotency-Key':key},...(body===undefined?{}:{body:JSON.stringify(body)})});}
async function output(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function fixture(){
 for(const collection of await db.collections())await collection.deleteMany({});
 const state=initial('admin');state.beers[0].abv='5';await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
 state.beers[0].catalog={'11':'既有发布售价保留','10':'旧杯名'};await db.collection('beers').insertMany(state.beers.map((b,order)=>({...b,_id:b.id as any,order})));
 await db.collection('permission_templates').insertOne({_id:'manager' as any,name:'测试店长',permissions:[],version:1});tokens={};for(const id of ['admin','viewer','editor','denied']){await db.collection('users').insertOne({_id:id as any,username:id,role:id==='admin'?'admin':'staff',templateId:id==='editor'?'manager':'readonly',allow:id==='viewer'?LIFECYCLE_READ_PERMISSIONS:id==='editor'?editorPermissions:[],passwordVersion:0,permissionVersion:0,passwordHash:passwordHash(randomUUID())});tokens[id]=await createSession(id);}
 await db.collection('catalog_cups').insertMany([{_id:'explicit-cup' as any,id:'explicit-cup',name:'世涛杯'},{_id:'other-cup' as any,id:'other-cup',name:'标准杯'}]);
 await db.collection('suppliers').insertOne({_id:'supplier' as any,name:'合成供应商',status:'active',beerIds:['fixed-normal'],version:1,settlementTerms:'monthly'});
 const actor={id:'admin',name:'合成管理员'};let next=command(state,'purchaseCreate',{beerId:'fixed-normal',supplierId:'supplier',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',logistics:'transit',count:2,liters:20,purchasePrice:'1000'},actor,'2026-10-19T00:00:00Z').state;
 next=command(next,'purchaseCreate',{beerId:'fixed-normal',supplierId:'supplier',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',logistics:'transit',count:1,liters:30,purchasePrice:'1500'},actor,'2026-10-19T00:00:01Z').state;
 await saveStore(next,0);
}
async function data(who='admin'){return output(await lifecycle.GET(request('/api/lifecycle',undefined,who)));}
async function savePricing(overrides:Record<string,unknown>={},who='admin',key=randomUUID()){
 const latest=await data(),source=latest.sources[0],plan=latest.plans.find((p:any)=>p.purchaseId===source.purchaseId);
 const body={action:'save-pricing',purchaseId:source.purchaseId,beerId:source.beerId,revision:latest.revision,expectedVersion:plan?.version||0,purchaseVersion:source.purchaseVersion,supplierVersion:source.supplierVersion,selectedCupId:'C330',catalogCupId:'explicit-cup',costAdjustment:'none',...overrides};
 return {body,response:await lifecycle.POST(request('/api/lifecycle',body,who,key))};
}
async function confirm(plan:any,overrides:Record<string,unknown>={},who='admin'){
 const latest=await data(),source=latest.sources.find((s:any)=>s.purchaseId===plan.purchaseId);
 return lifecycle.POST(request('/api/lifecycle',{action:'confirm-beer',planId:plan.id,revision:latest.revision,expectedVersion:plan.version,purchaseVersion:source.purchaseVersion,supplierVersion:source.supplierVersion,...overrides},who));
}
function posterPayload(plan:any,revision:number){const template=templates.find(t=>t.group===pricingCupTemplateGroup(plan.cup.pricingCupId)&&t.fields.some(f=>f.key==='attributes'))!,priceText=lifecyclePosterPriceText(plan);return {action:'archive-poster',planId:plan.id,revision,expectedVersion:plan.version,purchaseVersion:plan.purchaseVersion,supplierVersion:plan.supplierVersion,templateId:template.id,draft:{templateId:template.id,templateConfirmed:true,beer:{id:'beer:'+plan.beerId,masterId:plan.beerId,name:'合成酒款',status:'同ID资料'},artwork:'',edits:{attributes:{text:priceText,scale:1,color:'#000000'}},brief:{beerId:'beer:'+plan.beerId,beerName:'合成资料',style:'金色艾尔',tastes:[]},layers:{},manualKeys:[],priceText,priceField:'attributes'},originalRefs:[template.background]};}
async function archive(plan:any,files=false,overrides:Record<string,unknown>={},key=randomUUID()){
 const latest=await data(),payload={...posterPayload(plan,latest.revision),...overrides};
 if(!files)return lifecycle.POST(request('/api/lifecycle',payload,'admin',key));
 const png=await sharp({create:{width:8,height:8,channels:3,background:'#147756'}}).png().toBuffer(),psd=Buffer.alloc(40);psd.write('8BPS');psd.writeUInt16BE(1,4);
 const form=new FormData();form.set('payload',JSON.stringify(payload));form.set('png',new File([png],'synthetic.png',{type:'image/png'}));form.set('psd',new File([psd],'synthetic.psd',{type:'image/vnd.adobe.photoshop'}));
 return lifecycle.POST(new Request(base+'/api/lifecycle',{method:'POST',headers:{Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+tokens.admin,'Idempotency-Key':key},body:form}));
}
async function scenario(name:string,run:()=>Promise<void>){await test(name,{timeout:60000},async()=>{await fixture();await run();});}
try{
 await createIndexes(db);assert((await db.admin().command({hello:1})).setName,'tests require replica set');
 await scenario('confirmed preparation creates one pending menu product, first mount activates it and manual member price remains optional', async()=>{
  const {plan}=await output((await savePricing()).response);
  const id='prepared:'+plan.beerId;
  const menu=db.collection('table_order_products');
  const item=()=>menu.findOne({_id:id as any});
  assert.equal(await item(),null);
  await output(await confirm(plan,{menu:{memberPrice:'48'}}),400);
  const confirmed=await output(await confirm(plan));
  const pending=await item();
  assert.equal(pending?.status,'pending');
  assert.deepEqual(pending?.variants.map((v:any)=>v.priceCents),[Math.round(Number(plan.pricing.storePrice)*100),Math.round(Number(plan.pricing.canPrice)*100)]);
  await db.collection('users').updateOne({_id:'editor' as any},{$set:{accountType:'developer'}});
  const catalog=await import('../app/api/table-order/catalog/route');
  const payload={id,name:pending!.name,version:pending!.version,groups:pending!.groups,variants:[...pending!.variants,{id:'flight',name:'品鉴杯',priceCents:1500,available:true}]};
  await output(await catalog.POST(request('/api/table-order/catalog',{...payload,status:'off'},'editor')),400);
  await output(await catalog.POST(request('/api/table-order/catalog',{...payload,status:'active'},'editor')),400);
  await output(await catalog.POST(request('/api/table-order/catalog',{...payload,status:'pending'},'editor')));
  await output(await confirm(confirmed.plan,{menu:{name:'本桌生啤',group:'生啤季节款',memberPrice:'48.00'}},'editor'));
  assert.equal((await item())?.variants.find((v:any)=>v.id==='flight')?.priceCents,1500);
  const snap=await readStore('admin'),actor={id:'admin',name:'测试'},day=snap.state.businessDay,at=day+'T04:00:00.000Z';
  const received=command(snap.state,'receive',{beerId:plan.beerId,produced:day,expires:'2099-01-01',arrived:day,count:2,liters:20,slot:'A1'},actor,at).state;
  const kegId=received.kegs[0].id;
  const mounted=command(received,'mount',{kegId,tap:1,scannedCode:kegId,connectionConfirmed:true},actor,at).state;
  assert(await saveStore(mounted,snap.revision));
  assert.equal((await item())?.status,'active');
  assert.equal((await item())?.variants.find((v:any)=>v.id==='MEMBER440').priceCents,4800);
  assert.equal(await menu.countDocuments({beerId:plan.beerId}),1);
 });
 await scenario('default staff prepare only the linked order and its poster without granting any purchasing or shared library positions',async()=>{
  await db.collection('users').insertOne({_id:'shop-staff' as any,username:'shop-staff',role:'staff',templateId:'staff',allow:[],passwordVersion:0,permissionVersion:0,passwordHash:passwordHash(randomUUID())});
  tokens['shop-staff']=await createSession('shop-staff');
  const path='/api/preparation/orders',make=(body?:unknown,where=path,who='shop-staff')=>{
   const req=request(where,body,who);req.headers.set('X-Preparation-User-Id',who);return req;
  };
  await output(await scopedPrep.GET(make(undefined,path,'denied')),403);
  await output(await lifecycle.GET(make(undefined,'/api/lifecycle')),403);
  const sharedMenuBefore=await db.collection('table_order_products').find({}).toArray();
  const before=await readStore('admin'),overview=await output(await scopedPrep.GET(make())),line=overview.orders[0];
  assert.equal(overview.userId,'shop-staff');
  assert.equal(overview.orders.length,2);
  assert.doesNotMatch(JSON.stringify(overview),/合成供应商|purchaseCost|purchasePrice|paymentStatus|supplierName|passwordHash/);
  const price={action:'save-pricing',revision:overview.revision,expectedVersion:0,purchaseId:line.purchaseId,beerId:line.beerId,selectedCupId:'C330',catalogCupId:'explicit-cup',purchaseVersion:line.purchaseVersion,supplierVersion:line.supplierVersion};
  await output(await scopedPrep.POST(make({...price,rememberCup:true})),400);
  await output(await scopedPrep.POST(make({...price,action:'purchaseUpdate'})),400);
  await output(await scopedPrep.POST(make({...price,beerId:'synthetic-unlinked'})),409);
  const wrongActor=make(price);wrongActor.headers.set('X-Preparation-User-Id','different');await output(await scopedPrep.POST(wrongActor),403);
  const deniedKey=randomUUID();
  await db.collection('users').updateOne({_id:'shop-staff' as any},{$set:{deny:['prep.order']}});
  await output(await scopedPrep.GET(make()),403);
  await output(await scopedPrep.POST(make(price)),403);
  assert.equal(await db.collection('lifecycle_plans').countDocuments(),0,'personal deny blocks the default grant');
  await db.collection('users').updateOne({_id:'shop-staff' as any},{$unset:{deny:''}});
  const originalFind=Collection.prototype.findOne;
  (Collection.prototype as any).findOne=async function(this:Collection,filter:any,options:any){
   const document=await originalFind.call(this,filter,options) as any;
   if(this.collectionName==='users'&&options?.session&&filter?._id==='shop-staff'&&document)return {...document,deny:['prep.order']};
   return document;
  };
  try{await output(await scopedPrep.POST(make(price)),403);}finally{Collection.prototype.findOne=originalFind;}
  assert.equal(await db.collection('lifecycle_plans').countDocuments(),0,'transaction reauthorization prevents a write after revocation');
  const pricedRequest=make(price);pricedRequest.headers.set('Idempotency-Key',deniedKey);
  const priced=await output(await scopedPrep.POST(pricedRequest));
  await db.collection('users').updateOne({_id:'shop-staff' as any},{$set:{deny:['prep.order']}});
  const revokedRetry=make(price);revokedRetry.headers.set('Idempotency-Key',deniedKey);
  await output(await scopedPrep.POST(revokedRetry),403);
  await db.collection('users').updateOne({_id:'shop-staff' as any},{$unset:{deny:''}});
  const restoredRetry=make(price);restoredRetry.headers.set('Idempotency-Key',deniedKey);
  assert.equal((await output(await scopedPrep.POST(restoredRetry))).reused,true,'same request recovers its receipt only after permission is restored');
  assert.equal(priced.plan.validity.purchaseCurrent,true);assert(!Object.hasOwn(priced.plan,'purchaseSnapshot'));
  const details={name:'本单海报酒名',englishName:'This order only',brewery:'合成酒厂',style:'IPA',origin:'中国',abv:'0',ibu:''};
  const next={action:'confirm-beer',revision:priced.revision,expectedVersion:priced.plan.version,planId:priced.plan.id,purchaseVersion:line.purchaseVersion,supplierVersion:line.supplierVersion,expectedBeerVersion:line.beerVersion,details};
  await output(await scopedPrep.POST(make({...next,details:{...details,catalogCupId:'shared update'}})),400);
  await output(await scopedPrep.POST(make({...next,menu:{name:'不得改点单商品'}})),400);
  const confirmed=await output(await scopedPrep.POST(make(next)));
  assert.equal(confirmed.plan.validity.beerCurrent,true);assert.equal(confirmed.plan.beerConfirmation.snapshot.name,details.name);
  const poster=posterPayload(confirmed.plan,confirmed.revision);
  await output(await scopedPrep.POST(make({...poster,originalRefs:[...poster.originalRefs,'/posters/unrelated.webp']})),400);
  const templateForm=new FormData();templateForm.set('payload',JSON.stringify(poster));
  const width=120,height=80,pixels=new Uint8ClampedArray(width*height*4);
  for(let i=0;i<width*height;i++){pixels[i*4]=(i%width)*2;pixels[i*4+1]=Math.floor(i/width)*3;pixels[i*4+2]=117;pixels[i*4+3]=255;}
  const imageData={width,height,data:pixels};
  const png=await sharp(Buffer.from(pixels),{raw:{width,height,channels:4}}).png().toBuffer();
  const psd=Buffer.from(writePsdUint8Array({width,height,imageData,children:[{name:'合成海报图像',imageData,left:0,top:0}]}));
  const decoded=readPsd(psd,{skipLayerImageData:true,skipCompositeImageData:true,skipThumbnail:true});
  assert.equal(decoded.width,width);assert.equal(decoded.height,height);assert.equal(decoded.children?.[0]?.name,'合成海报图像');
  templateForm.set('png',new File([png],'scoped.png',{type:'image/png'}));
  templateForm.set('psd',new File([psd],'scoped.psd',{type:'image/vnd.adobe.photoshop'}));
  const archiveRequest=new Request(base+path,{method:'POST',headers:{Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+tokens['shop-staff'],'Idempotency-Key':randomUUID(),'X-Preparation-User-Id':'shop-staff'},body:templateForm});
  const archived=await output(await scopedPrep.POST(archiveRequest)),asset=archived.plan.poster.assets.png;
  assert(!Object.hasOwn(archived.plan.pricing,'inputSnapshot'));
  for(const [kind,bytes] of [['png',png],['psd',psd]] as const){
   const archivedFile=archived.plan.poster.assets[kind];
   assert.equal(archivedFile.size,bytes.length);
   const file=await assetApi.GET(make(undefined,archivedFile.url),{params:Promise.resolve({id:archivedFile.id})});
   assert.equal(file.status,200);assert.equal(Number(file.headers.get('Content-Length')),bytes.length);assert.deepEqual(Buffer.from(await file.arrayBuffer()),bytes);
   await db.collection('users').updateOne({_id:'shop-staff' as any},{$set:{deny:['prep.order']}});
   assert.equal((await assetApi.GET(make(undefined,archivedFile.url),{params:Promise.resolve({id:archivedFile.id})})).status,403);
   await db.collection('users').updateOne({_id:'shop-staff' as any},{$unset:{deny:''}});
  }
  console.log(JSON.stringify({case:'staff-real-poster-roundtrip',pngBytes:png.length,psdBytes:psd.length,width,height}));
  const bypass=await assetApi.GET(make(undefined,asset.url.split('?')[0]),{params:Promise.resolve({id:asset.id})});
  assert.equal(bypass.status,403);
  const after=await readStore('admin');assert.deepEqual(after.state.beers,before.state.beers);assert.deepEqual(after.state.purchases,before.state.purchases);assert.deepEqual(after.state.kegs,before.state.kegs);
  assert.deepEqual(await db.collection('table_order_products').find({}).toArray(),sharedMenuBefore,'staff order preparation must not change shared menu products');
  // The manager's optimized board projection must preserve the master source
  // hash, even when staff deliberately confirmed a different order-only name.
  const received=await output(await storeApi.POST(request('/api/store',{type:'purchaseReceive',payload:{purchaseId:line.purchaseId,count:1,confirmed:true},revision:after.revision})));
  const linkedKeg=received.result.ids[0],successionApi=await import('../app/api/succession/route'),boardApi=await import('../app/api/boards/route');
  const supplyView=await output(await successionApi.GET(request('/api/succession')));
  await output(await successionApi.POST(request('/api/succession',{action:'save',slotId:'A1',revision:supplyView.revision,version:0,nextBeerId:line.beerId,expectedOn:'',liters:null,preparationDays:null,supply:{kind:'keg',kegId:linkedKeg,adoptPartial:false,reason:''},confirmed:true})));
  const fullRows=await output(await successionApi.GET(request('/api/succession'))),boardRows=await output(await boardApi.GET(request('/api/boards')));
  assert.equal(fullRows.rows.find((row:any)=>row.slot.id==='A1').status,'可以接续','staff order-only confirmation remains current against its master source hash');
  assert.equal(boardRows.boards[0].live.find((row:any)=>row.slot.id==='A1').nextStatus,'可以接续','optimized board and full succession agree for staff-prepared stock');
  await db.collection('beers').updateOne({_id:line.beerId as any},{$set:{name:'主档后来更新'}});
  const changedFull=await output(await successionApi.GET(request('/api/succession'))),changedBoard=await output(await boardApi.GET(request('/api/boards')));
  assert.equal(changedFull.rows.find((row:any)=>row.slot.id==='A1').status,'待准备');
  assert.equal(changedBoard.boards[0].live.find((row:any)=>row.slot.id==='A1').nextStatus,'待准备','both views still invalidate a later master change');
  await db.collection('purchases').updateOne({_id:line.purchaseId as any},{$set:{beerId:''}});
  const detached=await assetApi.GET(make(undefined,asset.url),{params:Promise.resolve({id:asset.id})});
  assert.equal(detached.status,404,'scoped download follows the still-associated current purchase');
 });
 await scenario('complete beer confirmation rejects missing or invalid ABV without a plan write, then accepts explicit zero',async()=>{
  const saved=await output((await savePricing()).response),plan=saved.plan;
  for(const abv of ['','  ','invalid','101']){
   await db.collection('beers').updateOne({_id:plan.beerId as any},{$set:{abv}});const before=await readStore('admin'),planBefore=await db.collection('lifecycle_plans').findOne({_id:plan.id as any}),versionsBefore=await db.collection('lifecycle_versions').countDocuments(),receiptsBefore=await db.collection('idempotency_requests').countDocuments();
   const rejected=await output(await confirm(plan),400);assert.match(rejected.message,/酒精度/);assert.deepEqual(await readStore('admin'),before);assert.deepEqual(await db.collection('lifecycle_plans').findOne({_id:plan.id as any}),planBefore);assert.equal(await db.collection('lifecycle_versions').countDocuments(),versionsBefore);assert.equal(await db.collection('idempotency_requests').countDocuments(),receiptsBefore);
  }
  await db.collection('beers').updateOne({_id:plan.beerId as any},{$set:{abv:'0'}});const confirmed=await output(await confirm(plan));assert.equal(confirmed.plan.beerConfirmation.snapshot.abv,'0');assert.equal((await readStore('admin')).state.kegs.length,0);
 });
 await scenario('source is exact purchase, server ignores client prices, explicit mapping and persisted versions preserve original master and inventory',async()=>{
  const before=await readStore('admin'),created=await output((await savePricing({purchaseCost:'1',liters:30})).response),plan=created.plan;
  assert.equal(plan.pricing.inputSnapshot.purchaseCost,'1000');assert.equal(plan.pricing.requestedContainerId,'20L');assert.equal(plan.pricing.storePrice,'53');assert.equal(plan.cup.catalogCupId,'explicit-cup');assert.equal(plan.purchaseId,before.state.purchases[0].id);
  const after=await readStore('admin');assert.deepEqual(after.state.beers,before.state.beers);assert.deepEqual(after.state.kegs,before.state.kegs);assert.deepEqual(after.state.purchases,before.state.purchases);
  const reloaded=await data();assert.equal(reloaded.plans[0].version,1);assert.equal(reloaded.plans[0].validity.purchaseCurrent,true);assert.equal(await db.collection('lifecycle_versions').countDocuments(),1);
  await output((await savePricing({catalogCupId:'人工选定世涛杯'})).response,400);
  await output((await savePricing({purchaseId:before.state.purchases[1].id,purchaseVersion:lifecyclePurchaseVersion(before.state.purchases[1]),expectedVersion:0})).response);assert.equal((await data()).plans.length,2);
 });
 await scenario('authenticated pricing API returns low-cost defaults and manual decimals without saving, and formula prices remain locked',async()=>{
  const before=await readStore('admin'),input={pricingMode:'standard',ruleSetVersion:PRICING_RULE_VERSION,purchaseCost:'630.123',containerId:'20L',selectedCupId:'C330'};
  const defaults=await output(await pricingApi.POST(request('/api/pricing',{input:{...input,purchaseCost:'630'}})));assert.equal(defaults.previewOnly,true);assert.equal(defaults.preview.standardPriceSource,'low-cost');assert.deepEqual(Object.values(defaults.preview.prices),Array(6).fill('45'));
  const customResponse=await pricingApi.POST(request('/api/pricing',{input:{...input,purchaseCost:'629.123',manualPrices:{C330:'46.50',C375:'47.125',C440:'48',CAN:'49'}}}));assert.equal(customResponse.headers.get('Cache-Control'),'no-store');
  const custom=await output(customResponse);assert.equal(custom.preview.storePrice,'46.5');assert.equal(custom.preview.expiredMemberPrice,'47.125');assert.equal(custom.preview.canPrice,'49');
  const locked=await output(await pricingApi.POST(request('/api/pricing',{input:{...input,purchaseCost:'1000',manualPrices:{C330:'46'}}})),400);assert.equal(locked.code,'INVALID_MANUAL_PRICE');
  const invalid=await output(await pricingApi.POST(request('/api/pricing',{input:{...input,purchaseCost:'630',manualPrices:{CAN:'0'}}})),400);assert.equal(invalid.code,'INVALID_MANUAL_PRICE');
  const batch=await output(await pricingApi.POST(request('/api/pricing',{inputs:[{...input,purchaseCost:'630'},{...input,purchaseCost:'630.5'},{...input,purchaseCost:'630.5',manualPrices:{C330:'46'}}]})));assert.deepEqual(batch.rows.map((row:any)=>row.ok),[true,true,false]);assert.equal(batch.rows[1].preview.storePrice,'34');
  assert.deepEqual(await readStore('admin'),before);assert.equal(await db.collection('lifecycle_plans').countDocuments(),0);
 });
 await scenario('low-cost manual prices persist, replay exactly and survive cup-only saves; clearing or changing source restores the relevant rules',async()=>{
  const before=await readStore('admin'),purchaseId=before.state.purchases[0].id;
  await db.collection('purchases').updateOne({_id:purchaseId as any},{$set:{purchasePrice:'629.123'}});
  const key=randomUUID(),saved=await savePricing({manualPrices:{C330:'46.50',C375:'47.25',C440:'48.125',CAN:'49'}},'admin',key),created=await output(saved.response),plan=created.plan;
  assert.equal(plan.pricing.standardPriceSource,'low-cost');assert.equal(plan.pricing.storePrice,'46.5');assert.equal(plan.pricing.expiredMemberPrice,'47.25');assert.equal(plan.pricing.canPrice,'49');assert.equal(plan.pricing.prices.C355,'45');
  const reloaded=(await data()).plans[0];assert.deepEqual(reloaded.pricing,plan.pricing);assert.deepEqual(reloaded.pricing.inputSnapshot.manualPrices,{C330:'46.5',C375:'47.25',C440:'48.125',CAN:'49'});
  const replay=await output(await lifecycle.POST(request('/api/lifecycle',saved.body,'admin',key)));assert.equal(replay.reused,true);assert.deepEqual(replay.plan.pricing,plan.pricing);
  await output(await lifecycle.POST(request('/api/lifecycle',{...saved.body,manualPrices:{C330:'47'}},'admin',key)),409);
  const changed=await output((await savePricing({selectedCupId:'C400',catalogCupId:'other-cup'})).response);assert.equal(changed.plan.pricing.storePrice,'45');assert.equal(changed.plan.pricing.expiredMemberPrice,'48.125');assert.equal(changed.plan.pricing.canPrice,'49');
  assert.deepEqual(changed.plan.pricing.inputSnapshot.manualPrices,reloaded.pricing.inputSnapshot.manualPrices,'cup-only saves preserve this exact purchase calculation overrides');
  const version=changed.plan.version,revision=changed.revision;
  for(const manualPrices of [{C330:'0'},{UNKNOWN:'45'},{CAN:45}])await output((await savePricing({manualPrices})).response,400);
  assert.equal((await data()).plans[0].version,version);assert.equal((await data()).revision,revision,'invalid overrides cannot change transaction versions');
  const cleared=await output((await savePricing({manualPrices:null})).response);assert.equal(cleared.plan.pricing.storePrice,'45');assert.equal(cleared.plan.pricing.canPrice,'45');assert.equal(cleared.plan.pricing.inputSnapshot.manualPrices??null,null);
  await output((await savePricing({manualPrices:{C330:'46'}})).response);
  const adjusted=await output((await savePricing({costAdjustment:'85-percent'})).response);assert.equal(adjusted.plan.pricing.storePrice,'45');assert.equal(adjusted.plan.pricing.inputSnapshot.manualPrices??null,null,'changing effective cost basis clears old manual prices');
  await output((await savePricing({manualPrices:{C330:'46'}})).response);
  await db.collection('purchases').updateOne({_id:purchaseId as any},{$set:{purchasePrice:'1000'}});
  const formula=await output((await savePricing()).response);assert.equal(formula.plan.pricing.standardPriceSource,'formula');assert.equal(formula.plan.pricing.storePrice,'53');assert.equal(formula.plan.pricing.inputSnapshot.manualPrices??null,null);
  await output((await savePricing({manualPrices:{C330:'46'}})).response,400);
  const after=await readStore('admin');assert.deepEqual(after.state.beers,before.state.beers);assert.deepEqual(after.state.kegs,before.state.kegs);assert.equal(after.state.purchases.length,before.state.purchases.length);
 });
 await scenario('catalog keeps same-beer order sources separate and beer confirmation rejects a different master hash',async()=>{
  const saved=await output((await savePricing()).response),source=(await data()).sources.find((item:any)=>item.purchaseId===saved.plan.purchaseId);assert.match(source.beerVersion,/^[a-f0-9]{64}$/);
  await output(await confirm(saved.plan,{expectedBeerVersion:'0'.repeat(64)}),409);assert.equal((await data()).plans[0].version,saved.plan.version);
  const confirmed=await output(await confirm(saved.plan,{expectedBeerVersion:source.beerVersion}));assert.equal(confirmed.plan.beerConfirmation.snapshotHash,source.beerVersion);
  const catalog=await import('../app/api/catalog/route'),page=await output(await catalog.GET(request('/api/catalog')));
  assert.equal(page.lifecycleSources.length,2);assert.equal(page.lifecycleSources[0].purchaseId,saved.plan.purchaseId);assert.equal(page.lifecycleSources[0].cupId,'explicit-cup');assert.equal(page.lifecycleSources[1].cupId,undefined);assert.equal(page.rows.find((item:any)=>item.beerId===saved.plan.beerId).values[10],'旧杯名');assert.equal(page.rows.find((item:any)=>item.beerId===saved.plan.beerId).values[11],'既有发布售价保留');
  const viewer=await output(await catalog.GET(request('/api/catalog',undefined,'viewer')));assert(viewer.lifecycleSources.every((item:any)=>!item.poster?.pngUrl));
  await db.collection('users').updateOne({_id:'viewer' as any},{$set:{allow:['catalog.view','beer.view']}});const denied=await output(await catalog.GET(request('/api/catalog',undefined,'viewer')));assert.deepEqual(denied.lifecycleSources,[]);
 });
 await scenario('explicit preparation cup saves shared stable link and missing cup atomically, catalog round trip invalidates old plan',async()=>{
  const latest=await data(),source=latest.sources[0],before=await readStore('admin');
  const {body,response}=await savePricing({selectedCupId:'C375',catalogCupId:'preparation-cup-C375',rememberCup:true,createCatalogCup:true,expectedBeerVersion:source.beerVersion},'editor');
  const saved=await output(response),after=await readStore('admin'),beer=after.state.beers.find(b=>b.id===source.beerId)!;
  assert.equal(beer.catalogCupId,'preparation-cup-C375');assert.equal(beer.catalog?.['10'],'特酷杯 375mL');assert.equal(beer.catalog?.['11'],'既有发布售价保留');
  assert.deepEqual(after.state.kegs,before.state.kegs);assert.deepEqual(after.state.purchases,before.state.purchases);assert.equal(await db.collection('catalog_cups').countDocuments({id:beer.catalogCupId}),1);
  const confirmed=await output(await confirm(saved.plan,{expectedBeerVersion:saved.beerVersion}));assert.equal(confirmed.plan.beerConfirmation.snapshot.catalogCupId,beer.catalogCupId);
  const catalog=await import('../app/api/catalog/route'),page=await output(await catalog.GET(request('/api/catalog'))),row=page.rows.find((item:any)=>item.beerId===beer.id);
  assert.equal(row.cupId,beer.catalogCupId);assert.equal(row.values[10],beer.catalog?.['10']);assert.equal(page.lifecycleSources.filter((item:any)=>item.planId).length,1);
  const values=[...row.values];values[10]='标准杯';await output(await catalog.POST(request('/api/catalog',{id:row.id,version:row.version,revision:page.revision,beerId:beer.id,cupId:'other-cup',values,details:{brewery:beer.brewery,style:beer.style,origin:beer.origin}},'editor')));
  const changed=await readStore('admin');assert.equal(changed.state.beers.find(b=>b.id===beer.id)?.catalogCupId,'other-cup');assert.equal((await data()).plans.find((item:any)=>item.id===saved.plan.id).validity.beerCurrent,false);
  assert.deepEqual(changed.state.kegs,before.state.kegs);assert.deepEqual(changed.state.purchases,before.state.purchases);
 });
 await scenario('cup creation and remembered master version retain permission and conflict rollback',async()=>{
  const source=(await data()).sources[0];
  await db.collection('users').updateOne({_id:'editor' as any},{$set:{allow:editorPermissions.filter(p=>p!=='catalog.edit')}});
  await output((await savePricing({selectedCupId:'C375',catalogCupId:'preparation-cup-C375',rememberCup:true,createCatalogCup:true,expectedBeerVersion:source.beerVersion},'editor')).response,403);
  assert.equal(await db.collection('catalog_cups').countDocuments({id:'preparation-cup-C375'}),0);
  await db.collection('users').updateOne({_id:'editor' as any},{$set:{allow:editorPermissions}});
  await output((await savePricing({selectedCupId:'C375',catalogCupId:'preparation-cup-C375',rememberCup:true,createCatalogCup:true,expectedBeerVersion:'stale'},'editor')).response,409);
  assert.equal(await db.collection('catalog_cups').countDocuments({id:'preparation-cup-C375'}),0);assert.equal(await db.collection('lifecycle_plans').countDocuments(),0);
 });
 await scenario('read, edit and transaction reauthorization permissions are enforced',async()=>{
  await output(await lifecycle.GET(request('/api/lifecycle',undefined,'denied')),403);await output(await lifecycle.GET(request('/api/lifecycle',undefined,'viewer')));
  await output((await savePricing({},'viewer')).response,403);
  const original=Collection.prototype.findOne;(Collection.prototype as any).findOne=async function(this:Collection,filter:any,options:any){const document=await original.call(this,filter,options) as any;if(this.collectionName==='users'&&options?.session&&filter?._id==='editor'&&document)return {...document,allow:LIFECYCLE_READ_PERMISSIONS};return document;};
  try{await output((await savePricing({},'editor')).response,403);}finally{Collection.prototype.findOne=original;}
  assert.equal(await db.collection('lifecycle_plans').countDocuments(),0);
 });
 await scenario('revision, source version, supplier and plan conflicts reject atomically; idempotency preserves saved results',async()=>{
  const key=randomUUID(),saved=await savePricing({},'admin',key),created=await output(saved.response);
  const retry=await output(await lifecycle.POST(request('/api/lifecycle',saved.body,'admin',key)));assert.equal(retry.reused,true);assert.equal(retry.plan.version,1);
  await output(await lifecycle.POST(request('/api/lifecycle',{...saved.body,selectedCupId:'C400'},'admin',key)),409);
  await output(await lifecycle.POST(request('/api/lifecycle',saved.body)),409);
  await output((await savePricing({purchaseVersion:'a'.repeat(64)})).response,409);await output((await savePricing({supplierVersion:999})).response,409);await output((await savePricing({expectedVersion:0})).response,409);
  assert.equal(await db.collection('lifecycle_versions').countDocuments(),1);assert.equal((await data()).revision,created.revision);
 });
 await scenario('unsupported capacity and missing price never default or borrow another order',async()=>{
  const snap=await readStore('admin'),id=snap.state.purchases[0].id;
  await db.collection('purchases').updateOne({_id:id as any},{$set:{liters:10}});await output((await savePricing()).response,400);
  await db.collection('purchases').updateOne({_id:id as any},{$set:{liters:20,purchasePrice:''}});await output((await savePricing()).response,400);assert.equal(await db.collection('lifecycle_plans').countDocuments(),0);
 });
 await scenario('same-ID beer confirmation and poster context require current source and visible price; new pricing never silently reuses an old poster',async()=>{
  const first=await output((await savePricing()).response);await output(await archive(first.plan),409);
  const confirmed=await output(await confirm(first.plan));assert.equal(confirmed.plan.beerConfirmation.snapshot.id,first.plan.beerId);
  const bad=posterPayload(confirmed.plan,confirmed.revision);(bad.draft.edits.attributes as any).hidden=true;await output(await archive(confirmed.plan,false,{draft:bad.draft}),400);
  const stored=await output(await archive(confirmed.plan));assert(stored.plan.poster);assert.equal(stored.plan.poster.assets.png,undefined);
  const changed=await output((await savePricing({selectedCupId:'C400',catalogCupId:'other-cup'})).response);assert.equal(changed.plan.poster,null);assert.equal(changed.plan.beerConfirmation,null);assert.equal((await data()).plans[0].posterArchives.length,1);
 });
 await scenario('cup and poster mapping rejects bypasses and requires a deliberate collaboration theme',async()=>{
  await output((await savePricing({catalogCupId:'other-cup'})).response,400);
  const saved=await output((await savePricing()).response),confirmed=await output(await confirm(saved.plan));
  const wrong=templates.find(t=>t.group==='直杯')!,wrongPayload=posterPayload(confirmed.plan,confirmed.revision);
  wrongPayload.templateId=wrong.id;wrongPayload.draft.templateId=wrong.id;wrongPayload.originalRefs=[wrong.background];
  await output(await archive(confirmed.plan,false,wrongPayload),400);
  const special=templates.find(t=>t.group==='合酿')!,specialPayload=posterPayload(confirmed.plan,confirmed.revision);
  specialPayload.templateId=special.id;specialPayload.draft.templateId=special.id;specialPayload.originalRefs=[special.background];specialPayload.draft.priceField='tagline';specialPayload.draft.edits={tagline:{text:specialPayload.draft.priceText,scale:1,color:'#000000'}} as any;
  await output(await archive(confirmed.plan,false,specialPayload),400);
  const explicit=await output(await archive(confirmed.plan,false,{...specialPayload,draft:{...specialPayload.draft,specialTemplateSelected:true}}));
  assert.equal(explicit.plan.poster.templateId,special.id);
 });
 await scenario('beer master changes make poster stale until same-ID reconfirmation; source cost and cup dictionary changes require repricing',async()=>{
  let saved=await output((await savePricing()).response);saved=await output(await confirm(saved.plan));
  await db.collection('beers').updateOne({_id:saved.plan.beerId as any},{$set:{name:'更新后的同ID资料'}});assert.equal((await data()).plans[0].validity.beerCurrent,false);await output(await archive(saved.plan),409);
  saved=await output(await confirm(saved.plan));assert.equal(saved.plan.beerConfirmation.snapshot.name,'更新后的同ID资料');await output(await archive(saved.plan));
  await db.collection('purchases').updateOne({_id:saved.plan.purchaseId as any},{$set:{purchasePrice:'1200'}});assert.equal((await data()).plans[0].validity.purchaseCurrent,false);
  const latest=(await data()).plans[0];await output(await confirm(latest),409);
 });
 await scenario('PNG/PSD final bytes and all archive versions restore privately; partial receipts, payment, mounting and sold-out preserve same preparation',async()=>{
  let saved=await output((await savePricing()).response);saved=await output(await confirm(saved.plan));saved=await output(await archive(saved.plan,true));
  const firstPoster=saved.plan.poster,second=await output(await archive(saved.plan,true));assert.equal(second.plan.poster.exportVersion,2);
  const history=(await data()).plans[0].posterArchives;assert.deepEqual(history.map((p:any)=>p.exportVersion),[2,1]);
  const asset=history[0].assets.png,download=await assetApi.GET(request(asset.url),{params:Promise.resolve({id:asset.id})});assert.equal(download.status,200);assert.equal(download.headers.get('Cache-Control'),'private, no-store');assert.equal((await download.arrayBuffer()).byteLength,asset.size);
  assert.equal((await assetApi.GET(request(asset.url,undefined,'viewer'),{params:Promise.resolve({id:asset.id})})).status,403);
  let snap=await readStore('admin');const purchase=snap.state.purchases.find(p=>p.id===saved.plan.purchaseId)!;
  const receive=async(key:string)=>{const current=await readStore('admin'),expires=new Date(Date.parse(current.state.businessDay)+30*86400000).toISOString().slice(0,10);return output(await storeApi.POST(request('/api/store',{type:'purchaseReceive',revision:current.revision,payload:{purchaseId:purchase.id,count:1,confirmed:true,arrived:current.state.businessDay,produced:'',expires}},'admin',key)));};
  const part=await receive(randomUUID());assert.equal(part.state.purchases.find((p:any)=>p.id===purchase.id).receiptIds.length,1);assert.equal((await data()).plans[0].validity.purchaseCurrent,true);await receive(randomUUID());
  snap=await readStore('admin');await output(await storeApi.POST(request('/api/store',{type:'purchasePayment',revision:snap.revision,payload:{purchaseId:purchase.id,paymentStatus:'paid'}})));
  const after=(await data()).plans[0];assert.equal(after.validity.purchaseCurrent,true);assert.equal(after.poster.archiveId,second.plan.poster.archiveId);assert.equal(after.purchaseSnapshot.paymentStatus,'unpaid');
  const mutate=async(type:string,payload:unknown)=>{const current=await readStore('admin');return output(await storeApi.POST(request('/api/store',{type,revision:current.revision,payload})));};
  const kegs=(await readStore('admin')).state.kegs.filter(k=>k.purchaseId===purchase.id);assert.equal(kegs.length,2);await mutate('assign',{kegId:kegs[0].id,slot:'A1'});let mounted=await mutate('mount',{kegId:kegs[0].id,tap:1,scannedCode:kegs[0].id,connectionConfirmed:true});const binding=mounted.state.sessions.find((s:any)=>s.kegId===kegs[0].id&&!s.end);assert(binding);await mutate('finish',{kegId:kegs[0].id,sessionId:binding.id});await mutate('assign',{kegId:kegs[1].id,slot:'A1'});mounted=await mutate('mount',{kegId:kegs[1].id,tap:1,scannedCode:kegs[1].id,connectionConfirmed:true});assert.equal(mounted.state.kegs.find((k:any)=>k.id===kegs[0].id).status,'empty');assert.equal(mounted.state.kegs.find((k:any)=>k.id===kegs[1].id).status,'active');assert.equal((await data()).plans[0].poster.archiveId,second.plan.poster.archiveId);
  const backup=await captureBackup(db,client),path=await writeBackup(backup,directory),checked=await readBackup(path);assert.equal(checked.summary.counts.lifecycle_plans,1);assert.equal(checked.summary.counts.lifecycle_assets,4);const restored=await restoreBackup(client,checked,restoreName,database);assert.equal(restored.counts.lifecycle_versions,4);assert.equal(restored.counts.lifecycle_assets,4);const original=await db.collection('lifecycle_assets').findOne({_id:firstPoster.assets.psd.id as any}),copy=await client.db(restoreName).collection('lifecycle_assets').findOne({_id:firstPoster.assets.psd.id as any});assert.deepEqual(copy,original);
 });
 await scenario('malformed file magic and revoked export permission cannot publish assets',async()=>{
  let saved=await output((await savePricing()).response);saved=await output(await confirm(saved.plan));const payload=posterPayload(saved.plan,saved.revision),form=new FormData();form.set('payload',JSON.stringify(payload));form.set('png',new File(['not an image'],'wrong.png',{type:'image/png'}));const response=await lifecycle.POST(new Request(base+'/api/lifecycle',{method:'POST',headers:{Origin:base,Cookie:'taproom_session='+tokens.admin,'Idempotency-Key':randomUUID()},body:form}));await output(response,400);assert.equal(await db.collection('lifecycle_assets').countDocuments(),0);assert.equal(await db.collection('lifecycle_asset_data.files').countDocuments(),0);
 });
 console.log('PASS: lifecycle source/permissions/fences/conflicts/idempotency, exact pricing/cups/beer, private versioned poster bytes, independent receipt/payment, and complete backup restore.');
}finally{await db.dropDatabase();await client.db(restoreName).dropDatabase();await rm(directory,{recursive:true,force:true});await client.close();}
