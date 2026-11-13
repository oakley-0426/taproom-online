// Explicit local integration against the existing synthetic demo. Auth only; no business writes or provider calls.
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import https from 'node:https';
import {X509Certificate} from 'node:crypto';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),state=path.join(root,'.runtime/iphone-local');
const ready=JSON.parse(await readFile(path.join(state,'ready.json'),'utf8')),origin=new URL(ready.appUrl).origin;
assert(/^https:\/\/(10\.|192\.168\.|172\.)/.test(origin));
const ca=new X509Certificate(await readFile(path.join(state,'门店信任证书.cer'))).toString();
function request(url,{method='GET',headers={},body}={}){return new Promise((resolve,reject)=>{const req=https.request(url,{ca,method,headers,timeout:5000},res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks)}));});req.once('error',reject);req.once('timeout',()=>req.destroy(Error('HTTPS timeout')));req.end(body);});}
const evidence=path.join(root,'outputs/iphone-local');await mkdir(evidence,{recursive:true,mode:0o700});
const report={buildId:ready.buildId,actualTlsVerification:false,iphonePhysicalVerified:false,browser:'Desktop Chrome with iPhone-sized mobile emulation',cases:[],externalRequests:[],businessWrites:[],providerCalls:0};
let browser,context;
try{
 const health=await request(origin+'/api/health');assert.equal(health.status,200);assert.equal(JSON.parse(health.body).ready,true);report.actualTlsVerification=true;
 assert.equal((await request(origin+'/api/auth',{method:'POST',headers:{origin:'https://foreign.invalid','content-type':'application/json'},body:'{"action":"logout"}'})).status,403);
 assert.equal((await request(origin+'/api/auth',{method:'POST',headers:{origin,'content-type':'application/json'},body:'{"action":"setup"}'})).status,403);
 assert.equal((await request(origin+'/api/auth',{method:'POST',headers:{'content-type':'application/json'},body:'{"action":"logout"}'})).status,403);
 for(const pathname of ['/api/store','/root.key','/tls/root.key','/lan.json'])assert.equal((await fetch(new URL(pathname,ready.helpUrl))).status,404);
 const publicCa=await fetch(new URL('/ca.cer',ready.helpUrl));assert.equal(publicCa.status,200);assert.equal(new X509Certificate(Buffer.from(await publicCa.arrayBuffer())).fingerprint256,ready.fingerprint);
 report.cases.push('Verified TLS chain/IP, rejected foreign or missing Origin and LAN setup, public CA only');
 const require=createRequire(import.meta.url),{chromium,devices}=require(process.env.PLAYWRIGHT_MODULE||path.resolve(path.dirname(process.execPath),'../node_modules/playwright'));
 browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 context=await browser.newContext({...devices['iPhone 13'],ignoreHTTPSErrors:true,permissions:['microphone']});
 await context.route('**/*',route=>{const url=route.request().url();if(/^https?:/.test(url)&&new URL(url).origin!==origin){report.externalRequests.push(new URL(url).origin);return route.abort();}if(!['GET','HEAD'].includes(route.request().method())&&new URL(url).pathname!=='/api/auth'){report.businessWrites.push(new URL(url).pathname);return route.abort();}return route.continue();});
 const page=await context.newPage();await page.goto(ready.appUrl);
 const credentials=JSON.parse(await readFile(path.join(root,'.runtime/lifecycle-voice/demo-login.json'),'utf8'));
 await page.getByLabel('账号',{exact:true}).fill(credentials.username);await page.getByLabel('密码',{exact:true}).fill(credentials.password);await page.getByRole('button',{name:'登录',exact:true}).click();
 await page.getByRole('heading',{name:'采购与到货',exact:true}).waitFor();await page.getByRole('region',{name:'酒款全程工作台',exact:true}).waitFor();
 const cookies=await context.cookies(origin);assert(cookies.length>0&&cookies.every(cookie=>cookie.secure&&cookie.httpOnly&&cookie.sameSite==='Strict'));
 report.cases.push('Actual Next login and authenticated multi-line workbench through HTTPS, Secure/HttpOnly/SameSite cookies');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),true);
 await page.screenshot({path:path.join(evidence,'procurement-iphone.png'),fullPage:true});
 await page.getByRole('button',{name:'语音办理',exact:true}).click();await page.locator('#assistant-demand').waitFor();
 const microphone=await page.evaluate(async()=>{const secure=window.isSecureContext,supported=typeof navigator.mediaDevices?.getUserMedia==='function';if(!supported)return {secure,supported,tracks:0};const stream=await navigator.mediaDevices.getUserMedia({audio:true});const tracks=stream.getAudioTracks().length;stream.getTracks().forEach(track=>track.stop());return {secure,supported,tracks};});
 assert.deepEqual(microphone,{secure:true,supported:true,tracks:1});report.microphone={...microphone,syntheticDevice:true,humanMicrophone:false};
 await page.screenshot({path:path.join(evidence,'voice-iphone.png'),fullPage:true});report.cases.push('HTTPS secure context and getUserMedia with synthetic microphone, no transcription/model request');
 const workflow=await context.newPage();await workflow.goto(origin+'/workflow');await workflow.getByRole('heading',{name:'从一张订购单，到下一款上新',exact:true}).waitFor();assert.equal(await workflow.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),true);await workflow.screenshot({path:path.join(evidence,'workflow-iphone.png'),fullPage:true});report.cases.push('390px workbench, voice entry and complete workflow page');
 assert.equal(report.businessWrites.length,0);assert.equal(report.externalRequests.length,0);
 await page.evaluate(async()=>{await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'logout'})});});
 report.status='passed';
}catch(error){report.status='failed';report.error=error.message;process.exitCode=1;}
finally{await context?.close();await browser?.close();await writeFile(path.join(evidence,'results.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});console.log(JSON.stringify(report,null,2));}
