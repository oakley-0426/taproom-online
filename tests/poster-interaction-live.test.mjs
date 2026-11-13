// Explicit live-model regression against the isolated synthetic 3158 service.
// This test changes only its browser draft; it does not save business records.
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import path from 'node:path';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),base='http://127.0.0.1:3158';
const evidence=path.resolve(process.env.POSTER_LIVE_EVIDENCE||path.join(root,'outputs','poster-button-validation-'+randomUUID()));
await mkdir(evidence,{recursive:true,mode:0o700});
const access=await readFile(process.env.POSTER_TEST_ACCESS_FILE||path.join(root,'.runtime/preparation-refinement/ACCESS.md'),'utf8');
const username=access.match(/账号：([^\n]+)/)?.[1].trim(),password=access.match(/密码：([^\n]+)/)?.[1].trim();assert(username&&password,'Synthetic test access is required.');
const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})}),context=await browser.newContext({viewport:{width:1440,height:1050}}),page=await context.newPage();
page.setDefaultTimeout(30000);
const errors=[],cases=[],models=[];page.on('pageerror',error=>errors.push(error.message));
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,message,timeout=60000){const end=Date.now()+timeout;while(Date.now()<end){if(await check())return;await wait(100);}throw Error(message);}
async function scenario(name,work){const at=Date.now();try{await work();cases.push({name,status:'passed',milliseconds:Date.now()-at});console.log('PASS poster interaction: '+name);}catch(error){cases.push({name,status:'failed',message:error.message});throw error;}}
async function store(){const response=await context.request.get(base+'/api/store');assert.equal(response.status(),200);return response.json();}
async function chooseBeer(name){await page.getByRole('button',{name:'选择酒款',exact:true}).click();await page.getByLabel('搜索海报酒款',{exact:true}).fill(name);await page.getByRole('button',{name:'使用酒款：'+name,exact:true}).click();}
async function fieldText(key){await page.getByLabel(/^选择文字区域/).selectOption(key);return page.locator('.poster-tools textarea').inputValue();}
async function editText(key,text){await page.getByLabel(/^选择文字区域/).selectOption(key);await page.locator('.poster-tools textarea').fill(text);}
async function assertCopy(copy){for(const key of ['taste','headline','tagline'])assert.equal(await fieldText(key),copy[key]);}
async function generate(label){const pending=page.waitForResponse(response=>response.url()===base+'/api/posters/copy'&&response.request().method()==='POST',{timeout:180000});await page.getByRole('button',{name:label,exact:true}).click();const response=await pending,data=await response.json();assert.equal(response.status(),200,data.message||'Live model generation failed.');assert.equal(data.candidates.length,3);await until(async()=>await page.locator('.poster-creation-progress').count()===0&&await page.locator('.poster-copy-comparison article').count()===3,'Generated candidates did not settle in the editor.');models.push({provider:data.provider,candidates:data.candidates});return data;}
async function usableCandidate(data,skip=-1){for(let index=0;index<data.candidates.length;index++)if(index!==skip&&await page.locator('.poster-copy-comparison article').nth(index).getByRole('button').isEnabled())return index;throw Error('No usable candidate in the current template.');}
let before,result={};
try{
 const initialIdentity=await(await context.request.get(base+'/api/v084-development')).json();if(process.env.EXPECTED_BUILD_ID)assert.equal(initialIdentity.buildId,process.env.EXPECTED_BUILD_ID,'The live service is not the expected production build.');
 const login=await context.request.post(base+'/api/auth',{headers:{Origin:base},data:{action:'login',username,password}});assert.equal(login.status(),200,'Synthetic login failed.');
 const config=await(await context.request.get(base+'/api/posters/copy')).json();assert(config.enabled&&config.configured);before=await store();
 await page.goto(base+'/posters');await chooseBeer('正常人');
 await scenario('type multiple taste words, expose length limits, and reset raw text on beer switch',async()=>{
  const input=page.getByLabel('文案口味关键词',{exact:true});await input.fill('');await input.pressSequentially('柑橘、清爽',{delay:40});assert.equal(await input.inputValue(),'柑橘、清爽');
  await input.fill('柑橘清爽');await page.getByText('每个口味词最多 3 个字，请用顿号或逗号分隔。',{exact:true}).waitFor();assert(await page.getByRole('button',{name:'生成三套文案',exact:true}).isDisabled());
  await input.fill('酸、甜、苦、清、爽、麦、香、顺、滑');await page.getByText('最多填写 8 个口味词。',{exact:true}).waitFor();assert(await page.getByRole('button',{name:'生成三套文案',exact:true}).isDisabled());
  await chooseBeer('聊天记录');const expected=await input.inputValue();await chooseBeer('正常人');await input.fill(expected+'、');assert.equal(await input.inputValue(),expected+'、');await chooseBeer('聊天记录');await until(async()=>await input.inputValue()===expected,'Changing beer retained the previous raw taste input.');
  await chooseBeer('正常人');await input.fill('清爽、麦香');await page.getByLabel('海报创作要求',{exact:true}).fill('本地合成测试。简短口语，轻松顽皮，只使用已保存资料和口味提示，不写原料、在售、到货、奖项或其他事实。');await until(async()=>await page.getByRole('button',{name:'生成三套文案',exact:true}).isEnabled(),'Correcting taste input did not enable generation.');
 });
 let first,firstIndex;
 await scenario('one explicit click invokes the real model and the selected candidate is adopted',async()=>{
  first=await generate('生成三套文案');firstIndex=await usableCandidate(first);await page.screenshot({path:path.join(evidence,'01-real-three-candidates.png'),fullPage:true});await page.locator('.poster-copy-comparison article').nth(firstIndex).getByRole('button').click();await assertCopy(first.candidates[firstIndex].copy);
 });
 await scenario('partial and complete handwritten copy stays protected until explicitly released',async()=>{
  const manual='风吹过手写杯沿';await editText('headline',manual);const nextIndex=await usableCandidate(first,firstIndex);await page.locator('.poster-copy-comparison article').nth(nextIndex).getByRole('button').click();assert.equal(await fieldText('headline'),manual);assert.equal(await fieldText('taste'),first.candidates[nextIndex].copy.taste);
  await editText('taste','清爽\n麦香');await editText('tagline','坐下聊两句');await page.getByText(/三处创作文字都已手写/).waitFor();for(const button of await page.locator('.poster-copy-comparison article').getByRole('button').all())assert(await button.isDisabled());
  await page.getByRole('checkbox',{name:/采用时保留/}).uncheck();await page.locator('.poster-copy-comparison article').nth(nextIndex).getByRole('button').click();await assertCopy(first.candidates[nextIndex].copy);
 });
 let second;
 await scenario('regeneration invokes the real model again and leaves the existing artwork untouched until adoption',async()=>{
  const current={};for(const key of ['taste','headline','tagline'])current[key]=await fieldText(key);second=await generate('重新生成文案');await assertCopy(current);const index=await usableCandidate(second);await page.locator('.poster-copy-comparison article').nth(index).getByRole('button').click();await assertCopy(second.candidates[index].copy);await page.screenshot({path:path.join(evidence,'02-regenerated-and-adopted.png'),fullPage:true});
 });
 await scenario('cancelling a held client request preserves manual edits and previous candidates',async()=>{
  const manual='取消后仍在这里';await editText('headline',manual);let entered;const requestSeen=new Promise(resolve=>{entered=resolve;});const hold=async route=>{entered();};await page.route(base+'/api/posters/copy',hold);
  try{await page.getByRole('button',{name:'重新生成文案',exact:true}).click();await requestSeen;await page.getByRole('button',{name:'取消创作',exact:true}).click();assert.equal(await fieldText('headline'),manual);assert.equal(await page.locator('.poster-copy-comparison article').count(),3);}finally{await page.unroute(base+'/api/posters/copy',hold);}
 });
 await scenario('PNG export failure keeps the original export button usable and retry downloads real PNG bytes',async()=>{
  const button=page.getByRole('button',{name:'导出 PNG',exact:true});await until(async()=>await button.isEnabled(),'PNG export did not become ready.');
  await page.evaluate(()=>{const original=HTMLCanvasElement.prototype.toBlob;HTMLCanvasElement.prototype.toBlob=function(...args){HTMLCanvasElement.prototype.toBlob=original;throw Error('合成PNG单次失败');};});
  await button.click();await page.getByText('合成PNG单次失败。当前海报已保留，请重新点击 PNG 或 PSD 导出。',{exact:true}).waitFor();assert(await button.isEnabled());assert.equal(await fieldText('headline'),'取消后仍在这里');
  const pending=page.waitForEvent('download');await button.click();const download=await pending,destination=path.join(evidence,'retry-poster.png');await download.saveAs(destination);const bytes=await readFile(destination);assert(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));await page.screenshot({path:path.join(evidence,'03-png-retry.png'),fullPage:true});
 });
 const after=await store();assert.equal(after.revision,before.revision);assert.equal(digest(after.state),digest(before.state));assert.deepEqual(errors,[]);assert.equal(models.length,2);
 const identity=await(await context.request.get(base+'/api/v084-development')).json();if(process.env.EXPECTED_BUILD_ID)assert.equal(identity.buildId,process.env.EXPECTED_BUILD_ID);result={status:'passed',buildId:identity.buildId,model:config.model,realModelCalls:models.length,sharedStoreUnchanged:true,revision:after.revision,cases,pageErrors:errors,cancellation:'held browser request cancelled before provider transport',evidence};
 console.log(JSON.stringify(result));
}catch(error){result={status:'failed',message:error.message,cases,pageErrors:errors,realModelCalls:models.length,evidence};await page.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});throw error;}
finally{await context.request.post(base+'/api/auth',{headers:{Origin:base},data:{action:'logout'}}).catch(()=>{});await browser.close();await writeFile(path.join(evidence,'model-results.json'),JSON.stringify(models,null,2)+'\n',{mode:0o600});await writeFile(path.join(evidence,'result.json'),JSON.stringify(result,null,2)+'\n',{mode:0o600});}
