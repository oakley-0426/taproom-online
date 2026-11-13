// Real browser controls with explicit synthetic HTTP fixtures, no provider calls.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {matchesWorksheetRow,mergeWorksheetDraft,worksheetColumns,formatWorksheetEvidence,supplierWorksheetSpec} from '../public/supplier-portal/worksheet.js';
import {readImportEvents} from '../public/supplier-portal/library-import.js';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
assert.equal(supplierWorksheetSpec({liters:'20',packageSpec:'一次性桶',productVersion:'秋季'}),'20L · 一次性桶 · 产品版本 秋季');
assert.equal(formatWorksheetEvidence({kind:'cell',sheet:'报价单',row:8,cell:'E8',field:'abv',value:'11.4'}),'报价单 · 第8行 · 单元格 E8 · 酒精度 ABV（%）：11.4%');
assert(worksheetColumns.some(def=>def.key==='quotedPrice'));
assert(matchesWorksheetRow({beerName:'测试',description:'长介绍'},'介绍'));
const restored=mergeWorksheetDraft({id:'one',fields:{beerName:'A',description:'本机'},baseFields:{beerName:'A',description:'旧'}},[{id:'one',version:3,fields:{beerName:'A',description:'服务器'}}]);assert.equal(restored.conflicts[0].key,'description');
await assert.rejects(()=>readImportEvents(new Response('{"type":"candidates","candidates":[]}\n',{headers:{'Content-Type':'application/x-ndjson'}}),()=>{}),/完整回执/);
const root=path.resolve(import.meta.dirname,'..'),errors=[],cases=[],posts=[],modelRequests=[],files=new Map(),items=new Map(),mutations=new Map(),sources=new Map(),evidence=process.env.SUPPLIER_WORKSHEET_EVIDENCE_DIR;
if(evidence)await mkdir(evidence,{recursive:true});
const sourceHash='a'.repeat(64),png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXX8AAAAASUVORK5CYII=';
let fault=null,recognitions=0,uploads=0,reads=0,cancellations=0;
const originalRows=[{id:'one',version:1,fields:{supplierName:'合成供应商',beerName:'合成IPA',brewery:'合成酒厂',abv:'11.4',description:'长介绍\n第二行',liters:'20',packageSpec:'一次性桶',quotedPrice:'650',quoteCurrency:'CNY',quoteBasis:'原表明确元/桶',untappdRating:'4.05'}},{id:'two',version:1,fields:{supplierName:'合成供应商',beerName:'合成IPA',brewery:'合成酒厂',abv:'6.9',liters:'30',packageSpec:'一次性桶',quotedPrice:'900',quoteCurrency:'CNY'}}];
const candidates=[{sourceRows:[{id:'s0:r2',sheet:'产品',row:2}],fields:{supplierName:'合成供应商',beerName:'分析IPA',abv:'11.4',liters:'20',packageSpec:'一次性桶',quotedPrice:'650',quoteCurrency:'CNY',quoteBasis:'原表明确元/桶'},matches:[],warnings:[]},{sourceRows:[{id:'s0:r3',sheet:'产品',row:3}],fields:{supplierName:'合成供应商',beerName:'分析IPA',abv:'6.9',liters:'30',packageSpec:'一次性桶',quotedPrice:'900',quoteCurrency:'CNY'},matches:[],warnings:[]}];
const images=[{id:'original-label',rowId:'s0:r2',sheet:'产品',row:2,name:'原表酒标.png',dataUrl:'data:image/png;base64,'+png},{id:'unmatched',rowId:'',sheet:'产品',row:8,name:'归属不明.png',dataUrl:'data:image/png;base64,'+png}];
const html=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/brand/workspace-tokens.css"><link rel="stylesheet" href="/brand/worksheet.css"><link rel="stylesheet" href="/supplier-portal/styles.css"><link rel="stylesheet" href="/supplier-portal/worksheet.css"></head><body><main id="panel"></main><script type="module">
import {createSupplierWorksheet} from '/supplier-portal/worksheet.js';import {createLibraryImporter} from '/supplier-portal/library-import.js';
const panel=document.querySelector('#panel'),node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;},button=(label,action,kind='secondary-button')=>{const b=node('button',kind,label);b.type='button';b.onclick=()=>void action();return b;},input=(label,value='',type='text')=>{const l=node('label','field',label),i=node('input');i.type=type;i.value=value;l.append(i);return [l,i];},identity={scopeId:'synthetic-a',name:'合成供应商'},getIdentity=()=>identity,call=async(path,options={})=>{const response=await fetch(path,{...options,headers:{'Content-Type':'application/json',...options.headers},body:options.body?JSON.stringify(options.body):undefined});const d=await response.json();if(!response.ok){const e=Error(d.message);e.status=response.status;throw e;}return d;};
const common={node,button,input,call,tell:message=>{window.lastNotice=message;},getIdentity,checkIdentity:async()=>identity,panel};
window.common=common;window.openLibrary=async()=>{panel.replaceChildren();window.sheet=createSupplierWorksheet(common);panel.append(sheet.root);sheet.setRows((await call('/api/supplier/library')).items);};window.openImport=()=>{window.importer=createLibraryImporter(common);};window.identity=identity;await window.openLibrary();window.ready=true;
</script></body></html>`;
const json=(res,status,data)=>{res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
const body=async req=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);return Buffer.concat(chunks);};
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://127.0.0.1');
 if(url.pathname==='/')return res.end(html);
 if(url.pathname==='/api/supplier/library/import'){
  const bytes=await body(req);
  if(req.headers['content-type']==='application/octet-stream')return json(res,200,{prepared:true,importId:'prepared-one',sourceName:'sample.xlsx',fieldPreview:candidates.map(candidate=>({...candidate.sourceRows[0],fields:candidate.fields})),summary:{rowCount:2,unmatchedImages:1},images});
  const input=JSON.parse(bytes.toString());if(input.cancel){cancellations++;return json(res,200,{cancelled:true});}modelRequests.push(input);recognitions++;
  if(fault==='model-slow'){res.setHeader('Content-Type','application/x-ndjson');res.write([{type:'start',sourceHash},{type:'candidates',sourceHash,candidates}].map(e=>JSON.stringify(e)).join('\n')+'\n');setTimeout(()=>res.end(JSON.stringify({type:'complete',summary:{candidateCount:2}})+'\n'),1500);return;}
  res.setHeader('Content-Type','application/x-ndjson');return res.end([{type:'start',sourceHash},{type:'candidates',sourceHash,candidates},...(fault==='model-partial'?[{type:'error',message:'合成批次失败',resumeAvailable:true}]:[{type:'complete',summary:{candidateCount:2,ignoredRows:[{sheet:'产品',row:4,reason:'原表汇总行'}]}}])].map(e=>JSON.stringify(e)).join('\n')+'\n');
 }
 if(url.pathname==='/api/supplier/uploads'){
  uploads++;const input=JSON.parse((await body(req)).toString());if(fault==='image')return json(res,503,{message:'合成图片上传失败'});
  const file={id:'supplier-file-'+(input.name.startsWith('手动')?'d':'c').repeat(64),name:input.name,type:input.type,size:Buffer.from(input.dataBase64,'base64').length};files.set(file.id,file);return json(res,200,{file});
 }
 if(url.pathname.startsWith('/api/supplier/uploads/')){res.setHeader('Content-Type','image/png');return res.end(Buffer.from(png,'base64'));}
 if(url.pathname==='/api/supplier/library'){
  if(req.method==='POST'){
   const input=JSON.parse((await body(req)).toString()),key=req.headers['idempotency-key'];posts.push({key,input});
   if(fault==='401')return json(res,401,{message:'合成登录失效'});
   if(fault==='zero'||fault==='second'&&input.fields.liters==='30')return json(res,400,{message:'合成保存拒绝'});
   const source=input.importSource&&JSON.stringify(input.importSource),sourceId=source&&sources.get(source);
   if(sourceId)return json(res,200,{item:items.get(sourceId),importReused:true});
   const prior=mutations.get(key);if(prior){assert.equal(prior.fingerprint,JSON.stringify(input),'Uncertain request keeps its original key and exact payload');return json(res,200,{item:items.get(prior.id)});}
   const id=input.id||'saved-'+(items.size+1),item={id,version:(input.version||0)+1,fields:input.fields};items.set(id,item);mutations.set(key,{id,fingerprint:JSON.stringify(input)});if(source)sources.set(source,id);return json(res,200,{item});
  }
  reads++;if(fault==='read-unknown'&&url.searchParams.has('id'))return json(res,503,{message:'合成读回中断'});
  return json(res,200,{items:[...items.values()].filter(item=>url.searchParams.has('sourceHash')?sources.get(JSON.stringify({sourceHash:url.searchParams.get('sourceHash'),rowIds:[url.searchParams.get('rowId')]}))===item.id:!url.searchParams.has('id')||item.id===url.searchParams.get('id'))});
 }
 if(url.pathname==='/supplier-portal/worksheet-legacy.js'&&process.env.SUPPLIER_WORKSHEET_LEGACY_SOURCE){res.setHeader('Content-Type','text/javascript');return res.end(await readFile(process.env.SUPPLIER_WORKSHEET_LEGACY_SOURCE));}
 const file=path.join(root,'public',url.pathname);res.setHeader('Content-Type',file.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(file));
}catch(error){json(res,500,{message:error.message});}});
for(const item of originalRows)items.set(item.id,structuredClone(item));
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}),page=await browser.newPage({viewport:{width:1440,height:900}});page.on('pageerror',error=>errors.push(error.message));
const base='http://127.0.0.1:'+server.address().port,sheet=()=>page.getByRole('region',{name:'供应商完整酒款资料工作表'}),row=id=>page.locator('[data-worksheet-row="'+id+'"]');
async function scenario(name,run){await run();cases.push(name);console.log('PASS '+name);}
async function clean(){await page.waitForFunction(()=>!window.importer?.isPending());fault=null;items.clear();mutations.clear();sources.clear();files.clear();await page.evaluate(()=>localStorage.clear());await page.reload();await page.waitForFunction(()=>window.ready);}
async function prepare(){await page.evaluate(()=>window.openImport());await page.getByLabel('选择供应商酒款资料',{exact:true}).setInputFiles({name:'sample.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('synthetic file')});await page.getByRole('button',{name:'读取原件并准备核对',exact:true}).click();await page.getByRole('heading',{name:'查看分析范围',exact:true}).waitFor();}
async function analyze(){await page.getByRole('checkbox',{name:/同意将以上酒款字段/}).check();await page.getByRole('button',{name:'开始分析并自动保存',exact:true}).click();await page.waitForFunction(()=>!window.importer.isPending()||document.querySelector('.recognition-status')?.textContent.includes('已结束'));}
try{
 await page.goto(base);await page.waitForFunction(()=>window.ready);
 if(process.env.SUPPLIER_WORKSHEET_LEGACY_SOURCE)await scenario('baseline R008 reproduces zero-save without reviewed rows and blocks storage-quota mutation',async()=>{
  const before=posts.length;
  await page.evaluate(async()=>{const {createSupplierWorksheet}=await import('/supplier-portal/worksheet-legacy.js');document.querySelector('#panel').replaceChildren();window.legacy=createSupplierWorksheet({...window.common,mode:'import'});document.querySelector('#panel').append(legacy.root);legacy.setRows([{fields:{supplierName:'合成供应商',beerName:'旧流程测试',liters:'20',packageSpec:'一次性桶'}}]);});
  await page.getByRole('button',{name:'保存全部',exact:true}).click();await page.getByText('尚未核对本款，输入保留。',{exact:true}).waitFor();assert.equal(posts.length,before);
  await page.getByRole('checkbox',{name:/已核对本款/}).check();await page.evaluate(()=>{window.nativeSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new DOMException('Synthetic quota','QuotaExceededError');};});await page.getByRole('button',{name:'保存本行',exact:true}).click();await page.getByText('尚未发送资料库保存',{exact:false}).waitFor();assert.equal(posts.length,before);
  await page.evaluate(()=>{Storage.prototype.setItem=window.nativeSetItem;localStorage.clear();return window.openLibrary();});
 });
 await scenario('filter-wide select-all, partial state and keyboard selection',async()=>{
  const all=sheet().getByRole('checkbox',{name:'全选当前筛选结果（全部记录，无分页）',exact:true});await all.check();assert.equal(await sheet().locator('[data-row-select]:checked').count(),2);await row('one').locator('[data-row-select]').uncheck();assert.equal(await all.evaluate(e=>e.indeterminate),true);await sheet().getByRole('searchbox').fill('900');assert.equal(await sheet().locator('[data-worksheet-row]').count(),1);assert.equal(await all.isChecked(),true);await all.focus();await page.keyboard.press('Space');assert.equal(await row('two').locator('[data-row-select]').isChecked(),false);await sheet().getByRole('searchbox').fill('');assert.equal(await sheet().locator('[data-row-select]:checked').count(),0);
 });
 await scenario('browser quota failure still saves and separately rereads authoritative result',async()=>{
  await row('one').locator('[data-field=description]').fill('人工完整介绍\n保留换行');await row('one').getByRole('checkbox',{name:/已核对本款/}).check();await page.evaluate(()=>{window.nativeSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new DOMException('Synthetic quota','QuotaExceededError');};});
  await row('one').getByRole('button',{name:'保存本行',exact:true}).click();await page.waitForFunction(()=>window.sheet.getRows().find(row=>row.id==='one').version===2);assert.equal(items.get('one').fields.description,'人工完整介绍\n保留换行');assert(reads>1);await page.evaluate(()=>Storage.prototype.setItem=window.nativeSetItem);
 });
 await clean();await prepare();
 await scenario('preview uses label image/upload and one global analysis consent',async()=>{
  const preview=page.getByRole('region',{name:'将分析并自动保存的酒款字段与酒标图',exact:true});assert.equal(await preview.getByRole('columnheader',{name:'酒标图',exact:true}).count(),1);assert.equal(await preview.getByRole('button',{name:'上传图片',exact:true}).count(),2);assert.equal(await preview.getByRole('combobox').count(),0);assert.equal(await page.getByRole('checkbox',{name:/确认发送图片/}).count(),0);assert.equal(await preview.locator('img').count(),1);await preview.getByText('650',{exact:true}).waitFor();await preview.locator('input[type=file]').last().setInputFiles({name:'手动酒标.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});await page.waitForFunction(()=>document.querySelectorAll('.supplier-import-field-preview img').length===2);
 });
 await scenario('analysis automatically saves text, unit price and exact-row images then rereads',async()=>{
  await analyze();await page.getByText('已保存并重新读取 2 款',{exact:false}).first().waitFor();assert.equal(items.size,2);const saved=[...items.values()];assert.equal(saved.find(item=>item.fields.liters==='20').fields.quotedPrice,'650');assert.equal(saved.find(item=>item.fields.liters==='20').fields.attachments[0].name,'原表酒标.png');assert.equal(saved.find(item=>item.fields.liters==='30').fields.attachments[0].name,'手动酒标.png');assert.equal(await sheet().getByRole('checkbox',{name:/已核对本款/}).count(),0);assert.equal(await page.getByRole('button',{name:'保存全部',exact:true}).count(),0);assert.equal(await page.getByText('原件图片 · 核对所属酒款',{exact:true}).count(),0);assert.deepEqual(modelRequests.at(-1).approvedImageIds,['original-label']);assert(!modelRequests.at(-1).imageAssignments.some(a=>a.imageId.startsWith('manual-')));if(evidence)await page.screenshot({path:path.join(evidence,'import-auto-saved-desktop.png'),fullPage:true});
  await page.setViewportSize({width:1920,height:1080});if(evidence)await page.screenshot({path:path.join(evidence,'import-auto-saved-1920.png'),fullPage:true});await page.reload();await page.waitForFunction(()=>window.ready);assert.equal(await sheet().locator('[data-worksheet-row]').count(),2);assert.equal(await sheet().locator('img').count(),2);assert.equal(await sheet().locator('[data-field=quotedPrice]').first().inputValue(),'650');
 });
 await scenario('reimport same file has stable source identities without duplicate records',async()=>{await prepare();await analyze();await page.getByText('已保存并重新读取 2 款',{exact:false}).first().waitFor();assert.equal(items.size,2);});
 await scenario('same-source replay preserves intentional image removal until explicit supplement',async()=>{
  const existing=[...items.values()].find(item=>item.fields.liters==='20');existing.fields.attachments=[];existing.version++;
  await prepare();await analyze();await page.waitForFunction(()=>!window.importer.isPending());assert.equal(existing.fields.attachments.length,0);assert.equal(await sheet().getByRole('button',{name:'重试本款保存',exact:true}).count(),0);await sheet().getByText('来源已存在，本次保留资料库最新图片',{exact:false}).waitFor();
  await sheet().getByRole('button',{name:'补充本次原件酒标',exact:true}).click();await page.waitForFunction(()=>!window.importer.hasDirty()&&!window.importer.isPending());assert.equal(items.get(existing.id).fields.attachments.length,1);
 });
 await clean();fault='second';await prepare();await analyze();
 await scenario('partial save preserves successful rows and retries only failed mutation',async()=>{
  await page.getByText('未完成 1 款',{exact:false}).first().waitFor();assert.equal(items.size,1);fault=null;await sheet().getByRole('button',{name:'重试未完成的保存',exact:true}).click();await page.waitForFunction(()=>!window.importer.hasDirty()&&!window.importer.isPending());assert.equal(items.size,2);
 });
 await clean();fault='read-unknown';await prepare();await analyze();
 await scenario('unknown readback restores same payload/key after refresh before continuing',async()=>{
  await page.getByText('结果未知，原请求仍保留',{exact:false}).waitFor();assert.equal(items.size,1);const prior=posts.at(-1);await page.reload();await page.waitForFunction(()=>window.ready);await page.evaluate(()=>window.openImport());fault=null;await page.getByRole('button',{name:'恢复草稿并核对最新资料',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('[data-worksheet-row]').length===2&&!window.importer.hasDirty()&&!window.importer.isPending());assert.equal(items.size,2);assert(posts.some((entry,index)=>index>posts.indexOf(prior)&&entry.key===prior.key));
 });
 await clean();fault='image';await prepare();await analyze();
 await scenario('image upload failure persists text and price while retaining image retry',async()=>{
  await page.getByText('文字和已上传图片已保存并重新读取',{exact:false}).first().waitFor();assert.equal(items.size,2);assert.equal([...items.values()].find(i=>i.fields.liters==='20').fields.quotedPrice,'650');assert.equal([...items.values()].find(i=>i.fields.liters==='20').fields.attachments.length,0);fault=null;await sheet().getByRole('button',{name:'重试未完成的保存',exact:true}).click();await page.waitForFunction(()=>!window.importer.hasDirty());assert.equal([...items.values()].find(i=>i.fields.liters==='20').fields.attachments.length,1);
 });
 await clean();fault='zero';await prepare();await analyze();
 await scenario('zero success and expired login retain all rows without success wording',async()=>{await page.getByText('未完成 2 款',{exact:false}).first().waitFor();assert.equal(items.size,0);fault='401';await sheet().getByRole('button',{name:'重试未完成的保存',exact:true}).click();await page.getByText('合成登录失效',{exact:false}).first().waitFor();assert.equal(items.size,0);assert.equal(await sheet().locator('[data-worksheet-row]').count(),2);});
 await clean();fault='model-partial';await prepare();await analyze();
 await scenario('stream failure preserves already persisted rows; continuation does not duplicate',async()=>{await page.getByRole('alert').filter({hasText:'合成批次失败'}).waitFor();assert.equal(items.size,2);fault=null;await page.getByRole('button',{name:'继续未完成批次（沿用已批准范围）',exact:true}).click();await page.getByText('分析已结束',{exact:false}).first().waitFor();assert.equal(items.size,2);});
 await clean();await prepare();
 await scenario('automatic import continues despite browser storage quota failure',async()=>{
  await page.evaluate(()=>{window.nativeSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new DOMException('Synthetic quota','QuotaExceededError');};});await analyze();await page.getByText('已保存并重新读取 2 款',{exact:false}).first().waitFor();assert.equal(items.size,2);await page.evaluate(()=>Storage.prototype.setItem=window.nativeSetItem);
 });
 await clean();fault='model-slow';await prepare();
 await scenario('canceling an active stream retains successful data and supports continuation',async()=>{
  await page.getByRole('checkbox',{name:/同意将以上酒款字段/}).check();await page.getByRole('button',{name:'开始分析并自动保存',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('[data-save]:disabled').length===2);await page.getByRole('button',{name:'取消本次处理',exact:true}).click();await page.getByRole('alert').filter({hasText:'已取消后续分析'}).waitFor();assert.equal(items.size,2);fault=null;await page.getByRole('button',{name:'继续未完成批次（沿用已批准范围）',exact:true}).click();await page.getByText('分析已结束',{exact:false}).first().waitFor();assert.equal(items.size,2);
 });
 await scenario('390px worksheet has local scrolling and touch-size select-all',async()=>{await page.setViewportSize({width:390,height:844});await page.evaluate(()=>window.openLibrary());await sheet().getByRole('heading').waitFor();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));const all=sheet().getByRole('checkbox',{name:'全选当前筛选结果（全部记录，无分页）',exact:true});await all.check();assert.equal(await sheet().locator('[data-row-select]:checked').count(),2);if(evidence)await page.screenshot({path:path.join(evidence,'import-library-mobile.png'),fullPage:true});});
 assert.deepEqual(errors,[]);console.log(`Supplier worksheet ${cases.length}/${cases.length} scenarios passed; synthetic HTTP only.`);
}catch(error){if(evidence){await page.screenshot({path:path.join(evidence,'failure.png'),fullPage:true});await writeFile(path.join(evidence,'failure-aria.txt'),await page.locator('body').ariaSnapshot());}throw error;}finally{if(evidence)await writeFile(path.join(evidence,'results.json'),JSON.stringify({cases,errors,posts:posts.length,reads,uploads,recognitions,cancellations,limitations:['Browser HTTP fixtures exercise controls and recovery; actual Mongo persistence is validated separately.','No real model, supplier account, private configuration, operating database or physical phone.']},null,2));await browser.close();await new Promise(resolve=>server.close(resolve));}
