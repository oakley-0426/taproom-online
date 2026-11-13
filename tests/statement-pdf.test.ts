import assert from 'node:assert/strict';
import {writeFile,mkdir} from 'node:fs/promises';
import {PDFDocument,PDFName,PDFDict,PDFArray,PDFRawStream,decodePDFRawStream} from 'pdf-lib';
import {statementPdf,assertStatementPdfSize,STATEMENT_PDF_MAX_BYTES} from '../lib/statement-pdf';
const rows=Array.from({length:58},(_,i)=>({order:'演示订单-'+i,date:i%2?'2026-10-31':'未提供',beer:'排版样张 / 演示数据：超长中英混合酒款 Naughty Monkey India Pale Ale '+i+' / 20L',quantity:'10',unit:'¥100.00',amount:'¥1000.00',logistics:'发货：2026-11-02 / 6桶；2026-11-04 / 4桶；实收：2026-11-03 / 5桶；差异1桶待人工核对。'}));
const bytes=await statementPdf({title:'月结对账确认单 / 排版样张',supplierName:'演示供应商（演示数据）',month:'2026-10',number:'DEMO-202610',version:1,status:'已核对',confirmedBy:'合成核对人',confirmedAt:'2026-10-29T07:30:00Z',exportedAt:'2026-10-29T08:00:00Z',rows,totals:[{label:'应付',value:'¥10000.00'},{label:'实际已付',value:'¥6000.00'},{label:'尚未支付',value:'¥4000.00'}],notes:['排版样张 / 演示数据；不代表真实订单、付款、确认或签署。']});
assert.equal(Buffer.from(bytes).subarray(0,5).toString(),'%PDF-');assert(bytes.byteLength<STATEMENT_PDF_MAX_BYTES,'final downloaded bytes are strictly below 5,000,000');const pdf=await PDFDocument.load(bytes);assert(pdf.getPageCount()>=3);for(const page of pdf.getPages()){assert(Math.abs(page.getWidth()-841.89)<.01);assert(Math.abs(page.getHeight()-595.276)<.01);}assert(!Buffer.from(bytes).includes(Buffer.from('有效审批占用')));
// Verify the font declaration and actual PDF text operators, not just bytes/page size.
let renderedText='';
for(const page of pdf.getPages()){
 const pageTextStart=renderedText.length;
 const fonts=page.node.Resources()!.lookup(PDFName.of('Font'),PDFDict),fontDictionary=pdf.context.lookup(fonts.values()[0],PDFDict),descendant=pdf.context.lookup(fontDictionary.lookup(PDFName.of('DescendantFonts'),PDFArray).get(0),PDFDict),descriptor=descendant.lookup(PDFName.of('FontDescriptor'),PDFDict);
 assert.equal(descendant.get(PDFName.of('Subtype'))!.toString(),'/CIDFontType0');assert.equal(descriptor.get(PDFName.of('FontFile2')),undefined);
 const fontStream=pdf.context.lookup(descriptor.get(PDFName.of('FontFile3')));assert(fontStream instanceof PDFRawStream);assert.equal(fontStream.dict.get(PDFName.of('Subtype'))!.toString(),'/CIDFontType0C');assert([1,2,3,4].includes(decodePDFRawStream(fontStream).decode()[3]),'CFF offSize is a valid one-to-four-byte offset');assert(fontStream.contents.byteLength<200_000,'one used-glyph font subset, not the whole Chinese font');
 const unicodeStream=pdf.context.lookup(fontDictionary.get(PDFName.of('ToUnicode')));assert(unicodeStream instanceof PDFRawStream);const unicode=Buffer.from(decodePDFRawStream(unicodeStream).decode()).toString(),mapping=new Map<string,string>();
 for(const match of unicode.matchAll(/<([0-9a-f]{4})>\s+<([0-9a-f]+)>/gi)){let value='';for(let index=0;index<match[2].length;index+=4)value+=String.fromCharCode(parseInt(match[2].slice(index,index+4),16));mapping.set(match[1].toUpperCase(),value);}
 const content=page.node.Contents(),streams=content instanceof PDFArray?content.asArray():[content!];for(const reference of streams){const operatorStream=pdf.context.lookup(reference);assert(operatorStream instanceof PDFRawStream);const operators=Buffer.from(decodePDFRawStream(operatorStream).decode()).toString();for(const match of operators.matchAll(/<([0-9a-f]+)>\s*Tj/gi)){let value='';for(let i=0;i<match[1].length;i+=4)value+=mapping.get(match[1].slice(i,i+4).toUpperCase())||'';renderedText+=value+'\n';}}
 const pageText=renderedText.slice(pageTextStart);if(pageText.includes('线下核对'))assert(pageText.includes('确认记录'),'signature stays on the same page as its confirmation record');if(!pageText.includes('演示订单-'))assert(!pageText.split('\n').includes('订单'),'confirmation-only page does not show a standalone table header');
}
for(const expected of ['月结对账确认单','演示供应商','尚未支付','4000.00',' · v1','合成核对人','2026-10-29T07:30:00Z'])assert(renderedText.includes(expected),expected+' present in actual PDF text');assert(!renderedText.includes('有效审批占用'));for(const row of rows)assert(renderedText.includes(row.order),'all order lines retained: '+row.order);assert(renderedText.includes('差异1桶待人工核对'),'logistics detail retained');assert(!renderedText.includes('(cid:'),'all actual text has a Unicode mapping');
if(process.env.PDF_TEST_OUTPUT){await mkdir(process.env.PDF_TEST_OUTPUT,{recursive:true});await writeFile(process.env.PDF_TEST_OUTPUT+'/statement-layout-demo.pdf',bytes);}
console.log('PASS Chinese embedded font, long mixed names, A4 landscape multipage PDF ('+pdf.getPageCount()+' pages), external unpaid balance fixture');

// The real linkage shape previously created a second page containing only the
// signature. Six amount fields and five notes must fit with these two rows.
const compactBytes=await statementPdf({title:'月结对账确认单',supplierName:'合成联调供应商甲（排版样张）',month:'2026-10',number:'YJ-202610-LAYOUT-FIXTURE',version:1,status:'待核对',exportedAt:'2026-10-29T15:13:25.863Z',rows:[
 {order:'SYNTHETIC-RECON-ORDER',date:'2026/10/29',beer:'合成联调首款 / 20L',quantity:'3',unit:'¥100.00',amount:'¥300.00',logistics:'发货：2026-10-29 / 2桶；2026-10-29 / 1桶；实收：2026-10-29 / K-000001；2026-10-29 / K-000002；2026-10-29 / K-000003；发出 3 / 实收 3 / 差异 0'},
 {order:'SYNTHETIC-RECON-ORDER',date:'2026/10/29',beer:'合成联调次款 / 20L',quantity:'1',unit:'¥100.00',amount:'¥100.00',logistics:'发货：未提供；实收：未收货；发出 0 / 实收 0 / 差异 0'},
],totals:[{label:'商品金额',value:'¥400.00'},{label:'已确认调整',value:'¥0.00'},{label:'此版本应付',value:'¥400.00'},{label:'当前有效应付',value:'¥400.00'},{label:'实际累计已付',value:'¥0.00'},{label:'尚未支付（当前）',value:'¥400.00'}],notes:[
 '按供应商首次正式提交自然月归属。',
 '订单、发货、实际收货分别记录，以上包含三个实际桶号供核对。',
 '排版样张／演示数据，不代表真实供应商已确认或已签署。',
 '审批通过不代表实际付款；下载文件不改变确认或付款事实。',
 '本文件不作为发票；尚未支付金额不扣除内部审批占用。',
]});
const compact=await PDFDocument.load(compactBytes);assert.equal(compact.getPageCount(),1,'two order rows, six totals, five notes and complete confirmation/signature fit one landscape page');
if(process.env.PDF_TEST_OUTPUT)await writeFile(process.env.PDF_TEST_OUTPUT+'/statement-compact-linkage-demo.pdf',compactBytes);
console.log('PASS actual linkage two-row/six-summary/five-note landscape fixture stays one page, signature retained with confirmation');

assertStatementPdfSize(new Uint8Array(STATEMENT_PDF_MAX_BYTES-1));
assert.throws(()=>assertStatementPdfSize(new Uint8Array(STATEMENT_PDF_MAX_BYTES)),/超过5 MB/,'exactly 5,000,000 is rejected');
assert.throws(()=>assertStatementPdfSize(new Uint8Array(STATEMENT_PDF_MAX_BYTES+1)),/超过5 MB/);
console.log('PASS strict final PDF byte boundary and all original lines/confirmation/logistics retained: '+bytes.byteLength+' bytes');
