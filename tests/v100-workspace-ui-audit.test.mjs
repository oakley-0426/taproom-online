// Professional workspace audit against an existing production build.
// Disposable loopback database only. Never uses a running user instance, real
// accounts, media devices, external providers, or payment/approval integrations.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {mkdir,readFile,writeFile,readdir} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {normalizeSupplierFields} from '../lib/supplier-intake-contract.mjs';

const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const uri=process.env.MONGODB_URI;
assert(uri&&['127.0.0.1','localhost','[::1]'].includes(new URL(uri).hostname),'Explicit loopback replica set required');
const envFiles=(await readdir(root)).filter(n=>/^\.env/i.test(n)&&n!=='.env.example');assert(envFiles.every(name=>name==='.env.local'),'Only the explicit DB-only validation marker is permitted');for(const name of envFiles)assert.equal((await readFile(path.join(root,name),'utf8')).trim(),'MONGODB_URI='+uri,'Only the explicitly supplied loopback DB URI may appear in the validation marker');
const database='taproom_v100_ws_'+randomUUID().replaceAll('-','');
const evidence=path.resolve(process.env.WORKSPACE_UI_AUDIT_EVIDENCE_DIR||'/tmp/'+database);
await mkdir(evidence,{recursive:true,mode:0o700});
const client=await new MongoClient(uri).connect(),db=client.db(database);
const hello=await db.admin().command({hello:1});assert(hello.setName&&hello.isWritablePrimary,'Writable replica set required');
const {createIndexes}=await import('../scripts/mongo.mjs');await createIndexes(db);
const listener=createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));
const base='http://127.0.0.1:'+port,buildId=(await readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim();
if(process.env.EXPECTED_BUILD_ID)assert.equal(buildId,process.env.EXPECTED_BUILD_ID);
const serverLog=createWriteStream(path.join(evidence,'server.log'),{mode:0o600});
const safeEnv=Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL','SYSTEMROOT'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...safeEnv,NODE_ENV:'production',MONGODB_URI:uri,MONGODB_DB:database,APP_SESSION_COOKIE_NAME:'workspace_audit_'+randomUUID().replaceAll('-','').slice(0,12),APP_DEPLOYMENT_ENV:'test',APP_SECURE_COOKIES:'false',NEXT_TELEMETRY_DISABLED:'1',V084_DEVELOPMENT_SERVICE_MODE:'synthetic',V084_DEVELOPMENT_BUILD_ID:buildId,SYSTEM_ASSISTANT_ENABLED:'false',TAP_CONTROL_TENCENT_ENABLED:'false',POSTER_COPY_ENABLED:'false',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false',FEEDBACK_HANDLER_USER_IDS:'admin'},stdio:['ignore','pipe','pipe']});
server.stdout.pipe(serverLog);server.stderr.pipe(serverLog);
const cases=[],errors=[],external=[],matrix=[],screenshots=[],contrastWarnings=[],nativeDialogs=[],layoutFailures=[],readabilityFailures=[],darkRegions=[],lightTextWarnings=[],catalogHitChecks=[];
const dialogActions=new WeakMap();
const preliminary=process.env.WORKSPACE_UI_AUDIT_CONTINUE_ON_FAILURE==='true';
const styleOverlay=process.env.WORKSPACE_UI_AUDIT_STYLE_OVERLAY?JSON.parse(await readFile(process.env.WORKSPACE_UI_AUDIT_STYLE_OVERLAY,'utf8')):null;
const auditScope=process.env.WORKSPACE_UI_AUDIT_SCOPE||'all';assert(['all','supplier','management','main','catalog','remaining'].includes(auditScope),'Audit scope must be all, supplier or management');
const widths=['supplier','catalog','remaining'].includes(auditScope)?[]:[1440,1280,820,390],supplierWidths=['management','main','catalog','remaining'].includes(auditScope)?[]:[1440,1280,390];
const password='Synthetic-Only-'+randomUUID()+'A1',changed='Synthetic-Changed-'+randomUUID()+'A1';
const names={owner:'audit_owner_'+randomUUID().slice(0,8),supplier:'audit_supplier_'+randomUUID().slice(0,8)};
const longName='合成 UI 巡检 / '+('LongUnbrokenName'.repeat(11));
const supplierName='合成界面巡检供应商 / '+('WorkspacePartner'.repeat(5));
const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10),month=today.slice(0,7);
const fields=(name=longName)=>normalizeSupplierFields({supplierName,contactName:'合成联系人',contactPhone:'13800000000',beerName:name,englishName:'Synthetic Workspace Audit Long Label',brewery:'合成巡检酒厂',style:'拉格',origin:'中国',abv:'4.5',description:'专用于隔离 UI 巡检的真实结构合成数据。'.repeat(8),liters:'20',packageSpec:'钢桶',orderedCount:'3',quotedPrice:'100.00'});
const routes=[
  ['assistant','/tap-control','语音工作台。','语音工作台'],
  ['orders','/orders','订购单','订购单'],
  ['preparation','/preparation','酒款信息确认','酒款准备'],
  ['succession','/succession','接续准备','接续准备'],
  ['beers','/?view=beers','酒款数据库','酒款数据库'],
  ['stock','/?view=stock','实物库存','实物库存'],
  ['taps','/?view=taps','酒头与在售','酒头与在售'],
  ['procurement','/procurement','订购单 · 准备与到货总览','订购单'],
  ['catalog','/catalog','酒款数据库 · 批量资料维护','酒款数据库'],
  ['boards','/?view=boards','酒头与在售','酒头与在售'],
  ['count','/?view=count','每周盘点','周盘点'],
  ['reports','/?view=reports','营业日报','营业日报与结束营业'],
  ['suppliers','/?view=suppliers','供应商管理',null],
  ['team','/team','员工与岗位权限',null],
  ['management','/system-management','系统管理',null],
  ['pricing','/pricing','临时算价','临时算价'],
  ['posters','/posters','每日上新海报','独立海报编辑'],
  ['feedback','/feedback','问题反馈','问题反馈'],
  ['account','/account','我的账号','我的账号'],
  ['supplier-accounts','/supplier-accounts','供应商账号',null],
  ['supplier-submissions','/supplier-submissions','供应商提交记录',null],
  ['settlements','/settlements','供应商付款与月结对账',null],
];
let browser,owner,supplier,anonymous,currentPage,supplierId,submissionId,purchaseId,longBeerId,readyId,holdId,activeId,pausedId;
async function until(run,message,timeout=25000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{if(await run())return;}catch(e){last=e;}await new Promise(r=>setTimeout(r,100));}throw Error(message+(last?': '+last.message:''));}
async function scenario(name,run){const start=Date.now(),prior=layoutFailures.length;try{await run();if(layoutFailures.length>prior)throw Error('Layout failures: '+layoutFailures.slice(prior).map(f=>f.name).join(', '));cases.push({name,status:'passed',milliseconds:Date.now()-start});console.log('PASS workspace audit: '+name);}catch(e){cases.push({name,status:'failed',error:e.message,milliseconds:Date.now()-start});if(!preliminary||!cases.some(c=>c.status==='passed'))throw e;process.exitCode=1;console.error('FAIL workspace audit: '+name+' '+e.message);}}
async function newPage(){const context=await browser.newContext({baseURL:base,viewport:{width:1440,height:1000},reducedMotion:'reduce',colorScheme:'dark'});await context.route('**/*',r=>{const u=r.request().url();if(/^https?:/.test(u)&&!u.startsWith(base+'/')){external.push(new URL(u).origin);return r.abort('blockedbyclient');}return r.continue();});if(styleOverlay)await context.addInitScript(overlays=>{document.addEventListener('DOMContentLoaded',()=>{const p=location.pathname,supplier=p==='/supplier'||p.startsWith('/supplier/'),style=document.createElement('style');style.textContent=supplier?overlays.supplier:overlays.main;document.head.append(style);});},styleOverlay);const p=await context.newPage();p.setDefaultTimeout(20000);p.on('pageerror',e=>errors.push(e.message));p.on('dialog',async d=>{const action=dialogActions.get(p)||'accept';nativeDialogs.push({type:d.type(),action});await d[action]();});return p;}
async function api(p,url,method='GET',body,status=200){const r=await p.request.fetch(base+url,{method,headers:{Origin:base,'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(body===undefined?{}:{data:body})});const text=await r.text();let data;try{data=JSON.parse(text);}catch{data=text;}assert.equal(r.status(),status,url+' '+JSON.stringify(data));return data;}
async function command(type,payload={}){const current=await api(owner,'/api/store');return api(owner,'/api/store','POST',{type,revision:current.revision,payload});}
async function stable(p){await p.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const entering=document.getAnimations().filter(animation=>animation.playState==='running'&&Number.isFinite(animation.effect?.getComputedTiming().endTime));await Promise.all(entering.map(animation=>animation.finished.catch(()=>{})));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});}
async function capture(p,name){const file=path.join(evidence,name+'.png');await p.screenshot({path:file});screenshots.push(file);}
async function geometry(p,name,{dialog=false}={}){
  currentPage=p;const toast=p.locator('#toast');if(await toast.count()&&await toast.isVisible())await toast.waitFor({state:'hidden',timeout:7000});await stable(p);
  const result=await p.evaluate(({dialog})=>{
    const shown=e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return s.display!=='none'&&s.visibility!=='hidden'&&r.width>0&&r.height>0;};
    const describe=e=>e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+(e.className&&typeof e.className==='string'?'.'+e.className.trim().split(/\s+/).slice(0,2).join('.'):'');
    const localScroll=e=>{for(let n=e.parentElement;n&&n!==document.body;n=n.parentElement){const s=getComputedStyle(n);if(/auto|scroll|hidden|clip/.test(s.overflowX)&&n.scrollWidth>n.clientWidth+1)return true;}return false;};
    const outliers=[...document.querySelectorAll('main,header,nav,section,article,form,input,textarea,select,button,a,h1,h2,h3,p,dd')].filter(shown).filter(e=>{const r=e.getBoundingClientRect();return (r.right>innerWidth+2||r.left< -2)&&!localScroll(e);}).map(e=>({element:describe(e),text:e.textContent.trim().slice(0,70),left:Math.round(e.getBoundingClientRect().left),right:Math.round(e.getBoundingClientRect().right)})).slice(0,12);
    const scrollRegions=[...document.querySelectorAll('main *,#management-panel *')].filter(e=>shown(e)&&e.scrollWidth>e.clientWidth+5&&/auto|scroll/.test(getComputedStyle(e).overflowX)).map(e=>({element:describe(e),width:e.clientWidth,content:e.scrollWidth,tabIndex:e.tabIndex,role:e.getAttribute('role')}));
    const target=dialog?document.querySelector('[role=dialog]:not([hidden]),dialog[open]'):null,r=target?.getBoundingClientRect();
    return {width:innerWidth,height:innerHeight,documentWidth:document.documentElement.scrollWidth,outliers,scrollRegions,dialog:r?{left:r.left,right:r.right,top:r.top,bottom:r.bottom,client:target.clientWidth,content:target.scrollWidth}:null};
  },{dialog});
  matrix.push({name,url:new URL(p.url()).pathname+new URL(p.url()).search,...result});
  await darkReadability(p,name);
  try{assert(result.documentWidth<=result.width+1,name+': document overflow '+JSON.stringify(result));
  if(result.dialog){const d=result.dialog;assert(d.left>=-1&&d.right<=result.width+1&&d.top>=-1&&d.bottom<=result.height+1,name+': dialog stays within viewport '+JSON.stringify(d));assert(d.content<=d.client+2,name+': dialog content has no horizontal overflow');}}catch(error){if(!preliminary)throw error;layoutFailures.push({name,error:error.message});console.error('layout-failure '+name+': '+error.message);}
  await capture(p,name);
}
// Evaluate the final browser cascade with OS dark preference on every covered
// entry and dialog. Scan visible text, including inherited/translucent surfaces.
async function darkReadability(p,name){
 const values=await p.evaluate(()=>{
  const rgb=s=>(s.match(/[\d.]+/g)||[]).map(Number),mix=(f,b)=>f.slice(0,3).map((v,i)=>v*(f[3]??1)+b[i]*(1-(f[3]??1)));
  const lum=c=>c.map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;}).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);
  const bg=e=>{const chain=[];for(let n=e;n;n=n.parentElement)chain.push(n);return chain.reverse().reduce((color,n)=>mix(rgb(getComputedStyle(n).backgroundColor),color),[255,255,255]);};
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT),out=[];let node;
  while(node=walker.nextNode()){
   const text=node.textContent.trim(),e=node.parentElement;if(!text||!e||e.closest('script,style,[hidden],[inert],[aria-hidden=true],.sr-only,.journey-start-sr'))continue;
   const style=getComputedStyle(e),r=e.getBoundingClientRect();if(!r.width||!r.height||style.display==='none'||style.visibility==='hidden')continue;
   const range=document.createRange();range.selectNodeContents(node);if(!range.getClientRects().length)continue;
   const background=bg(e),color=rgb(style.color);let opacity=1;for(let n=e;n;n=n.parentElement)opacity*=Number(getComputedStyle(n).opacity);color[3]=(color[3]??1)*opacity;const foreground=mix(color,background),l1=lum(background),l2=lum(foreground),ratio=(Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05);
   const fontSize=parseFloat(style.fontSize),bold=Number(style.fontWeight)>=700,minRatio=fontSize>=24||bold&&fontSize>=18.66?3:4.5;
   if(l1<.15||ratio<minRatio)out.push({text:text.slice(0,90),element:e.tagName.toLowerCase()+(e.className&&typeof e.className==='string'?'.'+e.className.trim().split(/\s+/).slice(0,2).join('.'):''),foreground:style.color,background,ratio,minRatio,dark:l1<.15,disabled:!!e.closest(':disabled,[aria-disabled=true]')});
  }
  return out;
 });
 darkRegions.push({name,values:values.filter(v=>v.dark)});lightTextWarnings.push(...values.filter(v=>!v.dark).map(v=>({name,...v})));const failures=values.filter(v=>v.dark&&v.ratio<v.minRatio);for(const value of failures)readabilityFailures.push({name,...value});assert.deepEqual(failures,[],name+': dark surfaces have legible foreground text');
}
async function hitTarget(locator,name){await locator.scrollIntoViewIfNeeded();await locator.focus();const result=await locator.evaluate(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e),x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);return {width:r.width,height:r.height,within:x>=0&&x<=innerWidth&&y>=0&&y<=innerHeight,hit:!!hit&&(e===hit||e.contains(hit)),focused:document.activeElement===e,outline:s.outlineStyle,boxShadow:s.boxShadow};});assert(result.within&&result.hit,name+': control is reachable and unobstructed '+JSON.stringify(result));assert(result.focused,name+': control accepts keyboard focus');return result;}
async function contrast(p,selector,name,{required=false}={}){
  const values=await p.locator(selector).evaluateAll(elements=>{
    const rgb=s=>(s.match(/[\d.]+/g)||[]).map(Number);
    const mix=(f,b)=>{const a=f[3]??1;return f.slice(0,3).map((v,i)=>v*a+b[i]*(1-a));};
    const luminance=c=>c.map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;}).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);
    const background=e=>{const chain=[];for(let n=e;n;n=n.parentElement)chain.push(n);let c=[255,255,255];for(const n of chain.reverse())c=mix(rgb(getComputedStyle(n).backgroundColor),c);return c;};
    return elements.filter(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height&&!e.closest('[hidden],[inert]')).map(e=>{const s=getComputedStyle(e),bg=background(e),fg=mix(rgb(s.color),bg),a=luminance(fg),b=luminance(bg);return {text:(e.firstChild?.textContent||e.textContent||'').trim().slice(0,70),ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),foreground:s.color,fontSize:s.fontSize};}).filter(v=>v.text);
  });
  if(required)assert(values.length>0,name+': readable field samples exist');
  for(const value of values)if(value.ratio<4.5)contrastWarnings.push({name,selector,...value});
  if(required)assert(values.every(v=>v.ratio>=4.5),name+': normal text reaches contrast 4.5 '+JSON.stringify(values.filter(v=>v.ratio<4.5)));
}
async function closeDialog(p,dialog){await p.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});}
async function checkDialog(p,name,{trap=true}={}){const d=p.getByRole('dialog').last();await d.waitFor();await geometry(p,name,{dialog:true});if(trap){const focusable=d.locator('button,a[href],input:not([type=hidden]),select,textarea,[tabindex="0"]').filter({visible:true});if(await focusable.count()){await focusable.last().focus();await p.keyboard.press('Tab');if(await d.evaluate(e=>e.tagName==='DIALOG'&&!document.hasFocus()))await p.keyboard.press('Tab');assert(await d.evaluate(e=>e.contains(document.activeElement)),name+': Tab stays in dialog');await focusable.first().focus();await p.keyboard.press('Shift+Tab');if(await d.evaluate(e=>e.tagName==='DIALOG'&&!document.hasFocus()))await p.keyboard.press('Shift+Tab');assert(await d.evaluate(e=>e.contains(document.activeElement)),name+': reverse Tab stays in dialog');}}return d;}
async function openKeg(id){await owner.goto('/?view=stock&keg='+encodeURIComponent(id));await owner.getByRole('heading',{name:'酒桶详情',exact:true}).waitFor();}
async function supplierView(id){currentPage=supplier;const button=supplier.locator('#portal-navigation [data-view="'+id+'"]');if(!await button.isVisible())await supplier.locator('#portal-menu-toggle').click();await button.click();if(id==='feedback'){await supplier.getByTestId('feedback-widget-dialog').waitFor();return;}await until(()=>supplier.locator('#management-panel').innerText().then(t=>!t.includes('正在读取…')),'Supplier '+id+' loaded');await stable(supplier);assert.equal(await button.getAttribute('aria-current'),'true');}
async function seed(){
  await api(owner,'/api/auth','POST',{action:'setup',username:names.owner,password});assert.equal((await api(owner,'/api/runtime')).buildId,buildId);await api(owner,'/api/store');
  await db.collection('users').updateOne({username:names.owner},{$set:{displayName:'SyntheticAccountName'.repeat(4)}}); // Synthetic stress data only.
  supplierId=(await api(owner,'/api/suppliers','POST',{name:supplierName,contact:'合成人员',phone:'13800000000',wechat:'',orderCycle:'每周',orderCutoff:'',logistics:'冷链',notes:'合成说明'.repeat(80),leadMin:'',leadMax:'',beerIds:[],status:'active',settlementTerms:'monthly'})).id;
  await api(owner,'/api/supplier-accounts','POST',{action:'create',supplierId,supplierVersion:1,accountVersion:0,loginName:names.supplier,password});
  await supplier.goto('/supplier/login');await supplier.locator('#supplier-name').fill(names.supplier);await supplier.locator('#login-password').fill(password);await supplier.locator('#login-submit').click();await supplier.locator('#password-form').waitFor();await until(()=>supplier.locator('#password-form').evaluate(e=>!e.inert),'Supplier identity ready');await supplier.locator('#current-password').fill(password);await supplier.locator('#new-password').fill(changed);await supplier.locator('#confirm-password').fill(changed);await supplier.locator('#password-submit').click();await supplier.locator('#account-label').waitFor();await until(()=>supplier.locator('#intake-form').evaluate(e=>!e.inert),'Supplier workspace ready');
  await api(supplier,'/api/supplier/members','POST',{action:'create',loginName:'audit_operator_'+randomUUID().slice(0,8),displayName:'合成运营成员姓名'.repeat(6),role:'operator',password});
  let firstCatalogItem;for(const name of [longName,'合成巡检第二款','合成巡检第三款']){const saved=await api(supplier,'/api/supplier/library','POST',{fields:fields(name)});firstCatalogItem??=saved.item;}
  await api(owner,'/api/purchase-demands','POST',{action:'send',items:[{supplierId,libraryId:firstCatalogItem.id,libraryVersion:firstCatalogItem.version,count:3}],expectedArrivalDate:today,notes:'合成巡检采购需求，页面仅检查输入与取消，不发送回复。'});
  longBeerId=(await command('beerSave',{name:longName,brewery:'合成巡检酒厂',style:'拉格',origin:'中国',abv:'4.5',tags:[]})).result.beerId;
  const sent=await api(supplier,'/api/supplier/intake','POST',{items:[{fields:fields(),materialPermissionConfirmed:false},{fields:fields('合成 UI 第二款'),materialPermissionConfirmed:false}],documentIds:[],documentNumber:'SYNTHETIC-WORKSPACE-UI-AUDIT-ORDER'});submissionId=sent.receipt.receiptId;
  let inbox=await api(owner,'/api/supplier-submissions?status=open'),source=inbox.submissions.find(s=>s._id===submissionId);
  const confirmed=await api(owner,'/api/supplier-submissions','POST',{action:'confirm_order',id:submissionId,version:source.version,revision:inbox.revision,message:'合成 UI 巡检确认',items:[{index:0},{index:1}]});purchaseId=confirmed.purchaseIds[0];
  for(const [pid,bid] of [[confirmed.purchaseIds[0],longBeerId],[confirmed.purchaseIds[1],'fixed-east']]){const prep=await api(owner,'/api/supplier-submissions/preparation?includeCompleted=true&purchaseId='+pid),task=prep.tasks.find(t=>t.purchaseId===pid);await api(owner,'/api/supplier-submissions/preparation','POST',{action:'link',id:task.id,version:task.version,revision:prep.revision,confirmed:true,beerId:bid,beerSnapshotHash:prep.beers.find(b=>b.id===bid).hash});}

  await api(owner,'/api/procurement/settlements','POST',{action:'generate',month});
  const pending=await api(supplier,'/api/supplier/shipments?submissionId='+submissionId);
  await api(supplier,'/api/supplier/shipments','POST',{submissionId,version:pending.version,shippedOn:today,expectedMinDays:0,expectedMaxDays:3,carrier:'合成冷链物流公司',trackingNumber:'SYNTHETIC-'+('A'.repeat(70)),items:[{itemId:pending.items.find(row=>row.purchaseId===purchaseId).id,count:2}],attachments:[]});
  const received=await command('purchaseReceive',{purchaseId,count:1,confirmed:true,arrived:today,expires:'2099-01-01'});readyId=received.result.ids[0];
  const normal=await command('receive',{beerId:'fixed-normal',count:2,liters:20,slot:'A1',arrived:today,expires:'2099-01-01'});activeId=normal.result.ids[0];
  await command('mount',{kegId:activeId,tap:1,scannedCode:activeId,connectionConfirmed:true});
  const east=await command('receive',{beerId:'fixed-east',count:1,liters:20,slot:'A3',arrived:today,expires:'2099-01-01'});pausedId=east.result.ids[0];await command('mount',{kegId:pausedId,tap:3,scannedCode:pausedId,connectionConfirmed:true});const pausedSession=(await api(owner,'/api/store')).state.sessions.find(row=>row.kegId===pausedId&&!row.end);assert(pausedSession);await command('pause',{kegId:pausedId,sessionId:pausedSession.id,reason:'合成巡检暂停'});
  const longTap=await command('receive',{beerId:longBeerId,count:1,liters:20,slot:'B1',arrived:today,expires:'2099-01-01'});await command('mount',{kegId:longTap.result.ids[0],tap:7,scannedCode:longTap.result.ids[0],connectionConfirmed:true});
  const held=await command('receive',{beerId:longBeerId,count:1,liters:20,arrived:today,expires:'2099-01-01'});holdId=held.result.ids[0];await command('inventoryHold',{kegId:holdId,reason:'合成巡检破损待核对'});
  await command('countStart');const count=(await api(owner,'/api/store')).state.counts.at(-1);await command('countScan',{countId:count.id,kegId:activeId,tap:1});await command('countEnd',{countId:count.id});
  await command('close',{day:today}); // Last fixture write: later dialogs only inspect/cancel.
  await api(supplier,'/api/supplier/feedback','POST',{what:'合成巡检：核对含长名称的订单物流和实收记录。',actual:'合成巡检：请核对双方显示。'.repeat(18),page:'/supplier?view=history'});
  assert((await db.collection('kegs').countDocuments())>=5);assert(await db.collection('supplier_settlements').countDocuments());
}
try{
  await until(async()=>{if(server.exitCode!==null)throw Error('Production server exited');try{return (await fetch(base+'/api/auth')).status===200;}catch{return false;}},'Independent production server starts',60000);
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});owner=await newPage();supplier=await newPage();anonymous=await newPage();currentPage=owner;
  await scenario('meaningful orders, shipments, received stock, active/paused/held kegs, library, members, count, report and feedback fixtures',seed);
  for(const width of widths)await scenario('main routes including succession, account, review and finance at '+width,async()=>{
    await owner.setViewportSize({width,height:width===390?844:1000});
    const routeFailures=[];
    for(const [id,url,heading,selected] of (auditScope==='management'?routes.filter(row=>row[0]==='management'):routes)){try{
      currentPage=owner;await owner.goto(url);await owner.getByRole('heading',{name:heading,exact:true}).first().waitFor();
      if(id==='management')await owner.getByText('已链接根数据',{exact:true}).waitFor();
      const contentSelector={orders:'.purchase-order-card',stock:'.stock-group',reports:'.report-item','supplier-accounts':'.si-account-grid .si-card',settlements:'.settlement-card'}[id];if(contentSelector)await owner.locator(contentSelector).first().waitFor();
      const nav=owner.getByRole('navigation',{name:'系统导航',exact:true});await nav.waitFor();
      if(selected){const active=nav.locator('.nav-item[aria-current=page]');assert.equal(await active.count(),1,id+': one selected parent');assert((await active.innerText()).replace(/\s/g,'').startsWith(selected.replace(/\s/g,'')),id+': selected parent '+selected);}
      else if(['team','management','supplier-accounts','supplier-submissions','settlements'].includes(id))assert.equal(await owner.locator('.management-global-topbar a[href="/system-management"]').getAttribute('aria-current'),'page',id+': management is selected');
      if(id==='succession'){
       await until(()=>owner.locator('.succession-card').count().then(count=>count===20),'All 20 succession cards load');
       const search=owner.getByRole('textbox',{name:'搜索接续准备',exact:true});await hitTarget(search,'Succession search '+width);await search.fill('A1');await until(()=>owner.locator('.succession-card').count().then(count=>count===1),'Succession filter narrows to A1');
       const card=owner.locator('#succession-A1');await card.getByText('展开实物、订购及安排历史',{exact:true}).click();await geometry(owner,'main-succession-trace-'+width);
       await card.getByRole('button',{name:/^(选择下一款|修改接续安排)$/}).click();const select=card.getByRole('combobox',{name:'A1 下一款酒',exact:true});await hitTarget(select,'Succession beer selector '+width);await select.click();await card.getByRole('textbox',{name:'搜索A1 下一款酒',exact:true}).fill('正常人');await card.getByRole('option').filter({hasText:'正常人'}).first().click();await geometry(owner,'main-succession-editor-'+width);await card.getByRole('button',{name:'取消编辑',exact:true}).click();await until(()=>card.locator('.succession-editor').count().then(count=>count===0),'Succession cancel closes the unsaved editor');await search.fill('');await until(()=>owner.locator('.succession-card').count().then(count=>count===20),'Clearing search restores all 20 cards');
      }
      if(id==='catalog'){
       const views=owner.getByRole('group',{name:'字段视图',exact:true});await views.getByRole('button',{name:'全部字段',exact:true}).click();assert.equal(await owner.locator('.catalog-table thead th > span').count(),34,'31 main fields plus three inventory fields');await views.getByRole('button',{name:'酒款资料',exact:true}).click();
       for(const label of ['第1行 英文酒厂／品牌','第1行 苦度 IBU']){
        const input=owner.getByLabel(label,{exact:true});await input.scrollIntoViewIfNeeded();await input.focus();
        const sample=await input.evaluate(e=>{const r=e.getBoundingClientRect(),sc=e.closest('.catalog-scroll').getBoundingClientRect(),left=Math.max(0,r.left,sc.left),right=Math.min(innerWidth,r.right,sc.right),y=r.y+r.height/2;let free=0;for(let x=left+2;x<right;x+=4){const hit=document.elementFromPoint(x,y);if(hit===e||e.contains(hit))free+=4;}const rgb=s=>(s.match(/[\d.]+/g)||[]).map(Number),mix=(f,b)=>f.slice(0,3).map((v,i)=>v*(f[3]??1)+b[i]*(1-(f[3]??1))),lum=c=>c.map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;}).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0),chain=[];for(let n=e;n;n=n.parentElement)chain.push(n);const background=chain.reverse().reduce((color,n)=>mix(rgb(getComputedStyle(n).backgroundColor),color),[255,255,255]),pseudo=getComputedStyle(e,'::placeholder'),color=rgb(pseudo.color);color[3]=(color[3]??1)*Number(pseudo.opacity);const foreground=mix(color,background),a=lum(background),b=lum(foreground);return{label:e.getAttribute('aria-label'),viewport:innerWidth,width:r.width,unobstructedWidth:Math.min(r.width,free),scrollLeft:e.closest('.catalog-scroll').scrollLeft,placeholder:{text:e.getAttribute('placeholder'),visible:!e.value,foreground:pseudo.color,background,opacity:Number(pseudo.opacity),ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)}};});
        catalogHitChecks.push(sample);assert(sample.placeholder.opacity>=.99&&sample.placeholder.ratio>=4.5,label+': native placeholder stays readable '+JSON.stringify(sample.placeholder));assert(sample.unobstructedWidth>=Math.min(120,sample.width-8),label+': frozen columns do not obstruct input '+JSON.stringify(sample));await input.click();assert(await input.evaluate(e=>e===document.activeElement),label+': real pointer click focuses the input');
       }
       const region=owner.getByRole('region',{name:'酒款资料工作表',exact:true}),prior=await region.evaluate(e=>e.scrollLeft);await region.focus();await owner.keyboard.press('ArrowLeft');await owner.waitForFunction(previous=>document.querySelector('.catalog-scroll').scrollLeft<previous,prior);
      }
      await geometry(owner,'main-'+id+'-'+width);
      if(id==='taps'){assert.equal(await owner.locator('.tap-card').count(),20);assert.match(await owner.locator('.tap-card').first().innerText(),/正常人/);}
      if(id==='stock')assert((await owner.locator('.stock-group').count())>=3,'populated stock groups');
      if(id==='orders')assert((await owner.locator('.purchase-order-card').count())>=2,'populated purchase list');
      if(id==='reports')assert.equal(await owner.locator('.report-item').count(),1);
      if(id==='supplier-accounts')assert((await owner.locator('.si-account-grid .si-card').count())>=24,'fixed suppliers and synthetic account are visible');
      if(id==='settlements'){assert(await owner.locator('.settlement-card').count());const table=owner.locator('.settlement-scroll').first();if(width===390){await hitTarget(table,'finance table '+width);const scroll=await table.evaluate(e=>{e.scrollLeft=10000;return {left:e.scrollLeft,width:e.clientWidth,content:e.scrollWidth};});assert(scroll.left>0&&scroll.content>scroll.width,'wide finance table scrolls inside its region');}}
      await contrast(owner,'.management-global-topbar a,.topbar strong,.si-heading p,.si-card h2,.settlement-card h2,.settlement-money span','main-'+id+'-'+width);
      if(await owner.locator('.system-sidebar .wordmark > span').isVisible())await contrast(owner,'.system-sidebar .wordmark > span','brand-caption-'+id+'-'+width,{required:true});
      if(['supplier-accounts','supplier-submissions'].includes(id))await contrast(owner,'.si-heading p,.si-muted','internal-description-'+id+'-'+width,{required:true});
      if(id==='settlements')await contrast(owner,'.settlement-money span','finance-labels-'+width,{required:true});
    }catch(error){if(!preliminary)throw error;const name='route-failure-'+id+'-'+width;routeFailures.push({name,error:error.message});await capture(owner,name).catch(()=>{});await writeFile(path.join(evidence,name+'.aria.txt'),await owner.locator('body').ariaSnapshot().catch(()=>''),{mode:0o600});console.error(name+': '+error.message);}}
    await owner.goto('/?view=taps');await owner.locator('.tap-card').first().waitFor();const management=owner.getByRole('link',{name:'系统管理',exact:true}).first();const target=await hitTarget(management,'management topbar '+width);assert(target.height>=44,'management entry has a touch target');
    if(width===390){const more=owner.getByRole('navigation',{name:'系统导航',exact:true}).getByRole('button',{name:'更多',exact:true});await more.click();assert.equal(await more.getAttribute('aria-expanded'),'true');await owner.keyboard.press('Escape');assert.equal(await more.getAttribute('aria-expanded'),'false');assert(await more.evaluate(e=>e===document.activeElement),'Escape returns focus to More');}
    assert.deepEqual(routeFailures,[],'Every main route must pass geometry, content and permissions; preliminary mode only aggregates failures');
  });
  for(const width of (auditScope==='remaining'?[390]:['all','main'].includes(auditScope)?[1440,1280,390]:[]))await scenario('main populated details, receipt, mount, exception and daily dialogs at '+width,async()=>{
    await owner.setViewportSize({width,height:width===390?844:1000});
    await owner.goto('/?view=stock');const receive=owner.getByRole('button',{name:'酒桶入库',exact:true});await receive.click();let d=await checkDialog(owner,'main-receive-'+width);await contrast(owner,'.app-dialog [data-slot=dialog-description]','receive-description-'+width,{required:true});await closeDialog(owner,d);assert(await receive.evaluate(e=>e===document.activeElement),'Dialog close restores the original action focus');
    await owner.getByRole('button',{name:'扫码查询',exact:true}).click();d=await checkDialog(owner,'main-scan-'+width);await closeDialog(owner,d);
    const dialogs=[
      [activeId,null,'active-detail'],[activeId,'售罄下枪','finish'],[activeId,'暂停酒枪','pause'],[activeId,'临时下枪 · 酒可再售','temporary'],[activeId,'异常下枪 · 停止售卖','abnormal'],
      [pausedId,'恢复供应','resume'],[readyId,null,'ready-detail'],[readyId,'分配销售位','assign'],[readyId,'更正批次日期','batch-edit'],[readyId,'标记异常待处理','hold'],[holdId,'报废 / 退货处理','dispose'],
    ];
    for(const [id,action,label]of dialogs){await openKeg(id);if(action)await owner.getByRole('dialog').getByRole('button',{name:action,exact:true}).click();d=await checkDialog(owner,'main-'+label+'-'+width);if(!action)await contrast(owner,'.app-dialog .detail-grid > div','detail-labels-'+width,{required:true});await closeDialog(owner,d);}
    await owner.goto('/?view=taps');await owner.locator('.tap-card.empty').first().click();d=await checkDialog(owner,'main-mount-'+width);await closeDialog(owner,d);
    await owner.goto('/?view=reports');await owner.getByRole('button',{name:'更新已有日报',exact:true}).click();d=await checkDialog(owner,'main-report-update-'+width);await closeDialog(owner,d);await owner.getByRole('button',{name:'开始新营业日',exact:true}).click();d=await checkDialog(owner,'main-open-day-'+width);await closeDialog(owner,d);
    await owner.goto('/orders?receivePurchaseId='+encodeURIComponent(purchaseId));await owner.getByRole('form',{name:'采购实际收货',exact:true}).waitFor();await geometry(owner,'main-order-receipt-form-'+width);await hitTarget(owner.getByLabel('本次实际到货桶数',{exact:true}),'Receipt field '+width);
    await owner.goto('/?view=beers');await owner.getByRole('button',{name:'新增酒款',exact:true}).click();await owner.getByRole('heading',{name:'新增酒款',exact:true}).waitFor();await geometry(owner,'main-beer-editor-'+width);
    await owner.goto('/supplier-accounts');const accountTrigger=owner.getByRole('button',{name:'开通账号',exact:true}).first();await accountTrigger.click();d=await checkDialog(owner,'main-supplier-account-operation-'+width);await d.getByRole('button',{name:'取消',exact:true}).click();await d.waitFor({state:'hidden'});await until(()=>accountTrigger.evaluate(e=>e===document.activeElement),'Supplier account cancellation returns focus to its exact trigger after exit animation',4000);
  });
  for(const width of (['all','main','catalog','remaining'].includes(auditScope)?[1440,1280,390]:[]))await scenario('supplier catalog selection, review, cancellation and demand history at '+width,async()=>{
    currentPage=owner;await owner.setViewportSize({width,height:width===390?844:1000});await owner.goto('/orders');const entry=owner.getByRole('button',{name:'供应商选品 / 采购需求',exact:true});await entry.waitFor();await hitTarget(entry,'Catalog selection entry '+width);await entry.click();const picker=owner.getByRole('region',{name:'供应商选品与采购需求',exact:true});await picker.waitFor();await picker.getByRole('combobox',{name:'供应商',exact:true}).selectOption(supplierId);await until(()=>picker.locator('.supplier-catalog-card').count().then(count=>count>=3),'The synthetic supplier saved catalog products are visible');
    const card=picker.locator('.supplier-catalog-card').filter({has:owner.getByRole('heading',{name:longName,exact:true})}).first();await card.getByText('酒品资料与报价依据',{exact:true}).click();await geometry(owner,'main-catalog-picker-details-'+width);await card.getByRole('button',{name:'加入采购需求',exact:true}).click();const count=picker.getByLabel(supplierName+' '+longName+' 需求桶数',{exact:true});await hitTarget(count,'Catalog basket quantity '+width);await count.fill('2');await picker.getByLabel('采购需求备注（选填）',{exact:true}).fill('合成界面草稿；取消后服务器需求数量应保持。');await picker.getByRole('button',{name:'核对采购需求',exact:true}).click();await picker.getByRole('button',{name:'确认发送给供应商',exact:true}).waitFor();await geometry(owner,'main-catalog-picker-review-'+width);await picker.getByRole('button',{name:'返回修改',exact:true}).click();const remove=picker.getByRole('button',{name:'移除',exact:true});await hitTarget(remove,'Catalog basket remove '+width);await remove.click();assert.equal(await picker.getByRole('region',{name:'采购需求草稿',exact:true}).count(),0,'Actual remove clears the selected long-name product');await card.getByRole('button',{name:'加入采购需求',exact:true}).click();await count.fill('2');await picker.getByRole('button',{name:'清空草稿',exact:true}).click();assert.equal(await picker.getByRole('region',{name:'采购需求草稿',exact:true}).count(),0);await picker.getByRole('tab',{name:'已发送需求',exact:true}).click();await picker.locator('.supplier-demand-history > article').first().waitFor();await geometry(owner,'main-catalog-demand-history-'+width);await picker.getByRole('button',{name:'收起并保留草稿',exact:true}).click();await picker.waitFor({state:'hidden'});assert.equal(await db.collection('supplier_purchase_demands').countDocuments(),1,'Selection review/cancel never sends another demand');
  });
  await scenario('developer workbench remains role scoped at desktop, short and mobile sizes',async()=>{
    await owner.goto('/developer-feedback');await owner.getByText('当前账号没有此模块的查看权限，请选择已授权的系统入口。',{exact:true}).waitFor();
    const source=await db.collection('users').findOne({username:names.owner}),developer=await newPage(),login='audit_developer_'+randomUUID().slice(0,8);
    await db.collection('users').insertOne({_id:randomUUID(),username:login,passwordHash:source.passwordHash,role:'staff',accountType:'developer',passwordVersion:0,permissionVersion:1});
    await api(developer,'/api/auth','POST',{action:'login',username:login,password});
    for(const width of [1440,1280,390]){await developer.setViewportSize({width,height:width===390?844:600});await developer.goto('/developer-feedback');await developer.getByRole('heading',{name:'开发者工单工作台',exact:true}).waitFor();await developer.getByText('跟进门店与供应商的全部使用反馈。',{exact:true}).waitFor();await geometry(developer,'main-developer-feedback-'+width);}
    await developer.context().close();
  });
  for(const width of supplierWidths)await scenario('supplier complete workspace, forms and modal surfaces at '+width,async()=>{
    await supplier.setViewportSize({width,height:width===390?844:1000});currentPage=supplier;await supplier.goto('/supplier');await supplier.locator('#account-label').waitFor();await until(()=>supplier.locator('#intake-form').evaluate(e=>!e.inert),'Supplier visible identity ready');
    await supplier.locator('#reset-draft').click();await supplier.getByText('已清除当前账号的本机草稿；服务器已提交资料不受影响',{exact:true}).waitFor();
    await geometry(supplier,'supplier-home-'+width);
    if(width===390){const toggle=supplier.locator('#portal-menu-toggle');await toggle.click();assert.equal(await toggle.getAttribute('aria-expanded'),'true');const r=await supplier.evaluate(()=>{const n=document.querySelector('#portal-navigation').getBoundingClientRect(),m=document.querySelector('main').getBoundingClientRect();return {navBottom:n.bottom,mainTop:m.top};});assert(r.mainTop>=r.navBottom-1,'expanded supplier menu occupies flow and does not cover page title');await geometry(supplier,'supplier-menu-open-'+width);await toggle.click();}
    for(const [id,title]of [['history','订单提交记录'],['demands','门店采购需求'],['library','本供应商酒款资料库'],['statement','月供酒账单'],['members','本供应商成员'],['profile','我的个人头像']]){
      await supplierView(id);await supplier.getByRole('heading',{name:title,exact:true,level:2}).waitFor();await supplier.locator('#management-panel .management-card').first().waitFor();if(id==='statement')await supplier.getByRole('heading',{name:'订单提交月份 · 对账与付款结果',exact:true}).waitFor();await geometry(supplier,'supplier-'+id+'-'+width);assert((await supplier.locator('#management-panel .management-card').count())>0,id+' has meaningful content');
      if(id==='history'){await supplier.getByRole('button',{name:/^(查看物流 \/ 登记发货|登记已发货)$/}).first().click();await supplier.getByRole('heading',{name:'分批发货记录',exact:true}).waitFor();await geometry(supplier,'supplier-shipments-'+width);await hitTarget(supplier.getByLabel('实际发货日期',{exact:true}),'Supplier shipment date '+width);}
      if(id==='demands'){const card=supplier.locator('.supplier-demand-card').first();await hitTarget(card.getByLabel(longName+' 本次报价',{exact:true}),'Supplier demand quote '+width);await geometry(supplier,'supplier-demand-reply-fields-'+width);}
      if(id==='members'){await supplier.getByRole('button',{name:'新增成员',exact:true}).click();const d=await checkDialog(supplier,'supplier-member-dialog-'+width);await closeDialog(supplier,d);}
    }
    await supplier.locator('#enterprise-profile-entry').click();await supplier.getByLabel('上传或更换企业 Logo',{exact:true}).waitFor();await geometry(supplier,'supplier-logo-'+width);
    await supplierView('library');await supplier.getByRole('button',{name:'上传 Excel 整理资料',exact:true}).click();await supplier.getByLabel('选择酒款 Excel',{exact:true}).waitFor();assert.equal(await supplier.locator('#portal-navigation [data-view=library]').getAttribute('aria-current'),'true','Import keeps its library parent selected');await geometry(supplier,'supplier-import-'+width);
    await supplierView('library');await supplier.getByRole('button',{name:'选酒创建订单',exact:true}).first().click();await supplier.locator('#workspace').waitFor();assert.equal(await supplier.locator('#portal-navigation [data-view=home]').getAttribute('aria-current'),'true','Library order creation keeps its home parent selected');
    await geometry(supplier,'supplier-library-order-form-'+width);
    await supplier.locator('#reset-draft').click();await supplier.getByText('已清除当前账号的本机草稿；服务器已提交资料不受影响',{exact:true}).waitFor();await supplierView('home');await supplier.locator('#new-order-entry').click();assert.equal(await supplier.locator('#portal-navigation [data-view=home]').getAttribute('aria-current'),'true','New four-step order keeps its home parent selected');
    const formFields=fields();
    const stepFields=[['beerName','englishName','brewery','style','origin','abv','description'],['packageSpec','liters','quotedPrice','orderedCount','contactName','contactPhone'],['notes']];
    for(let step=0;step<4;step++){
      await supplier.locator('[data-step="'+step+'"]').click();await supplier.locator('[data-panel="'+step+'"]').waitFor();
      for(const key of stepFields[step]||[]){const input=supplier.locator('#intake-form [name="'+key+'"]');await input.fill(key==='notes'?'合成界面巡检补充说明。'.repeat(50):formFields[key]);}
      await geometry(supplier,'supplier-create-step-'+step+'-'+width);await hitTarget(supplier.locator('#next-step'),'Supplier step '+step+' primary action '+width);
    }
    await supplier.locator('#help-button').click();const help=await checkDialog(supplier,'supplier-help-'+width);await closeDialog(supplier,help);
    await supplierView('feedback');const f=supplier.getByTestId('feedback-widget-dialog');await geometry(supplier,'supplier-shared-feedback-'+width,{dialog:true});await f.getByRole('button',{name:'关闭反馈面板',exact:true}).click();await f.waitFor({state:'hidden'});
    await supplier.goto('/supplier/account');await supplier.locator('#password-form').waitFor();await until(()=>supplier.locator('#password-form').evaluate(e=>!e.inert),'Account identity is loaded');assert.equal(await supplier.locator('#account-name').innerText(),supplierName);await geometry(supplier,'supplier-account-'+width);
    for(const anchor of [supplier.getByRole('link',{name:'返回业务工作区',exact:true}),supplier.locator('.site-header .brand')]){
      await supplier.locator('#current-password').fill('SyntheticUnsavedDummyOnly');const accountUrl=supplier.url();dialogActions.set(supplier,'dismiss');
      try{const warning=supplier.waitForEvent('dialog');await anchor.click();assert(['confirm','beforeunload'].includes((await warning).type()),'Account page warns before discarding an unsaved password');assert.equal(supplier.url(),accountUrl);assert.equal(await supplier.locator('#current-password').inputValue(),'SyntheticUnsavedDummyOnly','Dismissing keeps unsaved account input');}
      finally{dialogActions.delete(supplier);}
      await supplier.locator('#current-password').fill('');
    }
    await anonymous.setViewportSize({width,height:width===390?844:1000});await anonymous.goto('/supplier/login');await anonymous.locator('#login-submit').waitFor();await geometry(anonymous,'supplier-login-'+width);await hitTarget(anonymous.locator('#supplier-name'),'Supplier login account '+width);
  });
  await scenario('visible text on light surfaces meets the applicable contrast threshold',async()=>assert.deepEqual(lightTextWarnings,[],'Visible text on light surfaces meets the applicable contrast threshold'));
  assert.deepEqual(errors,[],'no browser runtime errors');assert.deepEqual(external,[],'no external provider calls');
}catch(error){process.exitCode=1;if(currentPage){await currentPage.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});await writeFile(path.join(evidence,'failure-aria.txt'),await currentPage.locator('body').ariaSnapshot().catch(()=>''),{mode:0o600});}console.error(error.stack);
}finally{
  const version=browser?.version();await browser?.close();server.kill('SIGTERM');await new Promise(r=>{if(server.exitCode!==null)r();else{server.once('exit',r);setTimeout(()=>{server.kill('SIGKILL');r();},5000).unref();}});serverLog.end();
  assert(/^taproom_v100_ws_[a-f0-9]{32}$/.test(database));await db.dropDatabase();await client.close();
  await writeFile(path.join(evidence,'results.json'),JSON.stringify({createdAt:new Date().toISOString(),buildId,database,preliminary,chromium:version,cases,matrix,screenshots,contrastWarnings,nativeDialogs,layoutFailures,readabilityFailures,darkRegions,lightTextWarnings,catalogHitChecks,errors,external,cleanedUp:true,coverage:{styleOverlay:!!styleOverlay,colorScheme:'dark',auditScope,mainRoutes:['all','main'].includes(auditScope)?routes.length:auditScope==='management'?1:0,mainWidths:widths,supplierWidths,newEntries:['/succession','/orders supplier catalog picker and demand history','/supplier?view=demands']},limitations:['Production build and real APIs with disposable synthetic data. External providers, bank transfers, approvals, hardware and user database are excluded.','Main and supplier desktop/laptop/narrow viewports plus main tablet breakpoint. Physical touch devices, cameras and printers require separate acceptance.','Screenshots are viewport captures. Intentional wide worksheets and finance tables retain local horizontal scroll.','Source/library/order/stock fixtures use original transactions. Dialogs only open and cancel after fixture setup.']},null,2),{mode:0o600});
  console.log('Workspace UI audit '+cases.filter(c=>c.status==='passed').length+'/'+cases.length+' passed. Evidence: '+evidence);
}
