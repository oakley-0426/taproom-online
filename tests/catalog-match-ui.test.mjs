// React browser workflow with synthetic HTTP. Persistence/authorization are separately tested against the real isolated database.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),temporary=await mkdtemp(path.join(tmpdir(),'taproom-match-ui-')),base='http://127.0.0.1:55557';
const captureDirectory=process.env.MATCH_UI_EVIDENCE_DIR;if(captureDirectory)await mkdir(captureDirectory,{recursive:true});
await build({stdin:{contents:`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import Panel from './app/preparation/beer-info-search';import {initial} from './lib/domain';
const beer=initial('synthetic').beers[0];function Harness(){const [forms,setForms]=useState({beerName:'中文近似合成酒',brewery:'合成酒厂'});window.forms=forms;return <Panel beer={beer} forms={forms} permissions={['beer.edit','catalog.view','catalog.edit','search.web','model.call','files.read']} onApply={(patch,evidence)=>{window.applied.push(evidence);setForms(previous=>({...previous,...patch}));}}/>;}window.applied=[];createRoot(document.getElementById('root')).render(<Harness/>);`,resolveDir:root,loader:'tsx'},bundle:true,platform:'browser',format:'iife',outfile:path.join(temporary,'panel.js'),loader:{'.css':'empty'},define:{'process.env':'{}','process.env.NODE_ENV':'"production"'},tsconfig:path.join(root,'tsconfig.json')});
const script=await readFile(path.join(temporary,'panel.js')),styles=(await Promise.all(['app/preparation/beer-info-search.css','app/catalog-match-candidates.css'].map(file=>readFile(path.join(root,file),'utf8')))).join('\n').replaceAll(/@import[^;]+;/g,'');
const decisions=new Map(),drafts=new Map(),requests=[],errors=[];let failDecision=false,counter=0,browser,page;
const candidate=(key,index)=>({key,chineseName:`合成中文候选${index+1}`,name:`Original Beer ${index+1}`,brewery:'Synthetic Brewery',version:String(2024+index),specification:index?'30 L':'20 L',evidence:[{field:2,value:`中文来源介绍${index+1}`,url:`https://brewery.example/version-${index+1}`,quote:`Original source version ${index+1}`,state:'rejected'}],sources:[{url:`https://brewery.example/version-${index+1}`,label:`合成来源${index+1}`}],differences:['版本与规格不同，须核对实物'],decision:'pending',decisionVersion:0});
try{
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH||process.env.CHROMIUM_PATH?{executablePath:process.env.CHROME_PATH||process.env.CHROMIUM_PATH}:{})});
 const context=await browser.newContext({viewport:{width:1240,height:1000}});
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());assert.equal(url.origin,base,'Synthetic browser workflow must not contact external services');
  if(url.pathname==='/panel.js')return route.fulfill({contentType:'application/javascript',body:script});
  if(url.pathname==='/styles.css')return route.fulfill({contentType:'text/css',body:styles});
  if(url.pathname==='/api/catalog/lookup')return route.fulfill({json:{results:[],passages:[],libraryAvailable:false}});
  if(url.pathname==='/api/catalog/search'&&request.method()==='GET')return route.fulfill({json:{configured:true}});
  if(url.pathname==='/api/catalog/search'&&request.method()==='POST'){
   const input=request.postDataJSON();requests.push({action:'search',input});const scope=JSON.stringify([input.name,input.hints,input.matchBeerId]),draftKey='synthetic-draft-'+(++counter);drafts.set(draftKey,scope);
   const candidates=[candidate('candidate:0',0),candidate('candidate:1',1)].map(item=>({...item,...(decisions.get(scope+':'+item.key)||{}),...(decisions.has(scope+':'+item.key)?{reusedDecision:true}:{})}));candidates.sort((a,b)=>Number(b.decision==='matched')-Number(a.decision==='matched'));
   const values=Array(30).fill('');values[0]=input.name;return route.fulfill({json:{draftKey,outcome:{values,sources:candidates.flatMap(item=>item.sources),mode:'searchpro',status:'待核对',message:'合成候选',candidates:[],review:{testedAt:'2026-10-23',identity:'ambiguous',warning:'译名不能唯一确定',evidence:[],approximateCandidates:candidates}}}});
  }
  if(url.pathname==='/api/catalog/search/decision'){
   const input=request.postDataJSON();if(input.event)return route.fulfill({json:{ok:true}});requests.push({action:'decision',input});if(failDecision)return route.fulfill({status:409,json:{message:'候选判定版本已变化，请重新检索'}});
   const scope=drafts.get(input.draftKey),key=scope+':'+input.candidateKey,original=candidate(input.candidateKey,Number(input.candidateKey.at(-1))),current=decisions.get(key)||{decisionVersion:0};assert.equal(input.version,current.decisionVersion);const saved={...original,decision:input.decision,decisionVersion:current.decisionVersion+1};decisions.set(key,saved);return route.fulfill({json:{ok:true,candidate:saved}});
  }
  assert(!url.pathname.startsWith('/api/'),'Unexpected synthetic API '+url.pathname);
  return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/styles.css"></head><body><main style="max-width:1100px;margin:auto"><div id="root"></div></main><script src="/panel.js"></script></body></html>'});
 });
 page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));await page.goto(base);
 await page.getByRole('button',{name:'检索资料',exact:true}).click();await page.getByRole('button',{name:'联网检索',exact:true}).click();
 const region=page.getByRole('region',{name:'近似酒款中文候选',exact:true});await region.getByText('合成中文候选1',{exact:true}).waitFor();await region.getByText('合成中文候选2',{exact:true}).waitFor();assert.match(await region.innerText(),/Original Beer 1/);assert.match(await region.innerText(),/Original Beer 2/);assert.match(await region.innerText(),/20 L/);assert.match(await region.innerText(),/30 L/);
 assert.equal(await page.getByRole('button',{name:'填入编辑稿',exact:true}).isEnabled(),false);
 await region.locator('article').nth(1).getByRole('button',{name:'匹配，保存判定',exact:true}).click();await page.getByText('判定已保存；',{exact:false}).waitFor();
 await page.getByLabel('已核对酒款及版本',{exact:false}).check();await page.getByRole('button',{name:'填入编辑稿',exact:true}).click();assert.equal(await page.evaluate(()=>window.applied.length),1);assert.equal(await page.evaluate(()=>window.forms.description),'中文来源介绍2');
 await page.getByRole('button',{name:'联网检索',exact:true}).click();await region.locator('article').first().getByText('合成中文候选2',{exact:true}).waitFor();assert.match(await region.locator('article').first().innerText(),/复用你的判定/);
 await page.getByLabel('检索酒款名称',{exact:true}).fill('中文近似合成酒 2026 50 L');await page.getByRole('button',{name:'联网检索',exact:true}).click();await region.getByText('合成中文候选1',{exact:true}).waitFor();assert.equal(await region.getByText('待核对',{exact:true}).count(),2,'Changed query/version/spec context requires a new human decision');assert.equal(await page.evaluate(()=>window.forms.description),'中文来源介绍2','Search invalidation retains the current editor draft');
 failDecision=true;await region.locator('article').first().getByRole('button',{name:'匹配，保存判定',exact:true}).click();await page.getByRole('alert').filter({hasText:'候选判定版本已变化'}).waitFor();assert.equal(await region.locator('article').first().getByRole('button',{name:'匹配，保存判定',exact:true}).isEnabled(),true);assert.equal(await page.evaluate(()=>window.forms.description),'中文来源介绍2');
 if(captureDirectory){await page.screenshot({path:path.join(captureDirectory,'two-candidates-desktop.png'),fullPage:true});await page.setViewportSize({width:390,height:900});await page.screenshot({path:path.join(captureDirectory,'two-candidates-mobile.png'),fullPage:true});await writeFile(path.join(captureDirectory,'report.json'),JSON.stringify({passed:true,requests:requests.map(item=>({action:item.action,...(item.action==='decision'?{decision:item.input.decision}:{name:item.input.name})})),errors},null,2));}
 assert.deepEqual(errors,[]);assert.equal(requests.filter(item=>item.action==='decision').length,2);console.log('PASS: browser two-candidate comparison, explicit decision, field adoption, remembered ordering, context invalidation and failure recovery; synthetic HTTP only.');
}finally{await browser?.close();await rm(temporary,{recursive:true,force:true});}
