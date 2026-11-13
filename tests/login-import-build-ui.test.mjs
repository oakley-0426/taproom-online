// Production build + real auth/library APIs on a fresh disposable database.
// Only model responses and explicit network failures are browser fixtures.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {MongoClient} from 'mongodb';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),uri=process.env.MONGODB_URI;
assert(uri&&new URL(uri).hostname==='127.0.0.1','Explicit isolated loopback replica set required');
const database='taproom_login_import_ui_'+randomUUID().replaceAll('-',''),evidence=process.env.LOGIN_IMPORT_UI_EVIDENCE_DIR||'/tmp/'+database;
await mkdir(evidence,{recursive:true});const client=await new MongoClient(uri).connect(),db=client.db(database);
const {createIndexes}=await import('../scripts/mongo.mjs');await createIndexes(db);
const listener=createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));
const base='http://127.0.0.1:'+port,buildId=(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim();
const safeEnv=Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
const log=createWriteStream(path.join(evidence,'server.log'));
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...safeEnv,NODE_ENV:'production',MONGODB_URI:uri,MONGODB_DB:database,APP_SESSION_COOKIE_NAME:'loginimport_'+randomUUID().replaceAll('-',''),APP_DEPLOYMENT_ENV:'test',APP_SECURE_COOKIES:'false',NEXT_TELEMETRY_DISABLED:'1',V084_DEVELOPMENT_SERVICE_MODE:'synthetic',V084_DEVELOPMENT_BUILD_ID:buildId,FEEDBACK_WECOM_ENABLED:'false'},stdio:['ignore','pipe','pipe']});server.stdout.pipe(log);server.stderr.pipe(log);
const cases=[],errors=[],external=[];let browser,page;
const username='synthetic_owner',password='Synthetic-'+randomUUID()+'A1';
async function until(fn,message){for(let i=0;i<200;i++){if(await fn())return;await new Promise(r=>setTimeout(r,200));}throw Error(message);}
async function scenario(name,fn){await fn();cases.push(name);console.log('PASS '+name);}
async function api(url,method='GET',body,status=200){const r=await page.request.fetch(base+url,{method,headers:{Origin:base,'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(body===undefined?{}:{data:body})});const data=await r.json();assert.equal(r.status(),status,url+' '+JSON.stringify(data));return data;}
async function shot(name){await page.screenshot({path:path.join(evidence,name+'.png'),fullPage:true});}
async function fit(){assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'No horizontal overflow');}
try{
 await until(async()=>{try{return (await fetch(base+'/api/auth')).status===200;}catch{return false;}},'Production server ready');
 browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});page=await browser.newPage({viewport:{width:1440,height:1000}});page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{if(new URL(route.request().url()).origin!==base){external.push(route.request().url());return route.abort();}return route.continue();});
 await scenario('initial status failure offers retry; setup works by keyboard at desktop and 390px',async()=>{
  const fail=route=>route.abort('failed');await page.route('**/api/auth',fail);await page.goto(base);await page.getByRole('button',{name:'重新连接',exact:true}).waitFor();await page.unroute('**/api/auth',fail);await page.getByRole('button',{name:'重新连接',exact:true}).click();await page.getByRole('heading',{name:'创建管理员账号',exact:true}).waitFor();await fit();await shot('01-login-desktop');await page.setViewportSize({width:390,height:844});await fit();await shot('02-login-390');await page.getByLabel('登录账号',{exact:true}).fill(username);await page.locator('#store-password').fill(password);await page.locator('#store-password').press('Enter');await until(async()=>{try{return !!(await api('/api/store')).me;}catch{return false;}},'Owner authenticated');
 });
 await scenario('bad credentials, password visibility and network retry preserve inputs; both sessions stay isolated',async()=>{
  await api('/api/auth','POST',{action:'logout'});await page.reload();await page.getByRole('heading',{name:'门店登录',exact:true}).waitFor();await page.getByLabel('登录账号',{exact:true}).fill(username);await page.locator('#store-password').fill('Wrong-password-123');await page.getByRole('button',{name:'登录并继续',exact:false}).click();await page.getByRole('alert').first().waitFor();await page.locator('#store-password').fill(password);await page.getByRole('button',{name:'显示登录密码',exact:true}).click();assert.equal(await page.locator('#store-password').getAttribute('type'),'text');await page.getByRole('button',{name:'隐藏登录密码',exact:true}).click();
  const abort=route=>route.request().method()==='POST'?route.abort('failed'):route.continue();await page.route('**/api/auth',abort);await page.getByRole('button',{name:'登录并继续',exact:false}).click();await page.getByRole('alert').filter({hasText:'账号和密码已保留'}).waitFor();assert.equal(await page.locator('#store-password').inputValue(),password);await page.unroute('**/api/auth',abort);await page.locator('#store-password').press('Enter');await until(async()=>{try{return !!(await api('/api/store')).me;}catch{return false;}},'Retry authenticated');
  const supplierId=(await api('/api/suppliers','POST',{name:'合成导入验收供应商',contact:'合成人员',phone:'13800000000',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'隔离合成',leadMin:'',leadMax:'',beerIds:[],status:'active',settlementTerms:'monthly'})).id;await api('/api/supplier-accounts','POST',{action:'create',supplierId,supplierVersion:1,accountVersion:0,loginName:'synthetic_import_supplier',password});
  await page.goto(base+'/supplier/login');await page.locator('#supplier-name').fill('synthetic_import_supplier');await page.locator('#login-password').fill(password);await page.locator('#login-submit').click();await page.locator('#password-form').waitFor();await until(()=>page.locator('#password-form').evaluate(f=>!f.inert),'Password form ready');await page.locator('#current-password').fill(password);await page.locator('#new-password').fill(password+'Changed');await page.locator('#confirm-password').fill(password+'Changed');await page.locator('#password-submit').click();await page.locator('#new-order-entry:not(:disabled)').waitFor();assert.equal((await api('/api/store')).me.username,username);
 });
 await scenario('built HTTP accepts exact 50MiB through JSON transport and rejects decoded overflow',async()=>{
  const exact=Buffer.alloc(50*1024*1024,97).toString('base64');
  const parsed=await api('/api/supplier/library/import','POST',{name:'synthetic-exact-50MiB.csv',dataBase64:exact,consent:true},400);
  assert.match(parsed.message,/120,000/,'Transport accepts exact limit and reaches separate content-range validation');
  const overflow=await api('/api/supplier/library/import','POST',{name:'synthetic-over-50MiB.csv',dataBase64:Buffer.alloc(50*1024*1024+1,97).toString('base64'),consent:true},413);
  assert.match(overflow.message,/50MB/);assert.equal(await db.collection('supplier_library').countDocuments(),0);
 });
 await scenario('local prepare, consent, long 6MiB file, partial response and resume preserve review at 390px',async()=>{
  await page.goto(base+'/supplier?view=library');await page.getByRole('button',{name:'导入酒款资料',exact:true}).click();await page.getByRole('heading',{name:'导入酒款资料 · 核对后批量保存',exact:true}).waitFor();
  const prepare=page.getByRole('button',{name:'读取原件并准备核对',exact:true}),file=page.getByLabel('选择供应商酒款资料',{exact:true});
  const workbook=execFileSync('python3',['-c',`import io,zipfile,sys
b=io.BytesIO()
with zipfile.ZipFile(b,'w',zipfile.ZIP_STORED) as z:
 z.writestr('xl/workbook.xml','<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="合成导入" sheetId="1" r:id="r1"/></sheets></workbook>')
 z.writestr('xl/_rels/workbook.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>')
 z.writestr('xl/worksheets/sheet1.xml','<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><!--'+' '*6_400_000+'--><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>酒款名称</t></is></c><c r="B1" t="inlineStr"><is><t>容量</t></is></c><c r="C1" t="inlineStr"><is><t>报价</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>合成导入待核对酒</t></is></c><c r="B2"><v>20</v></c><c r="C2"><v>999.37</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>合成待补记录</t></is></c><c r="B3"><v>30</v></c></row></sheetData></worksheet>')
sys.stdout.buffer.write(b.getvalue())`],{maxBuffer:8*1024*1024,env:{PATH:process.env.PATH}});
  assert(workbook.length>6*1024*1024);await file.setInputFiles({name:'很长的合成酒款资料文件名称'.repeat(5)+'.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:workbook});await fit();await shot('03-import-selected-390');
  let release;const gate=new Promise(r=>release=r),fail=async route=>{await gate;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'合成读取服务暂时不可用'})});};await page.route('**/api/supplier/library/import',fail);await prepare.click();await until(()=>file.isDisabled(),'File locked during local preparation');release();await page.getByRole('alert').filter({hasText:'合成读取服务暂时不可用'}).waitFor();await page.unroute('**/api/supplier/library/import',fail);assert.equal(await file.evaluate(element=>element.files[0].size),workbook.length);assert(await prepare.isEnabled());
  let recognitionRequests=0;const observe=request=>{if(request.url()===base+'/api/supplier/library/import'&&request.headers()['content-type']?.includes('application/json'))recognitionRequests++;};page.on('request',observe);
  await prepare.click();const preview=page.getByRole('region',{name:'模型发送范围与图片核对',exact:true});await preview.waitFor();const table=preview.getByRole('table',{name:'待发送酒款资料',exact:true});await table.waitFor();assert.equal(await table.locator('tbody tr').count(),2);assert((await table.innerText()).includes('合成导入待核对酒'));assert(!(await table.innerText()).includes('999.37'));assert.equal(recognitionRequests,0,'Local reading must not send a recognition request');
  const consent=preview.getByRole('checkbox',{name:/我已核对以上发送范围/}),send=page.getByRole('button',{name:'确认发送酒款字段与所选图片识别',exact:true});assert.equal(await consent.isChecked(),false);await send.click();assert.equal(recognitionRequests,0,'No recognition before explicit consent');await consent.check();
  const candidate={index:0,matches:[],differences:[],fields:{beerName:'合成导入待核对酒',brewery:'合成酒厂',liters:'20',packageSpec:'钢桶',style:'拉格'},sourceRows:[{id:'synthetic-row-2',sheet:'合成导入',row:2}],warnings:[],evidence:[]};let streams=0;
  const recognize=route=>{const body=route.request().postDataJSON();if(body.cancel===true)return route.continue();assert.equal(body.consent,true);assert.deepEqual(body.approvedImageIds,[]);streams++;const events=[{type:'start',sourceHash:'synthetic-source-hash'},{type:'candidates',sourceHash:'synthetic-source-hash',candidates:[candidate],replayed:streams>1}];if(streams===1)events.push({type:'error',message:'合成第二批连接中断',partial:true,resumeAvailable:true});else events.push({type:'complete',summary:{candidateCount:1,ignoredRows:[{sheet:'合成导入',row:3,reason:'合成身份资料不足，请补充后核对'}]}});return route.fulfill({status:200,contentType:'application/x-ndjson',body:events.map(event=>JSON.stringify(event)).join('\n')+'\n'});};await page.route('**/api/supplier/library/import',recognize);await send.click();await page.getByRole('alert').filter({hasText:'合成第二批连接中断'}).waitFor();
  const sheet=page.getByRole('region',{name:'供应商完整酒款资料工作表',exact:true}),row=sheet.locator('tr[data-worksheet-row]');assert.equal(await row.count(),1);assert.equal(await db.collection('supplier_library').countDocuments(),0);await page.getByRole('button',{name:'继续未完成批次（沿用已批准范围）',exact:true}).click();await page.getByRole('heading',{name:'未生成候选的原表行 · 1 条',exact:true}).waitFor();assert.equal(await row.count(),1,'Replayed successful batch must not duplicate the candidate');assert.equal(streams,2);await until(()=>prepare.isEnabled(),'Completed recognition releases processing controls');await page.unroute('**/api/supplier/library/import',recognize);page.off('request',observe);
  await row.getByRole('checkbox',{name:/已核对本款$/}).check();await row.getByRole('button',{name:'保存本行',exact:true}).click();await until(async()=>await db.collection('supplier_library').countDocuments()===1,'Reviewed candidate saved through real library API');assert.equal(await db.collection('purchases').countDocuments(),0);assert.equal(await db.collection('kegs').countDocuments(),0);await fit();await shot('04-import-reviewed-390');await page.setViewportSize({width:1440,height:1000});await fit();await shot('05-import-desktop');
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
}catch(error){await shot('failure').catch(()=>{});await writeFile(path.join(evidence,'failure.txt'),await page?.locator('body').innerText().catch(()=>''));console.error(error);process.exitCode=1;}
finally{await Promise.race([browser?.close(),new Promise(resolve=>setTimeout(resolve,5000))]);server.kill('SIGTERM');await new Promise(r=>{if(server.exitCode!==null)return r();server.once('exit',r);setTimeout(()=>{server.kill('SIGKILL');r();},5000).unref();});log.end();await db.dropDatabase();await client.close();await writeFile(path.join(evidence,'results.json'),JSON.stringify({buildId,cases,errors,external,cleanedUp:true,limits:['Random synthetic DB; model and failure HTTP fixtures only; no real providers/devices.']},null,2));console.log('Evidence: '+evidence);process.exit(process.exitCode||0);}
