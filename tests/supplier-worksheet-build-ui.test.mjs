// The production application, actual APIs and a random synthetic database.
// No provider credentials are loaded and no external request is permitted.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {normalizeSupplierFields} from '../lib/supplier-intake-contract.mjs';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),uri=process.env.MONGODB_URI;
assert(uri&&['127.0.0.1','localhost'].includes(new URL(uri).hostname));
const database='taproom_supplier_sheet_ui_'+randomUUID().replaceAll('-','');
const evidence=process.env.SUPPLIER_WORKSHEET_BUILD_UI_EVIDENCE_DIR||path.join('/tmp',database);await mkdir(evidence,{recursive:true,mode:0o700});
const client=await new MongoClient(uri).connect(),db=client.db(database);
const {createIndexes}=await import('../scripts/mongo.mjs');await createIndexes(db);
const socket=createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
const base='http://127.0.0.1:'+port,buildId=(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim();
const safeEnv=Object.fromEntries(['PATH','HOME','TMPDIR','LANG'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...safeEnv,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',MONGODB_URI:uri,MONGODB_DB:database,APP_DEPLOYMENT_ENV:'test',APP_SECURE_COOKIES:'false',APP_SESSION_COOKIE_NAME:'worksheet_owner_'+randomUUID().slice(0,8),APP_SUPPLIER_SESSION_COOKIE_NAME:'worksheet_supplier_'+randomUUID().slice(0,8),V084_DEVELOPMENT_SERVICE_MODE:'synthetic',V084_DEVELOPMENT_BUILD_ID:buildId,SYSTEM_ASSISTANT_ENABLED:'false',TAP_CONTROL_TENCENT_ENABLED:'false',POSTER_COPY_ENABLED:'false',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false'},stdio:['ignore','pipe','pipe']});
const log=createWriteStream(path.join(evidence,'server.log'),{mode:0o600});server.stdout.pipe(log);server.stderr.pipe(log);
let browser,owner,supplier,current,supplierId,firstId,runtimeIdentity;const cases=[],errors=[],external=[],screenshots=[];
const ownerLogin='sheet_owner_'+randomUUID().slice(0,8),supplierLogin='sheet_supplier_'+randomUUID().slice(0,8),password='Synthetic-'+randomUUID()+'A1',changed='Changed-'+randomUUID()+'A1',supplierName='合成工作表供应商';
async function until(run,message,timeout=40000){const end=Date.now()+timeout;while(Date.now()<end){if(await run())return;await new Promise(resolve=>setTimeout(resolve,100));}throw Error(message);}
async function scenario(name,run){try{await run();cases.push({name,status:'passed'});console.log('PASS supplier worksheet production UI: '+name);}catch(error){cases.push({name,status:'failed',message:error.message});throw error;}}
async function page(){const context=await browser.newContext({baseURL:base,viewport:{width:1440,height:1000}});await context.route('**/*',route=>{const url=route.request().url();if(/^https?:/.test(url)&&!url.startsWith(base+'/')){external.push(new URL(url).origin);return route.abort('blockedbyclient');}return route.continue();});const p=await context.newPage();p.on('pageerror',error=>errors.push(error.message));p.on('dialog',dialog=>dialog.accept());p.setDefaultTimeout(15000);return p;}
async function api(p,url,method='GET',body,status=200){const response=await p.request.fetch(base+url,{method,headers:{Origin:base,'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(body===undefined?{}:{data:body})});const data=await response.json();assert.equal(response.status(),status,url+' '+JSON.stringify(data));return data;}
async function shot(name){const file=path.join(evidence,name+'.png');await supplier.screenshot({path:file,fullPage:true});screenshots.push(file);}
const sheet=()=>supplier.getByRole('region',{name:'供应商完整酒款资料工作表',exact:true});
const rows=()=>sheet().locator('tr[data-worksheet-row]');
const rowByName=name=>rows().filter({has:sheet().locator('[data-field="beerName"]').filter({hasText:name})});
const firstRow=()=>rows().first();
try{
 await until(async()=>{try{return (await fetch(base+'/api/auth')).status===200;}catch{return false;}},'Production server did not start');
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});owner=await page();supplier=await page();current=supplier;
 await scenario('supplier uses a scoped complete worksheet and multiple keg specifications stay separate',async()=>{
  await api(owner,'/api/auth','POST',{action:'setup',username:ownerLogin,password});await api(owner,'/api/store');runtimeIdentity=await api(owner,'/api/runtime');assert.equal(runtimeIdentity.buildId,buildId);
  supplierId=(await api(owner,'/api/suppliers','POST',{name:supplierName,contact:'合成人员',phone:'13800000000',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'仅隔离验收',leadMin:'',leadMax:'',beerIds:[],status:'active',settlementTerms:'monthly'})).id;
  await api(owner,'/api/supplier-accounts','POST',{action:'create',supplierId,supplierVersion:1,accountVersion:0,loginName:supplierLogin,password});
  await supplier.goto('/supplier/login');await supplier.locator('#supplier-name').fill(supplierLogin);await supplier.locator('#login-password').fill(password);await supplier.locator('#login-submit').click();await supplier.locator('#password-form').waitFor();await until(()=>supplier.locator('#password-form').evaluate(form=>!form.inert),'Password form not ready');await supplier.locator('#current-password').fill(password);await supplier.locator('#new-password').fill(changed);await supplier.locator('#confirm-password').fill(changed);await supplier.locator('#password-submit').click();await supplier.locator('#new-order-entry:not(:disabled)').waitFor();
  for(const liters of ['30','20']){const item=(await api(supplier,'/api/supplier/library','POST',{fields:normalizeSupplierFields({supplierName,beerName:'合成同名酒',englishName:'Synthetic Worksheet '+liters,brewery:'合成酒厂',style:'IPA',origin:'中国',abv:'6.8',description:'完整原文第一行\n完整原文第二行',liters,packageSpec:liters+'升一次性桶 D型分配器',untappdRating:'4.123',untappdSource:'合成原表评分，待核对',packagedDate:'2026-09-11',availability:'来源标注：预售',labelVolume:'500mL'})})).item;if(liters==='20')firstId=item.id;}
  assert.equal((await db.collection('supplier_library').distinct('fields.beerName')).length,1);assert.deepEqual((await db.collection('supplier_library').distinct('fields.liters')).sort(),['20','30']);
  await supplier.goto('/supplier?view=library');await sheet().waitFor();await until(()=>rows().count().then(n=>n===2),'Two product rows did not render');
  assert.equal(await sheet().getByRole('heading',{name:'酒款资料工作表 · 全局数据总表',exact:true}).count(),1);
  for(const label of ['全部字段','酒款资料','订购与物流','销售与展示','到货与库存'])assert.equal(await sheet().getByRole('button',{name:label,exact:true}).count(),1);
  for(const key of ['description','untappdRating','packagedDate','availability','labelVolume'])assert.equal(await firstRow().locator('[data-field="'+key+'"]').count(),1,key+' visible in full worksheet');
  assert.equal(await firstRow().locator('[data-field="packagedDate"]').inputValue(),'2026-09-11');assert.equal(await db.collection('kegs').countDocuments(),0);await shot('01-complete-desktop');
 });
 await scenario('inline multiline edit saves the same stable item without inventory or order writes',async()=>{
  await firstRow().locator('[data-field="abv"]').fill('7.4');await firstRow().locator('[data-field="description"]').fill('本行核对后保存的长介绍\n第二行仍可完整编辑');await firstRow().getByRole('checkbox',{name:/已核对本款$/}).check();await firstRow().getByRole('button',{name:'保存本行',exact:true}).click();
  await until(async()=>{const saved=await db.collection('supplier_library').findOne({_id:firstId});return saved?.fields.abv==='7.4'&&saved.version===2;},'Same item/version did not save');assert.equal(await db.collection('supplier_library').countDocuments(),2);assert.equal(await db.collection('kegs').countDocuments(),0);assert.equal(await db.collection('purchases').countDocuments(),0);
 });
 await scenario('global search, column filter and mobile horizontal worksheet remain usable',async()=>{
  const search=sheet().getByRole('searchbox',{name:'搜索酒名或任意内容',exact:true});await search.fill('no-synthetic-match');assert.equal(await rows().count(),0);await search.fill('');await until(()=>rows().count().then(n=>n===2),'Cleared search did not restore products');
  await sheet().getByRole('button',{name:'酒精度 ABV（%）筛选',exact:true}).click();await supplier.getByRole('button',{name:'取消',exact:true}).click();
  await supplier.setViewportSize({width:390,height:844});assert(await supplier.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Page overflows at 390px');const scroll=sheet().getByRole('region',{name:'完整酒款表格，可横向滚动',exact:true});assert(await scroll.evaluate(element=>element.scrollWidth>element.clientWidth),'Worksheet must retain readable columns through internal scrolling');await scroll.focus();await supplier.keyboard.press('ArrowRight');await shot('02-complete-mobile');await supplier.setViewportSize({width:1440,height:1000});
 });
 await scenario('local draft survives reload and recovery requires review',async()=>{
  await firstRow().locator('[data-field="description"]').fill('待恢复的本机草稿\n第二行');await supplier.reload();await supplier.getByRole('button',{name:'恢复草稿并核对最新资料',exact:true}).click();await until(()=>firstRow().locator('[data-field="description"]').inputValue().then(value=>value.includes('待恢复的本机草稿')),'Draft did not recover');assert.equal(await firstRow().getByRole('checkbox',{name:/已核对本款$/}).isChecked(),false);await firstRow().getByRole('button',{name:'丢弃本行草稿',exact:true}).click();
 });
 await scenario('file prepare shows only product facts and cancellation permits a replacement without model calls',async()=>{
  await supplier.goto('/supplier?view=import');const file=supplier.getByLabel('选择供应商酒款资料',{exact:true});const csv='品名,酒精度,包装规格,描述,进店价,联系电话\n合成安全酒款,5.2%,20升一次性桶,仅用于本地准备的酒款介绍,999.37,13898765432\n';await file.setInputFiles({name:'synthetic-products.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});await supplier.getByRole('button',{name:'读取原件并准备核对',exact:true}).click();const preview=supplier.getByRole('region',{name:'模型发送范围与图片核对',exact:true});await preview.waitFor();const disclosure=preview.getByRole('table',{name:'待发送酒款资料',exact:true});await disclosure.waitFor();const text=await disclosure.innerText();assert(text.includes('合成安全酒款'));assert(!text.includes('999.37')&&!text.includes('13898765432'));assert.equal(await preview.locator('input[type="checkbox"]:checked').count(),0,'No image or model consent is preselected');await supplier.getByRole('button',{name:/取消.*(?:准备|文件)/}).click();await supplier.getByRole('button',{name:'读取原件并准备核对',exact:true}).click();await preview.waitFor();await shot('03-prepared-safe-fields');await supplier.getByRole('button',{name:/取消.*(?:准备|文件)/}).click();assert.equal(await db.collection('supplier_library').countDocuments(),2);assert.equal(await db.collection('kegs').countDocuments(),0);
 });
 if(process.env.SUPPLIER_WORKSHEET_SAMPLE_XLSX)await scenario('authorized large original prepares locally with all visible rows and no model calls',async()=>{
  current=supplier;await supplier.goto('/supplier?view=import');const file=supplier.getByLabel('选择供应商酒款资料',{exact:true});await file.setInputFiles(process.env.SUPPLIER_WORKSHEET_SAMPLE_XLSX);const responsePromise=supplier.waitForResponse(response=>response.url()===base+'/api/supplier/library/import'&&response.request().method()==='POST'&&response.request().headers()['content-type']?.startsWith('application/octet-stream'),{timeout:180000});await supplier.getByRole('button',{name:'读取原件并准备核对',exact:true}).click();const response=await responsePromise;assert.equal(response.status(),200);const preview=supplier.getByRole('region',{name:'模型发送范围与图片核对',exact:true});const table=preview.getByRole('table',{name:'待发送酒款资料',exact:true});await table.waitFor();assert.equal(await table.locator('tbody tr').count(),276);assert.doesNotMatch(await table.locator('thead').innerText(),/报价|进店价|联系电话|微信|联系人/);await preview.getByText('未导入隐藏工作表：新品-易拉罐',{exact:true}).waitFor();assert.equal(await preview.locator('input[type=checkbox]:checked').count(),0);await supplier.getByRole('button',{name:/取消.*(?:准备|文件)/}).click();assert.equal(await db.collection('supplier_library').countDocuments(),2);assert.equal(await db.collection('kegs').countDocuments(),0);
 });
 await scenario('staff worksheet still loads the shared complete table without stock writes',async()=>{
  current=owner;await owner.goto('/catalog');await owner.getByRole('heading',{name:/酒款资料工作表/}).first().waitFor();const stylesheet=await owner.request.get(base+'/brand/worksheet.css');assert.equal(stylesheet.status(),200);assert((await stylesheet.text()).includes('.catalog-table'));await owner.locator('.catalog-table').first().waitFor();for(const name of ['全部字段','酒款资料','订购与物流','销售与展示','到货与库存'])assert.equal(await owner.getByRole('button',{name,exact:true}).count(),1);assert.equal(await db.collection('kegs').countDocuments(),0);assert.equal(await db.collection('purchases').countDocuments(),0);const file=path.join(evidence,'04-staff-worksheet-shared.css.png');await owner.screenshot({path:file,fullPage:true});screenshots.push(file);
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
}catch(error){await current?.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});await writeFile(path.join(evidence,'failure-aria.txt'),await current?.locator('body').ariaSnapshot().catch(()=>''),{mode:0o600});console.error(error.stack);process.exitCode=1;}
finally{await browser?.close();server.kill('SIGTERM');await new Promise(resolve=>{if(server.exitCode!==null)return resolve();server.once('exit',resolve);setTimeout(()=>{server.kill('SIGKILL');resolve();},5000).unref();});log.end();assert(/^taproom_supplier_sheet_ui_[a-f0-9]{32}$/.test(database));await db.dropDatabase();await client.close();await writeFile(path.join(evidence,'results.json'),JSON.stringify({buildId,runtimeIdentity,cases,errors,external,screenshots,cleanedUp:true,scope:'Production build and real APIs; synthetic isolated database. No model calls or physical device acceptance.'},null,2)+'\n',{mode:0o600});console.log(JSON.stringify({passed:cases.filter(item=>item.status==='passed').length,total:cases.length,evidence}));}
