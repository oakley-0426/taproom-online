// Run with node --import tsx. Only the deployed HTML and static assets may
// leave Chromium. Account, business reads and writes use in-memory fixtures.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {initial,command} from '../lib/domain.ts';
import {boardOverview,assertBoardSelection} from '../lib/board-overview.ts';
import {checkedPlanInput} from '../lib/succession.ts';
import {purchaseOrders} from '../lib/purchase-orders.ts';
import {allPermissions,requiredCommandPermissions} from '../lib/permissions.ts';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.BOARD_UI_ORIGIN||'https://test.naughtymonkey.cn';
assert(origin==='https://test.naughtymonkey.cn'||/^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
const commit=process.env.BOARD_UI_COMMIT,build=process.env.BOARD_UI_BUILD;
assert.match(commit||'',/^[a-f0-9]{40}$/);
assert.match(build||'',/^[A-Za-z0-9_-]{1,200}$/);
assert(process.env.BOARD_UI_EVIDENCE_DIR,'Set an explicit evidence directory');
const evidence=path.resolve(process.env.BOARD_UI_EVIDENCE_DIR);
await mkdir(evidence,{recursive:true});
const date='2026-11-10',at=date+'T02:00:00Z';
const owner={id:'fixture-board-user',name:'合成验收',permissions:[...allPermissions],role:'admin',isOwner:true};
let user=owner;
let state=initial(owner.id,at),revision=0;
const apply=(type,payload,when=at)=>{state=command(state,type,{...payload,correctionReason:'合成核对'},owner,when).state;revision++;};
const receive=(beerId,count)=>apply('receive',{beerId,count,liters:20,slot:'',produced:'2026-11-01',arrived:date,expires:'2027-11-01'});
receive('fixed-normal',3);
apply('assign',{kegId:'K-000001',slot:'A1',ruleConfirmed:true});
apply('mount',{kegId:'K-000001',tap:1,scannedCode:'K-000001',connectionConfirmed:true});
apply('pause',{kegId:'K-000001',sessionId:state.sessions[0].id,reason:'合成检修'});
for(let i=0;i<7;i++){
 apply('beerSave',{name:'合成传统酒 '+(i+1),brewery:'验收酒厂',style:'淡色艾尔',origin:'中国',abv:'5',tags:[],board:'resident'});
 receive(state.beers.at(-1).id,i<2?2:1);
}
const mount=(slot,tap,beerId)=>{
 const keg=state.kegs.find(keg=>keg.beerId===beerId&&keg.status==='ready');
 apply('assign',{kegId:keg.id,slot,ruleConfirmed:true});
 apply('mount',{kegId:keg.id,tap,scannedCode:keg.id,connectionConfirmed:true});
};
receive('fixed-chat',1);receive('fixed-east',1);
mount('A2',2,'fixed-chat');mount('A3',3,'fixed-east');
const rotating=state.beers.filter(beer=>beer.name.startsWith('合成传统酒'));
mount('A4',4,rotating[0].id);mount('A5',5,rotating[1].id);
const a5Backup=state.kegs.find(keg=>keg.beerId===rotating[2].id&&keg.status==='ready');
apply('assign',{kegId:a5Backup.id,slot:'A5',ruleConfirmed:true});
apply('beerSave',{...rotating[0],name:'山谷晚风 Bourbon Barrel Aged Amber',styleLabel:'桶陈琥珀艾尔'});
apply('beerSave',{...rotating[1],style:'待分类'});
receive('fixed-maao',1);
apply('purchaseCreate',{beerId:'fixed-normal',supplierId:'fixture-supplier',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',logistics:'transit',count:3,liters:20,purchasePrice:''});
apply('close',{});
const legacyText='历史营业日报 · 合成旧版文字';
state.reports.unshift({id:'old-report',version:1,day:'2026-11-09',at:'2026-11-09T14:30:00Z',text:legacyText});
const groups=purchaseOrders(state);
let storeNow=at;
const storeWrites=[];
const plans=[],mockedWrites=[],blocked=[],errors=[],realPaths=new Set(),steps=[];
const tab=(page,name)=>page.getByRole('tab',{name,exact:true});
async function scenario(name,work){await work();steps.push(name);console.log('PASS '+name);}
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
try{
 const context=await browser.newContext({viewport:{width:1440,height:960},serviceWorkers:'block',ignoreHTTPSErrors:false});
 await context.routeWebSocket('**/*',socket=>socket.close());
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),method=req.method(),pathname=url.pathname;
  const json=(value,status=200)=>route.fulfill({status,json:value,headers:{'Cache-Control':'no-store'}});
  if(url.origin===origin&&pathname.startsWith('/api/')){
   if(method==='GET'){
    if(pathname==='/api/account')return json({user});
    if(pathname==='/api/runtime')return json({}); // Use the SHA compiled into the JS bundle.
    if(pathname==='/api/store')return json({state,revision,me:user});
    if(pathname==='/api/lifecycle')return json({revision,orderGroups:groups,plans:[],sources:[],cups:[],ruleSet:{version:'fixture'}});
    if(pathname==='/api/suppliers')return json({suppliers:[{_id:'fixture-supplier',name:'合成供应商',version:1,status:'active',beerIds:[]}]});
    if(pathname==='/api/catalog')return json({rows:[],cups:[],suppliers:[],classifications:[],options:{}});
    if(pathname==='/api/preparation/drafts')return json({draft:null});
    if(pathname==='/api/supplier-submissions')return json({submissions:[],orders:[],items:[],tasks:[]});
    if(pathname==='/api/procurement/imports/feishu')return json({revision,orders:[],sources:[],capability:{ready:false,enabled:false,missing:[],message:'合成验收'}});
    if(pathname==='/api/system-assistant'||pathname==='/api/tap-control')return json({me:user,revision,orderGroups:groups,workOrders:[],tools:[],capabilities:{text:true,audio:true,image:true}});
    if(pathname==='/api/boards'){
     if(!user.permissions.includes('inventory.view'))return json({message:'查看权限已撤销'},403);
     const canViewPurchases=user.permissions.includes('purchase.view');
     return json({...boardOverview(state,plans,[],date,{canViewPurchases,canViewImages:true}),revision,today:date,userId:user.id,canEdit:user.permissions.includes('inventory.assign'),canMount:user.permissions.includes('tap.mount'),canFinish:user.permissions.includes('tap.finish'),canManageTap:['tap.pause','tap.temporary','tap.abnormal','tap.finish'].some(permission=>user.permissions.includes(permission)),canOpenCatalog:true,canOpenPreparation:true});
    }
    if(pathname==='/api/operations-observation')return json({enabled:false,modules:{},identityKey:''});
    if(pathname==='/api/feedback/notifications')return json({me:user,notifications:[],unreadCount:0});
    return json({},404);
   }
   if(method==='POST'&&pathname==='/api/store'){
    try{
     const {type,payload,revision:submitted}=req.postDataJSON();
     assert(['mount','boardReserveMount','pause','resume','finish','temporary','abnormal'].includes(type));
     if(type==='mount'||type==='boardReserveMount') assert.equal(payload.tap,undefined,'A board action does not submit an inferred physical tap');
     assert(req.headers()['idempotency-key']);
     assert.equal(submitted,revision);
     assert(requiredCommandPermissions(type,payload,state,user).every(permission=>user.permissions.includes(permission)));
     const applied=command(state,type,payload,user,storeNow);
     state=applied.state;revision++;storeWrites.push({type,kegId:payload.kegId});
     return json({state,revision,me:user,result:applied.result});
    }catch(error){errors.push(error.message);return json({message:error.message,executionStatus:'rejected'},409);}
   }
   if(method==='POST'&&pathname==='/api/succession'){
    try{
     const input=req.postDataJSON();
     assert.equal(req.headers()['x-board-user-id'],user.id);
     assert(user.permissions.includes('inventory.assign'));
     assert.equal(input.source,'board');assert.equal(input.revision,revision);
     assertBoardSelection(input,state,plans,date);
     const checked=checkedPlanInput(input,state,plans,date,true);
     const historyEntry={action:input.action,at,after:{nextBeerId:checked.nextBeerId}};
     const plan={slotId:checked.slot.id,version:input.version+1,nextBeerId:checked.nextBeerId,boardSelection:input.source==='board'&&input.action==='save',liters:null,supply:null,expectedOn:'',history:[...(checked.old?.history||[]),historyEntry]};
     if(checked.old)plans.splice(plans.indexOf(checked.old),1,plan);else plans.push(plan);
     mockedWrites.push(input.action);return json({ok:true,message:'合成接续已保存',revision:++revision});
    }catch(error){errors.push(error.message);return json({message:'合成校验失败'},409);}
   }
  }
  if(method==='GET'&&url.origin===origin&&(['/boards','/','/orders','/preparation','/tap-control'].includes(pathname)||pathname.startsWith('/_next/static/')||pathname.startsWith('/brand/')||pathname==='/_next/image'&&/^\/brand\/[\w.-]+$/.test(url.searchParams.get('url')||'')||['/favicon.ico','/favicon.svg','/manifest.webmanifest'].includes(pathname))){
   realPaths.add(pathname);return route.continue();
  }
  blocked.push({method,pathname});return route.abort();
 });
 const page=await context.newPage();page.setDefaultTimeout(30000);
 await page.clock.setFixedTime(new Date(Date.parse(at)+51*3_600_000));
 page.on('dialog',dialog=>dialog.accept());
 page.on('pageerror',error=>errors.push(error.message));
 const response=await page.goto(origin+'/boards',{waitUntil:'domcontentloaded'});
 assert.equal(response.status(),200);assert.equal(new URL(page.url()).origin,origin);
 const documentHtml=await response.text();
 assert(documentHtml.includes('\\"b\\":\\"'+build+'\\"'),'Expected Build ID is present in the deployed page flight payload');
 await page.locator('[data-build-commit="'+commit+'"]').waitFor({state:'attached'});
 const nav=page.getByRole('navigation',{name:'系统导航',exact:true});
 if(process.env.BOARD_UI_SCOPE!=='boards')await scenario('部署页面的构建标识、五项导航和更多',async()=>{
  await page.locator('[data-build-commit="'+commit+'"]').waitFor({state:'attached'});
  assert.deepEqual(await nav.locator('.system-navigation-primary .system-navigation-title').allTextContents(),['语音工作台','订购单','订购日历','酒款准备','酒板概况','营业日报']);
  assert.equal(await nav.locator('[aria-current=page]').innerText(),'酒板概况');
  const toggle=nav.getByRole('button',{name:'更多',exact:true});await toggle.click();
  await nav.getByText('接续准备',{exact:true}).waitFor();await nav.getByText('总库存',{exact:true}).waitFor();await toggle.click();
 });
 const dimensions=[],centers=[];
 async function checkTabs(){
  for(const name of ['在枪状态','在库状态','预定状态']){
   await tab(page,name).click();
   const result=await page.evaluate(()=>{
    const tabs=document.querySelector('.board-state-tabs');
    const rect=tabs.getBoundingClientRect(),workspace=document.querySelector('.board-workspace').getBoundingClientRect();
    const refresh=document.querySelector('.board-refresh'),refreshBox=refresh.getBoundingClientRect();
    const textOffsets=Array.from(tabs.children,button=>{
     const r=button.getBoundingClientRect(),range=document.createRange();
     range.selectNodeContents(button);
     const text=range.getBoundingClientRect();
     return Math.abs((text.left+text.right-r.left-r.right)/2);
    });
    return {groupOffset:Math.abs((rect.left+rect.right-workspace.left-workspace.right)/2),textOffsets,refreshVisible:refreshBox.left>=rect.right&&refreshBox.right<=innerWidth&&refreshBox.width>=40};
   });
   assert(result.groupOffset<=1&&result.textOffsets.every(d=>d<=1)&&result.refreshVisible,JSON.stringify(result));
   centers.push({viewport:page.viewportSize(),name,...result});
  }
  await tab(page,'在枪状态').click();
 }
 const rail=page.locator('.board-live-rail');
 const slotRow=id=>rail.locator('.board-live-card').filter({has:page.locator('#board-slot-'+id)});
 const nextChoice=id=>slotRow(id).locator('button.board-live-next');
 const dialog=page.getByRole('dialog');
 const mountEntry=id=>page.locator('#board-slot-'+id);
 const currentName=id=>slotRow(id).locator('.board-live-name');
 let navigationCount=0,openingNavigation=0;
 page.on('request',request=>{
  if(request.isNavigationRequest()&&request.frame()===page.mainFrame()) navigationCount++;
 });
 async function openAction(trigger,{keyboard=false}={}){
  openingNavigation=navigationCount;
  if(keyboard){await trigger.focus();await page.keyboard.press('Enter');}
  else await trigger.click();
  await dialog.waitFor();
  assert.equal(new URL(page.url()).pathname,'/boards');
  assert.equal(navigationCount,openingNavigation,'Opening an operation keeps the board document');
 }
 async function checkReturned(id){
  await dialog.waitFor({state:'hidden'});
  await page.waitForFunction(id=>{
   const trigger=document.getElementById('board-slot-'+id);
   return trigger && trigger===document.activeElement;
  },id);
  assert.equal(new URL(page.url()).pathname,'/boards');
  assert.equal(navigationCount,openingNavigation,'Closing an operation keeps the board document');
 }
 async function checkLockedReserve(id){
  const select=dialog.getByLabel('选择酒桶（按到期日期排序）');
  if(await select.count()){
   assert.equal(await select.inputValue(),id);
   const selectable=await select.locator('option').evaluateAll(options=>options.filter(option=>option.value&&!option.disabled).map(option=>option.value));
   assert(await select.isDisabled()||selectable.length===1&&selectable[0]===id,'Only the displayed physical reserve may be used');
  }else{
   await dialog.getByText(new RegExp(id)).first().waitFor();
  }
 }
 async function verifyMountPreview(slot,kegId,previousKegId){
  const preview=dialog.getByLabel('上枪后的酒板');
  await preview.waitFor();
  const text=await preview.innerText();
  assert(text.includes(slot)&&text.includes(kegId),'The preview identifies the sales position and upcoming keg');
  if(previousKegId) assert(text.includes(previousKegId),'The replacement preview identifies the outgoing keg');
  assert.equal(await dialog.getByLabel('酒头编号').isVisible(),false,'Physical number is initially collapsed');
 }
 async function submitAction(name){
  const correction=dialog.getByLabel('补录原因');
  if(await correction.isVisible()) await correction.fill('合成营业记录核对');
  const saved=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/store'&&res.request().method()==='POST');
  await dialog.getByRole('button',{name,exact:true}).click();
  const result=await saved;
  assert.equal(result.status(),200,await result.text().then(text=>JSON.parse(text).message||'Synthetic command succeeded'));
 }
 async function checkBoardLayout(){
  await page.locator('#board-slot-D5').waitFor({state:'attached'});
  const boards=await rail.locator('.board-live-browser').evaluateAll(elements=>elements.map(board=>{
   const bounds=board.getBoundingClientRect();
   const rows=Array.from(board.querySelectorAll('.board-live-card'),card=>{
    const rect=card.getBoundingClientRect();
    const info=card.querySelector('.board-live-info');
    const range=document.createRange();
    range.selectNodeContents(info);
    const textFits=Array.from(range.getClientRects()).every(r=>r.left>=rect.left-1&&r.right<=rect.right+1&&r.top>=rect.top-1&&r.bottom<=rect.bottom+1);
    const text=selector=>card.querySelector(selector)?.textContent.trim()||'';
    const details=card.querySelector('.board-live-detail-trigger');
    const action=card.querySelector('.board-live-next').getBoundingClientRect();
    const detailBox=details.getBoundingClientRect();
    return {actionOnRight:action.left>=detailBox.right-1 && action.right<=rect.right+1 && action.width>=44 && action.height>=44,name:text('.board-live-name'),state:text('.board-live-state'),
     visibleText:card.innerText,leftBeerDetails:details.querySelectorAll('.board-artwork,.board-live-style,.board-live-stock').length,
     reserveName:text('.board-next-name'),reserve:text('.board-next-label'),next:text('.board-live-next'),id:details.id,top:rect.top,bottom:rect.bottom,left:rect.left,width:rect.width,height:rect.height,
     overflow:info.scrollWidth-info.clientWidth,textFits};
   });
   return {left:bounds.left,right:bounds.right,top:bounds.top,width:bounds.width,rows,summary:Array.from(board.querySelectorAll('.board-live-summary > span'),item=>item.textContent)};
  }));
  const expected=boardOverview(state,plans,[],date,{canViewPurchases:true,canViewImages:true}).boards;
  assert.equal(boards.length,4);
  assert.equal(await rail.getByRole('button',{name:/^(上枪|下枪|售罄下枪|暂停供应|恢复供应|售罄并换桶)$/}).count(),0);
  const railBox=await rail.boundingBox();
  const visibleBoards=boards.filter(board=>board.left>=railBox.x-2&&board.right<=railBox.x+railBox.width+2);
  const viewportWidth=page.viewportSize().width;
  if(viewportWidth===1920)assert.equal(visibleBoards.length,2,'Two detailed boards fit on a wide desktop');
  if(viewportWidth<=390)assert.equal(visibleBoards.length,1,'One complete board fits on a phone');
  boards.forEach((board,index)=>{
   const previous=boards[index-1];
   if(previous){
    assert.equal(board.top,previous.top);
    assert(board.left>=previous.right-1,'Boards follow each other horizontally');
   }
   assert.equal(board.rows.length,5);
   const live=expected[index].live;
   assert.deepEqual(board.summary,['5 个销售位','供应中 '+live.filter(r=>r.current&&!r.current.paused).length,'暂停 '+live.filter(r=>r.current?.paused).length,'缺备款 '+live.filter(r=>!r.reserve).length]);
   board.rows.forEach((row,i)=>{
    assert.equal(row.id,'board-slot-'+'ABCD'[index]+(i+1));
    assert(row.actionOnRight,'Selection occupies its own right-hand target: '+row.id);
    assert(row.state&&row.reserve&&row.next,'Slot state and backup remain visible: '+row.id);
    const projected=expected[index].live[i];
    if(projected.current) assert.equal(row.state,projected.current.paused?'暂停供应':'供应中');
    const visibleBeer=projected.current?.beer||projected.waiting?.beer;
    assert.doesNotMatch(row.visibleText,/K-[0-9]{6}/,'Internal keg IDs remain out of the overview');
    if(visibleBeer) assert.match(row.visibleText,/同款在库/);
    assert.equal(row.name,visibleBeer?.name||'','Left beer is the actual or promoted keg: '+row.id);
    if(!visibleBeer) assert.equal(row.leftBeerDetails,0,'An empty slot has no artwork, style or stock count: '+row.id);
    if(projected.reserve) assert.equal(row.reserveName,projected.reserve.beer.name,'Right side retains its physical backup: '+row.id);
    assert(row.height>=44&&row.width>row.height,'Each slot is a full-width touch target');
    assert(row.textFits&&row.overflow<=1,'Text fits the row without independent scrolling: '+row.id);
    if(i){
     assert(Math.abs(row.left-board.rows[0].left)<=1);
     assert(row.top>=board.rows[i-1].bottom-1,'Slots follow each other vertically');
    }
   });
  });
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  dimensions.push({viewport:page.viewportSize(),boards});
 }
 async function dragCard(card,axis){
  await card.scrollIntoViewIfNeeded();
  const rect=await card.boundingBox();
  const x=rect.x+rect.width*.8,y=rect.y+rect.height/2;
  const endX=axis==='horizontal'?Math.max(4,x-180):x;
  const endY=axis==='vertical'?Math.max(4,y-150):y;
  const cdp=await context.newCDPSession(page);
  try{
   await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
   for(let step=1;step<=10;step++){
    const point={x:x+(endX-x)*step/10,y:y+(endY-y)*step/10};
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point]});
   }
   await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  }finally{await cdp.detach();}
 }
 async function checkArtwork() {
  for (const id of ['A1','A2']) {
   const image=page.locator('#board-slot-'+id+' .board-artwork img');
   await image.scrollIntoViewIfNeeded();
   const result=await image.evaluate(async element=>{
    await element.decode();
    const frame=element.parentElement.getBoundingClientRect();
    const box=element.getBoundingClientRect();
    const request=new URL(element.currentSrc);
    return {
     decoded:element.naturalWidth>0 && element.naturalHeight>0,
     thumbnail:request.pathname==='/_next/image' && Number(request.searchParams.get('w'))<=192,
     contained:box.width>=30 && box.height>=36 && box.top>=frame.top && box.bottom<=frame.bottom+1 && box.left>=frame.left && box.right<=frame.right+1
    };
   });
   assert.deepEqual(result,{decoded:true,thumbnail:true,contained:true},'Decoded fixed artwork fits inside '+id);
  }
 }
 await scenario('桌面每屏双板、板内五个销售位及酒款和库存联动',async()=>{
  await page.setViewportSize({width:1920,height:960});
  await checkTabs();await checkBoardLayout();
  const a1=page.locator('#board-slot-A1'),a4=page.locator('#board-slot-A4');
  assert.match(await a1.locator('.board-live-state').innerText(),/暂停/);
  assert.match(await a1.locator('.board-live-name').innerText(),/正常人/);
  await checkArtwork();
  const emptySlot=slotRow('B3');
  const fixedMaster=state.beers.find(beer=>beer.id==='fixed-maao');
  assert.equal(await emptySlot.locator('.board-next-name').innerText(),'待选备款');
  assert.doesNotMatch(await page.locator('#board-slot-B3').innerText(),new RegExp(fixedMaster.name));
  const d1=slotRow('D1');
  assert.match(await d1.locator('.board-next-label').innerText(),/缺备款/);
  assert.equal(await d1.locator('.board-next-name').innerText(),'待选备款');
  assert.equal(await d1.locator('.board-live-timing').count(),0);
  assert.equal(await a1.locator('.board-mount-start time').getAttribute('datetime'),state.sessions[0].start);
  assert.match(await a1.locator('.board-mount-start').innerText(),/11.10.*10:00/);
  await a1.locator('.board-mount-elapsed').getByText('2天 3小时',{exact:true}).waitFor();
  assert.match(await page.locator('#board-slot-A2 .board-live-state').innerText(),/供应中/);
  assert.match(await page.locator('#board-slot-D1 .board-live-state').innerText(),/尚未上枪/);
  assert.equal(await a4.locator('.board-live-style').innerText(),'桶陈琥珀艾尔');
  assert.equal(await page.locator('#board-slot-A5 .board-live-style').count(),0,'Unclassified beer has no style label');
  assert.equal(await d1.locator('.board-live-meta').count(),0,'Empty open slot has no slot-rule fallback label');
  assert.doesNotMatch(await page.locator('#board-slot-A5').innerText(),/待分类|传统风味/);
  await page.mouse.move(0,0);await page.screenshot({path:path.join(evidence,'boards-desktop.png')});
  const current=state.beers.find(b=>b.id===rotating[0].id);
  apply('beerSave',{...current,styleLabel:'琥珀艾尔新版'});
  await page.getByRole('button',{name:'刷新酒板',exact:true}).click();
  await a4.getByText('琥珀艾尔新版',{exact:true}).waitFor();
  const outgoing=state.sessions.find(s=>s.slot==='A5'&&!s.end);
  const a5=slotRow('A5');
  await a5.locator('.board-next-name').filter({hasText:rotating[2].name}).waitFor();
  assert.doesNotMatch(await a5.innerText(),new RegExp(a5Backup.id));
  await openAction(currentName('A5'));
  await dialog.getByText(new RegExp(outgoing.kegId)).first().waitFor();
  await dialog.getByRole('button',{name:'售罄下枪',exact:true}).click();
  await dialog.getByRole('button',{name:/^仅售罄下枪/}).click();
  await submitAction('确认售罄下枪');
  await checkReturned('A5');
  await a5.locator('.board-live-state').filter({hasText:'待上枪'}).waitFor();
  assert.equal(await a5.locator('.board-live-name').innerText(),rotating[2].name);
  assert.equal(await a5.locator('.board-live-timing').count(),0,'A promoted reserve has no mount time before confirmation');
  assert.doesNotMatch(await a5.locator('.board-live-next').innerText(),new RegExp(a5Backup.id));
  const returning=state.kegs.find(keg=>keg.beerId===rotating[1].id&&keg.status==='ready');
  assert(returning && returning.id!==outgoing.kegId,'The previous beer returns only through another physical keg');
  await a5.locator('.board-next-name').filter({hasText:rotating[1].name}).waitFor();
  assert.doesNotMatch(await a5.innerText(),new RegExp(returning.id));
  const remountAt='2026-11-10T04:00:00.000Z';
  storeNow=remountAt;
  // The physical reserve and the promoted keg have different IDs at this point.
  await nextChoice('A5').click();
  await dialog.locator('.board-next-status').filter({hasText:returning.id}).waitFor();
  await dialog.getByRole('button',{name:'取消编辑'}).click();
  await dialog.waitFor({state:'hidden'});
  await openAction(currentName('A5'));
  const kegSelect=dialog.getByLabel('选择酒桶（按到期日期排序）');
  await kegSelect.waitFor();
  assert.equal(await kegSelect.inputValue(),a5Backup.id,'Promoted physical keg is preselected');
  assert.equal(await dialog.getByLabel('酒头编号').isVisible(),false);
  await verifyMountPreview('A5',a5Backup.id);
  await dialog.getByRole('checkbox',{name:/已核对酒桶与酒板/}).check();
  await submitAction('确认上枪');
  await checkReturned('A5');
  await page.locator('#board-slot-A5').getByText(rotating[2].name,{exact:true}).waitFor();
  await page.locator('#board-slot-A5').getByText('淡色艾尔',{exact:true}).waitFor();
  await a5.locator('.board-live-state').filter({hasText:/^供应中$/}).waitFor();
  await a5.locator('.board-mount-elapsed b').filter({hasText:'2天 1小时'}).waitFor();
  assert.equal(await a5.locator('.board-mount-start time').getAttribute('datetime'),remountAt);
  assert.doesNotMatch(await a5.innerText(),new RegExp(returning.id));
  assert.equal(await a5.locator('.board-next-name').innerText(),rotating[1].name);

  const firstBoard=rail.locator('.board-live-browser').first();
  await firstBoard.getByRole('button',{name:'查看B板'}).click();
  assert.equal(await page.locator('h2:focus').textContent(),'B板');
  await rail.focus();await page.keyboard.press('Home');
  await page.setViewportSize({width:1150,height:820});
  const draggable=nextChoice('A2');await draggable.scrollIntoViewIfNeeded();
  const box=await draggable.boundingBox(),x=box.x+box.width*.75,y=box.y+box.height/2;
  const start=await rail.evaluate(el=>el.scrollLeft);
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x-150,y,{steps:12});await page.mouse.up();
  assert((await rail.evaluate(el=>el.scrollLeft))>start+50,'Dragging a slot scrolls across boards');
  assert.equal(await page.getByRole('dialog').count(),0);
  await rail.focus();await page.keyboard.press('Home');await page.waitForFunction(()=>document.querySelector('.board-live-rail').scrollLeft<=1);
  await page.keyboard.press('End');await page.waitForFunction(()=>{const el=document.querySelector('.board-live-rail');return el.scrollLeft>=el.scrollWidth-el.clientWidth-1;});
  const writesBeforeCancel=storeWrites.length;
  assert.equal(await rail.locator('.board-live-mount').count(),0);
  await openAction(page.locator('#board-slot-D5'),{keyboard:true});
  await dialog.getByRole('heading',{name:'核对酒板并上枪',exact:true}).waitFor();
  assert.equal(await dialog.getByLabel('选择酒桶（按到期日期排序）').inputValue(),'','An empty slot has no fictitious keg');
  await page.keyboard.press('Escape');
  await checkReturned('D5');
  assert.equal(storeWrites.length,writesBeforeCancel,'Canceling an empty slot mount makes no inventory change');
  await tab(page,'在库状态').click();
  const list=page.locator('.board-column-list').first();assert.equal(await list.locator('.board-beer-card').count(),7);
  assert(await list.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollHeight>el.clientHeight;}));
  await tab(page,'预定状态').click();await page.getByText('未收 3 桶',{exact:true}).waitFor();
  await tab(page,'在枪状态').click();
 });
 await scenario('详情编辑取消、右侧直接选酒、保存回读、置顶及取消联动',async()=>{
  const row=page.getByRole('dialog'),action=nextChoice('A1'),a1=slotRow('A1');
  await openAction(currentName('A1'));
  await dialog.getByRole('button',{name:'更换备款',exact:true}).click();
  await page.locator('.board-slot-detail').getByRole('button',{name:'取消编辑'}).click();
  await page.locator('.jb-dialog .jb-actions').waitFor();
  assert.equal(await page.locator('.jb-dialog .jb-actions button').count(),4);
  assert.deepEqual(mockedWrites,[]);
  await page.keyboard.press('Escape');
  await checkReturned('A1');
  await action.click();
  await row.getByRole('button',{name:'取消编辑'}).click();
  await row.waitFor({state:'hidden'});
  const reserve=a1.locator('.board-next-name'),stock=action.locator('.board-live-stock');
  const actualKegs=structuredClone(state.kegs);
  await reserve.filter({hasText:'正常人'}).waitFor();
  await action.focus();await page.keyboard.press('Enter');
  const search=row.getByRole('textbox',{name:/搜索.*下一款酒款/});
  await search.fill('正常人');
  await row.getByRole('option',{name:/正常人/}).click();
  assert.deepEqual(mockedWrites,[],'Selection remains a draft until confirmed');
  await row.getByRole('button',{name:'核对预选'}).click();
  assert.deepEqual(mockedWrites,[],'Review alone performs no write');
  await row.getByRole('button',{name:'确认保存预选'}).click();
  await row.waitFor({state:'hidden'});
  await action.getByText('更换备款',{exact:true}).waitFor();
  await action.filter({hasText:'正常人'}).waitFor();
  await stock.filter({hasText:'在库 2 桶'}).waitFor();
  await reserve.filter({hasText:'正常人'}).waitFor();
  assert.deepEqual(state.kegs,actualKegs,'Selecting a next beer does not add or assign any keg');
  await tab(page,'在库状态').click();
  await page.locator('.board-beer-card').first().getByText('已预选',{exact:true}).waitFor();
  await page.reload();
  await nextChoice('A1').filter({hasText:'正常人'}).filter({hasText:'已备妥'}).waitFor();
  await stock.filter({hasText:'在库 2 桶'}).waitFor();
  await reserve.filter({hasText:'正常人'}).waitFor();

  const eligible=state.kegs.filter(keg=>keg.status==='ready'&&keg.beerId==='fixed-normal');
  assert.equal(eligible.length,2);
  for(const keg of eligible)apply('kegEdit',{kegId:keg.id,produced:keg.produced,arrived:'2026-11-02',expires:'2026-11-05',reason:'合成到期核对'});
  await page.getByRole('button',{name:'刷新酒板',exact:true}).click();
  await reserve.filter({hasText:'待选备款'}).waitFor();
  assert.match(await action.locator('.board-next-label').innerText(),/缺备款/,'Expired stock cannot be presented as a reserve');
  for(const keg of eligible)apply('kegEdit',{kegId:keg.id,produced:keg.produced,arrived:keg.arrived,expires:keg.expires,reason:'恢复合成日期'});
  await page.getByRole('button',{name:'刷新酒板',exact:true}).click();
  await stock.filter({hasText:'在库 2 桶'}).waitFor();
  await openAction(currentName('A1'));
  await dialog.getByRole('button',{name:'取消安排',exact:true}).click();
  await page.locator('.board-slot-detail').getByRole('button',{name:'确认取消安排'}).click();
  await page.locator('.board-slot-detail').waitFor({state:'hidden'});
  await page.locator('.jb-dialog .jb-success').waitFor();
  await dialog.getByRole('button',{name:'取消安排',exact:true}).waitFor({state:'detached'});
  await page.keyboard.press('Escape');
  await row.waitFor({state:'hidden'});
  await reserve.filter({hasText:'正常人'}).waitFor();
  await stock.filter({hasText:'在库 2 桶'}).waitFor();
  await tab(page,'在库状态').click();assert.equal(await page.getByText('已预选',{exact:true}).count(),0);
  assert.deepEqual(mockedWrites,['save','cancel']);

  apply('beerSave',{name:'合成未标果泥 20L',brewery:'验收酒厂',style:'其他',origin:'中国',abv:'5',board:'',tags:[]});
  const untagged=state.beers.at(-1);receive(untagged.id,1);
  apply('beerSave',{name:'合成已占桶 20L',brewery:'验收酒厂',style:'其他',origin:'中国',abv:'5',board:'special',tags:['酸']});
  const claimed=state.beers.at(-1);receive(claimed.id,1);
  const claimedKeg=state.kegs.find(k=>k.beerId===claimed.id);
  apply('assign',{slot:'D2',kegId:claimedKeg.id,ruleConfirmed:true});
  await tab(page,'在枪状态').click();
  await page.getByRole('button',{name:'刷新酒板',exact:true}).click();
  await nextChoice('D1').click();
  const selectable=row.getByRole('option',{name:new RegExp(untagged.name)});
  const unavailable=row.getByRole('option',{name:new RegExp(claimed.name)});
  await selectable.waitFor();await unavailable.waitFor();
  assert(await selectable.isEnabled(),'Stock with unknown board and no fruit tags stays selectable');
  assert(await unavailable.isDisabled(),'Stock held by another position stays visible and disabled');
  assert.match(await unavailable.innerText(),/已占|不可|其他销售位|占用|已分配|安排/);
  assert(await row.getByRole('option',{name:/正常人/}).isEnabled(),'Free inventory from other boards stays selectable');
  await selectable.click();
  assert.equal(await row.getByRole('checkbox').count(),0,'Choosing a beer has no style or origin confirmation');
  await row.getByRole('button',{name:'核对预选'}).click();
  await row.getByRole('button',{name:'确认保存预选'}).click();
  await row.waitFor({state:'hidden'});
  await slotRow('D1').locator('.board-next-name').filter({hasText:untagged.name}).waitFor();
  await mountEntry('D1').filter({hasText:'尚未上枪'}).waitFor();
  assert.deepEqual(mockedWrites,['save','cancel','save']);
  const explicitKeg=state.kegs.find(keg=>keg.beerId==='fixed-maao'&&keg.status==='ready');
  apply('assign',{slot:'B3',kegId:explicitKeg.id});
 });
 await scenario('390px 触控布局与权限收回',async()=>{
  await page.setViewportSize({width:390,height:844});await tab(page,'在枪状态').click();
  for(const [width,height] of [[390,844],[375,667],[360,740]]){
   await page.setViewportSize({width,height});await page.reload();
   await checkTabs();await checkBoardLayout();await checkArtwork();
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await page.mouse.move(0,0);if(width===390)await page.screenshot({path:path.join(evidence,'boards-mobile.png')});
   await dragCard(nextChoice('A4'),'horizontal');
   await page.waitForFunction(()=>document.querySelector('.board-live-rail').scrollLeft>20);
   assert.equal(await page.getByRole('dialog').count(),0);
   if(width===375){
    await openAction(page.locator('#board-slot-D5'));
    await dialog.getByRole('heading',{name:'核对酒板并上枪',exact:true}).waitFor();
    await page.keyboard.press('Escape');await checkReturned('D5');
   }else{
    const stock=state.kegs.find(k=>k.beerId==='fixed-maao'&&k.status==='ready');
    await openAction(mountEntry('B3'));
    await checkLockedReserve(stock.id);
    const bounds=await dialog.boundingBox();assert(bounds.x>=-1&&bounds.x+bounds.width<=width+1,'Mobile operation dialog fits the viewport');
    await page.keyboard.press('Escape');await checkReturned('B3');
   }
  }
  await page.setViewportSize({width:375,height:490});
  await page.reload();const a3=page.locator('#board-slot-A3');
  await a3.scrollIntoViewIfNeeded();
  const before=await a3.boundingBox();
  await dragCard(a3,'vertical');
  await page.waitForFunction(top=>document.getElementById('board-slot-A3').getBoundingClientRect().top<top-8,before.y);
  assert.equal(await rail.evaluate(el=>el.scrollLeft),0);
  assert.equal(await page.getByRole('dialog').count(),0);
  user={...owner,permissions:['beer.view','inventory.view','tap.mount']};await page.reload();
  await mountEntry('B3').waitFor();
  assert.match(await mountEntry('B3').getAttribute('aria-label'),/办理上枪/);
  assert.match(await mountEntry('A1').getAttribute('aria-label'),/销售位详情/,'A mount-only account cannot replace a bound keg');
  user={...owner,permissions:['beer.view','inventory.view']};await page.reload();
  await page.locator('#board-slot-A1').waitFor({state:'attached'});
  assert.equal(await rail.locator('button.board-live-next').count(),0,'Read-only role has no selection actions');
  assert.equal(await rail.locator('.board-live-next').count(),20,'Read-only role retains the next-beer summaries');
  assert.equal(await rail.getByRole('button',{name:'上枪',exact:true}).count(),0,'Read-only users do not see a mount action');
  await page.locator('#board-slot-B3').click();
  await dialog.locator('.board-next-name').filter({hasText:'马傲五星拉格'}).waitFor();
  assert.equal(await dialog.locator('.board-current').count(),0);
  await page.keyboard.press('Escape');
  await page.locator('#board-slot-A1').click();
  await dialog.waitFor();
  assert.equal(new URL(page.url()).pathname,'/boards');
  assert.equal(await page.getByRole('button',{name:'选择下一款'}).count(),0);
  assert.equal(await page.getByRole('button',{name:'恢复供应',exact:true}).count(),0);
  await page.keyboard.press('Escape');
  await tab(page,'预定状态').click();assert.equal(await page.getByText('查看预定数据需要订购和供应商查看权限。',{exact:true}).count(),4);
  user={...user,permissions:['beer.view']};await page.evaluate(()=>window.dispatchEvent(new Event('taproom:refresh')));
  await page.getByRole('alert').filter({hasText:/查看权限已撤销|当前账号无法查看此页面/}).first().waitFor();
  assert.equal(await page.locator('.board-column').count(),0);
 });
 user=owner;await page.setViewportSize({width:1440,height:960});
 await scenario('销售位直达暂停恢复、保留余酒和异常下枪',async()=>{
  await page.reload();
  await page.locator('#board-slot-A1').waitFor();
  await openAction(currentName('A1'));
  await dialog.getByRole('button',{name:'恢复供应',exact:true}).click();
  const writesAtCancel=storeWrites.length;
  await page.keyboard.press('Escape');await checkReturned('A1');
  assert.equal(storeWrites.length,writesAtCancel,'Canceling a supply operation makes no inventory change');
  async function maintain(id,action,confirm,reason){
   await openAction(currentName(id));
   await dialog.getByRole('button',{name:action,exact:true}).click();
   if(reason) await dialog.getByLabel('原因',{exact:true}).fill(reason);
   await submitAction(confirm);
   await checkReturned(id);
  }
  await maintain('A1','恢复供应','确认恢复供应');
  await slotRow('A1').locator('.board-live-state').filter({hasText:'供应中'}).waitFor();
  await maintain('A1','暂停供应','确认暂停','合成检修');
  await slotRow('A1').locator('.board-live-state').filter({hasText:'暂停供应'}).waitFor();
  const ended=id=>state.sessions.findLast(session=>session.slot===id);
  await maintain('A2',/^临时下枪/,'确认临时下枪','合成留存余酒');
  assert.equal(ended('A2').endKind,'temporary');
  assert.equal(state.kegs.find(keg=>keg.id===ended('A2').kegId).status,'partial');
  await maintain('A3',/^异常下枪/,'确认异常下枪','合成异常核对');
  assert.equal(ended('A3').endKind,'abnormal');
  assert.equal(state.kegs.find(keg=>keg.id===ended('A3').kegId).status,'hold');
  await openAction(mountEntry('B3'));
  const assigned=state.kegs.find(keg=>keg.beerId==='fixed-maao'&&keg.status==='ready');
  assert.equal(assigned.slot,'B3');
  await checkLockedReserve(assigned.id);
  assert.equal(await dialog.getByLabel('酒头编号').isVisible(),false);
  await verifyMountPreview('B3',assigned.id);
  await dialog.screenshot({path:path.join(evidence,'boards-mount-preview.png')});
  await dialog.getByRole('checkbox',{name:/已核对酒桶与酒板/}).check();
  await submitAction('确认上枪');
  await checkReturned('B3');
  await page.locator('#board-slot-B3 .board-live-state').filter({hasText:/^供应中$/}).waitFor();
  assert.equal(await page.locator('#board-slot-B3 .board-live-name').innerText(),'马傲五星拉格');
  const before=state.sessions.find(session=>session.slot==='A5'&&!session.end);
  const target=boardOverview(state,plans,[],date).boards[0].live.find(row=>row.slot.id==='A5').reserve;
  assert(target && target.kegId!==before.kegId);
  await openAction(currentName('A5'));
  await dialog.getByRole('button',{name:'售罄下枪',exact:true}).click();
  await dialog.getByRole('button',{name:/^售罄并换桶/}).click();
  await checkLockedReserve(target.kegId);
  await verifyMountPreview('A5',target.kegId,before.kegId);
  await dialog.screenshot({path:path.join(evidence,'boards-replacement-preview.png')});
  const confirmSwap=dialog.getByRole('button',{name:'确认售罄并换桶',exact:true});
  assert(await confirmSwap.isDisabled(),'A swap needs explicit confirmation');
  await dialog.getByLabel(/确认.*售罄/).check();
  assert.equal(await dialog.getByLabel('确认酒款符合此销售位的要求').count(),0);
  await dialog.getByRole('checkbox',{name:/已核对酒桶与酒板/}).check();
  await submitAction('确认售罄并换桶');
  await checkReturned('A5');
  const now=state.sessions.find(session=>session.slot==='A5'&&!session.end);
  assert.equal(now.kegId,target.kegId);assert.equal(now.tap,before.tap);
  assert.equal(state.sessions.find(session=>session.id===before.id).endKind,'finish');
  assert.deepEqual(storeWrites.map(write=>write.type),['finish','mount','resume','pause','temporary','abnormal','boardReserveMount','boardReserveMount']);
 });

 async function openWorkspace(url){
  const response=await page.goto(origin+url,{waitUntil:'domcontentloaded'});
  assert.equal(response.status(),200);
  assert((await response.text()).includes('\\"b\\":\\"'+build+'\\"'),'Workspace uses the deployed build');
  await page.locator('[data-build-commit="'+commit+'"]').waitFor({state:'attached'});
  await page.getByRole('group',{name:'工作区通用操作'}).waitFor();
 }
 if(process.env.BOARD_UI_SCOPE!=='boards'){
 await scenario('语音工作台显示共用抬头与需求输入',async()=>{
  await openWorkspace('/tap-control');
  await page.locator('header').getByRole('heading',{name:'语音工作台',exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'语音工作台',exact:true}).count(),1);
  await page.locator('header').getByText('从订购到下枪，说出或输入需求，核对后继续办理。',{exact:true}).waitFor();
  await page.locator('#assistant-demand').waitFor();
 });
 await scenario('订购登记排在统计前，三个入口依次可办理',async()=>{
  await openWorkspace('/orders');
  const buttons=page.locator('.purchase-registration-actions');
  await buttons.getByRole('button',{name:'图片识别',exact:true}).waitFor();
  assert.deepEqual(await buttons.getByRole('button').allTextContents(),['图片识别','单款登记']);
  const totals=page.locator('.purchase-totals').first();
  assert((await buttons.boundingBox()).y<(await totals.boundingBox()).y);
  await buttons.getByRole('button',{name:'图片识别',exact:true}).click();
  await page.getByRole('heading',{name:'核对桶装酒订购信息'}).waitFor();
  await page.getByRole('button',{name:'关闭图片核对'}).click();
  await buttons.getByRole('button',{name:'单款登记',exact:true}).click();
  await page.getByRole('heading',{name:'登记单款订购'}).waitFor();
  await page.getByRole('form',{name:'订购单编辑'}).getByRole('button',{name:'取消',exact:true}).click();
  await page.locator('#preorder-create').click();
  await page.getByRole('region',{name:'多酒款订购单'}).waitFor();
 });
 await scenario('准备页读取同一酒款的所属酒板和四个可选分类',async()=>{
  await openWorkspace('/preparation?purchaseId='+encodeURIComponent(state.purchases[0].id));
  const select=page.getByRole('combobox',{name:'准备所属酒板'});
  await select.waitFor();assert.equal(await select.inputValue(),'resident');
  assert.deepEqual(await select.locator('option').allTextContents(),['待补所属酒板','A板','B板','C板','D板']);
 });
 await scenario('日报四板、历史文字和原样复制',async()=>{
  await openWorkspace('/?view=reports');
  await page.getByRole('region',{name:'四板营业日报'}).waitFor();
  assert.deepEqual(await page.locator('.daily-board h4').allTextContents(),['A板','B板','C板','D板']);
  assert.deepEqual(await page.locator('.daily-board h5').allTextContents(),Array.from({length:4},()=>['每日消耗','待采购']).flat());
  await page.getByText(legacyText,{exact:true}).waitFor();
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin});
  await page.locator('.report-item').first().getByRole('button',{name:'复制文字'}).click();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),state.reports.at(-1).text);
  await page.setViewportSize({width:390,height:844});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(evidence,'reports-mobile.png')});
 });
 }
 assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
 await writeFile(path.join(evidence,'boards-ui.json'),JSON.stringify({origin,commit,build,steps,dimensions,centers,realPaths:[...realPaths],businessCalls:'synthetic-in-browser',mockedWrites,storeWrites,errors,blocked},null,2)+'\n');
}finally{await browser.close();}
