// Optional browser pass in the isolated DB suite. Business requests always use
// the disposable replica, even when loading /boards and chunks from test HTTPS.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const require=createRequire(import.meta.url);
async function freePort(){
  const sock=createServer();
  sock.listen(0,'127.0.0.1');await once(sock,'listening');
  const port=sock.address().port;sock.close();await once(sock,'close');return port;
}
async function waitReady(origin,server){
  for(let i=0;i<120;i++){
    if(server.exitCode!==null)throw Error('Isolated test server ended');
    try{if((await fetch(origin+'/api/account')).status===401)return;}catch{}
    await delay(250);
  }
  throw Error('Isolated test server not ready');
}
export async function checkSwapUI({cookies,read,records}){
  const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
  assert(/^taproom_swap_test_[a-f0-9]{32}$/.test(process.env.MONGODB_DB));
  const folder=process.env.BOARD_SWAP_EVIDENCE;
  assert(folder);
  await mkdir(folder,{recursive:true});
  const port=await freePort(),origin='http://127.0.0.1:'+port;
  const site=process.env.BOARD_SWAP_SITE||origin;
  assert([origin,'https://test.naughtymonkey.cn'].includes(site));
  const build=(await readFile('.next/BUILD_ID','utf8')).trim();
  const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{
    stdio:'inherit',env:{...process.env,APP_DEPLOYMENT_ENV:'development',SUPPLIER_SETTLEMENT_AUTO_GENERATE:'false',NEXT_TELEMETRY_DISABLED:'1'}});
  let browser;
  const failures=[],writes=[],images=[];
  let loseReply=false;
  const contextFor=async(who,width,mobile=false)=>{
    const context=await browser.newContext({viewport:{width,height:mobile?880:1010},isMobile:mobile,hasTouch:mobile,locale:'zh-CN',serviceWorkers:'block'});
    const page=await context.newPage();
    page.on('pageerror',e=>failures.push(e.message));
    page.setDefaultTimeout(30000);
    await context.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url()),method=request.method();
      if(url.origin!==site)return route.abort();
      const path=url.pathname;
      if(path.startsWith('/api/')){
        if(!['/api/account','/api/boards','/api/store','/api/succession','/api/feedback/notifications'].includes(path)){
          if(method!=='GET')return route.fulfill({status:403,json:{}});
          return route.fulfill({json:{enabled:false}});
        }
        if(method!=='GET'&&!(method==='POST'&&path==='/api/boards')){
          failures.push('Unexpected write '+path);return route.abort();
        }
        const headers={cookie:cookies[who],origin};
        for(const key of ['content-type','idempotency-key','x-board-user-id','x-feedback-user-id']){
          const value=request.headers()[key];if(value)headers[key]=value;
        }
        const result=await fetch(origin+path+url.search,{method,headers,body:request.postData()??undefined});
        const body=await result.text();
        if(method==='POST'){
          writes.push({status:result.status,key:headers['idempotency-key'],response:JSON.parse(body)});
          if(loseReply){loseReply=false;return route.abort('failed');}
        }
        return route.fulfill({status:result.status,body,contentType:'application/json',headers:{'cache-control':'no-store'}});
      }
      const brandImage=path==='/_next/image'&&/^\/brand\/[a-z0-9.-]+$/i.test(url.searchParams.get('url')??'');
      if(method==='GET'&&(brandImage||path==='/boards'||path.startsWith('/_next/static/')||path.startsWith('/brand/')||path.startsWith('/favicon')))return route.continue();
      return route.abort();
    });
    const res=await page.goto(site+'/boards',{waitUntil:'domcontentloaded'});
    assert.equal(res.status(),200);
    const html=await res.text();
    assert(html.includes(build),'HTML must match the tested build');
    await page.locator('#board-slot-A1').waitFor();
    return page;
  };
  const card=(page,id)=>page.locator('[data-slot-id="'+id+'"]');
  const handle=(page,id)=>page.locator('[data-swap-id="'+id+'"]');
  const center=async locator=>{
    const box=await locator.boundingBox();assert(box);
    return {x:box.x+box.width/2,y:box.y+box.height/2};
  };
  const screen=async(page,name,fullPage=true)=>{
    await page.evaluate(()=>Promise.all(Array.from(document.images,img=>img.decode().catch(()=>{}))));
    await page.screenshot({path:join(folder,name+'.png'),fullPage});
    images.push(name);
  };
  const settled=async page=>{
    await page.waitForFunction(()=>!document.querySelector('[data-motion],[data-floating],[data-replacing]'));
    await page.evaluate(()=>Promise.allSettled(document.getAnimations().filter(a=>a.id==='board-landing').map(a=>a.finished)));
  };
  const checkLift=async(page,from,to)=>{
    await page.waitForFunction(()=>document.querySelector('[data-motion="lift"] [data-floating]'));
    await page.evaluate(()=>Promise.allSettled(Array.from(document.querySelectorAll('[data-motion] .board-live-card'))
      .flatMap(card=>card.getAnimations().map(a=>a.finished))));
    await page.waitForFunction(()=>!document.querySelector('[data-sliding]'));
    const tile=card(page,from).locator('.board-live-card');
    const snapshot=await tile.evaluate(el=>{
      const style=getComputedStyle(el);
      return {opacity:Number(style.opacity),shadow:style.boxShadow,route:el.dataset.route,
        main:el.querySelector('.board-live-name')?.innerText,reserve:el.querySelector('.board-next-name')?.innerText};
    });
    assert(snapshot.opacity>.6&&snapshot.opacity<1);
    assert.notEqual(snapshot.shadow,'none');
    const exchange=from[0]!==to[0];
    assert.equal(snapshot.route,from+(exchange?' ↔ ':' → ')+to);
    const pairs={A1:['聊天记录','聊天记录'],A2:['正常人','跳东湖'],A3:['青柠小麦','青柠小麦'],A4:['麦田日落','麦田日落']};
    assert.deepEqual([snapshot.main,snapshot.reserve],pairs[from]);
    const tracks=await page.locator('[data-motion="lift"] > [data-slot-id]').evaluateAll(nodes=>nodes.map(node=>({
      id:node.dataset.slotId,top:node.getBoundingClientRect().top,height:node.getBoundingClientRect().height,
      card:node.querySelector('.board-live-card').getBoundingClientRect().top,
      left:node.getBoundingClientRect().left,cardX:node.querySelector('.board-live-card').getBoundingClientRect().left,
      badge:node.querySelector('[data-swap-id]').dataset.previewId,
      shifted:node.hasAttribute('data-replacing')
    })));
    const start=tracks.findIndex(t=>t.id===from),end=tracks.findIndex(t=>t.id===to);
    const ordered=tracks.slice();
    if(exchange)[ordered[start],ordered[end]]=[ordered[end],ordered[start]];
    else ordered.splice(end,0,...ordered.splice(start,1));
    assert.equal(await page.locator('[data-well]').count(),1);
    assert.equal(await page.locator('[data-well] [data-swap="target"]').getAttribute('data-slot-id'),to);
    let y=tracks[0].top;
    for(const [i,item] of ordered.entries()){
      const destination=tracks[i].id;
      if(i&&tracks[i].left!==tracks[i-1].left)y=tracks[i].top;
      if(item.id!==from)assert(Math.abs(tracks[i].left-item.cardX)<5,item.id+' should slide horizontally to '+destination);
      else if(from[0]!==to[0])assert(Math.abs(tracks[i].left-item.cardX)<24,'floating row should follow onto '+destination);
      assert.equal(item.badge??item.id,destination);
      assert.equal(item.shifted,item.id!==from&&item.id!==destination);
      if(item.id!==from)assert(Math.abs(y-item.card)<7,item.id+' should slide to '+destination+' at '+y+', got '+item.card);
      y+=item.height;
    }
    assert.equal(await page.locator('[data-motion="lift"] [data-replacing]').count(),exchange?1:Math.abs(start-end));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);
  };
  const pair=async(page,id,main,next)=>{
    const item=card(page,id);
    await item.locator('.board-live-name').filter({hasText:main}).waitFor();
    assert.equal((await item.locator('.board-live-name').innerText()).trim(),main);
    assert.equal((await item.locator('.board-next-name').innerText()).trim(),next);
    await handle(page,id).waitFor();
    await page.waitForFunction(slot=>!document.querySelector('[data-swap-id="'+slot+'"]')?.disabled,id);
  };
  const drag=async(page,from,to,preview=false,grip='.board-swap-handle')=>{
    await settled(page);
    const a=await center(card(page,from).locator(grip)),b=await center(card(page,to));
    const count=writes.length;
    if(grip!=='.board-swap-handle'&&from[0]===to[0])b.x=a.x;
    await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:12});
    if(preview){
      assert.equal(await card(page,from).getAttribute('data-swap'),'source');
      assert.equal(await card(page,to).getAttribute('data-swap'),'target');
      await checkLift(page,from,to);
      assert.equal(writes.length,count,'preview must not save intermediate rows');
      await screen(page,from[0]===to[0]?'02-drag':'06-cross-drag',false);
    }
    await page.mouse.up();
  };
  const facts=async()=>{
    const view=await read(),root=await records();
    return {revision:view.revision,positions:view.boards.flatMap(board=>board.live).map(({slot,current,waiting,reserve,plan})=>({
      slot:slot.id,main:current?.beer.name??null,keg:current?.kegId??null,tap:current?.tap??null,paused:current?.paused??null,
      waiting:waiting?.kegId??null,reserve:reserve?.beer.name??null,reserveKeg:reserve?.kegId??null,linked:!!plan?.supplyLinked,
    })),physical:root.store.state.kegs.map(({id,slot,status})=>({id,slot,status})),
    active:root.store.state.sessions.filter(s=>!s.end).map(({slot,tap,kegId,paused})=>({slot,tap,kegId,paused})),
    plans:root.plans.map(({slotId,nextBeerId,version,supply})=>({slotId,nextBeerId,version,linkedKeg:supply?.kegId??null})),
    eventCount:root.store.state.events.length,auditCount:root.audit};
  };
  try{
    await waitReady(origin,server);
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--disable-dev-shm-usage']});
    const desktop=await contextFor('developer',1536);
    const before=await facts();
    await pair(desktop,'A2','正常人','跳东湖');
    await pair(desktop,'A1','聊天记录','聊天记录');
    const cursor=async target=>{
      await target.hover();
      return target.evaluate(el=>getComputedStyle(el).cursor);
    };
    for(const selector of ['.board-live-name','.board-next-name']){
      assert.equal(await cursor(card(desktop,'A2').locator(selector)),'pointer');
    }
    assert.equal(await cursor(handle(desktop,'A2')),'grab');
    assert.equal(await cursor(card(desktop,'A2').locator('.board-live-meta')),'grab');
    await card(desktop,'A2').locator('.board-live-name').click();
    await desktop.getByRole('dialog').getByText('正常人',{exact:true}).first().waitFor();
    await desktop.keyboard.press('Escape');
    await desktop.getByRole('dialog').waitFor({state:'hidden'});
    assert.equal(writes.length,0);
    console.log('PASS pointer on clickable main and reserve names, grab on badge and metadata, title click opens detail');
    await screen(desktop,'01-before');
    const source=await center(handle(desktop,'A2')),other=await center(card(desktop,'B2'));
    await desktop.mouse.move(source.x,source.y);await desktop.mouse.down();
    await desktop.mouse.move(other.x,other.y,{steps:12});
    await checkLift(desktop,'A2','B2');
    await desktop.mouse.move(source.x,source.y,{steps:12});
    await desktop.mouse.up();
    await settled(desktop);
    assert.equal(await desktop.locator('[data-preview-id],[data-well],[data-dragging]').count(),0);
    assert.equal(writes.length,0);
    await drag(desktop,'A2','A2');
    assert.equal(writes.length,0);
    await settled(desktop);
    const a=await center(handle(desktop,'A2')),b=await center(card(desktop,'A1'));
    await desktop.mouse.move(a.x,a.y);await desktop.mouse.down();await desktop.mouse.move(b.x,b.y,{steps:6});
    await desktop.waitForFunction(()=>document.querySelector('[data-sliding]'));
    const far=await center(card(desktop,'A5'));
    await desktop.mouse.move(far.x,far.y,{steps:9});
    await checkLift(desktop,'A2','A5');
    const reverse=await center(card(desktop,'A3'));
    await desktop.mouse.move(reverse.x,reverse.y,{steps:10});
    await checkLift(desktop,'A2','A3');
    await desktop.keyboard.press('Escape');await desktop.mouse.up();
    await settled(desktop);
    assert.equal(writes.length,0);
    assert.deepEqual(await facts(),before);
    await desktop.emulateMedia({reducedMotion:'reduce'});
    await desktop.mouse.move(a.x,a.y);await desktop.mouse.down();await desktop.mouse.move(b.x,b.y,{steps:8});
    assert.equal(await card(desktop,'A1').getAttribute('data-swap'),'target');
    await desktop.mouse.move(other.x,other.y,{steps:9});
    assert.equal(await card(desktop,'B2').getAttribute('data-swap'),'target');
    assert.equal(await desktop.locator('[data-motion]').count(),0);
    await desktop.keyboard.press('Escape');await desktop.mouse.up();
    await desktop.emulateMedia({reducedMotion:'no-preference'});
    assert.equal(writes.length,0);
    console.log('PASS multi-row hover, natural-height slide, Escape restoration and reduced-motion fallback');
    assert.equal(await desktop.locator('[role=dialog]').count(),0);
    for(const grip of ['.board-artwork','.board-next-name']){
      const start=await center(card(desktop,'A4').locator(grip));
      await desktop.mouse.move(start.x,start.y);await desktop.mouse.down();
      await desktop.mouse.move(start.x,b.y,{steps:12});
      await checkLift(desktop,'A4','A1');
      await desktop.keyboard.press('Escape');await desktop.mouse.up();
      await settled(desktop);
      assert.equal(writes.length,0);
      assert.equal(await desktop.locator('[role=dialog],[data-preview-id]').count(),0);
    }
    await drag(desktop,'A1','A4',true,'.board-live-name');
    await pair(desktop,'A1','正常人','跳东湖');
    await pair(desktop,'A2','青柠小麦','青柠小麦');
    await pair(desktop,'A3','麦田日落','麦田日落');
    await pair(desktop,'A4','聊天记录','聊天记录');
    assert.equal(await desktop.locator('[role=dialog],[data-preview-id]').count(),0);
    await settled(desktop);
    await desktop.reload({waitUntil:'domcontentloaded'});
    await desktop.locator('#board-slot-A1').waitFor();
    await pair(desktop,'A1','正常人','跳东湖');
    await pair(desktop,'A2','青柠小麦','青柠小麦');
    await pair(desktop,'A3','麦田日落','麦田日落');
    await pair(desktop,'A4','聊天记录','聊天记录');
    assert.equal(await desktop.locator('[role=dialog],[data-preview-id]').count(),0);
    await screen(desktop,'03-reopened');
    const after=await facts();
    assert.equal(writes.length,1);
    assert.equal(after.revision,before.revision+1);
    assert.equal(after.auditCount,before.auditCount+1);
    assert.equal(after.eventCount,before.eventCount+1);
    for(const [index,source] of [1,2,3,0,4].entries()){
      const original=before.positions[source],moved=after.positions[index];
      assert.deepEqual(moved,{...original,slot:'A'+(index+1)});
    }
    assert.equal(after.plans.find(p=>p.slotId==='A3').linkedKeg,'K-000012');
    assert.equal(after.active.find(s=>s.slot==='A4').tap,7);
    assert.equal(after.physical.find(k=>k.id==='K-000012').slot,'A3');
    assert.equal(after.plans.find(p=>p.slotId==='A1').linkedKeg,'K-000003');
    assert.equal(after.active.find(s=>s.slot==='A1').tap,11);
    assert.equal(after.physical.find(k=>k.id==='K-000003').slot,'A1');
    await desktop.locator('#board-slot-A1').click();
    await desktop.getByRole('dialog').getByText('正常人',{exact:true}).first().waitFor();
    await desktop.keyboard.press('Escape');
    await desktop.getByRole('dialog').waitFor({state:'hidden'});
    await card(desktop,'A1').locator('button.board-live-next').click();
    await desktop.getByRole('dialog').waitFor();
    desktop.once('dialog',dialog=>dialog.accept());
    await desktop.keyboard.press('Escape');
    if(await desktop.getByRole('dialog').count()){
      const cancel=desktop.getByRole('button',{name:/取消编辑|取消本次|丢弃草稿/}).first();
      if(await cancel.isVisible())await cancel.click();
    }
    await desktop.context().close();
    console.log('PASS desktop A1 to A4 from beer name, reverse hover from artwork and backup, cross-board reversal, no self/Escape writes, detail and picker reachable, page reopen and raw records match');
    const keys=await contextFor('admin',1450);
    loseReply=true;
    await handle(keys,'A4').press('Enter');
    await handle(keys,'A1').press('Space');
    await keys.getByText('保存结果尚未确认',{exact:true}).waitFor();
    await keys.reload({waitUntil:'domcontentloaded'});
    await keys.getByRole('button',{name:'核对原请求结果'}).click();
    await keys.getByText('保存结果尚未确认',{exact:true}).waitFor({state:'hidden'});
    await pair(keys,'A2','正常人','跳东湖');
    assert.deepEqual((await facts()).positions,before.positions);
    assert.equal(writes.length,3);
    assert.equal(writes[1].key,writes[2].key);
    assert.equal(writes[2].response.reused,true);
    assert.equal((await read()).revision,before.revision+2);
    await keys.context().close();
    console.log('PASS keyboard move, lost HTTP response and reload reuse the original receipt without moving twice');
    const phone=await contextFor('admin',390,true);
    await pair(phone,'A2','正常人','跳东湖');
    const cdp=await phone.context().newCDPSession(phone);
    const touch=async(type,p)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:p?[p]:[]});
    // Holding a low card without moving must not scroll it into another slot.
    const low=card(phone,'A4').locator('.board-next-name');
    await low.evaluate(el=>{
      const {top,height}=el.getBoundingClientRect();
      window.scrollBy(0,top+height/2-window.innerHeight+36);
    });
    const resting=await center(low);
    const scrollBefore=await phone.evaluate(()=>window.scrollY);
    await touch('touchStart',resting);
    await phone.waitForFunction(()=>document.querySelector('[data-floating]'));
    await touch('touchEnd');
    await settled(phone);
    assert.equal(await phone.evaluate(()=>window.scrollY),scrollBefore);
    assert.equal(await phone.locator('[role=dialog]').count(),0);
    await card(phone,'A1').evaluate(el=>window.scrollBy(0,el.getBoundingClientRect().top-120));
    const badge=await center(handle(phone,'A2'));
    await touch('touchStart',badge);
    await touch('touchMove',{x:badge.x,y:badge.y+36});
    await phone.waitForFunction(()=>document.querySelector('[data-floating]'));
    await touch('touchCancel');await settled(phone);
    assert.equal(writes.length,3);
    const start=await center(card(phone,'A1').locator('.board-live-name')),end=await center(card(phone,'A4'));
    end.x=start.x;
    await touch('touchStart',start);
    await phone.waitForFunction(()=>document.querySelector('[data-floating]'));
    for(let step=1;step<=10;step++)await touch('touchMove',{x:start.x+(end.x-start.x)*step/10,y:start.y+(end.y-start.y)*step/10});
    await checkLift(phone,'A1','A4');
    // A viewport change can put another slot under a stationary finger.
    // Reproduce this without depending on a browser's full-page screenshot behaviour.
    await phone.evaluate(({y})=>{
      const row=document.querySelector('[data-slot-id=A3]').getBoundingClientRect();
      window.scrollBy(0,row.top+row.height/2-y);
    },end);
    assert.equal(await phone.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('[data-slot-id]')?.dataset.slotId,end),'A3');
    await touch('touchEnd');
    await settled(phone);
    await phone.getByText('落点已变化，已取消移动',{exact:true}).waitFor();
    assert.equal(writes.length,3);
    assert.deepEqual((await facts()).positions,before.positions);
    console.log('PASS a viewport shift between preview and release never saves an unpreviewed slot');
    await card(phone,'A1').evaluate(el=>window.scrollBy(0,el.getBoundingClientRect().top-120));
    await touch('touchStart',start);
    await phone.waitForFunction(()=>document.querySelector('[data-floating]'));
    await touch('touchMove',end);
    await checkLift(phone,'A1','A4');
    await screen(phone,'05-touch-lift',false);
    await touch('touchEnd');
    await pair(phone,'A4','聊天记录','聊天记录');
    await pair(phone,'A1','正常人','跳东湖');
    assert.deepEqual((await facts()).positions,after.positions);
    assert.equal(await phone.locator('[role=dialog]').count(),0);
    assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);
    await settled(phone);
    await screen(phone,'04-touch-insert');
    await handle(phone,'A4').tap();await handle(phone,'A1').tap();
    await pair(phone,'A2','正常人','跳东湖');
    const backup=await center(card(phone,'A2').locator('.board-next-name')),empty=await center(card(phone,'A5'));
    await touch('touchStart',backup);
    await phone.waitForFunction(()=>document.querySelector('[data-floating]'));
    for(let i=1;i<=12;i++)await touch('touchMove',{x:backup.x,y:backup.y+(empty.y-backup.y)*i/12});
    await checkLift(phone,'A2','A5');
    await touch('touchEnd');
    await pair(phone,'A5','正常人','跳东湖');
    await pair(phone,'A2','青柠小麦','青柠小麦');
    assert.equal(await card(phone,'A4').locator('.board-live-name').count(),0);
    assert.equal(await phone.locator('[role=dialog]').count(),0);
    await settled(phone);
    await handle(phone,'A5').tap();await handle(phone,'A2').tap();
    await pair(phone,'A2','正常人','跳东湖');
    await phone.getByRole('button',{name:'查看B板'}).first().click();
    await phone.waitForFunction(()=>document.querySelector('.board-live-rail').scrollLeft>80);
    await phone.context().close();
    const swipes=await contextFor('admin',390,true);
    const swipeSession=await swipes.context().newCDPSession(swipes);
    const swipe=async(locator,dx,dy)=>{
      const p=await center(locator);
      const point=(type,step)=>swipeSession.send('Input.dispatchTouchEvent',{type,
        touchPoints:step===null?[]:[{x:p.x+dx*step/6,y:p.y+dy*step/6}]});
      await point('touchStart',0);
      for(let i=1;i<=6;i++)await point('touchMove',i);
      await point('touchEnd',null);
    };
    const beer=card(swipes,'A2').locator('.board-live-name');
    await beer.tap();
    await swipes.getByRole('dialog').waitFor();
    await swipes.keyboard.press('Escape');
    await swipes.getByRole('dialog').waitFor({state:'hidden'});
    await swipes.evaluate(()=>window.scrollTo(0,0));
    await swipe(beer,0,-160);
    await swipes.waitForFunction(()=>window.scrollY>50);
    await swipes.waitForFunction(()=>!document.querySelector('[data-motion]'));
    await swipe(card(swipes,'A3').locator('.board-next-name'),-168,0);
    await swipes.waitForFunction(()=>document.querySelector('.board-live-rail').scrollLeft>70);
    assert.equal(await swipes.locator('[role=dialog],[data-floating],[data-preview-id]').count(),0);
    assert.equal(writes.length,7);
    await swipes.context().close();
    console.log('PASS short tap opens details, quick vertical and horizontal swipes scroll without a move');
    const staff=await contextFor('staff',1400);
    await drag(staff,'A3','A5',false,'.board-live-name');
    await settled(staff);
    assert.match(await staff.locator('.board-swap-hint').innerText(),/A4.*受限/);
    await drag(staff,'B2','A4',false,'.board-live-name');
    await settled(staff);
    assert.match(await staff.locator('.board-swap-hint').innerText(),/A4.*受限/);
    await staff.context().close();
    const readonly=await contextFor('viewer',1280);
    assert.equal(await readonly.locator('[data-swap-id]').count(),0);
    await readonly.context().close();
    assert.equal(writes.length,7);
    const cross=await contextFor('developer',1536);
    await pair(cross,'A2','正常人','跳东湖');
    const prior=await facts();
    await drag(cross,'A2','B2',true,'.board-live-name');
    await pair(cross,'B2','正常人','跳东湖');
    await settled(cross);
    await cross.reload({waitUntil:'domcontentloaded'});
    await pair(cross,'B2','正常人','跳东湖');
    const formerB2=prior.positions.find(p=>p.slot==='B2');
    await pair(cross,'A2',formerB2.main,formerB2.reserve);
    await screen(cross,'07-cross-reopened');
    const moved=await facts();
    assert.equal(writes.length,8);
    assert.equal(moved.revision,prior.revision+1);
    assert.equal(moved.auditCount,prior.auditCount+1);
    assert.equal(moved.eventCount,prior.eventCount+1);
    const expected=prior.positions.slice();
    [expected[1],expected[6]]=[expected[6],expected[1]];
    assert.deepEqual(moved.positions,expected.map((p,i)=>({...p,slot:prior.positions[i].slot})));
    assert.equal(moved.plans.find(p=>p.slotId==='B2').linkedKeg,'K-000003');
    assert.equal(moved.active.find(s=>s.slot==='B2').tap,11);
    assert.equal(moved.physical.find(k=>k.id==='K-000003').slot,'B2');
    await drag(cross,'B2','A2',false,'.board-next-name');
    await pair(cross,'A2','正常人','跳东湖');
    await settled(cross);
    assert.deepEqual((await facts()).positions,prior.positions);
    await handle(cross,'A2').press('Enter');
    await handle(cross,'B3').press('Space');
    await pair(cross,'B3','正常人','跳东湖');
    assert.equal(await card(cross,'A2').locator('.board-live-name').count(),0);
    assert.equal((await facts()).positions[1].reserveKeg,null);
    await handle(cross,'B3').press('Enter');
    await handle(cross,'A2').press('Space');
    await pair(cross,'A2','正常人','跳东湖');
    assert.deepEqual((await facts()).positions,prior.positions);
    await cross.context().close();
    console.log('PASS desktop horizontal drag from beer name A2↔B2, linked plan, reload, reverse drag from backup, keyboard exchange with empty B3');
    const narrow=await contextFor('admin',390,true);
    const session=await narrow.context().newCDPSession(narrow);
    const point=(type,p)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:p?[p]:[]});
    const rail=narrow.locator('.board-live-rail');
    const bounds=await rail.boundingBox();
    const from=await center(card(narrow,'A2').locator('.board-live-name'));
    await point('touchStart',from);
    await narrow.waitForFunction(()=>document.querySelector('[data-floating]'));
    await point('touchMove',{x:bounds.x+bounds.width-16,y:from.y});
    await narrow.waitForFunction(()=>Math.abs(document.querySelector('[data-slot-id=B2]').getBoundingClientRect().right-
      document.querySelector('.board-live-rail').getBoundingClientRect().right)<3);
    assert.equal(await card(narrow,'B2').getAttribute('data-swap'),'target');
    await point('touchMove',await center(card(narrow,'B2')));
    await checkLift(narrow,'A2','B2');
    await screen(narrow,'08-cross-phone-drag',false);
    assert.equal(writes.length,11);
    await point('touchEnd');
    await pair(narrow,'B2','正常人','跳东湖');
    await settled(narrow);
    await screen(narrow,'09-cross-phone-saved',false);
    const saved=await card(narrow,'B2').boundingBox();
    assert(saved.x>=bounds.x&&saved.x+saved.width<=bounds.x+bounds.width+1,'the destination must remain visible');
    assert.deepEqual((await facts()).positions,moved.positions);
    await handle(narrow,'B2').tap();
    await narrow.getByRole('button',{name:'查看A板'}).first().click();
    await handle(narrow,'A2').tap();
    await pair(narrow,'A2','正常人','跳东湖');
    assert.equal(writes.length,13);
    // Traverse two hidden boards, then turn back without lifting. A
    // cancelled gesture may neither submit an intermediate stop nor leave
    // a floating card behind.
    await settled(narrow);
    await point('touchStart',await center(card(narrow,'A2').locator('.board-next-name')));
    await narrow.waitForFunction(()=>document.querySelector('[data-floating]'));
    const y=(await center(card(narrow,'A2'))).y;
    await point('touchMove',{x:bounds.x+bounds.width-10,y});
    await narrow.waitForFunction(()=>Math.abs(document.querySelector('[data-slot-id=D1]').getBoundingClientRect().right-
      document.querySelector('.board-live-rail').getBoundingClientRect().right)<3);
    await point('touchMove',await center(card(narrow,'D2')));
    await checkLift(narrow,'A2','D2');
    await point('touchMove',{x:bounds.x+12,y});
    await narrow.waitForFunction(()=>Math.abs(document.querySelector('[data-slot-id=C1]').getBoundingClientRect().left-
      document.querySelector('.board-live-rail').getBoundingClientRect().left)<3);
    await point('touchMove',await center(card(narrow,'C2')));
    await checkLift(narrow,'A2','C2');
    await point('touchCancel');
    await settled(narrow);
    assert.equal(await narrow.locator('[data-preview-id],[data-well],[data-dragging],[role=dialog]').count(),0);
    assert.equal(writes.length,13);
    await narrow.context().close();
    console.log('PASS phone long hold, horizontal edge scroll, A2↔B2, reverse via two taps, A→D→C cancellation');
    assert(writes.every(item=>item.status===200));
    assert.deepEqual(failures,[]);
    const final=await facts();
    assert.deepEqual(final.positions,before.positions);
    assert.deepEqual(final.active,before.active);
    assert.deepEqual(final.physical,before.physical);
    assert.deepEqual(final.plans,before.plans);
    await writeFile(join(folder,'verification.json'),JSON.stringify({build,site:site===origin?'isolated':site,
      business:'isolated',before,after,prior,moved,final,requests:writes.map(w=>({status:w.status,reused:!!w.response.reused})),images},null,2));
    console.log('PASS 390px touch hold from beer and backup, A1→A4, move to empty slot, tap-to-select, rail nav, read-only controls hidden, final assignments restored');
  }catch(error){
    if(browser)for(const context of browser.contexts())for(const page of context.pages()){
      console.error('Visible board:',(await page.locator('body').innerText().catch(()=>'')).slice(0,650),failures.slice(0,3));
      await screen(page,'failure').catch(()=>{});
    }
    throw error;
  }finally{
    await browser?.close();
    if(server.exitCode===null){server.kill('SIGTERM');await once(server,'exit');}
  }
}
