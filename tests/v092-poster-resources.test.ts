import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {posterFontNames,loadPosterFonts,DEFAULT_POSTER_FONT_TIMEOUT_MS,type PosterFontProgress} from '../lib/poster-font-loader';
import {currentPosterTemplates} from '../lib/poster-template-versions';
import {loadPosterImage} from '../lib/poster-renderer';
const template=currentPosterTemplates[0],edits=Object.fromEntries(template.fields.map(field=>[field.key,{text:'',scale:1,color:field.color,hidden:true}]));
edits.headline={text:'合成\n预览',scale:1,color:'#000000',hidden:false};
const names=posterFontNames(template,edits,'/posters/synthetic.png');
assert(names.includes(template.fields.find(field=>field.key==='headline')!.font));assert(names.length<11);
assert(posterFontNames(template,edits,'').includes('PosterSans'));
const latinField={...template.fields[0],font:'PosterLatin',typography:undefined};
assert(posterFontNames({...template,fields:[latinField]},{[latinField.key]:{text:'ASCII',scale:1,color:'#000000'}},'/artwork.png').includes('PosterHeavy'),'The explicit canvas fallback must be ready before measurement');
let calls=0,fail=true;
const fonts={load:async()=>{calls++;if(fail)throw Error('synthetic failure');return [{}];}} as unknown as FontFaceSet;
await assert.rejects(loadPosterFonts(fonts,['PosterHeavy']),/加载失败/);fail=false;
await loadPosterFonts(fonts,['PosterHeavy']);await loadPosterFonts(fonts,['PosterHeavy']);assert.equal(calls,2,'Failed fonts can retry and successful faces are reused');
const stalled={load:()=>new Promise(()=>{})} as unknown as FontFaceSet;
await assert.rejects(loadPosterFonts(stalled,['PosterBold'],5),/加载超时/);
assert.equal(DEFAULT_POSTER_FONT_TIMEOUT_MS,180000,'Complete Chinese fonts need a configurable wait that covers the measured slow private channel');
let sharedCalls=0,releaseFont!:(faces:unknown[])=>void;
const shared={load:()=>{sharedCalls++;return new Promise(resolve=>{releaseFont=resolve;});}} as unknown as FontFaceSet;
const progress:PosterFontProgress[]=[];
await assert.rejects(loadPosterFonts(shared,['PosterBold','PosterBold'],{timeoutMs:5,onProgress:value=>progress.push(value)}),/加载超时/);
assert.equal(sharedCalls,1,'Duplicate families share the same download');assert.equal(progress[0].total,1);assert.equal(progress[0].fonts[0].state,'loading');
const retry=loadPosterFonts(shared,['PosterBold'],{timeoutMs:100,onProgress:value=>progress.push(value)});
releaseFont([{}]);await retry;await loadPosterFonts(shared,['PosterBold']);
assert.equal(sharedCalls,1,'A wait timeout must retain the in-flight download and reuse its later success');
assert.equal(progress.at(-1)!.loaded,1);assert.equal(progress.at(-1)!.fonts[0].state,'ready');
let releaseLate!:(faces:unknown[])=>void,lateCalls=0;
const late={load:()=>{lateCalls++;return new Promise(resolve=>{releaseLate=resolve;});}} as unknown as FontFaceSet;
const lateProgress:PosterFontProgress[]=[];
await assert.rejects(loadPosterFonts(late,['PosterBold'],{timeoutMs:5,onProgress:value=>lateProgress.push(value)}),/加载超时/);
const afterTimeout=lateProgress.length;releaseLate([{}]);await new Promise(resolve=>setImmediate(resolve));
assert.equal(lateProgress.length,afterTimeout,'A completed waiter must not receive late progress that could erase its timeout state');
await loadPosterFonts(late,['PosterBold']);assert.equal(lateCalls,1,'An explicit retry reuses the eventual successful same-font task');
let constructed=0,decoded=0,bad=true;
class SyntheticImage{
 width=900;height=900;onload:(()=>void)|null=null;onerror:(()=>void)|null=null;
 constructor(){constructed++;}
 set src(value:string){queueMicrotask(()=>value.includes('failure')&&bad?this.onerror?.():this.onload?.());}
 async decode(){decoded++;}
}
Object.assign(globalThis,{Image:SyntheticImage});
const [a,b]=await Promise.all([loadPosterImage('/posters/test-cache.png'),loadPosterImage('/posters/test-cache.png')]);assert.equal(a,b);assert.equal(constructed,1);assert.equal(decoded,1);
await loadPosterImage('/posters/test-cache.png');assert.equal(decoded,1,'A text edit must not decode the same image again');
await assert.rejects(loadPosterImage('/posters/test-failure.png'),/加载失败/);bad=false;await loadPosterImage('/posters/test-failure.png');assert.equal(constructed,3,'Failed image is evicted for retry');
console.log('PASS 0.9.2 resources: required fonts only, successful reuse, failure/timeout with retry, decoded image reuse and failed-image eviction.');
// Own faces from the first attempt. Never retain CSS-connected error faces or
// mark an unknown family ready merely because FontFaceSet.check returns true.
let source='',settings:FontFaceDescriptors|undefined,added=0,cssLoads=0,failFresh=true;
class FreshFace{
 status:FontFaceLoadStatus='unloaded';
 constructor(public family:string,url:string,options:FontFaceDescriptors){source=url;settings=options;}
 async load(){if(failFresh){this.status='error';throw Error('synthetic font failure');}this.status='loaded';return this;}
}
Object.assign(globalThis,{FontFace:FreshFace});
function ownedFonts(){const faces=new Set<FontFace>();return {load:async()=>{cssLoads++;throw Error('CSS registration is not used');},add:(face:FontFace)=>{added++;faces.add(face);},has:(face:FontFace)=>faces.has(face),delete:(face:FontFace)=>faces.delete(face),check:(font:string)=>[...faces].some(face=>font.includes(face.family)&&face.status==='loaded')} as unknown as FontFaceSet;}
const browserFonts=ownedFonts();
await assert.rejects(loadPosterFonts(browserFonts,['PosterAdobeHeitiFixed']),/加载失败/);
failFresh=false;await loadPosterFonts(browserFonts,['PosterAdobeHeitiFixed']);assert.equal(cssLoads,0);assert.equal(added,1);assert.match(source,/adobe-heiti\.woff'/);assert(!source.includes('?retry='),'Retry must preserve the same cacheable resource URL');assert.equal(settings?.featureSettings,"'palt' 0");
failFresh=true;
await assert.rejects(loadPosterFonts(browserFonts,['PosterBold']),/加载失败/);
failFresh=false;await loadPosterFonts(browserFonts,['PosterBold']);assert.match(source,/taproom-han-bold\.woff2/);assert.match(source,/format\('woff2'\)/);assert(!source.includes("bold.woff'"),'Do not silently restart a legacy full-font download');assert.equal(settings?.featureSettings,"'palt' 1");
const ghost={add:()=>{},has:()=>false,check:()=>true,delete:()=>{}} as unknown as FontFaceSet;
await assert.rejects(loadPosterFonts(ghost,['PosterBold']),/加载失败/,'Fallback-ready check without an owned registered face must not authorize export');
console.log('PASS: first load and explicit retry own real loaded faces, preserve font settings, and reject unregistered fallback readiness.');
// Check the distributed bytes against the conversion audit. The build-only
// Python --check command separately decompresses and compares every font table.
const fontRoot=new URL('../public/posters/fonts/',import.meta.url),manifest=JSON.parse(readFileSync(new URL('repack-manifest.json',fontRoot),'utf8'));
const fontCss=readFileSync(new URL('../app/poster.css',import.meta.url),'utf8');
assert(!/@font-face[^}]*font-family\s*:\s*Poster/.test(fontCss),'CSS must not duplicate JS-owned poster font registrations');
assert.equal(manifest.schema,'taproom-poster-font-repack-v1');assert.equal(manifest.fonts.length,2);
for(const record of manifest.fonts){
 const sourceBytes=readFileSync(new URL(record.source,fontRoot)),font=readFileSync(new URL(record.file,fontRoot));
 assert.equal(sourceBytes.length,record.sourceBytes);assert.equal(font.length,record.bytes);assert.equal(font.subarray(0,4).toString(),'wOF2');
 assert.equal(createHash('sha256').update(sourceBytes).digest('hex'),record.sourceSha256);assert.equal(createHash('sha256').update(font).digest('hex'),record.sha256);
 assert(record.bytes<record.sourceBytes,'Repackaging must reduce the actual transferred resource');assert(record.unicodeCount>40000,'Keep the complete Chinese glyph coverage');
 assert.match(record.postScriptName,/^TaproomPosterHan-(Bold|Heavy)$/);assert(record.unchangedTables.CFF2&&record.unchangedTables.cmap&&record.unchangedTables.hmtx&&record.unchangedTables.GPOS,'Record glyph, character, metric and layout fidelity');
 const versioned=record.file+'?v='+record.sha256;
 const failingFonts=ownedFonts();failFresh=true;
 const name=record.weight===700?'PosterBold':'PosterHeavy';
 await assert.rejects(loadPosterFonts(failingFonts,[name]),/加载失败/);assert(source.includes(versioned),'First load must request the audited content version');
 failFresh=false;await loadPosterFonts(failingFonts,[name]);
 assert(source.includes(versioned),'Retry must reuse the same content-versioned file');assert(!source.includes('?retry='));
}
console.log('PASS: complete WOFF2 assets and source bytes match the glyph/metric preservation audit; no runtime conversion dependency.');
