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
const database='taproom_order_image_ui_'+randomUUID().replaceAll('-',''),evidence=path.resolve(process.env.ORDER_IMAGE_EVIDENCE||path.join(root,'.runtime/order-image-ui-evidence'));
await mkdir(evidence,{recursive:true,mode:0o700});
const client=await new MongoClient(uri,{serverSelectionTimeoutMS:5000}).connect(),db=client.db(database),hello=await db.admin().command({hello:1});
assert(hello.setName&&hello.isWritablePrimary);
const {createIndexes}=await import('../scripts/mongo.mjs');await createIndexes(db);
const listener=createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
const base='http://127.0.0.1:'+port,buildId=(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim(),cookieName='prep_create_'+randomUUID().slice(0,8);
const log=createWriteStream(path.join(evidence,'server.log'),{mode:0o600}),safeEnv=Object.fromEntries(['PATH','HOME','TMPDIR','LANG'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...safeEnv,NODE_ENV:'production',MONGODB_URI:uri,MONGODB_DB:database,APP_DEPLOYMENT_ENV:'test',APP_SESSION_COOKIE_NAME:cookieName,APP_SECURE_COOKIES:'false',NEXT_TELEMETRY_DISABLED:'1',V084_DEVELOPMENT_SERVICE_MODE:'synthetic',V084_DEVELOPMENT_BUILD_ID:buildId,SYSTEM_ASSISTANT_ENABLED:'false',TAP_CONTROL_TENCENT_ENABLED:'false',POSTER_COPY_ENABLED:'false',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false'},stdio:['ignore','pipe','pipe']});server.stdout.pipe(log);server.stderr.pipe(log);

const cases=[],errors=[],external=[],responses={};
let browser,context,page,cleanedUp=false;
async function until(check,message,timeout=30000){const end=Date.now()+timeout;while(Date.now()<end){try{if(await check())return;}catch{}await new Promise(resolve=>setTimeout(resolve,100));}throw Error(message);}
async function api(url,method='GET',data){const result=await page.request.fetch(base+url,{method,headers:{Origin:base,'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(data===undefined?{}:{data})});const body=await result.json();assert.equal(result.status(),200,url+' '+JSON.stringify(body));return body;}
try{
 await until(async()=>(await fetch(base+'/api/auth')).status===200,'Production app starts',60000);
 browser=await chromium.launch({headless:true,...(process.env.BROWSER_FONTCONFIG_FILE?{env:{...process.env,FONTCONFIG_FILE:process.env.BROWSER_FONTCONFIG_FILE}}:{}),...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
 context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.route('**/*',route=>{const url=route.request().url();if(/^https?:/.test(url)&&!url.startsWith(base+'/')){external.push(new URL(url).origin);return route.abort('blockedbyclient');}return route.continue();});
 page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept());
 page.on('response',async response=>{const request=response.request(),url=new URL(response.url());if(request.method()==='GET'&&url.pathname.startsWith('/api/')){try{responses[url.pathname+url.search]={status:response.status(),body:await response.text(),contentType:response.headers()['content-type']||'application/json'};}catch{}}});
 const password='Synthetic-'+randomUUID()+'Aa!';await api('/api/auth','POST',{action:'setup',username:'image_owner_'+randomUUID().slice(0,8),password});const owner=(await api('/api/store')).me,ownerRecord=await db.collection('users').findOne({_id:owner.id}),developerName='image_developer_'+randomUUID().slice(0,8);assert(ownerRecord);await db.collection('users').insertOne({_id:randomUUID(),username:developerName,passwordHash:ownerRecord.passwordHash,role:'staff',accountType:'developer',passwordVersion:0,permissionVersion:1});await api('/api/auth','POST',{action:'login',username:developerName,password});const developer=(await api('/api/store')).me;assert(developer.permissions.includes('beer.edit')&&developer.permissions.includes('model.call'));
 for(const name of ['合成预览供应商A','合成预览供应商B'])await api('/api/suppliers','POST',{name,contact:'',phone:'',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'isolated UI fixture',leadMin:'',leadMax:'',beerIds:['fixed-normal','fixed-chat'],status:'active',settlementTerms:'monthly'});
 const options=await api('/api/suppliers?view=order-options');
 const {runImagePreviewCases}=await import('./order-image-preview-cases.mjs');
 await runImagePreviewCases({page,base,evidence,cases,options});
 for(const endpoint of ['/api/account','/api/store','/api/auth','/api/lifecycle','/api/procurement/imports/feishu','/api/suppliers','/api/catalog','/api/operations-observation/settings']){const response=await page.request.get(base+endpoint);responses[endpoint]={status:response.status(),body:await response.text(),contentType:response.headers()['content-type']||'application/json'};}
 responses['/api/suppliers?view=order-options']={status:200,body:JSON.stringify(options),contentType:'application/json'};
 await writeFile(path.join(evidence,'synthetic-api-fixtures.json'),JSON.stringify({options,responses},null,2)+'\n',{mode:0o600});
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(await db.collection('purchases').countDocuments(),0);assert.equal(await db.collection('kegs').countDocuments(),0);
}catch(error){if(page){console.error('Failure UI: '+JSON.stringify(await page.evaluate(()=>({url:location.href,alerts:[...document.querySelectorAll('[role=alert]')].map(node=>node.textContent),body:document.body.innerText.slice(-6000)})).catch(()=>({}))));await page.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});}throw error;}
finally{
 if(browser)await browser.close();if(server.exitCode===null){server.kill('SIGTERM');await until(()=>server.exitCode!==null,'Temporary app exit',10000).catch(()=>server.kill('SIGKILL'));}
 assert(/^taproom_order_image_ui_[a-f0-9]{32}$/.test(database));await db.dropDatabase();cleanedUp=true;await client.close();log.end();
 await writeFile(path.join(evidence,'results.json'),JSON.stringify({at:new Date().toISOString(),buildId,cases,errors,external,cleanedUp,limitations:['Production build against disposable synthetic MongoDB; recognition responses are declared fixtures.','No provider calls, live business writes, physical devices or formal deployment.']},null,2)+'\n',{mode:0o600});console.log('Evidence: '+evidence);
}
