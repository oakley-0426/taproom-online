// Local, isolated resource measurements. No application, provider or database connection.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const baseline=process.env.POSTER_PERF_BASELINE||'3b1ace0',output=path.resolve(process.env.POSTER_PERF_EVIDENCE||path.join(root,'outputs','v092-poster-performance'));
const temporary=await mkdtemp(path.join(tmpdir(),'taproom-v092-perf-'));await mkdir(output,{recursive:true});await mkdir(path.join(temporary,'lib'));
for(const file of ['poster-renderer.ts','poster-typography.ts','poster-layout.ts','poster-layers.ts','poster-template-versions.ts','poster-templates.json']){
 const result=spawnSync('git',['show',baseline+':lib/'+file],{cwd:root,encoding:'utf8'});assert.equal(result.status,0,result.stderr);await writeFile(path.join(temporary,'lib',file),result.stdout);
}
const exports="export * from './lib/poster-renderer';export * from './lib/poster-template-versions';export * from './lib/poster-typography';";
for(const [variant,resolveDir] of [['before',temporary],['after',root]])await build({stdin:{contents:exports+(variant==='after'?"export * from './lib/poster-font-loader';":''),resolveDir},bundle:true,format:'iife',globalName:'poster',outfile:path.join(temporary,variant+'.js'),platform:'browser'});
const baselineCss=spawnSync('git',['show',baseline+':app/poster.css'],{cwd:root,encoding:'utf8'});assert.equal(baselineCss.status,0);await writeFile(path.join(temporary,'before.css'),baselineCss.stdout);await writeFile(path.join(temporary,'after.css'),await readFile(path.join(root,'app/poster.css')));
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://127.0.0.1'),variant=url.searchParams.get('variant')==='before'?'before':'after';if(url.pathname==='/'){res.setHeader('Content-Type','text/html');res.end(`<link rel="stylesheet" href="/${variant}.css"><canvas></canvas><script src="/${variant}.js"></script>`);return;}const resource=/^\/(before|after)\.(js|css)$/.test(url.pathname)?path.join(temporary,url.pathname):path.join(root,'public',url.pathname);if(!resource.startsWith(root+path.sep+'public'+path.sep)&&!resource.startsWith(temporary+path.sep))throw Error('path');res.setHeader('Content-Type',resource.endsWith('.js')?'text/javascript':resource.endsWith('.css')?'text/css':resource.endsWith('.woff2')?'font/woff2':resource.endsWith('.woff')?'font/woff':resource.endsWith('.otf')?'font/otf':'image/webp');res.setHeader('Cache-Control','public,max-age=3600');res.end(await readFile(resource));}catch{res.writeHead(404);res.end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})}),results=[];
try{
 for(const variant of ['before','after']){
  const context=await browser.newContext();let page;
  for(const cache of ['cold','warm','reentry']){
   if(cache!=='reentry'){page=await context.newPage();await page.goto(base+'/?variant='+variant);await page.waitForFunction(()=>!!window.poster);}
   const result=await page.evaluate(async({variant,cache})=>{
    performance.clearResourceTimings();const p=window.poster,t=p.currentPosterTemplates[0],edits={headline:{text:'尝鲜',scale:1,color:'#232018',fit:'adapt'}},artwork=t.thumbnail,started=performance.now();
    const plan=variant==='before'?{names:Object.keys(p.POSTER_FONTS),compact:false}:p.posterFontPlan(t,edits,artwork),fonts=plan.names;
    if(variant==='before')await Promise.all(fonts.map(name=>document.fonts.load('32px '+name)));else await p.loadPosterFonts(document.fonts,fonts,{compact:plan.compact});
    const loadedFaces=fonts.map(name=>({name,checked:document.fonts.check('32px '+name),states:Array.from(document.fonts).filter(face=>face.family.replaceAll('"','').replaceAll("'",'')===name).map(face=>face.status)}));
    if(loadedFaces.some(face=>!face.checked||!face.states.length||face.states.some(state=>state!=='loaded')))throw Error('Measurement requires registered loaded fonts: '+JSON.stringify(loadedFaces));
    const fontsMs=performance.now()-started,canvas=document.querySelector('canvas'),draw=performance.now();await p.paintPoster(canvas,t,edits,artwork);canvas.getContext('2d').getImageData(0,0,1,1);const firstDrawMs=performance.now()-draw,repeated=[];
    for(let i=0;i<3;i++){const now=performance.now();await p.paintPoster(canvas,t,{...edits,headline:{...edits.headline,text:'尝鲜'+i}},artwork);canvas.getContext('2d').getImageData(0,0,1,1);repeated.push(performance.now()-now);}
    const resources=performance.getEntriesByType('resource').filter(r=>r.name.includes('/posters/')).map(r=>({path:new URL(r.name).pathname,durationMs:r.duration,transferSize:r.transferSize,decodedBodySize:r.decodedBodySize}));
    return {variant,cache,fonts,loadedFaces,fontsMs,firstDrawMs,repeatedDrawMs:repeated,readyMs:fontsMs+firstDrawMs,resources};
   },{variant,cache});results.push(result);if(cache!=='warm')await page.close();
  }
  await context.close();
 }
 await writeFile(path.join(output,'metrics.json'),JSON.stringify({environment:'local loopback static assets; headless Chromium; 1px readback flushes canvas drawing; no throttling; fresh browser context for cold; same context new page for warm; same loaded document for reentry; synthetic poster 0-cup-price-v1',baseline,afterSourceCommit:spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout.trim(),afterBundleSha256:createHash('sha256').update(await readFile(path.join(temporary,'after.js'))).digest('hex'),measuredAt:new Date().toISOString(),results},null,2)+'\n');
 console.log(JSON.stringify(results.map(({variant,cache,fonts,fontsMs,firstDrawMs,readyMs,repeatedDrawMs,resources})=>({variant,cache,families:fonts.length,fontRequests:resources.filter(r=>r.path.includes('/fonts/')).length,fontTransferBytes:resources.filter(r=>r.path.includes('/fonts/')).reduce((n,r)=>n+r.transferSize,0),fontsMs,firstDrawMs,readyMs,repeatedDrawMs})),null,2));
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));await rm(temporary,{recursive:true,force:true});}
