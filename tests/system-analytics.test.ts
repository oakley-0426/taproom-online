import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initial,type Keg} from '../lib/domain';
import type {Purchase} from '../lib/procurement';
import {getSourceRows,formatAnalyticsValue,filterRows} from '../lib/analytics-view-engine';
import {analyticsFilter,buildSystemAnalytics,purchasePriceCents,shanghaiDay,type AnalyticsSources} from '../lib/system-analytics';

test('money accepts a recorded zero, rejects ambiguous/invalid prices and uses exact cents',()=>{
 for(const [value,expected] of [['0',0],['0.00',0],['0.01',1],['12.34',1234],['99999999.99',9999999999]] as const)assert.equal(purchasePriceCents(value),expected);
 for(const value of ['',null,undefined,0,'-1','1.001','1e2','Infinity',' 20','¥20','100000000'])assert.equal(purchasePriceCents(value),null);
});
test('Shanghai inclusive date boundaries reject invalid dates and reversed ranges',()=>{
 assert.equal(shanghaiDay('2026-10-28T15:59:59.999Z'),'2026-10-28');assert.equal(shanghaiDay('2026-10-28T16:00:00.000Z'),'2026-10-29');
 assert.deepEqual(analyticsFilter(null,''),{from:'',to:''});
 for(const [from,to] of [['2026-02-30',''],['2026-10-30','2026-10-29'],['not-a-date',''],['','2026-1-1']])assert.throws(()=>analyticsFilter(from,to));
});
test('a monetary aggregate that cannot be represented exactly is rejected',()=>{
 const state=initial('owner');
 state.purchases=Array.from({length:10000},(_,index)=>({id:'large-'+index,beerId:state.beers[0].id,supplierId:'s1',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'',settlementTerms:'',paymentStatus:'unpaid',logistics:'reserved',futures:false,liters:20,count:100,purchasePrice:'99999999.99',produced:'',expires:'',arrived:'',batch:'',notes:'',receiptIds:[],createdAt:'2026-10-29T00:00:00Z',createdBy:'owner',updatedAt:'2026-10-29T00:00:00Z',receivedAt:null}));
 assert.throws(()=>buildSystemAnalytics(state,1,{suppliers:[],internalAccounts:[],supplierAccounts:[],submissions:[]},analyticsFilter(null,null)),/精确计算/);
});
test('linked cohorts preserve snapshots, paused tap occupancy and unknown costs without mutating data',()=>{
 const state=initial('owner'),beer=state.beers[0],other=state.beers[1];
 const purchase=(id:string,price:string,createdAt:string,receiptIds:string[]=[]):Purchase=>({id,beerId:beer.id,supplierId:'s1',supplierName:'旧名称',supplierVersion:1,defaultSettlementTerms:'',settlementTerms:'',paymentStatus:'unpaid',logistics:'transit',futures:false,liters:20,count:3,purchasePrice:price,produced:'',expires:'',arrived:'',batch:'',notes:'',receiptIds,createdAt,createdBy:'owner',updatedAt:createdAt,receivedAt:receiptIds.length?createdAt:null});
 state.purchases=[purchase('p1','0.10','2026-10-28T16:00:00Z',['k1']),purchase('p2','','2026-10-29T15:59:59Z'),purchase('p3','0','2026-10-29T02:00:00Z'),purchase('old','900','2026-10-28T15:59:59Z'),purchase('tomorrow','900','2026-10-29T16:00:00Z')];
 const keg=(id:string,beerId:string,status:Keg['status']):Keg=>({id,beerId,status,liters:20,slot:'',produced:'',expires:'',arrived:'',firstAt:null,remaining:'',batch:''});
 state.kegs=[keg('k1',beer.id,'active'),keg('k2',other.id,'partial'),keg('k3',other.id,'hold'),keg('k4',other.id,'ready'),keg('k5',other.id,'empty')];
 state.sessions=[{id:'bind',kegId:'k1',tap:8,slot:'A1',start:'2026-10-01T00:00:00Z',end:null,paused:true}];
 const sources:AnalyticsSources={suppliers:[{id:'s1',name:'现名称',status:'active'},{id:'s2',name:'未开通',status:'active'},{id:'s3',name:'暂停合作',status:'inactive'}],internalAccounts:[{id:'owner',name:'Owner',username:'owner',templateId:'owner',disabled:false,mustChangePassword:false,lastLoginAt:null},{id:'disabled',name:'Disabled',username:'disabled',templateId:'staff',disabled:true,mustChangePassword:true,lastLoginAt:null}],supplierAccounts:[{supplierId:'s1',disabled:false,mustChangePassword:true},{supplierId:'s3',disabled:false,mustChangePassword:false}],submissions:[{id:'sub1',supplierId:'s1',supplierNameSnapshot:'提报时名称',status:'pending_review',createdAt:'2026-10-28T16:00:00Z',version:1,itemCount:2,documentCount:1,purchaseSourceIds:[]},{id:'sub2',supplierId:'s1',supplierNameSnapshot:'提报时名称',status:'accepted',createdAt:'2026-10-29T15:59:59Z',version:2,itemCount:1,documentCount:0,purchaseSourceIds:['a'.repeat(64)]},{id:'old',supplierId:'s1',supplierNameSnapshot:'旧名',status:'rejected',createdAt:'2026-10-28T15:59:59Z',version:2,itemCount:1,documentCount:0,purchaseSourceIds:[]}]};
 const before=structuredClone({state,sources}),view=buildSystemAnalytics(state,12,sources,analyticsFilter('2026-10-29','2026-10-29'),new Date('2026-10-29T09:00:00Z'));
 assert.equal(view.revision,12);assert.equal(view.metrics.orderedKegs,9);assert.equal(view.metrics.receivedKegs,1);assert.equal(view.metrics.outstandingKegs,8);assert.equal(view.metrics.knownPurchaseAmount,0.3);assert.equal(view.metrics.missingPriceLines,1);
 assert.equal(view.procurement.lines.find(row=>row.id==='p3')?.knownAmount,0);assert.equal(view.procurement.lines.find(row=>row.id==='p2')?.knownAmount,null);
 assert.equal(view.procurement.lines[0].supplierName,'现名称');assert.equal(view.procurement.lines[0].supplierNameSnapshot,'旧名称');assert.equal(view.procurement.lines[0].beerName,beer.name);
 assert.equal(view.metrics.physicalKegs,4);assert.equal(view.metrics.occupiedTaps,1);assert.equal(view.metrics.pausedTaps,1);assert.equal(view.inventory.taps.length,20);assert.equal(view.inventory.taps[7].paused,true);assert.equal(view.inventory.taps[7].kegId,'k1');assert.equal(view.inventory.taps[0].kegId,null);assert.equal(view.inventory.byStatus.find(row=>row.key==='empty')?.count,1);
 assert.equal(view.submissions.rows.length,2);assert.equal(view.submissions.rows[0].supplierNameSnapshot,'提报时名称');assert.deepEqual(view.submissions.trend,[{day:'2026-10-29',count:2}]);assert.equal(view.metrics.pendingSubmissions,1);
 assert.deepEqual(view.accounts.suppliers,{total:2,enabled:1,disabled:0,blockedByMaster:1,mustChangePassword:1,unopened:1});assert.equal(view.accounts.internal.disabled,1);
 assert.equal(view.procurement.bySupplier.find(row=>row.supplierId==='s1')?.outstandingKegs,8);assert.equal(view.procurement.bySupplier.find(row=>row.supplierId==='s1')?.submissions,2);
 assert.deepEqual({state,sources},before,'Read model must not alter canonical records');
});

test('analytics keeps unnumbered bindings visible without exposing mutable capacity keys',()=>{
 const state=initial('owner');
 const sources:AnalyticsSources={suppliers:[],supplierAccounts:[],internalAccounts:[],submissions:[]};
 const snapshot=()=>buildSystemAnalytics(state,1,sources,analyticsFilter('',''));
 for(const [index,tapSource] of (['automatic','automatic','specified',undefined] as const).entries()){
  const id='k'+index,slot='A'+(index+1),start='2026-10-01T00:00:00Z';
  state.kegs.push({id,beerId:state.beers[index].id,status:'active',liters:20,slot,produced:'',expires:'',arrived:'',firstAt:start,remaining:'',batch:''});
  state.sessions.push({id:'bind'+index,kegId:id,tap:index+1,tapSource,slot,start,end:null,paused:index===0});
 }
 const view=snapshot(),rows=getSourceRows(view,'taps');
 assert.equal(rows.length,20);
 assert.equal(view.metrics.occupiedTaps,4);
 assert.equal(view.metrics.pausedTaps,1);
 assert.deepEqual(view.inventory.taps.slice(0,5).map(row=>row.tap),[null,null,3,null,5]);
 assert.equal(formatAnalyticsValue(rows[0].tap,'taps','tap'),'未设置');
 assert.equal(new Set(rows.map(row=>row.id)).size,20);
 assert.equal(filterRows(rows,[{field:'tap',operator:'empty',value:null}],'taps').length,3);
 state.sessions[0].tap=8;
 const relocated=getSourceRows(snapshot(),'taps').find(row=>row.sessionId==='bind0');
 assert.deepEqual(relocated,rows[0]);
});
