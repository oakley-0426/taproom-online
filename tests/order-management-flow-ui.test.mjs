// Production build against an isolated random synthetic database.
// Run the complete MongoDB lifetime and this script through taproom-test-queue.
// Uses no business database or external providers.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(path.join(root,'package.json'));
const {MongoClient}=require('mongodb'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const uri=process.env.MONGODB_URI;
assert(uri&&['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname));
const database='taproom_order_ui_'+randomUUID().replaceAll('-','');
const evidence=path.join(root,'.runtime/order-management-full-ui-'+randomUUID());await mkdir(evidence,{recursive:true,mode:0o700});
const client=await new MongoClient(uri).connect(),db=client.db(database);
const {createIndexes}=await import(path.join(root,'scripts/mongo.mjs'));await createIndexes(db);
const listener=createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));
const base='http://127.0.0.1:'+port,buildId=(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim();
const log=createWriteStream(path.join(evidence,'server.log'),{mode:0o600}),safeEnv=Object.fromEntries(['PATH','HOME','TMPDIR','LANG'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...safeEnv,NODE_ENV:'production',MONGODB_URI:uri,MONGODB_DB:database,APP_DEPLOYMENT_ENV:'test',APP_SESSION_COOKIE_NAME:'management_ui_'+randomUUID().slice(0,8),APP_SECURE_COOKIES:'false',NEXT_TELEMETRY_DISABLED:'1',V084_DEVELOPMENT_SERVICE_MODE:'synthetic',V084_DEVELOPMENT_BUILD_ID:buildId,SYSTEM_ASSISTANT_ENABLED:'false',TAP_CONTROL_TENCENT_ENABLED:'false',POSTER_COPY_ENABLED:'false',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false'},stdio:['ignore','pipe','pipe']});server.stdout.pipe(log);server.stderr.pipe(log);
let browser,page,cleanedUp=false,passed=false;const cases=[],errors=[],external=[],consoleErrors=[];
async function until(fn,message,ms=30000){const deadline=Date.now()+ms;while(Date.now()<deadline){try{if(await fn())return;}catch{}await new Promise(r=>setTimeout(r,150));}throw Error(message);}
async function api(url,method='GET',data){const r=await page.request.fetch(base+url,{method,headers:{Origin:base,'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(data===undefined?{}:{data})});const body=await r.json();assert.equal(r.status(),200,url+': '+JSON.stringify(body));return body;}
try{
 await until(async()=>(await fetch(base+'/api/auth')).status===200,'Built application did not start',60000);
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH,env:{...process.env,FONTCONFIG_FILE:process.env.BROWSER_FONTCONFIG_FILE}});
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.route('**/*',route=>{const u=route.request().url();if(/^https?:/.test(u)&&!u.startsWith(base+'/')){external.push(new URL(u).origin);return route.abort('blockedbyclient');}return route.continue();});
 page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});page.on('dialog',d=>d.accept());
 await api('/api/auth','POST',{action:'setup',username:'management_'+randomUUID().slice(0,8),password:'Synthetic-'+randomUUID()+'Aa!'});
 await api('/api/suppliers','POST',{name:'合成订单管理供应商',contact:'',phone:'',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'isolated UI fixture',leadMin:'',leadMax:'',beerIds:['fixed-normal','fixed-chat'],status:'active',settlementTerms:'monthly'});
 const options=await api('/api/suppliers?view=order-options');const suppliers=Array.isArray(options)?options:options.suppliers;const supplier=suppliers.find(s=>s.name==='合成订单管理供应商');assert(supplier);
 const snapshot=await api('/api/store');assert(snapshot.me.permissions.includes('purchase.manage'));
 const order=await api('/api/procurement/orders','POST',{number:'合成联动验收订单',revision:snapshot.revision,confirmed:true,orderDate:'2026-11-16',orderNote:'isolated full application QA',lines:['fixed-normal','fixed-chat'].map(beerId=>({beerId,supplierId:supplier.id||supplier._id,supplierVersion:supplier.version,liters:20,count:2,purchasePrice:'1000',logistics:'reserved',settlementTerms:'monthly',labelPrice:'1200',expectedArrival:'2026-12'}))});
 const originals=await db.collection('purchases').find().sort({order:1}).toArray();assert.equal(originals.length,2);
 await page.goto(base+'/orders');await page.getByRole('button',{name:'删除与回收站',exact:true}).click();
 let dialog=page.getByRole('dialog',{name:'订单管理'});await dialog.getByRole('heading',{name:'合成联动验收订单',exact:true}).waitFor();
 assert.equal(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);await page.screenshot({path:path.join(evidence,'desktop-list.png')});
 await dialog.getByRole('button',{name:'删除订单',exact:true}).click();await dialog.getByLabel('删除原因',{exact:true}).fill('合成重复登记，验证系统联动');await dialog.getByRole('checkbox').check();await dialog.getByRole('button',{name:'确认移入回收站',exact:true}).click();
 await until(async()=>await db.collection('purchases').countDocuments()===0,'Delete did not remove active lines');
 await until(async()=>await dialog.getByText('共 0 张订单',{exact:true}).count()===1,'Management list did not refresh');
 assert.equal((await api('/api/procurement/orders')).orders.length,0);assert.equal(await db.collection('kegs').countDocuments(),0);
 await dialog.getByRole('button',{name:'关闭管理',exact:true}).click();await dialog.waitFor({state:'detached'});await page.getByRole('heading',{name:'还没有订购单',exact:true}).waitFor();cases.push('real order delete updates management and parent procurement without reload');
 await page.getByRole('button',{name:'删除与回收站',exact:true}).click();dialog=page.getByRole('dialog',{name:'订单管理'});await dialog.getByRole('button',{name:/^回收站/}).click();await dialog.getByRole('heading',{name:'合成联动验收订单',exact:true}).waitFor();await page.screenshot({path:path.join(evidence,'desktop-recycle.png')});
 await page.setViewportSize({width:390,height:844});assert.equal(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);await page.screenshot({path:path.join(evidence,'mobile-recycle.png')});
 await dialog.getByRole('button',{name:'恢复订单',exact:true}).click();await dialog.getByLabel('恢复原因',{exact:true}).fill('合成确认恢复原订单');await dialog.getByRole('checkbox').check();await page.screenshot({path:path.join(evidence,'mobile-restore-confirm.png')});await dialog.getByRole('button',{name:'确认恢复订单',exact:true}).click();
 await until(async()=>await db.collection('purchases').countDocuments()===2,'Restore did not return active lines');
 const restored=await db.collection('purchases').find().sort({order:1}).toArray();assert.deepEqual(restored,originals);assert.equal(await db.collection('kegs').countDocuments(),0);
 const list=await api('/api/procurement/orders');assert.equal(list.orders[0].id,order.result.orderId);assert.equal(list.orders[0].lines.reduce((n,l)=>n+l.estimateCents,0),480000);assert.equal(list.orders[0].lines.flatMap(l=>l.calendar).reduce((n,c)=>n+c.remaining,0),4);
 await dialog.getByRole('button',{name:'关闭管理',exact:true}).click();await dialog.waitFor({state:'detached'});await until(async()=>await page.getByRole('heading',{name:'还没有订购单',exact:true}).count()===0,'Parent procurement did not recover');cases.push('real restore keeps IDs, restores funds/calendar and parent list, with no stock creation');
 await page.goto(base+'/order-calendar');await page.waitForLoadState('networkidle');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);await page.screenshot({path:path.join(evidence,'mobile-calendar.png')});cases.push('real calendar remains usable at 390px');
 assert.deepEqual(errors,[]);assert.deepEqual(consoleErrors,[]);assert.deepEqual(external,[]);passed=true;
}catch(e){await page?.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});throw e;}
finally{
 await browser?.close();if(server.exitCode===null){server.kill('SIGTERM');await until(()=>server.exitCode!==null,'App cleanup',10000).catch(()=>server.kill('SIGKILL'));}
 try{assert(/^taproom_order_ui_[a-f0-9]{32}$/.test(database));await db.dropDatabase();cleanedUp=true;}finally{await client.close();log.end();}
 await writeFile(path.join(evidence,'results.json'),JSON.stringify({buildId,passed,cases,errors,consoleErrors,external,cleanedUp,limitations:['Same production build on isolated synthetic database; no external providers or business database writes.']},null,2)+'\n',{mode:0o600});console.log(JSON.stringify({passed,buildId,evidence,cases,cleanedUp}));
}
