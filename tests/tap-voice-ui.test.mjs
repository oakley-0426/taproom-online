// Production Next.js + Chromium + a fresh official MongoDB replica-set database.
// Real Web Audio PCM capture and synthetic devices. ASR is an explicitly
// simulated local response; permission/lifecycle signals are isolated simulations.
// Build first. No credentials, physical microphone or external model calls.
import assert from 'node:assert/strict';
import {randomUUID, createHash} from 'node:crypto';
import {spawn, execFile as execFileCallback} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MongoClient} from 'mongodb';
import sharp from 'sharp';
import {startSyntheticSystemModelHarness,syntheticToolResponse} from './v07-experience-ui.test.mjs';

const require = createRequire(import.meta.url), execFile = promisify(execFileCallback);
const modulePath = process.env.PLAYWRIGHT_MODULE || 'playwright';
const {chromium} = require(modulePath);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uri = process.env.MONGODB_URI;
assert(uri && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(uri).hostname), 'voice UI tests require loopback MongoDB');
const database = 'taproom_voice_ui_' + randomUUID().replaceAll('-', '');
const evidence = path.resolve(process.env.TAP_VOICE_UI_EVIDENCE_DIR || '/tmp/' + database);
await mkdir(evidence, {recursive: true, mode: 0o700});
const sourceCommit = (await execFile('git', ['rev-parse', 'HEAD'], {cwd: root})).stdout.trim();
const sourceState = (await execFile('git', ['status', '--porcelain'], {cwd: root})).stdout.trim() ? 'dirty' : 'clean';
const testSha256 = createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex');
const buildId = (await readFile(path.join(root, '.next/BUILD_ID'), 'utf8')).trim();
if (process.env.EXPECTED_BUILD_ID) assert.equal(buildId, process.env.EXPECTED_BUILD_ID);
if (process.env.EXPECTED_SOURCE_COMMIT) assert.equal(sourceCommit, process.env.EXPECTED_SOURCE_COMMIT);
const client = await new MongoClient(uri).connect(), db = client.db(database);
const {createIndexes} = await import('../scripts/mongo.mjs'); await createIndexes(db);
const hello = await db.admin().command({hello: 1}); assert(hello.isWritablePrimary && hello.setName, 'writable replica set required');
const listener = createServer(); await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port; await new Promise(resolve => listener.close(resolve));
const base = 'http://127.0.0.1:' + port;
const serverLog = createWriteStream(path.join(evidence, 'server.log'), {mode: 0o600});
const harness=await startSyntheticSystemModelHarness({evidenceDirectory:path.join(evidence,'model-harness'),responder:record=>{
 const input=record.body.messages.at(-1)?.content;const text=typeof input==='string'?input:'';const tap=Number(text.match(/([1-9]|1[0-9]|20)\s*号/)?.[1]||1);
 return {status:200,body:syntheticToolResponse('mount_keg',{target:'K-000001',tap})};
}});
const server = spawn(process.execPath, ['--import',harness.preloadPath,'node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: root, env: {PATH: process.env.PATH || '', MONGODB_URI: uri, MONGODB_DB: database, NEXT_TELEMETRY_DISABLED: '1',...harness.environment,SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'research',TENCENT_TOKENHUB_API_KEY:'synthetic-no-network-marker',TENCENT_RESEARCH_MODEL:'deepseek/deepseek-v4-flash-vision-exp'}, stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.pipe(serverLog); server.stderr.pipe(serverLog);
const cases=[],errors=[],routeErrors=[],requests=[],externalRequests=[],screenshots=[],contexts=[],pages=new Map();
const imagePng=await sharp({create:{width:240,height:160,channels:4,background:'#29574d'}}).png().toBuffer();
const scenarioFilter=process.env.TAP_VOICE_UI_CASE_FILTER||'';
const username='voice_owner_'+randomUUID().slice(0,8),password=randomUUID();let browser,currentPage,cookies;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const hold=page=>page.getByTestId('voice-hold-button');
const phase=page=>page.getByTestId('voice-state').getAttribute('data-state');
async function until(run,message,ms=15000){const end=Date.now()+ms;while(Date.now()<end){if(routeErrors.length)throw Error('Browser route assertion: '+routeErrors[0]);if(await run())return;await delay(40);}throw Error(message);}
async function scenario(name,run){if(scenarioFilter&&!name.startsWith('initialize ')&&!name.includes(scenarioFilter))return;const start=Date.now();try{await run();assert.deepEqual(routeErrors,[],'browser route assertions');cases.push({name,status:'passed',milliseconds:Date.now()-start});console.log('PASS V0.7 voice UI: '+name);}catch(error){cases.push({name,status:'failed',error:error.message});throw error;}}
function syntheticMedia(){
 const native=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
 const stats=window.__voiceHarness={mode:'device',calls:0,streams:[],pending:[]};
 const save=stream=>{stats.streams.push(stream);return stream;};
 navigator.mediaDevices.getUserMedia=async constraints=>{stats.calls++;if(stats.mode==='deny')throw new DOMException('Simulated denial','NotAllowedError');if(stats.mode==='deferred')return new Promise(resolve=>stats.pending.push(resolve));return save(await native(constraints));};
 stats.grant=async()=>{const resolve=stats.pending.shift();if(!resolve)throw Error('No pending permission');resolve(save(await native({audio:true})));};
}
function inspectWav(audio){
 assert.equal(audio.mimeType,'audio/wav');const bytes=Buffer.from(audio.data,'base64');assert.equal(bytes.toString('ascii',0,4),'RIFF');assert.equal(bytes.toString('ascii',8,12),'WAVE');assert.equal(bytes.readUInt32LE(4),bytes.length-8);assert.equal(bytes.readUInt16LE(20),1);assert.equal(bytes.readUInt16LE(22),1);assert.equal(bytes.readUInt32LE(24),16000);assert.equal(bytes.readUInt16LE(34),16);assert.equal(bytes.readUInt32LE(40),bytes.length-44);assert(Math.abs((bytes.length-44)/32-audio.durationMs)<1e-6,'WAV duration matches the exact PCM frame count within floating-point rounding');assert(audio.durationMs>0&&audio.durationMs<=60000);return {bytes:bytes.length,durationMs:audio.durationMs,sampleRate:16000,channels:1,bits:16};
}
async function api(page,pathname,method='GET',body){return page.evaluate(async({pathname,method,body})=>{const response=await fetch(pathname,{method,headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,body:await response.json()};},{pathname,method,body});}
async function snapshot(){return Object.fromEntries(await Promise.all(['store_meta','beers','kegs','tap_sessions','keg_events','idempotency_requests','permission_audit'].map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));}
async function pageFor({width=1440,touch=false,available=true,fallback=false}={}){
 const context=await browser.newContext({baseURL:base,viewport:{width,height:1000},hasTouch:touch,isMobile:touch,permissions:['microphone']});contexts.push(context);await context.addCookies(cookies);await context.addInitScript(syntheticMedia);if(fallback)await context.addInitScript(()=>Object.defineProperty(window,'AudioWorkletNode',{configurable:true,value:undefined}));
 const state={available,mode:'success',imageMode:'success',pending:[],posts:0,me:null};
 await context.route('**/*',async route=>{
  try{
  const request=route.request();if(/^https?:/.test(request.url())&&!request.url().startsWith(base+'/')){externalRequests.push(new URL(request.url()).origin);return await route.abort();}
  if(request.url()!==base+'/api/system-assistant')return await route.continue();
  if(request.method()==='GET'){const response=await route.fetch(),data=await response.json();state.me=data.me;if(data.capabilities)data.capabilities={...data.capabilities,audio:available,image:available};return await route.fulfill({response,json:data});}
  const body=request.postDataJSON();requests.push({mode:body.mode,...(body.mode==='transcribe'?{wav:inspectWav(body.audio)}:{})});
  if(body.mode==='image'){
   assert.equal(request.headers()['x-system-assistant-media'],'image');assert.equal(body.image.mimeType,'image/png');assert.equal(Buffer.from(body.image.data,'base64').subarray(0,8).toString('hex'),'89504e470d0a1a0a');
   if(state.imageMode==='deferred')await new Promise(resolve=>state.pending.push(resolve));
   try{return await route.fulfill({status:200,json:{me:state.me,text:'把 K-000001 上枪到 3 号酒头',questions:[],reviewSource:'structured_candidate',provider:'explicit-synthetic-visible-image-text',proposal:{token:'untrusted-media-proposal-must-be-ignored'}}});}catch(error){if(!/closed|abort|disposed/i.test(String(error)))throw error;return;}
  }
  if(body.mode!=='transcribe')return await route.continue();
  state.posts++;assert.equal(request.headers()['x-system-assistant-media'],'audio');assert.match(request.headers()['x-system-assistant-request-id'],/^[0-9a-f-]{36}$/);
  const me=state.me;
  if(state.mode==='deferred')await new Promise(resolve=>state.pending.push(resolve));
  try{if(state.mode==='fail')return await route.fulfill({status:503,json:{message:'模拟转写服务超时，请重试。'}});return await route.fulfill({status:200,json:{me,text:'把 K-000001 上枪到 1 号酒头',provider:'explicit-synthetic-ASR-response'}});}catch(error){if(!/closed|abort|disposed/i.test(String(error)))throw error;}
  }catch(error){if(error.code==='ERR_ASSERTION'||!/closed|abort|disposed/i.test(String(error)))routeErrors.push(error.message);await route.abort('failed').catch(()=>{});}
 });
 const page=await context.newPage();currentPage=page;pages.set(page,state);page.on('pageerror',error=>errors.push(error.message));await page.goto('/tap-control');await page.locator('#assistant-demand').waitFor();await page.locator('#assistant-tab-audio').click();if(available)await hold(page).waitFor();else await page.getByRole('button',{name:'改用文字',exact:true}).waitFor();return page;
}
async function released(page){await until(()=>page.evaluate(()=>window.__voiceHarness.streams.every(stream=>stream.getTracks().every(track=>track.readyState==='ended'))),'all acquired tracks stop');}
async function press(page){await hold(page).scrollIntoViewIfNeeded();const box=await hold(page).boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await until(async()=>await phase(page)==='recording','actual Web Audio starts');return box;}
async function finish(page){await delay(1050);await page.mouse.up();await released(page);}
async function capture(page,file){await page.evaluate(()=>document.fonts.ready);if(!await page.getByTestId('voice-state').count()||!['recording','cancel-armed'].includes(await phase(page))){await page.evaluate(()=>window.scrollTo(0,0));await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));}await page.screenshot({path:path.join(evidence,file),fullPage:true});screenshots.push(file);}
try{
 await until(async()=>{try{return (await fetch(base+'/api/auth')).ok;}catch{return false;}},'production application starts',30000);
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 await scenario('initialize a synthetic owner and two kegs in a disposable replica-set database',async()=>{
  const context=await browser.newContext({baseURL:base});contexts.push(context);const page=await context.newPage();currentPage=page;await page.goto('/');await page.getByLabel('登录账号',{exact:true}).fill(username);await page.getByLabel('登录密码',{exact:true}).fill(password);await page.getByRole('button',{name:'创建管理员并继续',exact:true}).click();await page.getByRole('button',{name:'刷新数据',exact:true}).waitFor();cookies=await context.cookies();let state=await api(page,'/api/store');const day=state.body.state.businessDay;state=await api(page,'/api/store','POST',{type:'receive',revision:state.body.revision,payload:{beerId:'fixed-normal',slot:'A1',count:2,produced:day,arrived:day,expires:'2099-01-01',liters:20}});assert.equal(state.status,200,JSON.stringify(state.body));
 });
 await scenario('hold release produces canonical WAV and a real signed preview without executing; edited text requires a new preview',async()=>{
  const page=await pageFor(),before=await snapshot(),posts=requests.length;await press(page);await finish(page);await until(async()=>await phase(page)==='transcribed','transcription fills text');assert.equal(pages.get(page).posts,1);await page.getByRole('heading',{name:'核对本次操作',exact:true}).waitFor();assert.equal(await page.locator('#assistant-demand').inputValue(),'把 K-000001 上枪到 1 号酒头');assert.equal(await page.locator('audio').count(),0);assert.equal(await page.getByText(/实际格式|PCM16|WebM/).count(),0);assert.equal(requests.slice(posts).filter(item=>item.mode==='recognize').length,1);assert.equal(requests.slice(posts).filter(item=>item.mode==='execute').length,0);assert(await page.getByRole('button',{name:'确认执行',exact:true}).isDisabled());assert.deepEqual(await snapshot(),before);
  await page.locator('#assistant-demand').fill('把 K-000001 上枪到 2 号酒头');assert.equal(await page.getByRole('heading',{name:'核对本次操作',exact:true}).count(),0,'editing clears the old signed preview');await capture(page,'voice-editable-confirmation-desktop.png');await page.locator('.tc-text-form-audio button[type="submit"]').click();await page.getByRole('heading',{name:'核对本次操作',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'确认执行',exact:true}).isDisabled(),true);assert.equal(requests.slice(posts).filter(item=>item.mode==='execute').length,0);assert.deepEqual(await snapshot(),before);await capture(page,'voice-real-signed-preview.png');await page.context().close();
 });
 await scenario('upward cancel, pointercancel and Escape while recording produce zero audio POSTs',async()=>{
  for(const reason of ['up','pointercancel','escape']){const page=await pageFor(),posts=requests.length;const box=await press(page);await delay(900);if(reason==='up'){await page.mouse.move(box.x+box.width/2,box.y-90);await until(async()=>await phase(page)==='cancel-armed','swipe arms cancel');await capture(page,'voice-swipe-cancel.png');await page.mouse.up();}else if(reason==='pointercancel'){await hold(page).dispatchEvent('pointercancel',{pointerId:1,isPrimary:true});await page.mouse.up();}else{await page.keyboard.press('Escape');await page.mouse.up();}await released(page);await delay(100);assert.equal(requests.length,posts);assert.equal(await phase(page),'idle');await page.context().close();}
 });
 await scenario('first permission grant arriving after release stops the late microphone without capture or upload',async()=>{
  const page=await pageFor(),posts=requests.length;await page.evaluate(()=>window.__voiceHarness.mode='deferred');await hold(page).scrollIntoViewIfNeeded();const box=await hold(page).boundingBox();await page.mouse.move(box.x+20,box.y+20);await page.mouse.down();await until(async()=>await phase(page)==='requesting','permission is pending');await page.mouse.up();await page.evaluate(()=>window.__voiceHarness.grant());await released(page);assert.equal(await phase(page),'idle');assert.equal(requests.length,posts);await page.context().close();
 });
 await scenario('permission denial and a short tap offer text fallback and never upload',async()=>{
  const page=await pageFor(),posts=requests.length;await page.evaluate(()=>window.__voiceHarness.mode='deny');await page.getByRole('button',{name:'点击开始说话',exact:true}).click();await until(async()=>await phase(page)==='error','permission denied');await page.getByRole('alert').filter({hasText:'权限未获允许'}).waitFor();await page.evaluate(()=>window.__voiceHarness.mode='device');await press(page);await page.mouse.up();await until(async()=>await phase(page)==='error','short recording rejected');assert.equal(requests.length,posts);await released(page);await page.context().close();
 });
 await scenario('keyboard hold and click alternatives capture one attempt each, with no duplicate upload on key repeat or double stop',async()=>{
  const page=await pageFor();await hold(page).focus();await page.keyboard.down('Space');await until(async()=>await phase(page)==='recording','keyboard starts');await page.keyboard.down('Space');await delay(1000);await page.getByRole('button',{name:'停止录音',exact:true}).click();await page.keyboard.up('Space');await until(async()=>await phase(page)==='transcribed','mixed keyboard/mouse finishes');assert.equal(await page.evaluate(()=>window.__voiceHarness.calls),1);assert.equal(pages.get(page).posts,1);
  await page.getByRole('button',{name:'点击开始说话',exact:true}).click();await until(async()=>await phase(page)==='recording','click starts');await delay(1000);await page.getByRole('button',{name:'停止录音',exact:true}).dblclick();await until(async()=>await phase(page)==='transcribed','click stops');assert.equal(pages.get(page).posts,2);await page.context().close();
 });
 await scenario('a delayed simulated ASR response cannot overwrite text after input mode changes or cancellation',async()=>{
  const page=await pageFor(),state=pages.get(page);state.mode='deferred';await press(page);await finish(page);await until(()=>state.pending.length===1,'ASR response held');await page.getByRole('button',{name:'取消本次语音',exact:true}).click();state.pending.shift()();await delay(150);assert.equal(await page.locator('#assistant-demand').inputValue(),'');assert.equal(await page.getByRole('button',{name:'确认执行'}).count(),0);
  await press(page);await finish(page);await until(()=>state.pending.length===1,'second ASR response held');await page.locator('#assistant-tab-text').click();await page.locator('#assistant-demand').fill('保留人工编辑文字');state.pending.shift()();await delay(150);assert.equal(await page.locator('#assistant-demand').inputValue(),'保留人工编辑文字');await page.context().close();
 });
 await scenario('background interruption cancels capture before upload and invalidates delayed transcription results',async()=>{
  const page=await pageFor(),state=pages.get(page),posts=requests.length;await press(page);await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});await page.mouse.up();await released(page);assert.equal(requests.length,posts);await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});await hold(page).waitFor();state.mode='deferred';await press(page);await finish(page);await until(()=>state.pending.length===1,'held transcription');await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});state.pending.shift()();await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});await page.locator('#assistant-demand').waitFor();assert.equal(await page.locator('#assistant-demand').inputValue(),'');await page.context().close();
 });
 await scenario('a simulated provider failure can retry once using the same local WAV and a fresh request ID',async()=>{
  const page=await pageFor(),state=pages.get(page);state.mode='fail';await press(page);await finish(page);await page.getByRole('button',{name:'重试转写',exact:true}).waitFor();assert.equal(state.posts,1);const playback=page.getByLabel('回听本次录音',{exact:true});await playback.waitFor();assert.match(await playback.getAttribute('src'),/^blob:/);state.mode='success';await page.getByRole('button',{name:'重试转写',exact:true}).dblclick();await until(async()=>await phase(page)==='transcribed','one retry succeeds');assert.equal(state.posts,2);assert.equal(await page.locator('audio').count(),0);await page.context().close();
 });
 await scenario('a failed transcription can be heard locally and replaced by a new recording',async()=>{
  const page=await pageFor({width:390,touch:true}),state=pages.get(page);state.mode='fail';await press(page);await finish(page);const playback=page.getByLabel('回听本次录音',{exact:true});await playback.waitFor();const oldUrl=await playback.getAttribute('src');assert.equal(state.posts,1);await capture(page,'voice-mobile-failed-transcription-playback.png');state.mode='success';await page.getByRole('button',{name:'重新录音',exact:true}).click();await until(async()=>await phase(page)==='recording','new recording starts');assert.equal(await page.locator('audio').count(),0);assert.equal(await page.evaluate(async url=>{try{await fetch(url);return true;}catch{return false;}},oldUrl),false,'old recording URL revoked');await delay(1100);await page.getByRole('button',{name:'停止录音',exact:true}).click();await until(async()=>await phase(page)==='transcribed','replacement recording succeeds');assert.equal(state.posts,2);await page.context().close();
 });
 await scenario('transcription request timeout ends waiting and offers retry without an operation preview',async()=>{
  const page=await pageFor(),state=pages.get(page);state.mode='deferred';await press(page);await finish(page);await until(()=>state.pending.length===1,'held timeout response');await page.getByRole('button',{name:'重试转写',exact:true}).waitFor({timeout:20000});await page.getByRole('alert').filter({hasText:'识别超时'}).first().waitFor();assert.equal(await page.getByRole('button',{name:'确认执行'}).count(),0);state.pending.shift()();await page.context().close();
 });
 await scenario('the WebKit compatibility fallback still emits valid WAV without any MediaRecorder API',async()=>{
  const page=await pageFor({width:390,touch:true,fallback:true});await page.getByRole('button',{name:'点击开始说话',exact:true}).click();await until(async()=>await phase(page)==='recording','fallback captures');await delay(1200);await page.getByRole('button',{name:'停止录音',exact:true}).click();await until(async()=>await phase(page)==='transcribed','fallback transcribes');assert.equal(pages.get(page).posts,1);await capture(page,'voice-mobile-compatibility-fallback.png');await page.context().close();
 });
 await scenario('disabled server capability keeps audio local and offers a simple text replacement',async()=>{
  const page=await pageFor({available:false}),posts=requests.length;assert(await hold(page).isDisabled());assert.equal(await page.evaluate(()=>window.__voiceHarness.calls),0);await page.getByRole('button',{name:'改用文字',exact:true}).waitFor();assert.equal(requests.length,posts);await page.getByRole('button',{name:'改用文字',exact:true}).click();await page.locator('#assistant-demand').fill('人工文字替代');assert.equal(await page.getByRole('tab',{name:'文字输入',exact:true}).getAttribute('aria-selected'),'true');await page.context().close();
 });
 await scenario('image becomes editable text, never a media proposal, and only confirmed text obtains a real signed tool preview',async()=>{
  const page=await pageFor(),state=pages.get(page),before=await snapshot(),posts=requests.length;
  await page.locator('#assistant-tab-image').click();const choose=()=>page.getByLabel('选择业务图片',{exact:true}).setInputFiles({name:'synthetic-keg.png',mimeType:'image/png',buffer:imagePng});
  await choose();assert.equal(requests.length,posts);await page.getByRole('button',{name:'识别图片',exact:true}).click();await until(async()=>await page.locator('#assistant-demand').inputValue()==='把 K-000001 上枪到 3 号酒头','image only fills editable text');assert.equal(await page.getByRole('heading',{name:'核对本次操作',exact:true}).count(),0);assert.deepEqual(await snapshot(),before);
  await page.getByText('图片信息整理，非逐字转录；请核对后再预览操作。',{exact:true}).waitFor();await capture(page,'image-editable-confirmation.png');await page.locator('#assistant-demand').fill('把 K-000001 上枪到 4 号酒头');await page.getByRole('button',{name:'核对并预览',exact:true}).click();await page.getByRole('heading',{name:'核对本次操作',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'确认执行',exact:true}).isDisabled(),true);assert.deepEqual(await snapshot(),before);
  await page.getByRole('button',{name:'取消并清除图片',exact:true}).click();assert.equal(await page.getByRole('heading',{name:'核对本次操作',exact:true}).count(),0);state.imageMode='deferred';await choose();await page.getByRole('button',{name:'识别图片',exact:true}).click();await until(()=>state.pending.length===1,'image result held');await page.getByRole('button',{name:'取消并清除图片',exact:true}).click();state.pending.shift()();await delay(150);assert.equal(await page.getByRole('heading',{name:'核对本次操作',exact:true}).count(),0);assert.equal(await page.getByAltText('本地待识别图片',{exact:true}).count(),0);assert.equal(await page.locator('#assistant-demand').inputValue(),'把 K-000001 上枪到 4 号酒头','clearing a canceled image retains the separately reviewed manual demand');assert.deepEqual(await snapshot(),before);await page.context().close();
 });
 await scenario('synthetic ASR plus explicit human confirmation executes exactly one actual inventory transaction',async()=>{
  const page=await pageFor(),before=await snapshot();await press(page);await finish(page);await until(async()=>await phase(page)==='transcribed','ASR complete');await page.getByRole('heading',{name:'核对本次操作',exact:true}).waitFor();assert.deepEqual(await snapshot(),before);await page.getByLabel('已核对酒桶与酒头，完成实际接桶及必要的管路处理',{exact:true}).check();await capture(page,'voice-human-execution-confirmation.png');await page.getByRole('button',{name:'确认执行',exact:true}).click();await until(async()=>await db.collection('tap_sessions').countDocuments({active:true})===1,'real transaction committed');assert.equal(await db.collection('permission_audit').countDocuments({action:'mount'}),1);assert.equal(await db.collection('kegs').countDocuments(),2);await page.context().close();
 });
 assert.deepEqual(errors,[]);assert.deepEqual(routeErrors,[]);assert.deepEqual(externalRequests,[]);assert.deepEqual(harness.errors,[]);
}catch(error){console.error(error.stack);process.exitCode=1;if(currentPage&&!currentPage.isClosed()){await currentPage.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});await writeFile(path.join(evidence,'failure-aria.txt'),await currentPage.locator('body').ariaSnapshot().catch(()=>''));}}
finally{
 const version=browser?.version();for(const state of pages.values())for(const resolve of state.pending)resolve();for(const context of contexts)await context.close().catch(()=>{});await browser?.close();server.kill('SIGTERM');await new Promise(resolve=>{if(server.exitCode!==null)resolve();else{server.once('exit',resolve);setTimeout(()=>{server.kill('SIGKILL');resolve();},5000).unref();}});serverLog.end();assert(/^taproom_voice_ui_[a-f0-9]{32}$/.test(database));await db.dropDatabase();await client.close();await harness.close();
 await writeFile(path.join(evidence,'results.json'),JSON.stringify({schema:'taproom-v0.7-experience-voice-ui-v1',createdAt:new Date().toISOString(),sourceCommit,sourceState,buildId,testSha256,scenarioFilter:scenarioFilter||null,chromium:version,database,cases,screenshots,requests,syntheticModelRequests:harness.requests.length,browserErrors:errors,routeErrors,externalRequests,cleanedUp:true,limitations:['Real Chromium Web Audio PCM capture used only a synthetic browser microphone; no physical microphone, real voice, camera, business data, credentials or paid model call.','ASR/image responses and enabled capability are explicitly simulated. Image responses only fill editable text and include an intentionally ignored media proposal. Explicit text confirmation calls the real system assistant route through a synthetic model upstream; no live provider was used.','The WebKit fallback is exercised in Chromium with AudioWorklet disabled; this is not Safari/iPhone browser or hardware acceptance.','Hidden-page, delayed permission, denial and network failures are isolated simulated signals; actual cleanup and local request behavior are checked.','DeepSeek tool_calls responses are explicit test fixtures intercepted only in the test Node process before external network access. Signed previews and confirmed replica-set transactions use the actual system assistant and store routes.']},null,2)+'\n',{mode:0o600});console.log(`V0.7 voice browser: ${cases.filter(x=>x.status==='passed').length} passed, ${cases.filter(x=>x.status==='failed').length} failed; evidence ${evidence}`);
}
