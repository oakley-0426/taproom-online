// Real browser/font bytes, isolated loopback assets; no application or database.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const temporary=await mkdtemp(path.join(tmpdir(),'taproom-font-recovery-')),evidence=path.join(root,'outputs','poster-font-recovery-'+randomUUID());await mkdir(evidence,{recursive:true});
const bundle=path.join(temporary,'fonts.js');await build({stdin:{contents:"export {loadPosterFonts,posterFontPlan} from './lib/poster-font-loader';",resolveDir:root},bundle:true,format:'iife',globalName:'fontProbe',platform:'browser',outfile:bundle});
const server=createServer(async(request,response)=>{try{
 const url=new URL(request.url,'http://127.0.0.1');
 if(url.pathname==='/'){response.setHeader('Content-Type','text/html');response.end('<h1>Poster font recovery</h1><pre id="status">Running isolated font checks</pre><canvas width="1200" height="400"></canvas><script src="/fonts.js"></script>');return;}
 const file=url.pathname==='/fonts.js'?bundle:path.resolve(root,'public','.'+url.pathname);
 if(file!==bundle&&!file.startsWith(path.join(root,'public','posters','fonts')+path.sep))throw Error('scope');
 response.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.woff2')?'font/woff2':file.endsWith('.woff')?'font/woff':'font/otf');response.setHeader('Cache-Control','public,max-age=3600');response.end(await readFile(file));
 }catch{response.writeHead(404,{'Cache-Control':'no-store'});response.end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
let browser,releaseBold,abortHeavy=true,holdBold=true,result;
const requests=[],external=[],errors=[];
try{
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});const context=await browser.newContext({viewport:{width:1300,height:650}});
 await context.route('**/*',async route=>{const url=route.request().url();if(!url.startsWith(base+'/')){external.push(url);return route.abort();}if(url.includes('/posters/fonts/'))requests.push(url.slice(base.length));if(url.includes('/taproom-han-heavy.woff2')&&abortHeavy){abortHeavy=false;return route.abort('failed');}if(url.includes('/taproom-han-bold.woff2')&&holdBold){holdBold=false;await new Promise(resolve=>{releaseBold=resolve;});}return route.continue();});
 const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(base+'/');
 const failure=await page.evaluate(async()=>{try{await fontProbe.loadPosterFonts(document.fonts,['PosterHeavy']);return null;}catch(error){return {message:error.message,faces:Array.from(document.fonts).map(face=>({family:face.family,status:face.status}))};}});
 assert.match(failure.message,/加载失败/);assert(!failure.faces.some(face=>face.family==='PosterHeavy'),'Failed owned face must not remain in the font set');
 const recovered=await page.evaluate(async()=>{await fontProbe.loadPosterFonts(document.fonts,['PosterHeavy']);const faces=Array.from(document.fonts).filter(face=>face.family==='PosterHeavy');return {checked:document.fonts.check('32px PosterHeavy'),states:faces.map(face=>face.status),registered:faces.every(face=>document.fonts.has(face))};});
 assert(recovered.checked&&recovered.registered);assert.deepEqual(recovered.states,['loaded']);
 const heavyRequests=requests.filter(url=>url.includes('/taproom-han-heavy.woff2'));assert.equal(heavyRequests.length,2);assert.equal(heavyRequests[0],heavyRequests[1],'Real failure retry keeps the exact content-versioned URL');
 const timeout=await page.evaluate(async()=>{window.oldProgress=[];try{await fontProbe.loadPosterFonts(document.fonts,['PosterBold'],{timeoutMs:5,onProgress:value=>window.oldProgress.push(value)});return null;}catch(error){return {message:error.message,events:window.oldProgress.length};}});
 assert.match(timeout.message,/加载超时/);assert(releaseBold);releaseBold();releaseBold=undefined;
 await page.waitForFunction(()=>Array.from(document.fonts).some(face=>face.family==='PosterBold'&&face.status==='loaded'),null,{timeout:60000});
 assert.equal(await page.evaluate(()=>window.oldProgress.length),timeout.events,'Late success must not erase the completed caller timeout via progress');
 await page.evaluate(()=>fontProbe.loadPosterFonts(document.fonts,['PosterBold']));assert.equal(requests.filter(url=>url.includes('/taproom-han-bold.woff2')).length,1,'Explicit retry reuses the eventual success without another download');
 const metrics=await page.evaluate(async()=>{
  const comparisons=[],ctx=document.querySelector('canvas').getContext('2d'),samples=['海报字体核对顽啤猴','ABC abc 012.5%','（口感）：柑橘，清爽。','Active Low 混排5%'];
  for(const [family,file] of [['PosterHeavy','sans.woff'],['PosterBold','bold.woff']]){
   const reference='Reference'+family,face=new FontFace(reference,`url('/posters/fonts/${file}') format('woff')`,{featureSettings:"'palt' 1"});await face.load();document.fonts.add(face);
   for(const text of samples){ctx.font='64px '+family;const repacked=ctx.measureText(text).width;ctx.font='64px '+reference;const original=ctx.measureText(text).width;comparisons.push({family,text,repacked,original});}
  }
  ctx.clearRect(0,0,1200,400);ctx.fillStyle='#164f3a';ctx.font='48px PosterHeavy';ctx.fillText('Heavy · 海报字体核对 ABC 012',20,90);ctx.font='48px PosterBold';ctx.fillText('Bold · 海报字体核对 ABC 012',20,190);
  return {comparisons,faces:Array.from(document.fonts).map(face=>({family:face.family,status:face.status,registered:document.fonts.has(face)}))};
 });
 for(const item of metrics.comparisons)assert(Math.abs(item.original-item.repacked)<0.001,'Glyph metrics changed: '+JSON.stringify(item));assert(metrics.faces.length>=4&&metrics.faces.every(face=>face.status==='loaded'&&face.registered));assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 const compactPage=await context.newPage();await compactPage.goto(base+'/');const start=requests.length;
 const compactResult=await compactPage.evaluate(async()=>{
  const edits={taste:{text:'顽啤猴 高山之窗 IPA 5.8% （柑橘）',scale:1,color:'#222',fit:'adapt',font:'PosterBold'}};
  const template={fields:[{key:'taste',font:'PosterBold',color:'#222'}]};
  const plan=fontProbe.posterFontPlan(template,edits,'image');
  const load=plan=>fontProbe.loadPosterFonts(document.fonts,plan.names,{compact:plan.compact});
  await Promise.all([load(plan),load(plan)]);
  const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');
  const snapshot=()=>{
   ctx.clearRect(0,0,canvas.width,canvas.height);const widths=[];
   for(const [i,family] of ['PosterBold','PosterHeavy'].entries()){
    ctx.font='48px '+family;ctx.fillText(edits.taste.text,5,60+60*i);widths.push(ctx.measureText(edits.taste.text).width);
   }
   return {widths,image:canvas.toDataURL()};
  };
  const small=snapshot(),initial=document.fonts.size;
  const rare=fontProbe.posterFontPlan(template,{taste:{...edits.taste,text:edits.taste.text+'龘'}},'image');
  await load(rare);const full=snapshot();await load(plan);
  return {compact:plan.compact,rareCompact:rare.compact,pixelsMatch:small.image===full.image,widthsMatch:String(small.widths)===String(full.widths),initial,final:document.fonts.size};
 });
 assert.deepEqual(compactResult,{compact:true,rareCompact:false,pixelsMatch:true,widthsMatch:true,initial:2,final:2});
 const newRequests=requests.slice(start);
 for(const weight of ['bold','heavy']){
  assert.equal(newRequests.filter(url=>url.includes('han-'+weight+'-common.woff2')).length,1);
  assert.equal(newRequests.filter(url=>url.includes('han-'+weight+'.woff2')).length,1);
 }
 await compactPage.close();
 result={status:'passed',scope:'source-only font recovery; no application, database or provider',bundleSha256:createHash('sha256').update(await readFile(bundle)).digest('hex'),failure,recovered,timeout,compactResult,metrics,requests,external,pageErrors:errors,evidence};
 await page.locator('#status').evaluate((node,value)=>{node.textContent=value;},'PASS: real same-URL failure recovery, clean loaded faces, timeout subscription cleanup, exact original/repacked glyph widths');await page.screenshot({path:path.join(evidence,'recovered-fonts.png'),fullPage:true});console.log(JSON.stringify(result));
}catch(error){result={status:'failed',message:error.message,scope:'source-only font recovery; no application, database or provider',requests,external,pageErrors:errors,evidence};throw error;}
finally{releaseBold?.();await browser?.close();await new Promise(resolve=>server.close(resolve));await rm(temporary,{recursive:true,force:true});await writeFile(path.join(evidence,'result.json'),JSON.stringify(result,null,2)+'\n');console.log('Evidence: '+evidence);}
