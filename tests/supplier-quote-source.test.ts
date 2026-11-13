// Deterministic source quotes: currency and unit/spec ambiguity cannot become CNY/keg offers.
import assert from 'node:assert/strict';
import {supplierSourceQuote,prepareSupplierDisclosure,supplierDelimitedEvidence} from '../lib/supplier-sheet';
import {reviewSupplierLibraryRows} from '../lib/supplier-library-import';
const quote=(label:string,value:string,spec='20L一次性桶')=>supplierSourceQuote([{label,value,address:'D2'}],spec);
for(const [label,value]of [['单桶价（元）','650'],['单桶价（CNY）','650'],['单桶价（RMB）','650'],['price (CNY/keg)','650']]){
 const result=quote(label,value);assert.equal(result.fields.quotedPrice,'650.00',label);assert.equal(result.fields.quoteCurrency,'CNY');assert(result.fields.quoteSource.includes(value));
}
for(const [label,currency]of [['price per keg usd','USD'],['price per keg eur','EUR'],['price per keg hkd','HKD'],['price per keg gbp','GBP'],['price per keg USD','USD'],['price per keg JPY','JPY']]){
 const result=quote(label,'650','20L keg');assert.equal(result.fields.quotedPrice,'',label+' must not become CNY');assert.notEqual(result.fields.quoteCurrency,'CNY',label);assert(result.fields.quoteSource.includes('650'));assert(result.warnings.length>0);if(currency!=='JPY')assert.equal(result.fields.quoteCurrency,currency);
}
for(const [label,value]of [['price per keg','650'],['price per keg','¥650 USD'],['单桶价（元）','650 USD'],['price per keg AUD','650'],['price per keg','650 CAD']]){
 const result=quote(label,value,'20L keg');assert.equal(result.fields.quotedPrice,'',label+' '+value+' is unknown/conflicting currency');assert(result.warnings.length>0);assert(result.fields.quoteSource.includes('650'));
}
for(const spec of ['20L/30L一次性桶','20L桶或30L桶','20L桶 + 30L桶']){
 const result=quote('单桶价格（元）','650',spec);assert.equal(result.fields.quotedPrice,'',spec+' is multiple offers, not one price');assert(result.warnings.length>0);
}
const mismatched=quote('20L桶单价（元）','650','30L一次性桶');assert.equal(mismatched.fields.quotedPrice,'');assert(mismatched.warnings.length>0);
assert.equal(quote('20L桶单价（元）','650','20L一次性桶').fields.quotedPrice,'650.00');
const liter=quote('价格（元/升）','30');assert.equal(liter.fields.quotedPrice,'600.00');assert.match(liter.fields.quoteBasis,/20/);
for(const [label,value]of [['瓶价格（元）','30'],['罐价格（元）','30'],['箱价格（元）','300'],['单桶价（元）','650/700'],['单桶价（元）','待报价'],['单桶价（元）','0']])assert.equal(quote(label,value).fields.quotedPrice,'',label+' '+value);
for(const unit of ['kg','ml','100L','千克','公斤','吨'])assert.equal(quote('单价（元/'+unit+'）','30').fields.quotedPrice,'','Unsupported explicit unit '+unit+' cannot become keg price');
assert.equal(quote('price per litre (CNY)','30').fields.quotedPrice,'600.00');
const multiple=supplierSourceQuote([{label:'20L单桶价（元）',value:'650'},{label:'30L单桶价（元）',value:'950'}],'20L桶');assert.equal(multiple.fields.quotedPrice,'');assert(multiple.warnings.length>0);
const totals=prepareSupplierDisclosure(supplierDelimitedEvidence('酒名,规格,单桶价（元）\n示例,20L桶,650\n合计,,650\n小计,,650\n总计,,650'));
assert.equal(totals.rows.length,1,'Totals must be excluded before empty quote metadata changes product-field counts');assert.equal(totals.rows[0].fields.beerName,'示例');assert.equal(totals.rows[0].fields.quotedPrice,'650.00');
const separate=prepareSupplierDisclosure(supplierDelimitedEvidence('酒名,规格,每桶容量(L),报价（元/升）\n示例,一次性桶,20,30'));
assert.equal(separate.rows[0].fields.quotedPrice,'600.00','Explicit liter column plus keg packaging provides a complete per-liter conversion basis');
const variants=prepareSupplierDisclosure(supplierDelimitedEvidence('酒名,规格,单桶价（元）\n同名,20L桶,650\n同名,30L桶,950'));
assert.equal(variants.rows.length,2);assert.deepEqual(variants.rows.map(row=>row.fields.quotedPrice),['650.00','950.00']);assert.notEqual(variants.rows[0].id,variants.rows[1].id);
const common={beerName:'同款',brewery:'同酒厂',liters:'20',packageSpec:'20L桶'},prior={id:'supplier-library-existing',version:1,fields:{...common,supplierName:'合成供应商',quotedPrice:'650',quoteCurrency:'CNY',quoteBasis:'旧单桶报价',quoteSource:'旧650元/桶'}};
const revised=reviewSupplierLibraryRows([{...common,quotedPrice:'',quoteCurrency:'USD',quoteBasis:'原表明确单桶报价',quoteSource:'USD100/桶'}],'合成供应商',[prior])[0];
assert.equal(revised.fields.quotedPrice,'','New foreign quote must not inherit an old CNY amount');assert.equal(revised.fields.quoteCurrency,'USD');assert.equal(revised.fields.quoteSource,'USD100/桶');
const noQuote=reviewSupplierLibraryRows([{...common,description:'新介绍，无新报价'}],'合成供应商',[prior])[0];assert.equal(noQuote.fields.quotedPrice,'650','An entirely missing quote preserves the prior offer as one group');assert.equal(noQuote.fields.quoteCurrency,'CNY');assert.equal(noQuote.fields.quoteSource,'旧650元/桶');
console.log('PASS supplier quote sources: explicit CNY, lower-case foreign/unknown/conflicting currency, multiple/mismatched capacities, per-liter conversion, package units, ambiguous/missing values, totals and distinct rows');
