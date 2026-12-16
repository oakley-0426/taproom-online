// Built UI and real APIs against a disposable random synthetic database.
// Transport failures are injected only at the browser boundary; no operating data is used.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {MongoClient} from 'mongodb';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),uri=process.env.MONGODB_URI;
assert(uri&&['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'Explicit loopback test replica set required');
assert(!(await readdir(root)).some(name=>/^\.env/i.test(name)&&name!=='.env.example'),'Use a checkout without actual environment files');
const database='taproom_preparation_create_ui_'+randomUUID().replaceAll('-',''),evidence=path.resolve(process.env.PREPARATION_CREATE_EVIDENCE||'/tmp/'+database);
await mkdir(evidence,{recursive:true,mode:0o700});
const client=await new MongoClient(uri,{serverSelectionTimeoutMS:5000}).connect(),db=client.db(database),hello=await db.admin().command({hello:1});
assert(hello.setName&&hello.isWritablePrimary);
const {createIndexes}=await import('../scripts/mongo.mjs');await createIndexes(db);
const listener=createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
const base='http://127.0.0.1:'+port,buildId=(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim(),cookieName='prep_create_'+randomUUID().slice(0,8);
const log=createWriteStream(path.join(evidence,'server.log'),{mode:0o600}),safeEnv=Object.fromEntries(['PATH','HOME','TMPDIR','LANG'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...safeEnv,NODE_ENV:'production',MONGODB_URI:uri,MONGODB_DB:database,APP_DEPLOYMENT_ENV:'test',APP_SESSION_COOKIE_NAME:cookieName,APP_SECURE_COOKIES:'false',NEXT_TELEMETRY_DISABLED:'1',V084_DEVELOPMENT_SERVICE_MODE:'synthetic',V084_DEVELOPMENT_BUILD_ID:buildId,SYSTEM_ASSISTANT_ENABLED:'false',TAP_CONTROL_TENCENT_ENABLED:'false',POSTER_COPY_ENABLED:'false',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false'},stdio:['ignore','pipe','pipe']});server.stdout.pipe(log);server.stderr.pipe(log);
const cases=[],errors=[],external=[],screenshots=[],paymentOrders=[],approvalMutations=[],delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let browser,context,page,supplierId,rememberedCupId,legacy,existing,multiple,lost,legacyFormShape,cleanedUp=false;
async function until(check,message,timeout=30000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{if(await check())return;}catch(error){last=error;}await delay(100);}throw Error(message+(last?': '+last.message:''));}
async function scenario(name,work){const started=Date.now();try{await work();cases.push({name,status:'passed',milliseconds:Date.now()-started});console.log('PASS preparation create UI: '+name);}catch(error){cases.push({name,status:'failed',error:error.message});throw error;}}
async function api(url,method='GET',data,status=200,target=page){const result=await target.request.fetch(base+url,{method,headers:{Origin:base,'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(data===undefined?{}:{data})}),body=await result.json();assert.equal(result.status(),status,url+' '+JSON.stringify(body));return body;}
const store=()=>api('/api/store'),form=()=>page.getByRole('region',{name:'多酒款订购单',exact:true});
async function screenshot(name){const file=path.join(evidence,name+'.png');await page.screenshot({path:file,fullPage:true});screenshots.push(file);}
async function fit(){await until(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'No horizontal page overflow',3000);}
async function selectMaster(label,option){await form().getByRole('combobox',{name:label,exact:true}).click();await page.getByRole('option',{name:option}).click();}
async function openPreparation(){await page.goto(base+'/preparation');await page.locator('.prep-steps').getByRole('button',{name:'创建订购单',exact:true}).waitFor();await page.locator('#preorder-create').click();await form().waitFor();await until(()=>form().getByRole('combobox',{name:'供应商',exact:true}).isEnabled(),'Supplier field is enabled');}
async function fillHeader(number){await selectMaster('供应商','合成建单供应商');await form().getByLabel('订购单号 / 内部识别名',{exact:true}).fill(number);await form().getByLabel('共同预计到货时间',{exact:true}).fill('2027-02-15');}
async function fillLine(index,{beer='正常人',newBeer,count='2',liters='20'}={}){
 const label='明细 '+index+' ';
 if(newBeer){await form().getByRole('combobox',{name:label+'酒款',exact:true}).click();await page.getByRole('button',{name:'＋ 新增酒款',exact:true}).click();await form().getByLabel(label+'新增酒款名称',{exact:true}).fill(newBeer);await form().getByLabel(label+'新增酒厂',{exact:true}).fill('合成建单酒厂');}
 else await selectMaster(label+'酒款',new RegExp(' · '+beer+' · '));
 await form().getByLabel(label+'容量',{exact:true}).fill(liters);await form().getByLabel(label+'桶数',{exact:true}).fill(count);assert.equal(await form().getByLabel(/明细 \d+ (标签价|进货价)/).count(),0);await form().getByLabel(label+'实付金额',{exact:true}).fill('800');
}
async function review(){await form().getByRole('button',{name:'逐款核对后继续',exact:true}).click();await form().getByRole('heading',{name:'核对整张订购单',exact:true}).waitFor();}
function orderResponse(){return page.waitForResponse(response=>new URL(response.url()).pathname==='/api/procurement/orders'&&response.request().method()==='POST');}
async function confirmSave(){const response=orderResponse();await form().getByRole('button',{name:'确认保存整张订购单',exact:true}).click();const saved=await response,body=await saved.json();assert.equal(saved.status(),200,JSON.stringify(body));return body.result;}
async function atPurchase(receipt,index=0,name){await page.locator('.prep-stage[data-stage=information]').waitFor();await until(async()=>{const url=new URL(page.url());return url.searchParams.get('orderId')===receipt.orderId&&url.searchParams.get('purchaseId')===receipt.purchaseIds[index]&&await page.getByLabel('选择准备订单',{exact:true}).inputValue()==='order:'+receipt.orderId;},'Preparation must retain the exact order and purchase from its receipt');if(name)await until(()=>page.getByLabel('准备酒款名称',{exact:true}).inputValue().then(value=>value===name),'Correct beer details must appear');}
async function reviewPayment(){await form().getByRole('button',{name:/保存并发起付款审批/}).click();await form().getByRole('heading',{name:'核对整张订购单',exact:true}).waitFor();}
async function confirmPayment(){const response=orderResponse();await form().getByRole('button',{name:/保存并发起付款审批/}).click();const saved=await response,body=await saved.json();assert.equal(saved.status(),200,JSON.stringify(body));return body.result;}
async function atApproval(receipt,number){
 await until(()=>{const url=new URL(page.url());return url.pathname==='/orders'&&url.searchParams.get('bookingOrder')===receipt.orderId&&url.searchParams.get('paymentApproval')==='1';},'Payment route retains exact saved order');
 const panel=page.getByRole('region',{name:'整单付款审批',exact:true});await panel.getByRole('button',{name:'收起付款审批',exact:true}).waitFor();const summary=panel.locator('.order-approval-summary span');await summary.waitFor();assert.equal((await summary.innerText()).split(' · ')[0],number);assert.equal(await panel.getByRole('list',{name:'本次整单付款明细',exact:true}).getByRole('listitem').count(),receipt.purchaseIds.length);
 const workspace=await api('/api/procurement/order-approvals?orderId='+encodeURIComponent(receipt.orderId));assert.equal(workspace.order.id,receipt.orderId);assert.deepEqual(workspace.order.lines.map(line=>line.purchaseId).sort(),[...receipt.purchaseIds].sort());assert.equal(workspace.invoice,null);assert.equal(workspace.order.paid,false);assert.deepEqual(approvalMutations,[]);
}
async function originalFormShape(){return form().evaluate(node=>Array.from(node.querySelectorAll('input,select')).map(field=>({tag:field.tagName,type:field.getAttribute('type'),label:field.getAttribute('aria-label'),required:field.required,min:field.getAttribute('min'),max:field.getAttribute('max'),step:field.getAttribute('step')})));}
try{
 await until(async()=>(await fetch(base+'/api/auth')).status===200,'Production app starts',60000);
 browser=await chromium.launch({headless:true,...(process.env.BROWSER_FONTCONFIG_FILE?{env:{...process.env,FONTCONFIG_FILE:process.env.BROWSER_FONTCONFIG_FILE}}:{}),...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.route('**/*',route=>{const url=route.request().url();if(/^https?:/.test(url)&&!url.startsWith(base+'/')){external.push(new URL(url).origin);return route.abort('blockedbyclient');}return route.continue();});
 page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept());await page.route('**/api/procurement/order-approvals',route=>{if(route.request().method()==='POST'){approvalMutations.push(route.request().postData());return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Synthetic UI does not authorize payment submission'})});}return route.continue();});
 await scenario('isolated account, supplier and original orders creation preserve legacy save behavior',async()=>{
  const password='Synthetic-'+randomUUID()+'Aa!';await api('/api/auth','POST',{action:'setup',username:'prep_create_'+randomUUID().slice(0,8),password});const owner=(await store()).me,ownerRecord=await db.collection('users').findOne({_id:owner.id}),developerName='prep_developer_'+randomUUID().slice(0,8);assert(ownerRecord);await db.collection('users').insertOne({_id:randomUUID(),username:developerName,passwordHash:ownerRecord.passwordHash,role:'staff',accountType:'developer',passwordVersion:0,permissionVersion:1});await api('/api/auth','POST',{action:'login',username:developerName,password});const developer=(await store()).me;assert.equal(developer.isDeveloper,true);assert(developer.permissions.includes('beer.edit'));
  await store();supplierId=(await api('/api/suppliers','POST',{name:'合成建单供应商',contact:'',phone:'',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'isolated UI fixture',leadMin:'',leadMax:'',beerIds:['fixed-normal','fixed-chat'],status:'active',settlementTerms:'monthly'})).id;
  rememberedCupId=(await api('/api/catalog','POST',{action:'cup',name:'合成标准杯400mL',group:'直杯'})).id;assert(rememberedCupId);assert.equal((await db.collection('beers').updateOne({_id:'fixed-chat'},{$set:{catalogCupId:rememberedCupId,'catalog.10':'合成标准杯400mL'}})).matchedCount,1);
  await page.goto(base+'/orders');await page.locator('#preorder-create').click();await form().waitFor();legacyFormShape=await originalFormShape();
  assert.equal(await form().getByLabel('明细 1 桶数',{exact:true}).inputValue(),'1');
  await fillHeader('合成原入口单');await fillLine(1);await review();legacy=await confirmSave();
  await until(()=>page.locator('#preorder-create').isVisible(),'Original creator closes after save');
  assert.equal(new URL(page.url()).pathname,'/orders');assert.equal(await form().count(),0);
  await page.getByText('订购单已保存。付款、收货另行记录。',{exact:true}).waitFor();const success=page.getByRole('region',{name:'订购单保存成功',exact:true});await success.getByText('合成原入口单',{exact:true}).waitFor();await until(()=>success.getByRole('button',{name:'发起付款审批',exact:true}).isEnabled(),'Original saved-order payment entry is preserved');
  assert((await api('/api/procurement/orders')).orders.some(order=>order.id===legacy.orderId));assert.equal((await store()).state.kegs.length,0);
  await screenshot('01-original-orders-save');
 });
 await scenario('existing beer creation reuses the complete original form and continues in place',async()=>{
  await openPreparation();assert.deepEqual(await originalFormShape(),legacyFormShape,'Both entrances must expose the same form fields and validation attributes');
  await fillHeader('合成准备已有酒单');await fillLine(1,{beer:'聊天记录'});await review();existing=await confirmSave();await atPurchase(existing,0,'聊天记录');const savedDraft=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/preparation/drafts'&&response.request().method()==='POST');await page.locator('.prep-header').getByRole('button',{name:'保存草稿',exact:true}).click();assert.equal((await savedDraft).status(),200);const preparedDraft=(await api('/api/preparation/drafts?key='+encodeURIComponent('purchase:'+existing.purchaseIds[0]))).draft;assert.equal(preparedDraft.payload.forms.selectedCupId,'C400');assert.equal(preparedDraft.payload.forms.catalogCupId,rememberedCupId);
  assert.equal(new URL(page.url()).pathname,'/preparation');assert.equal(await form().count(),0);
  assert((await api('/api/procurement/orders')).orders.some(order=>order.id===existing.orderId));assert.equal((await store()).state.kegs.length,0);await screenshot('02-existing-beer-continues');
 });
 await scenario('multi-line order defaults to first line, switches exact details and survives refresh',async()=>{
  await openPreparation();await fillHeader('合成准备多明细单');await fillLine(1);
  await form().getByRole('button',{name:'添加一款明细',exact:true}).click();await fillLine(2,{newBeer:'合成准备新酒',count:'3',liters:'30'});await page.setViewportSize({width:390,height:844});await fit();const mobileFields=await form().locator('.preorder-line-fields').evaluateAll(nodes=>nodes.map(node=>({columns:getComputedStyle(node).gridTemplateColumns.split(/\s+/).length,inputWidths:[...node.querySelectorAll('input[type=number]')].map(input=>input.getBoundingClientRect().width)})));assert(mobileFields.every(fields=>fields.columns<=2&&fields.inputWidths.every(width=>width>100)),'At 390px, shared creation form uses at most two columns and usable input widths');await screenshot('03a-create-multi-line-mobile');await page.setViewportSize({width:1440,height:1000});await review();multiple=await confirmSave();
  assert.equal(multiple.purchaseIds.length,2);await atPurchase(multiple,0,'正常人');
  await page.locator('.prep-line-switch').getByRole('button',{name:/合成准备新酒/}).click();await atPurchase(multiple,1,'合成准备新酒');
  await page.reload();await atPurchase(multiple,1,'合成准备新酒');
  await page.getByLabel('选择准备订单',{exact:true}).selectOption('order:'+existing.orderId);await atPurchase(existing,0,'聊天记录');
  await page.getByLabel('选择准备订单',{exact:true}).selectOption('order:'+multiple.orderId);await atPurchase(multiple,0,'正常人');
  await page.locator('.prep-line-switch').getByRole('button',{name:/合成准备新酒/}).click();await atPurchase(multiple,1,'合成准备新酒');
  await page.setViewportSize({width:390,height:844});await fit();await screenshot('03-multi-line-mobile');await page.reload();await atPurchase(multiple,1,'合成准备新酒');await fit();
  assert.equal((await store()).state.kegs.length,0);await page.setViewportSize({width:1440,height:1000});
 });
 await scenario('existing orders skip creation and preserve the chosen order and line on reload',async()=>{
  await page.goto(base+'/preparation');await page.getByLabel('选择准备订单',{exact:true}).selectOption('order:'+legacy.orderId);await atPurchase(legacy,0,'正常人');assert.equal(await form().count(),0);await page.reload();await atPurchase(legacy,0,'正常人');
 });
 await scenario('explicit submit failure retains editable inputs and permits correction without creating a duplicate',async()=>{
  const count=(await store()).state.purchases.length;
  await openPreparation();await fillHeader('合成提交失败保留');await fillLine(1);
  let failed=false;const fail=route=>{if(route.request().method()==='POST'&&!failed){failed=true;return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({message:'合成提交失败，请核对'})});}return route.continue();};await page.route('**/api/procurement/orders',fail);
  await review();const response=orderResponse();await form().getByRole('button',{name:'确认保存整张订购单',exact:true}).click();assert.equal((await response).status(),400);await form().getByRole('alert').filter({hasText:'合成提交失败'}).waitFor();
  assert.equal(await form().getByLabel('订购单号 / 内部识别名',{exact:true}).inputValue(),'合成提交失败保留');assert.equal(await form().getByLabel('明细 1 桶数',{exact:true}).inputValue(),'2');assert.equal((await store()).state.purchases.length,count);
  await page.unroute('**/api/procurement/orders',fail);await form().getByLabel('明细 1 桶数',{exact:true}).fill('4');await review();const saved=await confirmSave();await atPurchase(saved,0,'正常人');assert.equal((await store()).state.purchases.length,count+1);
 });
 await scenario('unknown pre-commit failure retries the frozen request and keeps the creation step',async()=>{
  const count=(await store()).state.purchases.length,requests=[];let failed=false;
  await openPreparation();await fillHeader('合成未知提交重试');await fillLine(1);
  const fail=route=>{if(route.request().method()==='POST'){requests.push({key:route.request().headers()['idempotency-key'],body:route.request().postData()});if(!failed){failed=true;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'合成保存回执未确认',outcomeUnknown:true})});}}return route.continue();};await page.route('**/api/procurement/orders',fail);
  await review();await form().getByRole('button',{name:'确认保存整张订购单',exact:true}).click();await form().getByRole('button',{name:'重试并核对原提交',exact:true}).waitFor();assert.equal((await store()).state.purchases.length,count);assert(await page.getByLabel('选择准备订单',{exact:true}).isDisabled());
  const response=orderResponse();await form().getByRole('button',{name:'重试并核对原提交',exact:true}).click();const data=await(await response).json();await atPurchase(data.result,0,'正常人');assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);assert.equal((await store()).state.purchases.length,count+1);await page.unroute('**/api/procurement/orders',fail);
 });
 await scenario('committed response loss survives refresh and retries exactly one order with the original key',async()=>{
  const count=(await store()).state.purchases.length,requests=[];let intercepted=false;
  await openPreparation();await fillHeader('合成丢失回执单');await fillLine(1,{newBeer:'合成丢回执新酒'});
  const lose=async route=>{if(route.request().method()==='POST'){requests.push({key:route.request().headers()['idempotency-key'],body:route.request().postData()});if(!intercepted){intercepted=true;const response=await route.fetch();assert.equal(response.status(),200);lost=(await response.json()).result;return route.abort('failed');}}return route.continue();};await page.route('**/api/procurement/orders',lose);
  await review();await form().getByRole('button',{name:'确认保存整张订购单',exact:true}).click();await form().getByRole('button',{name:'重试并核对原提交',exact:true}).waitFor();
  assert.equal((await store()).state.purchases.length,count+1);assert.equal(await form().getByLabel('明细 1 新增酒款名称',{exact:true}).inputValue(),'合成丢回执新酒');await screenshot('04-unknown-receipt-preserved');
  await page.reload();if(await page.locator('#preorder-create').count())await page.locator('#preorder-create').click();
  await form().getByRole('button',{name:'重试并核对原提交',exact:true}).waitFor();const response=orderResponse();await form().getByRole('button',{name:'重试并核对原提交',exact:true}).click();const data=await(await response).json();assert.equal(data.reused,true);await atPurchase(lost,0,'合成丢回执新酒');
  assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);assert.equal((await store()).state.purchases.length,count+1);assert.equal(await db.collection('beers').countDocuments({name:'合成丢回执新酒'}),1);await page.unroute('**/api/procurement/orders',lose);
 });
 await scenario('incomplete success receipt cannot advance; replay recovers the same committed order',async()=>{
  const count=(await store()).state.purchases.length,requests=[];let intercepted=false,saved;
  await openPreparation();await fillHeader('合成不完整回执单');await fillLine(1);
  const malformed=async route=>{if(route.request().method()==='POST'){requests.push({key:route.request().headers()['idempotency-key'],body:route.request().postData()});if(!intercepted){intercepted=true;const response=await route.fetch();assert.equal(response.status(),200);saved=(await response.json()).result;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({result:{orderId:saved.orderId},revision:99})});}}return route.continue();};await page.route('**/api/procurement/orders',malformed);
  await review();await form().getByRole('button',{name:'确认保存整张订购单',exact:true}).click();await form().getByRole('button',{name:'重试并核对原提交',exact:true}).waitFor();assert.equal(await form().getByLabel('订购单号 / 内部识别名',{exact:true}).inputValue(),'合成不完整回执单');assert.equal((await store()).state.purchases.length,count+1);
  await form().getByRole('button',{name:'重试并核对原提交',exact:true}).click();await atPurchase(saved,0,'正常人');assert.deepEqual(requests[0],requests[1]);assert.equal((await store()).state.purchases.length,count+1);await page.unroute('**/api/procurement/orders',malformed);
 });
 await scenario('confirmed receipt keeps the new selection while preparation reads fail and recover',async()=>{
  const count=(await store()).state.purchases.length;let committed=false,submitted=0,saved;
  await openPreparation();await fillHeader('合成保存后读取失败');await fillLine(1,{beer:'聊天记录'});
  const observe=async route=>{if(route.request().method()==='POST'){submitted++;const response=await route.fetch();assert.equal(response.status(),200);saved=(await response.json()).result;committed=true;return route.fulfill({response});}return route.continue();};
  const failRead=route=>committed?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'合成准备明细暂不可读'})}):route.continue();
  await page.route('**/api/procurement/orders',observe);await page.route('**/api/lifecycle',failRead);
  await review();await confirmSave();await page.getByRole('button',{name:'读取已保存订购单',exact:true}).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('orderId'),saved.orderId);assert.equal(new URL(page.url()).searchParams.get('purchaseId'),saved.purchaseIds[0]);assert.equal(await form().count(),0);
  assert.equal((await store()).state.purchases.length,count+1);await page.reload();await page.getByRole('alert').filter({hasText:'合成准备明细暂不可读'}).waitFor();assert.equal(new URL(page.url()).searchParams.get('orderId'),saved.orderId);assert.equal(new URL(page.url()).searchParams.get('purchaseId'),saved.purchaseIds[0]);assert.equal(await form().count(),0);assert.equal(await page.locator('#preorder-create').count(),0);await page.unroute('**/api/lifecycle',failRead);await page.getByRole('button',{name:'重新读取准备记录',exact:true}).click();await atPurchase(saved,0,'聊天记录');
  assert.equal(submitted,1);assert.equal((await store()).state.purchases.length,count+1);await page.unroute('**/api/procurement/orders',observe);
 });

 await scenario('read-only account cannot create via the new entry or the existing API',async()=>{
  const before=(await store()).state,token=randomUUID(),userId='prep-create-reader-'+randomUUID();
  await db.collection('users').insertOne({_id:userId,username:userId,name:'合成只读账号',role:'staff',templateId:'readonly',allow:['purchase.view','beer.view','catalog.view','supplier.view'],deny:['purchase.edit','beer.edit'],passwordHash:'synthetic-unusable',passwordVersion:0,permissionVersion:0});
  await db.collection('auth_sessions').insertOne({_id:createHash('sha256').update(token).digest('hex'),userId,passwordVersion:0,expiresAt:new Date(Date.now()+60000)});
  const readerContext=await browser.newContext();await readerContext.addCookies([{name:cookieName,value:token,url:base}]);const reader=await readerContext.newPage();
  await reader.goto(base+'/preparation');await reader.getByLabel('选择准备订单',{exact:true}).waitFor();const create=reader.getByRole('button',{name:'新建订购单',exact:true});assert(await create.count()===0||await create.isDisabled());
  await api('/api/procurement/orders','POST',{number:'未授权建单',revision:(await store()).revision,confirmed:true,lines:[{beerId:'fixed-normal',supplierId,supplierVersion:1,liters:20,count:1,labelPrice:'1000',purchasePrice:'800',expectedArrival:'2027-02',logistics:'reserved'}]},403,reader);
  await reader.getByLabel('选择准备订单',{exact:true}).selectOption('order:'+legacy.orderId);await reader.locator('.prep-stage[data-stage=information]').waitFor();await readerContext.close();assert.deepEqual((await store()).state,before);
 });
 await scenario('payment action validates and reviews first, then opens the exact whole-order approval without submitting it',async()=>{
  const before=(await store()).state.purchases.length;await openPreparation();const pay=form().getByRole('button',{name:/保存并发起付款审批/});await pay.waitFor();await pay.click();await form().getByRole('alert').waitFor();assert.equal(new URL(page.url()).pathname,'/preparation');assert.equal((await store()).state.purchases.length,before);
  await fillHeader('合成建单后付款');await fillLine(1);await form().getByRole('button',{name:'添加一款明细',exact:true}).click();await fillLine(2,{beer:'聊天记录',count:'3'});
  await page.setViewportSize({width:390,height:844});await fit();await screenshot('06-create-payment-entry-mobile');await reviewPayment();assert.equal((await store()).state.purchases.length,before);assert.equal(new URL(page.url()).pathname,'/preparation');
  const saved=await confirmPayment();paymentOrders.push(saved);assert.equal(saved.purchaseIds.length,2);await atApproval(saved,'合成建单后付款');
  const approval=await api('/api/procurement/order-approvals?orderId='+encodeURIComponent(saved.orderId));
  assert.equal(approval.order.totalCents,400000);assert.deepEqual(saved.purchaseIds.map(id=>approval.order.lines.find(l=>l.purchaseId===id).amountCents),[160000,240000]);
  assert.equal((await store()).state.purchases.length,before+2);await fit();await screenshot('07-correct-whole-order-payment-mobile');await page.setViewportSize({width:1440,height:1000});
 });
 await scenario('explicit payment-path save failure stays editable and does not open an approval',async()=>{
  const before=(await store()).state.purchases.length;await openPreparation();await fillHeader('合成付款路径保存失败');await fillLine(1);let failed=false;
  const fail=route=>{if(route.request().method()==='POST'&&!failed){failed=true;return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({message:'合成付款前建单失败'})});}return route.continue();};await page.route('**/api/procurement/orders',fail);
  await reviewPayment();const response=orderResponse();await form().getByRole('button',{name:/保存并发起付款审批/}).click();assert.equal((await response).status(),400);await form().getByRole('alert').filter({hasText:'合成付款前建单失败'}).waitFor();assert.equal(new URL(page.url()).pathname,'/preparation');assert.equal(await page.getByRole('region',{name:'整单付款审批',exact:true}).count(),0);assert.equal((await store()).state.purchases.length,before);assert.equal(await form().getByLabel('订购单号 / 内部识别名',{exact:true}).inputValue(),'合成付款路径保存失败');
  await page.unroute('**/api/procurement/orders',fail);await form().getByLabel('明细 1 桶数',{exact:true}).fill('4');await reviewPayment();const saved=await confirmPayment();paymentOrders.push(saved);await atApproval(saved,'合成付款路径保存失败');assert.equal((await store()).state.purchases.length,before+1);
 });
 await scenario('payment intent survives lost save receipt and refresh, reusing one order and idempotency key',async()=>{
  const before=(await store()).state.purchases.length,requests=[];let intercepted=false,saved;
  await openPreparation();await fillHeader('合成付款路径丢回执');await fillLine(1,{newBeer:'合成付款丢回执新酒'});
  const lose=async route=>{if(route.request().method()==='POST'){requests.push({key:route.request().headers()['idempotency-key'],body:route.request().postData()});if(!intercepted){intercepted=true;const response=await route.fetch();assert.equal(response.status(),200);saved=(await response.json()).result;return route.abort('failed');}}return route.continue();};await page.route('**/api/procurement/orders',lose);
  await reviewPayment();await form().getByRole('button',{name:/保存并发起付款审批/}).click();await form().getByRole('button',{name:'重试并核对原提交',exact:true}).waitFor();assert.equal(new URL(page.url()).pathname,'/preparation');assert.equal((await store()).state.purchases.length,before+1);await page.reload();await form().getByRole('button',{name:'重试并核对原提交',exact:true}).waitFor();const response=orderResponse();await form().getByRole('button',{name:'重试并核对原提交',exact:true}).click();const replay=await(await response).json();assert.equal(replay.reused,true);assert.equal(replay.result.orderId,saved.orderId);paymentOrders.push(saved);await atApproval(saved,'合成付款路径丢回执');assert.equal((await store()).state.purchases.length,before+1);assert.equal(await db.collection('beers').countDocuments({name:'合成付款丢回执新酒'}),1);assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);await page.unroute('**/api/procurement/orders',lose);
 });
 await scenario('purchase editor without payment permission keeps normal creation and has no payment action',async()=>{
  const before=(await store()).state,token=randomUUID(),userId='prep-create-no-pay-'+randomUUID();await db.collection('users').insertOne({_id:userId,username:userId,name:'合成无付款权限',role:'staff',templateId:'readonly',allow:['purchase.view','purchase.edit','beer.view','catalog.view','supplier.view'],deny:['purchase.pay'],passwordHash:'synthetic-unusable',passwordVersion:0,permissionVersion:0});await db.collection('auth_sessions').insertOne({_id:createHash('sha256').update(token).digest('hex'),userId,passwordVersion:0,expiresAt:new Date(Date.now()+60000)});
  const restrictedContext=await browser.newContext();await restrictedContext.addCookies([{name:cookieName,value:token,url:base}]);const restricted=await restrictedContext.newPage();await restricted.goto(base+'/preparation');await restricted.locator('#preorder-create').click();const restrictedForm=restricted.getByRole('region',{name:'多酒款订购单',exact:true});await restrictedForm.waitFor();assert.equal(await restrictedForm.getByRole('button',{name:/保存并发起付款审批/}).count(),0);await restrictedForm.getByRole('button',{name:'逐款核对后继续',exact:true}).waitFor();await restrictedContext.close();assert.deepEqual((await store()).state,before);
 });
 await scenario('recognized order uses its original image and goes straight from review to one simulated Feishu submission',async()=>{
  await openPreparation();
  await page.route('**/api/procurement/beer-image',route=>route.fulfill({json:{supplierName:'合成建单供应商',rows:[
    {name:'正常人',brewery:'',liters:'20',count:'1',labelPrice:'1450',purchasePrice:''},
    {name:'聊天记录',brewery:'',liters:'20',count:'1',labelPrice:'1800',purchasePrice:'1600'}
  ]}}));
  const image=Buffer.from(await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=120;canvas.height=120;canvas.getContext('2d').fillRect(0,0,120,120);return canvas.toDataURL().split(',')[1];}),'base64');
  await form().getByLabel('选择酒标或订购单图片').first().setInputFiles({name:'confirmed.png',mimeType:'image/png',buffer:image});
  await form().getByText(/已将图片中的 2 款酒全部展开/).waitFor();
  await until(async()=>(await form().getByRole('combobox',{name:'供应商',exact:true}).innerText()).includes('合成建单供应商'),'Supplier recognized');
  await form().getByLabel('共同预计到货时间',{exact:true}).fill('2027-02-15');
  const steps=[];let saved;
  const handle=async route=>{
    const req=route.request();
    if(req.method()!=='POST')return route.continue();
    if(req.headers()['content-type'].startsWith('multipart/form-data')){
      steps.push('save');
      const response=await route.fetch();saved=await response.json();
      if(!response.ok())return route.fulfill({response});
      saved.capability.ready=true;
      return route.fulfill({json:saved});
    }
    const input=req.postDataJSON();steps.push(input.action);
    if(!saved?.invoice||input.action!=='submit'||input.id!==saved.invoice.id||input.version!==saved.invoice.version||input.confirmed!==true)return route.fulfill({status:409,json:{message:'Unexpected synthetic submit'}});
    return route.fulfill({json:{...saved,invoice:{...saved.invoice,status:'submitted'}}});
  };
  await page.route('**/api/procurement/order-approvals',handle);
  await review();assert.deepEqual(steps,[]);
  await form().getByRole('button',{name:'确认订购单并提交飞书付款审批',exact:true}).click();
  await until(()=>steps.length===2||!!saved?.message,'Save and simulated provider submit');
  assert.deepEqual(steps,['save','submit'],saved?.message);
  assert.equal(saved.order.totalCents,305000);assert.equal(saved.invoice.name,'confirmed.png');
  const confirmed=(await store()).state.purchases.filter(p=>p.orderRef?.id===saved.order.id);
  assert.equal(confirmed.length,2);
  assert.deepEqual(confirmed.map(p=>[p.purchasePrice,p.booking.labelPrice]).sort(),[['1450','1450'],['1600','1600']]);
  await page.waitForURL(url=>url.pathname==='/orders'&&url.searchParams.get('bookingOrder')===saved.order.id);
  await page.reload();await page.locator('#preorder-create').waitFor();assert.deepEqual(steps,['save','submit']);
  await page.unroute('**/api/procurement/order-approvals',handle);
 });
 await scenario('confirmed legacy order uses its paid price for four cups and persists the selected price after reopen',async()=>{
  const purchaseId=legacy.purchaseIds[0];
  const result=await db.collection('purchases').updateOne({_id:purchaseId,'booking.originalQuantity':2},{$set:{purchasePrice:'','booking.labelPrice':'1600'}});
  assert.equal(result.matchedCount,1);
  await page.goto(base+'/preparation?orderId='+legacy.orderId+'&purchaseId='+purchaseId);await atPurchase(legacy,0,'正常人');
  await page.getByLabel('准备酒精度',{exact:true}).fill('5.2');
  await page.getByRole('button',{name:'保存资料，继续价格与杯型',exact:true}).click();
  const buttons=page.locator('.prep-cup-options button'),next=page.getByRole('button',{name:'继续海报',exact:true});
  await buttons.first().waitFor();await until(()=>buttons.first().isEnabled(),'Four cup prices must unlock after beer information finishes saving');assert.equal(await buttons.count(),4);
  assert.equal(await page.getByLabel('准备成本转换',{exact:true}).count(),0);
  assert.match(await page.locator('.prep-card-heading').last().innerText(),/1600/);
  for(const [index,price] of ['80','87','96','106'].entries()){
   const button=buttons.nth(index);assert(await button.isEnabled());assert.match(await button.innerText(),new RegExp('¥\\s*'+price+'(?:\\D|$)'));
  }
  await buttons.first().click();await until(()=>next.isEnabled(),'Cup did not persist on the original order');
  const readPlan=async()=>{const data=await api('/api/lifecycle?purchaseId='+purchaseId);assert.equal(data.sources.find(s=>s.purchaseId===purchaseId).purchaseCost,'1600');const plan=data.plans.find(p=>p.purchaseId===purchaseId);assert.equal(plan.pricing.storePrice,'80');assert.equal(plan.pricing.effectivePurchaseCost,'1600');assert.equal(plan.cup.pricingCupId,'C330');return plan.version;};
  const version=await readPlan();await screenshot('06-legacy-four-cups');
  await page.goto(base+'/orders');await page.goto(base+'/preparation?orderId='+legacy.orderId+'&purchaseId='+purchaseId);
  await page.locator('.prep-steps').getByRole('button',{name:/价格与杯型/}).click();await until(()=>next.isEnabled(),'Saved price was lost on reopen');
  assert.equal(await buttons.first().getAttribute('aria-pressed'),'true');assert.equal(await readPlan(),version);
  await next.click();await page.locator('.prep-stage[data-stage=poster]').waitFor();
  assert.equal((await db.collection('purchases').findOne({_id:purchaseId})).purchasePrice,'');
 });
 await scenario('all created orders remain visible at the original entry and no inventory was received',async()=>{
  await page.goto(base+'/orders');await page.locator('#preorder-create').waitFor();const orders=(await api('/api/procurement/orders')).orders,state=(await store()).state;
  for(const receipt of [legacy,existing,multiple,lost,...paymentOrders])assert(orders.some(order=>order.id===receipt.orderId));
  assert.equal(state.kegs.length,0);assert(state.purchases.every(purchase=>purchase.paymentStatus==='unpaid'&&(purchase.receiptIds||[]).length===0));await screenshot('05-orders-visible-after-preparation');
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(approvalMutations,[]);
}catch(error){if(page){console.error('Failure UI: '+JSON.stringify(await page.evaluate(()=>({url:location.href,alerts:[...document.querySelectorAll('[role=alert]')].map(node=>node.textContent),body:document.body.innerText.slice(-4000)})).catch(()=>({}))));await screenshot('failure').catch(()=>{});}throw error;}
finally{
 if(browser)await browser.close();if(server.exitCode===null){server.kill('SIGTERM');await until(()=>server.exitCode!==null,'Temporary app exit',10000).catch(()=>{server.kill('SIGKILL');});}
 assert(/^taproom_preparation_create_ui_[a-f0-9]{32}$/.test(database));await db.dropDatabase();cleanedUp=true;await client.close();log.end();
 await writeFile(path.join(evidence,'results.json'),JSON.stringify({at:new Date().toISOString(),buildId,cases,errors,external,approvalMutations,screenshots,cleanedUp,limitations:['Production build and actual APIs use only a disposable random synthetic database.','HTTP failures and response loss are declared browser transport fixtures; the response-loss orders committed through the real API.','No real provider calls, physical devices, live business records or formal deployment.']},null,2)+'\n',{mode:0o600});console.log('Evidence: '+evidence);
}

