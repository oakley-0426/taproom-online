// Real components, synthetic HTTP responses and no business database/provider access.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {mkdir,writeFile,readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const {build}=require('esbuild'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {initial,slots}=await import('../lib/domain.ts');
const evidence=process.env.STAFF_PAGES_UI_EVIDENCE_DIR||path.join(root,'.runtime/staff-pages-ui-'+randomUUID());
await mkdir(evidence,{recursive:true,mode:0o700});
const state=initial('fixture-manager','2026-11-16T03:00:00Z');
state.beers[0]={...state.beers[0],name:'合成待售酒款',abv:'6',imageUrl:undefined};
state.kegs=[{id:'K-000001',beerId:state.beers[0].id,liters:20,status:'active',slot:'A1',firstAt:null,expires:'2027-01-01',produced:'',arrived:'',remaining:'未知',batch:''}];
state.sessions=[{id:'session-fixture',kegId:'K-000001',tap:1,slot:'A1',start:'2026-11-16T03:00:00Z',end:null,paused:false}];
const beer={...state.beers[0],stockCount:1},cup={id:'cup-existing',name:'大肚杯 330mL'};
const source=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import Board from ${JSON.stringify(path.join(root,'app/boards/board-workspace.tsx'))};import Staff from ${JSON.stringify(path.join(root,'app/preparation/staff-preparation-workspace.tsx'))};import {KegOperationBody} from ${JSON.stringify(path.join(root,'app/keg-operation-forms.tsx'))};import {builtInTemplates} from ${JSON.stringify(path.join(root,'lib/permissions.ts'))};import {Dialog,DialogContent,DialogTitle,DialogDescription} from ${JSON.stringify(path.join(root,'components/ui/dialog.tsx'))};import ${JSON.stringify(path.join(root,'app/inventory-copy-ui.css'))};
const state=${JSON.stringify(state)};window.fixtureWrites=0;function App(){const q=new URLSearchParams(location.search),kind=q.get('kind'),manager=q.get('manager')==='1';const [open,O]=useState(true),[slot,S]=useState('A1'),[modal,M]=useState({type:'detail',id:'K-000001'});if(kind==='staff')return <Staff identity={{id:'fixture-user',permissions:['prep.order'],isOwner:false,isDeveloper:false}}/>;if(kind==='keg')return <><button onClick={()=>{O(true);M({type:'detail',id:'K-000001'})}}>打开酒桶</button>{open&&<Dialog open onOpenChange={O}><DialogContent className="app-dialog"><DialogTitle>酒桶详情</DialogTitle><DialogDescription>核对合成实物</DialogDescription><KegOperationBody s={state} modal={modal} allowed={p=>builtInTemplates.staff.permissions.includes(p)} admin={false} busy={false} act={async()=>{window.fixtureWrites++;}} show={(type,p)=>M({type,...p})} print={async()=>{}} labels={[]}/></DialogContent></Dialog>}</>;return <><button onClick={()=>O(true)}>打开销售位</button>{open&&<Board embedded={{slotId:slot,userId:'fixture-user',canManageFull:manager,onSelect:S,onClose:()=>O(false),restoreFocus:()=>{}}}/>}</>};createRoot(document.getElementById('root')).render(<App/>);`;
const bundle=await build({stdin:{contents:source,resolveDir:root,sourcefile:'staff-pages-fixture.tsx',loader:'tsx'},bundle:true,write:false,outdir:evidence,entryNames:'fixture',format:'iife',platform:'browser',tsconfig:path.join(root,'tsconfig.json'),jsx:'automatic',plugins:[{name:'fixture-image',setup(b){b.onResolve({filter:/^next\/image$/},()=>({path:'next-image-fixture',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'import React from \'react\';export default function Image({priority,unoptimized,fill,...props}){return <img {...props}/>}',loader:'jsx',resolveDir:root}));}}],define:{'process.env.NODE_ENV':'"production"','process.env':'{}'}});
const javascript=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text;
let css='';if(process.env.STAFF_UI_BASE_CSS_DIR)for(const f of await readdir(process.env.STAFF_UI_BASE_CSS_DIR))if(f.endsWith('.css'))css+=await readFile(path.join(process.env.STAFF_UI_BASE_CSS_DIR,f),'utf8');
css+='\n'+(bundle.outputFiles.find(f=>f.path.endsWith('.css'))?.text||'');
const errors=[],external=[],cases=[],requests=[];let boardBlocked=false,boardAllowed=true,staffDenied=false,dropConfirm=true,plan=null,revision=5;
const order=()=>({purchaseId:'order-existing',beerId:beer.id,beerName:beer.name,liters:20,beerVersion:'master-version',purchaseVersion:'order-version',supplierVersion:1,beer:{...beer,englishName:'Synthetic'},plan});
const snapshot=()=>({userId:'fixture-user',revision,cups:[cup],orders:[order()],plans:plan?[plan]:[]});
const row=slot=>({slot,current:null,waiting:null,reserve:null,reserveIds:[],readySelection:false,nextName:beer.name,nextStatus:'待核对',plan:null,candidates:[{beer,available:1,manual:false}],...(boardBlocked?{pickBlocked:true}:{})});
const overview=()=>({userId:'fixture-user',today:'2026-11-16',revision,canEdit:boardAllowed,canManageTap:true,canMount:true,canFinish:true,canOpenCatalog:false,canOpenPreparation:false,canViewPurchases:false,boards:['A','B','C','D'].map((id,i)=>({id,name:id+'板',index:i,live:slots.filter(s=>s.board===i).map(row),stock:[],ordered:[]})),unarranged:[],uncategorized:{count:0,beers:[],stock:[],ordered:[]}});
const receipts=new Map();
function reply(res,data,status=200){res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(data));}
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost');
 if(url.pathname==='/'){res.writeHead(200,{'content-type':'text/html;charset=utf-8'});return res.end('<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>');}
 if(url.pathname==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(javascript);}
 if(url.pathname==='/fixture.css'){res.setHeader('content-type','text/css');return res.end(css);}
 if(url.pathname==='/favicon.ico'){res.writeHead(204);return res.end();}
 if(url.pathname==='/api/boards')return reply(res,overview());
 if(url.pathname==='/api/succession'&&req.method==='GET')return reply(res,{userId:'fixture-user',revision,today:'2026-11-16',canEdit:true,canViewPurchases:true,mayAdoptPartial:true,canCreateBeer:false,canPrepare:true,canOrder:true,canOpenCatalog:true,beers:[beer],rows:slots.map(slot=>({slot,plan:null,current:null,nextBeer:beer,status:'待安排',supplyStatus:'未关联',missing:[],timing:{label:'待核对',basis:''},kegs:[],purchases:[],preparation:{href:'/preparation',missing:[]},history:[]}))});
 if(url.pathname==='/api/preparation/orders'&&staffDenied)return reply(res,{message:'此员工已明确禁止酒款准备'},403);
 if(url.pathname==='/api/preparation/orders'&&req.method==='GET')return reply(res,snapshot());
 if(['/api/preparation/orders','/api/succession'].includes(url.pathname)&&req.method==='POST'){
  let raw='';for await(const part of req)raw+=part;const body=JSON.parse(raw),key=req.headers['idempotency-key'];requests.push({path:url.pathname,key,raw});assert(key);
  if(receipts.has(key)){const prior=receipts.get(key);assert.equal(prior.raw,raw);return reply(res,prior.result);}
  if(url.pathname==='/api/succession'){assert.equal(req.headers['x-board-user-id'],'fixture-user');revision++;return reply(res,{ok:true,revision,message:'下一款安排已保存'});}
  assert.equal(req.headers['x-preparation-user-id'],'fixture-user');
  if(body.action==='save-pricing'){assert.equal(body.catalogCupId,cup.id);plan={id:'lifecycle-'+'a'.repeat(64),version:1,pricingVersion:1,purchaseId:'order-existing',beerId:beer.id,purchaseVersion:'order-version',supplierVersion:1,cup:{catalogCupId:cup.id,catalogCupName:cup.name,pricingCupId:'C330'},pricing:{selectedCupId:'C330',storePrice:'36',prices:{C330:'36'},ruleSnapshot:{cups:{C330:{nominalMl:330}}}},beerConfirmation:null,poster:null,validity:{purchaseCurrent:true,cupCurrent:true,beerCurrent:false}};}
  else{assert.equal(body.action,'confirm-beer');plan={...plan,version:2,beerConfirmation:{beerId:beer.id,snapshot:{...beer,...body.details,catalog:{'5':body.details.englishName}},snapshotHash:'confirmed-version',sourceHash:'master-version',confirmedAt:'2026-11-16T03:00:00Z',confirmedBy:''},validity:{purchaseCurrent:true,cupCurrent:true,beerCurrent:true}};}
  revision++;const result={ok:true,revision,plan,beerVersion:'master-version'};receipts.set(key,{raw,result});if(body.action==='confirm-beer'&&dropConfirm){dropConfirm=false;return reply(res,{message:'合成保存回执暂未确认'},503);}return reply(res,result);
 }
 const file=path.resolve(root,'public','.'+decodeURIComponent(url.pathname));if(file.startsWith(path.join(root,'public')+path.sep)){try{const bytes=await readFile(file),extension=path.extname(file);res.setHeader('content-type',({'.json':'application/json','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf'})[extension]||'application/octet-stream');return res.end(bytes);}catch{}}
 res.writeHead(404);res.end();
 }catch(error){errors.push('fixture: '+error.message);reply(res,{message:error.message},500);}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;let browser,page;
async function scenario(name,run){await run();cases.push(name);console.log('PASS '+name);}
async function shot(name){await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:path.join(evidence,name+'.png'),fullPage:true});}
try{
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),...(process.env.BROWSER_FONTCONFIG_FILE?{env:{...process.env,FONTCONFIG_FILE:process.env.BROWSER_FONTCONFIG_FILE}}:{})});
 const context=await browser.newContext({viewport:{width:1180,height:757},timezoneId:'Asia/Shanghai'});await context.route('**/*',route=>{if(new URL(route.request().url()).origin!==base){external.push(route.request().url());return route.abort();}return route.continue();});page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await scenario('店长旧快速选款回执恢复可见、原请求重试及完成后切回完整安排',async()=>{
  const body=JSON.stringify({source:'board',action:'cancel',revision:5,slotId:'A1',version:1,confirmed:true});
  await page.addInitScript(({body})=>{if(location.search.includes('pending=1'))sessionStorage.setItem('taproom:board-pick:v1:fixture-user',JSON.stringify({draft:null,pending:{key:'old-pending-key',body}}));},{body});
  await page.goto(base+'?manager=1&pending=1');await page.getByRole('button',{name:'核对原请求结果',exact:true}).click();await page.getByText('下一款安排已保存',{exact:true}).waitFor();assert.equal(requests[0].key,'old-pending-key');assert.equal(requests[0].raw,body);assert.equal(await page.evaluate(()=>sessionStorage.getItem('taproom:board-pick:v1:fixture-user')),null);await page.getByRole('button',{name:'完整接续安排',exact:true}).click();await page.getByRole('region',{name:'A1 完整接续安排',exact:true}).waitFor();await page.getByRole('button',{name:'选择下一款',exact:true}).click();await page.getByLabel('预计接续日期（可空）',{exact:true}).waitFor();await page.getByRole('combobox',{name:'A1 保障供给',exact:true}).waitFor();await shot('manager-recovered');
 });
 await scenario('员工酒板保持当前销售位、采购关联阻止和禁止权限无编辑按钮',async()=>{
  await page.goto(base);await page.getByRole('button',{name:'选择下一款',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'完整接续安排',exact:true}).count(),0);assert.equal(await page.getByRole('dialog').count(),1);boardBlocked=true;await page.reload();await page.getByText('原安排含供给或交期，请由店长调整。',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'选择下一款',exact:true}).count(),0);boardBlocked=false;boardAllowed=false;await page.reload();await page.getByRole('dialog').waitFor();assert.equal(await page.getByRole('button',{name:'选择下一款',exact:true}).count(),0);boardAllowed=true;await shot('staff-board-protected');
 });
 await scenario('店员已有订单与杯型、确认回执丢失保留输入并原样重试',async()=>{
  await page.goto(base+'?kind=staff');await page.getByRole('combobox',{name:/^选择酒款明细/}).selectOption('order-existing');await page.getByRole('combobox',{name:/^本单杯型/}).selectOption(cup.id);await page.getByRole('button',{name:'保存杯型',exact:true}).click();await page.getByText('杯型已保存，请确认本单酒款资料。',{exact:true}).waitFor();await page.getByLabel('酒款名称',{exact:true}).fill('仅本单名称');await page.getByRole('button',{name:'确认本单酒款资料',exact:true}).click();await page.getByRole('button',{name:'核对原保存',exact:true}).waitFor();assert.equal(await page.getByLabel('酒款名称',{exact:true}).inputValue(),'仅本单名称');await page.getByRole('button',{name:'核对原保存',exact:true}).click();await page.getByText('本单酒款资料已确认，可以制作海报。',{exact:true}).waitFor();const posts=requests.filter(r=>r.path==='/api/preparation/orders');assert.equal(posts.length,3);assert.equal(posts[1].key,posts[2].key);assert.equal(posts[1].raw,posts[2].raw);assert.equal(await page.getByRole('button',{name:/建单|付款|收货/}).count(),0);assert(await page.getByRole('button',{name:'2. 制作海报',exact:true}).isEnabled());await shot('staff-order-confirmed');
 });
 await scenario('员工进入实际海报编辑组件，手机资料可读，个人禁止清空入口内容',async()=>{
  await page.getByRole('button',{name:'2. 制作海报',exact:true}).click();await page.getByRole('heading',{name:'制作本单海报',exact:true}).waitFor();await page.locator('canvas[aria-label="每日上新海报预览"]').waitFor();await shot('staff-poster-editor');await page.goto(base+'?kind=staff');await page.setViewportSize({width:390,height:757});await page.getByRole('combobox',{name:/^选择酒款明细/}).selectOption('order-existing');await page.getByLabel('酒款名称',{exact:true}).waitFor();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await shot('staff-mobile');staffDenied=true;await page.getByRole('button',{name:'重新读取',exact:true}).click();await page.getByRole('alert').filter({hasText:'此员工已明确禁止酒款准备'}).waitFor();assert.equal(await page.getByLabel('酒款名称',{exact:true}).count(),0);staffDenied=false;
 });
 for(const width of [1180,390])await scenario('酒桶 '+width+'×757 首屏三种下枪与独立暂停、缺时间文案及关闭无写入',async()=>{
  await page.setViewportSize({width,height:757});await page.goto(base+'?kind=keg');await page.getByRole('dialog').waitFor();for(const name of ['售罄下枪','临时下枪（可再售）','异常下枪（停售）','暂停酒枪']){const box=await page.getByRole('button',{name,exact:true}).boundingBox();assert(box&&box.y>=0&&box.y+box.height<=757,JSON.stringify({name,box}));}await page.getByText('时间未记录',{exact:true}).waitFor();assert.equal(await page.getByText('尚未上枪',{exact:true}).count(),0);await shot('keg-'+width);await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await page.evaluate(()=>window.fixtureWrites),0);
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
}catch(error){console.error(await page?.locator('body').innerText().catch(()=>''));await shot('failure').catch(()=>{});throw error;}
finally{await browser?.close();await new Promise(r=>server.close(r));await writeFile(path.join(evidence,'results.json'),JSON.stringify({cases,errors,external,requests:requests.length,limitations:['Actual React components with synthetic HTTP fixtures; server authorization and MongoDB are verified separately. Baseline built CSS plus candidate component CSS; Next image transport represented by native img. No physical device or actual business data used.']},null,2));console.log('Evidence '+evidence);}
