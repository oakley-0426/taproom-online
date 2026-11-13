import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initial,command,isAvailableReserve,validate} from '../lib/domain';
import {allPermissions,requiredCommandPermissions} from '../lib/permissions';
import {catalogValues} from '../lib/catalog';
import {purchaseReceiptProgress,purchaseSourceItem} from '../lib/procurement';
import {filterPurchases} from '../lib/purchase-list';
const now='2026-10-18T10:00:00.000Z',actor={id:'owner',name:'合成管理员',permissions:allPermissions};
const draft={beerId:'fixed-normal',supplierId:'synthetic',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',logistics:'reserved',count:2,liters:29.3,purchasePrice:'',futures:true};
test('supplier order snapshots preserve spreadsheet whitespace without accepting malformed references or controls',()=>{
 const source={submissionId:'synthetic-submission',itemId:'synthetic-item',libraryId:'synthetic-library',libraryVersion:1,beerName:'合成酒款\n中文名称',brewery:'合成酒厂\tSynthetic',packageSpec:'20升一次性桶\nD型分配器',productVersion:'合成版本\r\n2026'};
 const before=structuredClone(source);
 assert.deepEqual(purchaseSourceItem(source),before);
 const state=command(initial('owner',now),'purchaseCreate',{...draft,beerId:'',sourceItem:source,orderRef:{id:'synthetic-order',number:'SYN-MULTILINE',lineId:source.itemId}},actor,now,{supplierOrder:true}).state;
 validate(JSON.parse(JSON.stringify(state)));
 assert.deepEqual(state.purchases[0].sourceItem,before);
 assert.deepEqual(source,before);
 assert.equal(state.kegs.length,0);
 for(const key of ['submissionId','itemId','libraryId'])for(const whitespace of ['\n','\r','\t'])assert.throws(()=>purchaseSourceItem({...source,[key]:source[key as keyof typeof source]+whitespace+'extra'}),/供应商酒款来源无效/);
 for(const key of ['beerName','brewery','packageSpec','productVersion'])for(const control of ['\0','\u000b','\u001f','\u007f'])assert.throws(()=>purchaseSourceItem({...source,[key]:'合成'+control+'资料'}),/供应商酒款来源无效/);
 for(const invalid of [{libraryVersion:-1},{libraryVersion:1.5},{libraryVersion:'1'},{beerName:' \n\t '},{packageSpec:null},{packageSpec:'a'.repeat(501)},{unknown:'injected'}])assert.throws(()=>purchaseSourceItem({...source,...invalid}),/供应商酒款来源无效/);
});
test('optional receipt data remains unknown, physical totals keep the original formulas',()=>{
 const state=command(initial('owner',now),'receive',{beerId:'fixed-normal',count:1,liters:20},actor,now).state;
 assert.equal(state.kegs[0].produced,'');assert.equal(state.kegs[0].expires,'');assert.equal(state.kegs[0].arrived,'');assert.equal(state.kegs[0].purchasePrice,'');assert.equal(isAvailableReserve(state.kegs[0],'2026-10-18'),true);
 const values=catalogValues({id:'beer:fixed-normal',version:0,beerId:'fixed-normal',values:Array(30).fill('')},state,[],[]);assert.equal(values[28],'1');assert.equal(values[29],'1');
});
test('direct intake and purchase entry preserve empty, partial and complete optional fields, including a known zero price',()=>{
 const examples=[
  {produced:'',expires:'',arrived:'',purchasePrice:''},
  {produced:'2026-09-01',expires:'',arrived:'',purchasePrice:'0'},
  {produced:'2026-09-01',expires:'2026-11-01',arrived:'2026-10-17',purchasePrice:'123.45'}
 ];
 for(const fields of examples){
  const direct=command(initial('owner',now),'receive',{beerId:'fixed-normal',count:1,liters:20,...fields},actor,now).state;
  const created=command(initial('owner',now),'purchaseCreate',{...draft,...fields},actor,now).state;
  for(const [key,value] of Object.entries(fields)){assert.equal(direct.kegs[0][key as keyof typeof fields],value);assert.equal(created.purchases[0][key as keyof typeof fields],value);}
  assert.equal(created.kegs.length,0,'an order never creates physical inventory');
  assert.equal(direct.beers.length,4,'intake retains the existing shared beer IDs');
 }
});
test('allowed edits can clear optional dates and cost while receipt batches retain their own dates',()=>{
 const fields={produced:'2026-09-01',expires:'2026-11-01',arrived:'2026-10-17',purchasePrice:'100.00'};
 let state=command(initial('owner',now),'purchaseCreate',{...draft,...fields},actor,now).state;
 const id=state.purchases[0].id;
 const cleared=command(state,'purchaseUpdate',{...draft,purchaseId:id,produced:'',expires:'',arrived:'',purchasePrice:''},actor,now).state.purchases[0];
 assert.deepEqual([cleared.produced,cleared.expires,cleared.arrived,cleared.purchasePrice],['','','','']);
 state=command(state,'purchaseReceive',{purchaseId:id,count:1,confirmed:true,produced:'',expires:'',arrived:''},actor,now).state;
 assert.deepEqual([state.kegs[0].produced,state.kegs[0].expires,state.kegs[0].arrived],['','','']);
 assert.equal(state.kegs[0].purchasePrice,'100.00');
 for(const [key,value] of Object.entries(fields))assert.equal(state.purchases[0][key as keyof typeof fields],value,'receipt does not rewrite order inputs');
 assert.throws(()=>command(state,'purchaseUpdate',{...draft,purchaseId:id,produced:'',expires:'',arrived:'',purchasePrice:''},actor,now),/部分收货/);
 const ready=command(initial('owner',now),'receive',{beerId:'fixed-normal',count:1,liters:20,produced:fields.produced,expires:fields.expires,slot:'A1'},actor,now).state;
 const emptyDates=command(ready,'kegEdit',{kegId:ready.kegs[0].id,produced:'',expires:'',reason:'合成批次资料重新核对'},actor,now).state;
 assert.equal(emptyDates.kegs[0].expires,'');assert.equal(isAvailableReserve(emptyDates.kegs[0],'2026-10-18'),true);
 assert.doesNotThrow(()=>command(emptyDates,'mount',{kegId:emptyDates.kegs[0].id,tap:1,scannedCode:emptyDates.kegs[0].id,connectionConfirmed:true},actor,now));
 const active=command(ready,'mount',{kegId:ready.kegs[0].id,tap:1,scannedCode:ready.kegs[0].id,connectionConfirmed:true},actor,now).state;
 const corrected=command(active,'kegEdit',{kegId:active.kegs[0].id,produced:'',expires:'',reason:'合成清空效期'},actor,now).state;assert.equal(corrected.kegs[0].expires,'');assert.equal(corrected.sessions.length,active.sessions.length);assert.match(corrected.events.at(-1)!.reason,/合成清空效期/);
 assert.throws(()=>command(active,'kegEdit',{kegId:active.kegs[0].id,produced:'',expires:'2026-10-17',reason:'合成过期效期'},actor,now),/已过期/);
});
test('invalid optional values identify the field and cannot change inventory or purchase state',()=>{
 const cases:[Record<string,string>,RegExp][]=[
  [{produced:'2026-02-30'},/生产日期/],[{expires:'2026-13-01'},/到期日期/],[{arrived:'2026-10-32'},/到货日期/],
  [{produced:'2026-10-17',arrived:'2026-10-16'},/生产日期不能晚于到货日期/],
  [{produced:'2026-10-17',expires:'2026-10-16'},/到期日期不能早于生产日期/],
  [{arrived:'2026-10-19'},/到货日期不能晚于今天/],
  [{arrived:'2026-10-17',expires:'2026-10-16'},/到期日期不能早于到货日期/],
  ...['-1','12.345','1e2','NaN'].map(price=>[{purchasePrice:price},/进货价/] as [Record<string,string>,RegExp])
 ];
 for(const [fields,error] of cases){
  const state=initial('owner',now),before=structuredClone(state);
  assert.throws(()=>command(state,'receive',{beerId:'fixed-normal',count:1,liters:20,...fields},actor,now),error);
  assert.throws(()=>command(state,'purchaseCreate',{...draft,...fields},actor,now),error);
  assert.deepEqual(state,before);
 }
});
test('purchase payment and logistics stay independent; confirmed receipt is idempotent across keys',()=>{
 let state=command(initial('owner',now),'purchaseCreate',draft,actor,now).state;const id=state.purchases[0].id;assert.equal(state.kegs.length,0);
 state=command(state,'purchasePayment',{purchaseId:id,paymentStatus:'paid'},actor,now).state;assert.equal(state.purchases[0].logistics,'reserved');
 state=command(state,'purchaseUpdate',{...draft,purchaseId:id,logistics:'transit'},actor,now).state;assert.equal(state.purchases[0].paymentStatus,'paid');assert.equal(state.kegs.length,0);
 assert.throws(()=>command(state,'purchaseReceive',{purchaseId:id},actor,now),/明确确认/);
 state=command(state,'purchaseReceive',{purchaseId:id,confirmed:true},actor,now).state;assert.equal(state.kegs.length,2);assert.equal(state.beers.length,4);assert.equal(state.purchases[0].paymentStatus,'paid');assert.equal(state.purchases[0].futures,true);
 const replay=command(state,'purchaseReceive',{purchaseId:id,confirmed:true},actor,now);assert.equal(replay.state.kegs.length,2);assert.deepEqual(replay.result.ids,state.purchases[0].receiptIds);validate(replay.state);
 assert.throws(()=>command(state,'purchaseUpdate',{...draft,purchaseId:id},actor,now),/已收货/);
 const corrupted=structuredClone(state);corrupted.purchases.push({...corrupted.purchases[0],id:'other'});assert.throws(()=>validate(corrupted),/收货酒桶/);
});
test('supplier overrides, partial payment, dates and granular permissions fail closed',()=>{
 assert.throws(()=>command(initial('owner',now),'purchaseCreate',{...draft,settlementTerms:'cash'},actor,now),/默认不同/);
 const custom=command(initial('owner',now),'purchaseCreate',{...draft,settlementTerms:'cash',settlementOverrideConfirmed:true},actor,now);assert.equal(custom.state.purchases[0].settlementTerms,'cash');
 assert.throws(()=>command(initial('owner',now),'purchaseCreate',{...draft,paidAmount:1},actor,now),/采购资料不接受付款字段/);
 assert.throws(()=>command(initial('owner',now),'receive',{beerId:'fixed-normal',count:1,liters:20,produced:'2026-02-30'},actor,now),/生产日期/);
 assert.throws(()=>command(initial('owner',now),'purchaseCreate',draft,{...actor,permissions:['purchase.view']},now),/权限/);
 assert(requiredCommandPermissions('purchaseReceive',{slot:'A1'},initial('owner')).includes('inventory.assign'));
 assert(requiredCommandPermissions('purchaseCreate',{paymentStatus:'paid'},initial('owner')).includes('purchase.pay'));
});
test('two partial deliveries append linked keg IDs, retain payment and original physical inventory formulas',()=>{
 let state=command(initial('owner',now),'purchaseCreate',{...draft,count:5,logistics:'transit'},actor,now).state;const id=state.purchases[0].id;
 state=command(state,'purchasePayment',{purchaseId:id,paymentStatus:'paid'},actor,now).state;
 const before=structuredClone(state),first=command(state,'purchaseReceive',{purchaseId:id,count:2,confirmed:true,batch:'合成首批',arrived:'2026-10-17'},actor,now);assert.deepEqual(state,before);
 state=first.state;assert.deepEqual(purchaseReceiptProgress(state.purchases[0]),{ordered:5,received:2,remaining:3});assert.deepEqual(first.result,{message:'本次2桶已收货入库；累计2/5桶，剩余3桶；付款状态独立保留',ids:['K-000001','K-000002'],purchaseId:id,actualCount:2,receivedCount:2,remainingCount:3});
 assert.equal(state.purchases[0].logistics,'transit');assert.equal(state.purchases[0].paymentStatus,'paid');assert(state.kegs.every(k=>k.purchaseId===id));assert.equal(state.beers.length,4);assert.equal(state.purchases[0].arrived,'');assert.equal(state.purchases[0].batch,'');assert.equal(state.kegs[0].arrived,'2026-10-17');assert.equal(state.kegs[0].batch,'合成首批');
 const catalog=catalogValues({id:'beer:fixed-normal',version:0,beerId:'fixed-normal',values:Array(30).fill('')},state,[],[]);assert.equal(catalog[28],'2');assert.equal(catalog[29],'2');
 const oldKegs=structuredClone(state.kegs),second=command(state,'purchaseReceive',{purchaseId:id,count:3,confirmed:true,batch:'合成次批',arrived:'2026-10-18'},actor,'2026-10-18T10:01:00.000Z');state=second.state;
 assert.deepEqual(second.result.ids,['K-000003','K-000004','K-000005']);assert.equal(second.result.actualCount,3);assert.equal(second.result.receivedCount,5);assert.equal(second.result.remainingCount,0);assert.equal(state.purchases[0].logistics,'arrived');assert.equal(state.purchases[0].paymentStatus,'paid');assert.deepEqual(state.kegs.slice(0,2),oldKegs);assert.deepEqual(purchaseReceiptProgress(state.purchases[0]),{ordered:5,received:5,remaining:0});validate(state);
});
test('partial receipt rejects invalid or excessive counts without changing the source; legacy omission receives only the remainder',()=>{
 let state=command(initial('owner',now),'purchaseCreate',{...draft,count:5},actor,now).state;const id=state.purchases[0].id;
 for(const count of [0,-1,1.5,'2',null,NaN,Infinity,6]){const before=structuredClone(state);assert.throws(()=>command(state,'purchaseReceive',{purchaseId:id,count,confirmed:true},actor,now),/本次实收/);assert.deepEqual(state,before);}
 state=command(state,'purchaseReceive',{purchaseId:id,count:2,confirmed:true},actor,now).state;assert.equal(state.purchases[0].logistics,'reserved');
 assert.throws(()=>command(state,'purchaseReceive',{purchaseId:id,count:4,confirmed:true},actor,now),/1–3/);assert.throws(()=>command(state,'purchaseReceive',{purchaseId:id,count:1},actor,now),/明确确认/);
 for(const change of [{count:1},{liters:20},{beerId:'fixed-chat'},{logistics:'transit'},{notes:'仅备注也保守阻断'}])assert.throws(()=>command(state,'purchaseUpdate',{...draft,count:5,purchaseId:id,...change},actor,now),/部分收货/);
 const remainder=command(state,'purchaseReceive',{purchaseId:id,confirmed:true},actor,now);assert.equal(remainder.result.actualCount,3);assert.equal(remainder.result.ids.length,3);assert.equal(remainder.state.kegs.length,5);
 const beforeComplete=structuredClone(remainder.state),replay=command(remainder.state,'purchaseReceive',{purchaseId:id,confirmed:true},actor,now);assert.equal(replay.result.actualCount,0);assert.equal(replay.result.receivedCount,5);assert.equal(replay.result.remainingCount,0);assert.deepEqual(replay.result.ids,remainder.state.purchases[0].receiptIds);assert.deepEqual(replay.state,beforeComplete);
});
test('partial receipt validation accepts old complete records and rejects progress, references or lifecycle disagreement',()=>{
 const created=command(initial('owner',now),'purchaseCreate',{...draft,count:5},actor,now).state,id=created.purchases[0].id,partial=command(created,'purchaseReceive',{purchaseId:id,count:2,confirmed:true},actor,now).state;validate(partial);
 for(const corrupt of [(s:typeof partial)=>{s.purchases[0].logistics='arrived';},(s:typeof partial)=>{s.purchases[0].receivedAt=null;},(s:typeof partial)=>{s.purchases[0].receiptIds.push(s.purchases[0].receiptIds[0]);},(s:typeof partial)=>{s.kegs[0].purchaseId='other';},(s:typeof partial)=>{s.kegs[0].liters=20;},(s:typeof partial)=>{s.purchases[0].count=1;}]){const state=structuredClone(partial);corrupt(state);assert.throws(()=>validate(state));}
 const completed=command(partial,'purchaseReceive',{purchaseId:id,confirmed:true},actor,now).state;assert.equal(Object.hasOwn(completed.purchases[0],'receivedCount'),false);const legacy=JSON.parse(JSON.stringify(completed));validate(legacy);assert.deepEqual(purchaseReceiptProgress(legacy.purchases[0]),{ordered:5,received:5,remaining:0});
 const empty=structuredClone(created);empty.purchases[0].receivedAt=now;assert.throws(()=>validate(empty),/收货状态/);
});

test('order search uses stable master names and order references while receipt, payment and logistics filters stay independent',()=>{
 let state=command(initial('owner',now),'purchaseCreate',{...draft,count:3,orderRef:{id:'synthetic-order',number:'采购云端-2026',lineId:'normal'}},actor,now).state;
 const id=state.purchases[0].id;
 state=command(state,'purchaseReceive',{purchaseId:id,count:1,confirmed:true},actor,now).state;
 state=command(state,'purchaseCreate',{...draft,beerId:'fixed-chat',supplierName:'合成乙供应商',logistics:'transit',purchasePrice:'0'},actor,now).state;
 const second=state.purchases[1].id;
 state=command(state,'purchasePayment',{purchaseId:second,paymentStatus:'paid'},actor,now).state;
 const find=(overrides={})=>filterPurchases(state.purchases,state.beers,{query:'',stage:'all',payment:'',logistics:'',...overrides}).map(item=>item.id);
 assert.deepEqual(find({query:'采购云端-2026'}),[id]);
 assert.deepEqual(find({query:state.beers.find(beer=>beer.id==='fixed-chat')!.name}),[second]);
 assert.deepEqual(find({query:'合成乙供应商',payment:'paid',logistics:'transit'}),[second]);
 assert.deepEqual(find({stage:'partial',payment:'unpaid',logistics:'reserved'}),[id]);
 assert.deepEqual(find({stage:'complete'}),[]);
 assert.deepEqual(find({query:'不存在的资料'}),[]);
 assert.deepEqual(find(),[id,second]);
 assert.deepEqual(state.purchases.map(item=>item.receiptIds.length),[1,0]);
});
