// Run after the test build with an explicit disposable loopback Mongo replica set.
// node --import tsx tests/store-workspace-clarity-ui.test.mjs
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {setTimeout as wait} from 'node:timers/promises';

const uri=process.env.MONGODB_URI;
assert(uri&&/^mongodb:\/\/127\.0\.0\.1:\d+\/(?:\?|$)/.test(uri),'Disposable local MongoDB required');
const dbName='taproom_store_ui_'+randomUUID().replaceAll('-','');
process.env.MONGODB_DB=dbName;
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const {createIndexes,getDb,getClient}=await import('../scripts/mongo.mjs');
const {initializeStore}=await import('../db/store.ts');
const {passwordHash}=await import('../lib/auth.ts');
const build=(await readFile('.next/BUILD_ID','utf8')).trim();
const db=await getDb();
assert.equal(db.databaseName,dbName);
const socket=createServer();
await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
const port=socket.address().port;
await new Promise(resolve=>socket.close(resolve));
const origin='http://127.0.0.1:'+port;
const env=Object.fromEntries(['PATH','HOME','TMPDIR','LANG'].map(key=>[key,process.env[key]]));
const accounts=new Map(),errors=[];
let browser,server;
const exact=name=>({name,exact:true});
async function scenario(name,work){
 await work();
 console.log('PASS '+name);
}
async function newPage(id,width=390){
 const context=await browser.newContext({locale:'zh-CN',reducedMotion:'reduce',viewport:{width,height:844}});
 await context.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.origin===origin||['blob:','data:'].includes(url.protocol))return route.continue();
   errors.push('Unexpected external request '+url.origin);return route.abort();
 });
 if(id){
   const response=await context.request.post(origin+'/api/auth',{headers:{Origin:origin},data:{action:'login',...accounts.get(id)}});
   assert.equal(response.status(),200);
 }
 const page=await context.newPage();
 page.setDefaultTimeout(9000);
 page.on('pageerror',error=>errors.push(error.message));
 return page;
}
async function visit(page,route){
 await page.goto(origin+route);
 await page.locator('.system-sidebar').waitFor();
}
async function fit(page){
 await page.evaluate(()=>document.fonts.ready);
 await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth+1);
}
async function assertNavigation(page){
 await page.waitForFunction(()=>{
   const primary=document.querySelector('.system-navigation-primary');
   const active=primary.querySelector('[aria-current=page]')?.getBoundingClientRect();
   const rail=primary.getBoundingClientRect();
   const more=document.querySelector('.system-more-toggle')?.getBoundingClientRect();
   return active&&rail.width>0&&active.left>=rail.left-1&&active.right<=rail.right+1&&more&&more.left>=rail.right-1&&more.right<=innerWidth;
 });
}
try{
 await createIndexes(db);
 await initializeStore();
 for(const [id,name,template] of [['admin','主管','owner'],['dev','林晓','developer'],['manager','小周','manager'],['staff','小安','staff'],['read','阿文','readonly']]){
   const password=randomUUID(),username='sample_'+id;
   accounts.set(id,{username,password});
   await db.collection('users').insertOne({
     _id:id,username,displayName:name,role:id==='admin'?'admin':'staff',
     templateId:id==='dev'?'readonly':template,accountType:id==='dev'?'developer':'internal',
     passwordHash:passwordHash(password),permissionVersion:0,passwordVersion:0,createdAt:new Date(),
     ...(id==='read'?{allow:['inventory.view','beer.view','report.view','purchase.view','catalog.view','supplier.view']}:{}),
   });
 }
 await db.collection('suppliers').insertOne({_id:'sample-brewery',name:'合成供应商',beerIds:['fixed-normal','fixed-chat'],status:'active',version:1,settlementTerms:'cash'});
 server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{
   env:{...env,MONGODB_URI:uri,MONGODB_DB:dbName,APP_SESSION_COOKIE_NAME:'store_ui_'+port,APP_DEPLOYMENT_ENV:'test',
     APP_SECURE_COOKIES:'false',NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',
     V084_DEVELOPMENT_SERVICE_MODE:'synthetic',V084_DEVELOPMENT_BUILD_ID:build,
     FEEDBACK_WECOM_ENABLED:'false',FEISHU_APPROVAL_ENABLED:'false'},
   stdio:['ignore','ignore','inherit'],
 });
 for(let i=0;i<80;i++){if(await fetch(origin+'/api/auth').then(response=>response.ok).catch(()=>false))break;await wait(150);}
 const runtime=await fetch(origin+'/api/runtime').then(response=>response.json());
 assert.equal(runtime.serviceMode,'synthetic');assert.equal(runtime.buildId,build);assert.equal(runtime.environment,'test');
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const dev=await newPage('dev',1440),api=dev.context().request;
 const state=await api.get(origin+'/api/store').then(response=>response.json());
 assert(state.me.isDeveloper);
 const day=state.state.businessDay;
 const saved=await api.post(origin+'/api/procurement/orders',{headers:{Origin:origin,'Idempotency-Key':randomUUID()},data:{
   number:'合成订购单',revision:state.revision,confirmed:true,orderDate:day,orderNote:'合成备货',lines:['fixed-normal','fixed-chat'].map((beerId,i)=>({
     beerId,supplierId:'sample-brewery',supplierVersion:1,liters:20,count:2-i,purchasePrice:i?'490':'680',
     labelPrice:i?'490':'680',logistics:'reserved',settlementTerms:'cash',expectedArrival:day,
   })),
 }});
 assert(saved.ok(),await saved.text());
 const orderId=(await saved.json()).result.orderId;
 const snapshot=await api.get(origin+'/api/store').then(response=>response.json());

 await scenario('窄屏切换可见选中项，更多固定可达，保留横滑和键盘关闭',async()=>{
   await visit(dev,'/orders');
   await dev.getByText('共 1 笔订单',{exact:true}).waitFor();
   for(const width of [390,320,700]){
     await dev.setViewportSize({width,height:844});await fit(dev);await assertNavigation(dev);
   }
   await dev.setViewportSize({width:390,height:844});
   const primary=dev.locator('.system-navigation-primary');
   await primary.evaluate(node=>node.scrollLeft=node.scrollWidth);
   await dev.waitForFunction(()=>document.querySelector('.system-navigation-primary').scrollLeft>100);
   const more=dev.locator('.system-more-toggle');
   await more.click();await dev.locator('#system-more-navigation').waitFor();
   await dev.keyboard.press('Escape');assert.equal(await more.getAttribute('aria-expanded'),'false');
   assert(await more.evaluate(node=>node===document.activeElement));
   assert.equal(await dev.getByRole('button',exact('查看上次草稿')).count(),0);
   assert.equal(await dev.getByRole('button',exact('清空筛选')).count(),0);
   await dev.getByLabel('搜索订购单').fill('没有匹配');
   await dev.getByRole('button',exact('清空筛选')).click();
   assert.equal(await dev.getByLabel('搜索订购单').inputValue(),'');
 });
 await scenario('空表单不拦截，编辑后保护草稿，恢复和取消不串单',async()=>{
   await visit(dev,'/preparation');
   const choose=dev.getByLabel('选择准备订单',{exact:true}),form=dev.locator('.preorder-form');
   const number=form.getByLabel('订购单号 / 内部识别名',{exact:true});
   await number.waitFor();await assertNavigation(dev);
   assert(await choose.isEnabled());assert(await dev.evaluate(()=>scrollY<30));
   assert.equal(await form.getByRole('button',exact('查看上次草稿')).count(),0);
   assert(await dev.evaluate(()=>window.dispatchEvent(new Event('taproom:navigate',{cancelable:true}))));
   await choose.selectOption('order:'+orderId);
   await dev.locator('.prep-stage[data-stage=information]').waitFor();
   assert.equal(await form.count(),0);
   await dev.getByRole('button',exact('创建订购单')).click();
   await number.fill('仅本机草稿');
   await dev.waitForFunction(()=>document.querySelector('[aria-label="选择准备订单"]').disabled);
   dev.once('dialog',dialog=>dialog.dismiss());
   assert.equal(await dev.evaluate(()=>window.dispatchEvent(new Event('taproom:navigate',{cancelable:true}))),false);
   dev.once('dialog',dialog=>dialog.accept());
   await dev.reload();await number.waitFor();
   const restore=form.getByRole('button',exact('查看上次草稿'));
   await restore.waitFor();
   await form.getByRole('button',exact('取消')).click();
   await dev.getByRole('button',exact('查看上次草稿')).click();
   assert.equal(await number.inputValue(),'仅本机草稿');
   dev.once('dialog',dialog=>dialog.accept());
   await form.getByRole('button',exact('取消')).click();
   await form.waitFor({state:'detached'});
   assert.equal(await dev.getByRole('button',exact('查看上次草稿')).count(),0);
   assert(await choose.isEnabled());
 });
 await scenario('日历金额、单一反馈入口、版本详情与工作台返回地址',async()=>{
   await visit(dev,'/order-calendar');
   const cell=dev.locator('.preorder-grid .has-orders').first();
   await cell.waitFor();await assertNavigation(dev);
   assert.match(await cell.getAttribute('aria-label'),/¥1,850\.00/);
   assert.equal((await cell.locator('.calendar-amount').innerText()).trim(),'¥1850');
   await cell.click();await dev.getByText('当日待付 ¥1,850.00',{exact:true}).waitFor();
   await dev.evaluate(()=>window.scrollTo(0,0));
   await dev.locator('[data-feedback-visible]').waitFor();
   assert.equal(await dev.locator('.feedback-widget-trigger:visible').count(),0);
   assert.equal(await dev.locator('.development-journey:visible').count(),0);
   await dev.locator('.build-identity-commit summary').first().click();
   await dev.locator('.build-details:visible').first().waitFor();await fit(dev);
   await dev.setViewportSize({width:320,height:725});
   await visit(dev,'/feedback');await dev.locator('.feedback-panel').waitFor();await fit(dev);
   await visit(dev,'/account');await dev.getByText('sample_dev',{exact:true}).waitFor();await fit(dev);
   assert.equal(await dev.locator('.workspace-profile h2').first().innerText(),'林晓');
   assert.equal(await dev.locator('.workspace-profile header a').getAttribute('href'),'/tap-control');
   const field=dev.getByLabel('新密码',{exact:true});
   await field.fill('temporary-field');
   let reads=0;
   const track=request=>{if(request.method()==='GET'&&new URL(request.url()).pathname==='/api/account')reads++;};
   dev.on('request',track);
   const refresh=dev.getByRole('button',exact('刷新数据'));
   await refresh.click();await dev.waitForFunction(()=>!document.querySelector('[aria-label="刷新数据"]').disabled);
   dev.off('request',track);
   assert.equal(reads,1);
   assert.equal(await field.inputValue(),'temporary-field');
   await field.fill('');
 });
 await scenario('未生成日报和未同步销量不误报，酒板只留一次刷新',async()=>{
   await visit(dev,'/?view=reports');
   await dev.getByText('结束营业后生成当日日报',{exact:true}).waitFor();
   await dev.getByText(/暂无同步记录，收款和销量待核对/).waitFor();
   assert.equal(await dev.getByRole('button',{name:/更新已有日报|载入演示库存/}).count(),0);
   assert.equal(await dev.getByRole('button',exact('结束营业')).count(),1);
   await visit(dev,'/boards');await dev.locator('.board-live-card').first().waitFor();
   assert.equal(await dev.getByRole('button',{name:/刷新酒板|刷新数据/}).count(),1);
   await dev.getByRole('button',exact('刷新酒板')).click();
 });
 await scenario('店长、店员和只读岗位的身份及操作按授权显示',async()=>{
   const manager=await newPage('manager'),staff=await newPage('staff'),reader=await newPage('read');
   await visit(manager,'/tap-control');await manager.getByRole('button',{name:/我的账号.*店长/}).waitFor();
   await manager.locator('#assistant-demand').waitFor();
   assert.equal(await manager.locator('.tc-tabs [role=tab]').count(),3);
   await visit(staff,'/tap-control');await staff.locator('#assistant-demand').waitFor();
   assert.equal(await staff.locator('.tc-tabs [role=tab]').count(),0);
   assert.equal(await staff.locator('.assistant-order-manual').count(),0);
   assert.equal(await staff.getByRole('button',exact('打开语音录入')).count(),0);
   await staff.locator('#assistant-demand').fill('8号酒头临时下枪，原因：清洗管路');
   assert(await staff.getByRole('button',exact('核对并预览')).isEnabled());
   await visit(reader,'/?view=taps');await reader.getByRole('button',{name:/我的账号.*只读岗位/}).waitFor();
   assert.equal(await reader.getByText('选择酒桶上枪',{exact:true}).count(),0);
   assert.equal(await reader.locator('.tap-card:disabled').count(),20);
   assert.equal(await reader.getByRole('button',exact('酒桶入库')).count(),0);
   assert.equal(await reader.getByRole('button',exact('扫码查询')).count(),1);
   await visit(reader,'/system-management');
   await reader.getByRole('button',exact('供应商管理')).waitFor();
   await reader.getByLabel('搜索供应商').waitFor();
   assert.equal(await reader.getByRole('button',{name:/供应商账号|供应商提交记录|员工与权限|数据看板/}).count(),0);
   assert.equal(await reader.locator('.supplier-internal-links').count(),0);
   await visit(dev,'/system-management');
   await dev.getByRole('heading',exact('门店数据看板')).waitFor();await fit(dev);
   assert.equal(await dev.getByRole('button',exact('刷新数据')).count(),1);
   for(const tab of ['供应商账号','供应商提交记录','员工与权限','供应商管理']){
     assert.equal(await dev.getByRole('button',exact(tab)).count(),1);
   }
   const updated=dev.waitForResponse(response=>new URL(response.url()).pathname==='/api/system-management'&&response.request().method()==='GET');
   await dev.getByRole('button',exact('刷新数据')).click();assert((await updated).ok());
 });
 const after=await api.get(origin+'/api/store').then(response=>response.json());
 assert.deepEqual(after.state,snapshot.state,'Browsing, restoring and cancelling should not change store facts');
 assert.deepEqual(errors,[]);
} finally {
 await browser?.close();
 if(server&&server.exitCode===null){
   server.kill('SIGTERM');
   await Promise.race([new Promise(resolve=>server.once('exit',resolve)),wait(3000)]);
 }
 if(db.databaseName===dbName)await db.dropDatabase();
 await (await getClient()).close();
}
