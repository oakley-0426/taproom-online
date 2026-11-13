/** Capture real browser alpha caches and read-only original PSD layers. */
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {build} from 'esbuild';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),sourceDirectory=process.argv[2],output=path.resolve(process.argv[3]||path.join(root,'outputs/poster-editor/source-caches'));
if(!sourceDirectory)throw Error('Usage: node scripts/capture-poster-source-caches.mjs SOURCE_DIRECTORY [OUTPUT_DIRECTORY]');
await mkdir(output,{recursive:true});
const sources=JSON.parse(await readFile(path.join(root,'scripts/poster-template-sources.json'),'utf8')),templates=JSON.parse(await readFile(path.join(root,'lib/poster-templates.json'),'utf8'));
const onlyIds=process.argv.find(arg=>arg.startsWith('--ids='))?.slice(6).split(',');
const pending=process.argv.includes('--exports-only')?[]:templates.filter(t=>!onlyIds||onlyIds.includes(t.id)).flatMap(t=>t.fields.filter(f=>process.argv.includes('--all')||!f.typography?.cacheRegistration?.verified).map(f=>({template:t.id,key:f.key})));
const bundle=await build({stdin:{contents:`import {readPsd,writePsdUint8Array} from 'ag-psd';import {drawPosterText,paintPoster} from './lib/poster-renderer';import {createPosterPsd} from './lib/poster-psd';import templates from './lib/poster-templates.json';import {POSTER_FONTS} from './lib/poster-typography';window.poster={POSTER_FONTS,readPsd,writePsdUint8Array,drawPosterText,paintPoster,createPosterPsd,templates};`,resolveDir:root},bundle:true,write:false,platform:'browser',format:'iife'});
const server=createServer(async(req,res)=>{try{const name=new URL(req.url,'http://localhost').pathname;let body,type;if(name==='/'){body='<!doctype html><link rel="stylesheet" href="/poster.css"><script src="/bundle.js"></script>';type='text/html';}else if(name==='/bundle.js'){body=bundle.outputFiles[0].contents;type='text/javascript';}else if(name==='/poster.css'){body=await readFile(path.join(root,'app/poster.css'));type='text/css';}else if(name.startsWith('/source/')){const source=sources.find(s=>s.id===name.slice(8));if(!source)throw Error('unknown source');body=await readFile(path.join(sourceDirectory,source.file));type='application/octet-stream';}else if(name.startsWith('/posters/')&&!name.includes('..')){body=await readFile(path.join(root,'public',name));type=name.endsWith('.json')?'application/json':name.endsWith('.otf')?'font/otf':name.endsWith('.woff')?'font/woff':'image/webp';}else throw Error('unknown path');res.writeHead(200,{'Content-Type':type});res.end(body);}catch{res.writeHead(404);res.end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${server.address().port}`;
let browser;try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});const page=await browser.newPage({viewport:{width:1400,height:1000}});await page.goto(base);await page.evaluate(async()=>{await document.fonts.ready;await Promise.all(Object.keys(window.poster.POSTER_FONTS).map(font=>document.fonts.load(`32px ${font}`)));});
 for(const id of [...new Set(pending.map(p=>p.template))]){
  const captures=await page.evaluate(async({id,keys})=>{
   const {poster}=window,template=poster.templates.find(t=>t.id===id),original=poster.readPsd(await(await fetch('/source/'+id)).arrayBuffer(),{skipCompositeImageData:true,skipThumbnail:true}),layers=[];
   const walk=children=>{for(const layer of children??[]){if(layer.text)layers.push(layer);walk(layer.children);}};walk(original.children);
   return keys.map(key=>{const field=template.fields.find(f=>f.key===key),t=field.typography,source=layers.find(layer=>layer.text.text.replace(/\r/g,'\n').trim()===t.referenceText.trim()&&JSON.stringify(layer.text.transform)===JSON.stringify(t.sourceTransform));if(!source?.canvas)throw Error('missing source cache '+id+'/'+key);
    const target=document.createElement('canvas'),moving=document.createElement('canvas');target.width=moving.width=2250;target.height=moving.height=3855;
    target.getContext('2d').drawImage(source.canvas,field.x,field.y,field.width,field.height);
    poster.drawPosterText(moving.getContext('2d'),field,{text:t.referenceText,scale:1,color:field.color,affine:[1,0,0,1,0,0]});
    return {key,source:target.toDataURL('image/png').split(',')[1],moving:moving.toDataURL('image/png').split(',')[1]};
   });
  },{id,keys:pending.filter(p=>p.template===id).map(p=>p.key)});
  for(const cache of captures){await writeFile(path.join(output,`${id}-${cache.key}.png`),Buffer.from(cache.moving,'base64'));await writeFile(path.join(output,`${id}-${cache.key}-source.png`),Buffer.from(cache.source,'base64'));}console.log('Captured original and browser text: '+id);
 }
 if(process.argv.includes('--exports-only')){
  const results=[];
  for(const id of ['2','5','9']){
   const exported=await page.evaluate(async id=>{
    const p=window.poster,t=p.templates.find(t=>t.id===id),edits=Object.fromEntries(t.fields.map(f=>[f.key,{text:f.typography.referenceText,scale:1,color:f.color}])),preview=document.createElement('canvas');
    const issues=await p.paintPoster(preview,t,edits,'');if(issues.length)throw Error(issues.join(';'));
    const psd=await p.createPosterPsd(t,edits,'',preview),bytes=p.writePsdUint8Array(psd),decoded=p.readPsd(bytes,{skipCompositeImageData:true,skipThumbnail:true}),composed=document.createElement('canvas');composed.width=2250;composed.height=3855;const ctx=composed.getContext('2d');
    const draw=layers=>{for(const layer of layers??[]){if(layer.hidden)continue;ctx.save();ctx.globalAlpha=layer.opacity??1;if(layer.children)draw(layer.children);else if(layer.canvas)ctx.drawImage(layer.canvas,layer.left??0,layer.top??0);ctx.restore();}};draw(decoded.children);
    const original=preview.getContext('2d').getImageData(0,0,2250,3855).data,roundtrip=ctx.getImageData(0,0,2250,3855).data;let sum=0,different=0,max=0;for(let i=0;i<original.length;i+=4){let difference=0;for(let c=0;c<4;c++){const d=Math.abs(original[i+c]-roundtrip[i+c]);sum+=d;max=Math.max(max,d);difference=Math.max(difference,d);}if(difference>5)different++;}
    const base64=blob=>new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.readAsDataURL(blob);});
    return {png:preview.toDataURL('image/png').split(',')[1],psd:await base64(new Blob([bytes])),summary:{id,width:decoded.width,height:decoded.height,meanChannelDifference:sum/original.length,pixelsOver5:different,ratioOver5:different/(2250*3855),maximumChannelDifference:max,textLayers:decoded.children[1].children.length}};
   },id);
   await writeFile(path.join(output,`export-${id}.png`),Buffer.from(exported.png,'base64'));await writeFile(path.join(output,`export-${id}.psd`),Buffer.from(exported.psd,'base64'));results.push(exported.summary);console.log(JSON.stringify(exported.summary));
  }
  await writeFile(path.join(output,'export-validation.json'),JSON.stringify(results,null,2));
 }
 await writeFile(path.join(output,'capture.json'),JSON.stringify({pending,modelCalls:0,sourceFilesReadOnly:true},null,2));
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
