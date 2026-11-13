// Isolated layout regression using production CSS; no account, database or provider calls.
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import os from 'node:os';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),evidence=process.env.V099_NAV_EVIDENCE||path.join(os.tmpdir(),'taproom-v099-navigation');
const css=async path=>(await readFile(root+'/'+path,'utf8')).replace(/@import[^;]*;/g,'');
const staff=(await Promise.all(['app/globals.css','app/brand-theme.css','app/experience-theme.css','app/workspace-navigation.css'].map(css))).join('\n');
const supplier=(await Promise.all(['public/brand/workspace-tokens.css','public/supplier-portal/styles.css'].map(css))).join('\n');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
await mkdir(evidence,{recursive:true});
try{
 for(const side of ['staff','supplier'])for(const size of [{width:1440,height:900},{width:1024,height:420},{width:390,height:844}]){
  const page=await browser.newPage({viewport:size});
  const nav=Array.from({length:26},(_,i)=>`<button class="nav-item">菜单入口 ${i+1}</button>`).join('');
  const body=side==='staff'?`<div class="development-journey">历程</div><div class="shell"><aside class="sidebar system-sidebar"><a class="wordmark"><span>NAUGHTY MONKEY</span></a><p class="build-identity env-label">0.9.9</p><nav>${nav}</nav><div class="sidebar-bottom"><button>退出登录</button></div></aside><div class="workspace"><header class="topbar">工作区</header><main class="main" style="min-height:2600px">长页正文</main><footer style="height:400px">底部内容</footer></div></div>`:`<header class="site-header wrap">供应商管理系统</header><div class="portal-layout"><nav class="portal-nav menu-open">${nav}<p class="nav-footnote">底部帮助</p></nav><main class="wrap" style="min-height:2600px">供应商长页</main></div><footer class="site-footer" style="height:400px">页脚</footer>`;
  await page.setContent(`<style>${side==='staff'?staff:supplier}</style><body class="${side==='supplier'?'portal-backoffice':''}">${body}</body>`);
  const selector=side==='staff'?'.system-sidebar':'.portal-nav';
  if(size.width>780){
   const before=await page.locator(selector).boundingBox();await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));const after=await page.locator(selector).boundingBox();assert(Math.abs(before.y-after.y)<1,`${side} fixed through footer ${JSON.stringify(size)}`);assert(after.y>=0&&after.y+after.height<=size.height+1);
   const scrollSelector=side==='staff'&&size.height>620?selector+' nav':selector;
   await page.locator(scrollSelector).evaluate(el=>el.scrollTop=el.scrollHeight);
   await page.locator(selector+' button').last().focus();
   const last=await page.locator(selector+' button').last().boundingBox();assert(last.y>=after.y&&last.y+last.height<=size.height+1,`${side} final menu keyboard reachable`);
   const main=await page.locator(side==='staff'?'.workspace':'.portal-layout > main').boundingBox();assert(main.x>=after.x+after.width-1,`${side} body reserved column`);
  }
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${side} horizontal fit ${JSON.stringify(size)}`);
  await page.screenshot({path:path.join(evidence,`${side}-${size.width}x${size.height}.png`)});
  console.log('PASS',side,size.width,size.height);await page.close();
 }
}finally{await browser.close();}
