// Real Next.js, Mongo-backed APIs and Chromium. Only an explicitly synthetic
// loopback instance is allowed. No network models or other providers are called.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=process.env.SUPPLIER_ORDER_APP_URL,evidence=process.env.SUPPLIER_ORDER_APP_EVIDENCE_DIR||'/tmp/supplier-order-app-ui';
assert.equal(process.env.SUPPLIER_ORDER_APP_QA,'synthetic','Explicit synthetic QA authorization is required');
assert(base&&['127.0.0.1','localhost'].includes(new URL(base).hostname),'An explicit loopback URL is required');
const supplierLogin=process.env.SUPPLIER_ORDER_APP_LOGIN, supplierPassword=process.env.SUPPLIER_ORDER_APP_PASSWORD,staffLogin=process.env.SUPPLIER_ORDER_APP_STAFF_LOGIN,staffPassword=process.env.SUPPLIER_ORDER_APP_STAFF_PASSWORD;
assert(supplierLogin&&supplierPassword&&staffLogin&&staffPassword,'Explicit synthetic test credentials are required');
await mkdir(evidence,{recursive:true});
let browser,page;const errors=[],external=[],cases=[],prefix='合成端到端'+randomUUID().slice(0,8);
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function checked(response){assert(response.ok(),String(response.status())+' '+await response.text());return response.json();}
async function runCase(name,fn){await fn();cases.push(name);console.log('PASS supplier order app: '+name);}
async function portalLogin(page){await page.goto(base+'/supplier/login');await page.locator('#supplier-name').fill(supplierLogin);await page.locator('#login-password').fill(supplierPassword);await page.locator('#login-submit').click();await page.waitForURL(url=>url.origin===base&&url.pathname==='/supplier');await page.locator('#portal-loading-status').waitFor({state:'hidden'});}
async function json(page,url,method='GET',body,key){return checked(await page.request.fetch(base+url,{method,headers:{Origin:base,'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},...(body?{data:body}:{})}));}
const stockSnapshot=result=>({revision:result.revision,kegs:result.state.kegs,purchases:result.state.purchases,beers:result.state.beers,events:result.state.events,nextKeg:result.state.nextKeg});
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const context=await browser.newContext({viewport:{width:1440,height:900}});await context.route('**/*',route=>{const url=route.request().url();if(/^https?:/.test(url)&&!url.startsWith(base+'/')){external.push(new URL(url).origin);return route.abort('blockedbyclient');}return route.continue();});
 page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
 const runtime=await checked(await page.request.get(base+'/api/runtime'));assert.equal(runtime.serviceMode,'synthetic');assert.equal(runtime.environment,'test');if(process.env.EXPECTED_BUILD_ID)assert.equal(runtime.buildId,process.env.EXPECTED_BUILD_ID);
 const staff=await browser.newContext();const admin=await staff.newPage();await json(admin,'/api/auth','POST',{action:'login',username:staffLogin,password:staffPassword});const before=stockSnapshot(await json(admin,'/api/store'));
 let libraryRows=[],receipt;
 await runCase('real supplier login and Mongo-backed library save/read with private label and quotes',async()=>{
  await portalLogin(page);const identity=(await json(page,'/api/supplier/auth')).supplier;
  const png=await sharp({create:{width:100,height:100,channels:3,background:'#b38b52'}}).png().toBuffer();
  const uploaded=await json(page,'/api/supplier/uploads','POST',{kind:'product-image',name:prefix+'酒标.png',type:'image/png',dataBase64:png.toString('base64')},randomUUID());
  for(const [i,liters,quotedPrice]of [[1,'20','680'],[2,'30','900']]){
   const fields={supplierName:identity.name,beerName:prefix+'酒'+i,brewery:'合成端到端酒厂',liters,packageSpec:'钢桶',quotedPrice,...(i===1?{attachments:[Object.fromEntries(['id','name','type','size'].map(key=>[key,uploaded.file[key]]))]}:{})};
   const result=await json(page,'/api/supplier/library','POST',{fields},randomUUID());libraryRows.push(result.item);
   const read=(await json(page,'/api/supplier/library?id='+result.item.id)).items[0];assert.equal(read.fields.quotedPrice,quotedPrice);assert.equal(read.fields.beerName,fields.beerName);if(i===1){assert.equal(read.fields.attachments[0].id,uploaded.file.id);assert.equal((await json(page,'/api/supplier/uploads/'+uploaded.file.id+'?metadata=1&kind=product-image')).file.id,uploaded.file.id);}
  }
 });
 await runCase('actual desktop order page selects two saved wines and preserves edited price through reload',async()=>{
  await page.locator('#library-order-entry').click();await page.getByLabel('订单内搜索酒库').fill(prefix);
  for(const row of libraryRows)await page.getByLabel('选择采购 '+row.fields.beerName+' '+row.fields.liters+'L 钢桶',{exact:true}).check();
  await page.getByRole('button',{name:'将所选酒款加入本次订单',exact:true}).click();assert.equal(await page.locator('.beer-list-item').count(),2);
  await page.locator('.beer-select').filter({hasText:libraryRows[1].fields.beerName}).click();await page.locator('[name=orderedCount]').fill('3');await page.locator('[name=quotedPrice]').fill('900');
  await page.locator('.beer-select').filter({hasText:libraryRows[0].fields.beerName}).click();await page.locator('[name=orderedCount]').fill('2');await page.locator('[name=quotedPrice]').fill('695.50');await page.locator('#material-consent').check();
  await page.locator('#save-draft').click();await page.locator('#draft-status').filter({hasText:'已保存到本机'}).waitFor();await page.reload();await page.locator('#portal-loading-status').waitFor({state:'hidden'});assert.equal(await page.locator('[name=quotedPrice]').inputValue(),'695.50');assert.equal(await page.locator('[name=orderedCount]').inputValue(),'2');await page.locator('#order-library-picker [role=status]').filter({hasText:'可选'}).waitFor();await page.locator('#toast').waitFor({state:'hidden'});await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(evidence,'app-order-desktop.png'),fullPage:true});
 });
 await runCase('actual narrow-screen submission returns durable pending receipt with both line snapshots',async()=>{
  await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.locator('#next-step').click();await page.locator('#submission-consent').check();
  const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/supplier/intake'&&r.request().method()==='POST');await page.locator('#next-step').click();const result=await checked(await response);receipt=result.receipt;await page.locator('#success-panel').waitFor();assert.equal(receipt.status,'pending_review');assert.equal(receipt.submissions.length,2);
  const saved=(await json(page,'/api/supplier/intake')).submissions.find(row=>row.receiptId===receipt.receiptId);assert(saved);const first=saved.items.find(row=>row.libraryId===libraryRows[0].id),second=saved.items.find(row=>row.libraryId===libraryRows[1].id);assert(first&&second);assert.equal(first.fields.quotedPrice,'695.50');assert.equal(first.fields.orderedCount,'2');assert.equal(second.fields.quotedPrice,'900');assert.equal(second.fields.orderedCount,'3');assert(saved.items.every(row=>row.libraryVersion===libraryRows.find(saved=>saved.id===row.libraryId).version));
  const library=(await json(page,'/api/supplier/library?id='+libraryRows[0].id)).items[0];assert.equal(library.fields.quotedPrice,'680');assert.equal(library.fields.orderedCount,'');await page.locator('#toast').waitFor({state:'hidden'});await page.screenshot({path:path.join(evidence,'app-order-receipt-narrow.png'),fullPage:true});
 });
 await runCase('relogin and page reload retain real order; store inventory, purchases and master facts unchanged',async()=>{
  await page.locator('#logout-button').click();await page.waitForURL(base+'/supplier/login');await portalLogin(page);await page.goto(base+'/supplier?view=history');await page.getByRole('heading',{name:'订单提交记录',exact:true}).waitFor();const card=page.locator('[data-submission-id="'+receipt.receiptId+'"]');await card.waitFor();assert.equal(await card.locator('.supplier-order-line').count(),2);await page.reload();await card.waitFor();assert.match(await card.innerText(),/待门店确认/);await page.locator('#toast').waitFor({state:'hidden'});await page.screenshot({path:path.join(evidence,'app-order-history-narrow.png'),fullPage:true});
  const after=stockSnapshot(await json(admin,'/api/store'));assert.deepEqual(after,before);const identityAfter=await json(page,'/api/runtime');assert.equal(identityAfter.buildId,runtime.buildId);assert.equal(identityAfter.serviceMode,'synthetic');await staff.close();
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await writeFile(path.join(evidence,'app-order-report.json'),JSON.stringify({passed:true,baseIsLoopback:true,runtime,cases,receiptId:receipt.receiptId,storeFactsUnchanged:true,storeSnapshotHash:digest(before),errors,external,providersCalled:0},null,2));console.log('PASS real app supplier order E2E; evidence '+evidence);
}catch(error){await page?.screenshot({path:path.join(evidence,'app-order-failure.png'),fullPage:true}).catch(()=>{});throw error;}
finally{await browser?.close();}
