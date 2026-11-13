import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {prepareSupplierDisclosure,supplierDelimitedEvidence,supplierHeaderField,safeSupplierCell,enforceSupplierSourceFacts} from '../lib/supplier-sheet';
import {analyzeSupplierProductRows} from '../lib/supplier-recognition';

for(const [header,field] of [['品名\nBeer Name','beerName'],['描述\nDescription','description'],['风格类型\nStyle','style'],['包装规格\nPack','packageSpec'],['UT评分\nRating','untappdRating']])assert.equal(supplierHeaderField(header),field);
for(const header of ['联系人','联系电话','微信','总金额','建议零售价','押金','运费'])assert.equal(supplierHeaderField(header),undefined);
for(const header of ['单桶价格','每桶报价','本次报价','批发价格','CNY Price','Wholesale Cost','供货价','进货价','酒款进价','进店价','到店价'])assert.equal(supplierHeaderField(header),'quoteSource');
for(const value of ['批发价 CNY 1,500','wholesale USD 1,200','电话 13800138000','微信 test100','邮箱 test@example.invalid','售价200元','https://example.invalid/price','电话 +44 (20) 1234 5678','1234567','EUR1500','1,500EUR','USD 1,200','批发价 CNY 1,500','进店价2450','供货价 CNY1500','到店价2350','进货价2499'])assert.equal(safeSupplierCell(value),'');
for(const value of ['2024-08-21','2026-09-11','11.4%','淡雅柑橘香气，顺滑易饮。','20升一次性桶','Luxurious Luxury Volume 16 - 16 Year Anniversary Beer','Le Grandeur - 2023 Syndicate Release #2'])assert.equal(safeSupplierCell(value),value);
assert.equal(safeSupplierCell('2024-02-31'),'','Invalid date-shaped telephone-like text is not exempt');
const text='酒款名称,酒精度,包装规格,酒款介绍,罐装日期,UT评分,联系人,单桶价格\n"示例甲\nExample A",11.4%,20升一次性桶,"完整介绍，带换行\n进店价2450\n供货价 CNY1500\n到店价2350\n进货价2499\n淡淡柑橘香。",2024-08-21,4.12345,PRIVATE_CONTACT,999\n示例甲,6.9%,30升一次性桶,第二款,2024-05-27,4,PRIVATE_OTHER,888';
const disclosure=prepareSupplierDisclosure(supplierDelimitedEvidence(text));
assert.equal(disclosure.rows.length,2);assert.equal(disclosure.rows[0].fields.beerName,'示例甲');assert.equal(disclosure.rows[0].fields.englishName,'Example A');
assert.equal(disclosure.rows[0].fields.packagedDate,'2024-08-21');assert(disclosure.rows[0].fields.description.includes('\n'));
assert(!JSON.stringify(disclosure.rows).includes('PRIVATE'));assert.equal(disclosure.rows[0].fields.quotedPrice,'999.00');assert.equal(disclosure.rows[1].fields.quotedPrice,'888.00');assert.equal(disclosure.rows[0].fields.quoteCurrency,'CNY');assert.match(disclosure.rows[0].fields.quoteSource,/单桶价格.*999/);assert.equal(disclosure.summary.excludedColumnCount,1);
const forced=enforceSupplierSourceFacts({abv:'0.114',liters:'0.5',quotedPrice:'666'},[disclosure.rows[0]]);assert.equal(forced.fields.abv,'11.4');assert.equal(forced.fields.liters,'20');assert.equal(forced.fields.quotedPrice,'999.00');
const noPrice=prepareSupplierDisclosure(supplierDelimitedEvidence('酒款名称,包装规格,行合计\n无单价酒款,20L一次性桶,1998'));assert.equal(noPrice.rows[0].fields.quotedPrice,'');assert.equal(enforceSupplierSourceFacts({quotedPrice:'666'},noPrice.rows).fields.quotedPrice,'','Model guesses cannot introduce a price without source evidence');
// Quote evidence has the same privacy boundary as the source text. The
// declaration preview includes cells as well as fields, so both must be clean.
for(const sensitive of ['电话13800138000','13800138000','138 0013 8000','+44 (20) 1234 5678','contact@example.invalid','https://example.invalid/quote']){
 const privateQuote=prepareSupplierDisclosure(supplierDelimitedEvidence('酒款名称,包装规格,单桶价格\n号码误填酒款,20L一次性桶,'+sensitive));
 assert.equal(privateQuote.rows[0].fields.quotedPrice,'');assert.equal(privateQuote.rows[0].fields.quoteSource,'');assert(!JSON.stringify(privateQuote.rows).includes(sensitive));assert(!privateQuote.rows[0].cells.some(cell=>cell.field==='quoteSource'));
}
for(const header of ['酒款进价','进店价','到店价'])assert.equal(prepareSupplierDisclosure(supplierDelimitedEvidence('酒款名称,包装规格,'+header+'\n别名测试酒款,20L一次性桶,630')).rows[0].fields.quotedPrice,'630.00');
const ambiguousQuote=prepareSupplierDisclosure(supplierDelimitedEvidence('酒款名称,包装规格,报价\n待核对酒款,20L一次性桶,需询价'));
assert.match(ambiguousQuote.rows[0].fields.quoteSource,/需询价/);assert.equal(ambiguousQuote.rows[0].fields.quotedPrice,'');
const merged=prepareSupplierDisclosure({sheets:[{name:'合并规格',rows:[{row:1,cells:[{column:1,value:'品名',address:'A1'},{column:2,value:'包装规格',address:'B1'}]},{row:2,cells:[{column:1,value:'同一款',address:'A2'},{column:2,value:'20L一次性桶',address:'B2'}]},{row:3,cells:[{column:2,value:'30L一次性桶',address:'B3'}]}],merges:[{column:1,first:2,last:3,value:'同一款',address:'A2'}]}],images:[]});assert.equal(merged.rows.length,2);assert.equal(merged.rows[1].fields.beerName,'同一款');assert.equal(merged.rows[1].fields.packageSpec,'30L一次性桶');

const keys=['SYSTEM_ASSISTANT_ENABLED','SYSTEM_ASSISTANT_MODEL_SOURCE','SYSTEM_ASSISTANT_MODEL','SYSTEM_ASSISTANT_TOKENHUB_REGION','SYSTEM_ASSISTANT_TOKENHUB_API_KEY'] as const;
const saved=Object.fromEntries(keys.map(key=>[key,process.env[key]])),originalFetch=globalThis.fetch;
try{
 Object.assign(process.env,{SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'dedicated',SYSTEM_ASSISTANT_MODEL:'deepseek/deepseek-flash',SYSTEM_ASSISTANT_TOKENHUB_REGION:'ap-guangzhou',SYSTEM_ASSISTANT_TOKENHUB_API_KEY:'SYNTHETIC_SUPPLIER_KEY'});
 const signal=new AbortController().signal;
 const valid=(input=disclosure.rows)=>({rows:input.map(source=>({sourceRowId:source.id,fields:{beerName:source.fields.beerName,abv:'0.114',liters:'0.5',origin:'未经提供的国家',ingredients:'未经提供的配料',ibu:'99',quotedPrice:'666'},warnings:[],imageEvidence:[]})),ignoredRows:[]});
 let calls=0;
 globalThis.fetch=async(_input,options)=>{calls++;const body=JSON.parse(String(options?.body));assert.equal(body.model,'deepseek/deepseek-flash');assert(!Object.hasOwn(body,'response_format'));assert(!('tools'in body));assert(!JSON.stringify(body).includes('PRIVATE'));assert(JSON.stringify(body).includes('999.00'),'Explicit per-keg offer is included in the declared analysis scope');for(const privatePrice of ['进店价2450','供货价','到店价2350','进货价2499','2450','CNY1500','2350','2499'])assert(!JSON.stringify(body).includes(privatePrice),'Unrelated price text embedded in product descriptions never enters the provider body');return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(valid())}}]});};
 const result=await analyzeSupplierProductRows(disclosure.rows,[],signal);assert.equal(calls,1);assert.equal(result.candidates.length,2);assert.equal(result.candidates[0].fields.abv,'11.4');assert.equal(result.candidates[0].fields.liters,'20');assert.equal(result.candidates[1].fields.abv,'6.9');assert.equal(result.candidates[1].fields.liters,'30');assert.equal(result.candidates[0].fields.quotedPrice,'999.00');assert.equal(result.candidates[1].fields.quotedPrice,'888.00');assert.equal(result.candidates[0].fields.quoteCurrency,'CNY');assert.equal(result.candidates[0].fields.origin,'');assert.equal(result.candidates[0].fields.ingredients,'');assert.equal(result.candidates[0].fields.ibu,'');assert.equal(result.candidates[0].fields.untappdRating,'4.12345');assert.match(result.candidates[0].fields.untappdSource,/未核实/);
 for(const bad of [{...valid(),rows:valid().rows.slice(0,1)},{...valid(),rows:[valid().rows[0],valid().rows[0]]},{...valid(),rows:[{...valid().rows[0],sourceRowId:'unknown'},valid().rows[1]]},{...valid(),rows:[{...valid().rows[0],fields:{beerName:'示例甲',contactPhone:'13800138000'}},valid().rows[1]]}]){
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(bad)}}]});await assert.rejects(()=>analyzeSupplierProductRows(disclosure.rows,[],signal));
 }
 const source=disclosure.rows[0],withImage={rows:[{sourceRowId:source.id,fields:{beerName:source.fields.beerName,abv:'11.4',liters:'0.5',labelVolume:'500mL'},warnings:[],imageEvidence:[{imageId:'approved-1',text:'Example A 11.4% 500mL',labelVolume:'500mL',abv:'11.4'}]}],ignoredRows:[]};
 globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(withImage)}}]});
 const imageResult=await analyzeSupplierProductRows([source],[{id:'approved-1',rowId:source.id,dataUrl:'data:image/jpeg;base64,YQ=='}],signal);assert.equal(imageResult.candidates[0].fields.liters,'20');assert.equal(imageResult.candidates[0].fields.labelVolume,'500mL');
 await assert.rejects(()=>analyzeSupplierProductRows([source],[],signal),/图片来源/);
 process.env.SYSTEM_ASSISTANT_MODEL='deepseek-v4-pro';globalThis.fetch=async()=>{throw Error('Unapproved model must never be called');};await assert.rejects(()=>analyzeSupplierProductRows(disclosure.rows,[],signal),/仅批准/);
}finally{globalThis.fetch=originalFetch;for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}}

// A tiny original-format fixture tests OOXML percentages, dates, hidden sheets,
// workbook order and vertical merges without executing formulas or macros.
const directory=await mkdtemp(join(tmpdir(),'supplier-recognition-test-'));
try{
 const file=join(directory,'source.xlsx'),output=join(directory,'output');
 const make=`import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1],'w')\nz.writestr('xl/workbook.xml','<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="可见" sheetId="1" r:id="r1"/><sheet name="隐藏" state="hidden" sheetId="2" r:id="r2"/></sheets></workbook>')\nz.writestr('xl/_rels/workbook.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>')\nz.writestr('xl/styles.xml','<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.0%"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="14"/></cellXfs></styleSheet>')\nz.writestr('xl/worksheets/sheet1.xml','<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>酒款名称</t></is></c><c r="B1" t="inlineStr"><is><t>酒精度</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>原件酒款</t></is></c><c r="B2" s="1"><v>0.114</v></c><c r="C2" s="2"><v>45525</v></c></row><row r="3"><c r="B3" s="1"><v>0.069</v></c></row></sheetData><mergeCells><mergeCell ref="A2:A3"/></mergeCells></worksheet>')\nz.writestr('xl/worksheets/sheet2.xml','<invalid hidden="must not parse"/>')\nz.close()`;
 const script=join(directory,'fixture.py');await writeFile(script,make);execFileSync('python3',[script,file]);execFileSync('python3',[join(process.cwd(),'scripts/supplier-sheet.py'),file,output]);
 const evidence=JSON.parse(await readFile(join(output,'evidence.json'),'utf8'));assert.deepEqual(evidence.skippedHiddenSheets,['隐藏']);assert.equal(evidence.sheets[0].name,'可见');assert.equal(evidence.sheets[0].rows[1].cells[1].value,'11.4%');assert.equal(evidence.sheets[0].rows[2].cells[0].value,'6.9%');assert.equal(evidence.sheets[0].rows[1].cells[2].value,'2024-08-21');assert.equal(prepareSupplierDisclosure(evidence).rows.length,2);
}finally{await rm(directory,{recursive:true,force:true});}
console.log('PASS fixed supplier recognition: explicit per-keg quote disclosure, contact boundary, source facts, approved images, strict Flash/coverage, XLSX percent/date/merge and hidden sheets');
