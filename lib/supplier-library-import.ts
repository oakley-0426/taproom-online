import {withProviderBudget,ProviderBudgetError} from './provider-budget';
import {mkdtemp,writeFile,rm,readFile,open,readdir,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {extractMaterialFile,MaterialExtractionError} from './material-extraction';
import {normalizeSupplierFields,validateSupplierFields,SUPPLIER_FIELD_DEFINITIONS,supplierItemIdentity} from './supplier-intake-contract.mjs';
import {libraryIdentity,listSupplierLibrary} from './supplier-library';
import {readSupplierJson,reserveSupplierAttempt} from './supplier-auth';
import {supplierReply,supplierFailure,SupplierIntakeError} from './supplier-intake';
import {getDb} from '../scripts/mongo.mjs';
import {SystemAssistantModelError} from './system-assistant-tencent';
import {reserveTapRecognitionRequest} from './tap-control-tencent-runtime';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import sharp from 'sharp';
import {sameOrigin} from './request-origin';
import {prepareSupplierDisclosure,supplierDelimitedEvidence,type SafeSupplierRow} from './supplier-sheet';
import {analyzeSupplierProductRows,SUPPLIER_MODEL_BATCH_SIZE} from './supplier-recognition';

// Limits apply only to supplier wine-information import. JSON includes base64 expansion.
export const SUPPLIER_LIBRARY_FILE_BYTES=50*1024*1024;
export const SUPPLIER_LIBRARY_REQUEST_BYTES=4*Math.ceil(SUPPLIER_LIBRARY_FILE_BYTES/3)+64*1024;
export const SUPPLIER_LIBRARY_TEXT_CHARACTERS=120000;
export function decodeSupplierLibraryFile(dataBase64:string){
 if(dataBase64.length>4*Math.ceil(SUPPLIER_LIBRARY_FILE_BYTES/3))throw new SupplierIntakeError('文件须大于0且不超过50MB（50×1024×1024字节）',413);
 const bytes=Buffer.from(dataBase64,'base64');
 if(!bytes.length||bytes.length>SUPPLIER_LIBRARY_FILE_BYTES)throw new SupplierIntakeError('文件须大于0且不超过50MB（50×1024×1024字节）',413);
 if(bytes.toString('base64')!==dataBase64)throw new SupplierIntakeError('文件编码无效，请重新选择原文件');
 return bytes;
}
export const supplierLibraryKey=supplierItemIdentity;
/** XLSX uses the stdlib helper with OS settings only, never application/service credentials. */
export function supplierExtractionEnvironment(source:Record<string,string|undefined>=process.env){
 const environment:NodeJS.ProcessEnv={NODE_ENV:process.env.NODE_ENV,PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1'};
 for(const key of ['PATH','Path','SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','HOME','USERPROFILE','LANG','LC_ALL'])if(source[key]!==undefined)environment[key]=source[key];
 return environment;
}
const sameSupplierSession=(left:any,right:any)=>['authSessionId','supplierId','memberId','accountVersion','supplierRole','name'].every(key=>left[key]===right[key]);

/** A candidate never saves a library row, creates an order or increases inventory. */
export function reviewSupplierLibraryRows(rows:unknown,supplierName:string,existing:any[]=[]){
 if(!Array.isArray(rows)||!rows.length||rows.length>100)throw new SupplierIntakeError('一次请整理1—100款酒款资料');
 const seen=new Set<string>();return rows.map((row:any,index)=>{
  if(!row||typeof row!=='object'||Array.isArray(row))throw new SupplierIntakeError('模型返回的酒款结构无法核对');
  const incoming=normalizeSupplierFields({...row,supplierName,attachments:[],orderedCount:'',expectedArrivalDate:''});
  if(!incoming.beerName)throw new SupplierIntakeError('第'+(index+1)+'款缺少可核对的酒名');
  const checked=validateSupplierFields(incoming,{partial:true});if(!checked.ok)throw new SupplierIntakeError('第'+(index+1)+'款：'+checked.errors[0]?.message);
  const key=supplierLibraryKey(incoming),matches=key?existing.filter(item=>supplierLibraryKey(item.fields)===key):[];
  const baseFields=matches.length===1?normalizeSupplierFields(matches[0].fields):null;
  const fields=baseFields?normalizeSupplierFields({...baseFields,...Object.fromEntries(Object.entries(incoming).filter(([key,value])=>key!=='attachments'&&typeof value==='string'&&value!=='')),attachments:baseFields.attachments,supplierName}):incoming;
  if(incoming.quoteSource)for(const key of ['quotedPrice','quoteCurrency','quoteBasis','quoteSource'])fields[key]=incoming[key];
  for(const key of ['orderedCount','expectedArrivalDate','quoteValidUntil','leadDays'])fields[key]='';
  const differences=matches.flatMap(item=>SUPPLIER_FIELD_DEFINITIONS.filter(def=>incoming[def.key]&&def.key!=='attachments'&&String(incoming[def.key])!==String(item.fields[def.key]||'')).map(def=>({field:def.key,label:def.label,existing:String(item.fields[def.key]||''),incoming:String(incoming[def.key]),libraryId:item.id})));
  const repeated=key?seen.has(key):false;if(key)seen.add(key);
  return {index,fields,baseFields,matches:matches.map(item=>({id:item.id,version:item.version})),differences,repeated,requiresReview:true};
 });
}
export async function analyzeSupplierSheet(text:string,signal:AbortSignal){
 if(text.length>SUPPLIER_LIBRARY_TEXT_CHARACTERS)throw new SupplierIntakeError('提取文字超过120,000字符，请拆分文件；本次未生成或保存资料');
 const disclosure=prepareSupplierDisclosure(supplierDelimitedEvidence(text));
 if(disclosure.rows.length>100)throw new SupplierIntakeError('文件中酒款超过100款，请拆分文件；本次未生成或保存资料');
 const rows:any[]=[];
 for(let index=0;index<disclosure.rows.length;index+=SUPPLIER_MODEL_BATCH_SIZE){
  const batch=await analyzeSupplierProductRows(disclosure.rows.slice(index,index+SUPPLIER_MODEL_BATCH_SIZE),[],signal);
  rows.push(...batch.candidates.map((candidate:any)=>candidate.fields));
 }
 return rows;
}

type PreparedImport={directory:string;name:string;hash:string;who:any;rows:SafeSupplierRow[];images:any[];summary:any;expiresAt:number;busy:boolean;nextIndex:number;candidateCount:number;completed:any[];ignored:any[];seenKeys:Set<string>;providerBatches:Map<number,any>;approvedImageIds?:string[];imageAssignments?:string;timer?:ReturnType<typeof setTimeout>};
const importsSymbol=Symbol.for('taproom.supplier-product-import.v1');
const globals=globalThis as typeof globalThis&{[importsSymbol]?:Map<string,PreparedImport>};
const preparedImports=globals[importsSymbol]??=new Map<string,PreparedImport>();
const preparingOwners=new Set<string>();
const MAX_UPLOAD=256*1024*1024,IMPORT_TTL=30*60*1000;
const run=promisify(execFile);
const safeError=(error:unknown)=>error instanceof SupplierIntakeError||error instanceof MaterialExtractionError||error instanceof SystemAssistantModelError?error.message:'资料处理失败，请保留原文件后重试';
async function discardImport(id:string){const entry=preparedImports.get(id);if(entry){clearTimeout(entry.timer);preparedImports.delete(id);await rm(entry.directory,{recursive:true,force:true});}}
async function expireImports(){
 for(const [id,entry] of preparedImports)if(!entry.busy&&entry.expiresAt<Date.now())await discardImport(id);
 // After a process restart, only our expired, owner-created, marked temporary
 // folders are removable. Symlinks and unmarked directories are never followed.
 for(const item of await readdir(tmpdir(),{withFileTypes:true})){
  if(!item.isDirectory()||!/^taproom-supplier-products-[A-Za-z0-9]+$/.test(item.name))continue;
  const directory=join(tmpdir(),item.name);if([...preparedImports.values()].some(entry=>entry.directory===directory))continue;
  try{const info=await lstat(directory);if(info.isSymbolicLink()||(typeof process.getuid==='function'&&info.uid!==process.getuid()))continue;const marker=JSON.parse(await readFile(join(directory,'.import-expiry.json'),'utf8'));if(marker.version===1&&Number.isSafeInteger(marker.expiresAt)&&marker.expiresAt<Date.now())await rm(directory,{recursive:true,force:true});}catch{/* Unknown temporary folders are retained. */}
 }
}

export async function extractSupplierWorkbook(file:string,directory:string,signal:AbortSignal){
 try{
  await run(process.env.MATERIAL_PYTHON||'python3',[join(process.cwd(),'scripts/supplier-sheet.py'),file,directory],{env:supplierExtractionEnvironment(),timeout:180000,maxBuffer:1024*1024,signal});
  const bytes=await readFile(join(directory,'evidence.json'));if(bytes.length>24*1024*1024)throw new SupplierIntakeError('表格文字过多，请拆分文件');
  return JSON.parse(bytes.toString('utf8'));
 }catch(error:any){signal.throwIfAborted();if(error instanceof SupplierIntakeError)throw error;throw new MaterialExtractionError(typeof error.stderr==='string'?error.stderr.trim().slice(0,300):'Excel无法读取，请检查原文件或拆分资料');}
}

async function thumbnail(path:string,model=false){
 let width=model?1400:640,quality=model?82:55;
 for(let pass=0;pass<4;pass++){
  const bytes=await sharp(path,{limitInputPixels:40000000,failOn:'error'}).rotate().resize({width,height:width,fit:'inside',withoutEnlargement:true}).jpeg({quality}).toBuffer();
  if(bytes.length<=(model?120000:30000))return 'data:image/jpeg;base64,'+bytes.toString('base64');
  width=Math.round(width*.7);quality=Math.max(35,quality-12);
 }
 throw new SupplierIntakeError('图片无法压缩到可核对大小，请单独上传清晰酒标');
}

/** The large-file phase is local only. It never loads model credentials or calls
 * a provider. Streaming bytes to disk avoids a 256 MB base64 JSON allocation. */
async function prepareBinaryImport(request:Request,who:any,extractWorkbook=extractSupplierWorkbook){
 if(!sameOrigin(request))throw new SupplierIntakeError('来源不匹配',403);
 await expireImports();
 if(preparedImports.size+preparingOwners.size>4||[...preparedImports.values()].some(entry=>entry.who.supplierId===who.supplierId))throw new SupplierIntakeError('已有待核对文件，请先完成、取消或等待30分钟过期',409);
 let name:string;try{name=decodeURIComponent(request.headers.get('X-Supplier-File-Name')||'');}catch{throw new SupplierIntakeError('文件名称无效');}
 if(!/^.+\.(xlsx|csv|tsv)$/i.test(name)||name.length>240||/[\u0000-\u001f/\\]/.test(name))throw new SupplierIntakeError('请选择未加密的.xlsx、CSV或TSV');
 const length=request.headers.get('content-length');if(length&&(!/^\d+$/.test(length)||Number(length)>MAX_UPLOAD))throw new SupplierIntakeError('文件不能超过256MB',413);
 const directory=await mkdtemp(join(tmpdir(),'taproom-supplier-products-'));
 try{
  await writeFile(join(directory,'.import-expiry.json'),JSON.stringify({version:1,expiresAt:Date.now()+IMPORT_TTL}),{mode:0o600});
  const file=join(directory,/\.xlsx$/i.test(name)?'source.xlsx':'source.txt'),handle=await open(file,'wx',0o600),reader=request.body?.getReader(),hasher=createHash('sha256');let size=0;
  if(!reader){await handle.close();throw new SupplierIntakeError('文件为空');}
  try{while(true){request.signal.throwIfAborted();const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>MAX_UPLOAD){await reader.cancel();throw new SupplierIntakeError('文件不能超过256MB',413);}hasher.update(part.value);await handle.writeFile(part.value);}}
  finally{reader.releaseLock();await handle.close();}
  if(!size)throw new SupplierIntakeError('文件为空');
  let evidence:any;
  if(/\.xlsx$/i.test(name))evidence=await extractWorkbook(file,directory,request.signal);
  else{if(size>2*1024*1024)throw new SupplierIntakeError('CSV/TSV文字超过2MB，请拆分文件',413);try{evidence=supplierDelimitedEvidence(new TextDecoder('utf-8',{fatal:true}).decode(await readFile(file)));}catch{throw new SupplierIntakeError('CSV/TSV请使用有效的UTF-8编码和引号');}}
  let disclosure:ReturnType<typeof prepareSupplierDisclosure>;try{disclosure=prepareSupplierDisclosure(evidence);}catch(error){throw new SupplierIntakeError(error instanceof Error?error.message:'酒款表头无法核对');}
  const images:any[]=[],previews:any[]=[];let skippedImages=0,previewBytes=0;
  for(const image of evidence.images||[]){
   request.signal.throwIfAborted();
   const source=disclosure.rows.find(row=>row.sheet===image.sheet&&row.row===image.row);
   if(images.length>=300){skippedImages++;continue;}
   try{const dataUrl=await thumbnail(image.path);previewBytes+=dataUrl.length;if(previewBytes>12*1024*1024){skippedImages++;continue;}images.push({...image,rowId:source?.id||''});previews.push({id:image.id,rowId:source?.id||'',sheet:image.sheet,row:image.row,name:image.name,dataUrl});}
   catch{skippedImages++;}
  }
  const fresh=await libraryIdentity(request);if(!sameSupplierSession(who,fresh))throw new SupplierIntakeError('登录或权限已变化，请重新上传',401);
  request.signal.throwIfAborted();
  const id=randomUUID(),summary={...disclosure.summary,imageCount:images.length,skippedImages,totalBatches:Math.ceil(disclosure.rows.length/SUPPLIER_MODEL_BATCH_SIZE),unmatchedImages:images.filter(image=>!image.rowId).length,sanitizedRowsPreview:disclosure.rows.map(row=>({id:row.id,sheet:row.sheet,row:row.row,fields:row.fields})),excludedContent:'本次分析包含酒款文字、明确单桶报价及自动对应的酒标图；订单数量和联系方式在本地排除'};
  const entry:PreparedImport={directory,name,hash:hasher.digest('hex'),who,rows:disclosure.rows,images,summary,expiresAt:Date.now()+IMPORT_TTL,busy:false,nextIndex:0,candidateCount:0,completed:[],ignored:[],seenKeys:new Set(),providerBatches:new Map()};
  entry.timer=setTimeout(()=>{if(!entry.busy)void discardImport(id);},IMPORT_TTL);entry.timer.unref();preparedImports.set(id,entry);
  return supplierReply({prepared:true,importId:id,sourceName:name,summary,fieldPreview:summary.sanitizedRowsPreview,images:previews,expiresAt:new Date(entry.expiresAt).toISOString(),message:'仅完成本地准备。开始分析后将发送所示酒款字段、报价依据和自动对应的酒标图，并自动保存至本供应商资料库。'});
 }catch(error){await rm(directory,{recursive:true,force:true});throw error;}
}

/** Image identity and row identity are independent from display order. Unmatched images remain local. */
export function checkedImportImageAssignments(images:{id:string;rowId:string}[],rows:{id:string}[],input:unknown){
 if(input!==undefined&&(!Array.isArray(input)||input.length>images.length))throw new SupplierIntakeError('图片关联格式无法核对');
 const selected=new Map<string,string>();
 for(const item of (input||[]) as any[]){if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).some(key=>!['imageId','rowId'].includes(key))||typeof item.imageId!=='string'||typeof item.rowId!=='string'||!images.some(image=>image.id===item.imageId)||item.rowId!==''&&!rows.some(row=>row.id===item.rowId)||selected.has(item.imageId))throw new SupplierIntakeError('图片或原表行已变化，请重新核对关联');selected.set(item.imageId,item.rowId);}
 return images.map(image=>({imageId:image.id,rowId:selected.has(image.id)?selected.get(image.id)!:image.rowId})).sort((a,b)=>a.imageId.localeCompare(b.imageId));
}

async function streamPreparedImport(request:Request,who:any,input:Record<string,unknown>,analyze:typeof analyzeSupplierProductRows){
 if(Object.keys(input).some(key=>!['importId','consent','approvedImageIds','imageAssignments','cancel'].includes(key))||typeof input.importId!=='string'||(input.cancel!==true&&(!Array.isArray(input.approvedImageIds)||input.approvedImageIds.some(id=>typeof id!=='string')||new Set(input.approvedImageIds).size!==input.approvedImageIds.length)))throw new SupplierIntakeError('请重新核对待识别资料');
 await expireImports();const entry=preparedImports.get(input.importId);
 if(!entry){if(input.cancel===true)return supplierReply({cancelled:true,message:'临时文件已移除或过期，资料库未修改'});throw new SupplierIntakeError('待核对文件已过期，请重新上传',410);}
 if(!sameSupplierSession(who,entry.who))throw new SupplierIntakeError('待核对文件不属于当前登录',403);
 if(entry.expiresAt<Date.now()){await discardImport(input.importId);if(input.cancel===true)return supplierReply({cancelled:true});throw new SupplierIntakeError('待核对文件已过期，请重新上传',410);}
 if(entry.busy)throw new SupplierIntakeError('该文件正在识别，请等待或取消当前识别',409);
 if(input.cancel===true){await discardImport(input.importId);return supplierReply({cancelled:true,message:'已移除临时文件，资料库未修改'});}
 if(input.consent!==true||(input.approvedImageIds as string[]).some(id=>!entry.images.some(image=>image.id===id)))throw new SupplierIntakeError('请确认只发送酒款字段和已逐张核对的图片');
 const assignments=checkedImportImageAssignments(entry.images,entry.rows,input.imageAssignments);
 const assignmentSignature=JSON.stringify(assignments);if(entry.imageAssignments&&entry.imageAssignments!==assignmentSignature)throw new SupplierIntakeError('恢复识别须保持原图款关联；更换关联请取消后重新上传',409);
 for(const id of input.approvedImageIds as string[])if(!assignments.find(image=>image.imageId===id)?.rowId)throw new SupplierIntakeError('请先为待发送图片选择所属原表行；未关联图片不会发送');
 for(const row of entry.rows)if(assignments.filter(image=>image.rowId===row.id&&(input.approvedImageIds as string[]).includes(image.imageId)).length>2)throw new SupplierIntakeError('每条酒款记录一次最多发送两张已核对图片；其余图片可在识别后关联保存');
 entry.imageAssignments=assignmentSignature;for(const image of entry.images)image.rowId=assignments.find(item=>item.imageId===image.id)?.rowId||'';
 const selectedIds=[...(input.approvedImageIds as string[])].sort();if(entry.approvedImageIds&&JSON.stringify(entry.approvedImageIds)!==JSON.stringify(selectedIds))throw new SupplierIntakeError('恢复识别须保持原图片选择；更换图片请取消后重新上传',409);entry.approvedImageIds=selectedIds;
 const db=await getDb();await reserveSupplierAttempt(db,'supplier:library-import:'+createHash('sha256').update(who.supplierId).digest('hex'),{limit:12,windowMs:3600000});
 const release=reserveTapRecognitionRequest('supplier-library:'+createHash('sha256').update(who.supplierId).digest('hex'),randomUUID());
 entry.busy=true;const id=input.importId,controller=new AbortController(),signal=AbortSignal.any([request.signal,controller.signal,AbortSignal.timeout(IMPORT_TTL)]),encoder=new TextEncoder();
 const stream=new ReadableStream<Uint8Array>({
  async start(output){
   let emitted=entry.candidateCount;const ignored=entry.ignored,seen=entry.seenKeys;
   const send=(event:any)=>{signal.throwIfAborted();output.enqueue(encoder.encode(JSON.stringify(event)+'\n'));};
   try{
    send({type:'start',sourceName:entry.name,sourceHash:entry.hash,summary:entry.summary,resumed:entry.nextIndex>0});
    for(const previous of entry.completed)send({...previous,replayed:true});
    for(let index=entry.nextIndex;index<entry.rows.length;index+=SUPPLIER_MODEL_BATCH_SIZE){
     signal.throwIfAborted();const fresh=await libraryIdentity(request);if(!sameSupplierSession(who,fresh))throw new SupplierIntakeError('登录或权限已变化，请重新核对',401);
     const batch=entry.rows.slice(index,index+SUPPLIER_MODEL_BATCH_SIZE),number=Math.floor(index/SUPPLIER_MODEL_BATCH_SIZE)+1;
     send({type:'progress',batch:number,totalBatches:entry.summary.totalBatches,message:'正在识别第'+number+'／'+entry.summary.totalBatches+'批酒款资料'});
     const selected=entry.images.filter(image=>(input.approvedImageIds as string[]).includes(image.id)&&batch.some(row=>row.id===image.rowId));
     const images:Parameters<typeof analyzeSupplierProductRows>[1]=[];for(const image of selected){signal.throwIfAborted();images.push({id:image.id,rowId:image.rowId,dataUrl:await thumbnail(image.path,true)});}
     let result=entry.providerBatches.get(index);if(!result){result=await withProviderBudget(request,'supplier:'+who.supplierId,()=>analyze(batch,images,signal));entry.providerBatches.set(index,result);}
     const current=await libraryIdentity(request);if(!sameSupplierSession(who,current))throw new SupplierIntakeError('登录或权限已变化，本批未采用',401);
     const libraryResponse=await listSupplierLibrary(request);if(!libraryResponse.ok)throw new SupplierIntakeError('资料库读取失败，已识别候选保留待核对',libraryResponse.status);const library=await libraryResponse.json();
     const candidates=result.candidates.map((candidate:any)=>{const reviewed=reviewSupplierLibraryRows([candidate.fields],who.name,library.items.filter((item:any)=>!item.importSource||item.importSource.sourceHash===entry.hash&&JSON.stringify(item.importSource.rowIds)===JSON.stringify(candidate.sourceRows.map((row:any)=>row.id).sort())))[0],key=supplierLibraryKey(reviewed.fields),repeated=key?seen.has(key):false;if(key)seen.add(key);return {...reviewed,index:emitted++,sourceRows:candidate.sourceRows,evidence:candidate.evidence,warnings:candidate.warnings,repeated};});
     ignored.push(...result.ignored);const event={type:'candidates',candidates,batch:number,sourceName:entry.name,sourceHash:entry.hash,model:result.model,rulesVersion:result.rulesVersion};entry.nextIndex=index+batch.length;entry.candidateCount=emitted;entry.completed.push(event);send(event);
    }
    entry.busy=false;
    send({type:'complete',summary:{...entry.summary,candidateCount:emitted,ignoredRows:ignored,approvedImages:(input.approvedImageIds as string[]).length},message:'分析完成，资料正在自动保存；以各行服务端回读结果为准，未创建订单或库存。'});
   }catch(error){if(!signal.aborted)output.enqueue(encoder.encode(JSON.stringify({type:'error',message:error instanceof ProviderBudgetError?error.message:safeError(error),partial:emitted>0,candidateCount:emitted,importId:id,resumeAvailable:true,nextBatch:Math.floor(entry.nextIndex/SUPPLIER_MODEL_BATCH_SIZE)+1,totalBatches:entry.summary.totalBatches})+'\n'));}
   finally{release();entry.busy=false;if(preparedImports.get(id)===entry){entry.expiresAt=Date.now()+IMPORT_TTL;clearTimeout(entry.timer);entry.timer=setTimeout(()=>{if(!entry.busy)void discardImport(id);},IMPORT_TTL);entry.timer.unref();await writeFile(join(entry.directory,'.import-expiry.json'),JSON.stringify({version:1,expiresAt:entry.expiresAt}),{mode:0o600}).catch(()=>{});}try{output.close();}catch{}}
  },cancel(){controller.abort();},
 });
 return new Response(stream,{headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}

export function createSupplierLibraryImportHandler(deps:{analyzeProducts?:typeof analyzeSupplierProductRows;extractWorkbook?:typeof extractSupplierWorkbook;extract?:typeof extractMaterialFile}={}){
 return async function POST(request:Request){let directory:string|undefined,release:(()=>void)|undefined;
  try{
   const who=await libraryIdentity(request);
   if(/^application\/octet-stream(?:\s*;|$)/i.test(request.headers.get('content-type')||'')){if(preparingOwners.has(who.supplierId)||preparedImports.size+preparingOwners.size>=4)throw new SupplierIntakeError('已有文件正在准备，请完成或取消后重试',409);preparingOwners.add(who.supplierId);try{return await prepareBinaryImport(request,who,deps.extractWorkbook||extractSupplierWorkbook);}finally{preparingOwners.delete(who.supplierId);}}
   const input=await readSupplierJson(request,SUPPLIER_LIBRARY_REQUEST_BYTES);
   if('importId'in input)return await streamPreparedImport(request,who,input,deps.analyzeProducts||analyzeSupplierProductRows);
   if(Object.keys(input).some(key=>!['name','dataBase64','consent'].includes(key))||input.consent!==true||typeof input.name!=='string'||input.name.length>240||!/^.+\.(xlsx|csv|tsv)$/i.test(input.name)||/[\u0000-\u001f/\\]/.test(input.name)||typeof input.dataBase64!=='string')throw new SupplierIntakeError('请选择未加密的.xlsx、CSV或TSV，并确认调用模型整理');
   const bytes=decodeSupplierLibraryFile(input.dataBase64);
   const db=await getDb();await reserveSupplierAttempt(db,'supplier:library-import:'+createHash('sha256').update(who.supplierId).digest('hex'),{limit:12,windowMs:3600000});
   let disclosure:ReturnType<typeof prepareSupplierDisclosure>,text:string;
   if(/\.xlsx$/i.test(input.name)){
    directory=await mkdtemp(join(tmpdir(),'taproom-supplier-sheet-'));const file=join(directory,'source.xlsx');await writeFile(file,bytes,{mode:0o600});
    // The compatibility JSON entry retains its 50MiB/parser limits. The binary
    // local-preview entry above has its own larger, bounded workbook parser.
    text=(await (deps.extract||extractMaterialFile)(file,undefined,request.signal,supplierExtractionEnvironment())).text||'';
    const extracted=await libraryIdentity(request);if(!sameSupplierSession(who,extracted))throw new SupplierIntakeError('登录或角色已变化，请重新核对',401);
    if(text.length>SUPPLIER_LIBRARY_TEXT_CHARACTERS)throw new SupplierIntakeError('提取文字超过120,000字符，请拆分文件；本次未生成或保存资料');
    const evidence=await (deps.extractWorkbook||extractSupplierWorkbook)(file,directory,request.signal);const fresh=await libraryIdentity(request);if(!sameSupplierSession(who,fresh))throw new SupplierIntakeError('登录或角色已变化，请重新核对',401);disclosure=prepareSupplierDisclosure(evidence);
   }else{
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{throw new SupplierIntakeError('CSV/TSV请另存为UTF-8编码');}
    if(text.length>SUPPLIER_LIBRARY_TEXT_CHARACTERS)throw new SupplierIntakeError('提取文字超过120,000字符，请拆分文件；本次未生成或保存资料');
    disclosure=prepareSupplierDisclosure(supplierDelimitedEvidence(text));
   }
   if(disclosure.rows.length>100)throw new SupplierIntakeError('文件中酒款超过100款，请拆分文件；本次未生成或保存资料');
   const beforeModel=await libraryIdentity(request);if(!sameSupplierSession(who,beforeModel))throw new SupplierIntakeError('登录或角色已变化，请重新核对',401);
   release=reserveTapRecognitionRequest('supplier-library:'+createHash('sha256').update(who.supplierId).digest('hex'),randomUUID());
   const results=[];for(let index=0;index<disclosure.rows.length;index+=SUPPLIER_MODEL_BATCH_SIZE){request.signal.throwIfAborted();const batchIdentity=await libraryIdentity(request);if(!sameSupplierSession(who,batchIdentity))throw new SupplierIntakeError('登录或权限已变化，已停止后续识别批次',401);const batch=await withProviderBudget(request,'supplier:'+who.supplierId,()=>(deps.analyzeProducts||analyzeSupplierProductRows)(disclosure.rows.slice(index,index+SUPPLIER_MODEL_BATCH_SIZE),[],request.signal));results.push(...batch.candidates);}
   const libraryResponse=await listSupplierLibrary(request);if(!libraryResponse.ok)return libraryResponse;const library=await libraryResponse.json();
   const fresh=await libraryIdentity(request);if(!sameSupplierSession(who,fresh))throw new SupplierIntakeError('登录或权限已变化，请重新核对',401);
   const candidates=results.map((candidate,index)=>({...reviewSupplierLibraryRows([candidate.fields],who.name,library.items.filter((item:any)=>!item.importSource||item.importSource.sourceHash===createHash('sha256').update(bytes).digest('hex')&&JSON.stringify(item.importSource.rowIds)===JSON.stringify(candidate.sourceRows.map((row:any)=>row.id).sort())))[0],index,sourceRows:candidate.sourceRows,evidence:candidate.evidence,warnings:candidate.warnings}));
   return supplierReply({candidates,sourceName:input.name,sourceHash:createHash('sha256').update(bytes).digest('hex'),summary:disclosure.summary,message:'仅生成待核对酒款资料，尚未保存。明确单桶报价及原表依据已保留，数量和联系方式已在本地排除；旧入口不发送内嵌图片。'});
  }catch(error){return error instanceof MaterialExtractionError?supplierReply({message:error.message},error.status):supplierFailure(error);}finally{release?.();if(directory)await rm(directory,{recursive:true,force:true});}
 };
}
