// Production-page regression in a random disposable database. Run with node --import tsx.
// Only declared candidate PNGs and the remote-image import response are synthetic browser fixtures.
// Account, store, saved-search reads, feedback, upload and draft APIs remain real; no provider calls.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import sharp from 'sharp';
import {researchMatchScope} from '../lib/catalog-match-db.ts';
import {librarySignature} from '../lib/catalog-library.ts';

const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),uri=process.env.MONGODB_URI;
assert(uri&&['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'Explicit loopback synthetic replica set required.');
assert(!(await readdir(root)).some(name=>/^\.env/i.test(name)&&name!=='.env.example'),'Do not load private environment files.');
const database='taproom_beer_research_ui_'+randomUUID().replaceAll('-',''),evidence=path.resolve(process.env.BEER_RESEARCH_UI_EVIDENCE||path.join(root,'outputs',database));
await mkdir(evidence,{recursive:true,mode:0o700});
const client=await new MongoClient(uri,{serverSelectionTimeoutMS:5000}).connect(),db=client.db(database),hello=await db.admin().command({hello:1});
assert(hello.setName&&hello.isWritablePrimary);assert(database.startsWith('taproom_beer_research_ui_'));
const socket=createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
const base='http://127.0.0.1:'+port,cookieName='taproom_research_ui_'+randomUUID().slice(0,8),log=createWriteStream(path.join(evidence,'server.log'),{mode:0o600}),env={};
for(const key of ['PATH','HOME','TMPDIR','LANG'])if(process.env[key])env[key]=process.env[key];
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...env,NODE_ENV:'production',MONGODB_URI:uri,MONGODB_DB:database,APP_DEPLOYMENT_ENV:'test',APP_SESSION_COOKIE_NAME:cookieName,TAPROOM_SYNTHETIC_REGRESSION:'1',NEXT_TELEMETRY_DISABLED:'1',SYSTEM_ASSISTANT_ENABLED:'false',TAP_CONTROL_TENCENT_ENABLED:'false',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false'},stdio:['ignore','pipe','pipe']});
server.stdout.pipe(log);server.stderr.pipe(log);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms)),hash=value=>createHash('sha256').update(value).digest('hex'),cases=[],errors=[],external=[],imports=[];
const remoteUrls=[1,2,3].map(index=>'https://file1.jiuhuar.com/synthetic-research-product-'+index+'.png');
let browser,context,page,purchaseId,labelUrl,photoUrl,importedUrl,savedDraftId,cleanedUp=false,searchPosts=0,savedGets=0,importMode='success',pendingImport=null,syntheticImages=0;
async function until(check,message,timeout=30000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{if(await check())return;}catch(error){last=error;}await pause(100);}throw Error(message+(last?': '+last.message:''));}
async function scenario(name,work){const started=Date.now();try{await work();cases.push({name,status:'passed',milliseconds:Date.now()-started});console.log('PASS beer research UI: '+name);}catch(error){cases.push({name,status:'failed',error:error.message});throw error;}}
async function api(url,method='GET',data){const response=await page.request.fetch(base+url,{method,headers:{Origin:base,...(data?{'Content-Type':'application/json','Idempotency-Key':randomUUID()}:{})},...(data?{data}:{})});const body=await response.json();assert.equal(response.status(),200,JSON.stringify(body));return body;}
const store=()=>api('/api/store'),imagePanel=label=>page.locator('.prep-beer-images').getByLabel(label,{exact:true}),research=()=>page.locator('.prep-info-search-panel');
const png=await sharp({create:{width:1000,height:800,channels:4,background:'#d6a13d'}}).composite([{input:await sharp({create:{width:330,height:430,channels:4,background:'#16705c'}}).png().toBuffer(),left:100,top:120}]).png().toBuffer();
async function upload(name,color){const bytes=await sharp({create:{width:1000,height:800,channels:4,background:color}}).png().toBuffer(),response=await page.request.post(base+'/api/beer-images',{headers:{Origin:base},multipart:{image:{name,mimeType:'image/png',buffer:bytes}}}),result=await response.json();assert.equal(response.status(),200,JSON.stringify(result));assert.match(result.imageUrl,/^\/api\/beer-images\/[a-f0-9-]{36}$/);return result.imageUrl;}
async function openInfo(){await page.goto(base+'/preparation?purchaseId='+purchaseId);await page.getByRole('heading',{name:'酒款信息确认',exact:true}).waitFor();await until(()=>page.locator('.prep-header').getByRole('button',{name:'保存草稿',exact:true}).isEnabled(),'Preparation draft did not finish loading');await page.locator('.prep-steps').getByRole('button',{name:/核对资料/}).click();await page.getByLabel('准备酒款名称',{exact:true}).waitFor();await until(()=>page.getByRole('button',{name:'保存资料，继续价格与杯型',exact:true}).isEnabled(),'Information controls did not unlock');}
async function saveDraft(){const waiting=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/preparation/drafts'&&response.request().method()==='POST');await page.locator('.prep-header').getByRole('button',{name:'保存草稿',exact:true}).click();const response=await waiting;assert.equal(response.status(),200,await response.text());await until(()=>page.getByRole('button',{name:'保存资料，继续价格与杯型',exact:true}).isEnabled(),'Draft save did not settle');}
async function saveInformation(){await page.getByRole('button',{name:'保存资料，继续价格与杯型',exact:true}).click();await page.locator('.prep-cup-options').waitFor();}
async function seedOldResult(){
 const snapshot=await store(),beer=snapshot.state.beers.find(item=>item.id==='fixed-normal'),query={name:beer.name,hints:{english:'Synthetic Research Beer',breweryEnglish:'Synthetic Brewery',originalDescription:beer.name}},values=Array(30).fill('');values[0]=beer.name;
 const sourceUrl='https://www.jiuhuar.com/product/synthetic-research-beer',snippet='Synthetic Research Beer by Synthetic Brewery. 美式IPA，ABV 5.2%，苦度(IBU): 70。使用合成酒花与麦芽，仅为隔离回归资料。';
 const mediaCandidates=remoteUrls.map((url,index)=>({field:7,url,sourceUrl,label:'Synthetic Research Beer 产品候选 '+(index+1),kind:'product-photo',status:'needs_review',productScoped:true,manualConfirmation:true,width:1000,height:800}));
 const mediaSearch={message:'已搜集酒标／Logo 0 张、酒体图 3 张（每类最多10张）；暂未取得本款酒标候选；请查看原图后确认。',failures:[{url:'https://untappd.com/b/synthetic-research-beer/123/photos',message:'来源网站限制访问'}],details:{queries:[{field:6,pages:10,failed:false},{field:7,pages:10,failed:false}],sourcePages:42,imageHints:25,filteredHints:25,unsupportedSources:[],readFailures:1}};
 const outcome={values,identity:{name:'Synthetic Research Beer',brewery:'Synthetic Brewery'},sources:[{url:sourceUrl,label:'本款合成资料来源'}],mode:'searchpro',candidates:[],status:'待核对',message:'旧版已保存的合成结果；没有独立ibuEvidence。',searchPro:{query:query.name,requestId:'synthetic-saved-record',version:'synthetic-v1',pages:[{url:sourceUrl,label:'Synthetic Research Beer — Synthetic Brewery',snippet,site:'www.jiuhuar.com',date:'',images:[]}]},mediaCandidates,review:{identity:'matched',testedAt:new Date().toISOString(),warning:'',evidence:[],mediaSearch}};
 savedDraftId=hash('synthetic-owned-result-'+randomUUID());await db.collection('catalog_search_drafts').insertOne({_id:savedDraftId,name:query.name,createdBy:snapshot.me.id,permissionScope:JSON.stringify(snapshot.me.permissions),matchQuery:query,matchBeerId:beer.id,matchScope:researchMatchScope(query,snapshot.me.permissions,await librarySignature(db),beer),createdAt:new Date(),outcome});
 const detail=await api('/api/catalog/search/drafts?id='+savedDraftId);assert.equal(detail.outcome.ibuEvidence?.[0]?.value,'70','The real saved-result API must recover sourced IBU from old stored text without a provider');assert.equal((await db.collection('catalog_search_drafts').findOne({_id:savedDraftId})).outcome.ibuEvidence,undefined,'Reading old evidence must not mutate the saved record');
}
async function readSaved(){
 if(!await research().count())await page.getByRole('button',{name:'检索资料',exact:true}).click();await until(()=>research().getByRole('button',{name:'读取已保存搜索结果',exact:true}).isEnabled(),'Saved-search reader did not unlock');
 const before=searchPosts;await research().getByRole('button',{name:'读取已保存搜索结果',exact:true}).click();await until(async()=>await research().getByRole('button',{name:'载入此结果',exact:true}).count()>0,'No original saved result was listed');const detailResponse=page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname==='/api/catalog/search/drafts'&&url.searchParams.has('id');});await research().getByRole('button',{name:'载入此结果',exact:true}).first().click();assert.equal((await detailResponse).status(),200);await research().getByRole('status').filter({hasText:'已读取保存结果'}).waitFor();assert.equal(searchPosts,before,'Reading a saved result must not POST a new search');
}
async function selectCandidate(index,target){const media=research().getByRole('region',{name:'本次检索图片候选',exact:true});await media.getByRole('tab',{name:/酒体图（罐瓶实拍）/}).click();const figure=media.locator('.catalog-media-candidates figure').nth(index);await until(()=>figure.locator('img').evaluate(image=>image.complete&&image.naturalWidth>0),'Synthetic candidate did not decode');await figure.getByRole('combobox',{name:new RegExp('图片候选 .* 用途')}).selectOption(String(target));return figure;}
async function screenshot(name){await page.screenshot({path:path.join(evidence,name+'.png'),fullPage:true});}
try{
 await until(async()=>(await fetch(base+'/api/auth')).status===200,'Production synthetic server did not start',60000);
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});context=await browser.newContext({viewport:{width:1440,height:1100}});
 await context.route('**/*',async route=>{
  const request=route.request(),url=request.url();if(remoteUrls.includes(url)){syntheticImages++;return route.fulfill({contentType:'image/png',body:png});}
  if(/^https?:/.test(url)&&!url.startsWith(base+'/')){external.push(new URL(url).origin);return route.abort();}
  const pathname=new URL(url).pathname;
  if(pathname==='/api/catalog/search'&&request.method()==='POST'){searchPosts++;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Synthetic regression forbids new provider searches'})});}
  if(pathname==='/api/catalog/search/drafts')savedGets++;
  if(pathname==='/api/beer-images/import'&&request.method()==='POST'){
   imports.push(request.postDataJSON());
   if(importMode==='hold'){await new Promise(resolve=>{pendingImport={route,resolve};});return;}
   if(importMode==='fail')return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'合成候选导入暂时失败，请重试'})});
   return route.fulfill({contentType:'application/json',body:JSON.stringify({imageUrl:importedUrl,width:1000,height:800,mime:'image/png',size:png.length,quality:'original'})});
  }
  return route.continue();
 });
 page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));page.on('dialog',event=>event.type()==='beforeunload'?event.accept():event.dismiss());
 await scenario('real account, upload and business APIs create only disposable synthetic fixtures',async()=>{
  await api('/api/auth','POST',{action:'setup',username:'research_ui_'+randomUUID().slice(0,8),password:randomUUID()+'Aa!'});labelUrl=await upload('合成原酒标.png','#e29b38');photoUrl=await upload('合成原实拍.png','#278d68');importedUrl=await upload('合成待采用图片.png','#7648a8');
  let snapshot=await store(),beer=snapshot.state.beers.find(item=>item.id==='fixed-normal');await api('/api/store','POST',{type:'beerSave',revision:snapshot.revision,payload:{...beer,brewery:'合成研究酒厂',breweryEnglishName:'Synthetic Brewery',abv:'5.2',imageUrl:photoUrl,catalog:{...beer.catalog,'2':'保留的人工介绍','5':'Synthetic Research Beer','6':labelUrl,'7':photoUrl,'11':'88'}}});
  const supplierId=(await api('/api/suppliers','POST',{name:'合成研究供应商',contact:'',phone:'',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'disposable synthetic research UI',leadMin:'',leadMax:'',beerIds:['fixed-normal'],status:'active',settlementTerms:'monthly'})).id;snapshot=await store();purchaseId=(await api('/api/store','POST',{type:'purchaseCreate',revision:snapshot.revision,payload:{beerId:'fixed-normal',supplierId,liters:20,count:1,purchasePrice:'800',logistics:'reserved',settlementTerms:'monthly'}})).result.purchaseId;
  await seedOldResult();await openInfo();assert.equal(await page.getByLabel('准备苦度 IBU（选填）',{exact:true}).inputValue(),'');assert.equal(await db.collection('beer_images').countDocuments(),3);
 });
 await scenario('old saved search reads without a new search and its sourced 70 IBU survives draft and shared save',async()=>{
  const before=(await store()).state;await readSaved();const card=page.getByRole('article',{name:'苦度 IBU搜索待选值',exact:true});await card.waitFor();assert.match(await card.innerText(),/70/);assert.equal(await page.getByLabel('准备苦度 IBU（选填）',{exact:true}).inputValue(),'','Reading never autofills the editor');await card.getByRole('button',{name:'填入编辑稿',exact:true}).click();assert.equal(await page.getByLabel('准备苦度 IBU（选填）',{exact:true}).inputValue(),'70');assert.deepEqual((await store()).state,before);
  await saveDraft();await page.reload();await until(async()=>await page.getByLabel('准备苦度 IBU（选填）',{exact:true}).inputValue()==='70','Adopted IBU did not restore from the real draft API');await saveInformation();const snapshot=await store(),beer=snapshot.state.beers.find(item=>item.id==='fixed-normal');assert.equal(beer.ibu,'70');assert.equal(beer.catalog['6'],labelUrl);assert.equal(beer.catalog['7'],photoUrl);assert.equal(beer.catalog['11'],'88');assert.equal(snapshot.state.kegs.length,0);await openInfo();assert.equal(await page.getByLabel('准备苦度 IBU（选填）',{exact:true}).inputValue(),'70');assert.equal(searchPosts,0);
 });
 await scenario('zero labels and three product candidates retain the original diagnostics and can be previewed',async()=>{
  await seedOldResult();await readSaved();const media=research().getByRole('region',{name:'本次检索图片候选',exact:true});assert.match(await media.innerText(),/酒标／Logo 0 张、酒体图 3 张/);await media.getByText('查看图片搜集情况',{exact:true}).click();assert.match(await media.innerText(),/42 个来源、25 条搜索图片线索/);assert.match(await media.innerText(),/来源网站限制访问/);assert.match(await media.innerText(),/历史结果未记录逐条过滤原因/);assert.equal(await media.getByRole('tab',{name:'酒标（0）',exact:true}).count(),1);
  const figure=await selectCandidate(0,6);await figure.locator('.catalog-image-preview').click();await page.getByRole('dialog').filter({has:page.getByRole('button',{name:'关闭图片预览',exact:true})}).waitFor();await page.getByRole('button',{name:'关闭图片预览',exact:true}).click();await screenshot('01-desktop-original-search-media');
 });
 await scenario('transient candidate load failure retries the exact original URL and preserves the selected use',async()=>{
  const before=(await store()).state,requests=[];
  // A fresh, signed fixture URL prevents an already-decoded browser image from
  // bypassing the deliberate network failure. The retry must keep this exact URL.
  remoteUrls[0]='https://file1.jiuhuar.com/synthetic-research-retry-product-1.png?signature=keep-original';
  await page.route(remoteUrls[0],async route=>{requests.push(route.request().url());return requests.length===1?route.abort('failed'):route.fulfill({contentType:'image/png',body:png});});
  await seedOldResult();await readSaved();const media=research().getByRole('region',{name:'本次检索图片候选',exact:true});await media.getByRole('tab',{name:/酒体图（罐瓶实拍）/}).click();const figure=media.locator('.catalog-media-candidates figure').first();
  await figure.getByRole('button',{name:'重试图片候选 1',exact:true}).waitFor();await figure.getByRole('combobox').selectOption('6');const original=await figure.locator('img').getAttribute('src');assert(await figure.locator('.catalog-image-preview').isDisabled());assert(await figure.getByRole('button',{name:'填入图片编辑稿',exact:true}).isDisabled());
  await figure.getByRole('button',{name:'重试图片候选 1',exact:true}).click();await until(()=>figure.locator('img').evaluate(image=>image.complete&&image.naturalWidth>0),'Retried original candidate did not decode');await until(()=>figure.locator('.catalog-image-preview').isEnabled(),'Retry did not restore original preview action');
  assert.equal(await figure.locator('img').getAttribute('src'),original);assert.deepEqual(requests,[remoteUrls[0],remoteUrls[0]]);assert.equal(await figure.getByRole('combobox').inputValue(),'6');assert(await figure.getByRole('button',{name:'填入图片编辑稿',exact:true}).isEnabled());assert.deepEqual((await store()).state,before);assert.equal(searchPosts,0);assert.equal(imports.length,0);
  await page.unroute(remoteUrls[0]);
 });
 await scenario('cancel and failed candidate imports preserve images and text; retry sends original category and saved ID',async()=>{
  const before=(await store()).state,description=page.getByLabel('准备酒款介绍',{exact:true}),handwritten='保留的人工介绍；取消与失败后仍须保留这段手写内容。';await description.fill(handwritten);
  let figure=await selectCandidate(0,6);importMode='hold';await figure.getByRole('button',{name:'填入图片编辑稿',exact:true}).click();await until(()=>pendingImport!==null,'The synthetic pending import did not begin');await page.locator('.prep-info-search').getByRole('button',{name:'取消',exact:true}).click();const held=pendingImport;pendingImport=null;await held.route.abort().catch(()=>{});held.resolve();await until(()=>page.getByRole('button',{name:'保存资料，继续价格与杯型',exact:true}).isEnabled(),'Cancelling image adoption did not unlock the original draft');assert.equal(await imagePanel('酒标图').locator('img').getAttribute('src'),labelUrl);assert.equal(await imagePanel('罐瓶实拍图').locator('img').getAttribute('src'),photoUrl);assert.equal(await description.inputValue(),handwritten);assert.deepEqual((await store()).state,before);
  importMode='fail';figure=await selectCandidate(0,6);await figure.getByRole('button',{name:'填入图片编辑稿',exact:true}).click();await research().getByRole('alert').filter({hasText:'合成候选导入暂时失败'}).waitFor();assert.equal(await description.inputValue(),handwritten);assert.equal(await imagePanel('酒标图').locator('img').getAttribute('src'),labelUrl);assert.deepEqual((await store()).state,before);
  importMode='success';await figure.getByRole('button',{name:'填入图片编辑稿',exact:true}).click();await until(async()=>await imagePanel('酒标图').locator('img').getAttribute('src')===importedUrl,'The retried image did not fill the label draft');assert.equal(await imagePanel('罐瓶实拍图').locator('img').getAttribute('src'),photoUrl);assert.equal(await description.inputValue(),handwritten);assert.equal(await page.getByLabel('准备苦度 IBU（选填）',{exact:true}).inputValue(),'70');assert.deepEqual((await store()).state,before,'Choosing an image must not update the shared master before save');
  for(const body of imports){assert.equal(body.field,7,'Manual destination label must not change the source candidate category');assert.equal(body.savedDraftId,savedDraftId);assert.equal(body.url,remoteUrls[0]);assert(!('searchDraftKey' in body));}
  assert.equal(imports.length,3);await saveDraft();await page.reload();await until(async()=>await imagePanel('酒标图').locator('img').getAttribute('src')===importedUrl,'Imported local reference did not recover from the personal draft');assert.equal(await page.getByLabel('准备酒款介绍',{exact:true}).inputValue(),handwritten);await saveInformation();const after=(await store()).state,beer=after.beers.find(item=>item.id==='fixed-normal');assert.equal(beer.ibu,'70');assert.equal(beer.catalog['6'],importedUrl);assert.equal(beer.catalog['7'],photoUrl);assert.equal(beer.catalog['2'],handwritten);assert.deepEqual(after.kegs,before.kegs);assert.equal(after.purchases.length,before.purchases.length);assert.equal(after.beers.length,4);assert.equal(await db.collection('beer_images').countDocuments(),3,'The browser import fixture reuses only the original API-uploaded local image');
 });
 await scenario('390px preparation can read cached results, select product artwork and keep independent saved fields',async()=>{
  await page.setViewportSize({width:390,height:1000});await openInfo();assert.equal(await page.getByLabel('准备苦度 IBU（选填）',{exact:true}).inputValue(),'70');assert.equal(await imagePanel('酒标图').locator('img').getAttribute('src'),importedUrl);assert.equal(await imagePanel('罐瓶实拍图').locator('img').getAttribute('src'),photoUrl);await seedOldResult();await readSaved();const figure=await selectCandidate(1,7),button=figure.getByRole('button',{name:'填入图片编辑稿',exact:true});const beforeMobile=(await store()).state;await button.scrollIntoViewIfNeeded();assert(await button.isEnabled());const bounds=await button.boundingBox();assert(bounds&&bounds.x>=0&&bounds.x+bounds.width<=391,'Narrow candidate action must remain inside viewport');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'Preparation search/media must not introduce horizontal overflow');await figure.locator('.catalog-image-preview').click();await page.getByRole('button',{name:'关闭图片预览',exact:true}).waitFor();await page.getByRole('button',{name:'关闭图片预览',exact:true}).click();await button.click();await until(async()=>await imagePanel('罐瓶实拍图').locator('img').getAttribute('src')===importedUrl,'Narrow candidate action did not apply the selected product image');assert.equal(await imagePanel('酒标图').locator('img').getAttribute('src'),importedUrl);assert.deepEqual((await store()).state,beforeMobile,'Narrow image adoption stages only the selected draft field');assert.equal(imports.at(-1).field,7);assert.equal(imports.at(-1).savedDraftId,savedDraftId);assert.equal(imports.at(-1).url,remoteUrls[1]);await screenshot('02-mobile-cached-candidates');assert.equal(searchPosts,0);
 });
 assert(savedGets>=6,'The browser must use the real saved-result GET endpoints');assert(syntheticImages>=3);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(searchPosts,0);
 console.log('PASS beer research UI: '+cases.length+' production-page scenarios; real business/draft/cache APIs, declared synthetic image responses, zero provider searches. Evidence: '+evidence);
}catch(error){if(page){console.log('Research UI failure state: '+JSON.stringify(await page.evaluate(()=>({url:location.href,text:document.body.innerText.slice(-6500)})).catch(()=>({}))));await screenshot('failure').catch(()=>{});}throw error;}
finally{
 if(pendingImport){await pendingImport.route.abort().catch(()=>{});pendingImport.resolve();pendingImport=null;}
 if(browser)await browser.close();if(server.exitCode===null){server.kill('SIGTERM');await until(()=>server.exitCode!==null,'Synthetic server did not exit',12000).catch(()=>{});}
 if(server.exitCode!==null){await db.dropDatabase();cleanedUp=true;}await client.close();log.end();
 await writeFile(path.join(evidence,'results.json'),JSON.stringify({database,buildId:(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim(),synthetic:true,mocked:['declared candidate PNGs','remote image import response after original local upload'],cases,errors,external,searchPosts,savedGets,imports,syntheticImages,cleanedUp},null,2)+'\n',{mode:0o600});
}
