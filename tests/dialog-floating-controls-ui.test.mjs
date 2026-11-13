// Mount the actual shared Dialog and FeedbackWidget in Chromium, without an
// application service/database. API responses and the form are synthetic UI
// fixtures; this verifies layout, Radix focus, and portal state retention only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwindcss from '@tailwindcss/postcss';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const evidence = path.resolve(process.env.DIALOG_FLOATING_EVIDENCE_DIR || path.join(root, 'outputs/dialog-floating-controls-validation'));
await mkdir(evidence, {recursive: true});
const compiled = await postcss([tailwindcss()]).process(await readFile(path.join(root, 'app/globals.css'), 'utf8'), {from: path.join(root, 'app/globals.css')});
const css = [compiled.css, ...await Promise.all(['brand-theme.css', 'experience-theme.css', 'feedback.css', 'feedback-widget.css'].map(file => readFile(path.join(root, 'app', file), 'utf8')))].join('\n');
const bundle = await build({
  stdin: {contents: `import React, {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {Dialog,DialogContent,DialogTitle,DialogDescription} from './components/ui/dialog';
    import FeedbackWidget from './app/feedback-widget';
    function Fixture(){const [open,setOpen]=useState(false),[batch,setBatch]=useState(''),[edits,setEdits]=useState(0);return <>
      <button id="open-business" onClick={()=>setOpen(true)}>打开合成业务弹窗</button>
      <section style={{height:1800}} aria-label="合成移动工作表"><button id="worksheet-edit" data-clicks={edits} style={{position:'absolute',right:42,top:'calc(100vh - 69px)',width:149,height:44}} onClick={()=>setEdits(value=>value+1)}>编辑酒款</button></section>
      <Dialog open={open} onOpenChange={setOpen}><DialogContent className="app-dialog" style={location.search.includes('flex')?{display:'flex',flexDirection:'column'}:undefined}>
        <DialogTitle>酒款核对与到货准备</DialogTitle><DialogDescription>合成界面验证；不登记采购或库存。</DialogDescription>
        <section className="detail-hero"><div className="beer-art detail-art"><img alt="合成酒款图片" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='180'%3E%3Crect width='120' height='180' fill='%2392a76e'/%3E%3C/svg%3E"/></div><h2>合成酒款</h2><p>K-UI-0001 · 20 L</p><strong>资料已准备，等待到货</strong></section>
        <label>合成批次<input id="batch" value={batch} onChange={e=>setBatch(e.target.value)}/></label>
        {Array.from({length:18},(_,i)=><p key={i}>第 {i+1} 项合成核对资料：酒款名称、杯型、价格和海报说明。</p>)}
        <button id="next-step">下一步：核对信息</button>
      </DialogContent></Dialog><FeedbackWidget/></>}
    createRoot(document.getElementById('root')).render(<Fixture/>);`, loader: 'tsx', resolveDir: root},
  bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
  define: {'process.env.NODE_ENV': '"production"'}, loader: {'.css': 'empty'},
  plugins: [{name: 'fixture-pathname', setup(builder) {
    builder.onResolve({filter: /^next\/navigation$/}, () => ({path: 'fixture-pathname', namespace: 'fixture'}));
    builder.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({contents: "export const usePathname=()=>'/';", loader: 'js'}));
  }}],
});
const browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});
const page = await browser.newPage();
const errors = [], results = [];
page.on('pageerror', error => errors.push(error.message));
const intersects = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
await page.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.origin !== 'http://r001.test') return route.abort();
  if (url.pathname === '/') return route.fulfill({contentType: 'text/html', body: '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>'});
  const body = url.pathname === '/api/account' ? {user: {id: 'floating-ui', mustChangePassword: false}} : {me: {id: 'floating-ui', permissions: []}, feedbacks: [], notifications: [], unreadCount: 0};
  return route.fulfill({contentType: 'application/json', body: JSON.stringify(body)});
});
try {
  await page.setViewportSize({width:390,height:900});await page.goto('http://r001.test/');
  await page.addStyleTag({content:css});await page.addScriptTag({content:bundle.outputFiles[0].text});
  const launch=page.getByTestId('feedback-widget-trigger'),edit=page.locator('#worksheet-edit');await launch.waitFor();
  const clearButtons=()=>page.waitForFunction(()=>{
    const a=document.querySelector('[data-testid="feedback-widget-trigger"]')?.getBoundingClientRect(),b=document.getElementById('worksheet-edit')?.getBoundingClientRect();
    return a&&b&&!(a.x<b.right&&a.right>b.x&&a.y<b.bottom&&a.bottom>b.y)&&a.x>=0&&a.y>=0&&a.right<=innerWidth&&a.bottom<=innerHeight;
  });
  await clearButtons();const shifted=await launch.boundingBox();assert(shifted.y<842,'the colliding corner moves upward');
  const editBox=await edit.boundingBox();await edit.click({position:{x:editBox.width-2,y:editBox.height/2}});assert.equal(await edit.getAttribute('data-clicks'),'1','the original right edge reaches the worksheet edit action');
  await page.screenshot({path:path.join(evidence,'390-worksheet-launcher-clearance.png')});
  await launch.click();const mobileFeedback=page.getByRole('dialog',{name:'反馈问题',exact:true});await mobileFeedback.waitFor();await mobileFeedback.getByRole('button',{name:'关闭反馈面板',exact:true}).click();await mobileFeedback.waitFor({state:'hidden'});
  await page.evaluate(()=>window.scrollTo(0,400));await page.waitForFunction(()=>Math.abs(document.querySelector('[data-testid="feedback-widget-trigger"]').getBoundingClientRect().bottom-(innerHeight-12))<1);
  await page.evaluate(()=>window.scrollTo(0,0));await clearButtons();
  await page.setViewportSize({width:520,height:700});await clearButtons();assert((await launch.boundingBox()).y<642,'resize recomputes clearance at the new corner');
  await edit.evaluate(element=>{element.hidden=true;});await page.waitForFunction(()=>Math.abs(document.querySelector('[data-testid="feedback-widget-trigger"]').getBoundingClientRect().bottom-(innerHeight-12))<1);
  await edit.evaluate(element=>{element.hidden=false;});await clearButtons();
  await page.screenshot({path:path.join(evidence,'520-resized-launcher-clearance.png')});
  results.push({case:'nonmodal controls',passed:true,checks:['390px right-edge click','launcher remains reachable','scroll restores default','resize recomputes clearance','DOM visibility updates']});
  for (const {viewport,layout} of ['grid','flex'].flatMap(layout=>[{width:1440,height:1000},{width:390,height:844},{width:320,height:740}].map(viewport=>({viewport,layout})))) {
    await page.setViewportSize(viewport); await page.goto(`http://r001.test/?layout=${layout}`);
    await page.addStyleTag({content:css}); await page.addScriptTag({content:bundle.outputFiles[0].text});
    const trigger=page.getByTestId('feedback-widget-trigger'); await trigger.waitFor();
    await page.locator('#open-business').click();
    const dialog=page.getByRole('dialog',{name:'酒款核对与到货准备',exact:true});
    await dialog.waitFor();
    await dialog.evaluate(element=>Promise.all(element.getAnimations().map(animation=>animation.finished.catch(()=>{}))));
    assert.equal(await dialog.getByLabel('合成批次',{exact:true}).evaluate(element=>element===document.activeElement),true,'business autofocus keeps its original first form field');
    await dialog.getByLabel('合成批次',{exact:true}).fill('UI-草稿-保留');
    await dialog.evaluate(element=>{element.scrollTop=0;});
    await page.waitForFunction(()=>document.querySelector('[data-slot="dialog-floating-controls"] > .feedback-widget-trigger-slot'));
    const close=dialog.getByRole('button',{name:'关闭',exact:true});
    const geometry=await dialog.evaluate(element=>{
      const rect=node=>{const r=node.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};};
      const controls=element.querySelector('[data-slot="dialog-floating-controls"]'),title=element.querySelector('[data-slot="dialog-title"]');
      const range=document.createRange();range.selectNodeContents(title);
      return {dialog:rect(element),rail:rect(controls),title:rect(title),titleText:rect(range),padding:parseFloat(getComputedStyle(element).paddingTop),pointerEvents:getComputedStyle(controls).pointerEvents};
    });
    const entry=await trigger.boundingBox(),closing=await close.boundingBox();assert(entry&&closing);
    assert.equal(geometry.rail.height,0,'control layer does not create a full-width row');
    assert(geometry.rail.width<130,'control layer is only as wide as its buttons');
    assert.equal(geometry.pointerEvents,'none','empty control space cannot capture body pointers');
    assert(Math.abs(geometry.title.y-geometry.dialog.y-geometry.padding)<=2,'title begins at the original content inset: '+JSON.stringify(geometry));
    assert(!intersects(geometry.titleText,entry)&&!intersects(geometry.titleText,closing),'heading text clears both controls');
    assert(entry.width>=44&&closing.width>=44&&entry.height>=44&&closing.height>=44);
    assert(Math.abs(entry.y-closing.y)<=1,'buttons align vertically: '+JSON.stringify({entry,closing,geometry}));
    assert(closing.x-entry.x-entry.width>=8,'feedback stays left of the business close with a clear gap');
    const passesThrough=await page.evaluate(({x,y})=>!document.elementFromPoint(x,y)?.closest('.dialog-floating-controls'),{x:entry.x+entry.width+5,y:entry.y+20});
    assert(passesThrough,'gap between controls passes pointer hit testing through');
    const image=dialog.getByAltText('合成酒款图片');assert.equal(await image.evaluate(element=>getComputedStyle(element).objectFit),'contain');
    await page.screenshot({path:path.join(evidence,`${viewport.width}-${layout}-initial.png`)});
    await dialog.locator('#next-step').scrollIntoViewIfNeeded();
    const scrolledEntry=await trigger.boundingBox(),scrolledClose=await close.boundingBox(),next=await dialog.locator('#next-step').boundingBox();
    assert(scrolledEntry.y>=0&&scrolledClose.y>=0&&scrolledClose.y+scrolledClose.height<=viewport.height,'both controls remain reachable after scrolling');
    assert(Math.abs(scrolledEntry.y-scrolledClose.y)<=1,'both controls float together after scrolling');
    assert(!intersects(scrolledEntry,next)&&!intersects(scrolledClose,next),'floating controls leave the primary action clear');
    await page.screenshot({path:path.join(evidence,`${viewport.width}-${layout}-scrolled.png`)});
    await trigger.click();
    const feedback=page.getByRole('dialog',{name:'反馈问题',exact:true});await feedback.waitFor();
    await feedback.getByLabel('你刚才做了什么？',{exact:true}).fill('反馈草稿-保留');
    await page.keyboard.press('Escape');await feedback.waitFor({state:'hidden'});
    assert.equal(await dialog.getByLabel('合成批次',{exact:true}).inputValue(),'UI-草稿-保留','feedback does not remount the underlying form');
    await page.waitForFunction(()=>document.querySelector('[data-testid="feedback-widget-trigger"]')===document.activeElement);
    assert.equal(await trigger.evaluate(element=>element===document.activeElement),true,'closing feedback returns focus to its original trigger');
    await trigger.click();await feedback.waitFor();
    assert.equal(await feedback.getByLabel('你刚才做了什么？',{exact:true}).inputValue(),'反馈草稿-保留','feedback portal retains its draft');
    await feedback.getByRole('button',{name:'关闭反馈面板',exact:true}).click();await feedback.waitFor({state:'hidden'});
    await close.click();await dialog.waitFor({state:'hidden'});
    assert.equal(await page.locator('#open-business').isVisible(),true,'business close retains its own dialog behavior');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'viewport does not overflow horizontally');
    results.push({viewport,layout,geometry,entry,close:closing,scrolledEntry,scrolledClose,passed:true});
  }
  assert.deepEqual(errors,[]);
  await writeFile(path.join(evidence,'results.json'),JSON.stringify({results,errors,limitations:['Actual shared UI components with synthetic form and mocked API responses; no service or database started.','Chromium viewport simulation; no physical phone or production acceptance.']},null,2));
  console.log(`Floating controls: ${results.length} cases passed, including nonmodal collision recovery and unchanged dialog slots. Evidence: ${evidence}`);
} finally {await browser.close();}
