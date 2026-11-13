// Actual order and logistics React components with synthetic HTTP facts.
// The baseline is read from the accepted parent commit for before/after evidence.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {build} from 'esbuild';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),postcss=require('postcss'),tailwind=require('@tailwindcss/postcss');
const baseline='2f2768de0c856bc76c3c63e642afaa31f4fb3b36',temp=await mkdtemp(path.join(tmpdir(),'taproom-row-readability-')),evidence=process.env.ORDER_WORKFLOW_UI_EVIDENCE_DIR||'/tmp/order-workflow-readability-ui';await mkdir(evidence,{recursive:true});
const before=file=>execFileSync('git',['show',baseline+':'+file],{cwd:root,encoding:'utf8'}),read=(file,old)=>old?Promise.resolve(before(file)):readFile(path.join(root,file),'utf8');
const source=`import React from 'react';import {createRoot} from 'react-dom/client';import Orders from './app/supplier-order-tasks';import Logistics from './app/supplier-logistics-review';import {initial} from './lib/domain';createRoot(document.getElementById('root')).render(<main className="main" style={{maxWidth:1300,margin:'auto',padding:20}}><Orders state={initial('synthetic')}/><Logistics purchaseId="synthetic-purchase"/><section className="prep-page"><nav className="prep-steps"><button aria-current="step">1 核对资料<small>当前步骤</small></button><button>2 价格与杯型</button><button disabled>3 海报</button><button disabled>4 等待到货</button></nav></section></main>);`;
const scripts={},styles={};
for(const old of [true,false]){
 const key=old?'before':'after',file=path.join(temp,key+'.js');
 await build({stdin:{contents:source,resolveDir:root,loader:'tsx'},bundle:true,platform:'browser',format:'iife',outfile:file,loader:{'.css':'empty'},define:{'process.env':'{}','process.env.NODE_ENV':'"production"'},tsconfig:path.join(root,'tsconfig.json'),plugins:old?[{name:'accepted-baseline-component',setup(b){b.onLoad({filter:/app\/supplier-order-tasks\.tsx$/},args=>({contents:before('app/supplier-order-tasks.tsx'),loader:'tsx',resolveDir:path.dirname(args.path)}));}}]:[]});
 scripts[key]=await readFile(file);
 const base=(await postcss([tailwind({base:root})]).process(await read('app/globals.css',old),{from:path.join(root,'app/globals.css')})).css;
 styles[key]=base+'\n'+(await Promise.all(['public/brand/workspace-tokens.css','app/brand-theme.css','app/experience-theme.css','app/ui-clarity.css','app/usability-preview.css','app/supplier-order-cards.css','app/supplier-logistics-review.css','app/preparation/preparation.css'].map(f=>read(f,old)))).join('\n').replaceAll(/@import[^;]+;/g,'');
}
const names=['合成长酒名甲 / Alpine Windows Up India Pale Ale 20L','合成酒乙 / Alpine Duet India Pale Ale 20L','合成酒丙 / Suntory Draft Triple Nama 20L'];
const fields=(i)=>({beerName:names[i],brewery:'合成酒厂',englishName:'Synthetic Beer '+i,style:'IPA',origin:'美国',liters:'20',packageSpec:'钢桶',orderedCount:String(i+1),quotedPrice:'100.00'});
let version=1,reads=0;const base='http://127.0.0.1:55557',sources=()=>[{_id:'synthetic-order',version,status:'pending_review',supplierNameSnapshot:'合成横向条目供应商',documentNumber:'SYNTHETIC-THREE-LINES',items:names.map((_,i)=>({id:'synthetic-item-'+i,status:'pending',fields:fields(i)}))}];
const cases=[],errors=[];let browser;
async function geometry(p){return p.locator('.supplier-beer-unit').evaluateAll(rows=>rows.map(e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height};}));}
async function contrast(p,selector){return p.locator(selector).evaluateAll(elements=>{
 const rgb=s=>(s.match(/[\d.]+/g)||[]).map(Number),mix=(f,b)=>f.slice(0,3).map((v,i)=>v*(f[3]??1)+b[i]*(1-(f[3]??1))),lum=c=>c.map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;}).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);
 return elements.filter(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height).map(e=>{const chain=[];for(let n=e;n;n=n.parentElement)chain.push(n);const bg=chain.reverse().reduce((c,n)=>mix(rgb(getComputedStyle(n).backgroundColor),c),[255,255,255]),style=getComputedStyle(e),fg=mix(rgb(style.color),bg),l1=lum(bg),l2=lum(fg);return{text:e.textContent.trim().slice(0,70),background:bg,color:style.color,ratio:(Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05)};});
});}
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 for(const variant of ['before','after']){
  const context=await browser.newContext({viewport:{width:1440,height:1000},colorScheme:'dark',reducedMotion:'reduce'});
  await context.route('**/*',async route=>{const url=new URL(route.request().url());assert.equal(url.origin,base,'Only synthetic local HTTP fixtures are allowed');
   if(url.pathname==='/panel.js')return route.fulfill({contentType:'text/javascript',body:scripts[variant]});
   if(url.pathname==='/style.css')return route.fulfill({contentType:'text/css',body:styles[variant]});
   if(url.pathname==='/api/supplier-submissions'){reads++;return route.fulfill({json:{submissions:sources(),beers:[{id:'synthetic-beer',name:'合成酒主档',brewery:'合成酒厂',hash:'synthetic-hash'}],revision:1,pagination:{page:1,pages:1,total:1}}});}
   if(url.pathname==='/api/supplier-submissions/preparation')return route.fulfill({json:{tasks:[],revision:1}});
   if(url.pathname==='/api/procurement/logistics')return route.fulfill({json:{available:true,submissionId:'synthetic-order',version:1,revision:1,status:'部分发货',canDecideShortage:true,canLinkReceipts:true,items:[{purchaseId:'synthetic-purchase',ordered:3,shipped:2,received:1,canceled:0,difference:1,shipments:[{id:'synthetic-batch',shippedOn:'2026-10-30',carrier:'合成冷链',trackingNumber:'SYNTHETIC-TRACKING',items:[{count:2}]}],receipts:[{kegId:'SYNTHETIC-KEG',arrived:'2026-10-30'}],decisions:[]}]}});
   assert(!url.pathname.startsWith('/api/'),'Unexpected API '+url.pathname);return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/panel.js"></script></body></html>'});
  });
  const p=await context.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(base);const order=p.locator('.supplier-order-unit');await order.locator(':scope > summary').click();await p.getByRole('heading',{name:'发货与实收对照',exact:true}).waitFor();
  await p.screenshot({path:path.join(evidence,variant+'-desktop.png'),fullPage:true});
  const rows=await geometry(p),colors=await contrast(p,'.supplier-order-unit>summary,.supplier-logistics-review h4,.supplier-logistics-review p,.supplier-logistics-review summary,.prep-steps button');
  if(variant==='after'){
   assert(rows.every(r=>r.w>1000),'Desktop products use full horizontal rows');assert(rows.every((r,i)=>!i||r.y>rows[i-1].y),'Rows are vertically separate');
   const first=p.locator('.supplier-beer-unit').first(),checkbox=first.getByRole('checkbox',{name:'确认本款订购',exact:true});await checkbox.check();assert(await checkbox.isChecked());assert(await first.getByRole('combobox',{name:'明确关联共享酒款'}).isVisible());
   const pos=await checkbox.evaluate(e=>{const c=e.getBoundingClientRect(),h=e.closest('article').querySelector('h3').getBoundingClientRect(),label=e.closest('label').getBoundingClientRect();return{checkbox:{width:c.width,height:c.height,x:c.x},headingX:h.x,hitHeight:label.height};});assert.equal(pos.checkbox.width,18);assert.equal(pos.checkbox.height,18);assert(pos.checkbox.x<pos.headingX);assert(pos.hitHeight>=44);
   await first.getByText('核对并修正本款资料',{exact:true}).click();const nameField=first.getByLabel('酒款名称',{exact:true});await nameField.fill('合成保留草稿');const readBefore=reads;await p.evaluate(()=>dispatchEvent(new Event('focus')));await p.waitForFunction(()=>document.querySelector('.supplier-info-fields input')?.value==='合成保留草稿');assert(reads>readBefore,'Focus rereads current facts');assert.equal(await nameField.inputValue(),'合成保留草稿');await order.getByRole('button',{name:'取消本次选择',exact:true}).click();assert(!await checkbox.isChecked());
   await p.locator('.supplier-logistics-review').getByText('处理未收差异',{exact:true}).click();await p.getByLabel('本次处理未收桶数',{exact:true}).fill('1');await p.getByLabel('明确处理原因',{exact:true}).fill('合成差异待核对');assert(await p.getByRole('button',{name:'确认差异处理决定'}).isEnabled());
   assert(colors.every(c=>c.ratio>=4.5),'Titles, progress and logistics text reach 4.5:1 '+JSON.stringify(colors));
   await p.screenshot({path:path.join(evidence,'after-expanded-desktop.png'),fullPage:true});
  }
  await p.setViewportSize({width:390,height:844});assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Narrow page has no overflow');await p.screenshot({path:path.join(evidence,variant+'-390.png'),fullPage:true});cases.push({variant,rows,colors,osColorScheme:'dark'});await context.close();
 }
 assert.deepEqual(errors,[]);await writeFile(path.join(evidence,'results.json'),JSON.stringify({passed:true,baseline,cases,errors,scope:'Real order and logistics React components; synthetic HTTP data. Preparation navigation here is a CSS state fixture, not the preparation business flow.'},null,2));console.log('PASS horizontal three-product rows, leading compact checkbox, selection/cancel, focus refresh preserving edits, readable shipment/receipt comparison and preparation state styles, desktop and 390px with dark OS preference. Evidence: '+evidence);
}finally{await browser?.close();await rm(temp,{recursive:true,force:true});}
