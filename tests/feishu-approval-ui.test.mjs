// Production Next UI and original login/orders APIs in a disposable local database.
// Only Feishu workspace/source/file responses are synthetic browser-route fixtures.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,scryptSync} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {createWriteStream} from 'node:fs';
import {access,mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MongoClient} from 'mongodb';

const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),uri=process.env.MONGODB_URI;
assert(uri&&['127.0.0.1','localhost','[::1]'].includes(new URL(uri).hostname),'explicit loopback MONGODB_URI required');
for(const name of ['.env','.env.local','.env.production','.env.production.local','.env.development','.env.development.local']){
 let exists=true;try{await access(path.join(root,name));}catch{exists=false;}assert(!exists,'isolated UI tests must not load '+name);
}
const buildId=(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim();
if(process.env.EXPECTED_BUILD_ID)assert.equal(buildId,process.env.EXPECTED_BUILD_ID);
const database='taproom_feishu_ui_'+randomUUID().replaceAll('-','');
const evidence=process.env.FEISHU_UI_EVIDENCE_DIR||path.join('/private/tmp',database);
await mkdir(evidence,{recursive:true,mode:0o700});
const mongo=await new MongoClient(uri).connect(),db=mongo.db(database);
const {createIndexes}=await import('../scripts/mongo.mjs');await createIndexes(db);
const hello=await db.admin().command({hello:1});assert(hello.isWritablePrimary&&hello.setName,'writable isolated replica set required');
const listener=createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
const base='http://127.0.0.1:'+port,endpoint='/api/procurement/imports/feishu';
const log=createWriteStream(path.join(evidence,'server.log'),{mode:0o600});
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{
 cwd:root,env:{PATH:process.env.PATH||'',MONGODB_URI:uri,MONGODB_DB:database,NEXT_TELEMETRY_DISABLED:'1',APP_DEPLOYMENT_ENV:'test',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false',SYSTEM_ASSISTANT_ENABLED:'false'},stdio:['ignore','pipe','pipe'],
});server.stdout.pipe(log);server.stderr.pipe(log);
const cases=[],errors=[],external=[],providerRequests=[],requests=[],contexts=[],screenshots=[];
const state={workspace:{capability:{enabled:false,ready:false,missing:['FEISHU_APP_ID','FEISHU_APP_SECRET'],message:'合成测试：未启用外部审批读取。'},sources:[],orders:[],revision:0},dropNextMutation:false,mutationCount:0,receipts:new Map(),holdNextSync:false,held:null,fileRequests:[],rejectNextAction:null};
const providerErrorMessage='合成验证：飞书应用暂时没有读取权限，请核对应用授权；本地资料仍可核对。';
const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGMIKJjwH4QZYAwATtQJPY7iDSQAAAAASUVORK5CYII=','base64');
function syntheticPdf(){
 const stream='BT /F1 12 Tf 30 80 Td (Synthetic private approval attachment) Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 120] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
 let body='%PDF-1.4\n',offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(Buffer.byteLength(body));body+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`;}
 const xref=Buffer.byteLength(body);body+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('');body+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;return Buffer.from(body);
}
const pdf=syntheticPdf(),clone=value=>structuredClone(value),delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const purchaseId='synthetic-source-purchase',paymentId='synthetic-source-payment';
const source=(id,kind,number)=>({id,kind,instanceId:'synthetic-instance-'+id,number,status:'APPROVED',completedAt:Date.UTC(2026,9,19,7),versionId:id+'-v1',fields:[{id:'line-items',name:'桶装酒明细',type:'fieldList',text:'仅合成验证：正常人 20 L × 2 桶；每桶价格未提供。'}],files:[],warnings:['原文仅供人工核对，不自动创建订单或修改付款库存。'],links:[],needsReview:false,updatedAt:'2026-10-20T00:00:00.000Z'});
let browser,currentPage,owner,credentials,orderId,businessBefore;
async function until(run,label,timeout=30000){let last;const end=Date.now()+timeout;while(Date.now()<end){try{if(await run())return;}catch(error){last=error;}await delay(80);}throw Error(label+(last?': '+last.message:''));}
async function scenario(name,run){const started=Date.now();try{await run();cases.push({name,status:'passed',milliseconds:Date.now()-started});console.log('PASS Feishu UI: '+name);}catch(error){cases.push({name,status:'failed',error:error.message});throw error;}}
async function api(page,url,method='GET',body){const response=await page.request.fetch(base+url,{method,headers:{Origin:base,...(body?{'Content-Type':'application/json','Idempotency-Key':randomUUID()}:{})},...(body?{data:body}:{})});return {status:response.status(),body:await response.json()};}
async function businessSnapshot(){return Object.fromEntries(await Promise.all(['store_meta','beers','purchases','kegs','tap_sessions','keg_events','suppliers'].map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));}
async function fulfill(route,value){await route.fulfill({status:200,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify(value)});}
async function mockRoute(route){
 const request=route.request(),url=new URL(request.url());
 if(/^https?:/.test(url.protocol)&&url.origin!==base){external.push(url.origin);return route.abort('blockedbyclient');}
 if(request.method()==='POST'&&['/api/system-assistant','/api/tap-control','/api/catalog/search','/api/catalog/research','/api/posters/copy'].includes(url.pathname)){providerRequests.push(url.pathname);return route.abort('blockedbyclient');}
 if(url.pathname.startsWith(endpoint+'/')&&url.pathname.includes('/files/')){state.fileRequests.push(url.pathname+url.search);const isPdf=url.pathname.includes('file-pdf');return route.fulfill({status:200,contentType:isPdf?'application/pdf':'image/png',body:isPdf?pdf:image,headers:{'Cache-Control':'private, no-store'}});}
 if(url.pathname!==endpoint)return route.continue();
 const body=request.method()==='POST'?request.postDataJSON():null;
 requests.push({method:request.method(),body,key:request.headers()['idempotency-key'],json:request.postData()});
 if(!body)return fulfill(route,clone(state.workspace));
 if(state.rejectNextAction===body.action){state.rejectNextAction=null;return route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({code:'feishu_access_unavailable',message:providerErrorMessage})});}
 if(body.action==='sync'){
  if(state.holdNextSync){state.holdNextSync=false;const result={...clone(state.workspace),synced:1,warnings:[],pagination:{hasMore:false}};result.sources.push(source('private-late-source','purchase','PRIVATE-LATE-OLD-IDENTITY'));let release;const gate=new Promise(resolve=>release=resolve);state.held={release};await gate;try{await fulfill(route,result);}catch{}return;}
  const id=body.pageToken?'synthetic-page-two':paymentId;
  if(!state.workspace.sources.some(item=>item.id===id))state.workspace.sources.push(source(id,body.pageToken?'purchase':body.kind,body.pageToken?'合成第二页采购 P-002':'合成付款审批 F-001'));
  return fulfill(route,{...clone(state.workspace),synced:1,warnings:[],pagination:body.pageToken?{hasMore:false}:{hasMore:true,pageToken:'synthetic-next-page'}});
 }
 if(body.action==='refresh'){
  const item=state.workspace.sources.find(row=>row.id===body.id);assert(item,'refresh identifies a local source');
  item.files=[{id:'file-img',name:'合成供应商明细.png',mimeType:'image/png',size:image.length,status:'saved',url:`${endpoint}/${item.id}/files/file-img?version=${item.versionId}`},{id:'file-pdf',name:'合成付款附件.pdf',mimeType:'application/pdf',size:pdf.length,status:'saved',url:`${endpoint}/${item.id}/files/file-pdf?version=${item.versionId}`}];
  return fulfill(route,clone(state.workspace));
 }
 assert(['link','unlink'].includes(body.action),'only sync, refresh and explicit link/unlink may be posted');assert(body.confirmed===true);assert(request.headers()['idempotency-key'],'association must use an idempotency key');
 const key=request.headers()['idempotency-key'],previous=state.receipts.get(key);
 if(previous){assert.equal(previous.json,request.postData(),'retry must preserve the original complete payload');return fulfill(route,previous.result);}
 const item=state.workspace.sources.find(row=>row.id===body.sourceId);assert(item);assert.equal(body.orderId,orderId,'operator chooses an existing order');
 if(body.action==='link'){assert.equal(body.versionId,item.versionId);item.links=item.links.filter(link=>link.orderId!==body.orderId);item.links.push({orderId,orderNumber:'合成桶装酒订购单 UI',purchaseIds:['synthetic-purchase-line'],versionId:body.versionId,at:'2026-10-20T00:00:00.000Z',by:'synthetic-owner'});item.needsReview=false;}
 else item.links=item.links.filter(link=>link.orderId!==body.orderId);
 state.workspace.revision++;state.mutationCount++;const result=clone(state.workspace);state.receipts.set(key,{json:request.postData(),result});
 if(state.dropNextMutation){state.dropNextMutation=false;return route.abort('failed');}return fulfill(route,result);
}
async function newPage({cookies,width=1440}={}){const context=await browser.newContext({baseURL:base,viewport:{width,height:width===390?844:1050},timezoneId:'Asia/Shanghai'});contexts.push(context);if(cookies)await context.addCookies(cookies);await context.route('**/*',mockRoute);const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));currentPage=page;return page;}
async function openWorkspace(page){await page.getByRole('heading',{name:'订购单',exact:true}).waitFor();const tab=page.getByRole('tab',{name:'单据信息核对',exact:true});if(await tab.getAttribute('aria-selected')!=='true')await tab.click();const button=page.getByRole('button',{name:'展开飞书审批资料',exact:true});await button.waitFor();await button.click();await page.getByRole('button',{name:'重新读取本地归档',exact:true}).waitFor();await until(async()=>await page.locator('.feishu-source-item').count()>0,'local source list did not load');}
async function chooseSource(page,id){const number=state.workspace.sources.find(item=>item.id===id).number;const button=page.locator('.feishu-source-item').filter({hasText:number});if(await button.getAttribute('aria-expanded')!=='true')await button.click();await page.getByRole('article',{name:'审批原始资料',exact:true}).waitFor();}
async function chooseOrder(page){const select=page.getByRole('combobox',{name:'选择已有原订单',exact:true});assert.equal(await select.inputValue(),'','no unknown source is automatically associated');await select.selectOption(orderId);const confirm=page.getByRole('button',{name:'确认关联此订单',exact:true});assert(await confirm.isDisabled(),'manual confirmation is required');await page.getByRole('checkbox',{name:/已人工核对来源、版本与原订单/}).check();await confirm.click();}
async function waitIdle(page){await until(async()=>await page.getByRole('button',{name:'重新读取本地归档',exact:true}).isEnabled(),'workspace did not return to idle');}
async function capture(page,file){await page.evaluate(async()=>{await document.fonts.ready;window.scrollTo(0,0);await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});const geometry=await page.evaluate(()=>({width:innerWidth,documentWidth:document.documentElement.scrollWidth}));assert(geometry.documentWidth<=geometry.width,'mobile document must not overflow horizontally');await page.screenshot({path:path.join(evidence,file),fullPage:true,animations:'disabled'});screenshots.push({file,...geometry,buildId});}

try{
 await until(async()=>{if(server.exitCode!==null)throw Error('production app exited');return(await fetch(base+'/api/auth')).status===200;},'isolated production service did not start');
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH||process.env.CHROME_PATH?{executablePath:process.env.CHROMIUM_PATH||process.env.CHROME_PATH}:{})});
 owner=await newPage();credentials={username:'feishu_ui_'+randomUUID().slice(0,8),password:randomUUID()};
 await scenario('collapsed entry is inert; an unconfigured app still shows archived local sources',async()=>{
  assert.equal((await api(owner,'/api/auth','POST',{action:'setup',...credentials})).status,200);
  const supplierId='synthetic-ui-supplier';await db.collection('suppliers').insertOne({_id:supplierId,name:'合成飞书供应商',status:'active',version:1,settlementTerms:'monthly',beerIds:['fixed-normal']});
  const store=await api(owner,'/api/store');assert.equal(store.status,200);
  const order=await api(owner,'/api/procurement/orders','POST',{number:'合成桶装酒订购单 UI',revision:store.body.revision,confirmed:true,lines:[{beerId:'fixed-normal',supplierId,supplierVersion:1,liters:20,count:2,purchasePrice:'',logistics:'reserved',settlementTerms:'monthly'}]});assert.equal(order.status,200,JSON.stringify(order.body));orderId=order.body.result.orderId;
  state.workspace.orders=[{id:orderId,number:'合成桶装酒订购单 UI',lineCount:1}];state.workspace.sources=[source(purchaseId,'purchase','合成采购审批 P-001')];state.workspace.revision=(await api(owner,'/api/store')).body.revision;
  businessBefore=await businessSnapshot();await owner.goto('/orders');await owner.getByRole('tab',{name:'单据信息核对',exact:true}).click();await owner.getByRole('button',{name:'展开飞书审批资料',exact:true}).waitFor();assert.equal(requests.length,0,'visiting orders and the review stage must not read or sync Feishu');
  await openWorkspace(owner);await owner.getByText('飞书读取配置未就绪',{exact:true}).waitFor();assert.equal(requests.filter(item=>item.method==='POST').length,0);assert(await owner.getByRole('button',{name:'手动同步第一页',exact:true}).isDisabled());await chooseSource(owner,purchaseId);assert.equal(await owner.getByRole('combobox',{name:'选择已有原订单',exact:true}).inputValue(),'');
 });
 await scenario('operator selects payment and creation dates; every page requires its own click',async()=>{
  state.workspace.capability={enabled:true,ready:true,missing:[],message:'合成测试应用已就绪'};await owner.getByRole('button',{name:'重新读取本地归档',exact:true}).click();await waitIdle(owner);
  await owner.getByRole('combobox',{name:/^审批类型/}).selectOption('payment');await owner.getByLabel('审批创建日期 · 从',{exact:true}).fill('2026-10-01');await owner.getByLabel('审批创建日期 · 至',{exact:true}).fill('2026-10-31');await owner.getByRole('button',{name:'手动同步第一页',exact:true}).click();await owner.getByRole('alert').filter({hasText:'最多选择 30'}).waitFor();assert.equal(requests.filter(item=>item.body?.action==='sync').length,0);
  await owner.getByLabel('审批创建日期 · 从',{exact:true}).fill('2026-10-13');await owner.getByLabel('审批创建日期 · 至',{exact:true}).fill('2026-10-19');await owner.getByRole('button',{name:'手动同步第一页',exact:true}).click();await owner.getByRole('button',{name:'手动读取下一页',exact:true}).waitFor();await waitIdle(owner);
  const first=requests.filter(item=>item.body?.action==='sync');assert.equal(first.length,1);assert.equal(first[0].body.kind,'payment');assert.equal(first[0].body.pageToken,undefined);assert.equal(first[0].body.from,Date.UTC(2026,9,12,16));assert.equal(first[0].body.to,Date.UTC(2026,9,19,16));
  assert.equal(state.workspace.sources.some(item=>item.id==='synthetic-page-two'),false,'there is no automatic pagination');await owner.getByRole('button',{name:'手动读取下一页',exact:true}).click();await until(async()=>await owner.getByRole('button',{name:'手动读取下一页',exact:true}).count()===0,'last page did not clear cursor');await waitIdle(owner);assert.equal(requests.filter(item=>item.body?.action==='sync').length,2);assert.equal(requests.filter(item=>item.body?.action==='sync')[1].body.pageToken,'synthetic-next-page');
  const archived=state.workspace.sources.length;state.rejectNextAction='sync';await owner.getByRole('button',{name:'手动同步第一页',exact:true}).click();await owner.getByRole('alert').filter({hasText:providerErrorMessage}).waitFor();await waitIdle(owner);assert.equal(await owner.locator('.feishu-source-item').count(),archived,'provider authorization failure retains local sources');assert.equal(await owner.getByRole('button',{name:'收起飞书资料',exact:true}).getAttribute('aria-expanded'),'true','provider 403 must not silently invalidate the local session');
 });
 await scenario('explicit source/order confirmation and navigation warning create only an information link',async()=>{
  await chooseSource(owner,purchaseId);await owner.getByRole('combobox',{name:'选择已有原订单',exact:true}).selectOption(orderId);assert(await owner.getByRole('button',{name:'确认关联此订单',exact:true}).isDisabled());let prompted=false;owner.once('dialog',async dialog=>{prompted=true;await dialog.dismiss();});const navigated=await owner.evaluate(()=>window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})));assert.equal(navigated,false);assert(prompted,'unconfirmed association warns before navigation');assert.equal(state.mutationCount,0);
  state.rejectNextAction='link';await owner.getByRole('checkbox',{name:/已人工核对来源、版本与原订单/}).check();await owner.getByRole('button',{name:'确认关联此订单',exact:true}).click();await owner.getByRole('alert').filter({hasText:providerErrorMessage}).waitFor();await waitIdle(owner);assert.equal(state.mutationCount,0);assert.equal(await owner.getByRole('button',{name:'收起飞书资料',exact:true}).getAttribute('aria-expanded'),'true');
  await chooseOrder(owner);await waitIdle(owner);assert.equal(state.mutationCount,1);assert.equal(state.workspace.sources.find(item=>item.id===purchaseId).links.length,1);assert.deepEqual(await businessSnapshot(),businessBefore,'link UI must not change actual orders, payment, masters or stock');
 });
 await scenario('lost success response preserves exact payload/key for retry; local query resolves a lost unlink',async()=>{
  await chooseSource(owner,paymentId);state.dropNextMutation=true;await chooseOrder(owner);await owner.getByRole('alert').filter({hasText:'本次操作未取得确认回执'}).waitFor();assert(await owner.getByRole('button',{name:'收起飞书资料',exact:true}).isDisabled());assert(await owner.getByRole('combobox',{name:'选择已有原订单',exact:true}).isDisabled());const applied=state.mutationCount;
  await owner.getByRole('button',{name:'重试本次相同操作',exact:true}).click();await waitIdle(owner);const links=requests.filter(item=>item.body?.action==='link'&&item.body.sourceId===paymentId);assert.equal(links.length,2);assert.equal(links[0].key,links[1].key);assert.equal(links[0].json,links[1].json);assert.equal(state.mutationCount,applied,'replayed success does not create a second link mutation');
  await owner.getByRole('button',{name:'准备解除此关联',exact:true}).click();await owner.getByRole('checkbox',{name:/已人工核对来源、版本与原订单/}).check();state.dropNextMutation=true;await owner.getByRole('button',{name:'确认解除关联',exact:true}).click();await owner.getByRole('button',{name:'查询本次操作结果',exact:true}).waitFor();await until(async()=>await owner.getByRole('button',{name:'查询本次操作结果',exact:true}).isEnabled(),'unknown unlink never became queryable');const unlinks=requests.filter(item=>item.body?.action==='unlink').length;
  await owner.getByRole('button',{name:'查询本次操作结果',exact:true}).click();await waitIdle(owner);assert.equal(requests.filter(item=>item.body?.action==='unlink').length,unlinks,'querying result must not resubmit unlink');assert.equal(await owner.getByRole('button',{name:'重试本次相同操作',exact:true}).count(),0);assert.equal(state.workspace.sources.find(item=>item.id===paymentId).links.length,0);
 });
 await scenario('updated originals require rechecking; failed attachments retry and preview through private local URLs',async()=>{
  const item=state.workspace.sources.find(row=>row.id===purchaseId);item.versionId=purchaseId+'-v2';item.needsReview=true;item.files=[{id:'file-img',name:'合成供应商明细.png',mimeType:'image/png',size:0,status:'failed',message:'合成暂时下载失败'}];await owner.getByRole('button',{name:'重新读取本地归档',exact:true}).click();await waitIdle(owner);await chooseSource(owner,purchaseId);await owner.getByText(/来源资料已有更新，原关联仍指向旧版本/).waitFor();await owner.getByText(/文件未保存：合成暂时下载失败/).waitFor();await chooseOrder(owner);await waitIdle(owner);assert.equal(item.links[0].versionId,item.versionId);
  const before=requests.filter(row=>row.body?.action==='refresh').length;assert.equal(before,0);state.rejectNextAction='refresh';await owner.getByRole('button',{name:'从飞书重新读取此单／重试失败文件',exact:true}).click();await owner.getByRole('alert').filter({hasText:providerErrorMessage}).waitFor();await waitIdle(owner);assert.equal(await owner.getByRole('article',{name:'审批原始资料',exact:true}).count(),1,'provider 403 leaves the original visible for manual checking');await owner.getByRole('button',{name:'从飞书重新读取此单／重试失败文件',exact:true}).click();await waitIdle(owner);assert.equal(requests.filter(row=>row.body?.action==='refresh').length,before+2);
  const png=owner.locator('.feishu-file').filter({hasText:'合成供应商明细.png'});await png.getByRole('button',{name:'预览私有文件',exact:true}).click();await png.getByRole('img',{name:'审批原件：合成供应商明细.png',exact:true}).waitFor();await until(async()=>await png.getByRole('img').evaluate(element=>element.complete&&element.naturalWidth>0),'private PNG did not decode');
  const document=owner.locator('.feishu-file').filter({hasText:'合成付款附件.pdf'});await document.getByRole('button',{name:'预览私有文件',exact:true}).click();await document.locator('iframe[title="PDF 原件：合成付款附件.pdf"]').waitFor();assert(state.fileRequests.every(url=>url.includes('?version='+item.versionId)),'private file requests retain their exact archived version');await document.getByRole('button',{name:'关闭预览',exact:true}).click();
 });
 await scenario('permission invalidation clears drafts and late provider responses cannot restore private source data',async()=>{
  const password=randomUUID(),salt=randomBytes(16).toString('hex'),staffId='synthetic-feishu-staff-'+randomUUID(),username='feishu_staff_'+randomUUID().slice(0,8),required=['purchase.view','purchase.edit','supplier.view','beer.view'];
  await db.collection('users').insertOne({_id:staffId,username,passwordHash:salt+':'+scryptSync(password,salt,64).toString('hex'),role:'staff',templateId:'readonly',allow:required,deny:[],mustChangePassword:false,passwordVersion:0,permissionVersion:1});const staff=await newPage();assert.equal((await api(staff,'/api/auth','POST',{action:'login',username,password})).status,200);await staff.goto('/orders');await openWorkspace(staff);
  state.holdNextSync=true;await staff.getByRole('button',{name:'手动同步第一页',exact:true}).click();await until(()=>!!state.held,'synthetic delayed sync was not captured');await db.collection('users').updateOne({_id:staffId},{$set:{deny:['beer.view']},$inc:{permissionVersion:1}});await staff.evaluate(()=>window.dispatchEvent(new Event('taproom:identity-refresh')));await until(async()=>await staff.getByRole('region',{name:'飞书审批资料',exact:true}).count()===0,'revoked permissions did not clear private source UI');state.held.release();state.held=null;
  await db.collection('users').updateOne({_id:staffId},{$set:{deny:[]},$inc:{permissionVersion:1}});await staff.evaluate(required=>{window.__feishuPermissionsRestored=false;const updated=event=>{if(required.every(permission=>event.detail?.permissions?.includes(permission))){window.__feishuPermissionsRestored=true;window.removeEventListener('taproom:store-updated',updated);}};window.addEventListener('taproom:store-updated',updated);window.dispatchEvent(new Event('taproom:identity-refresh'));},required);await staff.waitForFunction(()=>window.__feishuPermissionsRestored===true);await openWorkspace(staff);assert.equal(await staff.getByText('PRIVATE-LATE-OLD-IDENTITY',{exact:false}).count(),0,'old async response must not repopulate source data after identity change');
 });
 await scenario('390px layout keeps archived originals, file previews and manual association usable',async()=>{
  const mobile=await newPage({width:390,cookies:await owner.context().cookies()});await mobile.goto('/orders');await openWorkspace(mobile);await chooseSource(mobile,purchaseId);const png=mobile.locator('.feishu-file').filter({hasText:'合成供应商明细.png'});await png.getByRole('button',{name:'预览私有文件',exact:true}).click();await until(async()=>await png.getByRole('img').evaluate(element=>element.complete&&element.naturalWidth>0),'mobile private PNG did not decode');assert.equal(await mobile.getByRole('combobox',{name:'选择已有原订单',exact:true}).inputValue(),'');await capture(mobile,'01-feishu-manual-sync-390.png');await capture(owner,'02-feishu-manual-sync-desktop.png');assert.deepEqual(await businessSnapshot(),businessBefore,'all UI scenarios preserve original business records');
 });
 assert.deepEqual(errors,[],'browser runtime errors');assert.deepEqual(external,[],'external browser requests');assert.deepEqual(providerRequests,[],'model/OCR/search endpoints must not be invoked');assert.equal((await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim(),buildId,'all evidence uses one production build');
}catch(error){if(currentPage)await currentPage.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});throw error;}
finally{
 state.held?.release();for(const context of contexts)await context.close().catch(()=>{});await browser?.close().catch(()=>{});server.kill('SIGTERM');await Promise.race([new Promise(resolve=>server.once('exit',resolve)),delay(4000)]);if(server.exitCode===null)server.kill('SIGKILL');log.end();assert(/^taproom_feishu_ui_[a-f0-9]{32}$/.test(database));await db.dropDatabase();await mongo.close();await writeFile(path.join(evidence,'results.json'),JSON.stringify({database,base,buildId,cases,screenshots,browserErrors:errors,externalRequests:external,providerRequests,requests,fileRequests:state.fileRequests,syntheticMutationCount:state.mutationCount,cleanedUp:true,limitations:['Feishu workspace, association receipts and private file delivery were synthetic browser fixtures.','Original local authentication and order creation used a random isolated database.','PNG content decoded; PDF bytes and iframe mounting were checked, but native PDF content rendering was not asserted.','No real Feishu application, business records, phone or provider credentials were accessed.']},null,2),{mode:0o600});console.log('Feishu UI evidence: '+evidence);
}
