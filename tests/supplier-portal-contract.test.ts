import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {validateSupplierFields,normalizeSupplierFields,SUPPLIER_FIELD_DEFINITIONS,duplicateSupplierItems,supplierItemIdentity,missingSupplierBeerFields,supplierOrderReviewFields} from '../lib/supplier-intake-contract.mjs';
const full={supplierName:'合成供应商',contactName:'合成联系人',contactPhone:'13800000000',beerName:'同款酒',englishName:'Synthetic beer',brewery:'品牌 A',style:'美式IPA',origin:'中国',abv:'0',description:'合成酒款介绍',liters:'20',packageSpec:'一次性桶',orderedCount:'2',quotedPrice:'680',expectedArrivalDate:'2026-11-03'};
assert(validateSupplierFields(full).ok,'ABV 0 and date-only arrival valid');
for(const key of ['beerName','englishName','brewery','style','origin','abv','description','liters','packageSpec','orderedCount','quotedPrice']){const checked=validateSupplierFields({...full,[key]:''});assert(checked.errors.some((error:any)=>error.field===key&&error.code==='required'),key+' required on server');assert(validateSupplierFields({...full,[key]:''},{partial:true}).ok,'draft may miss '+key);}
assert(!validateSupplierFields({...full,expectedArrivalDate:'2026-02-30'}).ok);assert(validateSupplierFields({...full,expectedArrivalDate:''}).ok);
assert(SUPPLIER_FIELD_DEFINITIONS.find(field=>field.key==='quoteValidUntil')?.legacy);assert(SUPPLIER_FIELD_DEFINITIONS.find(field=>field.key==='leadDays')?.legacy);
const old=normalizeSupplierFields({...full,leadDays:'4',quoteValidUntil:'2026-11-09',expectedArrivalDate:''});assert.equal(old.leadDays,'4');assert.equal(old.quoteValidUntil,'2026-11-09');assert.equal(old.expectedArrivalDate,'','legacy days never guessed into date');
assert.deepEqual(duplicateSupplierItems([{fields:full},{fields:{...full,quotedPrice:'700',orderedCount:'3'}}]),[{index:1,firstIndex:0}]);
for(const patch of [{liters:'30'},{packageSpec:'钢桶'},{productVersion:'2026特别版'}])assert.equal(duplicateSupplierItems([{fields:full},{fields:{...full,...patch}}]).length,0);
assert.equal(supplierItemIdentity({...full,packageSpec:''}),null,'uncertain specification never guessed as same');
assert.deepEqual(missingSupplierBeerFields({...full,englishName:'',origin:'',orderedCount:'',quotedPrice:''}),['englishName','origin']);
assert.equal(await readFile(new URL('../lib/supplier-intake-contract.mjs',import.meta.url),'utf8'),await readFile(new URL('../public/supplier-portal/contracts/integration-contract.mjs',import.meta.url),'utf8'),'browser and server use exactly the same contract');
console.log('PASS supplier required11, ABV zero, incomplete drafts, date-only semantics, legacy evidence, duplicate identity variants and browser/server parity');

const imageRow=(patch:Record<string,unknown>={})=>({id:'document-row-1',name:'合成海岸（桶）20L',brewery:'',milliliters:'20000',count:'',purchasePrice:'680',priceBasis:'per-keg',packaging:'keg',...patch});
test('supplier order capacity and packaging are mapped without changing the archived name',()=>{
 for(const [name,milliliters] of [['合成海岸（桶）20L','20000'],['合成海岸(桶)20 l','20000'],['合成海岸（桶）20000mL','20000'],['合成海岸（桶）20升',''],['合成海岸(桶)20000 ML',''],['合成海岸20L/桶','20000']]){
  const original=imageRow({name,milliliters}),before=structuredClone(original),mapped=supplierOrderReviewFields(original);
  assert.equal(mapped.beerName,'合成海岸');assert.equal(mapped.liters,'20');assert.equal(mapped.packageSpec,'桶');assert.equal(mapped.orderedCount,'');assert.equal(mapped.brewery,'');assert.equal(mapped.quotedPrice,'680');assert.equal(mapped.sourceName,name);assert.deepEqual(original,before);
 }
});
test('supplier order field cleaning preserves identity numbers, parentheses, version and explicit brewery evidence',()=>{
 const mapped=supplierOrderReviewFields(imageRow({name:'合成酒厂 / ET Stay(ed) Home 12 (2024)（桶）20L',brewery:'合成酒厂',productVersion:'2024 批次 A',packageSpec:'一次性桶'}));
 assert.equal(mapped.beerName,'ET Stay(ed) Home 12 (2024)');assert.equal(mapped.brewery,'合成酒厂');assert.equal(mapped.productVersion,'2024 批次 A');assert.equal(mapped.packageSpec,'一次性桶');
 const unknown=supplierOrderReviewFields(imageRow({name:'海滩木 ET Stay(ed) Home 12 20L'}));assert.equal(unknown.beerName,'海滩木 ET Stay(ed) Home 12');assert.equal(unknown.brewery,'');
 const formal=supplierOrderReviewFields(imageRow({name:'桶陈 (20 Love) 12周年',milliliters:''}));assert.equal(formal.beerName,'桶陈 (20 Love) 12周年');assert.equal(formal.liters,'');
});
test('conflicting capacities remain visible as evidence and require an explicit value, never choose one',()=>{
 for(const patch of [{milliliters:'30000'},{name:'合成海岸（桶）20L / 30L'},{name:'合成海岸（桶）0L',milliliters:''}]){
  const source=imageRow(patch),mapped=supplierOrderReviewFields(source);assert.equal(mapped.liters,'');assert.equal(mapped.beerName,'合成海岸');assert(mapped.warnings.some(warning=>warning.includes('容量信息矛盾')));assert(mapped.warnings.join(' ').includes(source.name));assert(!/20L|30L|0L/.test(mapped.beerName));
 }
 const independent=supplierOrderReviewFields(imageRow({name:'合成海岸',milliliters:'30000'}));assert.equal(independent.liters,'30');
});
test('a package multiplier is retained as a specification and never becomes missing order quantity',()=>{
 const mapped=supplierOrderReviewFields(imageRow({name:'合成海岸（铁桶）20L*1',count:'',milliliters:''}));
 assert.equal(mapped.beerName,'合成海岸');assert.equal(mapped.liters,'20');assert.equal(mapped.orderedCount,'');assert.equal(mapped.packageSpec,'铁桶 20L*1');assert(mapped.warnings.some(warning=>warning.includes('不会默认一桶')));
});
test('line totals, unknown currencies and non-keg prices do not become supplier keg quotations',()=>{
 for(const patch of [{priceBasis:'line-total'},{priceBasis:'unknown'},{packaging:'unsupported'},{packaging:'unknown',name:'合成海岸20L'}]){
  const mapped=supplierOrderReviewFields(imageRow(patch));assert.equal(mapped.quotedPrice,'');
 }
 const conflict=supplierOrderReviewFields(imageRow({packaging:'unsupported'}));assert.equal(conflict.excluded,true);assert(conflict.warnings.some(warning=>warning.includes('包装标记')));
 const known=supplierOrderReviewFields(imageRow({packaging:'unknown'}));assert.equal(known.packaging,'keg');assert.equal(known.packageSpec,'桶');
});
test('source rows retain separate versions, capacities and stable source positions after mapping',()=>{
 const source=[imageRow({productVersion:'2024',count:'2'}),imageRow({id:'document-row-2',productVersion:'2025',count:'3'}),imageRow({id:'document-row-3',name:'合成海岸（桶）30L',milliliters:'30000',count:'4'})];
 const mapped=source.map(supplierOrderReviewFields);assert.deepEqual(mapped.map(row=>row.sourceId),source.map(row=>row.id));assert.deepEqual(mapped.map(row=>row.orderedCount),['2','3','4']);assert.equal(duplicateSupplierItems(mapped).length,0);assert(mapped.every(row=>row.beerName==='合成海岸'));
});


test('unit-like text inside a formal name is preserved without inventing a capacity',()=>{
 for(const packaging of ['unknown','keg']){
  const mapped=supplierOrderReviewFields(imageRow({name:'Route 20L Anniversary',milliliters:'',packaging}));
  assert.equal(mapped.beerName,'Route 20L Anniversary');assert.equal(mapped.liters,'');assert(mapped.warnings.some(warning=>warning.includes('已保留原酒名')));
 }
 const column=supplierOrderReviewFields(imageRow({name:'Route 20L Anniversary',milliliters:'30000'}));assert.equal(column.beerName,'Route 20L Anniversary');assert.equal(column.liters,'30','an explicit separate capacity column remains authoritative, without treating formal name text as another capacity');
 for(const [name,expected] of [['Route Anniversary 20L','Route Anniversary'],['Route (20L) Anniversary','Route Anniversary'],['Route（桶）20L Anniversary','Route Anniversary']]){
  const mapped=supplierOrderReviewFields(imageRow({name,milliliters:''}));assert.equal(mapped.beerName,expected);assert.equal(mapped.liters,'20');
 }
});
