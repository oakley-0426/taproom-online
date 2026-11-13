import assert from 'node:assert/strict';
import {test} from 'node:test';
import {canRegisterPurchaseDocumentRow,canReviewPurchaseDocument,isPendingPurchaseDocumentRow,parsePurchaseDocumentDraft,purchaseDocumentSummary,purchaseDocumentPreviewIntent,parseReviewedPurchaseDocument,PurchaseDocumentError} from '../lib/purchase-document';

const line=(name='合成海岸高速20L',price='1580.00')=>({name,brewery:'',milliliters:'20000',count:'1',purchasePrice:price,priceBasis:'per-keg',packaging:'keg'});
const document=()=>({classification:'purchase',documentType:'supplier-sales-order',supplierName:'合成销售公司',orderNumber:'SYNTHETIC-ORDER-082',rows:[line(),line('合成逐浪乐天派20L','1680.00'),line('合成果粉碎机20L','1680.00')],hasUnallocatedDiscount:true});

test('supplier sales documents retain complete beer names and independent line fields without finance questions',()=>{
 const raw=document(),draft=parsePurchaseDocumentDraft(raw);
 assert.equal(draft.classification,'purchase');assert.equal(draft.rows.length,3);
 assert.deepEqual(draft.rows.map(row=>[row.name,row.milliliters,row.count,row.purchasePrice]),raw.rows.map(row=>[row.name,'20000','1',row.purchasePrice]));
 assert.equal(new Set(draft.rows.map(row=>row.id)).size,3);assert.equal(draft.hasUnallocatedDiscount,true);
 const summary=purchaseDocumentSummary(draft);assert(summary.includes('20L'));assert(summary.includes('尚未登记采购'));assert(!/欠款|结算账户|销售人员|是否|如何断/.test(summary));
 assert(!('questions'in draft));assert(!('proposal'in draft));assert(!('intent'in draft));
});
test('ambiguous costs stay blank; line totals and unsupported packages never become a per-keg price',()=>{
 for(const row of [{...line(),priceBasis:'line-total'},{...line(),priceBasis:'unknown'},{...line(),packaging:'unsupported'}])assert.equal(parsePurchaseDocumentDraft({...document(),rows:[row]}).rows[0].purchasePrice,'');
 const draft=parsePurchaseDocumentDraft({...document(),rows:[{...line(),purchasePrice:'',milliliters:'',count:''}]});
 assert.equal(draft.rows[0].purchasePrice,'');assert.equal(draft.rows[0].milliliters,'');assert.equal(draft.rows[0].count,'');
});
test('nonorders and unreadable images cannot carry purchase rows or executable/finance fields',()=>{
 for(const [classification,documentType]of [['not-purchase','other'],['uncertain','uncertain']]){
  const draft=parsePurchaseDocumentDraft({...document(),classification,documentType,rows:[]});assert.equal(draft.rows.length,0);assert.match(purchaseDocumentSummary(draft),classification==='uncertain'?/本次未读出可核对的酒款明细，可重新识别或补充识别文字后整理/:/图片未发现/);
  assert.throws(()=>parsePurchaseDocumentDraft({...document(),classification,documentType}),PurchaseDocumentError);
 }
 for(const bad of [{...document(),rows:[]},{...document(),documentType:'other'},{...document(),rows:Array(21).fill(line())},{...document(),questions:['请核对累计欠款']},{...document(),paymentStatus:'paid'},{...document(),rows:[{...line(),beerId:'invented'}]},{...document(),rows:[{...line(),count:'-1'}]},{...document(),rows:[{...line(),milliliters:'20L'}]},{...document(),rows:[{...line(),purchasePrice:'¥1580'}]}])assert.throws(()=>parsePurchaseDocumentDraft(bad),PurchaseDocumentError);
});
test('manual document review maps deterministically to the original order tool; missing price is optional',()=>{
 const draft=parsePurchaseDocumentDraft(document());
 const intent=purchaseDocumentPreviewIntent({number:draft.orderNumber,lines:draft.rows.map((row,index)=>({beer:`beer-${index}`,supplier:'supplier-1',count:Number(row.count),liters:Number(row.milliliters)/1000,purchasePrice:index===2?'':row.purchasePrice}))});
 assert.equal(intent.tool,'create_purchase_order');assert.deepEqual(intent.args.lines.map(row=>row.liters),[20,20,20]);assert.deepEqual(intent.args.lines.map(row=>row.logistics),['reserved','reserved','reserved']);assert.equal(intent.args.lines[2].purchasePrice,'');
 assert(!JSON.stringify(intent).includes('payment'));assert(!JSON.stringify(intent).includes('received'));
});
test('review only accepts required line facts, never extra payment, receipt or confirmation instructions',()=>{
 const line={beer:'beer-1',supplier:'supplier-1',count:1,liters:20,purchasePrice:''},base={number:'SYNTHETIC',lines:[line]};
 for(const bad of [{...base,confirmed:true},{...base,lines:[{...line,paymentStatus:'paid'}]},{...base,lines:[{...line,received:1}]},{...base,lines:[{...line,supplier:''}]},{...base,lines:[{...line,count:0}]},{...base,lines:[{...line,liters:0}]},{...base,lines:[{...line,purchasePrice:'4940/3'}]},{...base,number:''}])assert.throws(()=>purchaseDocumentPreviewIntent(bad),PurchaseDocumentError);
});
test('independent review preserves source row identity and accepts only explicit minimal new master facts',()=>{
 const line={id:'document-row-2',beer:'',supplier:'',newBeer:{name:'合成待新增20L',brewery:''},newSupplier:{name:'合成新供货商'},count:2,liters:20,purchasePrice:''};
 const input={documentKey:'synthetic-document-1',number:'合成单据',lines:[line]},parsed=parseReviewedPurchaseDocument(input);
 assert.equal(parsed.lines[0].id,'document-row-2');assert.equal(parsed.lines[0].newBeer!.brewery,'');assert.equal(parsed.lines[0].newSupplier!.name,'合成新供货商');
 for(const bad of [{...input,confirmed:true},{...input,documentKey:''},{...input,lines:[line,line]},...[
  {...line,beer:'existing-beer'}, {...line,supplier:'existing-supplier'}, {...line,newBeer:{...line.newBeer,id:'forged-id'}}, {...line,newSupplier:{...line.newSupplier,version:7}}, {...line,id:''}, {...line,logistics:'arrived'}, {...line,liters:.001}, {...line,purchasePrice:'-1'},
 ].map(line=>({...input,lines:[line]}))])assert.throws(()=>parseReviewedPurchaseDocument(bad),PurchaseDocumentError);
});
test('optional archived source is canonical signed review data and accepts exactly its source and version IDs',()=>{
 const input={documentKey:'synthetic-document-source',number:'合成飞书单据',lines:[{id:'source-line-1',beer:'fixed-normal',supplier:'supplier-1',count:1,liters:20,purchasePrice:''}]};
 const source={id:'a'.repeat(64),versionId:'b'.repeat(64)};
 assert.deepEqual(parseReviewedPurchaseDocument({...input,source}).source,source);
 assert.equal(Object.hasOwn(parseReviewedPurchaseDocument(input),'source'),false,'old review inputs stay byte-shape compatible');
 for(const reference of [null,undefined,[],{},'source',{id:source.id},{...source,id:'A'.repeat(64)},{...source,versionId:'x'.repeat(64)},{...source,sourceRevision:1},{...source,confirmed:true},{...source,orderId:'forged-order'}])assert.throws(()=>parseReviewedPurchaseDocument({...input,source:reference}),PurchaseDocumentError);
 assert.throws(()=>purchaseDocumentPreviewIntent({number:input.number,lines:[{beer:'fixed-normal',supplier:'supplier-1',count:1,liters:20,purchasePrice:''}],source}),PurchaseDocumentError,'legacy order tool cannot silently discard a source reference');
});


test('readable mixed item tables keep distinct keg candidates without claiming a completed order',()=>{
 const raw={...document(),classification:'line-items',documentType:'item-table',orderNumber:'',rows:[{...line('合成同款20L','340'),count:'3'},{...line('合成同款20L','340'),count:'4'},{...line('合成罐装A','13.3333'),milliliters:'330',count:'24',packaging:'unsupported'},{...line('合成罐装B','13.3333'),milliliters:'330',count:'12',packaging:'unsupported'}]},draft=parsePurchaseDocumentDraft(raw);
 assert.equal(canReviewPurchaseDocument(draft),true);assert.equal(draft.rows.length,4);assert.deepEqual(draft.rows.map(row=>[row.id,row.count,row.purchasePrice]),[['document-row-1','3','340'],['document-row-2','4','340'],['document-row-3','24',''],['document-row-4','12','']]);assert.equal(draft.supplierName,raw.supplierName);assert.equal(draft.orderNumber,'');assert.match(purchaseDocumentSummary(draft),/单据性质及是否已订购待确认/);assert.match(purchaseDocumentSummary(draft),/非桶装，本次不登记/);assert(!purchaseDocumentSummary(draft).includes('13.33'));
 assert.deepEqual(draft.rows.map(canRegisterPurchaseDocumentRow),[true,true,false,false]);assert.equal(canRegisterPurchaseDocumentRow({packaging:'unknown'}),true,'Unknown packages remain pending until human keg confirmation.');
 const review=draft.rows.map(source=>({source}));assert.equal(review.filter(isPendingPurchaseDocumentRow).length,2);assert.equal(review.map((row,index)=>({...row,saved:index<2})).filter(isPendingPurchaseDocumentRow).length,0,'Excluded can rows never keep a completed keg review pending.');
 for(const classification of ['uncertain','not-purchase'] as const)assert.equal(canReviewPurchaseDocument({classification}),false);
 for(const bad of [{...raw,rows:[]},{...raw,documentType:'supplier-sales-order'},{...document(),documentType:'item-table'},{...raw,classification:'uncertain',documentType:'uncertain'},{...raw,classification:'not-purchase',documentType:'other'}])assert.throws(()=>parsePurchaseDocumentDraft(bad),PurchaseDocumentError);
});
test('nonadopted price precision cannot discard valid keg rows and adopted keg prices remain strict',()=>{
 for(const change of [{packaging:'unsupported'},{packaging:'unknown'},{priceBasis:'line-total'},{priceBasis:'unknown'}]){
  const draft=parsePurchaseDocumentDraft({...document(),rows:[line(),{...line('非采用价格候选','13.3333'),...change}]});assert.equal(draft.rows[0].purchasePrice,'1580.00');assert.equal(draft.rows[1].purchasePrice,'','nonadopted values are cleared rather than rounded into keg cost');
 }
 assert.throws(()=>parsePurchaseDocumentDraft({...document(),rows:[line('桶单价精度过高','13.3333')]}),PurchaseDocumentError);
});
test('excluded can quantities do not impose keg transaction limits on an otherwise readable table',()=>{
 const draft=parsePurchaseDocumentDraft({...document(),classification:'line-items',documentType:'item-table',rows:[line(),{...line('合成罐装240听','13.3333'),milliliters:'330',count:'240',packaging:'unsupported'}]});
 assert.equal(draft.rows[0].count,'1');assert.equal(draft.rows[1].count,'240');assert.equal(draft.rows[1].purchasePrice,'');
 for(const count of ['0','1000001','1.5'])assert.throws(()=>parsePurchaseDocumentDraft({...document(),rows:[{...line(),count,packaging:'unsupported'}]}),PurchaseDocumentError);
 for(const packaging of ['keg','unknown'])assert.throws(()=>parsePurchaseDocumentDraft({...document(),rows:[{...line(),count:'240',packaging}]}),PurchaseDocumentError);
 assert.throws(()=>parseReviewedPurchaseDocument({documentKey:'mixed-table-review',number:'合成订单',lines:[{id:draft.rows[1].id,beer:'beer',supplier:'supplier',count:240,liters:.33,purchasePrice:''}]}),PurchaseDocumentError,'relaxed visible can count cannot cross the final order boundary');
});


test('optional explicit version and packaging survive both parser passes without changing original source names',()=>{
 const raw={...document(),rows:[{...line('合成酒款（桶）20L'),productVersion:'2024 版',packageSpec:'一次性桶'}]};
 const parsed=parsePurchaseDocumentDraft(raw),again=parsePurchaseDocumentDraft({...parsed,rows:parsed.rows.map(({id,...row})=>row)});
 assert.deepEqual(parsed,again);assert.equal(parsed.rows[0].name,'合成酒款（桶）20L');assert.equal(parsed.rows[0].productVersion,'2024 版');assert.equal(parsed.rows[0].packageSpec,'一次性桶');
 const old=parsePurchaseDocumentDraft(document());assert(!Object.hasOwn(old.rows[0],'productVersion'));assert(!Object.hasOwn(old.rows[0],'packageSpec'));
 for(const patch of [{productVersion:'x'.repeat(201)},{packageSpec:'x'.repeat(201)},{packageSpec:null},{productVersion:'bad\u0000text'}])assert.throws(()=>parsePurchaseDocumentDraft({...document(),rows:[{...line(),...patch}]}),PurchaseDocumentError);
});


test('first provider parsing resolves only explicit keg evidence before strict per-keg price clearing',()=>{
 for(const patch of [{name:'合成酒款（桶）20L'},{name:'合成酒款20L/桶'},{name:'合成酒款',packageSpec:'钢桶 20L'}]){
  const raw={...document(),rows:[{...line(),packaging:'unknown',...patch}]};
  const first=parsePurchaseDocumentDraft(raw,{resolveExplicitPackaging:true}),second=parsePurchaseDocumentDraft({...first,rows:first.rows.map(({id,...row})=>row)});
  assert.equal(first.rows[0].packaging,'keg');assert.equal(first.rows[0].purchasePrice,'1580.00');assert.deepEqual(second,first);
  const legacy=parsePurchaseDocumentDraft(raw);assert.equal(legacy.rows[0].packaging,'unknown');assert.equal(legacy.rows[0].purchasePrice,'','default archive validation must not reinterpret historical candidates');
 }
 for(const patch of [{packageSpec:'20'},{packageSpec:'桶陈 2024'},{packageSpec:'330ml罐装'}]){
  const parsed=parsePurchaseDocumentDraft({...document(),rows:[{...line('Route 20L Anniversary'),packaging:'unknown',...patch}]},{resolveExplicitPackaging:true});assert.equal(parsed.rows[0].packaging,'unknown');assert.equal(parsed.rows[0].purchasePrice,'');
 }
 for(const patch of [{packaging:'unsupported'},{priceBasis:'line-total'},{priceBasis:'unknown'}]){
  const parsed=parsePurchaseDocumentDraft({...document(),rows:[{...line('合成（桶）20L'),packaging:'unknown',...patch}]},{resolveExplicitPackaging:true});assert.equal(parsed.rows[0].purchasePrice,'');if(patch.packaging)assert.equal(parsed.rows[0].packaging,'unsupported');
 }
 assert.throws(()=>parsePurchaseDocumentDraft({...document(),rows:[{...line('合成（桶）20L','13.3333'),packaging:'unknown'}]},{resolveExplicitPackaging:true}),PurchaseDocumentError);
});
