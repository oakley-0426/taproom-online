import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,stat,rename,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

const run=promisify(execFile);

// execFile does not expose spawn's detached option. Use an explicit job group
// for parsing so cancellation/deadlines also terminate parser descendants.
function runExtraction(executable:string,args:string[],timeoutMs:number,signal?:AbortSignal,environment:NodeJS.ProcessEnv=process.env):Promise<{stdout:string}>{
 return new Promise((resolve,reject)=>{
  const isolated=process.platform!=='win32';
  const child=spawn(executable,args,{detached:isolated,stdio:['ignore','pipe','pipe'],env:{...environment,MATERIAL_OCR_MANAGED_GROUP:isolated?'1':'0'}});
  const chunks:Buffer[][]=[[],[]],sizes=[0,0],limit=1024*1024;
  let failed=false,failure:unknown,force:ReturnType<typeof setTimeout>|undefined;
  const stop=(signal:NodeJS.Signals)=>{
   try{if(isolated&&child.pid)process.kill(-child.pid,signal);else child.kill(signal);}catch{/* The job may already have exited. */}
  };
  const cancel=(error:unknown)=>{
   if(!failed){failed=true;failure=error;}
   stop('SIGTERM');
   force??=setTimeout(()=>stop('SIGKILL'),3000);
  };
  const collect=(index:number,chunk:Buffer)=>{
   sizes[index]+=chunk.length;
   if(sizes[index]>limit){cancel(Object.assign(new Error('Extraction output limit exceeded'),{code:'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'}));return;}
   chunks[index].push(chunk);
  };
  child.stdout.on('data',(chunk:Buffer)=>collect(0,chunk));
  child.stderr.on('data',(chunk:Buffer)=>collect(1,chunk));
  child.once('error',error=>{if(!failed){failed=true;failure=error;}});
  const deadline=setTimeout(()=>cancel(Object.assign(new Error('Extraction timed out'),{code:'ETIMEDOUT'})),timeoutMs);
  const abort=()=>cancel(signal!.reason);
  signal?.addEventListener('abort',abort,{once:true});
  child.once('close',(code,termination)=>{
   clearTimeout(deadline);clearTimeout(force);signal?.removeEventListener('abort',abort);
   // Any descendants that outlived a successful helper are still part of its job.
   if(isolated)stop('SIGKILL');
   if(failed){reject(failure);return;}
   if(code!==0){reject(Object.assign(new Error('Extraction process failed'),{code,killed:!!termination,stderr:Buffer.concat(chunks[1]).toString('utf8')}));return;}
   resolve({stdout:Buffer.concat(chunks[0]).toString('utf8')});
  });
  if(signal?.aborted)abort();
 });
}
let nativeBuild:Promise<string>|undefined;
export class MaterialExtractionError extends Error {
 constructor(message:string,readonly status:503|422=422){super(message);this.name='MaterialExtractionError';}
}

function materialSettings(){
 const backend=process.env.MATERIAL_OCR_BACKEND||'auto';
 if(!['auto','native','portable'].includes(backend))throw new MaterialExtractionError('MATERIAL_OCR_BACKEND配置无效',503);
 return {python:process.env.MATERIAL_PYTHON||'python3',native:backend==='native'||(backend==='auto'&&process.platform==='darwin')};
}

async function nativeExecutable(){
 if(nativeBuild)return nativeBuild;
 nativeBuild=(async()=>{
  const source=path.join(process.cwd(),'scripts/material-ocr.swift'),binary=path.join(process.cwd(),'.runtime/material-ocr-library');
  const sourceInfo=await stat(source),binaryInfo=await stat(binary).catch(()=>undefined);
  if(!binaryInfo||binaryInfo.mtimeMs<sourceInfo.mtimeMs){
   await mkdir(path.dirname(binary),{recursive:true});const temporary=binary+'-'+process.pid;
   try{
    await run('/usr/bin/swiftc',['-module-cache-path',path.join(tmpdir(),'taproom-swift-module-cache-library'),source,'-o',temporary],{timeout:300000,maxBuffer:1024*1024});
    await rename(temporary,binary);
   }finally{await rm(temporary,{force:true});}
  }
  return binary;
 })().catch(()=>{nativeBuild=undefined;throw new MaterialExtractionError('Mac识别组件不可用，请运行 scripts/setup-material-ocr.sh',503);});
 return nativeBuild;
}

// Both temporary imports and retained library files use the same platform choice.
// An output path selects the complete library protocol instead of bounded JSON.
export async function extractMaterialFile(input:string,output?:string,signal?:AbortSignal,environment?:NodeJS.ProcessEnv):Promise<{text?:string;mode:string}>{
 signal?.throwIfAborted();
 const spreadsheet=path.extname(input).toLowerCase()==='.xlsx';
 const {python,native}=materialSettings();
 if(!spreadsheet&&native&&process.platform!=='darwin')throw new MaterialExtractionError('Mac识别组件仅支持macOS，请使用portable模式',503);
 const executable=spreadsheet||!native?python:await nativeExecutable();
 const args=spreadsheet||!native?[path.join(process.cwd(),'scripts',spreadsheet?'material-xlsx.py':'material-ocr.py')]:[];
 args.push(path.resolve(input));if(output)args.push(path.resolve(output));
 try{
  signal?.throwIfAborted();
  const {stdout}=await runExtraction(executable,args,output?300000:90000,signal,environment);
  const mode=spreadsheet?'Excel表格读取':'文字识别';
  if(output){if(!(await stat(output).catch(()=>undefined))?.isFile())throw Error('missing output');return {mode};}
  const result=JSON.parse(stdout);
  if(typeof result.text!=='string'||result.text.length>120000)throw Error('invalid output');
  return {text:result.text,mode};
 }catch(error:any){
  if(signal?.aborted)throw signal.reason;
  if(error.code==='ENOENT'||error.code===69)throw new MaterialExtractionError(spreadsheet?'Python 3不可用，请安装或配置MATERIAL_PYTHON':'文字识别组件不可用，请检查Python、Pillow、Poppler及Tesseract中英文语言包',503);
  if(error.killed||error.code==='ETIMEDOUT'||error.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')throw new MaterialExtractionError('资料识别超时或内容过多，请拆分文件或粘贴文字');
  // The bundled helpers report human-readable errors, never provider responses.
  const message=typeof error.stderr==='string'?error.stderr.trim().slice(0,300):'';
  throw new MaterialExtractionError(message||'资料识别失败，请检查文件或粘贴文字');
 }
}

// Explicit preflight for a configured development host; never opens a database.
export async function checkMaterialRuntime(){
 const {python,native}=materialSettings();
 try{
  const {stdout,stderr}=await run(python,['--version'],{timeout:10000,maxBuffer:1024*1024});
  if(!/^Python 3\./.test((stdout||stderr).trim()))throw Error('python version');
 }catch{throw new MaterialExtractionError('需要Python 3，请安装或配置MATERIAL_PYTHON',503);}
 if(native){
  if(process.platform!=='darwin')throw new MaterialExtractionError('Mac识别组件仅支持macOS，请使用portable模式',503);
  await nativeExecutable();
 }else{
  try{await run(python,[path.join(process.cwd(),'scripts/material-ocr.py'),'--check'],{timeout:30000,maxBuffer:1024*1024});}
  catch(error:any){throw new MaterialExtractionError(String(error.stderr||'文字识别组件检查失败，请检查Python、Pillow、Poppler和Tesseract语言包').trim().slice(0,300),503);}
 }
 return {ok:true,backend:native?'native':'portable'};
}
