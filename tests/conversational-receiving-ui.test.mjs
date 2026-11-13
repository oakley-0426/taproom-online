// Synthetic browser regression for conversational receiving.
// Text tool outputs are intercepted at the fixed official model upstream; the
// production conversation/preview/execution routes and Mongo transactions run.
// Audio capability and ASR are explicitly mocked at the browser boundary.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {spawn, execFile as execFileCallback} from 'node:child_process';
import {createRequire} from 'node:module';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {createWriteStream} from 'node:fs';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {startSyntheticSystemModelHarness, syntheticToolResponse} from './v07-experience-ui.test.mjs';

const require=createRequire(import.meta.url),execFile=promisify(execFileCallback);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const uri=process.env.MONGODB_URI;
assert(uri&&new URL(uri).hostname==='127.0.0.1','explicit synthetic loopback MongoDB required');
const buildId=(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim();
assert(process.env.EXPECTED_BUILD_ID,'pass the frozen receiving-fix EXPECTED_BUILD_ID');
assert.equal(buildId,process.env.EXPECTED_BUILD_ID);
assert.notEqual(buildId,'wMHLrPXbuL_CCY4w7GfRh','old experience build cannot validate this fix');
const outputRoot=path.join(root,'outputs/v0.7-receiving-order-flow');
const evidence=path.resolve(process.env.CONVERSATIONAL_UI_EVIDENCE_DIR||path.join(outputRoot,'run-'+Date.now()));
assert(evidence.startsWith(outputRoot+path.sep),'evidence stays in this task ignored output directory');
await mkdir(evidence,{recursive:true});
const sourceCommit=(await execFile('git',['rev-parse','HEAD'],{cwd:root})).stdout.trim();
const sourceState=(await execFile('git',['status','--porcelain'],{cwd:root})).stdout.trim()?'dirty':'clean';
const testSha256=createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex');
const database='taproom_conversational_ui_'+randomUUID().replaceAll('-','');
const client=await new MongoClient(uri).connect(),db=client.db(database);
const {createIndexes}=await import('../scripts/mongo.mjs');await createIndexes(db);
const hello=await db.admin().command({hello:1});assert(hello.isWritablePrimary&&hello.setName,'actual writable replica set required');
const listener=createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
const base='http://127.0.0.1:'+port;
const harness=await startSyntheticSystemModelHarness({evidenceDirectory:path.join(evidence,'model-harness')});
const log=createWriteStream(path.join(evidence,'server.log'),{mode:0o600});
const server=spawn(process.execPath,['--import',harness.preloadPath,'node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{
  cwd:root,env:{PATH:process.env.PATH||'',MONGODB_URI:uri,MONGODB_DB:database,NEXT_TELEMETRY_DISABLED:'1',APP_DEPLOYMENT_ENV:'test',FEEDBACK_WECOM_ENABLED:'false',...harness.environment,SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'research',TENCENT_TOKENHUB_API_KEY:'synthetic-no-network-marker',TENCENT_RESEARCH_MODEL:'deepseek/deepseek-v4-flash-vision-exp'},stdio:['ignore','pipe','pipe'],
});server.stdout.pipe(log);server.stderr.pipe(log);
const cases=[],screenshots=[],browserErrors=[],externalRequests=[],contexts=[],pages=new Map(),contextStates=new Map(),requestEvidence=[],routeErrors=[],cancelledRoutes=[];
const identities=Object.fromEntries(['owner','other'].map(kind=>[kind,{username:'receiving_'+kind+'_'+randomUUID().slice(0,8),password:randomUUID(),initialPassword:randomUUID()}]));
let browser,owner,currentPage,ownerCookies,otherCookies,purchaseId,beerId,cleanedUp=false;
const draft=page=>page.getByRole('region',{name:'当前需求草稿',exact:true});
const text=page=>page.locator('#assistant-demand');
const submit=page=>page.getByRole('button',{name:'确认文字并预览',exact:true});
const confirm=page=>page.getByRole('button',{name:/^确认收货\s*\d+\s*桶$/});
const delay=milliseconds=>new Promise(resolve=>setTimeout(resolve,milliseconds));
async function until(run,label,milliseconds=20000){const end=Date.now()+milliseconds;let last;while(Date.now()<end){try{if(await run())return;}catch(error){last=error;}await delay(50);}throw Error(label+(last?': '+last.message:''));}
async function scenario(name,run){const started=Date.now();try{await run();assert.deepEqual(routeErrors,[],'unexpected browser route errors');cases.push({name,status:'passed',milliseconds:Date.now()-started});console.log('PASS conversational receiving UI: '+name);}catch(error){cases.push({name,status:'failed',milliseconds:Date.now()-started,error:error.message});throw error;}}
function tool(args){harness.setResponder(()=>({status:200,body:syntheticToolResponse('prepare_receipt',args)}));}
async function api(page,pathname,method='GET',body){return page.evaluate(async({pathname,method,body})=>{
  const key=crypto.randomUUID(),headers={'Content-Type':'application/json','Idempotency-Key':key};
  if(pathname==='/api/system-assistant'&&method!=='GET'){const account=await(await fetch('/api/account')).json();headers['X-System-Assistant-User-Id']=account.user.id;headers['X-System-Assistant-Request-Id']=key;}
  const response=await fetch(pathname,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:response.status,body:await response.json()};
},{pathname,method,body});}
async function command(page,type,payload){const state=await api(page,'/api/store');assert.equal(state.status,200);const result=await api(page,'/api/store','POST',{type,payload,revision:state.body.revision});assert.equal(result.status,200,JSON.stringify(result.body));return result.body;}
async function snapshot(){return Object.fromEntries(await Promise.all(['store_meta','beers','purchases','kegs','tap_sessions','keg_events','idempotency_requests','permission_audit','suppliers'].map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));}
async function login(page,identity,initial=false){currentPage=page;await page.goto('/');await page.getByLabel('账号',{exact:true}).fill(identity.username);await page.getByLabel('密码',{exact:true}).fill(initial?identity.initialPassword:identity.password);await page.getByRole('button',{name:'登录',exact:true}).click();await page.getByRole('navigation',{name:'系统导航',exact:true}).waitFor();}
async function newPage({cookies=ownerCookies,audio=false,width=1440}={}){
  const context=await browser.newContext({baseURL:base,viewport:{width,height:width===390?844:1000},permissions:audio?['microphone']:[]});contexts.push(context);if(cookies)await context.addCookies(cookies);
  const state={me:null,requests:[],asrReply:'直接入库，每桶20升',asrPosts:0,asrFailure:false,deferNext:false,holdNextGet:false,release:null,held:null,pending:new Set(),cancelled:new WeakSet(),closed:false};contextStates.set(context,state);
  async function intercept(route){
    const request=route.request(),url=request.url();if(/^https?:/.test(url)&&!url.startsWith(base+'/')){externalRequests.push(new URL(url).origin);return route.abort('blockedbyclient');}
    if(new URL(url).pathname!=='/api/system-assistant')return route.continue();
    if(request.method()==='GET'){
      const response=await route.fetch();
      try{if(state.holdNextGet){state.holdNextGet=false;await holdResponse(state,request,'status');}const body=await response.json();state.me=body.me;if(audio&&body.capabilities)body.capabilities={...body.capabilities,audio:true};await route.fulfill({response,json:body});}
      finally{await response.dispose();}
      return;
    }
    const body=request.postDataJSON();state.requests.push(body);requestEvidence.push({mode:body.mode,conversationTokenPresent:typeof body.conversationToken==='string',executionTokenPresent:typeof body.token==='string'});
    if(body.mode==='transcribe'){
      assert(audio,'ASR interception is only enabled on the explicit synthetic-audio page');const bytes=Buffer.from(body.audio.data,'base64');assert.equal(body.audio.mimeType,'audio/wav');assert.equal(bytes.toString('ascii',0,4),'RIFF');assert.equal(bytes.readUInt16LE(22),1);assert.equal(bytes.readUInt32LE(24),16000);assert.equal(bytes.readUInt16LE(34),16);state.asrPosts++;
      if(state.asrFailure)return route.fulfill({status:409,json:{message:'模拟账号或权限已变化，请重新核对需求。'}});
      return route.fulfill({status:200,json:{me:state.me,text:state.asrReply,provider:'explicit-synthetic-ASR-response'}});
    }
    if(body.mode==='recognize'&&state.deferNext){
      state.deferNext=false;const response=await route.fetch();let reply;
      try{reply={status:response.status(),headers:response.headers(),body:await response.body()};}finally{await response.dispose();}
      assert.equal(reply.status,200,'the held clarification must be a successful real route response');const clarification=JSON.parse(reply.body.toString('utf8'));assert(clarification.conversation?.token&&!clarification.proposal,'hold a signed clarification, not an error or executable proposal');
      await holdResponse(state,request,'clarification');await route.fulfill(reply);return;
    }
    return route.continue();
  }
  await context.route('**/*',route=>{
    const request=route.request();
    const pending=intercept(route).catch(async error=>{
      if(state.cancelled.has(request)&&/abort|cancel/i.test(request.failure()?.errorText||'')){cancelledRoutes.push({method:request.method(),pathname:new URL(request.url()).pathname,reason:request.failure().errorText});return;}
      routeErrors.push({method:request.method(),pathname:new URL(request.url()).pathname,error:String(error)});
      await route.abort('failed').catch(abortError=>{routeErrors.push({method:request.method(),pathname:new URL(request.url()).pathname,error:String(abortError)});});
    });
    state.pending.add(pending);void pending.finally(()=>{state.pending.delete(pending);if(state.held?.request===request){state.held.resolveDone();state.held=null;state.release=null;}});return pending;
  });
  const page=await context.newPage();pages.set(page,state);page.setDefaultTimeout(20000);page.on('pageerror',error=>browserErrors.push(error.message));page.on('dialog',dialog=>dialog.accept());currentPage=page;
  return page;
}
async function holdResponse(state,request,kind){
  let release,resolveDone;const wait=new Promise(resolve=>{release=resolve;}),done=new Promise(resolve=>{resolveDone=resolve;});
  state.held={request,kind,done,resolveDone};state.release=release;await wait;
}
async function closeContext(context){
  const state=contextStates.get(context);if(state?.closed)return;if(state)state.release?.();
  // Wait for every route callback to finish before context.close disposes its
  // APIResponse objects. A focus/status refresh can still be pending after the
  // visible draft has cleared, so UI assertions alone are not a teardown gate.
  await context.unrouteAll({behavior:'wait'});if(state)await Promise.all([...state.pending]);
  await context.close();if(state)state.closed=true;
}
async function assistant(page){currentPage=page;await page.goto('/tap-control');await text(page).waitFor();}
async function recognize(page,value,args){currentPage=page;tool(args);await text(page).fill(value);const pending=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/system-assistant'&&response.request().method()==='POST'&&response.request().postDataJSON().mode==='recognize');await submit(page).click();const response=await pending;assert.equal(response.status(),200,JSON.stringify(await response.json()));const body=await response.json();if(body.conversation)await draft(page).waitFor();if(body.proposal)await page.getByRole('heading',{name:'核对本次收货',exact:true}).waitFor();return body;}
async function initial(page){await assistant(page);const result=await recognize(page,'收到五桶跳东湖',{beer:'跳东湖',count:5});assert(result.conversation?.token,'ambiguous receiving returns a signed conversation');assert.equal(result.proposal,undefined);assert.match(result.conversation.receipt.beerName,/跳东湖/);assert.equal(result.conversation.receipt.actualCount,5,'five is the explicit human actual count, not an order quantity');return result;}
async function choose(page,choice){const pending=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/system-assistant'&&response.request().method()==='POST'&&response.request().postDataJSON().mode==='continue');await page.locator('[aria-label="补充候选"]').getByRole('button',{name:choice.label,exact:true}).click();const response=await pending;assert.equal(response.status(),200,JSON.stringify(await response.json()));const result=await response.json();if(result.proposal)await page.getByRole('heading',{name:'核对本次收货',exact:true}).waitFor();else await draft(page).waitFor();return result;}
async function newRequest(page){await page.getByRole('button',{name:'开始新需求',exact:true}).click();await until(async()=>await draft(page).count()===0&&await text(page).inputValue()==='','new request clears the whole pending draft');}
async function recordReply(page){await page.locator('#assistant-tab-audio').click();const hold=page.getByTestId('voice-hold-button');await hold.scrollIntoViewIfNeeded();const bounds=await hold.boundingBox();await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);await page.mouse.down();await until(async()=>await page.getByTestId('voice-state').getAttribute('data-state')==='recording','synthetic browser device records PCM');await delay(1050);await page.mouse.up();}
async function execute(page,proposal){assert.equal(proposal.confirmation?.kind,'receipt');assert.equal(await page.getByLabel('已核对实物到店和收货数量，确认收货后计入店内库存',{exact:true}).count(),0,'one final receipt confirmation replaces the old extra checkbox');assert(await confirm(page).isEnabled());const pending=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/system-assistant'&&response.request().method()==='POST'&&response.request().postDataJSON().mode==='execute');await confirm(page).click();const response=await pending;assert.equal(response.status(),200,JSON.stringify(await response.json()));await until(async()=>await draft(page).count()===0&&await text(page).inputValue()==='','successful execution clears the whole draft');return response.json();}
async function capture(page,file,label){currentPage=page;assert.equal((await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim(),buildId);assert(await page.locator('input[type="password"]').evaluateAll(inputs=>inputs.every(input=>!input.value)));await page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});const geometry=await page.evaluate(()=>({documentWidth:document.documentElement.scrollWidth,viewportWidth:innerWidth}));assert(geometry.documentWidth<=geometry.viewportWidth,label+' has no document horizontal overflow');const bytes=await page.screenshot({path:path.join(evidence,file),fullPage:true,animations:'disabled'});screenshots.push({file,label,buildId,viewport:page.viewportSize(),...geometry,sha256:createHash('sha256').update(bytes).digest('hex'),nativeScreenshot:true,imageEdits:false});}

try{
  await until(async()=>{if(server.exitCode!==null)throw Error('Next process exited');try{return(await fetch(base+'/api/auth')).status===200;}catch{return false;}},'production app ready',30000);
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  await scenario('synthetic owner and multiple matching five-keg purchases use the existing complete system and beer master',async()=>{
    owner=await newPage({cookies:null});await owner.goto('/');await owner.getByLabel('账号',{exact:true}).fill(identities.owner.username);await owner.getByLabel('密码',{exact:true}).fill(identities.owner.password);await owner.getByRole('button',{name:'创建管理员并开始测试',exact:true}).click();await owner.getByRole('navigation',{name:'系统导航',exact:true}).waitFor();ownerCookies=await owner.context().cookies();
    const state=(await api(owner,'/api/store')).body;const beer=state.state.beers.find(item=>item.name==='跳东湖');assert(beer);beerId=beer.id;
    const supplierId='synthetic-receiving-supplier';await db.collection('suppliers').insertOne({_id:supplierId,business_id:supplierId,name:'合成会话收货供应商',beerIds:[beerId],status:'active',version:1,settlementTerms:'monthly'});
    await command(owner,'purchaseCreate',{beerId,supplierId,supplierVersion:1,count:5,liters:20,logistics:'transit',settlementTerms:'monthly',defaultSettlementTerms:'monthly',paymentStatus:'unpaid'});const purchase=await db.collection('purchases').findOne({beerId});assert(purchase);purchaseId=purchase._id;
    for(let index=0;index<2;index++)await command(owner,'purchaseCreate',{beerId,supplierId,supplierVersion:1,count:5,liters:20,logistics:'transit',settlementTerms:'monthly',defaultSettlementTerms:'monthly',paymentStatus:'unpaid'});
    const created=await api(owner,'/api/team','POST',{name:'合成收货另一账号',username:identities.other.username,password:identities.other.initialPassword,templateId:'staff',allow:['inventory.view','inventory.receive','beer.view','purchase.view','purchase.receive','model.call'],deny:[]});assert.equal(created.status,200);
    const other=await newPage({cookies:null});await login(other,identities.other,true);await other.waitForURL('**/account');assert.equal((await api(other,'/api/account','PATCH',{currentPassword:identities.other.initialPassword,newPassword:identities.other.password})).status,200);await login(other,identities.other);otherCookies=await other.context().cookies();await closeContext(other.context());
    assert.equal(await db.collection('kegs').countDocuments(),0);await owner.goto('/');await capture(owner,'01-complete-system-before-receipt.png','完整系统与已有酒款，采购仍在店外');
    await owner.goto('/pricing');await owner.getByLabel('进货价格（元）',{exact:true}).waitFor();await capture(owner,'08-pricing-first-screen.png','同一完整系统酒价首屏保持原有先价后杯流程');
    await owner.goto('/?view=stock');await owner.getByRole('heading',{name:'冷库库存',exact:true}).waitFor();await capture(owner,'09-procurement-before-receiving.png','店外五桶采购与店内零桶，付款物流独立');
  });
  await scenario('five-keg draft asks an actual order question and selecting direct independently asks real capacity without using candidate text',async()=>{
    const page=await newPage(),before=await snapshot(),result=await initial(page),state=pages.get(page);assert.deepEqual(await snapshot(),before);
    const questions=result.conversation.questions.join(' ');assert.match(questions,/选择|订购单|采购/);assert.equal(await confirm(page).count(),0);assert.equal(result.conversation.receipt.liters,undefined);
    const choice=result.conversation.choices?.find(item=>/直接入库/.test(item.label));assert(choice);const count=state.requests.length,calls=harness.requests.length,continued=await choose(page,choice);assert.equal(state.requests.length,count+1,'candidate immediately sends one explicit continuation');assert.equal(state.requests.at(-1).mode,'continue');assert.equal(harness.requests.length,calls,'choice continuation does not call the model');assert.equal(continued.proposal,undefined);assert.equal(continued.conversation.receipt.actualCount,5);assert.equal(continued.conversation.receipt.liters,undefined);assert(continued.conversation.receipt.missingFields.includes('liters'));assert.match(continued.conversation.questions.join(' '),/每桶多少升|容量/);assert.equal(await page.getByLabel('每桶容量（升）',{exact:true}).inputValue(),'');assert.deepEqual(await snapshot(),before);await capture(page,'02-five-keg-clarification-desktop.png','真实选择直接入库后独立追问容量，候选20L不当成已回答');await closeContext(page.context());
  });
  await scenario('text and input-mode continuation retain the signed draft and cancelling a five-by-twenty direct preview writes nothing',async()=>{
    const page=await newPage(),before=await snapshot(),first=await initial(page);for(const mode of ['audio','image','text'])await page.locator('#assistant-tab-'+mode).click();assert.match(await draft(page).innerText(),/跳东湖/);assert.equal(await page.getByLabel('实际到店桶数',{exact:true}).inputValue(),'5');
    const result=await recognize(page,'直接入库，每桶20升',{source:'direct',liters:20}),request=pages.get(page).requests.filter(item=>item.mode==='recognize').at(-1);assert(request.conversationToken===first.conversation.token,'reply carries the existing sealed draft token');assert.equal(result.proposal?.command.type,'receive');assert.equal(result.proposal.command.payload.beerId,beerId);assert.equal(result.proposal.command.payload.count,5);assert.equal(result.proposal.command.payload.liters,20);assert(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(result.proposal.token),'real route returns a sealed proposal');assert.deepEqual(await snapshot(),before);await capture(page,'03-direct-five-by-twenty-signed-preview.png','文字补充保留五桶，真实签名预览尚未执行');
    await page.getByRole('button',{name:'取消预览',exact:true}).click();await until(async()=>await draft(page).count()===0&&await confirm(page).count()===0,'cancel clears proposal and conversation');assert.deepEqual(await snapshot(),before);await closeContext(page.context());
  });
  await scenario('a subsequent synthetic recording preserves the draft and only explicit signed confirmation receives five existing-master kegs once',async()=>{
    const page=await newPage({audio:true}),first=await initial(page),before=await snapshot(),state=pages.get(page);await recordReply(page);await until(async()=>await text(page).inputValue()===state.asrReply,'synthetic ASR fills only the editable reply');assert.equal(state.asrPosts,1);assert.equal(state.requests.filter(item=>item.mode==='recognize').length,1);assert.equal(await page.getByLabel('实际到店桶数',{exact:true}).inputValue(),'5');assert.deepEqual(await snapshot(),before);await capture(page,'04-recorded-followup-editable.png','模拟ASR补充先核对文字，原五桶草稿保留');
    const result=await recognize(page,state.asrReply,{source:'direct',liters:20});assert(state.requests.filter(item=>item.mode==='recognize').at(-1).conversationToken===first.conversation.token,'recorded reply carries the existing sealed draft token');assert.equal(result.proposal.command.payload.count,5);assert.deepEqual(await snapshot(),before);
    const signature=result.proposal.token.split('.')[1],tampered=result.proposal.token.slice(0,-43)+(signature[0]==='A'?'B':'A')+signature.slice(1);assert.equal((await api(page,'/api/system-assistant','POST',{mode:'execute',token:tampered,confirmed:true})).status,409);assert.deepEqual(await snapshot(),before);
    await execute(page,result.proposal);assert.equal(await db.collection('kegs').countDocuments({beerId}),5);assert.equal(await db.collection('beers').countDocuments(),before.beers.length);assert.deepEqual(await db.collection('purchases').find().sort({_id:1}).toArray(),before.purchases);const committed=await snapshot();assert.equal(committed.store_meta[0].revision,before.store_meta[0].revision+1);
    const replays=await Promise.all([api(page,'/api/system-assistant','POST',{mode:'execute',token:result.proposal.token,confirmed:true}),api(page,'/api/system-assistant','POST',{mode:'execute',token:result.proposal.token,confirmed:true})]);assert(replays.every(item=>item.status===200));assert.deepEqual(await snapshot(),committed);await page.goto('/?view=stock');await page.getByRole('heading',{name:'冷库库存',exact:true}).waitFor();await capture(page,'05-complete-system-five-kegs-received.png','真实原库存新增五个同库酒款桶号，采购记录保持独立');await closeContext(page.context());
  });
  await scenario('an ambiguous purchase reply keeps five kegs and explicit candidate confirmation alone can preview and receive the matching purchase',async()=>{
    const page=await newPage(),before=await snapshot();await initial(page);const ambiguous=await recognize(page,'是这笔采购',{source:'purchase',purchase:purchaseId});assert(ambiguous.conversation);assert.equal(ambiguous.conversation.receipt.actualCount,5);assert.match(ambiguous.conversation.receipt.beerName,/跳东湖/);assert.equal(ambiguous.proposal,undefined);assert.deepEqual(await snapshot(),before);
    const choice=ambiguous.conversation.choices?.find(item=>item.label.includes(purchaseId));assert(choice);const count=pages.get(page).requests.length,calls=harness.requests.length,result=await choose(page,choice);assert.equal(pages.get(page).requests.length,count+1);assert.equal(harness.requests.length,calls);assert.equal(result.proposal?.command.type,'purchaseReceive');assert.equal(result.proposal.command.payload.purchaseId,purchaseId);assert.equal(result.proposal.command.payload.count,5);assert.deepEqual(await snapshot(),before);await capture(page,'06-existing-purchase-signed-preview.png','明确点选该笔五桶采购即生成真实签名预览，无重复submit');
    await execute(page,result.proposal);const purchase=await db.collection('purchases').findOne({_id:purchaseId});assert.equal(purchase.logistics,'arrived');assert.equal(purchase.paymentStatus,'unpaid');assert.equal(purchase.receiptIds.length,5);assert.equal(await db.collection('kegs').countDocuments({beerId}),before.kegs.filter(item=>item.beerId===beerId).length+5);await page.goto('/?view=stock');await page.getByRole('heading',{name:'冷库库存',exact:true}).waitFor();await capture(page,'10-procurement-and-inventory-after-confirmation.png','明确采购收货后新增五桶，采购已到店而付款仍未付');await closeContext(page.context());
  });
  await scenario('starting a new request discards the pending quantity and token without automatically submitting anything',async()=>{
    const page=await newPage(),before=await snapshot();await initial(page);const count=pages.get(page).requests.length;await newRequest(page);assert.equal(pages.get(page).requests.length,count);assert.deepEqual(await snapshot(),before);const result=await recognize(page,'每桶20升',{liters:20});assert.equal(typeof pages.get(page).requests.filter(item=>item.mode==='recognize').at(-1).conversationToken,'undefined');assert.equal(result.proposal,undefined);assert.deepEqual(await snapshot(),before);await closeContext(page.context());
  });
  await scenario('an actual account-session change clears the pending draft and rejects the prior actor conversation before any model call',async()=>{
    const page=await newPage(),first=await initial(page),before=await snapshot();await page.context().clearCookies();await page.context().addCookies(otherCookies);await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await until(async()=>await draft(page).count()===0&&await text(page).inputValue()==='','account change invalidates the UI draft');const calls=harness.requests.length;const response=await api(page,'/api/system-assistant','POST',{mode:'recognize',text:'直接入库，每桶20升',conversationToken:first.conversation.token});assert.equal(response.status,409);assert.equal(harness.requests.length,calls);assert.deepEqual(await snapshot(),before);await closeContext(page.context());
  });
  await scenario('an actual independent revision change invalidates the pending draft and stale-token continuation writes nothing',async()=>{
    const page=await newPage(),first=await initial(page);await command(owner,'receive',{beerId:'fixed-normal',count:1,liters:20,produced:'',expires:'',arrived:'',batch:''});const afterOtherWrite=await snapshot();await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await until(async()=>await draft(page).count()===0&&await text(page).inputValue()==='','revision update invalidates the UI draft');const calls=harness.requests.length;const response=await api(page,'/api/system-assistant','POST',{mode:'recognize',text:'直接入库，每桶20升',conversationToken:first.conversation.token});assert.equal(response.status,409);assert.equal(harness.requests.length,calls);assert.deepEqual(await snapshot(),afterOtherWrite);await closeContext(page.context());
  });
  await scenario('an explicitly mocked ASR account-conflict response clears the draft and subsequent text cannot reuse its token',async()=>{
    const page=await newPage({audio:true}),before=await snapshot();await initial(page);const state=pages.get(page);state.asrFailure=true;await recordReply(page);await until(async()=>await draft(page).count()===0&&await text(page).inputValue()==='','ASR 409 clears conversation and text');await until(async()=>!await submit(page).isDisabled()||await page.getByTestId('voice-state').getAttribute('data-state')!=='transcribing','media request releases busy');await page.getByRole('alert').filter({hasText:'模拟账号或权限已变化，请重新核对需求。'}).waitFor();
    await recognize(page,'每桶20升',{liters:20});assert.equal(typeof state.requests.filter(item=>item.mode==='recognize').at(-1).conversationToken,'undefined');assert.deepEqual(await snapshot(),before);await closeContext(page.context());
  });
  await scenario('starting over during a held real clarification response ignores late draft resurrection and has zero business effects',async()=>{
    const page=await newPage(),before=await snapshot();await assistant(page);const state=pages.get(page);state.deferNext=true;tool({beer:'跳东湖',count:5});await text(page).fill('收到五桶跳东湖');await submit(page).click();await until(()=>state.held?.kind==='clarification','real clarification is held at the explicit UI test boundary');const held=state.held;state.cancelled.add(held.request);const aborted=page.waitForEvent('requestfailed',request=>request===held.request);await newRequest(page);state.release();assert.match((await aborted).failure().errorText,/abort|cancel/i);await held.done;await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(await draft(page).count(),0);assert.equal(await text(page).inputValue(),'');assert.equal(await confirm(page).count(),0);assert.deepEqual(await snapshot(),before);await closeContext(page.context());
  });
  await scenario('closing an assistant context drains an in-flight status interception before disposing its response',async()=>{
    const page=await newPage(),before=await snapshot();await initial(page);const state=pages.get(page);state.holdNextGet=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await until(()=>state.held?.kind==='status','focus refresh has a real status response awaiting JSON parsing');const held=state.held;await closeContext(page.context());await held.done;assert.equal(state.pending.size,0);assert(state.closed);assert.deepEqual(routeErrors,[]);assert.deepEqual(await snapshot(),before);
  });
  await scenario('390px complete-system assistant keeps the five-keg draft readable and cancel remains zero-write',async()=>{
    const page=await newPage({width:390}),before=await snapshot();await initial(page);const nav=page.getByRole('navigation',{name:'系统导航',exact:true});assert.match((await nav.locator('a,button').first().innerText()).replace(/\s/g,''),/^语音助手/);await capture(page,'07-five-keg-conversation-390.png','390px完整系统内的五桶追问与显式新需求');await newRequest(page);assert.deepEqual(await snapshot(),before);await closeContext(page.context());
  });
  assert.deepEqual(browserErrors,[]);assert.deepEqual(externalRequests,[]);assert.deepEqual(harness.errors,[]);assert.deepEqual(routeErrors,[]);
}catch(error){process.exitCode=1;console.error(error.stack);if(currentPage&&!currentPage.isClosed()){await currentPage.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});await writeFile(path.join(evidence,'failure-aria.txt'),await currentPage.locator('body').ariaSnapshot().catch(()=>'Unavailable'));}}
finally{
  const chromiumVersion=browser?.version();for(const state of pages.values())state.release?.();for(const context of contexts)await closeContext(context).catch(error=>{routeErrors.push({phase:'context-cleanup',error:String(error)});});if(routeErrors.length){process.exitCode=1;console.error('Unexpected browser route errors: '+JSON.stringify(routeErrors));}await browser?.close();server.kill('SIGTERM');await new Promise(resolve=>{if(server.exitCode!==null)resolve();else{server.once('exit',resolve);setTimeout(()=>{server.kill('SIGKILL');resolve();},5000).unref();}});log.end();await harness.close();assert(/^taproom_conversational_ui_[a-f0-9]{32}$/.test(database));await db.dropDatabase();cleanedUp=true;await client.close();
  const result={schema:'taproom-conversational-receiving-ui-v1',createdAt:new Date().toISOString(),sourceCommit,sourceState,buildId,testSha256,chromium:chromiumVersion,cases,screenshots,requests:requestEvidence,syntheticModelRequests:harness.requests.length,browserErrors,externalRequests,routeErrors,cancelledRoutes,cleanedUp,limitations:['Only synthetic records in an independently created MongoDB replica-set database; no operating data.','Official model requests are intercepted before external fetch by an explicit test-process preload; model outputs are synthetic. Production conversation validation, signatures, permissions and business transactions run.','The audio capability and ASR response are explicitly mocked in the browser; actual Chromium synthetic-device PCM WAV capture is checked. No real Tencent, paid call, physical microphone, Safari or iPhone acceptance.','Held-response cancellation is an explicit UI-boundary delay of a real read-only clarification response, not a claim that a real provider upload was prevented.']};await writeFile(path.join(evidence,'results.json'),JSON.stringify(result,null,2)+'\n');console.log(`Conversational receiving UI: ${cases.filter(item=>item.status==='passed').length} passed, ${cases.filter(item=>item.status==='failed').length} failed; ${screenshots.length} native screenshots; synthetic database cleaned up ${cleanedUp}. Evidence: ${path.relative(root,evidence)}`);
}
