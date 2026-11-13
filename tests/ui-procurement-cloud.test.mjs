// Real built application, production APIs and an isolated MongoDB replica set.
// Only response loss is simulated: the upstream receipt transaction still runs.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {createWriteStream} from 'node:fs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MongoClient} from 'mongodb';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const uri=process.env.MONGODB_URI;
assert(uri&&new URL(uri).hostname==='127.0.0.1','explicit loopback MongoDB required');
const buildId=(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim();
if(process.env.EXPECTED_BUILD_ID)assert.equal(buildId,process.env.EXPECTED_BUILD_ID);
const evidence=path.resolve(process.env.PROCUREMENT_UI_EVIDENCE_DIR||path.join(root,'outputs/ui-procurement-cloud','attempt-'+Date.now()));
await mkdir(evidence,{recursive:true,mode:0o700});
const database='taproom_procurement_cloud_ui_'+randomUUID().replaceAll('-','');
const client=await new MongoClient(uri).connect(),db=client.db(database);
const {createIndexes}=await import('../scripts/mongo.mjs');
await createIndexes(db);
const hello=await db.admin().command({hello:1});assert(hello.isWritablePrimary&&hello.setName,'writable replica set required');
const listener=createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
const base='http://127.0.0.1:'+port;
const log=createWriteStream(path.join(evidence,'server.log'),{mode:0o600});
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{
 cwd:root,env:{PATH:process.env.PATH||'',MONGODB_URI:uri,MONGODB_DB:database,NEXT_TELEMETRY_DISABLED:'1',APP_DEPLOYMENT_ENV:'test',FEEDBACK_WECOM_ENABLED:'false',SYSTEM_ASSISTANT_ENABLED:'false'},stdio:['ignore','pipe','pipe'],
});server.stdout.pipe(log);server.stderr.pipe(log);
const cases=[],screenshots=[],browserErrors=[],externalRequests=[],providerRequests=[],contexts=[],pageState=new Map();
const supplierA='ui-supplier-A',supplierB='ui-supplier-B';
const identity={username:'ui_owner_'+randomUUID().slice(0,8),password:randomUUID()};
let browser,owner,ownerCookies,currentPage,emptyId,zeroId,datedId,cleanedUp=false;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const nav=page=>page.getByRole('navigation',{name:'系统导航',exact:true});
const editor=page=>page.getByRole('form',{name:'订购单编辑',exact:true});
const receipt=page=>page.getByRole('form',{name:'采购实际收货',exact:true});
const card=(page,id)=>page.getByRole('article',{name:'采购订单 '+id,exact:true});
async function until(run,label,timeout=20000){let last;const end=Date.now()+timeout;while(Date.now()<end){try{if(await run())return;}catch(error){last=error;}await pause(60);}throw Error(label+(last?': '+last.message:''));}
async function scenario(name,run){const started=Date.now();try{await run();cases.push({name,status:'passed',milliseconds:Date.now()-started});console.log('PASS procurement cloud UI: '+name);}catch(error){cases.push({name,status:'failed',milliseconds:Date.now()-started,error:error.message});throw error;}}
async function newPage({cookies=ownerCookies,width=1440}={}){
 const context=await browser.newContext({baseURL:base,viewport:{width,height:width===390?844:1000}});contexts.push(context);if(cookies)await context.addCookies(cookies);
 const state={storeRequests:[],dropNextReceipt:false,lastCommitted:null};
 await context.route('**/*',async route=>{
  const request=route.request(),url=request.url();
  if(/^https?:/.test(url)&&!url.startsWith(base+'/')){externalRequests.push(new URL(url).origin);return route.abort('blockedbyclient');}
  const pathname=new URL(url).pathname;
  if(request.method()==='POST'&&['/api/system-assistant','/api/tap-control','/api/catalog/search','/api/catalog/research','/api/posters/copy'].includes(pathname)){providerRequests.push(pathname);return route.abort('blockedbyclient');}
  if(pathname==='/api/store'&&request.method()==='POST'){
   const body=request.postDataJSON();state.storeRequests.push({body,key:request.headers()['idempotency-key']});
   if(body.type==='purchaseReceive'&&state.dropNextReceipt){state.dropNextReceipt=false;const response=await route.fetch();state.lastCommitted={status:response.status(),body:await response.json()};return route.abort('failed');}
  }
  return route.continue();
 });
 const page=await context.newPage();pageState.set(page,state);currentPage=page;page.setDefaultTimeout(20000);
 page.on('pageerror',error=>browserErrors.push(error.message));page.on('dialog',dialog=>dialog.accept());return page;
}
async function api(page,pathname,method='GET',body){return page.evaluate(async({pathname,method,body})=>{
 const response=await fetch(pathname,{method,headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},...(body===undefined?{}:{body:JSON.stringify(body)})});
 return {status:response.status,body:await response.json()};
},{pathname,method,body});}
async function command(page,type,payload){const state=await api(page,'/api/store');assert.equal(state.status,200);const response=await api(page,'/api/store','POST',{type,payload,revision:state.body.revision});assert.equal(response.status,200,JSON.stringify(response.body));return response.body;}
async function getOrder(id){const value=await db.collection('purchases').findOne({_id:id});assert(value,'existing order '+id);return value;}
async function snapshot(){return Object.fromEntries(await Promise.all(['store_meta','beers','purchases','kegs','tap_sessions','keg_events','idempotency_requests','permission_audit','suppliers'].map(async collection=>[collection,await db.collection(collection).find().sort({_id:1}).toArray()])));}
function postResponse(page,type){return page.waitForResponse(response=>new URL(response.url()).pathname==='/api/store'&&response.request().method()==='POST'&&response.request().postDataJSON().type===type);}
async function orders(page){currentPage=page;await page.goto('/orders');await page.getByRole('heading',{name:'订购单',exact:true}).first().waitFor();await page.getByLabel('搜索订购单',{exact:true}).waitFor();}
async function capture(page,file,label){
 currentPage=page;await page.evaluate(async()=>{window.scrollTo({top:0,left:0,behavior:'instant'});await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
 assert.equal((await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim(),buildId,'screenshots match frozen build');
 const geometry=await page.evaluate(()=>({documentWidth:document.documentElement.scrollWidth,viewportWidth:innerWidth,topbarBottom:document.querySelector('.topbar')?.getBoundingClientRect().bottom,mainTop:document.querySelector('main.main')?.getBoundingClientRect().top}));
 assert(geometry.documentWidth<=geometry.viewportWidth,label+' must not overflow horizontally: '+JSON.stringify(geometry));
 if(geometry.topbarBottom!==undefined&&geometry.mainTop!==undefined)assert(geometry.topbarBottom<=geometry.mainTop+1,label+' toolbar must stay above the main content: '+JSON.stringify(geometry));
 const bytes=await page.screenshot({path:path.join(evidence,file),fullPage:true,animations:'disabled'});
 screenshots.push({file,label,viewport:page.viewportSize(),...geometry,buildId,sha256:createHash('sha256').update(bytes).digest('hex'),nativeScreenshot:true});
}
async function beginNew(page,{beerId='fixed-normal',supplierId=supplierA,count='5',price='',dates={}}={}){
 await page.getByRole('button',{name:'新建订购单',exact:true}).first().click();const form=editor(page);await form.waitFor();
 await form.getByLabel('关联酒款',{exact:true}).selectOption(beerId);
 await form.getByRole('combobox',{name:'供应商 *',exact:true}).selectOption(supplierId);
 await form.getByLabel('采购桶数 *',{exact:true}).fill(count);
 await form.getByLabel('进货价格（元／桶，选填）').fill(price);
 for(const [label,value]of Object.entries(dates))await form.getByLabel(label,{exact:true}).fill(value);
 return form;
}
async function saveEditor(page,type='purchaseCreate'){
 const form=editor(page);await form.getByRole('button',{name:'下一步：核对订购信息',exact:true}).click();
 await form.getByRole('region',{name:'订购信息保存预览',exact:true}).waitFor();
 const pending=postResponse(page,type);await form.getByRole('button',{name:'完成信息核对并保存采购',exact:true}).click();
 const response=await pending;assert.equal(response.status(),200,await response.text());const value=await response.json();await form.waitFor({state:'hidden'});return value;
}
async function showDetail(page,id){const item=card(page,id);await item.waitFor();const button=item.getByRole('button',{name:'查看详情',exact:true});if(await button.count())await button.click();await item.getByRole('region',{name:'订购单详情',exact:true}).waitFor();return item;}

try{
 await until(async()=>{if(server.exitCode!==null)throw Error('Next exited');try{return(await fetch(base+'/api/auth')).status===200;}catch{return false;}},'built server ready',30000);
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 await scenario('standalone route uses existing login and presents the empty order state',async()=>{
  owner=await newPage({cookies:null});await owner.goto('/orders');await owner.getByLabel('账号',{exact:true}).fill(identity.username);await owner.getByLabel('密码',{exact:true}).fill(identity.password);
  await owner.getByRole('button',{name:'创建管理员并开始测试',exact:true}).click();await nav(owner).waitFor();ownerCookies=await owner.context().cookies();
  await owner.getByRole('heading',{name:'还没有订购单',exact:true}).waitFor();
  const entries=await nav(owner).locator('a,button').allTextContents();assert.equal(entries.at(-1)?.trim(),'订购单');assert.equal(entries.at(-2)?.trim(),'我的账号');
  assert.equal(await nav(owner).locator('[aria-current="page"]').innerText(),'订购单');
  assert.deepEqual((await db.collection('beers').find().toArray()).map(row=>row.id).sort(),['fixed-chat','fixed-east','fixed-maao','fixed-normal']);
  for(const [id,name]of[[supplierA,'合成甲供应商'],[supplierB,'合成乙供应商']])await db.collection('suppliers').insertOne({_id:id,name,status:'active',version:1,settlementTerms:'monthly',beerIds:['fixed-normal','fixed-chat','fixed-east','fixed-maao']});
  await capture(owner,'01-orders-empty-desktop.png','独立订购单和末项导航，空列表');
 });
 await scenario('all four optional fields save as unknown and selecting a master cannot create inventory',async()=>{
  await orders(owner);
  const beforeMasters=await db.collection('beers').find().sort({_id:1}).toArray();
  const form=await beginNew(owner);for(const label of ['生产日期（选填）','到期日期（选填）','订单到货日期（选填）'])assert.equal(await form.getByLabel(label,{exact:true}).inputValue(),'');
  await form.getByLabel('查找酒款',{exact:true}).fill('fixed-normal');
  assert.equal(await form.locator('.purchase-beer-picker__option').count(),1);assert.match(await form.getByLabel('已选订购酒款').innerText(),/fixed-normal/);
  assert.equal(await db.collection('kegs').countDocuments(),0);await capture(owner,'02-order-optional-fields-desktop.png','酒款选择复用主档，日期和价格全部选填');
  emptyId=(await saveEditor(owner)).result.purchaseId;const saved=await getOrder(emptyId);
  assert.deepEqual([saved.produced,saved.expires,saved.arrived,saved.purchasePrice],['','','','']);assert.equal(saved.beerId,'fixed-normal');
  assert.equal(await db.collection('kegs').countDocuments(),0);assert.deepEqual(await db.collection('beers').find().sort({_id:1}).toArray(),beforeMasters);
  await owner.reload();await card(owner,emptyId).waitFor();assert.match(await card(owner,emptyId).innerText(),/进货价格未填写/);
 });
 await scenario('known zero differs from unknown and editable orders can clear optional values',async()=>{
  await beginNew(owner,{beerId:'fixed-chat',count:'2',price:'0',dates:{'生产日期（选填）':'2026-10-01','到期日期（选填）':'2099-01-01','订单到货日期（选填）':'2026-10-06'}});
  zeroId=(await saveEditor(owner)).result.purchaseId;assert.equal((await getOrder(zeroId)).purchasePrice,'0');assert.match(await card(owner,zeroId).innerText(),/¥0 /);
  const item=await showDetail(owner,zeroId);await item.getByRole('button',{name:'编辑采购 / 物流',exact:true}).click();const form=editor(owner);
  for(const label of ['生产日期（选填）','到期日期（选填）','订单到货日期（选填）','进货价格（元／桶，选填）'])await form.getByLabel(label).fill('');
  await saveEditor(owner,'purchaseUpdate');const saved=await getOrder(zeroId);assert.deepEqual([saved.produced,saved.expires,saved.arrived,saved.purchasePrice],['','','','']);
  await owner.reload();await card(owner,zeroId).waitFor();assert.match(await card(owner,zeroId).innerText(),/进货价格未填写/);
  const main=await showDetail(owner,emptyId);await main.getByRole('button',{name:'编辑采购 / 物流',exact:true}).click();await editor(owner).getByLabel('订单到货日期（选填）',{exact:true}).fill('2026-10-06');await saveEditor(owner,'purchaseUpdate');
  assert.equal((await getOrder(emptyId)).arrived,'2026-10-06');assert.equal(await db.collection('kegs').countDocuments(),0);
 });
 await scenario('order details and explicit payment confirmation keep logistics and receipt progress independent',async()=>{
  const item=await showDetail(owner,emptyId);await item.getByRole('button',{name:'标记已付',exact:true}).click();
  const confirm=owner.getByRole('region',{name:'付款状态核对',exact:true});await confirm.waitFor();assert.equal((await getOrder(emptyId)).paymentStatus,'unpaid');
  const pending=postResponse(owner,'purchasePayment');await confirm.getByRole('button',{name:'确认标记已付',exact:true}).click();assert.equal((await pending).status(),200);await confirm.waitFor({state:'hidden'});
  const saved=await getOrder(emptyId);assert.equal(saved.paymentStatus,'paid');assert.equal(saved.logistics,'reserved');assert.equal(saved.receiptIds.length,0);
  const created=await command(owner,'purchaseCreate',{beerId:'fixed-east',supplierId:supplierB,liters:30,count:3,purchasePrice:'199.99',produced:'2026-10-01',expires:'2099-01-01',arrived:'2026-10-07',logistics:'transit',paymentStatus:'paid'});datedId=created.result.purchaseId;
  await orders(owner);await showDetail(owner,datedId);await capture(owner,'03-orders-details-desktop.png','原订单列表与详情，付款和物流独立显示');
 });
 await scenario('search, payment, logistics and receipt-stage filters compose and distinguish no results from no orders',async()=>{
  const search=owner.getByLabel('搜索订购单',{exact:true});
  for(const [term,id]of[['正常人',emptyId],['合成乙供应商',datedId],[zeroId,zeroId]]){await search.fill(term);assert.equal(await owner.locator('[data-purchase-id]').count(),1);await card(owner,id).waitFor();}
  await search.fill('没有这笔订购合成样例');await owner.getByRole('heading',{name:'没有符合条件的订购单',exact:true}).waitFor();assert.equal(await owner.getByRole('heading',{name:'还没有订购单',exact:true}).count(),0);
  await owner.getByRole('button',{name:'清空条件',exact:true}).first().click();assert.equal(await owner.locator('[data-purchase-id]').count(),3);
  await owner.getByLabel('筛选付款状态',{exact:true}).selectOption('paid');assert.equal(await owner.locator('[data-purchase-id]').count(),2);
  await owner.getByLabel('筛选采购物流',{exact:true}).selectOption('transit');assert.equal(await owner.locator('[data-purchase-id]').count(),1);await card(owner,datedId).waitFor();
  await owner.getByRole('tab',{name:/^部分到货/}).click();await owner.getByRole('heading',{name:'没有符合条件的订购单',exact:true}).waitFor();
  await owner.getByRole('button',{name:'清空条件',exact:true}).first().click();assert.equal(await owner.getByLabel('筛选付款状态',{exact:true}).inputValue(),'');assert.equal(await owner.locator('[data-purchase-id]').count(),3);
 });
 await scenario('order details, direct receipt links and former procurement links reach the same stored order without writing',async()=>{
  const before=await snapshot();
  await owner.goto('/orders?purchaseId='+encodeURIComponent(emptyId));await card(owner,emptyId).getByRole('region',{name:'订购单详情',exact:true}).waitFor();
  for(const pathname of ['/orders?receivePurchaseId='+zeroId,'/procurement?receivePurchaseId='+zeroId,'/?view=procurement&receivePurchaseId='+zeroId]){
   await owner.goto(pathname);await receipt(owner).waitFor();
   assert.equal(new URL(owner.url()).pathname,'/orders');assert.equal(await receipt(owner).getByLabel('本次实际到货桶数',{exact:true}).inputValue(),'');
   assert.match(await receipt(owner).innerText(),new RegExp(zeroId));assert.equal(await nav(owner).locator('[aria-current="page"]').innerText(),'订购单');
   await receipt(owner).getByRole('button',{name:'取消收货',exact:true}).click();
  }
  assert.deepEqual(await snapshot(),before,'opening any old or new link cannot create an order or receive stock');
  await orders(owner);
 });
 await scenario('partial receipt requires an actual quantity, keeps batch dates separate and safely retries a lost successful response',async()=>{
  await card(owner,emptyId).getByRole('button',{name:'实际到店收货',exact:true}).click();const form=receipt(owner),quantity=form.getByLabel('本次实际到货桶数',{exact:true});await form.waitFor();
  assert.equal(await quantity.inputValue(),'');assert.equal(await form.getByLabel('本次实际到货日期（选填）',{exact:true}).inputValue(),'','order date cannot silently fill actual batch date');
  const before=await snapshot();await quantity.fill('6');assert(await form.getByRole('button',{name:'确认收货',exact:true}).isDisabled());assert.deepEqual(await snapshot(),before);
  await quantity.fill('2');await form.getByLabel('本次实际到货日期（选填）',{exact:true}).fill('2026-10-17');await form.getByLabel('批次（选填）',{exact:true}).fill('合成首批');
  await form.getByRole('region',{name:'本次采购收货预览',exact:true}).waitFor();await quantity.press('Enter');assert.deepEqual(await snapshot(),before,'Enter previews without executing');
  await capture(owner,'04-partial-receipt-preview-desktop.png','本次2桶，订购5桶、累计与剩余分开核对');
  const state=pageState.get(owner);state.dropNextReceipt=true;await form.getByRole('button',{name:'确认收货 2桶',exact:true}).click();
  await form.getByRole('alert',{name:'采购收货结果未确认',exact:true}).waitFor();assert.equal(state.lastCommitted.status,200);assert(await quantity.isDisabled());
  const once=await snapshot(),saved=await getOrder(emptyId);assert.equal(saved.receiptIds.length,2);assert.equal(saved.paymentStatus,'paid');assert.equal(saved.logistics,'reserved');assert.equal(saved.arrived,'2026-10-06');
  const firstBatch=await db.collection('kegs').find({purchaseId:emptyId}).toArray();assert(firstBatch.every(row=>row.arrived==='2026-10-17'&&row.batch==='合成首批'&&row.expires===''&&row.purchasePrice===''));
  await capture(owner,'05-receipt-result-unknown-desktop.png','实际提交后丢回执，保留相同操作安全重试');
  await form.getByRole('button',{name:'重试本次相同收货操作',exact:true}).click();await form.waitFor({state:'hidden'});
  assert.deepEqual(await snapshot(),once,'same operation retry has no second stock effect');
  const posts=state.storeRequests.filter(row=>row.body.type==='purchaseReceive'&&row.body.payload.purchaseId===emptyId);assert.equal(posts.length,2);assert.equal(posts[0].key,posts[1].key);assert.deepEqual(posts[0].body.payload,posts[1].body.payload);
  await owner.reload();const item=await showDetail(owner,emptyId);assert.equal(await item.getByRole('button',{name:'编辑采购 / 物流',exact:true}).count(),0,'received orders remain protected from edit');
  await capture(owner,'06-partial-orders-desktop.png','已付订单部分到货，付款和剩余未收独立保留');
 });
 await scenario('a second final delivery creates only the remaining three even when the final button is clicked twice',async()=>{
  await card(owner,emptyId).getByRole('button',{name:'实际到店收货',exact:true}).click();const form=receipt(owner);await form.getByLabel('本次实际到货桶数',{exact:true}).fill('3');await form.getByLabel('本次实际到货日期（选填）',{exact:true}).fill('2026-10-19');await form.getByLabel('批次（选填）',{exact:true}).fill('合成次批');
  await form.getByRole('button',{name:'确认收货 3桶',exact:true}).evaluate(button=>{button.click();button.click();});
  await form.waitFor({state:'hidden'});const saved=await getOrder(emptyId);assert.equal(saved.receiptIds.length,5);assert.equal(new Set(saved.receiptIds).size,5);assert.equal(saved.paymentStatus,'paid');assert.equal(saved.logistics,'arrived');assert.equal(saved.arrived,'2026-10-06');
  assert.equal(await db.collection('kegs').countDocuments({purchaseId:emptyId}),5);assert.equal(await db.collection('kegs').countDocuments({purchaseId:emptyId,arrived:'2026-10-17'}),2);assert.equal(await db.collection('kegs').countDocuments({purchaseId:emptyId,arrived:'2026-10-19'}),3);assert.equal(await db.collection('beers').countDocuments(),4);
  await owner.reload();const item=await showDetail(owner,emptyId);assert.match(await item.innerText(),/已收齐/);assert.equal(await item.getByRole('button',{name:'实际到店收货',exact:true}).count(),0);
 });
 await scenario('purchase viewing without inventory viewing reaches the route and cannot read or mutate protected data',async()=>{
  const username='ui_viewer_'+randomUUID().slice(0,8),initialPassword=randomUUID(),password=randomUUID();
  const created=await api(owner,'/api/team','POST',{name:'合成订购只读',username,password:initialPassword,templateId:'readonly',allow:['purchase.view'],deny:[]});assert.equal(created.status,200,JSON.stringify(created.body));
  const viewer=await newPage({cookies:null});await viewer.goto('/orders');
  let response=await api(viewer,'/api/auth','POST',{action:'login',username,password:initialPassword});assert.equal(response.status,200);
  assert.equal((await api(viewer,'/api/store')).status,403,'initial password still blocks business data');
  assert.equal((await api(viewer,'/api/account','PATCH',{currentPassword:initialPassword,newPassword:password})).status,200);
  assert.equal((await api(viewer,'/api/auth','POST',{action:'login',username,password})).status,200);
  await orders(viewer);const data=await api(viewer,'/api/store');assert.equal(data.status,200);assert.equal(data.body.state.purchases.length,3);
  for(const key of ['kegs','sessions','events','counts','reports','beers'])assert.deepEqual(data.body.state[key],[],key+' is not granted');
  assert(data.body.state.purchases.every(item=>item.supplierName===undefined&&item.supplierId===undefined));assert.equal(await viewer.getByRole('button',{name:'新建订购单',exact:true}).count(),0);
  assert.equal(await viewer.getByRole('button',{name:'实际到店收货',exact:true}).count(),0);assert.equal(await nav(viewer).getByText('实物库存',{exact:true}).count(),0);
  const before=await snapshot();for(const type of ['purchaseCreate','purchaseUpdate','purchasePayment','purchaseReceive'])assert.equal((await api(viewer,'/api/store','POST',{type,revision:data.body.revision,payload:{purchaseId:zeroId,confirmed:true}})).status,403);
  assert.deepEqual(await snapshot(),before);await viewer.reload();await viewer.getByRole('heading',{name:'订购单',exact:true}).first().waitFor();assert.equal(new URL(viewer.url()).pathname,'/orders');
  await capture(viewer,'07-orders-view-only-desktop.png','仅订购查看权限可访问，酒款及供应商资料保持受限');
 });
 await scenario('procurement and physical inventory retain synchronized concise order overviews',async()=>{
  await owner.goto('/procurement');await owner.getByRole('heading',{name:'采购与到货',exact:true}).first().waitFor();const overview=owner.getByRole('region',{name:'采购待到货概览',exact:true});await overview.waitFor();
  assert.match(await overview.innerText(),/累计实收\s*5\s*桶/);assert.match(await overview.innerText(),/已收齐订单\s*1\s*笔/);assert.equal(await owner.getByLabel('搜索订购单',{exact:true}).count(),0,'complete order management belongs to orders');
  await capture(owner,'08-procurement-overview-desktop.png','采购与到货页沿用同一采购数据概览');
  await owner.goto('/?view=stock');await owner.getByRole('heading',{name:'冷库库存',exact:true}).waitFor();await owner.getByRole('region',{name:'采购待到货概览',exact:true}).waitFor();assert.equal(await owner.locator('.stock-row').count(),5);await capture(owner,'09-stock-overview-desktop.png','库存仅显示实际收货，附精简采购概览');
 });
 await scenario('direct intake labels all four optional fields and saves unknown values through its original confirmation flow',async()=>{
  await owner.getByRole('button',{name:'酒桶入库',exact:true}).click();const dialog=owner.getByRole('dialog');await dialog.waitFor();
  for(const label of ['生产日期（选填）','到期日期（选填）','到货日期（选填）','进货价格（选填，元/桶）']){const field=dialog.getByLabel(label,{exact:true});assert.equal(await field.inputValue(),'');assert.equal(await field.getAttribute('required'),null);}
  await dialog.getByLabel('到货桶数',{exact:true}).fill('1');await dialog.getByLabel('每桶容量 L',{exact:true}).fill('20');await capture(owner,'10-direct-intake-optional-desktop.png','原酒桶入库弹窗明确四字段选填');
  await dialog.getByRole('button',{name:'下一步：核对信息',exact:true}).click();const pending=postResponse(owner,'receive');await dialog.getByRole('button',{name:'确认入库并准备标签',exact:true}).click();const response=await pending;assert.equal(response.status(),200,await response.text());const value=await response.json();
  const saved=await db.collection('kegs').findOne({_id:value.result.ids[0]});assert(saved);assert.deepEqual([saved.produced,saved.expires,saved.arrived,saved.purchasePrice],['','','','']);assert.equal(await db.collection('beers').countDocuments(),4);
  await owner.keyboard.press('Escape');
 });
 await scenario('the existing multi-beer entry stays in orders and its preview preserves the same master records without receiving inventory',async()=>{
  await orders(owner);await owner.getByRole('tab',{name:'单据信息核对',exact:true}).click();
  await owner.getByRole('button',{name:'新建多酒款订购单',exact:true}).click();const builder=owner.getByRole('region',{name:'多酒款订购单',exact:true});await builder.waitFor();
  await builder.getByLabel('订购单号 / 内部识别名',{exact:true}).fill('合成核对预览，不提交');
  for(const [index,beerId]of[[1,'fixed-normal'],[2,'fixed-chat']]){
   await builder.getByLabel(`明细 ${index} 酒款`,{exact:true}).selectOption(beerId);await builder.getByLabel(`明细 ${index} 供应商`,{exact:true}).selectOption(supplierA);
   await builder.getByLabel(`明细 ${index} 容量`,{exact:true}).fill('20');await builder.getByLabel(`明细 ${index} 桶数`,{exact:true}).fill('1');assert.equal(await builder.getByLabel(`明细 ${index} 进货价`,{exact:true}).inputValue(),'');
  }
  const before=await snapshot();await builder.getByRole('button',{name:'逐款核对后继续',exact:false}).click();await builder.getByRole('heading',{name:'核对整张订购单',exact:true}).waitFor();assert.deepEqual(await snapshot(),before);
  await capture(owner,'16-existing-multi-beer-preview-desktop.png','原多酒款登记入口集中到订购单，预览不创建订单或库存');await builder.getByRole('button',{name:'取消',exact:true}).click();
 });
 await scenario('390px orders, details, optional fields, procurement and intake fit and preserve the selected final navigation item',async()=>{
  const mobile=await newPage({width:390});await orders(mobile);
  await until(()=>nav(mobile).evaluate(element=>{const a=element.getBoundingClientRect(),b=element.querySelector('[aria-current="page"]')?.getBoundingClientRect();return b&&b.left>=a.left-1&&b.right<=a.right+1;}),'last selected mobile entry remains visible');
  await capture(mobile,'11-orders-mobile.png','390px订购单列表和末项选中导航');await showDetail(mobile,emptyId);await capture(mobile,'12-order-detail-mobile.png','390px订购单详情与实收进度');
  await beginNew(mobile,{beerId:'fixed-east',supplierId:supplierB,count:'1'});await capture(mobile,'13-order-optional-mobile.png','390px订购表单与酒款选择');await editor(mobile).getByRole('button',{name:'取消采购编辑',exact:true}).click();
  await mobile.goto('/procurement');await mobile.getByRole('heading',{name:'采购与到货',exact:true}).first().waitFor();await capture(mobile,'14-procurement-mobile.png','390px采购与到货概览');
  await mobile.goto('/?view=stock');await mobile.getByRole('heading',{name:'冷库库存',exact:true}).waitFor();await mobile.getByRole('button',{name:'酒桶入库',exact:true}).click();await mobile.getByRole('dialog').waitFor();await capture(mobile,'15-direct-intake-mobile.png','390px四字段选填入库弹窗');await mobile.keyboard.press('Escape');
 });
 assert.deepEqual(browserErrors,[]);assert.deepEqual(externalRequests,[]);assert.deepEqual(providerRequests,[]);
}catch(error){process.exitCode=1;console.error(error.stack);if(currentPage&&!currentPage.isClosed()){await currentPage.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});await writeFile(path.join(evidence,'failure-aria.txt'),await currentPage.locator('body').ariaSnapshot().catch(()=>'Unavailable'),{mode:0o600});}}
finally{
 const chromiumVersion=browser?.version();for(const context of contexts)await context.close().catch(()=>{});await browser?.close();server.kill('SIGTERM');await new Promise(resolve=>{if(server.exitCode!==null)resolve();else{server.once('exit',resolve);setTimeout(()=>{server.kill('SIGKILL');resolve();},5000).unref();}});log.end();
 assert(/^taproom_procurement_cloud_ui_[a-f0-9]{32}$/.test(database));await db.dropDatabase();cleanedUp=true;await client.close();
 const result={schema:'taproom-ui-procurement-cloud-v1',createdAt:new Date().toISOString(),buildId,database,chromium:chromiumVersion,cases,screenshots,browserErrors,externalRequests,providerRequests,cleanedUp,limitations:['Isolated synthetic MongoDB replica-set database only; existing user services and data were not accessed.','Linux Chromium at 1440px and 390px; no physical phone or Safari acceptance.','Successful-response loss is simulated at the browser boundary after the real server commit; repeat payload and idempotency key are verified.','No model, ASR, OCR, search, paid service or external message call.']};
 await writeFile(path.join(evidence,'results.json'),JSON.stringify(result,null,2)+'\n',{mode:0o600});console.log(`Procurement cloud UI: ${cases.filter(row=>row.status==='passed').length} passed, ${cases.filter(row=>row.status==='failed').length} failed; ${screenshots.length} screenshots; isolated database cleaned ${cleanedUp}. Evidence: ${evidence}`);
}
