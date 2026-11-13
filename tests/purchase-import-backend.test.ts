import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import sharp from 'sharp';
import {validatePurchaseImportImage,validatePurchaseImportConfirmation,readPurchaseImportBody,extractPurchaseImportImage,PURCHASE_IMPORT_IMAGE_LIMIT} from '../lib/purchase-import-db';
const png=await sharp({create:{width:16,height:12,channels:3,background:'#123456'}}).png().toBuffer();
const file=(data:Buffer,type='image/png',name='order.png')=>new File([new Uint8Array(data)],name,{type});
assert.equal((await validatePurchaseImportImage(file(png))).bytes.equals(png),true);
for(const [bytes,type] of [[png,'text/plain'],[png,'image/jpeg'],[Buffer.from('not an image'),'image/png'],[png.subarray(0,30),'image/png']] as const)await assert.rejects(()=>validatePurchaseImportImage(file(bytes,type)),/图片/);
await assert.rejects(()=>validatePurchaseImportImage(file(Buffer.alloc(PURCHASE_IMPORT_IMAGE_LIMIT+1))),/5MiB/);
const frames=Buffer.from([0,0,0,255,255,255,255,255]);
const animated=await sharp(frames,{raw:{width:1,height:2,channels:4,pageHeight:1}}).webp({loop:0,delay:[100,100]}).toBuffer();
await assert.rejects(()=>validatePurchaseImportImage(file(animated,'image/webp')),/动画/);
const manyPixels=await sharp({create:{width:4001,height:4001,channels:3,background:'#000'}}).png().toBuffer();await assert.rejects(()=>validatePurchaseImportImage(file(manyPixels)),/像素/);
const row={sourceRowId:'line-1',beerId:'fixed-normal',supplierId:'supplier',supplierVersion:1,liters:20,count:2,purchasePrice:'680',logistics:'reserved',settlementTerms:'monthly',settlementOverrideConfirmed:false,identityConfirmed:true,packagingConfirmed:true,priceBasisConfirmed:true};
assert.equal(validatePurchaseImportConfirmation({revision:0,confirmed:true,rows:[row]}).rows[0].purchasePrice,'680');
assert.equal(validatePurchaseImportConfirmation({revision:0,confirmed:true,rows:[{...row,purchasePrice:'  '}]}).rows[0].purchasePrice,'');
for(const changed of [{identityConfirmed:false},{packagingConfirmed:false},{priceBasisConfirmed:false},{supplierVersion:undefined},{paymentStatus:'paid'},{liters:'20'},{count:1.5},{purchasePrice:'100.123'},{logistics:'arrived'},{settlementOverrideConfirmed:undefined}])assert.throws(()=>validatePurchaseImportConfirmation({revision:0,confirmed:true,rows:[{...row,...changed}]}));
assert.throws(()=>validatePurchaseImportConfirmation({revision:0,confirmed:true,rows:[row,row]}),/重复/);
assert.throws(()=>validatePurchaseImportConfirmation({revision:0,confirmed:true,rows:Array.from({length:21},(_,n)=>({...row,sourceRowId:String(n)}))}),/20/);
assert.throws(()=>validatePurchaseImportConfirmation({revision:0,confirmed:true,source:{kind:'feishu-approval'},rows:[row]}));
const request=(body:string)=>new Request('http://localhost',{method:'POST',body});
await assert.rejects(()=>readPurchaseImportBody(request('12345'),4),/过大/);
assert.equal((await readPurchaseImportBody(request('1234'),4)).toString(),'1234');
const slow=new Request('http://localhost',{method:'POST',body:new ReadableStream({start(){}}),duplex:'half'} as RequestInit);await assert.rejects(()=>readPurchaseImportBody(slow,10,20),/超时/);
// A portable executable fixture checks the shared adapter, private inputs and cancellation.
const directory=await mkdtemp(join(tmpdir(),'taproom-purchase-ocr-unit-')),cwd=process.cwd();
const environment=Object.fromEntries(['MATERIAL_OCR_BACKEND','MATERIAL_PYTHON','MATERIAL_PURCHASE_BEHAVIOR','MATERIAL_PURCHASE_LOG'].map(key=>[key,process.env[key]]));
try{
 const binary=join(directory,'python-fixture'),log=join(directory,'input.log');
 process.env.MATERIAL_OCR_BACKEND='portable';process.env.MATERIAL_PYTHON=binary;process.env.MATERIAL_PURCHASE_LOG=log;
 const fixture=`#!${process.execPath}
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const input=process.argv[3];
assert.equal(fs.statSync(input).mode&0o777,0o600);
assert.equal(fs.statSync(path.dirname(input)).mode&0o777,0o700);
fs.writeFileSync(process.env.MATERIAL_PURCHASE_LOG,input);
if(process.env.MATERIAL_PURCHASE_BEHAVIOR==='error'){process.stderr.write('识别失败');process.exit(1);}
if(process.env.MATERIAL_PURCHASE_BEHAVIOR==='wait'){
 process.on('SIGTERM',()=>process.exit(0));setInterval(()=>{},1000);
}else process.stdout.write(JSON.stringify({text:'合成桶装酒 20L 2桶 680元/桶'}));
`;
 await writeFile(binary,fixture,{mode:0o700});process.chdir(directory);
 const before=(await readdir(tmpdir())).filter(name=>name.startsWith('taproom-purchase-ocr-')&&!name.startsWith('taproom-purchase-ocr-unit-')).sort();
 for(const mime of ['image/png','image/jpeg','image/webp'] as const)assert.match(await extractPurchaseImportImage(png,mime),/合成桶装酒/);
 process.env.MATERIAL_PURCHASE_BEHAVIOR='error';await assert.rejects(()=>extractPurchaseImportImage(png,'image/png'),/识别失败/);
 const preAborted=new AbortController();preAborted.abort();await assert.rejects(()=>extractPurchaseImportImage(png,'image/png',preAborted.signal),{name:'AbortError'});
 process.env.MATERIAL_PURCHASE_BEHAVIOR='wait';await rm(log,{force:true});
 const controller=new AbortController(),pending=extractPurchaseImportImage(png,'image/png',controller.signal);
 let started=false;
 for(let attempt=0;attempt<100;attempt++){try{await (await import('node:fs/promises')).readFile(log);started=true;break;}catch{await new Promise(resolve=>setTimeout(resolve,10));}}
 assert.equal(started,true);controller.abort();await assert.rejects(pending,{name:'AbortError'});
 await rm(binary);await assert.rejects(()=>extractPurchaseImportImage(png,'image/png'),/组件不可用/);
 const after=(await readdir(tmpdir())).filter(name=>name.startsWith('taproom-purchase-ocr-')&&!name.startsWith('taproom-purchase-ocr-unit-')).sort();assert.deepEqual(after,before,'all OCR temporary directories are removed after success, failure and cancellation');
}finally{
 process.chdir(cwd);for(const [key,value]of Object.entries(environment))if(value===undefined)delete process.env[key];else process.env[key]=value;
 await rm(directory,{recursive:true,force:true});
}
console.log('PASS: static image decoding/limits, confirmation whitelist, body deadline, shared portable OCR protocol, private inputs and cancellation cleanup.');
