// Explicit live regression against the isolated synthetic 3158 service.
// Only this browser's private poster draft changes; business records stay untouched.
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import path from 'node:path';
import {readPsd} from 'ag-psd';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),base=process.env.POSTER_TEST_BASE_URL||'http://127.0.0.1:3158';
const evidence=path.resolve(process.env.POSTER_SINGLE_LINE_EVIDENCE||path.join(root,'outputs','poster-single-line-'+randomUUID()));
await mkdir(evidence,{recursive:true,mode:0o700});
const templates=JSON.parse(await readFile(path.join(root,'lib/poster-templates.json'),'utf8'));
const access=await readFile(process.env.POSTER_TEST_ACCESS_FILE||path.join(root,'.runtime/preparation-refinement/ACCESS.md'),'utf8');
const username=access.match(/账号：([^\n]+)/)?.[1].trim(),password=access.match(/密码：([^\n]+)/)?.[1].trim();
assert(username&&password,'Synthetic test access is required.');
const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
const context=await browser.newContext({viewport:{width:1440,height:1050}}),page=await context.newPage();
page.setDefaultTimeout(30000);
const modelMode=process.env.POSTER_SINGLE_LINE_MODEL_MODE||'fixture';assert(['live','fixture'].includes(modelMode));
const cases=[],errors=[],modelResults=[],layouts=[];let realModelCalls=0,modelRequests=0,result={},before;
const compact=text=>text.replace(/\s/gu,'');
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,message,timeout=60000){const end=Date.now()+timeout;while(Date.now()<end){if(await check())return;await delay(100);}throw Error(message);}
async function scenario(name,work){const at=Date.now();try{await work();cases.push({name,status:'passed',milliseconds:Date.now()-at});console.log('PASS poster single line: '+name);}catch(error){cases.push({name,status:'failed',message:error.message});throw error;}}
async function store(){const response=await context.request.get(base+'/api/store');assert.equal(response.status(),200);return response.json();}
async function identity(){const response=await context.request.get(base+'/api/v084-development');assert.equal(response.status(),200);const data=await response.json();assert.equal(data.synthetic,true,'Only the isolated synthetic application may be tested.');assert.equal(data.environment,'isolated-preparation-refinement','Wrong isolated runtime profile.');if(process.env.EXPECTED_BUILD_ID)assert.equal(data.buildId,process.env.EXPECTED_BUILD_ID,'Wrong live production build.');return data;}
async function editor(key){await page.getByLabel(/^选择文字区域/).selectOption(key);return page.locator('.poster-tools textarea');}
async function editText(key,text){await(await editor(key)).fill(text);}
async function fieldText(key){return(await editor(key)).inputValue();}
async function settled(){await until(async()=>await page.locator('.poster-loading,.poster-rendering').count()===0&&await page.getByRole('button',{name:'导出 PNG',exact:true}).isEnabled(),'Poster did not finish rendering with export available.');}
async function snapshot(){return page.evaluate(()=>{const entry=Object.entries(localStorage).find(([key])=>key.startsWith('taproom:poster:v1:'));return entry?{key:entry[0],draft:JSON.parse(entry[1])}:null;});}
async function persisted(check,message){await until(async()=>{const saved=await snapshot();return saved&&check(saved.draft);},message);return snapshot();}
async function clearTrace(){await page.evaluate(()=>{window.__posterTextTrace=[];});}
function paintedRow(records,text){
 const expected=compact(text),matches=[];
 for(let start=0;start<records.length;start++){
  const parts=[];let combined='';
  for(let i=start;i<records.length;i++){
   parts.push(records[i]);combined+=compact(records[i].text);
   if(!expected.startsWith(combined))break;
   if(combined===expected){matches.push(parts);break;}
  }
 }
 return matches.at(-1);
}
async function assertCanvasCopy(template,copy,manual={}){
 await settled();
 const records=await page.evaluate(()=>window.__posterTextTrace||[]),summary={templateId:template.id,fields:{}};
 for(const key of ['headline','tagline']){
  const parts=paintedRow(records,copy[key]);
  assert(parts?.length,`${template.id}:${key} was not painted completely.`);
  const row=parts[0],field=template.fields.find(field=>field.key===key),horizontalScale=manual[key]?.horizontalScale??field.typography?.horizontalScale??1;
  // Mixed Chinese/Latin font runs may paint the same line in several pieces.
  const baselines=parts.map(part=>part.transform[5]-part.transform[1]/part.transform[0]*part.transform[4]);
  const rows=[];for(let i=0;i<parts.length;i++){let row=rows.find(row=>Math.abs(row.baseline-baselines[i])<.1);if(!row){row={baseline:baselines[i],width:0};rows.push(row);}row.width+=parts[i].width*horizontalScale;}
  assert(rows.length<=(key==='headline'?2:1),`${template.id}:${key} exceeds its row limit.`);
  assert(parts.every(part=>!/[\r\n]/.test(part.text)),`${template.id}:${key} contains a rendered hard break.`);
  const width=Math.max(...rows.map(row=>row.width));
  assert(width<=field.width+2,`${template.id}:${key} exceeds the available text width.`);
  summary.fields[key]={text:parts.map(part=>part.text).join(''),font:row.font,tracking:row.letterSpacing,width,availableWidth:field.width,transform:row.transform,pieces:parts.length,rows:rows.length};
 }
 const tastes=copy.taste.split('\n');assert.equal(tastes.length,2);
 const tasteRows=tastes.map(text=>records.filter(record=>record.text===text).at(-1));
 assert(tasteRows.every(Boolean),`${template.id}: taste lines were not both painted.`);
 assert(Math.abs(tasteRows[0].transform[5]-tasteRows[1].transform[5])>5,`${template.id}: taste words must remain on separate baselines.`);
 summary.taste=tasteRows.map(row=>({text:row.text,transform:row.transform}));layouts.push(summary);return summary;
}
async function chooseBeer(name){await page.getByRole('button',{name:'选择酒款',exact:true}).click();await page.getByLabel('搜索海报酒款',{exact:true}).fill(name);await page.getByRole('button',{name:'使用酒款：'+name,exact:true}).click();}
async function selectTemplate(template){await clearTrace();await page.locator('.poster-templates button').filter({has:page.locator(`img[src="${template.thumbnail}"]`)}).click();currentTemplate=template.id;await until(async()=>await page.locator('.poster-templates button.active').getAttribute('title')===template.name,'Template selection did not settle.');}
let currentTemplate='1';
const manual={headline:{text:'金色气泡\n轻轻冒头',scale:1.2,color:'#123456',fontSize:200,tracking:35,horizontalScale:1.1,offsetX:12,offsetY:-4},tagline:{text:'来一口\n试试',scale:1,color:'#263d27'},taste:{text:'清爽\n麦香',scale:1,color:'#111111'}};
const legacyCopy=Object.fromEntries(Object.entries(manual).map(([key,edit])=>[key,edit.text]));
page.on('pageerror',error=>errors.push(error.message));
page.on('request',request=>{if(request.url()===base+'/api/posters/copy'&&request.method()==='POST'){modelRequests++;if(modelMode==='live')realModelCalls++;}});
await context.addInitScript(()=>{
 window.__posterTextTrace=[];
 const original=CanvasRenderingContext2D.prototype.fillText;
 CanvasRenderingContext2D.prototype.fillText=function(text,...args){
  if(this.canvas.width===2250&&this.canvas.height===3855){const transform=this.getTransform();window.__posterTextTrace.push({text:String(text),font:this.font,letterSpacing:this.letterSpacing,width:this.measureText(String(text)).width,transform:[transform.a,transform.b,transform.c,transform.d,transform.e,transform.f]});if(window.__posterTextTrace.length>12000)window.__posterTextTrace.splice(0,6000);}
  return original.call(this,text,...args);
 };
});
try{
 const initial=await identity();
 const login=await context.request.post(base+'/api/auth',{headers:{Origin:base},data:{action:'login',username,password}});assert.equal(login.status(),200,'Synthetic login failed.');
 const config=await(await context.request.get(base+'/api/posters/copy')).json();if(modelMode==='live')assert(config.enabled&&config.configured,'Explicit live poster model is not configured.');
 before=await store();await page.goto(base+'/posters');await chooseBeer(process.env.POSTER_TEST_BEER_NAME||'正常人');
 await scenario('headline hard breaks stay on two rows, tagline stays single-line and old draft formatting survives',async()=>{
  await editText('headline',manual.headline.text);await editText('tagline',manual.tagline.text);await editText('taste',manual.taste.text);
  const saved=await persisted(draft=>compact(draft.edits.headline?.text||'')===compact(manual.headline.text)&&compact(draft.edits.tagline?.text||'')===compact(manual.tagline.text),'Typed draft did not persist.');
  // Restore an actual pre-fix draft: the raw hard breaks and manual marks survive.
  saved.draft.edits={...saved.draft.edits,...manual};saved.draft.manualKeys=['headline','tagline','taste'];
  // Seed after beforeunload has persisted the outgoing state, before React restores.
  await page.addInitScript(({key,draft,marker})=>{if(!sessionStorage.getItem(marker)){localStorage.setItem(key,JSON.stringify(draft));sessionStorage.setItem(marker,'1');}},{...saved,marker:'poster-single-line-legacy-'+randomUUID()});await page.reload();
  await assertCanvasCopy(templates.find(template=>template.id===currentTemplate),legacyCopy,manual);
  const recovered=await snapshot();for(const key of Object.keys(manual))for(const parameter of Object.keys(manual[key]).filter(parameter=>parameter!=='text'))assert.equal(recovered.draft.edits[key][parameter],manual[key][parameter],`${key}.${parameter} changed on restore.`);
  assert.equal(compact(await fieldText('headline')),compact(manual.headline.text));assert.equal(await fieldText('taste'),manual.taste.text);
  await page.screenshot({path:path.join(evidence,'01-old-draft-single-line.png'),fullPage:true});
 });
 await scenario('all 17 fixed headline boxes fit two rows, tagline stays one row and taste keeps two rows',async()=>{
  for(const template of templates){if(template.id!==currentTemplate)await selectTemplate(template);else{const other=templates.find(other=>other.id!==currentTemplate);await selectTemplate(other);await selectTemplate(template);}await assertCanvasCopy(template,legacyCopy,manual);}
  assert.equal(new Set(layouts.map(layout=>layout.templateId)).size,17);assert.equal(realModelCalls,0,'Changing templates or recovering drafts must not call the model.');
 });
 await scenario('PNG and editable PSD use the same headline rows, tagline and fitted font size',async()=>{
  const template=templates.find(template=>template.id==='13');await selectTemplate(template);const layout=await assertCanvasCopy(template,legacyCopy,manual);
  const pngPending=page.waitForEvent('download');await page.getByRole('button',{name:'导出 PNG',exact:true}).click();const png=await pngPending,pngPath=path.join(evidence,'single-line.png');await png.saveAs(pngPath);assert((await readFile(pngPath)).subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
  const psdPending=page.waitForEvent('download',{timeout:120000});await page.getByRole('button',{name:'导出 PSD',exact:true}).click();const psdDownload=await psdPending,psdPath=path.join(evidence,'single-line.psd');await psdDownload.saveAs(psdPath);
  const psd=readPsd(await readFile(psdPath),{skipLayerImageData:true,skipCompositeImageData:true,skipThumbnail:true}),textLayers=psd.children.find(layer=>layer.name==='可编辑文字').children;
  for(const key of ['headline','tagline']){const field=template.fields.find(field=>field.key===key),layer=textLayers.find(layer=>layer.name===field.label);assert(layer?.text);assert(layer.text.text.split(/\r\n|[\r\n]/).length<=(key==='headline'?2:1),`${key} PSD native text exceeds its row limit.`);if(key==='headline')assert.equal(layer.text.text.split(/\r\n|[\r\n]/).length,layout.fields[key].rows,'PSD native headline rows differ from preview');assert.equal(compact(layer.text.text),compact(manual[key].text));const browserSize=Number(layout.fields[key].font.match(/([\d.]+)px/)[1]);assert(Math.abs(layer.text.style.fontSize-browserSize)<.01,`${key} PSD size differs from the preview.`);}
  const taste=textLayers.find(layer=>layer.name===template.fields.find(field=>field.key==='taste').label);assert.equal(taste.text.text,manual.taste.text);
  await page.screenshot({path:path.join(evidence,'02-png-psd-consistent.png'),fullPage:true});
 });
 await scenario('unreadable overlong manual text shows an error and recovers without clipping or an export',async()=>{
  await editText('headline','长'.repeat(500));await page.getByRole('alert').filter({hasText:/超出文字框/}).waitFor();assert(await page.getByRole('button',{name:'导出 PNG',exact:true}).isDisabled());assert(await page.getByRole('button',{name:'导出 PSD',exact:true}).isDisabled());
  await clearTrace();await editText('headline',manual.headline.text);await assertCanvasCopy(templates.find(template=>template.id===currentTemplate),legacyCopy,manual);
 });
 await scenario(modelMode==='live'?'one explicit real model call returns three candidates under the headline/tagline row limits':'synthetic candidates exercise single-line headline adoption without a provider call',async()=>{
  if(modelMode==='fixture')await page.route(base+'/api/posters/copy',async route=>{const input=route.request().postDataJSON();await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({requestKey:input.requestKey,provider:'合成排版夹具（未调用模型）',candidates:[{id:'fixture-visual',title:'有画面感',basis:[],copy:{taste:'清爽\n麦香',headline:'气泡轻轻冒头',tagline:'来一口试试'}},{id:'fixture-playful',title:'带一点顽皮',basis:[],copy:{taste:'麦香\n清爽',headline:'今天聊点轻松的',tagline:'坐下喝一口'}},{id:'fixture-social',title:'朋友间的一杯',basis:[],copy:{taste:'清爽\n麦香',headline:'给朋友留个位置',tagline:'来聊两句'}}]})});});
  await page.getByLabel('文案口味关键词',{exact:true}).fill('清爽、麦香');await page.getByLabel('海报创作要求',{exact:true}).fill('本地合成排版验收。主句和推荐语都只写一行短句，不含换行。只用已确认资料和口味提示，不写原料、到货、在售或奖项。');
  const button=page.getByRole('button',{name:'生成三套文案',exact:true});await until(async()=>await button.isEnabled(),'Explicit model generation is unavailable.');
  const pending=page.waitForResponse(response=>response.url()===base+'/api/posters/copy'&&response.request().method()==='POST',{timeout:180000});await button.click();const response=await pending,data=await response.json();assert.equal(response.status(),200,data.message||'The one real model call failed; no retry is permitted.');modelResults.push({provider:data.provider,candidates:data.candidates});assert.equal(data.candidates.length,3);
  for(const candidate of data.candidates){assert(candidate.copy.headline.split(/\r\n|[\r\n]/).length===1);assert(!/[\r\n]/.test(candidate.copy.tagline),'tagline returned hard breaks.');assert.equal(candidate.copy.taste.split('\n').length,2);}
  await until(async()=>await page.locator('.poster-creation-progress').count()===0&&await page.locator('.poster-copy-comparison article').count()===3,'The three real candidates did not settle.');await page.getByRole('checkbox',{name:/采用时保留/}).uncheck();
  const index=await(async()=>{for(let i=0;i<data.candidates.length;i++)if(await page.locator('.poster-copy-comparison article').nth(i).getByRole('button').isEnabled())return i;throw Error('No real model candidate can be adopted.');})();
  await clearTrace();await page.locator('.poster-copy-comparison article').nth(index).getByRole('button').click();for(const key of ['headline','tagline','taste'])assert.equal(await fieldText(key),data.candidates[index].copy[key]);
  await assertCanvasCopy(templates.find(template=>template.id===currentTemplate),data.candidates[index].copy,manual);assert.equal(realModelCalls,modelMode==='live'?1:0);await page.screenshot({path:path.join(evidence,modelMode==='live'?'03-real-model-single-line.png':'03-fixture-single-line.png'),fullPage:true});
 });
 await scenario('candidate layout guidance remains editable and adoptable after narrowing the tagline box',async()=>{
  await editor('tagline');await page.locator('.poster-parameters > summary').click();
  const width=page.getByLabel('区域宽度 px',{exact:true}),original=await width.inputValue();
  await width.fill('50');await until(async()=>{const buttons=await page.locator('.poster-copy-comparison article').getByRole('button').all();return buttons.length===3&&(await Promise.all(buttons.map(button=>button.isEnabled()))).every(Boolean)&&await page.locator('.poster-copy-layout-error').count()===3;},'Layout guidance incorrectly blocked adoption.');
  await page.locator('.poster-copy-edit').first().getByText('修改这套文案',{exact:true}).click();await page.getByLabel('方案 1 中央主文案',{exact:true}).fill('只改第一套\n继续编辑');assert.equal(await page.getByLabel('方案 1 中央主文案',{exact:true}).inputValue(),'只改第一套\n继续编辑');
  await width.fill(original);await until(async()=>{const buttons=await page.locator('.poster-copy-comparison article').getByRole('button').all();return buttons.length===3&&(await Promise.all(buttons.map(button=>button.isEnabled()))).every(Boolean);},'Candidates stayed disabled after the text box recovered.');
  await settled();assert.equal(realModelCalls,modelMode==='live'?1:0);assert.equal(modelRequests,1,'Resizing an existing candidate must not request the model again.');
 });
 const after=await store();assert.equal(after.revision,before.revision);assert.equal(digest(after.state),digest(before.state));assert.deepEqual(errors,[]);const finalIdentity=await identity();assert.equal(finalIdentity.buildId,initial.buildId,'Service build changed during the test.');
 result={status:'passed',modelMode,buildId:finalIdentity.buildId,realModelCalls,modelRequests,sharedStoreUnchanged:true,revision:after.revision,cases,pageErrors:errors,templates:17,evidence};console.log(JSON.stringify(result));
}catch(error){result={status:'failed',modelMode,message:error.message,cases,pageErrors:errors,realModelCalls,modelRequests,evidence};await page.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});throw error;}
finally{await context.request.post(base+'/api/auth',{headers:{Origin:base},data:{action:'logout'}}).catch(()=>{});await browser.close();await writeFile(path.join(evidence,'model-results.json'),JSON.stringify(modelResults,null,2)+'\n',{mode:0o600});await writeFile(path.join(evidence,'layouts.json'),JSON.stringify(layouts,null,2)+'\n',{mode:0o600});await writeFile(path.join(evidence,'result.json'),JSON.stringify(result,null,2)+'\n',{mode:0o600});}
