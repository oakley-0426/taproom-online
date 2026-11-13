import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import sharp from 'sharp';
const {extractMaterialFile}=await import('../lib/material-extraction.ts');
const directory=await mkdtemp(path.join(tmpdir(),'taproom-library-extract-test-'));
try{
 // Fixed raster fixtures exercise real OCR without requiring test-time fonts.
 const pngFixture=fileURLToPath(new URL('fixtures/materials/bilingual-beer-table.png',import.meta.url));
 const files=[pngFixture,fileURLToPath(new URL('fixtures/materials/bilingual-beer-table-scan.pdf',import.meta.url))];
 for(const extension of ['jpg','webp']){
  const file=path.join(directory,'bilingual-table.'+extension);await sharp(pngFixture).toFile(file);files.push(file);
 }
 for(const fixture of files){
  const name=path.basename(fixture);
  const result=await extractMaterialFile(fixture);
  assert.equal(typeof result.text,'string',name+' must return recognized text');
  const compact=result.text.replace(/\s+/gu,'');
  assert(compact.includes('OakTestIPA'),name+' must recognize the English beer name');
  assert(compact.includes('7.4'),name+' must recognize ABV');
  assert.match(result.text,/\b12\b/,name+' must recognize quantity');
  assert(compact.includes('酒名'),name+' must recognize the Chinese name column');
 }
 // A valid 16-page text PDF exercises the former 15-page boundary.
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'],kids=[];
 for(let i=0;i<16;i++){
  const page=objects.length+1,content=page+1;kids.push(page+' 0 R');
  objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${content} 0 R >>`);
  const text=`BT /F1 12 Tf 40 700 Td (Chapter Verse Page ${i+1} ABV 7.4 percent) Tj ET`;
  objects.push(`<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`);
 }
 objects[1]=`<< /Type /Pages /Count 16 /Kids [${kids.join(' ')}] >>`;
 let pdf='%PDF-1.4\n',offsets=[0];objects.forEach((object,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${object}\nendobj\n`;});
 const xref=Buffer.byteLength(pdf);pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
 const file=path.join(directory,'test.pdf'),output=path.join(directory,'pdf.txt');await writeFile(file,pdf);
 await extractMaterialFile(file,output);
 assert((await readFile(output,'utf8')).includes('Page 16'));
 await assert.rejects(()=>extractMaterialFile(file),/15页/);
 // Library mode reads past the old sheet, row, column and text limits.
 const xlsx=path.join(directory,'test.xlsx'),sheetText=path.join(directory,'xlsx.txt');
 execFileSync(process.env.MATERIAL_PYTHON||'python3',['-c',`import sys,zipfile
with zipfile.ZipFile(sys.argv[1],'w') as z:
 for n in range(12):
  rows=''.join('<row><c r="A1" t="inlineStr"><is><t>'+('LONG TEXT '*200)+' Row '+str(i)+'</t></is></c><c r="CC1" t="inlineStr"><is><t>Beyond Column 80</t></is></c></row>' for i in range(650))
  z.writestr('xl/worksheets/sheet'+str(n+1)+'.xml','<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+rows+'</sheetData></worksheet>')`,xlsx]);
 await extractMaterialFile(xlsx,sheetText);
 const extracted=await readFile(sheetText,'utf8');assert(extracted.length>120000);assert.equal((extracted.match(/Row 649/g)||[]).length,12);assert(extracted.includes('Beyond Column 80'));
 await assert.rejects(()=>extractMaterialFile(xlsx),/最多支持10个工作表/);
 console.log('PASS: real bilingual PNG/scanned PDF OCR, complete 16-page PDF and large XLSX library extraction, with ordinary import limits preserved.');
}finally{await rm(directory,{recursive:true,force:true});}
