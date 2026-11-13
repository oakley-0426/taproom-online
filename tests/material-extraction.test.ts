import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {chmod,copyFile,mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {extractMaterialFile,MaterialExtractionError} from '../lib/material-extraction';

const root=process.cwd();
const directory=await mkdtemp(path.join(tmpdir(),'taproom-material-extraction-test-'));
const originalPath=process.env.PATH;
const python=execFileSync('python3',['-c','import sys; print(sys.executable)'],{encoding:'utf8'}).trim();
const xlsxScript=path.join(root,'scripts/material-xlsx.py');
const ocrScript=path.join(root,'scripts/material-ocr.py');

async function withEnv<T>(changes:Record<string,string|undefined>,action:()=>Promise<T>):Promise<T>{
 const previous=Object.fromEntries(Object.keys(changes).map(key=>[key,process.env[key]]));
 for(const [key,value] of Object.entries(changes))if(value===undefined)delete process.env[key];else process.env[key]=value;
 try{return await action();}finally{for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;}
}

async function failure(action:()=>Promise<unknown>,status:503|422,pattern:RegExp){
 await assert.rejects(action,error=>error instanceof MaterialExtractionError&&error.status===status&&pattern.test(error.message));
}

async function executable(file:string,source:string){await writeFile(file,source);await chmod(file,0o755);}

async function adapterTests(){
 const bin=path.join(directory,'adapter-bin'),log=path.join(directory,'adapter.log');
 await mkdir(bin);
 const fakePython=path.join(bin,'python3');
 await executable(fakePython,`#!${process.execPath}
const fs=require('node:fs');
const args=process.argv.slice(2);
fs.appendFileSync(process.env.MATERIAL_TEST_LOG,JSON.stringify(args)+'\\n');
const mode=process.env.MATERIAL_TEST_MODE||'normal';
const text='x'.repeat(Number(process.env.MATERIAL_TEST_LENGTH||4));
if(mode==='wait'){
 setInterval(()=>{},1000);
 process.on('SIGTERM',()=>setTimeout(()=>{fs.writeFileSync(process.env.MATERIAL_TEST_CLEANUP,'closed');process.exit(0);},100));
}
else if(mode==='orphan'){
 const child=require('node:child_process').spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"],{stdio:'ignore'});
 process.on('SIGTERM',()=>{});
 fs.writeFileSync(process.env.MATERIAL_TEST_DESCENDANT,String(child.pid));
 setInterval(()=>{},1000);
}
else if(mode==='unavailable'){process.stderr.write('missing dependency');process.exitCode=69;}
else if(mode==='error'){process.stderr.write('资料损坏 '+ 'e'.repeat(400));process.exitCode=1;}
else if(mode==='bad-json')process.stdout.write('not JSON');
else if(mode==='bad-text')process.stdout.write(JSON.stringify({text:123}));
else if(mode==='buffer')process.stdout.write('x'.repeat(2*1024*1024));
else if(args[2]){if(mode!=='missing-output')fs.writeFileSync(args[2],text);}
else process.stdout.write(JSON.stringify({text}));
`);
 const configuredPython=path.join(bin,'configured-python');await copyFile(fakePython,configuredPython);await chmod(configuredPython,0o755);
 const input=path.join(directory,'supplier sample.png');
 await writeFile(input,'fixture input is ignored by the adapter shim');
 const lastCall=async()=>JSON.parse((await readFile(log,'utf8')).trim().split('\n').at(-1)!);
 await withEnv({PATH:bin,MATERIAL_PYTHON:undefined,MATERIAL_OCR_BACKEND:'portable',MATERIAL_TEST_LOG:log,MATERIAL_TEST_MODE:undefined,MATERIAL_TEST_LENGTH:undefined},async()=>{
  assert.deepEqual(await extractMaterialFile(input),{text:'xxxx',mode:'文字识别'});
  assert.deepEqual(await lastCall(),[ocrScript,input]);
  const spreadsheet=path.join(directory,'supplier sample.XLSX');
  await withEnv({MATERIAL_OCR_BACKEND:'auto'},async()=>{
   assert.deepEqual(await extractMaterialFile(spreadsheet),{text:'xxxx',mode:'Excel表格读取'});
   assert.deepEqual(await lastCall(),[xlsxScript,spreadsheet]);
   if(process.platform!=='darwin'){
    assert.deepEqual(await extractMaterialFile(input),{text:'xxxx',mode:'文字识别'});
    assert.deepEqual(await lastCall(),[ocrScript,input]);
   }
  });
  await withEnv({MATERIAL_PYTHON:configuredPython,PATH:''},async()=>assert.equal((await extractMaterialFile(input)).text,'xxxx'));
  await withEnv({MATERIAL_OCR_BACKEND:'native'},async()=>{
   // XLSX is always read by Python, including an explicitly selected native OCR backend.
   assert.equal((await extractMaterialFile(spreadsheet)).mode,'Excel表格读取');
   assert.deepEqual(await lastCall(),[xlsxScript,spreadsheet]);
   if(process.platform!=='darwin')await failure(()=>extractMaterialFile(input),503,/macOS/);
  });
  await withEnv({MATERIAL_OCR_BACKEND:'invalid'},async()=>failure(()=>extractMaterialFile(spreadsheet),503,/配置无效/));
  await withEnv({MATERIAL_TEST_LENGTH:'120000'},async()=>assert.equal((await extractMaterialFile(input)).text?.length,120000));
  await withEnv({MATERIAL_TEST_LENGTH:'120001'},async()=>failure(()=>extractMaterialFile(input),422,/资料识别失败/));
  const output=path.join(directory,'library output.txt');
  await withEnv({MATERIAL_TEST_LENGTH:'180000'},async()=>{
   assert.deepEqual(await extractMaterialFile(input,output),{mode:'文字识别'});
   assert.equal((await readFile(output,'utf8')).length,180000);
   assert.deepEqual(await lastCall(),[ocrScript,input,output]);
  });
  for(const mode of ['bad-json','bad-text'])await withEnv({MATERIAL_TEST_MODE:mode},async()=>failure(()=>extractMaterialFile(input),422,/资料识别失败/));
  await withEnv({MATERIAL_TEST_MODE:'missing-output'},async()=>failure(()=>extractMaterialFile(input,path.join(directory,'absent.txt')),422,/资料识别失败/));
  await withEnv({MATERIAL_TEST_MODE:'error'},async()=>{
   await assert.rejects(()=>extractMaterialFile(input),error=>error instanceof MaterialExtractionError&&error.status===422&&error.message.startsWith('资料损坏')&&error.message.length===300);
  });
  await withEnv({MATERIAL_TEST_MODE:'unavailable'},async()=>failure(()=>extractMaterialFile(input),503,/文字识别组件不可用/));
  await withEnv({MATERIAL_PYTHON:path.join(directory,'absent-python')},async()=>{
   await failure(()=>extractMaterialFile(input),503,/文字识别组件不可用/);
   await failure(()=>extractMaterialFile(spreadsheet),503,/Python 3不可用/);
  });
  await withEnv({MATERIAL_TEST_MODE:'buffer'},async()=>failure(()=>extractMaterialFile(input),422,/超时或内容过多/));
  const before=await readFile(log,'utf8');
  const preAborted=new AbortController(),preReason=new Error('cancel before spawn');preAborted.abort(preReason);
  await assert.rejects(()=>extractMaterialFile(input,undefined,preAborted.signal),error=>error===preReason);
  assert.equal(await readFile(log,'utf8'),before);
  const cleanup=path.join(directory,'cancel-cleanup.txt');
  await withEnv({MATERIAL_TEST_MODE:'wait',MATERIAL_TEST_CLEANUP:cleanup},async()=>{
   const controller=new AbortController(),reason=new Error('cancel active extraction');
   const pending=extractMaterialFile(input,undefined,controller.signal);
   let started=false;
   for(let attempt=0;attempt<100;attempt++){
    if((await readFile(log,'utf8')).length>before.length){started=true;break;}
    await delay(10);
   }
   controller.abort(reason);
   await assert.rejects(pending,error=>error===reason);
   assert.ok(started,'Cancellation must exercise a running extraction child');
   assert.equal(await readFile(cleanup,'utf8'),'closed','Cancellation must wait for the extraction child to close');
  });
  if(process.platform!=='win32'){
   const pidFile=path.join(directory,'descendant.pid');
   await withEnv({MATERIAL_TEST_MODE:'orphan',MATERIAL_TEST_DESCENDANT:pidFile},async()=>{
    const controller=new AbortController(),reason=new Error('cancel uncooperative extraction');
    const pending=extractMaterialFile(input,undefined,controller.signal);
    let pid=0;
    for(let attempt=0;attempt<100;attempt++){
     pid=Number(await readFile(pidFile,'utf8').catch(()=>0));if(pid)break;await delay(10);
    }
    assert.ok(pid,'A descendant parser must be running before cancellation');
    process.kill(pid,0);
    controller.abort(reason);
    await assert.rejects(pending,error=>error===reason);
    let alive=true;
    for(let attempt=0;attempt<100;attempt++){
     try{process.kill(pid,0);}catch{alive=false;break;}await delay(10);
    }
    assert.equal(alive,false,'Hard cancellation must also terminate uncooperative parser descendants');
   });
  }
 });
}

function makeXlsx(file:string,sheets:number,rows:number,body:string,column='B',formula=false,cachedValue?:string){
 execFileSync(python,['-c',String.raw`import sys, zipfile
from xml.sax.saxutils import escape
target, sheets, rows, body, column, formula, cached_value = sys.argv[1:]
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
    archive.writestr('xl/sharedStrings.xml', '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>虚构酒款</t></si></sst>')
    for sheet in range(int(sheets)):
        values = ''.join('<row r="'+str(row+1)+'"><c r="A'+str(row+1)+'" t="s"><v>0</v></c><c r="'+column+str(row+1)+'"'+('><f>'+escape(body)+'</f>'+('<v>'+escape(cached_value)+'</v>' if cached_value != '__NO_CACHE__' else '') if formula == 'true' else ' t="inlineStr"><is><t>'+escape(body)+' Row '+str(row)+'</t></is>')+'</c></row>' for row in range(int(rows)))
        archive.writestr('xl/worksheets/sheet'+str(sheet+1)+'.xml', '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+values+'</sheetData></worksheet>')
`,file,String(sheets),String(rows),body,column,String(formula),cachedValue??'__NO_CACHE__'],{timeout:30000});
}

async function xlsxTests(){
 await withEnv({PATH:originalPath,MATERIAL_PYTHON:python,MATERIAL_OCR_BACKEND:'portable'},async()=>{
  const small=path.join(directory,'small.xlsx');makeXlsx(small,1,2,'风味 & 麦香');
  const extracted=await extractMaterialFile(small);
  assert.equal(extracted.mode,'Excel表格读取');
  assert.match(extracted.text!,/虚构酒款,风味 & 麦香 Row 0/);
  assert.match(extracted.text!,/Row 1/);
  const sheets=path.join(directory,'too-many-sheets.xlsx');makeXlsx(sheets,11,1,'sheet');
  await failure(()=>extractMaterialFile(sheets),422,/10个工作表/);
  const rows=path.join(directory,'too-many-rows.xlsx');makeXlsx(rows,1,501,'row');
  await failure(()=>extractMaterialFile(rows),422,/500行/);
  const text=path.join(directory,'too-much-text.xlsx');makeXlsx(text,1,1,'x'.repeat(120001));
  await failure(()=>extractMaterialFile(text),422,/文字过多/);
  const columns=path.join(directory,'wide.xlsx');makeXlsx(columns,1,1,'Beyond Column 80','CC');
  await failure(()=>extractMaterialFile(columns),422,/80列/);
  const formulaColumns=path.join(directory,'formula-beyond-80.xlsx');
  makeXlsx(formulaColumns,1,1,'SUM(A2:A3)','CC',true);
  await failure(()=>extractMaterialFile(formulaColumns),422,/80列.*公式|公式.*80列/);
  const cachedFormulaColumns=path.join(directory,'cached-empty-formula-beyond-80.xlsx');
  makeXlsx(cachedFormulaColumns,1,1,'IF(A1="",1,0)','CC',true,'');
  await failure(()=>extractMaterialFile(cachedFormulaColumns),422,/80列.*公式|公式.*80列/);
  const inRangeFormula=path.join(directory,'formula-in-range.xlsx');
  makeXlsx(inRangeFormula,1,1,'6*9','B',true,'20');
  assert.match((await extractMaterialFile(inRangeFormula)).text!,/虚构酒款,20/,'Reads stored cached values without calculating formulas');
  makeXlsx(inRangeFormula,1,1,'6*9','B',true);
  const uncalculated=(await extractMaterialFile(inRangeFormula)).text!;
  assert.match(uncalculated,/虚构酒款/);assert(!uncalculated.includes('54')&&!uncalculated.includes('6*9'),'No formula calculation or formula text import');

  const full=path.join(directory,'full-library.xlsx'),output=path.join(directory,'full-library.txt');
  makeXlsx(full,12,650,'LONG TEXT '.repeat(20),'CC');
  assert.deepEqual(await extractMaterialFile(full,output),{mode:'Excel表格读取'});
  const complete=await readFile(output,'utf8');
  assert.ok(complete.length>120000);
  assert.equal((complete.match(/Row 649/g)||[]).length,12);
  assert.match(complete,/LONG TEXT/);
  // A >5MiB XLSX with bounded visible content must parse, rather than hit an old upload assumption.
  const larger=path.join(directory,'larger-than-5mb.xlsx');
  execFileSync(python,['-c',String.raw`import sys,zipfile
with zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_STORED) as z:
 z.writestr('xl/worksheets/sheet1.xml','<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><!--'+' '*6_000_000+'--><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Large File IPA</t></is></c></row></sheetData></worksheet>')
`,larger]);
  assert.match((await extractMaterialFile(larger)).text!,/Large File IPA/);
  const inflated=path.join(directory,'inflated.xlsx');
  execFileSync(python,['-c',String.raw`import sys,zipfile
with zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED) as z:
 z.writestr('xl/worksheets/sheet1.xml',' '*25_000_001)
`,inflated]);
  await failure(()=>extractMaterialFile(inflated),422,/解压后过大/);
  const invalid=path.join(directory,'invalid.xlsx');await writeFile(invalid,'not a zip file');
  await failure(()=>extractMaterialFile(invalid),422,/Excel无法读取/);
 });
}

async function portableOcrTests(){
 const bin=path.join(directory,'ocr-bin'),modules=path.join(directory,'python-modules'),pil=path.join(modules,'PIL');
 const log=path.join(directory,'ocr.log'),imageLog=path.join(directory,'image.log');
 await mkdir(bin);await mkdir(pil,{recursive:true});
 // A small local Pillow double keeps the CLI tests independent of installed OCR packages.
 // Actual image decoding and recognition quality require the separate host acceptance check.
 await writeFile(path.join(pil,'__init__.py'),String.raw`import os
from pathlib import Path
def record(operation):
    with open(os.environ['MATERIAL_TEST_IMAGE_LOG'], 'a') as output:
        output.write(operation+'\n')
class FakeImage:
    size = (7000, 6000) if os.environ.get('MATERIAL_TEST_LARGE_IMAGE') else (800, 600)
    mode = 'RGBA'
    info = {}
    def __enter__(self): return self
    def __exit__(self, *_): pass
    def convert(self, mode): record('convert:'+mode); return FakeImage()
    def close(self): pass
    def point(self, _): return FakeImage()
    def tobytes(self): return b'\xff' * (self.size[0] * self.size[1])
    def save(self, target, _): record('save'); Path(target).write_text('normalized fixture')
    def getchannel(self, _): return self
    def paste(self, *_args, **_kwargs): record('paste:white')
class Image:
    class DecompressionBombWarning(Warning): pass
    @staticmethod
    def open(_): record('open'); return FakeImage()
    @staticmethod
    def new(mode, size, color): record('new:'+color); return FakeImage()
class ImageOps:
    @staticmethod
    def exif_transpose(image): record('exif_transpose'); return image
class features:
    @staticmethod
    def check(name): return not os.environ.get('MATERIAL_TEST_MISSING_WEBP')
`);
 const tsv='level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n'+[
  '5\t1\t1\t1\t1\t1\t10\t10\t40\t20\t95\t虚构',
  '5\t1\t1\t1\t1\t2\t50\t10\t40\t20\t95\t酒款',
  '5\t1\t2\t1\t1\t1\t160\t10\t40\t20\t95\tABV',
  '5\t1\t2\t1\t1\t2\t204\t10\t40\t20\t95\t5.2%',
  '5\t1\t3\t1\t1\t1\t10\t50\t60\t20\t95\t风味清爽',
  '5\t1\t4\t1\t1\t1\t500\t50\t40\t20\t3\tnoise',
 ].join('\n');
 const cli=`#!${process.execPath}
const fs=require('node:fs'),path=require('node:path');
const name=path.basename(process.argv[1]),args=process.argv.slice(2);
fs.appendFileSync(process.env.MATERIAL_TEST_LOG,JSON.stringify({name,args})+'\\n');
if(args[0]==='-v')process.exit(0);
if(name==='tesseract'){
 if(args[0]==='--list-langs')process.stdout.write('List of available languages:\\neng\\nchi_sim\\n'+(process.env.MATERIAL_TEST_MISSING_LANGUAGE?'':'chi_tra\\n'));
 else process.stdout.write(${JSON.stringify(tsv)});
}else if(name==='pdfinfo')process.stdout.write('Pages: '+(process.env.MATERIAL_TEST_PAGES||'1')+'\\nEncrypted: '+(process.env.MATERIAL_TEST_ENCRYPTED||'no')+'\\n');
else if(name==='pdftotext'){
 if(process.env.MATERIAL_TEST_FAIL_PAGE===args[1]){process.stderr.write('private provider diagnostic');process.exitCode=1;}
 else process.stdout.write(process.env.MATERIAL_TEST_SHORT_TEXT?'':('Page '+args[1]+' Fictional Brewery tasting notes '+ 'x'.repeat(Number(process.env.MATERIAL_TEST_PAGE_LENGTH||0))));
}else if(name==='pdftoppm')fs.writeFileSync(args.at(-1)+'.png','rasterized fixture');
`;
 for(const name of ['pdfinfo','pdftotext','pdftoppm','tesseract'])await executable(path.join(bin,name),cli);
 const pdf=path.join(directory,'fixture.pdf'),image=path.join(directory,'fixture.png');
 await writeFile(pdf,'%PDF fictional input for mocked Poppler');await writeFile(image,'fictional image for mocked Pillow');
 const calls=async()=>(await readFile(log,'utf8')).trim().split('\n').map(line=>JSON.parse(line) as {name:string;args:string[]});
 await withEnv({PATH:bin,PYTHONPATH:modules,MATERIAL_PYTHON:python,MATERIAL_OCR_BACKEND:'portable',MATERIAL_TEST_LOG:log,MATERIAL_TEST_IMAGE_LOG:imageLog,MATERIAL_TEST_PAGES:undefined,MATERIAL_TEST_PAGE_LENGTH:undefined,MATERIAL_TEST_SHORT_TEXT:undefined,MATERIAL_TEST_FAIL_PAGE:undefined,MATERIAL_TEST_ENCRYPTED:undefined,MATERIAL_TEST_MISSING_LANGUAGE:undefined,MATERIAL_TEST_LARGE_IMAGE:undefined},async()=>{
  assert.deepEqual(JSON.parse(execFileSync(python,[ocrScript,'--check'],{encoding:'utf8'})),{ok:true,backend:'portable'});
  assert.deepEqual((await calls()).filter(call=>call.args[0]==='-v').map(call=>call.name),['pdfinfo','pdftotext','pdftoppm']);
  const text=await extractMaterialFile(pdf);assert.match(text.text!,/Page 1 Fictional Brewery/);
  assert.ok(!(await calls()).some(call=>(call.name==='pdftoppm'&&call.args[0]!=='-v')||(call.name==='tesseract'&&call.args[0]!=='--list-langs')),'Embedded PDF text must skip rasterization and OCR');
  await withEnv({MATERIAL_TEST_PAGES:'16'},async()=>failure(()=>extractMaterialFile(pdf),422,/15页/));
  await withEnv({MATERIAL_TEST_PAGE_LENGTH:'120001'},async()=>failure(()=>extractMaterialFile(pdf),422,/文字过多/));
  await withEnv({MATERIAL_TEST_PAGES:'16',MATERIAL_TEST_PAGE_LENGTH:'8000'},async()=>{
   const output=path.join(directory,'full-pdf.txt');
   assert.deepEqual(await extractMaterialFile(pdf,output),{mode:'文字识别'});
   const complete=await readFile(output,'utf8');assert.ok(complete.length>120000);assert.match(complete,/Page 16 Fictional Brewery/);
  });
  const output=path.join(directory,'atomic-pdf.txt');await writeFile(output,'previous complete extraction');
  await withEnv({MATERIAL_TEST_PAGES:'2',MATERIAL_TEST_FAIL_PAGE:'2'},async()=>{
   await failure(()=>extractMaterialFile(pdf,output),422,/PDF文字无法读取/);
   assert.equal(await readFile(output,'utf8'),'previous complete extraction');
  });
  await withEnv({MATERIAL_TEST_ENCRYPTED:'yes'},async()=>failure(()=>extractMaterialFile(pdf),422,/已加密/));
  assert.equal((await extractMaterialFile(image)).text,'虚构酒款\tABV 5.2%\n风味清爽');
  const imageOperations=await readFile(imageLog,'utf8');assert.match(imageOperations,/exif_transpose/);assert.match(imageOperations,/new:white/);assert.match(imageOperations,/paste:white/);
  const recognized=(await calls()).find(call=>call.name==='tesseract'&&call.args[0]!=='--list-langs');
  assert.ok(recognized);assert.deepEqual(recognized.args.slice(1),['stdout','-l','chi_sim+chi_tra+eng','--psm','3','tsv']);
  await withEnv({MATERIAL_TEST_SHORT_TEXT:'1'},async()=>{
   assert.match((await extractMaterialFile(pdf)).text!,/虚构酒款\tABV 5\.2%/);
   assert.ok((await calls()).some(call=>call.name==='pdftoppm'&&call.args[0]==='-f'));
  });
  await withEnv({MATERIAL_TEST_LARGE_IMAGE:'1'},async()=>failure(()=>extractMaterialFile(image),422,/4000万像素/));
  await withEnv({MATERIAL_TEST_MISSING_LANGUAGE:'1'},async()=>failure(()=>extractMaterialFile(pdf),503,/文字识别组件不可用/));
  await withEnv({MATERIAL_TEST_MISSING_WEBP:'1'},async()=>{
   assert.throws(()=>execFileSync(python,[ocrScript,'--check'],{stdio:'pipe'}),(error:any)=>error.status===69&&String(error.stderr).includes('Pillow WebP'));
  });
  await withEnv({PATH:''},async()=>failure(()=>extractMaterialFile(pdf),503,/文字识别组件不可用/));
  await failure(()=>extractMaterialFile(pdf,pdf),422,/不能覆盖原始资料/);
 });
}

try{
 execFileSync(python,[path.join(root,'tests/material-ocr-lines.test.py')],{stdio:'pipe'});
 await adapterTests();
 await xlsxTests();
 await portableOcrTests();
 console.log('PASS: material adapter protocols, cancellation, errors and limits; real XLSX extraction; mocked portable PDF/image OCR, language checks and atomic library output.');
}finally{await rm(directory,{recursive:true,force:true});}
