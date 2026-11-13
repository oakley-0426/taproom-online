// Build first. Runs real APIs against a new loopback-only, disposable replica-set database.
// Required: MONGODB_URI. Optional: PLAYWRIGHT_MODULE, CHROME_PATH, EXPECTED_BUILD_ID,
// PRICING_LOW_COST_UI_EVIDENCE. No existing application or business database is reused.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {MongoClient} from 'mongodb';

const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),uri=process.env.MONGODB_URI;
assert(uri&&['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'An explicit loopback test replica set is required.');
assert(!(await readdir(root)).some(name=>(/^\.env/i.test(name)&&name!=='.env.example')||name==='.npmrc'),'Use a checkout without real root configuration.');
const database='taproom_pricing_low_cost_ui_'+randomUUID().replaceAll('-','');
const evidence=path.resolve(process.env.PRICING_LOW_COST_UI_EVIDENCE||path.join(root,'outputs',database));
await mkdir(evidence,{recursive:true,mode:0o700});
const buildId=(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim();
if(process.env.EXPECTED_BUILD_ID)assert.equal(buildId,process.env.EXPECTED_BUILD_ID);
const client=await new MongoClient(uri,{serverSelectionTimeoutMS:5000}).connect(),db=client.db(database);
const hello=await db.admin().command({hello:1});assert(hello.setName&&hello.isWritablePrimary,'A writable replica set is required.');
const {createIndexes}=await import('../scripts/mongo.mjs');await createIndexes(db);
const socket=createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
const base='http://127.0.0.1:'+port,log=createWriteStream(path.join(evidence,'server.log'),{mode:0o600}),env={};
for(const key of ['PATH','HOME','TMPDIR','LANG','LC_ALL'])if(process.env[key])env[key]=process.env[key];
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...env,NODE_ENV:'production',MONGODB_URI:uri,MONGODB_DB:database,APP_DEPLOYMENT_ENV:'test',APP_SESSION_COOKIE_NAME:'taproom_price_ui_'+randomUUID().slice(0,8),NEXT_TELEMETRY_DISABLED:'1',SYSTEM_ASSISTANT_ENABLED:'false',TAP_CONTROL_TENCENT_ENABLED:'false',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false'},stdio:['ignore','pipe','pipe']});
server.stdout.pipe(log);server.stderr.pipe(log);
const cases=[],browserErrors=[],consoleErrors=[],expectedConsoleWarnings=[],external=[],ids=['C330','C355','C375','C400','C440','CAN'];
const platformBeforeUnloadWarning="Blocked attempt to show a 'beforeunload' confirmation panel for a frame that never had a user gesture since its load.";
const custom={C330:'46.5',C355:'47',C375:'48',C400:'49',C440:'50',CAN:'51.25'};
let browser,page,supplierId,low20,low30,low293,high20,cleanedUp=false;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,message,timeout=30000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{if(await check())return;}catch(error){last=error;}await delay(120);}throw Error(message+(last?': '+last.message:''));}
async function scenario(name,work){const start=Date.now();try{await work();cases.push({name,status:'passed',milliseconds:Date.now()-start});console.log('PASS pricing low-cost UI: '+name);}catch(error){cases.push({name,status:'failed',milliseconds:Date.now()-start,error:error.message});throw error;}}
async function api(url,method='GET',data){const response=await page.request.fetch(base+url,{method,headers:{Origin:base,...(data?{'Content-Type':'application/json','Idempotency-Key':randomUUID()}:{})},...(data?{data}:{})});const value=await response.json();assert.equal(response.status(),200,JSON.stringify(value));return value;}
const store=()=>api('/api/store');
const lifecycle=purchaseId=>api('/api/lifecycle?'+new URLSearchParams({purchaseId}));
const field=id=>page.getByRole('textbox',{name:`低进价 ${id} 售价（元）`,exact:true});
const editor=()=>page.getByRole('region',{name:'低进价价格设置',exact:true});
async function valuesEqual(expected){await until(async()=>{for(const [id,value] of Object.entries(expected))if(await field(id).inputValue()!==value)return false;return true;},'The six-price editor did not display the expected prices.');}
async function applyPrices(prices){for(const [id,value] of Object.entries(prices))await field(id).fill(value);await editor().getByRole('button',{name:'采用本次价格',exact:true}).click();await valuesEqual(prices);}
async function noOverflow(label){await until(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Horizontal overflow: '+label);}
async function screenshot(name){await noOverflow(name);await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(evidence,name+'.png'),fullPage:true});}
async function openStandalone(containerId='20L',cost='630'){
 await page.goto(base+'/pricing');await page.getByRole('region',{name:'酒价计算与录入',exact:true}).waitFor();
 await page.getByRole('textbox',{name:'进货价格（元）',exact:true}).fill(cost);await page.getByRole('combobox',{name:'桶规格',exact:true}).selectOption(containerId);
 await page.getByRole('button',{name:'计算预览',exact:true}).click();
}
async function newPurchase(beerId,liters,purchasePrice){const current=await store(),supplier=await db.collection('suppliers').findOne({_id:supplierId});const created=await api('/api/store','POST',{type:'purchaseCreate',payload:{beerId,supplierId,supplierVersion:supplier.version,liters,count:1,logistics:'reserved',purchasePrice,settlementTerms:'monthly'},revision:current.revision});return created.result.purchaseId;}
async function saveDraft(){const saved=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/preparation/drafts'&&response.request().method()==='POST');await page.locator('.prep-header').getByRole('button',{name:'保存草稿',exact:true}).click();const response=await saved,body=await response.json();assert.equal(response.status(),200,JSON.stringify(body));await until(async()=>{const text=await page.locator('.prep-draft-status').innerText();return text.includes('草稿已保存')&&!text.includes('有修改');},'The adopted prices were not saved in the personal draft.');return body.draft;}

try{
 await until(async()=>(await fetch(base+'/api/auth')).status===200,'Production application did not start.',60000);
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
 const context=await browser.newContext({viewport:{width:1440,height:1050}});
 await context.route('**/*',route=>{const url=route.request().url();if(/^https?:/.test(url)&&!url.startsWith(base+'/')){external.push(new URL(url).origin);return route.abort('blockedbyclient');}return route.continue();});
 page=await context.newPage();page.setDefaultTimeout(25000);
 page.on('pageerror',error=>browserErrors.push(error.message));page.on('console',message=>{const text=message.text();if(text===platformBeforeUnloadWarning||text===platformBeforeUnloadWarning+' https://www.chromestatus.com/feature/5082396709879808')expectedConsoleWarnings.push({type:message.type(),message:text});else if(message.type()==='error')consoleErrors.push(text);});
 page.on('dialog',dialog=>dialog.type()==='beforeunload'?dialog.accept():dialog.dismiss());
 await scenario('set up a synthetic administrator, four cups and isolated purchase sources through the original APIs',async()=>{
  await api('/api/auth','POST',{action:'setup',username:'price_'+randomUUID().slice(0,8),password:randomUUID()+'Aa!'});
  supplierId=(await api('/api/suppliers','POST',{name:'低进价合成供应商',contact:'',phone:'',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'isolated pricing UI fixture',leadMin:'',leadMax:'',beerIds:['fixed-normal','fixed-chat','fixed-east'],status:'active',settlementTerms:'monthly'})).id;
  for(const name of ['世涛杯','直筒高脚杯','特酷杯','标准杯'])await api('/api/catalog','POST',{action:'cup',name});
  low20=await newPurchase('fixed-normal',20,'630');low30=await newPurchase('fixed-chat',30,'945');low293=await newPurchase('fixed-east',29.3,'945');high20=await newPurchase('fixed-normal',20,'1000');
  assert.equal((await store()).state.kegs.length,0);assert.equal((await store()).state.beers.length,4);
 });
 await scenario('all three inclusive thresholds default to six editable 45-yuan prices on desktop and mobile',async()=>{
  for(const [container,cost] of [['20L','630'],['30L','945'],['29.3L','945']]){await openStandalone(container,cost);await editor().waitFor();await valuesEqual(Object.fromEntries(ids.map(id=>[id,'45'])));for(const id of ids)assert.equal(await field(id).isEnabled(),true);}
  await screenshot('01-threshold-desktop');await page.setViewportSize({width:390,height:844});await screenshot('02-threshold-mobile-390');await page.setViewportSize({width:1440,height:1050});
 });
 await scenario('normalization clears pending edits and invalid blank or zero prices remain blocked until restored',async()=>{
  await openStandalone();await valuesEqual(Object.fromEntries(ids.map(id=>[id,'45'])));
  await field('C330').fill('45.0');await editor().getByRole('button',{name:'采用本次价格',exact:true}).click();await valuesEqual({C330:'45'});
  await until(()=>editor().getByRole('button',{name:'采用本次价格',exact:true}).isDisabled(),'A normalized unchanged price remained dirty.');
  assert.equal(await page.getByRole('textbox',{name:'进货价格（元）',exact:true}).isEnabled(),true);
  for(const invalid of ['', '0']){
   await field('CAN').fill(invalid);assert.equal(await field('CAN').isEnabled(),true,'Editing must not disable its own editor.');
   await editor().getByRole('button',{name:'采用本次价格',exact:true}).click();await editor().getByRole('alert').waitFor();assert.equal(await field('CAN').inputValue(),invalid);
   assert.equal(await page.getByRole('button',{name:'下一步：录入信息',exact:true}).isDisabled(),true);
   await editor().getByRole('button',{name:'恢复全部45元',exact:true}).click();await valuesEqual(Object.fromEntries(ids.map(id=>[id,'45'])));
  }
 });
 await scenario('six independent prices feed selected cup, expired-member target and CAN before the original next step',async()=>{
  await applyPrices(custom);await page.getByRole('radio',{name:/^选择 C330 /}).check();
  const summary=page.locator('[aria-label="所选杯型价格"]');
  assert.deepEqual(await summary.locator('.pricing-price-summary strong').allTextContents(),['¥46.5','¥48','¥51.25']);
  await page.getByLabel('已人工核对并确认所选门店杯型',{exact:true}).check();await until(()=>page.getByRole('button',{name:'下一步：录入信息',exact:true}).isEnabled(),'Adopted manual prices did not permit the original next step.');
  await screenshot('03-six-edited-desktop');await page.setViewportSize({width:390,height:844});await screenshot('04-six-edited-mobile-390');await page.setViewportSize({width:1440,height:1050});
  await page.getByRole('button',{name:'下一步：录入信息',exact:true}).click();await page.getByRole('form',{name:'第二步酒款信息',exact:true}).waitFor();
 });
 await scenario('changing cost or capacity to the formula range removes editing and retains the original formula',async()=>{
  await page.getByRole('button',{name:'返回调整酒价',exact:true}).click();
  await page.getByRole('textbox',{name:'进货价格（元）',exact:true}).fill('1000');await page.getByRole('button',{name:'计算预览',exact:true}).click();
  await page.getByRole('radio',{name:/^选择 C330 /}).waitFor();assert.equal(await editor().count(),0);assert.equal(await page.getByRole('textbox',{name:/^低进价 /}).count(),0);
  assert.equal((await page.locator('.pricing-cup-price').allTextContents())[0],'¥53');
  for(const [container,cost] of [['20L','630.5'],['30L','945.5'],['29.3L','945.5']]){await openStandalone(container,cost);await page.getByRole('radio',{name:/^选择 C330 /}).waitFor();assert.equal(await editor().count(),0);}
  assert.equal((await store()).state.kegs.length,0);
 });
 await scenario('purchase pricing bookmarks redirect to preparation, persist adopted prices and restore them while high-cost sources remain read only',async()=>{
  await page.goto(base+'/pricing?'+new URLSearchParams({purchaseId:low20,beerId:'fixed-normal'}));
  await until(()=>Promise.resolve(new URL(page.url()).pathname==='/preparation'),'The purchase pricing bookmark did not redirect to the current preparation entry.');
  await page.getByLabel('准备酒款名称',{exact:true}).waitFor();await until(()=>page.getByRole('button',{name:'保存资料，继续价格与杯型',exact:true}).isEnabled(),'The redirected purchase did not become editable.');
  await page.getByRole('button',{name:'保存资料，继续价格与杯型',exact:true}).click();await editor().waitFor();await valuesEqual(Object.fromEntries(ids.map(id=>[id,'45'])));
  await applyPrices(custom);await page.locator('.prep-cup-options button').first().click();await until(()=>page.getByRole('button',{name:'继续海报',exact:true}).isEnabled(),'The redirected preparation did not persist the adopted prices and cup.');
  await until(async()=>(await lifecycle(low20)).plans.length===1,'The linked price plan was not persisted.');
  const saved=(await lifecycle(low20)).plans[0];assert.equal(saved.pricing.storePrice,'46.5');assert.equal(saved.pricing.expiredMemberPrice,'48');assert.equal(saved.pricing.canPrice,'51.25');assert.deepEqual(saved.pricing.inputSnapshot.manualPrices,custom);
  await valuesEqual(custom);await page.reload();await editor().waitFor();await valuesEqual(custom);await until(async()=>(await page.locator('.prep-cup-options button').first().getAttribute('aria-pressed'))==='true','The redirected preparation did not restore the saved cup.');await screenshot('05-bookmark-preparation-restored-desktop');
  await page.setViewportSize({width:390,height:844});await screenshot('06-bookmark-preparation-restored-mobile-390');await page.setViewportSize({width:1440,height:1050});
  await page.goto(base+'/pricing?'+new URLSearchParams({purchaseId:high20,beerId:'fixed-normal'}));await until(()=>Promise.resolve(new URL(page.url()).pathname==='/preparation'),'The high-cost purchase bookmark did not redirect.');
  await page.getByLabel('准备酒款名称',{exact:true}).waitFor();await until(()=>page.getByRole('button',{name:'保存资料，继续价格与杯型',exact:true}).isEnabled(),'The redirected high-cost purchase did not become editable.');
  await page.getByRole('button',{name:'保存资料，继续价格与杯型',exact:true}).click();await page.locator('.prep-cup-options').waitFor();assert.equal(await editor().count(),0);assert.equal((await page.locator('.prep-cup-options button strong').allTextContents())[0],'¥ 53');
 });
 await scenario('preparation restores adopted prices from a personal draft before any business pricing is saved',async()=>{
  await page.goto(base+'/preparation?'+new URLSearchParams({purchaseId:low30}));await page.getByLabel('准备酒款名称',{exact:true}).waitFor();
  await until(()=>page.getByRole('button',{name:'保存资料，继续价格与杯型',exact:true}).isEnabled(),'The synthetic preparation source did not become editable.');
  await page.getByRole('button',{name:'保存资料，继续价格与杯型',exact:true}).click();await editor().waitFor();
  await field('C330').fill('46.5');
  const footer=page.locator('.prep-footer');
  await until(()=>footer.getByRole('button',{name:'上一步',exact:true}).isDisabled(),'The footer allowed leaving an unadopted price.');
  assert.equal(await footer.getByRole('button',{name:'保存草稿',exact:true}).isDisabled(),true);
  assert.equal(await page.locator('.prep-header').getByRole('button',{name:'保存草稿',exact:true}).isDisabled(),true);
  assert.match(await footer.innerText(),/价格尚未采用，请先采用或恢复/);assert.doesNotMatch(await footer.innerText(),/草稿已保存/);
  assert.equal(await field('C330').inputValue(),'46.5','The pending price must remain visible instead of showing the last saved 45.');
  await applyPrices(custom);
  await until(()=>footer.getByRole('button',{name:'上一步',exact:true}).isEnabled(),'Adopting prices did not restore the footer.');
  assert.equal(await footer.getByRole('button',{name:'保存草稿',exact:true}).isEnabled(),true);
  assert.equal((await lifecycle(low30)).plans.length,0,'Adopting prices before selecting a cup must remain a draft.');
  const draft=await saveDraft(),purchaseVersion=(await lifecycle(low30)).sources.find(source=>source.purchaseId===low30).purchaseVersion;
  assert.equal(draft.payload.purchaseId,low30);assert.equal(draft.payload.activeStage,'pricing');assert.deepEqual(JSON.parse(draft.payload.forms.manualPrices),custom);assert.equal(draft.payload.forms.manualPricesSource,purchaseVersion,'Draft manual prices must identify their exact purchase version.');
  await page.reload();await editor().waitFor();await valuesEqual(custom);assert.equal((await lifecycle(low30)).plans.length,0);
  const restored=(await api('/api/preparation/drafts?'+new URLSearchParams({key:'purchase:'+low30}))).draft;
  assert.equal(restored.payload.forms.manualPricesSource,purchaseVersion);assert.deepEqual(JSON.parse(restored.payload.forms.manualPrices),custom);await screenshot('07-preparation-draft-desktop');
  await page.setViewportSize({width:390,height:844});await screenshot('08-preparation-draft-mobile-390');await page.setViewportSize({width:1440,height:1050});
 });
 await scenario('preparation saves the explicit cup and modified price then writes that exact price into the poster',async()=>{
  await page.locator('.prep-cup-options button').nth(1).click();await until(()=>page.getByRole('button',{name:'继续海报',exact:true}).isEnabled(),'The preparation price, cup and beer confirmation did not finish saving.');
  const plan=(await lifecycle(low30)).plans[0];assert.equal(plan.cup.pricingCupId,'C355');assert.equal(plan.pricing.storePrice,'47');assert.equal(plan.pricing.expiredMemberPrice,'49');assert.equal(plan.pricing.canPrice,'51.25');assert.deepEqual(plan.pricing.inputSnapshot.manualPrices,custom);assert(plan.beerConfirmation);
  await page.getByRole('button',{name:'继续海报',exact:true}).click();await page.getByLabel('杯型与价格文字区',{exact:true}).waitFor();
  await page.getByLabel('杯型与价格文字区',{exact:true}).selectOption('attributes');await page.getByRole('button',{name:/^(?:重新)?写入杯型与价格$/}).click();
  const priceText=`${plan.cup.catalogCupName} 355mL ¥47`;assert.equal(await page.locator('.poster-tools textarea').inputValue(),priceText);
  await until(()=>page.getByRole('button',{name:'确认并备存',exact:true}).isEnabled(),'The local poster did not render the adopted cup price.',60000);
  await screenshot('09-preparation-poster-desktop');await page.setViewportSize({width:390,height:844});await screenshot('10-preparation-poster-mobile-390');
  assert.equal((await store()).state.kegs.length,0);assert.equal((await store()).state.beers.length,4);
 });
 await scenario('a changed low-cost purchase clears the current manual prices while preserving the historical plan until explicit resave',async()=>{
  await page.setViewportSize({width:1440,height:1050});const before=(await lifecycle(low30)).plans[0];assert.deepEqual(before.pricing.inputSnapshot.manualPrices,custom);
  const changed=await db.collection('purchases').updateOne({_id:low30},{$set:{purchasePrice:'940'}});assert.equal(changed.matchedCount,1);
  const updated=await lifecycle(low30);assert.notEqual(updated.sources.find(source=>source.purchaseId===low30).purchaseVersion,before.purchaseVersion);assert.deepEqual(updated.plans[0].pricing,before.pricing);
  await page.reload();await page.getByRole('heading',{name:'酒款信息确认',exact:true}).waitFor();
  await page.locator('.prep-steps').getByRole('button',{name:/价格与杯型/}).click();await editor().waitFor();await valuesEqual(Object.fromEntries(ids.map(id=>[id,'45'])));
  assert.equal(await page.getByRole('button',{name:'继续海报',exact:true}).isDisabled(),true,'The obsolete saved plan must require an explicit new price confirmation.');
  const unchanged=(await lifecycle(low30)).plans[0];assert.equal(unchanged.version,before.version);assert.deepEqual(unchanged.pricing,before.pricing,'Reading or clearing a personal draft must not reprice history.');
  await screenshot('11-changed-source-defaults-desktop');
  await page.locator('.prep-cup-options button').nth(1).click();await until(()=>page.getByRole('button',{name:'继续海报',exact:true}).isEnabled(),'The new purchase version could not be explicitly repriced.');
  const resaved=(await lifecycle(low30)).plans[0];assert(resaved.version>before.version);assert.notEqual(resaved.purchaseVersion,before.purchaseVersion);assert.equal(resaved.pricing.storePrice,'45');assert.equal(resaved.pricing.expiredMemberPrice,'45');assert.equal(resaved.pricing.canPrice,'45');assert.equal(resaved.pricing.inputSnapshot.manualPrices,null);
 });
 await scenario('a purchase changed between clicking save and the latest-source read rejects old manual prices',async()=>{
  const before=(await lifecycle(low30)).plans[0];let changed=false;
  const intercept=async route=>{if(!changed&&route.request().method()==='GET'){changed=true;const result=await db.collection('purchases').updateOne({_id:low30},{$set:{purchasePrice:'935'}});assert.equal(result.matchedCount,1);}return route.continue();};
  await page.route(base+'/api/lifecycle',intercept);
  try{
   await applyPrices(custom);await page.getByRole('alert').filter({hasText:'本单成本或容量在保存前已变化'}).waitFor();assert.equal(changed,true);
   assert.equal(await page.getByRole('button',{name:'继续海报',exact:true}).isDisabled(),true);
   const after=(await lifecycle(low30)).plans[0];assert.equal(after.version,before.version);assert.deepEqual(after.pricing,before.pricing,'The stale manual prices must not be saved against a newer purchase version.');
  }finally{await page.unroute(base+'/api/lifecycle',intercept);}
 });
 assert.deepEqual(browserErrors,[],'Browser runtime errors are not permitted.');assert.deepEqual(consoleErrors,[],'Browser console errors are not permitted.');assert.deepEqual(external,[],'External browser requests are not permitted.');
}catch(error){if(page)await screenshot('failure').catch(()=>{});throw error;}
finally{
 await browser?.close().catch(()=>{});server.kill('SIGTERM');await Promise.race([new Promise(resolve=>server.once('exit',resolve)),delay(4000)]);if(server.exitCode===null)server.kill('SIGKILL');log.end();
 assert(/^taproom_pricing_low_cost_ui_[a-f0-9]{32}$/.test(database));await db.dropDatabase();await client.close();cleanedUp=true;
 await writeFile(path.join(evidence,'results.json'),JSON.stringify({buildId,database,base,cases,browserErrors,consoleErrors,expectedConsoleWarnings,externalRequests:external,cleanedUp,limitations:['Synthetic purchases only; the random test database was removed.','Desktop Chromium and a 390px viewport; no physical phone acceptance.','No paid services, real Feishu, stock receipts or published live sales prices.','Poster text/render readiness is checked; PNG/PSD export and archive are outside this focused regression.']},null,2),{mode:0o600});console.log('Pricing low-cost UI evidence: '+evidence);
}
