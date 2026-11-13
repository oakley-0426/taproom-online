import assert from 'node:assert/strict';
import test from 'node:test';
import {supplierReviewedPurchaseImport} from '../lib/supplier-reviewed-purchase-import';

const id='supplier-submission-00000000-0000-4000-8000-000000000001';
const source=(fields:Record<string,unknown>,extra:Record<string,unknown>={})=>({_id:id,supplierNameSnapshot:'合成供应商',documentNumber:'合成单001',documentIds:['private-file-a'],items:[{fields}],...extra});
test('reviewed quantities and prices become a separate shared-parser candidate without mutation or private data',()=>{
  const input=source({beerName:'供应商核对名称',brewery:'核对酒厂',liters:'20',orderedCount:'2',quotedPrice:'680',packageSpec:'一次性桶',contactName:'NEVER_RETURN_CONTACT',contactPhone:'NEVER_RETURN_PHONE',wechat:'NEVER_RETURN_WECHAT',notes:'NEVER_RETURN_NOTES',attachments:[{id:'NEVER_RETURN_FILE'}]});
  const before=structuredClone(input),result=supplierReviewedPurchaseImport(input),row=result.analysis.rows[0];
  assert.equal(row.name,'供应商核对名称');assert.equal(row.brewery,'核对酒厂');assert.equal(row.liters,'20');assert.equal(row.count,'2');assert.equal(row.purchasePrice,'680');
  assert.equal(result.submissionId,id);assert.equal(result.supplierName,'合成供应商');assert.equal(result.documentCount,1);
  assert.match(row.id,/^supplier-reviewed-00000000-0000-4000-8000-000000000001-1$/);assert(row.id.length<=80);
  assert.equal(supplierReviewedPurchaseImport(input).analysis.rows[0].id,row.id);
  assert(!JSON.stringify(result).includes('NEVER_RETURN'));assert.deepEqual(input,before);
});
test('unknown numbers and packaging stay unknown; can declarations stay unsupported',()=>{
  const unknown=supplierReviewedPurchaseImport(source({beerName:'未知规格',brewery:'',liters:'',orderedCount:'',quotedPrice:'',packageSpec:''})).analysis.rows[0];
  assert.equal(unknown.liters,'');assert.equal(unknown.count,'');assert.equal(unknown.purchasePrice,'');assert.equal(unknown.packaging,'unknown');
  const knownQuote=supplierReviewedPurchaseImport(source({beerName:'已明确报价',liters:'20',orderedCount:'2',quotedPrice:'680',packageSpec:''})).analysis.rows[0];
  assert.equal(knownQuote.packaging,'unknown');assert.equal(knownQuote.priceBasis,'per-keg');assert.equal(knownQuote.purchasePrice,'680');assert(knownQuote.warnings.some(warning=>warning.includes('包装单位未明确')));
  const unsupported=supplierReviewedPurchaseImport(source({beerName:'罐装声明',liters:'0.33',orderedCount:'24',quotedPrice:'20',packageSpec:'罐'})).analysis.rows[0];
  assert.equal(unsupported.packaging,'unsupported');assert.equal(unsupported.purchasePrice,'');
  const invalid=supplierReviewedPurchaseImport(source({beerName:'歧义数字',liters:'20或30',orderedCount:'0',quotedPrice:'-1',packageSpec:''})).analysis.rows[0];
  assert.equal(invalid.liters,'');assert.equal(invalid.count,'');assert.equal(invalid.purchasePrice,'');
  assert.throws(()=>supplierReviewedPurchaseImport(source({beerName:'x'},{_id:'supplier-submission-'+'-'.repeat(36)})),/格式无效/);
});
test('quoted TSV survives fullwidth quotes, tabs and newlines without injecting rows or fields',()=>{
  const result=supplierReviewedPurchaseImport(source({beerName:'合成＂酒\t特殊\n下一行',brewery:'酒厂"名称',liters:'20',orderedCount:'2',quotedPrice:'680',packageSpec:'桶'}));
  assert.equal(result.analysis.rows.length,1);assert(result.analysis.rows[0].name.includes('下一行'));assert.equal(result.analysis.rows[0].brewery,'酒厂"名称');
});
test('multiple originals and duplicate beer names remain a batch requiring explicit association',()=>{
  const input=source({beerName:'同名酒',liters:'20',orderedCount:'2',quotedPrice:'680',packageSpec:'桶'},{documentIds:['a','b']});
  input.items.push({fields:{beerName:'同名酒',liters:'30',orderedCount:'1',quotedPrice:'900',packageSpec:'桶'}});
  const result=supplierReviewedPurchaseImport(input);
  assert.equal(result.documentCount,2);assert.equal(result.analysis.rows.length,2);assert.match(result.text,/未自动分配到当前原单/);assert(result.analysis.rows.every(row=>row.warnings.some(warning=>warning.includes('同名'))));
});
