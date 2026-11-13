// Frozen production build, original HTTP APIs and a disposable replica-set database.
// Every account and inventory record is synthetic. No .env or external service is used.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {createWriteStream} from 'node:fs';
import {access,mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MongoClient} from 'mongodb';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const uri=process.env.MONGODB_URI;
assert(uri&&['127.0.0.1','localhost','[::1]'].includes(new URL(uri).hostname),'explicit loopback MONGODB_URI required');
for(const name of ['.env','.env.local','.env.production','.env.production.local','.env.development','.env.development.local']){
 let exists=true;try{await access(path.join(root,name));}catch{exists=false;}
 assert(!exists,'isolated production UI tests must not load '+name);
}
const buildId=(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim();
if(process.env.EXPECTED_BUILD_ID)assert.equal(buildId,process.env.EXPECTED_BUILD_ID);
const evidence=path.resolve(process.env.EMPLOYEE_MOBILE_UI_EVIDENCE_DIR||path.join(root,'.runtime/mobile-ui-evidence'));
await mkdir(evidence,{recursive:true,mode:0o700});
const database='taproom_employee_mobile_ui_'+randomUUID().replaceAll('-','');
const client=await new MongoClient(uri).connect(),db=client.db(database);
const {createIndexes}=await import('../scripts/mongo.mjs');await createIndexes(db);
const hello=await db.admin().command({hello:1});assert(hello.isWritablePrimary&&hello.setName,'isolated writable replica set required');
const listener=createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
const base='http://127.0.0.1:'+port,log=createWriteStream(path.join(evidence,'server.log'),{mode:0o600});
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{
 cwd:root,env:{PATH:process.env.PATH||'',MONGODB_URI:uri,MONGODB_DB:database,NEXT_TELEMETRY_DISABLED:'1',APP_DEPLOYMENT_ENV:'test',APP_SECURE_COOKIES:'false',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false',SYSTEM_ASSISTANT_ENABLED:'false',TAP_CONTROL_TENCENT_ENABLED:'false'},stdio:['ignore','pipe','pipe'],
});server.stdout.pipe(log);server.stderr.pipe(log);
const cases=[],screenshots=[],errors=[],externalRequests=[],providerRequests=[],mutations=[],contexts=[];
const suffix=randomUUID().slice(0,8),ownerCredentials={username:'mobile_owner_'+suffix,password:randomUUID()};
const employee={name:'合成权限员工长姓名用于手机核对',username:'mobile_worker_'+suffix,password:randomUUID()};
const peer={name:'合成独立同事',username:'mobile_peer_'+suffix,password:randomUUID()};
const viewer={name:'合成员工查看者',username:'mobile_viewer_'+suffix,password:randomUUID()};
const labels=['采购与到货','酒款准备','语音助手','实物库存','酒头','黑板','周盘点','营业日报','酒款资料库','供应商','酒价计算','酒款资料工作表','海报设计','问题反馈','员工与权限','我的账号','订购单'];
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const navigation=page=>page.getByRole('navigation',{name:'系统导航',exact:true});
const stockBadge=page=>page.getByTestId('stock-count');
const sheet=page=>page.getByRole('region',{name:'员工完整权限单',exact:true});
const permission=(page,key)=>sheet(page).locator(`[data-permission="${key}"]`).getByRole('checkbox');
let browser,owner,ownerCookies,currentPage,initialIds,largeKegId,sameNameBeerId,employeeId,peerId,viewerId,physicalCount=0;
async function until(run,label,timeout=20000){let last;const end=Date.now()+timeout;while(Date.now()<end){try{if(await run())return;}catch(error){last=error;}await pause(60);}throw Error(label+(last?': '+last.message:''));}
async function scenario(name,run){const start=Date.now();try{await run();cases.push({name,status:'passed',milliseconds:Date.now()-start});console.log('PASS employee mobile UI: '+name);}catch(error){cases.push({name,status:'failed',milliseconds:Date.now()-start,error:error.message});throw error;}}
async function api(page,url,method='GET',body){const response=await page.request.fetch(base+url,{method,headers:{Origin:base,...(body===undefined?{}:{'Content-Type':'application/json','Idempotency-Key':randomUUID()})},...(body===undefined?{}:{data:body})});return {status:response.status(),body:await response.json()};}
async function command(page,type,payload){const before=await api(page,'/api/store');assert.equal(before.status,200);const result=await api(page,'/api/store','POST',{type,payload,revision:before.body.revision});assert.equal(result.status,200,JSON.stringify(result.body));return result.body;}
async function newPage({cookies=ownerCookies,width=1280}={}){
 const context=await browser.newContext({baseURL:base,viewport:{width,height:width<=430?880:1000},timezoneId:'Asia/Shanghai'});contexts.push(context);if(cookies)await context.addCookies(cookies);
 await context.route('**/*',async route=>{const request=route.request(),url=new URL(request.url());
  if(/^https?:$/.test(url.protocol)&&url.origin!==base){externalRequests.push(url.origin);return route.abort('blockedbyclient');}
  if(request.method()==='POST'&&['/api/system-assistant','/api/tap-control','/api/catalog/search','/api/catalog/research','/api/posters/copy'].includes(url.pathname)){providerRequests.push(url.pathname);return route.abort('blockedbyclient');}
  if(['POST','PATCH','DELETE'].includes(request.method())){let type;try{type=request.postDataJSON()?.type||request.postDataJSON()?.action;}catch{}mutations.push({path:url.pathname,method:request.method(),type});}
  return route.continue();
 });
 const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));currentPage=page;return page;
}
async function inventory(page){currentPage=page;await page.goto('/?view=stock');await page.getByRole('heading',{name:'实物库存',exact:true}).waitFor();await page.getByRole('textbox',{name:'搜索库存',exact:true}).waitFor();}
async function refresh(page){await page.evaluate(()=>window.dispatchEvent(new Event('taproom:refresh')));await expectCount(page,physicalCount);}
async function expectCount(page,count){await until(async()=>await stockBadge(page).innerText()===String(count),'global physical inventory badge '+count);assert.match(await stockBadge(page).getAttribute('aria-label'),new RegExp(`店内实物 ${count}桶`));}
async function capture(page,file,label){currentPage=page;await page.evaluate(async()=>{await document.fonts.ready;window.scrollTo({top:0,left:0,behavior:'instant'});await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});assert.equal((await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim(),buildId,'screenshots must match the frozen build');const geometry=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth}));assert(geometry.document<=geometry.viewport,label+' document overflow: '+JSON.stringify(geometry));const bytes=await page.screenshot({path:path.join(evidence,file),fullPage:true,animations:'disabled'});screenshots.push({file,label,...geometry,buildId,sha256:createHash('sha256').update(bytes).digest('hex'),nativeScreenshot:true});}
async function groupCount(page,count){await until(async()=>await page.locator('.stock-group').count()===count,'expected '+count+' stable beer groups');}
async function openEmployee(page,name=employee.name){currentPage=page;await page.goto('/team');await page.getByRole('heading',{name:'员工列表',exact:true}).waitFor();await page.getByRole('button',{name:`查看${name}完整权限单`,exact:true}).click();await sheet(page).waitFor();}
async function savePermissions(page){await sheet(page).getByRole('button',{name:'查看差异',exact:true}).click();await page.getByRole('heading',{name:'保存前权限差异',exact:true}).waitFor();const pending=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/team'&&response.request().method()==='PATCH');await sheet(page).getByRole('button',{name:'确认保存',exact:true}).click();const response=await pending;assert.equal(response.status(),200,await response.text());await sheet(page).getByRole('button',{name:'修改员工权限',exact:true}).waitFor();}
async function createEmployee(data,allow=[],deny=[]){const response=await api(owner,'/api/team','POST',{name:data.name,username:data.username,password:data.password,templateId:'staff',allow,deny});assert.equal(response.status,200,JSON.stringify(response.body));return response.body.id;}
try{
 await until(async()=>{if(server.exitCode!==null)throw Error('production Next exited');return(await fetch(base+'/api/auth')).status===200;},'isolated production server ready',30000);
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH||process.env.CHROME_PATH?{executablePath:process.env.CHROMIUM_PATH||process.env.CHROME_PATH}:{})});
 await scenario('five undated actual kegs remain physical inventory and form one collapsed stable-beer group',async()=>{
  owner=await newPage({cookies:null});assert.equal((await api(owner,'/api/auth','POST',{action:'setup',...ownerCredentials})).status,200);ownerCookies=await owner.context().cookies();
  const received=await command(owner,'receive',{beerId:'fixed-normal',count:5,liters:20,produced:'',expires:'',arrived:'',purchasePrice:'',slot:''});initialIds=received.result.ids;assert.equal(initialIds.length,5);assert.equal(new Set(initialIds).size,5);physicalCount=5;
  await inventory(owner);await expectCount(owner,5);await groupCount(owner,1);const group=owner.locator('.stock-group');assert.equal(await group.getAttribute('open'),null);assert.match(await group.locator('summary').innerText(),/正常人\s*×5桶/);assert.equal(await group.locator('.stock-row:visible').count(),0);
  await group.locator('summary').click();assert.deepEqual((await group.locator('.stock-row b').allTextContents()).sort(),[...initialIds].sort());assert.equal(await group.locator('.stock-row:visible').count(),5);assert.match(await owner.locator('.stock-summary-counts').innerText(),/可用备用\s*5桶/);await capture(owner,'01-undated-five-kegs-desktop.png','选填日期未知的五桶，展开保留独立桶号');
 });
 await scenario('keg search and availability filtering change matching groups while the navigation stays global',async()=>{
  await owner.getByRole('textbox',{name:'搜索库存',exact:true}).fill(initialIds[2]);await groupCount(owner,1);assert.match(await owner.locator('.stock-group summary').innerText(),/×1桶/);assert.equal(await owner.locator('.stock-row:visible').count(),1);await expectCount(owner,5);await owner.locator('.stock-row').click();await owner.getByRole('dialog').waitFor();assert.match(await owner.getByRole('dialog').innerText(),new RegExp(initialIds[2]));await owner.keyboard.press('Escape');await owner.getByRole('dialog').waitFor({state:'hidden'});
  await owner.getByRole('textbox',{name:'搜索库存',exact:true}).fill('');await owner.getByRole('button',{name:'可用备用',exact:true}).click();await groupCount(owner,1);await expectCount(owner,5);await owner.getByRole('button',{name:'店内实物',exact:true}).click();await groupCount(owner,1);
 });
 await scenario('ordinary receipt updates the current grouped list and navigation immediately after its original transaction',async()=>{
  const before=(await api(owner,'/api/store')).body.state.kegs.length;await owner.getByRole('button',{name:'酒桶入库',exact:true}).click();const dialog=owner.getByRole('dialog');await dialog.getByRole('combobox',{name:/选择已有酒款/}).selectOption('fixed-normal');await dialog.getByLabel('每桶容量 L',{exact:true}).fill('20');await dialog.getByLabel('到货桶数',{exact:true}).fill('2');for(const label of ['生产日期（选填）','到期日期（选填）','到货日期（选填）'])assert.equal(await dialog.getByLabel(label,{exact:true}).inputValue(),'');await dialog.getByRole('button',{name:'下一步：核对信息',exact:true}).click();
  const pending=owner.waitForResponse(response=>new URL(response.url()).pathname==='/api/store'&&response.request().method()==='POST'&&response.request().postDataJSON().type==='receive'),printed=owner.waitForResponse(response=>new URL(response.url()).pathname==='/api/store'&&response.request().method()==='POST'&&response.request().postDataJSON().type==='print');await dialog.getByRole('button',{name:'确认入库并准备标签',exact:true}).click();const response=await pending;assert.equal(response.status(),200,await response.text());physicalCount=7;await expectCount(owner,7);await until(async()=>await owner.locator('.stock-group summary').innerText().then(text=>text.includes('×7桶')),'ordinary receipt updates grouping');assert.equal((await api(owner,'/api/store')).body.state.kegs.length,before+2);
  // Owner printing prepares local label UI only; this test never clicks the print action.
  assert.equal((await printed).status(),200);await owner.getByRole('dialog').getByRole('heading',{name:'单桶标签',exact:true}).waitFor();await owner.keyboard.press('Escape');await owner.getByRole('dialog').waitFor({state:'hidden'});
 });
 await scenario('different capacities and states share one master group; same-name different IDs remain separate',async()=>{
  largeKegId=(await command(owner,'receive',{beerId:'fixed-normal',count:1,liters:30,produced:'',expires:'2099-01-01',arrived:'',purchasePrice:'',slot:'A1'})).result.ids[0];physicalCount=8;await command(owner,'inventoryHold',{kegId:initialIds[0],reason:'合成状态覆盖'});
  const sameName=(await api(owner,'/api/store')).body.state.beers.find(beer=>beer.id==='fixed-normal').name;sameNameBeerId=(await command(owner,'beerSave',{name:sameName,brewery:'合成独立酒厂 '+suffix,style:'美式IPA',origin:'中国',tags:[]})).result.beerId;assert.notEqual(sameNameBeerId,'fixed-normal');await command(owner,'receive',{beerId:sameNameBeerId,count:1,liters:20,produced:'',expires:'',arrived:'',purchasePrice:'',slot:''});physicalCount=9;
  await command(owner,'mount',{kegId:largeKegId,tap:1,scannedCode:largeKegId,connectionConfirmed:true});const mounted=(await api(owner,'/api/store')).body.state.sessions.find(session=>session.kegId===largeKegId&&!session.end);await command(owner,'pause',{kegId:largeKegId,sessionId:mounted.id,reason:'合成暂停保留绑定'});await refresh(owner);await groupCount(owner,2);const counts=await owner.locator('.stock-group summary').allTextContents();assert(counts.some(text=>text.includes('×8桶')&&text.includes('20 / 30')&&text.includes('异常')));assert(counts.some(text=>text.includes('×1桶')));const groups=owner.locator('.stock-group');for(const group of await groups.all())if(!await group.evaluate(element=>element.open))await group.locator('summary').click();assert.equal(await owner.locator('.stock-row:visible').count(),9);assert.match(await owner.locator('.stock-row').filter({hasText:largeKegId}).innerText(),/暂停供应/);await capture(owner,'02-mixed-capacity-status-and-stable-ids.png','同主档不同容量状态与同名独立主档');
  await owner.getByRole('button',{name:'上枪中',exact:true}).click();await groupCount(owner,1);assert.match(await owner.locator('.stock-group summary').innerText(),/×1桶/);await expectCount(owner,9);await owner.getByRole('button',{name:'店内实物',exact:true}).click();
  await command(owner,'dispose',{kegId:initialIds[0],destination:'discarded',reason:'合成明确报废离库'});physicalCount=8;await refresh(owner);await groupCount(owner,2);assert.equal(await owner.locator('.stock-row b').count(),8);await owner.getByRole('button',{name:'全部含历史',exact:true}).click();assert.equal(await owner.locator('.stock-row b').count(),9);await expectCount(owner,8);await owner.getByRole('button',{name:'店内实物',exact:true}).click();
 });
 await scenario('complete employee sheet distinguishes effective grants and saves only reviewed personal changes',async()=>{
  employeeId=await createEmployee(employee,['inventory.receive','supplier.view'],['tap.pause']);peerId=await createEmployee(peer);viewerId=await createEmployee(viewer,['employee.view']);const peerBefore=await db.collection('users').findOne({_id:peerId}),templatesBefore=await db.collection('permission_templates').find().project({authorizationFence:0}).sort({_id:1}).toArray();
  await openEmployee(owner);const teamBefore=(await api(owner,'/api/team')).body,target=teamBefore.users.find(user=>user.id===employeeId),expectedKeys=teamBefore.users.find(user=>user.isOwner).permissions;assert.equal(expectedKeys.length,47);
  const keys=await sheet(owner).locator('[data-permission]').evaluateAll(elements=>elements.map(element=>element.dataset.permission));assert.deepEqual([...keys].sort(),[...expectedKeys].sort());assert.equal(new Set(keys).size,keys.length);assert.equal(await sheet(owner).locator('input[type="checkbox"]:enabled').count(),0);for(const key of keys)assert.equal(await permission(owner,key).isChecked(),target.permissions.includes(key),'effective '+key);
  await sheet(owner).getByRole('button',{name:'修改员工权限',exact:true}).click();await permission(owner,'inventory.receive').uncheck();await permission(owner,'inventory.print').uncheck();await permission(owner,'count.end').check();await sheet(owner).getByRole('button',{name:'查看差异',exact:true}).click();const review=sheet(owner).getByRole('status');assert.match(await review.innerText(),/新增：结束盘点/);assert.match(await review.innerText(),/撤销：.*酒桶入库.*打印桶码/);
  const pending=owner.waitForResponse(response=>new URL(response.url()).pathname==='/api/team'&&response.request().method()==='PATCH');await sheet(owner).getByRole('button',{name:'确认保存',exact:true}).click();const saved=await pending;assert.equal(saved.status(),200,await saved.text());await sheet(owner).getByRole('button',{name:'修改员工权限',exact:true}).waitFor();const record=await db.collection('users').findOne({_id:employeeId});assert.deepEqual([...record.allow].sort(),['count.end','supplier.view']);assert.deepEqual([...record.deny].sort(),['inventory.print','tap.pause']);assert.equal(record.permissionVersion,target.permissionVersion+1);assert.deepEqual(await db.collection('users').findOne({_id:peerId}),peerBefore);assert.deepEqual(await db.collection('permission_templates').find().project({authorizationFence:0}).sort({_id:1}).toArray(),templatesBefore);assert.equal((await db.collection('permission_audit').findOne({target:employeeId,action:'employee.grant'}))!==null,true);
  const stale=await api(owner,'/api/team','PATCH',{action:'grant',userId:employeeId,version:target.permissionVersion,name:employee.name,templateId:'staff',allow:[],deny:[]});assert.equal(stale.status,409);assert.deepEqual(await db.collection('users').findOne({_id:employeeId}),record);
  await sheet(owner).getByRole('button',{name:'修改员工权限',exact:true}).click();await sheet(owner).getByRole('button',{name:'打印桶码恢复岗位继承',exact:true}).click();assert(await permission(owner,'inventory.print').isChecked());await savePermissions(owner);const restored=await db.collection('users').findOne({_id:employeeId});assert(!restored.deny.includes('inventory.print'));assert(restored.deny.includes('tap.pause'));assert(restored.allow.includes('supplier.view'));await expectCount(owner,8);await capture(owner,'03-complete-permission-sheet-desktop.png','完整权限来源与只修改当前员工');
 });
 await scenario('employee-view permission exposes the complete sheet without granting edit controls or API writes',async()=>{
  const password=randomUUID(),page=await newPage({cookies:null});assert.equal((await api(page,'/api/auth','POST',{action:'login',username:viewer.username,password:viewer.password})).status,200);assert.equal((await api(page,'/api/account','PATCH',{currentPassword:viewer.password,newPassword:password})).status,200);assert.equal((await api(page,'/api/auth','POST',{action:'login',username:viewer.username,password})).status,200);await openEmployee(page);assert.equal(await sheet(page).getByRole('button',{name:'修改员工权限',exact:true}).count(),0);assert.equal(await sheet(page).locator('input[type="checkbox"]:enabled').count(),0);assert.equal(await sheet(page).locator('[data-permission]').count(),47);const before=await db.collection('users').findOne({_id:employeeId});const forbidden=await api(page,'/api/team','PATCH',{action:'grant',userId:employeeId,version:before.permissionVersion,name:employee.name,templateId:'staff',allow:['inventory.receive'],deny:[]});assert.equal(forbidden.status,403);assert.deepEqual(await db.collection('users').findOne({_id:employeeId}),before);await expectCount(page,8);await page.context().close();
 });
 await scenario('360, 390, 430 and 1280 CSS-pixel pages keep inventory, employee permissions and assistant usable',async()=>{
  for(const width of [360,390,430,1280]){const page=await newPage({width});await inventory(page);await expectCount(page,8);await groupCount(page,2);for(const group of await page.locator('.stock-group').all())if(!await group.evaluate(element=>element.open))await group.locator('summary').click();await capture(page,`04-stock-${width}.png`,width+'px 库存与独立桶号');await page.getByRole('button',{name:'酒桶入库',exact:true}).click();await page.getByRole('dialog').getByLabel('到货桶数',{exact:true}).fill('1');await capture(page,`05-receive-form-${width}.png`,width+'px 普通入库表单');await page.keyboard.press('Escape');await openEmployee(page);await sheet(page).getByRole('button',{name:'修改员工权限',exact:true}).click();await capture(page,`06-permissions-${width}.png`,width+'px 完整权限勾选');await sheet(page).getByRole('button',{name:'取消修改',exact:true}).click();await page.goto('/tap-control');await page.getByRole('tab',{name:'文字输入',exact:true}).waitFor();await capture(page,`07-assistant-${width}.png`,width+'px 助手布局');await page.context().close();}
 });
 await scenario('employee initial read can recover in place after a transient API failure',async()=>{
  const page=await newPage({width:390});let failing=true;
  await page.route('**/api/team',route=>failing?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'合成员工资料暂不可读'})}):route.continue());
  await page.goto('/team');await page.getByRole('button',{name:'重新读取员工资料',exact:true}).waitFor();failing=false;
  await page.getByRole('button',{name:'重新读取员工资料',exact:true}).click();await page.getByRole('heading',{name:'员工列表',exact:true}).waitFor();await page.context().close();
 });
 await scenario('every authorized navigation entry can be revealed and activated at all four widths',async()=>{
  for(const width of [360,390,430,1280]){const page=await newPage({width});await inventory(page);assert.equal(await navigation(page).locator('.nav-item').count(),labels.length);for(const label of labels){const entry=navigation(page).locator('.nav-item').filter({hasText:label}).first();await entry.scrollIntoViewIfNeeded();await entry.click();await until(async()=>await navigation(page).locator('[aria-current="page"]').innerText().then(text=>text.includes(label)),'navigation selects '+label+' at '+width);const geometry=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth}));assert(geometry.document<=geometry.viewport,label+' page overflow at '+width);
    const unnamed=await page.locator('button').evaluateAll(buttons=>buttons.filter(button=>{
     if(!button.getClientRects().length||getComputedStyle(button).visibility==='hidden')return false;
     const named=button.getAttribute('aria-label')||button.getAttribute('title')||(button.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent||'').join('').trim();
     const text=[...button.childNodes].map(node=>node.nodeType===Node.TEXT_NODE?node.textContent:node instanceof HTMLElement&&getComputedStyle(node).display!=='none'?node.textContent:'').join('').trim();
     return !named&&!text;
    }).map(button=>button.outerHTML.slice(0,200)));
    assert.deepEqual(unnamed,[],label+' has an unnamed visible button at '+width);
   }
   await expectCount(page,8);await page.context().close();}
 });
 await scenario('failed inventory refresh stays unknown when detail and scan dialogs clear local errors',async()=>{
  const page=await newPage({width:390});await inventory(page);await expectCount(page,8);await page.route('**/api/store',route=>route.request().method()==='GET'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'合成库存读取失败'})}):route.continue());await page.getByRole('button',{name:'刷新数据',exact:true}).click();await until(async()=>await stockBadge(page).innerText()==='?','failed loaded inventory remains unknown');const first=page.locator('.stock-group').first();if(!await first.evaluate(element=>element.open))await first.locator('summary').click();await first.locator('.stock-row').first().click();await page.getByRole('dialog').waitFor();assert.equal(await page.getByTestId('stock-count').innerText(),'?','opening old keg details cannot certify the stale count');await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});assert.equal(await stockBadge(page).innerText(),'?');await page.getByRole('button',{name:'扫码查询',exact:true}).click();await page.getByRole('dialog').waitFor();assert.equal(await page.getByTestId('stock-count').innerText(),'?','opening scan cannot clear a failed inventory read');await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});await page.unroute('**/api/store');await page.getByRole('button',{name:'刷新数据',exact:true}).click();await expectCount(page,8);await page.context().close();
 });
 await scenario('standalone navigation reports a failed read as unknown and returns to the global physical count',async()=>{
  const page=await newPage();await page.route('**/api/store',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'合成库存读取失败'})}));await page.goto('/team');await page.getByRole('heading',{name:'员工列表',exact:true}).waitFor();await until(async()=>await stockBadge(page).innerText()==='?','failed count remains unknown');assert.match(await stockBadge(page).getAttribute('aria-label'),/读取失败/);await page.unroute('**/api/store');await page.evaluate(()=>window.dispatchEvent(new Event('taproom:refresh')));await expectCount(page,8);await page.context().close();
 });
 assert.deepEqual(errors,[],'no browser runtime errors');assert.deepEqual(externalRequests,[],'no attempted external browser requests');assert.deepEqual(providerRequests,[],'no model/ASR/search/image provider requests');
}catch(error){if(currentPage&&!currentPage.isClosed())try{await currentPage.screenshot({path:path.join(evidence,'failure.png'),fullPage:true,animations:'disabled'});}catch{}throw error;}
finally{
 await writeFile(path.join(evidence,'results.json'),JSON.stringify({buildId,database,cases,screenshots,errors,externalRequests,providerRequests,mutations,scope:'Original production APIs, synthetic accounts and isolated replica-set data; no physical device, microphone or external service verification.'},null,2)+'\n',{mode:0o600});
 for(const context of contexts)await context.close().catch(()=>{});await browser?.close();server.kill('SIGTERM');await until(()=>server.exitCode!==null||server.signalCode!==null,'owned production server stopped',10000).catch(async()=>{server.kill('SIGKILL');await until(()=>server.exitCode!==null||server.signalCode!==null,'owned production server killed',5000);});log.end();assert(database.startsWith('taproom_employee_mobile_ui_'));await db.dropDatabase();await client.close();
}
