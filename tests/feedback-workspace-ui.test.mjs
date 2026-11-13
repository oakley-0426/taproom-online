// Final production Build, real browser buttons, isolated database, no external service calls.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MongoClient} from 'mongodb';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const uri=process.env.MONGODB_URI;assert(uri&&['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname));
const buildId=(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim();
const database='taproom_feedback_workspace_ui_'+randomUUID().replaceAll('-',''),evidence=path.resolve(process.env.FEEDBACK_WORKSPACE_EVIDENCE_DIR||'/tmp/'+database);await mkdir(evidence,{recursive:true,mode:0o700});
const listener=createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));const base='http://127.0.0.1:'+port,cookie='taproom_feedback_workspace_ui';
const client=await new MongoClient(uri).connect(),db=client.db(database),tokens={},ids=[];
const {createIndexes}=await import('../scripts/mongo.mjs');await createIndexes(db);await db.collection('store_meta').insertOne({_id:'main',owner:'owner',revision:0,businessDay:new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'}),closedDays:[],nextKeg:1});
for(const id of ['lead','h1','h2','reporter','peer']){tokens[id]=randomBytes(32).toString('hex');await db.collection('users').insertOne({_id:id,username:id,displayName:id,role:'staff',templateId:'readonly',feedbackSupportLead:id==='lead',allow:id.startsWith('h')?['feedback.handle']:[],permissionVersion:0,passwordVersion:0,passwordHash:'synthetic-unusable-password'});await db.collection('auth_sessions').insertOne({_id:createHash('sha256').update(tokens[id]).digest('hex'),userId:id,passwordVersion:0,expiresAt:new Date(Date.now()+3600000)});}
for(let i=0;i<35;i++){const id=i.toString(16).padStart(64,'0');ids.push(id);await db.collection('employee_feedback').insertOne({_id:id,requestId:'FB-'+String(i).padStart(4,'0'),reporterId:'reporter',reporterName:'reporter',handlerUserIds:[],what:'合成软件反馈 '+String(i).padStart(2,'0'),actual:'仅用于逐按钮验收',page:'/',appVersion:'synthetic',status:i===0?'resolved':'pending',version:1,creationHash:id,hasScreenshot:false,createdAt:new Date(i*1000),updatedAt:new Date(i*1000),...(i===33?{source:{realm:'supplier',supplierId:'synthetic',memberId:'synthetic',page:'/supplier'}}:{})});}
const log=createWriteStream(path.join(evidence,'server.log'),{mode:0o600});const safeEnv=Object.fromEntries(['PATH','HOME','TMPDIR','LANG'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...safeEnv,NODE_ENV:'production',MONGODB_URI:uri,MONGODB_DB:database,APP_DEPLOYMENT_ENV:'test',APP_SESSION_COOKIE_NAME:cookie,FEEDBACK_HANDLER_USER_IDS:'h1,h2',NEXT_TELEMETRY_DISABLED:'1',V084_DEVELOPMENT_SERVICE_MODE:'synthetic',FEEDBACK_WECOM_ENABLED:'false',FEISHU_APPROVAL_ENABLED:'false',SYSTEM_ASSISTANT_ENABLED:'false',TAP_CONTROL_TENCENT_ENABLED:'false',POSTER_COPY_ENABLED:'false'},stdio:['ignore','pipe','pipe']});server.stdout.pipe(log);server.stderr.pipe(log);
const cases=[],errors=[],outside=[];let browser,lead,h1,h2,reporter,peer;
async function until(run,label,timeout=20000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{if(await run())return;}catch(e){last=e;}await new Promise(r=>setTimeout(r,100));}throw Error(label+(last?': '+last.message:''));}
async function scenario(name,run){const start=Date.now();try{await run();cases.push({name,status:'passed',milliseconds:Date.now()-start});console.log('PASS feedback workspace UI: '+name);}catch(error){cases.push({name,status:'failed',error:error.message});if(lead)await lead.screenshot({path:path.join(evidence,'failure.png'),fullPage:true});throw error;}}
async function page(who){const context=await browser.newContext({baseURL:base,viewport:{width:1440,height:1000}});await context.addCookies([{name:cookie,value:tokens[who],url:base,httpOnly:true,sameSite:'Strict'}]);const p=await context.newPage();p.setDefaultTimeout(15000);p.on('pageerror',e=>errors.push(e.message));await p.route('**/*',route=>{const u=route.request().url();if(u.startsWith(base)||u.startsWith('data:')||u.startsWith('blob:'))return route.continue();outside.push(u);return route.abort();});return p;}
async function open(p,id){await p.getByTestId('feedback-item-'+id).click();await p.getByTestId('feedback-request-id').waitFor();assert.equal((await p.getByTestId('feedback-request-id').textContent()).trim(),'FB-'+String(parseInt(id,16)).padStart(4,'0'));}
async function clickSaved(p,name){const response=p.waitForResponse(r=>r.request().method()==='PATCH'&&/\/api\/feedback\/[a-f0-9]{64}$/.test(r.url()));await p.getByRole('button',{name,exact:true}).click();const r=await response;assert.equal(r.status(),200,await r.text());return r.json();}
async function api(p,url,method='GET',body){return p.evaluate(async({url,method,body})=>{const r=await fetch(url,{method,...(body?{headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json()};},{url,method,body});}
try{
 await until(async()=>{if(server.exitCode!==null)throw Error('server exited');try{return (await fetch(base+'/api/auth')).status===200;}catch{return false;}},'production server readiness',30000);
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});lead=await page('lead');h1=await page('h1');h2=await page('h2');reporter=await page('reporter');peer=await page('peer');
 await scenario('support-only account opens independent page; search, status, source, unassigned, next, previous and refresh controls work',async()=>{
  await lead.goto('/developer-feedback');await lead.getByRole('heading',{name:'开发者工单工作台',exact:true}).waitFor();await until(()=>lead.getByText('共 35 条 · 第 1 页',{exact:true}).count(),'full queue count');assert(await lead.locator('.feedback-list-item').first().evaluate(element=>element.scrollHeight<=element.clientHeight+1),'ticket text must fit without clipping');
  await lead.getByRole('button',{name:'下一页',exact:true}).click();await lead.getByText('共 35 条 · 第 2 页',{exact:true}).waitFor();await lead.getByTestId('feedback-item-'+ids[0]).waitFor();
  await lead.getByRole('button',{name:'上一页',exact:true}).click();await lead.getByText('共 35 条 · 第 1 页',{exact:true}).waitFor();
  await lead.getByLabel('搜索工单',{exact:true}).fill('FB-0034');await lead.getByText('共 1 条 · 第 1 页',{exact:true}).waitFor();await lead.getByLabel('搜索工单',{exact:true}).fill('');
  await lead.getByLabel(/^状态/).selectOption('resolved');await lead.getByText('共 1 条 · 第 1 页',{exact:true}).waitFor();await lead.getByLabel(/^状态/).selectOption('');
  await lead.getByLabel(/^来源/).selectOption('supplier');await lead.getByText('共 1 条 · 第 1 页',{exact:true}).waitFor();await lead.getByLabel(/^来源/).selectOption('');await lead.getByLabel('只看未分派').check();await lead.getByText('共 35 条 · 第 1 页',{exact:true}).waitFor();await lead.getByLabel('只看未分派').uncheck();await lead.getByRole('button',{name:'刷新反馈',exact:true}).click();
 });
 await scenario('assign and transfer buttons grant current handler, revoke previous handler and keep original history',async()=>{
  await open(lead,ids[34]);await lead.getByLabel(/^处理人/).selectOption('h1');await clickSaved(lead,'分派／转派');await h1.goto('/developer-feedback');await h1.getByTestId('feedback-item-'+ids[34]).waitFor();await open(h1,ids[34]);
  await lead.getByLabel(/^处理人/).selectOption('h2');await clickSaved(lead,'分派／转派');await h2.goto('/developer-feedback');await h2.getByTestId('feedback-item-'+ids[34]).waitFor();await h1.getByRole('button',{name:'刷新反馈',exact:true}).click();await until(()=>h1.getByTestId('feedback-item-'+ids[34]).count().then(x=>x===0),'old handler removed');assert.equal((await api(h1,'/api/feedback/'+ids[34])).status,404);assert.equal((await api(h2,'/api/feedback/'+ids[34])).status,200);
 });
 await scenario('claim and unassign buttons preserve physical data and make unassigned queue usable',async()=>{
  await clickSaved(lead,'由我接单');assert((await db.collection('employee_feedback').findOne({_id:ids[34]})).handlerUserIds.includes('lead'));await clickSaved(lead,'移回未分派');assert.deepEqual((await db.collection('employee_feedback').findOne({_id:ids[34]})).handlerUserIds,[]);
  await lead.getByLabel('只看未分派').check();await lead.getByTestId('feedback-item-'+ids[34]).waitFor();await lead.getByLabel('只看未分派').uncheck();await open(lead,ids[34]);await clickSaved(lead,'由我接单');
 });
 await scenario('start, reply, failed retest and reporter-only resolution remain on same original ticket',async()=>{
  await clickSaved(lead,'开始处理');await lead.getByLabel('处理回复',{exact:true}).fill('请在当前环境复测此合成功能');await lead.getByLabel(/^回复后状态/).selectOption('retest');await clickSaved(lead,'发送回复');assert.equal(await lead.getByRole('button',{name:'复测通过，确认已解决',exact:true}).count(),0);
  await reporter.goto('/feedback');await reporter.getByTestId('feedback-item-'+ids[34]).waitFor();await open(reporter,ids[34]);await clickSaved(reporter,'仍有问题，继续处理');await lead.getByRole('button',{name:'刷新反馈',exact:true}).click();await lead.getByTestId('feedback-current-status').filter({hasText:'处理中'}).waitFor();await lead.getByLabel('处理回复',{exact:true}).fill('第二次修复，请复测');await lead.getByLabel(/^回复后状态/).selectOption('retest');await clickSaved(lead,'发送回复');await reporter.getByRole('button',{name:'刷新反馈',exact:true}).click();await reporter.getByRole('button',{name:'复测通过，确认已解决',exact:true}).waitFor();await clickSaved(reporter,'复测通过，确认已解决');assert.equal((await db.collection('employee_feedback').findOne({_id:ids[34]})).status,'resolved');
 });
 await scenario('pending reply draft survives save failure and warns before changing filters',async()=>{
  await open(lead,ids[33]);await lead.getByLabel('处理回复',{exact:true}).fill('保留未发送回复');const reject=route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'合成保存失败'})});await lead.route('**/api/feedback/'+ids[33],reject);await lead.getByRole('button',{name:'发送回复',exact:true}).click();await lead.getByRole('alert').filter({hasText:'合成保存失败'}).waitFor();assert.equal(await lead.getByLabel('处理回复',{exact:true}).inputValue(),'保留未发送回复');await lead.unroute('**/api/feedback/'+ids[33],reject);
  lead.once('dialog',dialog=>dialog.dismiss());await lead.getByLabel(/^状态/).selectOption('resolved');assert.equal(await lead.getByLabel(/^状态/).inputValue(),'');assert.equal(await lead.getByLabel('处理回复',{exact:true}).inputValue(),'保留未发送回复');await lead.getByLabel('处理回复',{exact:true}).fill('');
 });
 await scenario('desktop and narrow layout remain readable and buttons fit without overflow',async()=>{
  await lead.screenshot({path:path.join(evidence,'feedback-workspace-desktop.png'),fullPage:true});await lead.setViewportSize({width:390,height:844});await lead.screenshot({path:path.join(evidence,'feedback-workspace-mobile.png'),fullPage:true});assert(await lead.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no horizontal overflow');await lead.getByRole('button',{name:'刷新反馈',exact:true}).click();
 });
 await scenario('unauthorized direct link and explicit revocation clear old queue and reject actions',async()=>{
  await peer.goto('/developer-feedback');await peer.getByRole('alert').filter({hasText:'没有此模块'}).waitFor();assert.equal(await peer.getByTestId('feedback-item-'+ids[33]).count(),0);assert.equal((await api(peer,'/api/feedback?workspace=1')).status,403);
  await db.collection('users').updateOne({_id:'lead'},{$set:{feedbackSupportLead:false},$inc:{permissionVersion:1}});await lead.evaluate(()=>window.dispatchEvent(new Event('focus')));await until(()=>lead.getByTestId('feedback-item-'+ids[33]).count().then(x=>x===0),'revoked content cleared');assert.equal((await api(lead,'/api/feedback/'+ids[33])).status,404);
 });
 assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
}finally{
 if(browser)await browser.close();server.kill('SIGTERM');await new Promise(resolve=>{if(server.exitCode!==null)return resolve();server.once('exit',resolve);setTimeout(resolve,5000).unref();});await db.dropDatabase();await client.close();await writeFile(path.join(evidence,'summary.json'),JSON.stringify({buildId,cases,pageErrors:errors,externalRequests:outside},null,2),{mode:0o600});console.log('Evidence: '+evidence);
}
