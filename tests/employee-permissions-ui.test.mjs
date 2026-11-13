// Real Chromium + production Next.js + a fresh, disposable MongoDB database.
// Prerequisites: make build, a loopback MongoDB replica set, and Playwright/Chromium.
// Run: node --env-file=.env.local tests/employee-permissions-ui.test.mjs
// Optional: PLAYWRIGHT_MODULE, CHROMIUM_PATH, EMPLOYEE_UI_EVIDENCE_DIR.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {mkdir,writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MongoClient} from 'mongodb';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const uri=process.env.MONGODB_URI;
assert(uri,'MONGODB_URI is required');
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'UI tests require a loopback-only MongoDB URI');
const database='taproom_permissions_ui_'+randomUUID().replaceAll('-','');
const evidence=path.resolve(process.env.EMPLOYEE_UI_EVIDENCE_DIR||'/tmp/'+database);
await mkdir(evidence,{recursive:true,mode:0o700});
const listener=createServer();
await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
const port=listener.address().port;
await new Promise(resolve=>listener.close(resolve));
const base=`http://127.0.0.1:${port}`;
const client=await new MongoClient(uri).connect(),db=client.db(database);
const {createIndexes}=await import('../scripts/mongo.mjs');
await createIndexes(db);
const serverLog=createWriteStream(path.join(evidence,'server.log'),{mode:0o600});
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{
  cwd:root,env:{...process.env,MONGODB_DB:database,NEXT_TELEMETRY_DISABLED:'1'},stdio:['ignore','pipe','pipe'],
});
server.stdout.pipe(serverLog);server.stderr.pipe(serverLog);
const cases=[],errors=[];
let browser,owner,employee,peer,manager,currentPage,managerRoleProbe;
const passwords={owner:randomUUID(),initial:randomUUID(),changed:randomUUID(),reset:randomUUID(),final:randomUUID(),peer:randomUUID(),peerChanged:randomUUID(),manager:randomUUID(),managerChanged:randomUUID()};
const names={owner:'ui_owner_'+randomUUID().slice(0,8),worker:'ui_worker_'+randomUUID().slice(0,8),peer:'ui_peer_'+randomUUID().slice(0,8),manager:'ui_manager_'+randomUUID().slice(0,8)};
async function until(fn,message,timeout=15000){
  const end=Date.now()+timeout;let last;
  while(Date.now()<end){try{if(await fn())return;}catch(e){last=e;}await new Promise(resolve=>setTimeout(resolve,100));}
  throw new Error(message+(last?': '+last.message:''));
}
async function scenario(name,run){
  const started=Date.now();
  try{await run();cases.push({name,status:'passed',milliseconds:Date.now()-started});console.log('PASS UI: '+name);}
  catch(error){cases.push({name,status:'failed',milliseconds:Date.now()-started,error:error.message});throw error;}
}
async function newPage(viewport={width:1440,height:1000}){
  const context=await browser.newContext({baseURL:base,viewport});
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.message));
  return page;
}
async function login(page,username,password){
  currentPage=page;await page.goto('/');
  await page.getByLabel('账号',{exact:true}).fill(username);
  await page.getByLabel('密码',{exact:true}).fill(password);
  const response=page.waitForResponse(r=>r.url()===base+'/api/auth'&&r.request().method()==='POST');
  await page.getByRole('button',{name:'登录',exact:true}).click();
  assert.equal((await response).status(),200);
}
async function team(page){currentPage=page;await page.goto('/team');await page.getByRole('heading',{name:'员工列表',exact:true}).waitFor();}
async function permission(page,label,value){
  const sheet=page.getByRole('region',{name:'员工完整权限单',exact:true});
  const checkbox=sheet.getByRole('checkbox',{name:label,exact:true});
  if(value==='inherit'){
    const reset=sheet.getByRole('button',{name:label+'恢复岗位继承',exact:true});
    if(await reset.count())await reset.click();
  }else if(value==='allow')await checkbox.check();
  else await checkbox.uncheck();
}
async function save(page,method='PATCH',status=200){
  await page.getByRole('button',{name:'查看差异',exact:true}).click();
  await page.getByRole('heading',{name:'保存前权限差异',exact:true}).waitFor();
  const pending=page.waitForResponse(r=>r.url()===base+'/api/team'&&r.request().method()===method);
  await page.getByRole('button',{name:'确认保存',exact:true}).click();
  assert.equal((await pending).status(),status);
  if(status===200)await page.getByRole('button',{name:'修改员工权限',exact:true}).waitFor();
}
async function action(page,label){
  const pending=page.waitForResponse(r=>r.url()===base+'/api/team'&&r.request().method()==='PATCH');
  await page.getByRole('button',{name:label,exact:true}).click();
  assert.equal((await pending).status(),200);
  await until(async()=>await page.getByRole('button',{name:'撤销全部登录会话',exact:true}).isEnabled(),'account action completed');
}
async function createEmployee(page,{name,username,password,role='staff',allow=[]}){
  await page.getByRole('button',{name:'新建员工',exact:true}).click();
  await page.getByLabel('姓名',{exact:true}).fill(name);
  await page.getByLabel('登录名',{exact:true}).fill(username);
  await page.getByLabel('初始密码',{exact:true}).fill(password);
  await page.getByLabel(/^岗位/).selectOption(role);
  for(const label of allow)await permission(page,label,'allow');
  await save(page,'POST');
  await page.getByRole('button',{name,exact:true}).waitFor();
}
async function changePassword(page,oldPassword,newPassword){
  await page.waitForURL('**/account');
  await page.getByLabel('当前密码',{exact:true}).fill(oldPassword);
  await page.getByLabel('新密码',{exact:true}).fill(newPassword);
  await page.getByLabel('再次输入新密码',{exact:true}).fill(newPassword);
  await page.getByRole('button',{name:'修改密码',exact:true}).click();
  await page.getByRole('status').filter({hasText:'密码已修改'}).waitFor();
}
async function selectWorker(page){await team(page);await page.getByRole('button',{name:'验收员工',exact:true}).click();await page.getByRole('button',{name:'修改员工权限',exact:true}).click();}
try{
  await until(async()=>{if(server.exitCode!==null)throw Error('Next server exited');try{return (await fetch(base+'/api/auth')).status===200;}catch{return false;}},'production server ready',30000);
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
  owner=await newPage();employee=await newPage();peer=await newPage();manager=await newPage();
  await scenario('owner setup and protected owner controls',async()=>{
    currentPage=owner;await owner.goto('/');
    await owner.getByLabel('账号',{exact:true}).fill(names.owner);
    await owner.getByLabel('密码',{exact:true}).fill(passwords.owner);
    await owner.getByRole('button',{name:'创建管理员并开始测试',exact:true}).click();
    await owner.getByRole('link',{name:'店员账号',exact:true}).waitFor();
    await owner.getByRole('link',{name:'店员账号',exact:true}).click();
    await owner.getByRole('button',{name:names.owner+'（所有者）',exact:true}).click();
    await owner.getByText('所有者受保护，请在“我的账号”修改密码。这里不提供所有者交接。',{exact:true}).waitFor();
    assert.equal(await owner.getByRole('button',{name:'停用并撤销全部会话',exact:true}).count(),0);
    assert.equal(await owner.getByRole('button',{name:'重置密码并退出全部会话',exact:true}).count(),0);
  });
  await scenario('create employee with explicit permission review and pending password status',async()=>{
    await createEmployee(owner,{name:'验收员工',username:names.worker,password:passwords.initial,allow:['酒桶入库']});
    const row=owner.getByRole('row').filter({hasText:names.worker});
    assert.match(await row.innerText(),/待改密/);assert.match(await row.innerText(),/尚未登录/);
    const user=await db.collection('users').findOne({username:names.worker});
    assert.equal(user.mustChangePassword,true);assert(user.allow.includes('inventory.receive'));
  });
  await scenario('first login blocks business access until password change and revokes old session',async()=>{
    await login(employee,names.worker,passwords.initial);
    await employee.waitForURL('**/account');
    assert.equal((await employee.request.get('/api/store')).status(),403);
    await changePassword(employee,passwords.initial,passwords.changed);
    assert.equal((await employee.request.get('/api/account')).status(),401);
    await login(employee,names.worker,passwords.changed);
    await employee.getByRole('button',{name:'酒桶入库',exact:true}).waitFor();
    assert(await employee.getByRole('button',{name:'酒桶入库',exact:true}).isEnabled());
    assert.equal(await employee.getByRole('link',{name:'店员账号',exact:true}).count(),0);
    const user=await db.collection('users').findOne({username:names.worker});
    assert.equal(user.mustChangePassword,false);assert(user.lastLoginAt instanceof Date);
  });
  await scenario('second employee has a separate login and receives only default staff permissions',async()=>{
    await team(owner);await createEmployee(owner,{name:'验收同事',username:names.peer,password:passwords.peer});
    await login(peer,names.peer,passwords.peer);await changePassword(peer,passwords.peer,passwords.peerChanged);
    await login(peer,names.peer,passwords.peerChanged);
    await peer.getByRole('button',{name:'酒桶入库',exact:true}).waitFor();
    assert(await peer.getByRole('button',{name:'酒桶入库',exact:true}).isDisabled());
    const auth=(await (await peer.request.get('/api/auth')).json()).user;
    assert.equal(auth.name,'验收同事');assert(!auth.permissions.includes('inventory.receive'));
  });
  await scenario('revoking a grant closes an open operation and disables it on existing login',async()=>{
    currentPage=employee;await employee.getByRole('button',{name:'酒桶入库',exact:true}).click();
    await employee.getByRole('dialog').waitFor();
    await selectWorker(owner);await permission(owner,'酒桶入库','deny');await save(owner);
    // Use the actual 12-second refresh timer; no mocked requests or React state edits.
    await employee.bringToFront();
    await employee.getByRole('dialog').waitFor({state:'hidden',timeout:20000});
    assert(await employee.getByRole('button',{name:'酒桶入库',exact:true}).isDisabled());
    const user=(await (await employee.request.get('/api/auth')).json()).user;
    assert(!user.permissions.includes('inventory.receive'));
  });
  await scenario('readonly role conversion and template update change existing session visibility',async()=>{
    await selectWorker(owner);await owner.getByLabel(/^岗位/).selectOption('readonly');
    await permission(owner,'酒款查看','allow');await save(owner);
    await employee.reload();await employee.getByRole('button',{name:'刷新数据',exact:true}).waitFor();
    assert.equal(await employee.locator('.tap-card').count(),0);
    assert(await employee.getByRole('button',{name:'酒桶入库',exact:true}).isDisabled());
    const roleSection=owner.locator('section').filter({has:owner.getByRole('heading',{name:'可编辑岗位模板',exact:true})});
    await roleSection.locator('select').selectOption('readonly');
    await roleSection.getByLabel('库存查看',{exact:true}).check();
    await action(owner,'保存上述模板差异');
    await employee.reload();await until(async()=>await employee.locator('.tap-card').count()===20,'readonly inventory view granted by template');
    assert(await employee.getByRole('button',{name:'酒桶入库',exact:true}).isDisabled());
  });
  await scenario('delegated manager cannot create another manager or grant management permissions',async()=>{
    await team(owner);await createEmployee(owner,{name:'验收店长',username:names.manager,password:passwords.manager,role:'manager',allow:['员工查看','员工创建','员工停用与撤销会话','员工密码重置','员工授权修改']});
    await login(manager,names.manager,passwords.manager);await changePassword(manager,passwords.manager,passwords.managerChanged);
    await login(manager,names.manager,passwords.managerChanged);await team(manager);
    assert.equal(await manager.getByRole('heading',{name:'可编辑岗位模板',exact:true}).count(),0);
    await manager.getByRole('button',{name:'新建员工',exact:true}).click();
    await manager.getByLabel('姓名',{exact:true}).fill('不可创建');
    await manager.getByLabel('登录名',{exact:true}).fill('forbidden_'+randomUUID().slice(0,8));
    await manager.getByLabel('初始密码',{exact:true}).fill(randomUUID());
    const managerActor=(await (await manager.request.get('/api/team')).json()).me;
    managerRoleProbe={actor:{isOwner:managerActor.isOwner,permissions:managerActor.permissions},select:await manager.getByLabel(/^岗位/).evaluate(select=>({disabled:select.disabled,options:[...select.options].map(option=>({value:option.value,disabled:option.disabled}))}))};
    console.log('Delegated manager role probe: '+JSON.stringify(managerRoleProbe));
    assert.equal(managerActor.isOwner,false);assert(!managerActor.permissions.includes('employee.managers'));assert(managerActor.permissions.includes('employee.grant'));
    assert.equal(managerRoleProbe.select.disabled,false,'the ordinary role selector remains editable');
    assert(await manager.getByRole('option',{name:'店长',exact:true}).evaluate(option=>option.disabled),'the manager role option is natively disabled for delegated managers');
    assert(await manager.getByRole('region',{name:'员工完整权限单',exact:true}).getByRole('checkbox',{name:'员工查看',exact:true}).isDisabled());
    const attempt=async templateId=>manager.evaluate(async payload=>{
      const response=await fetch('/api/team',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      return {status:response.status,body:await response.json()};
    },{name:'不可创建',username:'forbidden_'+randomUUID().slice(0,8),password:randomUUID(),templateId,allow:templateId==='staff'?['employee.view']:[],deny:[]});
    const senior=await attempt('manager');assert.equal(senior.status,403);assert.match(senior.body.message,/未获管理店长授权/);
    const management=await attempt('staff');assert.equal(management.status,403);assert.match(management.body.message,/不得超出自己的授权范围或授予员工管理权限/);
    assert.equal(await db.collection('users').countDocuments({displayName:'不可创建'}),0);
  });
  await scenario('revoke all sessions logs out employee without disabling the account',async()=>{
    await selectWorker(owner);await action(owner,'撤销全部登录会话');
    assert.equal((await employee.request.get('/api/account')).status(),401);
    assert.equal((await peer.request.get('/api/account')).status(),200,'revoking one employee must not revoke another employee');
    await employee.reload();await employee.getByRole('button',{name:'登录',exact:true}).waitFor();
    const user=await db.collection('users').findOne({username:names.worker});assert(!user.disabled);
    await login(employee,names.worker,passwords.changed);
    await employee.getByRole('button',{name:'刷新数据',exact:true}).waitFor();
  });
  await scenario('disable denies login and re-enable never revives the old session',async()=>{
    await selectWorker(owner);await action(owner,'停用并撤销全部会话');
    assert.equal((await employee.request.get('/api/account')).status(),401);
    await employee.reload();await employee.getByLabel('账号',{exact:true}).fill(names.worker);
    await employee.getByLabel('密码',{exact:true}).fill(passwords.changed);
    await employee.getByRole('button',{name:'登录',exact:true}).click();
    await employee.getByRole('alert').filter({hasText:'账号或密码不正确'}).waitFor();
    await action(owner,'启用员工');
    assert.equal((await employee.request.get('/api/account')).status(),401);
    await login(employee,names.worker,passwords.changed);
    await employee.getByRole('button',{name:'刷新数据',exact:true}).waitFor();
  });
  await scenario('password reset revokes sessions and enforces a new first-login password change',async()=>{
    await selectWorker(owner);await owner.getByLabel('新初始密码',{exact:true}).fill(passwords.reset);
    await action(owner,'重置密码并退出全部会话');
    assert.equal((await employee.request.get('/api/account')).status(),401);
    await login(employee,names.worker,passwords.reset);
    await employee.waitForURL('**/account');assert.equal((await employee.request.get('/api/store')).status(),403);
    await changePassword(employee,passwords.reset,passwords.final);
    await login(employee,names.worker,passwords.final);
    await employee.getByRole('button',{name:'刷新数据',exact:true}).waitFor();
  });
  await scenario('narrow viewport employee controls and audit contain no password material',async()=>{
    await selectWorker(owner);await owner.setViewportSize({width:390,height:844});
    const region=owner.getByRole('region',{name:'员工列表，可横向滚动',exact:true});
    const mobile=await region.evaluate(el=>({width:el.clientWidth,scrollWidth:el.scrollWidth,bodyWidth:document.documentElement.scrollWidth,viewport:innerWidth,tableWidth:el.querySelector('table').getBoundingClientRect().width,statusWhiteSpace:getComputedStyle(el.querySelector('tbody td:nth-child(4)')).whiteSpace}));
    assert(mobile.scrollWidth>mobile.width,'employee table scrolls inside its own region on narrow screens');
    assert(mobile.tableWidth>=980,'employee columns retain their readable width');
    assert(mobile.bodyWidth<=mobile.viewport,'page itself does not overflow horizontally');
    assert.equal(mobile.statusWhiteSpace,'nowrap');
    await region.focus();await owner.keyboard.press('ArrowRight');
    await until(async()=>await region.evaluate(el=>el.scrollLeft>0),'employee table supports keyboard horizontal scrolling');
    await owner.getByRole('columnheader',{name:'有效权限',exact:true}).scrollIntoViewIfNeeded();
    assert(await owner.getByRole('columnheader',{name:'有效权限',exact:true}).isVisible());
    await owner.getByRole('columnheader',{name:'姓名',exact:true}).scrollIntoViewIfNeeded();
    await owner.getByLabel('姓名',{exact:true}).fill('验收员工');
    await owner.getByRole('button',{name:'查看差异',exact:true}).click();
    await owner.getByRole('heading',{name:'保存前权限差异',exact:true}).waitFor();
    await owner.screenshot({path:path.join(evidence,'employee-mobile.png'),fullPage:true});
    await owner.setViewportSize({width:1440,height:1000});
    assert((await owner.locator('main').boundingBox()).width>1000,'employee page uses the available desktop space');
    const desktop=await region.evaluate(el=>({width:el.clientWidth,scrollWidth:el.scrollWidth}));
    assert(desktop.scrollWidth<=desktop.width,'desktop table shows all columns without horizontal scrolling');
    await owner.screenshot({path:path.join(evidence,'employee-desktop.png'),fullPage:true});
    const audit=JSON.stringify(await db.collection('permission_audit').find({}).toArray());
    assert(audit.includes('employee.create')&&audit.includes('employee.disable')&&audit.includes('employee.reset')&&audit.includes('employee.revoke')&&audit.includes('template.update'));
    for(const password of Object.values(passwords))assert(!audit.includes(password));
    assert(!audit.includes('passwordHash'));assert.equal(errors.length,0,'browser page errors: '+errors.join('; '));
  });
}catch(error){
  if(currentPage)await currentPage.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});
  console.error(error.stack);process.exitCode=1;
}finally{
  await browser?.close();
  server.kill('SIGTERM');
  await new Promise(resolve=>{if(server.exitCode!==null)resolve();else {server.once('exit',resolve);setTimeout(()=>{server.kill('SIGKILL');resolve();},5000).unref();}});
  serverLog.end();
  // Only this random test database is eligible for deletion.
  assert(/^taproom_permissions_ui_[a-f0-9]{32}$/.test(database));
  await db.dropDatabase();await client.close();
  await writeFile(path.join(evidence,'results.json'),JSON.stringify({database,chromium:browser?.version(),cases,managerRoleProbe,browserErrors:errors,cleanedUp:true,limitations:['Chromium only; no physical phone, camera, printer, or cross-device execution.','This is employee lifecycle UI coverage, not the full action-by-action business permission matrix.']},null,2),{mode:0o600});
  console.log(`UI scenarios: ${cases.filter(x=>x.status==='passed').length} passed, ${cases.filter(x=>x.status==='failed').length} failed. Evidence: ${evidence}. Random test database dropped.`);
}
