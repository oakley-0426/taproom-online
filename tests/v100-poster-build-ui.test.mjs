// Real production editor/auth/export on a random disposable database; only model responses are synthetic.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createWriteStream} from 'node:fs';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {readPsd} from 'ag-psd';
import sharp from 'sharp';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),uri=process.env.MONGODB_URI;
assert(uri&&['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'Explicit loopback disposable replica set is required.');
assert(!(await readdir(root)).some(name=>/^\.env/i.test(name)&&name!=='.env.example'));
const database='taproom_v100_poster_build_'+randomUUID().replaceAll('-',''),evidence=path.resolve(process.env.V100_POSTER_BUILD_EVIDENCE||path.join(root,'docs/evidence/v1.0.0',database));await mkdir(evidence,{recursive:true,mode:0o700});
const client=await new MongoClient(uri,{serverSelectionTimeoutMS:5000}).connect(),db=client.db(database);assert((await db.admin().command({hello:1})).isWritablePrimary);
const buildId=(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim(),socket=createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
const base='http://127.0.0.1:'+port,cookieName='taproom_poster_'+randomUUID().slice(0,8),env={};for(const key of ['PATH','HOME','TMPDIR','LANG'])if(process.env[key])env[key]=process.env[key];
const log=createWriteStream(path.join(evidence,'server.log'),{mode:0o600}),server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...env,NODE_ENV:'production',MONGODB_URI:uri,MONGODB_DB:database,APP_DEPLOYMENT_ENV:'test',APP_SESSION_COOKIE_NAME:cookieName,NEXT_TELEMETRY_DISABLED:'1',V084_DEVELOPMENT_SERVICE_MODE:'synthetic',V084_DEVELOPMENT_BUILD_ID:buildId,SYSTEM_ASSISTANT_ENABLED:'false',TAP_CONTROL_TENCENT_ENABLED:'false',POSTER_COPY_ENABLED:'false',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false'},stdio:['ignore','pipe','pipe']});server.stdout.pipe(log);server.stderr.pipe(log);
const cases=[],errors=[],external=[],delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));let browser,context,page,result={},requests=[],mode='new',releaseHeld;
async function until(check,message,timeout=60000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{if(await check())return;}catch(e){last=e;}await delay(100);}throw Error(message+(last?': '+last.message:''));}
async function scenario(name,work){await work();cases.push(name);console.log('PASS integrated poster UI: '+name);}
async function api(url,method='GET',data){const r=await page.request.fetch(base+url,{method,headers:{Origin:base,...(data?{'Content-Type':'application/json','Idempotency-Key':randomUUID()}:{})},...(data?{data}:{})});const body=await r.json();assert.equal(r.status(),200,JSON.stringify(body));return body;}
async function editor(key='headline'){await page.getByLabel(/^选择文字区域/).selectOption(key);return page.locator('.poster-tools textarea');}
async function settled(){await until(async()=>await page.getByLabel('每日上新海报预览',{exact:true}).count()===1&&await page.locator('.poster-loading,.poster-rendering,.poster-resource-error').count()===0,'Editor did not settle');}
async function snapshot(){return page.evaluate(()=>{const entry=Object.entries(localStorage).find(([key])=>key.startsWith('taproom:poster:v1:'));return entry?JSON.parse(entry[1]):null;});}
async function saved(test){await until(async()=>test(await snapshot()),'Draft did not save');}
async function generate(){const before=requests.length;await page.getByRole('button',{name:/^(重新生成文案|生成三套文案)$/}).click();await until(async()=>requests.length>before&&await page.locator('.poster-creation-progress').count()===0,'Generation did not settle');}
let lastCandidates;function candidates(round){return ['visual','playful','social'].map((id,i)=>({id,title:['有画面感','带一点顽皮','朋友间的一杯'][i],basis:['隔离合成响应，无提供方调用'],copy:{taste:'清爽\n麦香',headline:['风吹过杯沿','给朋友留杯','坐下来慢饮'][i]+['','呀','吧'][round%3],tagline:'来聊两句'}}));}
try{
 await until(async()=>(await fetch(base+'/api/auth')).status===200,'App did not start');browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});context=await browser.newContext({viewport:{width:1440,height:950},acceptDownloads:true});
 await context.route('**/*',async route=>{const request=route.request(),url=request.url();if(/^https?:/.test(url)&&!url.startsWith(base+'/')){external.push(url);return route.abort();}if(url===base+'/api/posters/copy'&&request.method()==='POST'){const input=request.postDataJSON();requests.push({id:request.headers()['idempotency-key'],input});if(mode==='fail')return route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({message:'合成服务暂不可用'})});return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({requestKey:input.requestKey,provider:'隔离合成响应',candidates:candidates(requests.length)})});}return route.continue();});
 page=await context.newPage();page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.type()==='beforeunload'?d.accept():d.dismiss());
 await api('/api/auth','POST',{action:'setup',username:'v100poster_'+randomUUID().slice(0,8),password:randomUUID()+'Aa1!'});let state=await api('/api/store');const beer=state.state.beers.find(b=>b.id==='fixed-normal');await api('/api/store','POST',{type:'beerSave',revision:state.revision,payload:{...beer,abv:'5.2',catalog:{'2':'合成拉格风味，清爽麦香。','5':'Synthetic Lager'}}});const supplierId=(await api('/api/suppliers','POST',{name:'合成海报供应商',contact:'',phone:'',wechat:'',orderCycle:'',orderCutoff:'',logistics:'',notes:'isolated v1 poster UI',leadMin:'',leadMax:'',beerIds:['fixed-normal'],status:'active',settlementTerms:'monthly'})).id,cupId=(await api('/api/catalog','POST',{action:'cup',name:'世涛杯'})).id;
 state=await api('/api/store');const purchaseId=(await api('/api/store','POST',{type:'purchaseCreate',revision:state.revision,payload:{beerId:'fixed-normal',supplierId,liters:20,count:2,purchasePrice:'800',logistics:'reserved',settlementTerms:'monthly'}})).result.purchaseId;
 let data=await api('/api/lifecycle?purchaseId='+purchaseId),source=data.sources[0];await api('/api/lifecycle','POST',{action:'save-pricing',purchaseId,beerId:'fixed-normal',revision:data.revision,expectedVersion:0,purchaseVersion:source.purchaseVersion,supplierVersion:source.supplierVersion,selectedCupId:'C330',catalogCupId:cupId,costAdjustment:'none'});data=await api('/api/lifecycle?purchaseId='+purchaseId);let plan=data.plans[0];await api('/api/lifecycle','POST',{action:'confirm-beer',planId:plan.id,revision:data.revision,expectedVersion:plan.version,purchaseVersion:source.purchaseVersion,supplierVersion:source.supplierVersion});
 await page.goto(base+'/posters?'+new URLSearchParams({purchaseId,beerId:'fixed-normal'}));await settled();
 for(const key of await page.getByLabel(/^选择文字区域/).locator('option').evaluateAll(options=>options.map(o=>o.value))){await editor(key);await page.getByLabel('海报排版方式',{exact:true}).selectOption('adapt');}await settled();
 await scenario('fixed source caption and editable temporary font size preserve valid values; hover, double-click and keyboard controls',async()=>{
  const label=await editor('ratingLabel');assert.equal(await label.inputValue(),'UNTAPPD');assert(await label.getAttribute('readonly')!==null);await editor('headline');await page.getByText('字体与精细排版',{exact:true}).click();const input=page.getByLabel('字号 px',{exact:true}),initial=await input.inputValue();await input.fill('');assert.equal(await input.inputValue(),'');await input.fill('999');await input.blur();assert.equal(await input.inputValue(),initial);await input.fill('80');await input.blur();await settled();const target=page.getByRole('button',{name:'编辑中央主文案',exact:true});await target.hover();assert(await page.locator('.poster-floating-type').isVisible());const floating=page.getByLabel('所选文字字号 px',{exact:true});await floating.fill('');assert.equal(await floating.inputValue(),'');await floating.fill('82');await floating.blur();await page.getByRole('button',{name:'收起字号工具条',exact:true}).click();await target.dblclick();
  const inline=page.getByRole('textbox',{name:'在海报上编辑中央主文案',exact:true}),original=await inline.inputValue();
  assert.equal(await inline.evaluate(el=>getComputedStyle(el).opacity),'0','The native IME input must not cover the poster');
  await page.locator('.poster-inline-overlay .poster-inline-caret').waitFor({state:'attached'});
  if(!original)await inline.fill('选区');
  await inline.press('Control+a');
  await page.locator('.poster-inline-overlay .poster-inline-selection').first().waitFor({state:'attached'});
  const originalRange=await inline.evaluate(el=>[el.selectionStart,el.selectionEnd]);
  const liveSize=page.getByLabel('所选文字字号 px',{exact:true});
  await liveSize.fill('96');
  assert.equal(await input.inputValue(),'96','Size reaches the poster before the number loses focus');
  assert(await inline.count());
  await liveSize.press('Enter');
  assert(await inline.evaluate(el=>el===document.activeElement));
  assert.deepEqual(await inline.evaluate(el=>[el.selectionStart,el.selectionEnd]),originalRange);
  await page.getByLabel('增大所选文字字号',{exact:true}).click();
  assert.equal(await liveSize.inputValue(),'98');
  const slider=page.getByRole('slider',{name:'实时调整文字框字号'});
  await slider.focus();await slider.press('ArrowLeft');
  assert.equal(await liveSize.inputValue(),'97');
  await slider.press('Enter');


  await inline.fill('新的主文案');assert.equal(await page.locator('.poster-tools textarea').inputValue(),'新的主文案');
  await inline.press('Escape');assert.equal(await page.locator('.poster-tools textarea').inputValue(),original);
  const touch=await context.newCDPSession(page);
  try{
   await touch.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
   await target.scrollIntoViewIfNeeded();
   const box=await target.boundingBox();assert(box);
   for(let tap=0;tap<2;tap++){
    await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+box.width/2,y:box.y+box.height/2}]});
    await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   }
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert(await inline.evaluate(el=>el===document.activeElement),'Double tap must retain keyboard focus after compatibility mouse events');
   await page.keyboard.insertText('麦');
   assert((await page.locator('.poster-tools textarea').inputValue()).includes('麦'));
   await page.keyboard.press('Escape');
   assert.equal(await page.locator('.poster-tools textarea').inputValue(),original);
  }finally{await touch.send('Emulation.setTouchEmulationEnabled',{enabled:false});await touch.detach();}

  await page.getByText('字体与精细排版',{exact:true}).click();
  const font=page.getByLabel('海报字体',{exact:true});await font.selectOption('PosterBold');assert.equal(await font.inputValue(),'PosterBold');
  await font.selectOption('');await page.getByText('字体与精细排版',{exact:true}).click();
  await input.fill('80');await input.blur();
 });
 await scenario('oversized current type still generates three new candidates and layout changes retain them; failure preserves handwriting',async()=>{
  const field=await editor('headline');await field.fill('这段手写在过大字号下保持完整且不自动采用生成文案');await page.getByLabel('字号 px',{exact:true}).fill('700');await page.getByLabel('字号 px',{exact:true}).blur();await settled();assert(await page.getByRole('button',{name:'确认海报并备存',exact:true}).isDisabled());await generate();assert.equal(await page.locator('.poster-copy-comparison article').count(),3);assert.match(await field.inputValue(),/这段手写/);await generate();assert.equal(requests.length,2);const previous=await page.locator('.poster-copy-headline').allTextContents();await page.getByLabel('字号 px',{exact:true}).fill('80');await page.getByLabel('字号 px',{exact:true}).blur();await settled();assert.deepEqual(await page.locator('.poster-copy-headline').allTextContents(),previous);mode='fail';await generate();assert.match(await page.locator('.poster-creation .error-box').innerText(),/合成服务/);assert.deepEqual(await page.locator('.poster-copy-headline').allTextContents(),previous);assert.match(await field.inputValue(),/这段手写/);mode='new';await field.fill('第一版备存文案');await editor('taste');await page.locator('.poster-tools textarea').fill('清爽\n麦香');await editor('tagline');await page.locator('.poster-tools textarea').fill('来聊两句');await settled();
 });
 let first,second,draftComparison;
 await scenario('one compact save action preserves price re-write, archives, and a no-export frozen draft',async()=>{
  assert.equal(await page.getByRole('button',{name:'确认并备存',exact:true}).count(),0);await page.locator('.poster-price-details summary').click();await page.getByRole('button',{name:'重新写入杯型与价格',exact:true}).click();await until(()=>page.getByRole('button',{name:'确认海报并备存',exact:true}).isEnabled(),'Save disabled');await page.getByRole('button',{name:'确认海报并备存',exact:true}).click();await until(async()=>{const latest=await api('/api/lifecycle?purchaseId='+purchaseId);first=latest.plans[0].poster;return first?.exportVersion===1;},'Archive v1 did not persist');assert(!first.assets.png);await page.locator('.poster-lifecycle-archives summary').click();await page.getByRole('button',{name:'查看已备存海报 v1',exact:true}).click();await page.getByRole('dialog').getByRole('img').waitFor({timeout:180000});const downloading=page.waitForEvent('download');await page.getByRole('dialog').getByRole('button',{name:'保存原图 v1',exact:true}).click();await(await downloading).saveAs(path.join(evidence,'draft-v1-original.png'));await page.keyboard.press('Escape');
 });
 await scenario('different text exports into v2; latest and history preview/download keep their exact corresponding versions',async()=>{
  const field=await editor('headline');await field.fill('第二版独立手写');await settled();let downloading=page.waitForEvent('download');await page.getByRole('button',{name:'导出并归档 PNG',exact:true}).click();await(await downloading).saveAs(path.join(evidence,'export-v2.png'));await until(async()=>{second=(await api('/api/lifecycle?purchaseId='+purchaseId)).plans[0].poster;return second?.exportVersion===2&&!!second.assets.png;},'Archive v2 did not persist');assert.notEqual(second.archiveId,first.archiveId);await field.fill('未备存的第三版编辑，不应替换原图');await page.getByRole('button',{name:'查看已备存海报 v2',exact:true}).click();await page.getByRole('dialog').getByRole('img').waitFor();downloading=page.waitForEvent('download');await page.getByRole('dialog').getByRole('button',{name:'保存原图 v2',exact:true}).click();await(await downloading).saveAs(path.join(evidence,'archive-v2-original.png'));assert((await readFile(path.join(evidence,'export-v2.png'))).equals(await readFile(path.join(evidence,'archive-v2-original.png'))));await page.screenshot({path:path.join(evidence,'desktop-v2.png'),animations:'disabled'});await page.keyboard.press('Escape');assert.match(await field.inputValue(),/未备存的第三版/);await page.getByRole('button',{name:'查看已备存海报 v1',exact:true}).click();await page.getByRole('dialog').getByRole('img').waitFor();downloading=page.waitForEvent('download');await page.getByRole('dialog').getByRole('button',{name:'保存原图 v1',exact:true}).click();await(await downloading).saveAs(path.join(evidence,'history-v1-original.png'));const before=await sharp(path.join(evidence,'draft-v1-original.png')).ensureAlpha().raw().toBuffer(),after=await sharp(path.join(evidence,'history-v1-original.png')).ensureAlpha().raw().toBuffer();assert.equal(before.length,after.length);let changedChannels=0,maxDelta=0;for(let i=0;i<before.length;i++){const delta=Math.abs(before[i]-after[i]);if(delta)changedChannels++;maxDelta=Math.max(maxDelta,delta);}draftComparison={changedChannels,totalChannels:before.length,maxDelta};assert(maxDelta<=1&&changedChannels<before.length*.0001,'Frozen draft redraw must retain all pixels except sparse 1/255 raster rounding');await page.keyboard.press('Escape');for(const name of ['draft-v1-original.png','archive-v2-original.png']){const bytes=await readFile(path.join(evidence,name));assert.equal(bytes.readUInt32BE(16),2250);assert.equal(bytes.readUInt32BE(20),3855);}assert(!(await readFile(path.join(evidence,'draft-v1-original.png'))).equals(await readFile(path.join(evidence,'archive-v2-original.png'))));
 });
 await scenario('arrival thumbnail opens latest version on desktop/mobile and preserves unsubmitted delivery fields',async()=>{
  await page.goto(base+'/orders?'+new URLSearchParams({purchaseId,receivePurchaseId:purchaseId}));const count=page.getByLabel('本次实际到货桶数',{exact:true});await count.waitFor();await count.fill('1');const batch=page.getByLabel('批次（选填）',{exact:true});await batch.fill('未提交批次-V100');await page.getByRole('button',{name:'查看已备存海报 v2',exact:true}).click();await page.getByRole('dialog').getByRole('img').waitFor();await page.keyboard.press('Escape');assert.equal(await count.inputValue(),'1');assert.equal(await batch.inputValue(),'未提交批次-V100');await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'查看已备存海报 v2',exact:true}).click();await page.getByRole('dialog').getByRole('img').waitFor();const bounds=await page.getByRole('dialog').boundingBox();assert(bounds.x>=0&&bounds.x+bounds.width<=391&&bounds.height<=844);await page.screenshot({path:path.join(evidence,'mobile-arrival-v2.png'),animations:'disabled'});await page.keyboard.press('Escape');assert.equal(await count.inputValue(),'1');assert.equal(await batch.inputValue(),'未提交批次-V100');assert.equal((await api('/api/store')).state.kegs.length,0);
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);result={status:'passed',buildId,cases,syntheticModelRequests:requests.length,providerCalls:0,draftComparison,archives:[first.archiveId,second.archiveId],originalDimensions:{width:2250,height:3855},errors,external};
}catch(error){result={status:'failed',message:error.message,buildId,cases,errors,external};await page?.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});throw error;}
finally{await Promise.race([browser?.close().catch(()=>{}),delay(5000)]);server.kill('SIGTERM');await Promise.race([new Promise(resolve=>server.once('exit',resolve)),delay(5000)]);if(server.exitCode===null)server.kill('SIGKILL');await db.dropDatabase();await client.close();await writeFile(path.join(evidence,'result.json'),JSON.stringify(result,null,2)+'\n',{mode:0o600});console.log('Evidence: '+evidence);}
