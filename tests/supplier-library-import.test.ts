import assert from 'node:assert/strict';
import {checkedImportImageAssignments,reviewSupplierLibraryRows,supplierLibraryKey,supplierExtractionEnvironment,analyzeSupplierSheet,decodeSupplierLibraryFile,SUPPLIER_LIBRARY_FILE_BYTES,SUPPLIER_LIBRARY_REQUEST_BYTES} from '../lib/supplier-library-import';
import {readSupplierJson} from '../lib/supplier-auth';
const f={beerName:'测试IPA',brewery:'酒厂',liters:'20',packageSpec:'一次性桶',description:'旧介绍'};
const existing=[{id:'one',version:3,fields:f}];
const [candidate]=reviewSupplierLibraryRows([{...f,englishName:'Test IPA',supplierName:'攻击者公司',description:'新介绍',orderedCount:'8',quotedPrice:'999',attachments:[{id:'other'}]}],'真实供应商',existing);
assert.equal(candidate.fields.supplierName,'真实供应商');assert.deepEqual(candidate.fields.attachments,[]);assert.equal(candidate.fields.orderedCount,'');assert.equal(candidate.fields.quotedPrice,'999');assert.equal(candidate.matches[0].id,'one');assert(candidate.differences.some(d=>d.field==='description'&&d.existing==='旧介绍'&&d.incoming==='新介绍'));
assert.equal(supplierLibraryKey(f),supplierLibraryKey({...f,englishName:'另一个英文写法'}));assert.notEqual(supplierLibraryKey(f),supplierLibraryKey({...f,liters:'30'}));
assert.equal(reviewSupplierLibraryRows([f,{...f}], '供应商')[1].repeated,true);
assert.throws(()=>reviewSupplierLibraryRows([{...f,beerName:''}],'供应商'),/酒名/);assert.throws(()=>reviewSupplierLibraryRows(Array(101).fill(f),'供应商'),/100/);
const safe=supplierExtractionEnvironment({PATH:'/safe/bin',HOME:'/test/home',MONGODB_URI:'secret-db',TENCENT_TOKENHUB_API_KEY:'secret-key',PYTHONPATH:'/unapproved/modules'});assert.equal(safe.PATH,'/safe/bin');assert.equal(safe.MONGODB_URI,undefined);assert.equal(safe.TENCENT_TOKENHUB_API_KEY,undefined);assert.equal(safe.PYTHONPATH,undefined);assert.equal(safe.PYTHONNOUSERSITE,'1');
assert.equal(supplierLibraryKey(f),supplierLibraryKey({...f,liters:'20.0'}));
// The old 7MiB JSON budget must not reject a legal 50MiB upload, with or without Content-Length.
{
 const bytes=Buffer.alloc(SUPPLIER_LIBRARY_FILE_BYTES,32),encoded=bytes.toString('base64');
 assert.equal(decodeSupplierLibraryFile(encoded).length,SUPPLIER_LIBRARY_FILE_BYTES);
 assert.throws(()=>decodeSupplierLibraryFile(Buffer.concat([bytes,Buffer.from('x')]).toString('base64')),/50MB/);
 assert.throws(()=>decodeSupplierLibraryFile(''),/50MB/);
 assert.throws(()=>decodeSupplierLibraryFile(' YQ=='),/编码无效/);
 const payload=JSON.stringify({name:'资料'.repeat(100)+'.xlsx',dataBase64:encoded,consent:true});
 assert(Buffer.byteLength(payload)<SUPPLIER_LIBRARY_REQUEST_BYTES);
 const headers={'Origin':'http://localhost:3000','Content-Type':'application/json'};
 const withLength=new Request('http://localhost:3000/api/supplier/library/import',{method:'POST',headers:{...headers,'Content-Length':String(Buffer.byteLength(payload))},body:payload});
 assert.equal((await readSupplierJson(withLength,SUPPLIER_LIBRARY_REQUEST_BYTES)).dataBase64,encoded);
 const withoutLength=new Request('http://localhost:3000/api/supplier/library/import',{method:'POST',headers,body:payload});
 assert.equal((await readSupplierJson(withoutLength,SUPPLIER_LIBRARY_REQUEST_BYTES)).dataBase64,encoded);
 await assert.rejects(()=>readSupplierJson(new Request('http://localhost:3000/api/supplier/library/import',{method:'POST',headers:{...headers,'Content-Length':String(SUPPLIER_LIBRARY_REQUEST_BYTES+1)},body:'{}'}),SUPPLIER_LIBRARY_REQUEST_BYTES),/请求过大/);
 let remaining=SUPPLIER_LIBRARY_REQUEST_BYTES+1,canceled=false;
 const stream=new ReadableStream<Uint8Array>({pull(controller){const size=Math.min(1024*1024,remaining);controller.enqueue(new Uint8Array(size));remaining-=size;if(!remaining)controller.close();},cancel(){canceled=true;}});
 await assert.rejects(()=>readSupplierJson(new Request('http://localhost:3000/api/supplier/library/import',{method:'POST',headers,body:stream,duplex:'half'} as any),SUPPLIER_LIBRARY_REQUEST_BYTES),/请求过大/);
 assert(canceled||remaining===0);
}
// Compatibility CSV imports use the same local disclosure/source-row protocol
// as the large-file importer. All credentials and responses here are synthetic.
const modelKeys=['SYSTEM_ASSISTANT_ENABLED','SYSTEM_ASSISTANT_MODEL_SOURCE','SYSTEM_ASSISTANT_MODEL','SYSTEM_ASSISTANT_TOKENHUB_REGION','SYSTEM_ASSISTANT_TOKENHUB_API_KEY'] as const;
const saved=Object.fromEntries(modelKeys.map(key=>[key,process.env[key]])),originalFetch=globalThis.fetch;
try{
 Object.assign(process.env,{SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'dedicated',SYSTEM_ASSISTANT_MODEL:'deepseek/deepseek-flash',SYSTEM_ASSISTANT_TOKENHUB_REGION:'ap-guangzhou',SYSTEM_ASSISTANT_TOKENHUB_API_KEY:'SYNTHETIC_SUPPLIER_SHEET_KEY'});
 const signal=new AbortController().signal,text='酒款名称,酒厂,容量,包装规格,酒款介绍,单桶价格,联系人\n测试IPA,酒厂,20,一次性桶,旧介绍,999,PRIVATE_CONTACT';
 let calls=0;
 const providerRows=(options:any)=>{const body=JSON.parse(String(options?.body));assert.equal(body.model,'deepseek/deepseek-flash');assert(!Object.hasOwn(body,'response_format'));assert.deepEqual(body.thinking,{type:'disabled'});assert(!('tools'in body));assert(!JSON.stringify(body).includes('PRIVATE_CONTACT'));assert(JSON.stringify(body).includes('999.00'),'The explicit single-keg offer remains available to recognition');const disclosed=JSON.parse(body.messages[1].content);assert(!('untrustedSpreadsheet'in disclosed));return disclosed.untrustedProductRows;};
 globalThis.fetch=async(input,options)=>{calls++;assert.equal(String(input),'https://tokenhub.tencentmaas.com/v1/chat/completions');const rows=providerRows(options);return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({rows:rows.map((row:any)=>({sourceRowId:row.id,fields:row.fields,warnings:[],imageEvidence:[]})),ignoredRows:[]})}}]});};
 const rows=await analyzeSupplierSheet(text,signal);assert.equal(calls,1);assert.equal(rows[0].beerName,f.beerName);assert.equal(rows[0].quotedPrice,'999.00');assert.equal(reviewSupplierLibraryRows(rows,'真实供应商')[0].fields.quotedPrice,'999.00');assert.equal(rows[0].quoteCurrency,'CNY');assert.match(rows[0].quoteSource,/单桶价格.*999/);
 calls=0;await assert.rejects(()=>analyzeSupplierSheet('酒款名称,容量\n'+Array.from({length:101},(_,i)=>'示例'+i+',20').join('\n'),signal),/超过100款/);assert.equal(calls,0,'Compatibility entry rejects the full over-limit input before any model request');
 await assert.rejects(()=>analyzeSupplierSheet('a'.repeat(120001),signal),/120,000/);assert.equal(calls,0);
 const valid={rows:[],ignoredRows:[]};
 for(const [finish_reason,content,extra] of [['stop','not JSON',{}],['stop','```json\n'+JSON.stringify(valid)+'\n```',{}],['length',JSON.stringify(valid),{}],['stop',JSON.stringify(valid),{tool_calls:[{id:'untrusted'}]}]] as const){
  calls=0;globalThis.fetch=async(_input,options)=>{calls++;providerRows(options);return Response.json({choices:[{finish_reason,message:{content,...extra}}]});};
  await assert.rejects(()=>analyzeSupplierSheet(text,signal));assert.equal(calls,1,'Malformed Flash output never retries or falls back');
 }
 for(const invalid of [{rows:'not rows',ignoredRows:[]},{rows:[{sourceRowId:'unknown',fields:f}],ignoredRows:[]}]){
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(invalid)}}]});
  await assert.rejects(()=>analyzeSupplierSheet(text,signal),'The post-model source-row contract remains mandatory');
 }
 process.env.SYSTEM_ASSISTANT_MODEL='deepseek-v4-pro';calls=0;globalThis.fetch=async()=>{calls++;throw Error('Unapproved model must not be called');};await assert.rejects(()=>analyzeSupplierSheet(text,signal),/仅批准/);assert.equal(calls,0);
}finally{globalThis.fetch=originalFetch;for(const key of modelKeys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}}

const preserved=reviewSupplierLibraryRows([{...f,description:'更新介绍',origin:'',contactName:''}],'真实供应商',[{id:'existing',version:4,fields:{...f,supplierName:'真实供应商',origin:'已维护产地',contactName:'已维护联系人',attachments:[{id:'owned',name:'label.jpg',type:'image/jpeg',size:10}]}}])[0];
assert.equal(preserved.fields.origin,'已维护产地');assert.equal(preserved.fields.contactName,'已维护联系人');assert.equal(preserved.fields.attachments[0].id,'owned');assert.equal(preserved.fields.description,'更新介绍');assert(preserved.baseFields);
console.log('PASS supplier library review preserves stable identities, preserves explicit quote evidence, strips order facts and protects extraction environment');

// Association is a closed, stable-ID boundary, independent of display order.
const images=[{id:'image-unmatched',rowId:''},{id:'image-known',rowId:'row-1'}],sourceRows=[{id:'row-1'},{id:'row-2'}];
assert.deepEqual(checkedImportImageAssignments(images,sourceRows,[{imageId:'image-unmatched',rowId:'row-2'}]),[{imageId:'image-known',rowId:'row-1'},{imageId:'image-unmatched',rowId:'row-2'}]);
assert.equal(images[0].rowId,'','review validation does not mutate the original mapping');
for(const invalid of [[{imageId:'unknown',rowId:'row-1'}],[{imageId:'image-unmatched',rowId:'other-tenant-row'}],[{imageId:'image-known',rowId:'row-2',consent:true}],[{imageId:'image-known',rowId:'row-1'},{imageId:'image-known',rowId:'row-2'}]])assert.throws(()=>checkedImportImageAssignments(images,sourceRows,invalid),/图片|关联/);
console.log('PASS stable image association: unresolved retained, exact row identity, unknown/cross-scope/duplicate/extra-key rejection');
