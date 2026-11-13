// Run with node --import tsx against a dedicated synthetic build and loopback test replica.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {getClient,getDb} from '../scripts/mongo.mjs';
import {initializeStore} from '../db/store.ts';
import {passwordHash} from '../lib/auth.ts';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=process.env.SESSION_GATE_UI_ORIGIN;
assert.match(base||'',/^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(process.env.MONGODB_DB||'',/^taproom_ui_[a-z0-9_]+$/);
assert.equal(new URL(process.env.MONGODB_URI).hostname,'127.0.0.1');
const runtime=await (await fetch(base+'/api/runtime')).json();
assert.equal(runtime.serviceMode,'synthetic');
assert.equal(runtime.environment,'test');

const run=randomUUID().slice(0,8);
const account=(role,mustChangePassword=false)=>({
  id:'gate_'+role+'_'+run,password:randomUUID(),mustChangePassword,
  displayName:'合成会话验收 '+role
});
const manager=account('manager'),reader=account('reader',true);
const db=await getDb(),client=await getClient();
const failures=[],external=[];
let browser;
try{
  await initializeStore();
  await db.collection('users').insertMany([manager,reader].map(user=>({
    _id:user.id,username:user.id,displayName:user.displayName,role:'staff',templateId:user===manager?'manager':'readonly',
    allow:user===reader?['inventory.view']:[],mustChangePassword:user.mustChangePassword,
    passwordHash:passwordHash(user.password),createdAt:new Date()
  })));

  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  const context=await browser.newContext({baseURL:base,viewport:{width:1440,height:900},serviceWorkers:'block'});
  await context.route('**/*',route=>{
    if(new URL(route.request().url()).origin===base)return route.continue();
    external.push(new URL(route.request().url()).origin);return route.abort();
  });
  // Install before the HTML parser and hydration. Count inserted form elements even
  // if React removes them in the same task, alongside visible animation frames.
  await context.addInitScript(()=>{
    const selector='#store-username,#store-password,#login-title';
    const trace={insertions:0,loginFrames:0,frames:0};
    window.gateTrace=trace;
    new MutationObserver(records=>{
      for(const record of records)for(const el of record.addedNodes){
        if(el.nodeType===1&&(el.matches(selector)||el.querySelector(selector)))trace.insertions++;
      }
    }).observe(document,{childList:true,subtree:true});
    const frame=()=>{
      trace.frames++;
      if(document.querySelector(selector)?.getClientRects().length)trace.loginFrames++;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  async function newPage(){
    const next=await context.newPage();
    next.setDefaultTimeout(60000);
    next.on('pageerror',error=>failures.push(error.message));
    return next;
  }
  let page=await newPage();
  // A group of related navigations stays in one page. Release the previous
  // renderer and its history before starting an independent case.
  async function nextCase(){
    await page.close();page=await newPage();
  }
  const workspace=view=>page.locator('[data-workspace-page="'+view+'"]');
  const login=()=>page.locator('#store-username');
  async function signIn(user,password=user.password){
    await login().fill(user.id);
    await page.locator('#store-password').fill(password);
    await page.getByRole('button',{name:'登录并继续'}).click();
  }
  async function postLogin(user,password=user.password){
    const response=await page.request.post('/api/auth',{headers:{Origin:base},data:{action:'login',username:user.id,password}});
    assert.equal(response.status(),200);
  }
  const refresh=()=>page.evaluate(()=>window.dispatchEvent(new Event('taproom:refresh')));
  async function noFlash(label){
    const trace=await page.evaluate(()=>window.gateTrace);
    assert.equal(trace.insertions,0,label+' inserted login DOM');
    assert.equal(trace.loginFrames,0,label+' showed a login frame');
    return trace.frames;
  }
  async function readWithDelay(path,view,navigate){
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    const pattern='**/api/'+path;
    const slow=async route=>{await held;await route.continue();};
    await page.route(pattern,slow);
    try{
      const [response]=await Promise.all([navigate(),page.waitForRequest(pattern)]);
      assert.equal(response.status(),200);
      const html=await response.text();
      assert.match(html,/正在核对账号与权限/);
      assert.doesNotMatch(html,/<input[^>]*id="store-(?:password|username)"/);
      await page.getByRole('status').filter({hasText:'正在核对账号与权限'}).waitFor();
      await delay(1000);
      await page.waitForFunction(()=>window.gateTrace.frames>=12);
      assert.equal(await page.locator('[data-workspace-page]').count(),0);
      release();await workspace(view).waitFor();
      console.log('PASS',new URL(response.url()).pathname,view,'slow verified navigation, no login in',await noFlash(view),'frames');
    }finally{release();await page.unroute(pattern,slow);}
  }
  async function networkFailure(path,view,url){
    const pattern='**/api/'+path;
    const offline=route=>route.abort('internetdisconnected');
    await page.route(pattern,offline);
    await page.goto(url,{waitUntil:'domcontentloaded'});
    const retry=page.getByRole('button',{name:'重新核对账号'});
    await retry.waitFor();
    assert.equal(await workspace(view).count(),0);
    assert.match(await page.getByRole('main').getByRole('alert').innerText(),/网络|服务器/);
    await noFlash('offline '+view);
    await page.unroute(pattern,offline);
    await retry.click();await workspace(view).waitFor();
    await noFlash('retry '+view);
    console.log('PASS',view,'failed read and retry');
  }
  async function logout(view){
    const pattern='**/api/auth';
    const abortPost=route=>route.request().method()==='POST'?route.abort('internetdisconnected'):route.continue();
    await page.route(pattern,abortPost);
    await page.getByRole('button',{name:'退出登录',exact:true}).click();
    const retry=page.getByRole('button',{name:'重新退出登录'});
    await retry.waitFor();
    assert.equal(await login().count(),0);
    assert.equal(await workspace(view).count(),0);
    await page.unroute(pattern,abortPost);
    await retry.click();await login().waitFor();
    assert.equal((await page.request.get('/api/account')).status(),401);
    console.log('PASS',view,'failed logout and confirmed logout');
  }
  await page.goto('/orders');
  await login().waitFor();
  assert.equal(await page.locator('[data-workspace-page]').count(),0);
  assert.equal((await page.request.get('/api/store')).status(),401);
  await signIn(manager);await workspace('orders').waitFor();
  console.log('PASS anonymous then authenticated via the login form');

  await readWithDelay('account','board-overview',()=>page.goto('/boards',{waitUntil:'domcontentloaded'}));
  await readWithDelay('store','orders',async()=>{
    const orderLink=page.locator('.system-sidebar a[href="/orders"]');
    const hrefs=await page.locator('.system-sidebar a').evaluateAll(links=>links.map(link=>[link.innerText,link.getAttribute('href')]));
    assert.equal(await orderLink.count(),1,'order link '+JSON.stringify(hrefs));
    await orderLink.click({trial:true});
    const [response]=await Promise.all([
      page.waitForNavigation({waitUntil:'domcontentloaded'}),
      orderLink.click()
    ]);
    return response;
  });
  await readWithDelay('store','orders',()=>page.reload({waitUntil:'domcontentloaded'}));
  await nextCase();
  await networkFailure('store','orders','/orders');
  await networkFailure('account','board-overview','/boards');

  for(const [url,view] of [['/boards','board-overview'],['/orders','orders']]){
    await nextCase();await page.goto(url);
    await workspace(view).waitFor();
    const expired=await db.collection('auth_sessions').updateMany({userId:manager.id},{$set:{expiresAt:new Date(0)}});
    assert(expired.modifiedCount>=1);
    assert.equal((await page.request.get('/api/account')).status(),401);
    await refresh();await login().waitFor();
    assert.equal(await workspace(view).count(),0);
    await signIn(manager);await workspace(view).waitFor();
    await logout(view);
    await signIn(manager);await workspace(view).waitFor();
    console.log('PASS',view,'server-expired session and fresh login');
  }

  // Sign in on a sibling client sharing the browser cookie, leaving the old DOM mounted.
  await postLogin(reader);
  await refresh();
  await page.waitForURL('**/account');
  await workspace('account').waitFor();
  await page.getByText('登录账号：'+reader.displayName,{exact:false}).waitFor();
  const changed=randomUUID();
  await page.getByLabel('当前密码',{exact:true}).fill(reader.password);
  await page.getByLabel('新密码',{exact:true}).fill(changed);
  await page.getByLabel('再次输入新密码',{exact:true}).fill(changed);
  await page.getByRole('button',{name:'修改密码',exact:true}).click();
  await page.getByRole('heading',{name:'密码已修改'}).waitFor();
  assert.equal((await page.request.get('/api/store')).status(),401);
  await page.getByRole('link',{name:'返回登录'}).click();await signIn(reader,changed);
  await page.locator('[data-workspace-page]').waitFor();
  await page.goto('/boards');await workspace('board-overview').waitFor();
  assert.equal(await page.getByRole('navigation',{name:'系统导航'}).getByRole('link',{name:'订购单',exact:true}).count(),0);
  await postLogin(manager);
  const changedIdentity=page.waitForNavigation({waitUntil:'domcontentloaded'});
  await refresh();await changedIdentity;
  await workspace('board-overview').waitFor();
  await page.getByRole('navigation',{name:'系统导航'}).getByRole('link',{name:'订购单',exact:true}).waitFor();
  await noFlash('changed identity');
  console.log('PASS switched identities, mandatory password change, session revocation and role-specific navigation');
  assert.deepEqual(external,[]);assert.deepEqual(failures,[]);
  console.log('PASS runtime build',runtime.buildId);
}finally{
  await browser?.close();
  await db.collection('auth_sessions').deleteMany({userId:{$in:[manager.id,reader.id]}});
  await db.collection('users').deleteMany({_id:{$in:[manager.id,reader.id]}});
  await client.close();
}
