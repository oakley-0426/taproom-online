import commonFonts from './poster-common-fonts.json';
import {editFor,type PosterEdits,type PosterTemplate} from './poster-renderer';
import {effectivePosterField,posterRuns,POSTER_FONTS} from './poster-typography';

/** Load the actual text runs and metrics families; unrelated font choices never block preview. */
export function posterFontNames(template:PosterTemplate,edits:PosterEdits,artwork:string){
 const names=new Set<string>();
 for(const source of template.fields){
  const edit=editFor(source,edits);if(edit.hidden||!edit.text)continue;
  const field=effectivePosterField(source,edit);names.add(field.font);
  for(const run of posterRuns(field,edit.text,field.typography?.fontSize??64,edit))names.add(run.font);
 }
 if(!artwork)names.add('PosterSans');
 // canvasFont uses Heavy as its explicit fallback for every visible text run.
 // Register it before measuring rather than silently measuring a system font.
 if(names.size)names.add('PosterHeavy');
 return [...names].sort();
}
const commonCharacters=new Set(commonFonts.characters);
const hasAllCommonCharacters=(text:string)=>Array.from(text).every(char=>char==='\n'||char==='\r'||commonCharacters.has(char));

/** A stable request key changes only when a family or its required coverage changes. */
export function posterFontPlan(template:PosterTemplate,edits:PosterEdits,artwork:string){
 const names=posterFontNames(template,edits,artwork);
 const compact=template.fields.every(source=>{
  const edit=editFor(source,edits);
  return edit.hidden||!edit.text||(hasAllCommonCharacters(edit.text)&&hasAllCommonCharacters(edit.text.toUpperCase()));
 });
 return {names,compact};
}

// Complete glyph sets and the original OpenType settings. The WOFF2
// versions change packaging/names only; source glyph and metric tables match.
// Content versions come from repack-manifest.json. They stay the same on retry
// and change only when the distributed bytes change.
const boldFile='taproom-han-bold.woff2?v=1311bba2d765fabc405733957326dc9db0eebb5761396c4837377e11211801ca';
const heavyFile='taproom-han-heavy.woff2?v=91841328aaf4e20fce9a32a74a803d37e88b9cc82daeaf750eca158c1f2e9de8';
const fontFiles:Record<string,string[]>={PosterDisplay:['display.otf'],PosterLiHei:['lihei.otf?v=6f0991b6bc5c0205'],PosterLatin:['latin.otf'],PosterSans:[heavyFile],PosterHeavy:[heavyFile],PosterBold:[boldFile],PosterLatinBold:['latin-bold.woff'],PosterLatinHeavy:['latin-heavy.woff'],PosterLatinHeavyItalic:['latin-heavy-italic.woff'],PosterImpact:['impact.woff'],PosterAdobeHeiti:['adobe-heiti.woff'],PosterAdobeHeitiFixed:['adobe-heiti.woff']};
export const DEFAULT_POSTER_FONT_TIMEOUT_MS=180000;
type FontState='loading'|'ready'|'error';
export type PosterFontProgress={total:number;loaded:number;timeoutMs:number;fonts:{name:string;label:string;state:FontState}[]};
export type PosterFontLoadOptions={timeoutMs?:number;compact?:boolean;onProgress?:(progress:PosterFontProgress)=>void};
type FontTask={promise:Promise<void>;state:FontState;listeners:Set<()=>void>;face?:FontFace};
const tasks=new WeakMap<FontFaceSet,Map<string,FontTask>>();
const fontLabel=(name:string)=>POSTER_FONTS[name as keyof typeof POSTER_FONTS]?.label??name;
const compactFiles:Record<string,string>={
 PosterBold:commonFonts.files['700'],
 PosterHeavy:commonFonts.files['900'],
 PosterSans:commonFonts.files['900'],
};
function fontTask(fonts:FontFaceSet,name:string,compact:boolean):FontTask{
 let cache=tasks.get(fonts);if(!cache){cache=new Map();tasks.set(fonts,cache);}
 const full=cache.get(name);
 if(full?.state==='ready')return full;
 const commonFile=compact?compactFiles[name]:undefined;
 const key=commonFile?name+':common':name;
 const previous=cache.get(key);if(previous&&previous.state!=='error')return previous;
 const task:FontTask={promise:Promise.resolve(),state:'loading',listeners:new Set()};cache.set(key,task);
 const notify=()=>{for(const listener of task.listeners)listener();};
 task.promise=Promise.resolve().then(()=>{
  // Own the faces from the first attempt. CSS-connected failures cannot be
  // removed from FontFaceSet and would poison check/load even beside a fresh
  // successful face. poster.css deliberately has no duplicate registrations.
  if(typeof FontFace!=='undefined'&&fontFiles[name]){
   const source=(commonFile?[commonFile]:fontFiles[name]).map(file=>{const filename=file.split('?')[0];return `url('/posters/fonts/${file}') format('${filename.endsWith('.otf')?'opentype':filename.endsWith('.woff2')?'woff2':'woff'}')`;}).join(',');
   const face=new FontFace(name,source,{display:'block',featureSettings:`'palt' ${name==='PosterAdobeHeitiFixed'?0:1}`});task.face=face;
   return face.load().then(loaded=>{
    if(loaded.status!=='loaded')throw Error('not loaded');
    // A concurrent full-coverage request supersedes the subset regardless of completion order.
    const fullFace=cache.get(name)?.face;
    if(commonFile&&fullFace&&fonts.has(fullFace))return;
    fonts.add(loaded);
    if(!fonts.has(loaded)||!fonts.check(`32px ${name}`))throw Error('not registered');
    if(!commonFile){
     const subset=cache.get(name+':common');
     if(subset?.face&&fonts.has(subset.face))fonts.delete(subset.face);
    }
   });
  }
  return fonts.load(`32px ${name}`).then(faces=>{if(!faces.length)throw Error('missing');});
 }).then(()=>{task.state='ready';notify();},()=>{if(task.face)fonts.delete(task.face);task.state='error';notify();throw Error(`海报字体“${fontLabel(name)}”加载失败，下载或解析未完成，请重试`);});
 return task;
}
export async function loadPosterFonts(fonts:FontFaceSet,names:readonly string[],options:number|PosterFontLoadOptions={}){
 const settings=typeof options==='number'?{timeoutMs:options}:options;
 const requestedTimeout=settings.timeoutMs;
 const timeoutMs=typeof requestedTimeout==='number'&&Number.isFinite(requestedTimeout)&&requestedTimeout>0?Math.min(requestedTimeout,300000):DEFAULT_POSTER_FONT_TIMEOUT_MS;
 const unique=[...new Set(names)],pending=unique.map(name=>({name,task:fontTask(fonts,name,settings.compact===true)}));
 const report=()=>{if(settings.onProgress){try{settings.onProgress({total:pending.length,loaded:pending.filter(item=>item.task.state==='ready').length,timeoutMs,fonts:pending.map(({name,task})=>({name,label:fontLabel(name),state:task.state}))});}catch{/* A progress view cannot invalidate successfully loaded fonts. */}}};
 for(const {task} of pending)task.listeners.add(report);report();
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  await Promise.race([
   Promise.all(pending.map(({task})=>task.promise)),
   new Promise<never>((_,reject)=>{timer=setTimeout(()=>{const loading=pending.find(({task})=>task.state==='loading');reject(Error(`海报字体“${fontLabel(loading?.name??unique[0]??'')}”加载超时，请重试；已开始的同字体下载会继续复用`));},timeoutMs);}),
  ]);
 }finally{
  clearTimeout(timer);for(const {task} of pending)task.listeners.delete(report);
 }
 // A wait timeout is not a failed download: keep the underlying task, so edits
 // and retries share in-flight data instead of restarting large font transfers.
}
