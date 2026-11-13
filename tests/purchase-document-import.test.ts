import assert from 'node:assert/strict';
import {test} from 'node:test';
import {purchaseDocumentImport} from '../lib/purchase-document-import';
import {analyzePurchaseImport} from '../lib/purchase-import';
import {parsePurchaseDocumentDraft,type PurchaseDocumentDraft,type PurchaseDocumentRow} from '../lib/purchase-document';
import {createPurchaseImageReviewRows} from '../app/purchase-image-review';

const row=(change:Partial<PurchaseDocumentRow>={}):PurchaseDocumentRow=>({id:'document-row-1',name:'合成完整前缀 太平洋海岸 20L',brewery:'',milliliters:'20000',count:'1',purchasePrice:'1580.00',priceBasis:'per-keg',packaging:'keg',...change});
const document=(rows:PurchaseDocumentRow[]=[row()],change:Partial<PurchaseDocumentDraft>={}):PurchaseDocumentDraft=>({classification:'purchase',documentType:'supplier-sales-order',supplierName:'合成供货公司',orderNumber:'合成订购-1',rows,hasUnallocatedDiscount:false,...change});
const fields=(value:{name:string;brewery:string;liters:string;count:string;purchasePrice:string;packaging:string})=>[value.name,value.brewery,value.liters,value.count,value.purchasePrice,value.packaging];

test('shared structured rows preserve full names, 20L, exact keg prices and independent identities',()=>{
 const input=document([row(),row({id:'document-row-2',name:'合成完整前缀 第二款20L',purchasePrice:'1680.00'}),row({id:'document-row-3',name:'合成完整前缀 第三款20L',purchasePrice:'1680.00'})]),before=structuredClone(input);
 const result=purchaseDocumentImport(input);
 assert.equal(result.analysis.rows.length,3);
 assert.deepEqual(result.analysis.rows.map(value=>[value.id,value.name,value.liters,value.count,value.purchasePrice]),input.rows.map(value=>[value.id,value.name,'20','1',value.purchasePrice]));
 assert(result.analysis.rows.every(value=>value.warnings.length===0));assert.deepEqual(result.analysis.unassigned,[]);assert.deepEqual(input,before);
});

test('editable canonical text roundtrips concrete row fields and keeps supplier and order metadata',()=>{
 const input=document([row({name:'合成 "酒", A；酒名：B',brewery:'合成厂 "甲"',milliliters:'30000',count:'2',purchasePrice:'0.00'})]);
 const {text,analysis}=purchaseDocumentImport(input),edited=analyzePurchaseImport(text);
 assert.deepEqual(edited.rows.map(fields),analysis.rows.map(value=>fields(value).map(field=>field.normalize('NFKC'))));
 assert(edited.unassigned.some(value=>value===('供应商：'+input.supplierName).normalize('NFKC')));assert(edited.unassigned.some(value=>value===('订单号：'+input.orderNumber).normalize('NFKC')));
 assert.equal(edited.rows[0].priceBasis,'per-keg');assert.equal(edited.rows[0].purchasePrice,'0.00');
});

test('missing fields and unknown packaging remain unresolved through manual text analysis',()=>{
 const input=document([row({milliliters:'',count:'',purchasePrice:'',priceBasis:'unknown',packaging:'unknown'})]);
 const {text,analysis}=purchaseDocumentImport(input),mapped=analysis.rows[0],edited=analyzePurchaseImport(text).rows[0];
 assert.deepEqual(fields(mapped),[input.rows[0].name,'','','','','unknown']);assert.equal(mapped.warnings.length,4);
 assert.deepEqual(fields(edited),fields(mapped));assert.equal(edited.priceBasis,'unknown');
});

test('unsupported packaging never becomes keg evidence or a usable price',()=>{
 const {text,analysis}=purchaseDocumentImport(document([row({milliliters:'500',count:'12',packaging:'unsupported',purchasePrice:'99'})]));
 const mapped=analysis.rows[0],edited=analyzePurchaseImport(text).rows[0];
 assert.equal(mapped.packaging,'unsupported');assert.equal(mapped.purchasePrice,'');assert(mapped.warnings.some(value=>value.includes('仅支持桶装酒')));
 assert.equal(edited.packaging,'unsupported');assert.equal(edited.purchasePrice,'');
});

test('line totals and unallocated discounts do not change per-keg prices or invent missing amounts',()=>{
 const {text,analysis}=purchaseDocumentImport(document([row({priceBasis:'line-total',purchasePrice:'9999'}),row({id:'document-row-2',name:'合成第二款',purchasePrice:'680.00'})],{hasUnallocatedDiscount:true}));
 assert.equal(analysis.rows[0].purchasePrice,'');assert.equal(analysis.rows[0].priceBasis,'line-total');assert.equal(analysis.rows[1].purchasePrice,'680.00');
 assert(analysis.rows.every(value=>value.warnings.some(warning=>warning.includes('不自动分摊'))));
 const edited=analyzePurchaseImport(text);assert.equal(edited.rows[0].purchasePrice,'');assert.equal(edited.rows[0].priceBasis,'line-total');assert.equal(edited.rows[1].purchasePrice,'680.00');
});

test('same-name rows remain independent with review warnings',()=>{
 const {analysis}=purchaseDocumentImport(document([row(),row({id:'document-row-2',milliliters:'30000'})]));
 assert.equal(analysis.rows.length,2);assert.deepEqual(analysis.rows.map(value=>value.id),['document-row-1','document-row-2']);assert(analysis.rows.every(value=>value.warnings.some(warning=>warning.includes('同名条目'))));
});

test('non-order and uncertain classifications never manufacture review rows',()=>{
 for(const classification of ['not-purchase','uncertain'] as const){
  const {text,analysis}=purchaseDocumentImport(document([],{classification,documentType:classification==='not-purchase'?'other':'uncertain',supplierName:'',orderNumber:''}));
  assert.deepEqual(analysis.rows,[]);assert.equal(analysis.unassigned.length,1);assert.equal(analyzePurchaseImport(text).rows.length,0);
 }
});


test('item-table candidates preserve two same-name keg lines and leave visible can rows unselected',()=>{
 const input=parsePurchaseDocumentDraft({classification:'line-items',documentType:'item-table',supplierName:'合成供货方',orderNumber:'',hasUnallocatedDiscount:false,rows:[{...row({name:'合成同款20L',count:'3',purchasePrice:'340'}),id:undefined},{...row({name:'合成同款20L',count:'4',purchasePrice:'340'}),id:undefined},{...row({name:'合成罐装A',milliliters:'330',count:'24',purchasePrice:'13.3333',packaging:'unsupported'}),id:undefined},{...row({name:'合成罐装B',milliliters:'330',count:'12',purchasePrice:'13.3333',packaging:'unsupported'}),id:undefined}].map(({id,...value})=>value)});
 const {analysis,text}=purchaseDocumentImport(input);assert.equal(analysis.rows.length,4);assert.deepEqual(analysis.rows.map(row=>[row.liters,row.count,row.purchasePrice,row.packaging]),[['20','3','340','keg'],['20','4','340','keg'],['0.33','24','','unsupported'],['0.33','12','','unsupported']]);assert.equal(new Set(analysis.rows.map(row=>row.id)).size,4);assert(analysis.rows.slice(0,2).every(row=>row.warnings.some(warning=>warning.includes('同名条目'))));assert(analysis.rows.every(row=>row.warnings.some(warning=>warning.includes('单据性质'))));assert.deepEqual(createPurchaseImageReviewRows(analysis.rows).map(row=>row.selected),[true,true,false,false]);assert(text.includes('单据性质及是否已订购'));assert(!text.includes('13.3333'));
 const roundtrip=analyzePurchaseImport(text);assert.deepEqual(roundtrip.rows.map(fields),analysis.rows.map(fields));
});
