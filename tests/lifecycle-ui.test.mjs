// Production Next.js + real APIs + disposable synthetic MongoDB. Build first.
// Set MONGODB_URI to a loopback replica set; optional PLAYWRIGHT_MODULE/CHROME_PATH.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MongoClient} from 'mongodb';

const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),uri=process.env.MONGODB_URI;
assert(uri&&['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'Explicit loopback test MongoDB is required.');
assert(!(await readdir(root)).some(name=>(/^\.env/i.test(name)&&name!=='.env.example')||name==='.npmrc'),'Use a checkout without real root configuration.');
const database='taproom_lifecycle_ui_'+randomUUID().replaceAll('-','');
const evidence=path.resolve(process.env.LIFECYCLE_UI_EVIDENCE||path.join(root,'outputs',database));
await mkdir(evidence,{recursive:true,mode:0o700});
const client=await new MongoClient(uri,{serverSelectionTimeoutMS:5000}).connect(),db=client.db(database);
const {createIndexes}=await import('../scripts/mongo.mjs');await createIndexes(db);
const hello=await db.admin().command({hello:1});assert(hello.setName&&hello.isWritablePrimary);
const buildId=(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim();if(process.env.EXPECTED_BUILD_ID)assert.equal(buildId,process.env.EXPECTED_BUILD_ID,'Lifecycle UI requires the specified production build.');
const socket=createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
const base='http://127.0.0.1:'+port,log=createWriteStream(path.join(evidence,'server.log'),{mode:0o600});
const env={};for(const key of ['PATH','HOME','TMPDIR','LANG','LC_ALL'])if(process.env[key])env[key]=process.env[key];
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...env,MONGODB_URI:uri,MONGODB_DB:database,NEXT_TELEMETRY_DISABLED:'1',APP_DEPLOYMENT_ENV:'test',FEEDBACK_WECOM_ENABLED:'false',SYSTEM_ASSISTANT_ENABLED:'false'},stdio:['ignore','pipe','pipe']});server.stdout.pipe(log);server.stderr.pipe(log);
const cases=[],errors=[],external=[],archiveAssets=[];let browser,page,supplierId,cupId,purchaseId,plan,cleanedUp=false;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,message,timeout=20000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{if(await check())return;}catch(error){last=error;}await delay(100);}throw Error(message+(last?': '+last.message:''));}
const posterOnly=process.env.LIFECYCLE_UI_POSTER_ONLY==='true',posterScenarios=new Set(['create a synthetic administrator, supplier and explicit catalog cup through original APIs','manually verify a confirmed 30L order without creating stock or inferring payment','load the exact order cost and 30L capacity, then save an explicit cup mapping without publishing prices','refresh restores the saved cup and confirms the existing stable beer ID','use the confirmed beer, cup and price in a visible poster field and archive a recoverable version','exported PNG and PSD are archived with retrievable original bytes and immutable versions','clearing local storage and refreshing restores the server archive and permits explicit version recovery']);
async function scenario(name,run){if(posterOnly&&!posterScenarios.has(name)&&!name.startsWith('poster-only:')){cases.push({name,status:'skipped',reason:'poster-only regression'});return;}const start=Date.now();try{await run();cases.push({name,status:'passed',milliseconds:Date.now()-start});console.log('PASS lifecycle UI: '+name);}catch(error){cases.push({name,status:'failed',milliseconds:Date.now()-start,error:error.message});throw error;}}
async function api(url,method='GET',data){const r=await page.request.fetch(base+url,{method,headers:{Origin:base,...(data?{'Content-Type':'application/json','Idempotency-Key':randomUUID()}:{})},...(data?{data}:{})});const body=await r.json();assert.equal(r.status(),200,JSON.stringify(body));return body;}
async function store(){return api('/api/store');}
async function command(type,payload){const current=await store();return api('/api/store','POST',{type,payload,revision:current.revision});}
async function screenshot(name){await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(evidence,name+'.png'),fullPage:true});}
async function chooseCatalogCup(){assert.equal(await page.getByRole('combobox',{name:'对应资料杯型',exact:true}).count(),0);await page.getByText('世涛杯 · 海报将显示大肚杯模板',{exact:true}).waitFor();}

try{
 await until(async()=>(await fetch(base+'/api/auth')).status===200,'Production server did not start.',60000);
 browser=await chromium.launch({headless:true,env,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
 const context=await browser.newContext({viewport:{width:1440,height:1050}});
 await context.route('**/*',route=>{const url=route.request().url();if(/^https?:/.test(url)&&!url.startsWith(base+'/')){external.push(new URL(url).origin);return route.abort('blockedbyclient');}return route.continue();});
 page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
 await scenario('create a synthetic administrator, supplier and explicit catalog cup through original APIs',async()=>{
  await api('/api/auth','POST',{action:'setup',username:'lifecycle_'+randomUUID().slice(0,8),password:randomUUID()});
  const supplier=await api('/api/suppliers','POST',{name:'生命周期合成供应商',contact:'',phone:'',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'仅生命周期隔离验收',leadMin:'',leadMax:'',beerIds:['fixed-normal','fixed-chat'],status:'active',settlementTerms:'monthly'});supplierId=supplier.id;
  cupId=(await api('/api/catalog','POST',{action:'cup',name:'世涛杯'})).id;
  const s=await store();assert.equal(s.state.kegs.length,0);assert.equal(s.state.beers.length,4);assert.equal(s.state.purchases.length,0);
 });
 await scenario('manually verify a confirmed 30L order without creating stock or inferring payment',async()=>{
  await page.goto(base+'/orders');await page.getByRole('button',{name:'登记 / 补录',exact:true}).click();await page.getByRole('button',{name:'单款登记',exact:true}).click();
  await page.getByRole('combobox',{name:/^关联酒款/}).selectOption('fixed-normal');await page.getByRole('combobox',{name:/^供应商/}).selectOption(supplierId);
  await page.getByLabel('每桶容量 L *',{exact:true}).fill('30');await page.getByLabel('采购桶数 *',{exact:true}).fill('2');await page.getByLabel('进货价格（元／桶，选填）',{exact:true}).fill('1000');
  await page.getByRole('button',{name:'下一步：核对信息',exact:true}).click();assert.equal((await store()).state.purchases.length,0);
  await page.getByRole('button',{name:'确认保存订购单',exact:true}).click();await until(async()=>(await store()).state.purchases.length===1,'Purchase was not saved.');
  const s=await store(),purchase=s.state.purchases[0];purchaseId=purchase.id;assert.equal(purchase.beerId,'fixed-normal');assert.equal(purchase.liters,30);assert.equal(Number(purchase.purchasePrice),1000);assert.equal(purchase.paymentStatus,'unpaid');assert.equal(s.state.kegs.length,0);assert.equal(s.state.beers.length,4);
  await screenshot('01-confirmed-order');await page.goto(base+'/procurement');
 });
 await scenario('load the exact order cost and 30L capacity, then save an explicit cup mapping without publishing prices',async()=>{
  const before=await store(),beerBefore=before.state.beers.find(beer=>beer.id==='fixed-normal');
  await page.locator('[data-lifecycle-purchase="'+purchaseId+'"]').getByRole('button',{name:'算价并保存杯型',exact:true}).click();
  await page.getByRole('region',{name:'采购定价与准备',exact:true}).waitFor();assert.equal(new URL(page.url()).searchParams.get('purchaseId'),purchaseId);assert.equal(new URL(page.url()).searchParams.get('beerId'),'fixed-normal');
  const preparation=page.getByRole('region',{name:'采购定价与准备',exact:true});await preparation.getByText('30 L',{exact:true}).waitFor();await preparation.getByText('¥1000 / 桶',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'保存定价与杯型方案',exact:true}).isDisabled(),true);
  await page.getByRole('radio',{name:/^选择 C330 /}).check();await chooseCatalogCup();assert.equal(await page.getByLabel('已核对所选实物杯型和资料杯型对应',{exact:true}).count(),0);
  assert.equal((await api('/api/lifecycle?purchaseId='+encodeURIComponent(purchaseId))).plans.length,0,'Choosing a cup does not silently save.');
  await page.getByRole('button',{name:'保存定价与杯型方案',exact:true}).click();await until(async()=>(await api('/api/lifecycle?purchaseId='+encodeURIComponent(purchaseId))).plans.length===1,'Pricing plan was not saved.');
  plan=(await api('/api/lifecycle?purchaseId='+encodeURIComponent(purchaseId))).plans[0];assert.equal(plan.purchaseId,purchaseId);assert.equal(plan.beerId,'fixed-normal');assert.equal(plan.purchaseSnapshot.liters,30);assert.equal(Number(plan.pricing.purchaseCost??plan.pricing.inputSnapshot.purchaseCost),1000);assert.equal(plan.cup.pricingCupId,'C330');assert.equal(plan.cup.catalogCupId,cupId);assert.equal(plan.beerConfirmation,null);
  const after=await store();assert.deepEqual(after.state.beers.find(beer=>beer.id==='fixed-normal'),beerBefore);assert.equal(after.state.kegs.length,0);assert.equal(after.state.beers.length,4);await screenshot('02-saved-pricing-cup');
 });
 await scenario('refresh restores the saved cup and confirms the existing stable beer ID',async()=>{
  await page.reload();await until(async()=>await page.getByRole('radio',{name:/^选择 C330 /}).isChecked(),'Saved cup was not restored.');await chooseCatalogCup();
  await page.getByLabel('已核对当前同一酒款资料',{exact:true}).check();await page.getByRole('button',{name:'确认同一酒款资料',exact:true}).click();await page.getByRole('link',{name:'制作并备存海报 →',exact:true}).waitFor();
  plan=(await api('/api/lifecycle?purchaseId='+encodeURIComponent(purchaseId))).plans[0];assert.equal(plan.beerConfirmation.beerId,'fixed-normal');assert.equal(plan.beerConfirmation.snapshot.id,'fixed-normal');assert.equal((await store()).state.beers.length,4);assert.equal(plan.validity.beerCurrent,true);await screenshot('03-confirmed-same-beer');
 });
 await scenario('use the confirmed beer, cup and price in a visible poster field and archive a recoverable version',async()=>{
  await page.getByRole('link',{name:'制作并备存海报 →',exact:true}).click();await page.getByLabel('杯型与价格文字区',{exact:true}).waitFor();assert.equal(new URL(page.url()).searchParams.get('planId'),plan.id);
  assert.equal(await page.getByLabel('杯型与价格文字区',{exact:true}).inputValue(),'price');await page.getByRole('button',{name:/^(?:重新)?写入杯型与价格$/}).click();assert.equal(await page.getByLabel('已核对模板适合本方案杯型',{exact:true}).count(),0);
  const priceText=`${plan.cup.catalogCupName} 330mL ¥${plan.pricing.storePrice}`;assert.equal(await page.locator('.poster-tools textarea').inputValue(),priceText);
  page.once('dialog',dialog=>dialog.dismiss());await page.getByRole('navigation',{name:'系统导航',exact:true}).getByRole('button',{name:'采购与到货',exact:true}).click();assert.equal(new URL(page.url()).pathname,'/posters','Dismissing discard must retain the linked poster.');assert.equal(await page.locator('.poster-tools textarea').inputValue(),priceText);
  await until(async()=>await page.getByRole('button',{name:'确认并备存',exact:true}).isEnabled(),'Poster was not ready to archive.',60000);
  let release,seen,finished,interceptError;const gate=new Promise(resolve=>{release=resolve;}),entered=new Promise(resolve=>{seen=resolve;}),complete=new Promise(resolve=>{finished=resolve;});
  const intercept=async route=>{if(route.request().method()!=='POST')return route.continue();try{const response=await route.fetch();assert.equal(response.status(),200);seen();await gate;await route.fulfill({response});}catch(error){interceptError=error;seen();await route.abort().catch(()=>{});}finally{finished();}};
  const pendingDialogs=[],handleDialog=dialog=>{pendingDialogs.push(dialog.message());void dialog.dismiss();};await page.route(base+'/api/lifecycle',intercept);
  try{await page.getByRole('button',{name:'确认并备存',exact:true}).click();await Promise.race([entered,delay(30000).then(()=>{throw Error('Archive request did not reach the real server.');})]);if(interceptError)throw interceptError;page.on('dialog',handleDialog);await page.getByRole('navigation',{name:'系统导航',exact:true}).getByRole('button',{name:'采购与到货',exact:true}).click();assert.equal(new URL(page.url()).pathname,'/posters');assert.equal(pendingDialogs.length,0,'An in-flight save blocks navigation without offering discard.');}finally{page.off('dialog',handleDialog);release();await Promise.race([complete,delay(2000)]);await page.unroute(base+'/api/lifecycle',intercept);}
  await until(async()=>!!(await api('/api/lifecycle?purchaseId='+encodeURIComponent(purchaseId))).plans[0].poster,'Poster archive was not committed.');plan=(await api('/api/lifecycle?purchaseId='+encodeURIComponent(purchaseId))).plans[0];assert.equal(plan.poster.exportVersion,1);assert.equal(plan.poster.draft.priceText,priceText);assert.equal(plan.poster.draft.beer.masterId,'fixed-normal');assert.equal(plan.poster.draft.templateConfirmed,true);assert.equal(plan.poster.pricingVersion,plan.pricingVersion);assert.equal((await store()).state.kegs.length,0);await screenshot('04-poster-prepared');
 });
 await scenario('poster-only: cropped cup and price regions disable the button and the original API rejects them',async()=>{
  await page.locator('.poster-parameters>summary').click();const offset=page.locator('.poster-parameters input[aria-label="水平位移 px"]');await offset.fill('300');await until(async()=>await page.getByRole('button',{name:'确认并备存',exact:true}).isDisabled(),'Cropped price region did not disable archive.');await offset.fill('0');await page.locator('.poster-parameters>summary').click();await until(async()=>await page.getByRole('button',{name:'确认并备存',exact:true}).isEnabled(),'Restoring the price position did not enable archive.');
  const current=await api('/api/lifecycle?purchaseId='+encodeURIComponent(purchaseId)),saved=current.plans[0],draft=structuredClone(saved.poster.draft);draft.edits[draft.priceField].offsetX=300;
  const response=await page.request.post(base+'/api/lifecycle',{headers:{Origin:base,'Content-Type':'application/json','Idempotency-Key':randomUUID()},data:{action:'archive-poster',planId:saved.id,revision:current.revision,expectedVersion:saved.version,purchaseVersion:saved.purchaseVersion,supplierVersion:saved.supplierVersion,templateId:saved.poster.templateId,draft,originalRefs:saved.poster.originalRefs}});assert.equal(response.status(),400);assert.match((await response.json()).message,/可见海报文字区/);const after=await api('/api/lifecycle?purchaseId='+encodeURIComponent(purchaseId));assert.equal(after.revision,current.revision);assert.equal(after.plans[0].posterArchives.length,1);
 });
 await scenario('exported PNG and PSD are archived with retrievable original bytes and immutable versions',async()=>{
  for(const [kind,signature] of [['PNG',Buffer.from([137,80,78,71,13,10,26,10])],['PSD',Buffer.from('8BPS')]]){
   const button=page.getByRole('button',{name:'导出并归档 '+kind,exact:true});await until(async()=>await button.isEnabled(),kind+' export did not become ready.',60000);
   const event=page.waitForEvent('download',{timeout:120000});await button.click();const download=await event;const destination=path.join(evidence,'archived-poster.'+kind.toLowerCase());await download.saveAs(destination);const bytes=await readFile(destination);assert(bytes.subarray(0,signature.length).equals(signature));
   const latest=(await api('/api/lifecycle?purchaseId='+encodeURIComponent(purchaseId))).plans[0],asset=latest.poster.assets[kind.toLowerCase()];assert(asset);assert.equal(asset.sha256,createHash('sha256').update(bytes).digest('hex'));const response=await page.request.get(base+asset.url);assert.equal(response.status(),200);assert((await response.body()).equals(bytes),'Archived asset differs from the downloaded original.');archiveAssets.push({format:kind,version:latest.poster.exportVersion,size:bytes.length,sha256:asset.sha256});plan=latest;
  }
  assert.equal(plan.posterArchives.length,3);assert.deepEqual(plan.posterArchives.map(archive=>archive.exportVersion),[3,2,1]);assert.equal(plan.posterArchives.find(archive=>archive.exportVersion===2).assets.png.sha256,archiveAssets[0].sha256);
 });
 await scenario('clearing local storage and refreshing restores the server archive and permits explicit version recovery',async()=>{
  await page.evaluate(()=>localStorage.clear());await page.reload();await page.getByLabel('杯型与价格文字区',{exact:true}).waitFor();await page.getByRole('button',{name:'重新写入杯型与价格',exact:true}).waitFor();
  await until(async()=>(await page.locator('.poster-tools textarea').inputValue()).includes('¥'+plan.pricing.storePrice),'Server archive did not restore visible pricing.');await page.getByText('杯型已匹配',{exact:true}).waitFor();
  await page.getByText('备存与导出版本（3）',{exact:true}).click();page.once('dialog',dialog=>dialog.accept());await page.getByRole('button',{name:'恢复 v1',exact:true}).click();await page.getByText('已载入备存 v1；再次备存会建立新版本，原版本保留。',{exact:true}).waitFor();assert((await page.locator('.poster-tools textarea').inputValue()).includes('¥'+plan.pricing.storePrice));assert.equal((await api('/api/lifecycle?purchaseId='+encodeURIComponent(purchaseId))).plans[0].posterArchives.length,3);await screenshot('04b-restored-server-archive');
 });
 await scenario('two explicit partial deliveries create independent 30L kegs and keep the prepared plan valid',async()=>{
  for(let count=1;count<=2;count++){
   await page.goto(base+'/procurement');if(count===2)await page.getByRole('tab',{name:/^部分到货/}).click();else await page.getByRole('tab',{name:/^待到货/}).click();
   await page.getByRole('article',{name:'采购订单 '+purchaseId,exact:true}).getByRole('button',{name:'实际到店收货',exact:true}).click();
   const form=page.getByRole('form',{name:'采购实际收货',exact:true});assert.equal(await form.getByLabel('本次实际到货桶数',{exact:true}).inputValue(),'');await form.getByLabel('本次实际到货桶数',{exact:true}).fill('1');await form.getByLabel('到期日期（选填）',{exact:true}).fill('2099-01-01');await form.getByLabel('批次（选填）',{exact:true}).fill('生命周期合成到货'+count);
   assert.equal((await store()).state.kegs.length,count-1,'Receipt preview must not create stock.');await form.getByRole('button',{name:'确认收货 1桶',exact:true}).click();await until(async()=>(await store()).state.kegs.length===count,'Receipt was not committed.');
   const s=await store(),purchase=s.state.purchases.find(item=>item.id===purchaseId);assert.equal(purchase.receiptIds.length,count);assert.equal(purchase.paymentStatus,'unpaid');assert.equal(purchase.logistics,count===2?'arrived':'reserved');assert(s.state.kegs.every(keg=>keg.purchaseId===purchaseId&&keg.beerId==='fixed-normal'&&keg.liters===30));
   const latest=(await api('/api/lifecycle?purchaseId='+encodeURIComponent(purchaseId))).plans[0];assert.equal(latest.id,plan.id);assert.equal(latest.validity.purchaseCurrent,true,'Actual receipt must not invalidate prepared order cost/capacity.');assert.equal(latest.validity.beerCurrent,true);
  }
  await page.getByRole('tab',{name:/^已收齐/}).click();await page.getByRole('article',{name:'采购订单 '+purchaseId,exact:true}).waitFor();await screenshot('05-received-kegs');
 });
 await scenario('assign a sales position and mount a received physical keg only after label and connection confirmation',async()=>{
  const s=await store(),keg=s.state.kegs[0];await page.goto(base+'/?keg='+encodeURIComponent(keg.id));await page.getByRole('dialog').getByRole('button',{name:'分配销售位',exact:true}).click();
  await page.getByRole('dialog').getByRole('combobox',{name:/^备用销售位/}).selectOption('A1');await page.getByLabel('我已核对酒款符合所选销售位要求',{exact:true}).check();await page.getByRole('button',{name:'保存销售位',exact:true}).click();await until(async()=>(await store()).state.kegs[0].slot==='A1','Sales position was not assigned.');
  await page.goto(base+'/?keg='+encodeURIComponent(keg.id));await page.getByRole('button',{name:'核对并上枪',exact:true}).click();assert.equal(await page.getByRole('combobox',{name:/^物理酒头/}).count(),0);
  assert.equal(await page.getByRole('button',{name:'确认上枪',exact:true}).isDisabled(),true);await page.getByRole('dialog').getByText('扫码辅助核对（选填）',{exact:true}).click();await page.getByRole('dialog').getByPlaceholder('K-000001',{exact:true}).fill(keg.id);await page.getByLabel('已核对酒桶与酒板，确认上枪',{exact:true}).check();
  assert.equal((await store()).state.sessions.filter(session=>!session.end).length,0);await page.getByRole('button',{name:'确认上枪',exact:true}).click();await until(async()=>(await store()).state.sessions.some(session=>!session.end&&session.kegId===keg.id),'Physical keg was not mounted.');
  const mounted=await store();assert.equal(mounted.state.kegs[0].status,'active');assert.equal(mounted.state.kegs.length,2);assert.equal(mounted.state.sessions.find(session=>!session.end).tap,1);await screenshot('06-mounted-physical-keg');
 });
 await scenario('explicit sold-out unmount releases the tap and requires another label check before mounting the next beer',async()=>{
  const s=await store(),keg=s.state.kegs[0],supplier=(await db.collection('suppliers').findOne({_id:supplierId}));
  const nextOrder=await command('purchaseCreate',{beerId:'fixed-chat',supplierId,supplierVersion:supplier.version,liters:20,count:1,logistics:'reserved',purchasePrice:'800',settlementTerms:'monthly'});const nextPurchaseId=nextOrder.result.purchaseId;
  await command('purchaseReceive',{purchaseId:nextPurchaseId,count:1,confirmed:true,expires:'2099-01-01'});const nextKeg=(await store()).state.kegs.find(item=>item.purchaseId===nextPurchaseId);assert(nextKeg);await command('assign',{kegId:nextKeg.id,slot:'A2'});
  await page.goto(base+'/?keg='+encodeURIComponent(keg.id));await page.getByRole('button',{name:'售罄下枪 / 换桶',exact:true}).click();await page.getByRole('dialog').getByRole('heading',{name:'确认售罄下枪',exact:true}).waitFor();assert.equal((await store()).state.kegs[0].status,'active');await page.getByRole('dialog').getByRole('button',{name:'确认保存',exact:true}).click();
  await page.getByRole('dialog').getByRole('heading',{name:'核对酒板并上枪',exact:true}).waitFor();const after=await store();assert.equal(after.state.kegs[0].status,'empty');assert.equal(after.state.sessions.filter(session=>!session.end).length,0);assert.equal(after.state.kegs[1].status,'ready');assert((await page.getByRole('combobox',{name:/^选择酒桶/}).locator('option').allTextContents()).some(text=>text.includes(nextKeg.id)));await screenshot('07-sold-out-next-beer');
  await page.getByRole('combobox',{name:/^选择酒桶/}).selectOption(nextKeg.id);await page.getByRole('dialog').getByText('扫码辅助核对（选填）',{exact:true}).click();await page.getByRole('dialog').getByPlaceholder('K-000001',{exact:true}).fill(nextKeg.id);await page.getByLabel('已核对酒桶与酒板，确认上枪',{exact:true}).check();await page.getByRole('button',{name:'确认上枪',exact:true}).click();await until(async()=>(await store()).state.sessions.some(session=>!session.end&&session.kegId===nextKeg.id),'Next beer was not mounted.');const nextState=await store();assert.equal(nextState.state.sessions.filter(session=>!session.end).length,1);assert.equal(nextState.state.sessions.find(session=>!session.end).tap,1);assert.equal(nextState.state.kegs.find(item=>item.id===nextKeg.id).beerId,'fixed-chat');assert.equal(nextState.state.kegs[0].status,'empty');assert.equal(nextState.state.purchases.find(item=>item.id===nextPurchaseId).paymentStatus,'unpaid');
 });
 await scenario('changed order cost clears cup confirmation and a newer lifecycle revision cannot confirm an older displayed master',async()=>{
  const supplier=await db.collection('suppliers').findOne({_id:supplierId}),created=await command('purchaseCreate',{beerId:'fixed-east',supplierId,supplierVersion:supplier.version,liters:30,count:1,logistics:'reserved',purchasePrice:'1000',settlementTerms:'monthly'}),raceId=created.result.purchaseId;
  const url=base+'/pricing?'+new URLSearchParams({purchaseId:raceId,beerId:'fixed-east'});await page.goto(url);await page.getByText('¥1000 / 桶',{exact:true}).waitFor();await page.getByRole('radio',{name:/^选择 C330 /}).check();await chooseCatalogCup();assert.equal(await page.getByLabel('已核对所选实物杯型和资料杯型对应',{exact:true}).count(),0);
  const purchase=(await store()).state.purchases.find(item=>item.id===raceId);await command('purchaseUpdate',{...purchase,purchaseId:raceId,expectedUpdatedAt:purchase.updatedAt,purchasePrice:'1100'});await page.getByRole('button',{name:'刷新数据',exact:true}).click();await page.getByText('¥1100 / 桶',{exact:true}).waitFor();assert.equal(await page.getByRole('radio',{name:/^选择 C330 /}).isChecked(),false);assert.equal(await page.getByRole('button',{name:'保存定价与杯型方案',exact:true}).isDisabled(),true);
  await page.getByRole('radio',{name:/^选择 C330 /}).check();await page.getByRole('button',{name:'保存定价与杯型方案',exact:true}).click();await until(async()=>(await api('/api/lifecycle?purchaseId='+encodeURIComponent(raceId))).plans.length===1,'Race fixture plan was not saved.');
  await until(async()=>await page.getByLabel('已核对当前同一酒款资料',{exact:true}).isEnabled(),'Race fixture did not finish loading.');await page.goto(base+'/workflow');await page.getByRole('heading',{name:'从一张订购单，到下一款上新',exact:true}).waitFor();
  let changed=false;const matches=url=>url.origin===base&&url.pathname==='/api/lifecycle'&&url.searchParams.get('purchaseId')===raceId;
  const interleave=async route=>{if(!changed){changed=true;const beer=(await store()).state.beers.find(item=>item.id==='fixed-east');await command('beerSave',{...beer,abv:'6.5'});}const response=await route.fetch();await route.fulfill({response});};await page.route(matches,interleave);
  try{await page.goto(url);await page.getByRole('status').filter({hasText:'酒款资料与准备记录正在重新同步，请刷新后再确认。'}).waitFor();assert.equal(await page.getByLabel('已核对当前同一酒款资料',{exact:true}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'确认同一酒款资料',exact:true}).isDisabled(),true);}finally{await page.unroute(matches,interleave);}
  await page.getByRole('button',{name:'刷新本单资料',exact:true}).click();await until(async()=>await page.getByLabel('已核对当前同一酒款资料',{exact:true}).isEnabled(),'Displayed master did not synchronize with the lifecycle revision.');await page.getByLabel('已核对当前同一酒款资料',{exact:true}).check();await page.getByRole('button',{name:'确认同一酒款资料',exact:true}).click();await until(async()=>(await api('/api/lifecycle?purchaseId='+encodeURIComponent(raceId))).plans[0].beerConfirmation?.snapshot.abv==='6.5','Latest displayed master was not confirmed.');
 });
 await scenario('forged beer identity, missing cost and unsupported capacity cannot silently create a pricing plan',async()=>{
  const planCount=(await api('/api/lifecycle')).plans.length;
  await page.goto(base+'/pricing?'+new URLSearchParams({purchaseId,beerId:'fixed-chat',purchaseCost:'1',liters:'20'}));await page.getByRole('alert').filter({hasText:'未找到权限内匹配的采购单和酒款'}).waitFor();assert.equal(await page.getByRole('button',{name:'保存定价与杯型方案',exact:true}).count(),0);
  for(const [liters,purchasePrice,message] of [[20,'','此采购单尚未填写进货价'],[10,'1000','当前标准规则不支持']]){
   const supplier=await db.collection('suppliers').findOne({_id:supplierId});const created=await command('purchaseCreate',{beerId:'fixed-normal',supplierId,supplierVersion:supplier.version,liters,count:1,logistics:'reserved',purchasePrice,settlementTerms:'monthly'});
   await page.goto(base+'/pricing?'+new URLSearchParams({purchaseId:created.result.purchaseId,beerId:'fixed-normal',purchaseCost:'1000',liters:'30'}));await page.getByRole('alert').filter({hasText:message}).waitFor();assert.equal(await page.getByRole('radio',{name:/^选择 C330 /}).count(),0);assert.equal(await page.getByRole('button',{name:'保存定价与杯型方案',exact:true}).count(),0);
  }
  assert.equal((await api('/api/lifecycle')).plans.length,planCount,'Invalid sources must not create another plan.');
 });
 await scenario('the complete workflow and linked workspaces fit desktop and a 390px viewport',async()=>{
  await page.goto(base+'/workflow');await page.getByRole('heading',{name:'从一张订购单，到下一款上新',exact:true}).waitFor();assert.equal(await page.locator('.workflow-node').count(),10);await screenshot('08-workflow-desktop');
  await page.setViewportSize({width:390,height:844});
  for(const [name,url,ready] of [
   ['workflow','/workflow','完整用户操作流程图'],
   ['procurement','/procurement','酒款全程工作台'],
   ['pricing','/pricing?'+new URLSearchParams({purchaseId,beerId:'fixed-normal'}),'采购定价与准备'],
   ['poster','/posters?'+new URLSearchParams({purchaseId,beerId:'fixed-normal',planId:plan.id}),'海报与准备方案'],
  ]){
   await page.goto(base+url);await page.getByRole('region',{name:ready,exact:true}).waitFor();
   if(name==='procurement'){await page.locator('[data-lifecycle-purchase="'+purchaseId+'"]').waitFor();await until(async()=>await page.getByText('正在读取准备记录…',{exact:true}).count()===0,'Mobile order plans did not finish loading.');}
   if(name==='pricing'){await page.getByText('30 L',{exact:true}).waitFor();await until(async()=>await page.getByRole('radio',{name:/^选择 C330 /}).isChecked(),'Mobile saved cup did not load.');}
   if(name==='poster')await until(async()=>await page.getByRole('button',{name:'导出并归档 PNG',exact:true}).isEnabled(),'Mobile poster and fonts did not finish rendering.',60000);
   await until(async()=>await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Horizontal overflow in '+name+' at 390px.');await screenshot('09-mobile-'+name);
  }
 });
 assert.equal(external.length,0,'No external browser requests are permitted.');assert.deepEqual(errors,[],'No browser runtime errors are permitted.');
}catch(error){if(page)await screenshot('failure').catch(()=>{});throw error;}
finally{
 await browser?.close().catch(()=>{});server.kill('SIGTERM');await Promise.race([new Promise(resolve=>server.once('exit',resolve)),delay(4000)]);if(server.exitCode===null)server.kill('SIGKILL');log.end();
 assert(/^taproom_lifecycle_ui_[a-f0-9]{32}$/.test(database));await db.dropDatabase();await client.close();cleanedUp=true;
 await writeFile(path.join(evidence,'results.json'),JSON.stringify({buildId,database,base,cases,archiveAssets,browserErrors:errors,externalRequests:external,cleanedUp,limitations:['Synthetic orders and records only.','Desktop Chromium only; physical phones, microphones, printers and real Feishu were not exercised.','Pricing plans and poster archives do not publish live sales prices.']},null,2),{mode:0o600});console.log('Lifecycle UI evidence: '+evidence);
}
