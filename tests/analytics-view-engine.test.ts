import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initial} from '../lib/domain';
import {buildSystemAnalytics,analyticsFilter,type SystemManagementSnapshot,type AnalyticsPurchaseRow,type AnalyticsSources} from '../lib/system-analytics';
import {defaultAnalyticsWorkspace,type AnalyticsView,type AnalyticsWidget,type AnalyticsSource} from '../lib/analytics-workspace';
import {getSourceRows,filterRows,queryWidget,formatAnalyticsValue,getAnalyticsGroupIdentity} from '../lib/analytics-view-engine';

function fixture(){
 const sources:AnalyticsSources={suppliers:[{id:'s1',name:'同名供应商',status:'active'},{id:'s2',name:'同名供应商',status:'active'},{id:'s3',name:'未发生业务',status:'active'}],internalAccounts:[{id:'owner',name:'Owner',username:'owner',templateId:'owner',disabled:false,mustChangePassword:false,lastLoginAt:null}],supplierAccounts:[],submissions:[]};
 return buildSystemAnalytics(initial('owner'),7,sources,analyticsFilter('',''),new Date('2026-10-29T00:00:00Z'));
}
function purchase(id:string,amount:unknown,overrides:Partial<AnalyticsPurchaseRow>={}):AnalyticsPurchaseRow{return {id,orderNumber:'order-'+id,beerId:'b1',beerName:'酒款',supplierId:'s1',supplierName:'同名供应商',supplierNameSnapshot:'当时名称',orderedKegs:2,receivedKegs:1,outstandingKegs:1,liters:20,purchasePrice:amount===null?'':String(amount),knownAmount:amount as number|null,paymentStatus:'unpaid',logistics:'transit',createdAt:'2026-10-29T00:00:00Z',href:'/orders?purchaseId='+id,...overrides};}
function view(){return defaultAnalyticsWorkspace().views[0];}
function widget(source:AnalyticsSource,overrides:Partial<AnalyticsWidget>={}):AnalyticsWidget{return {id:'test-widget',type:'metric',title:'测试',source,aggregation:'count',valueField:null,groupBy:null,chartType:'bar',width:'medium',height:3,filters:[],...overrides};}

test('six catalog sources retain stable detached identities and permitted original links',()=>{
 const snapshot=fixture();snapshot.procurement.lines=[purchase('p1',0)];
 snapshot.inventory.liveKegs=[{id:'k1',beerId:'b1',beerName:'酒款',status:'ready',liters:20,slot:'A1',expires:'',arrived:'2026-10-29',firstAt:null}];
 const before=structuredClone(snapshot);
 assert.equal(getSourceRows(snapshot,'purchases')[0].id,'p1');assert.equal(getSourceRows(snapshot,'purchases')[0].href,'/orders?purchaseId=p1');
 assert.equal(getSourceRows(snapshot,'suppliers')[0].id,'s1');assert.equal(getSourceRows(snapshot,'inventory')[0].id,'k1');assert.equal(getSourceRows(snapshot,'accounts')[0].id,'owner');
 assert.equal(getSourceRows(snapshot,'submissions').length,0);assert.equal(getSourceRows(snapshot,'taps').length,20);assert.equal(getSourceRows(snapshot,'taps')[19].id,'tap-20');
 const rows=getSourceRows(snapshot,'purchases');rows[0].beerName='客户端编辑';assert.deepEqual(snapshot,before);
});

test('dataset and widget conditions combine with inclusive Shanghai date cohorts',()=>{
 const snapshot=fixture();snapshot.procurement.lines=[purchase('before',10,{createdAt:'2026-10-28T15:59:59Z'}),purchase('start',0,{createdAt:'2026-10-28T16:00:00Z'}),purchase('end',20,{createdAt:'2026-10-29T15:59:59Z',paymentStatus:'paid'}),purchase('after',30,{createdAt:'2026-10-29T16:00:00Z'})];
 const selected=view();selected.filters={from:'2026-10-29',to:'2026-10-29'};selected.datasets.purchases.filters=[{field:'supplierId',operator:'eq',value:'s1'},{field:'beerName',operator:'contains',value:'酒'}];
 const result=queryWidget(snapshot,selected,widget('purchases',{aggregation:'sum',valueField:'knownAmount',filters:[{field:'paymentStatus',operator:'neq',value:'paid'}]}));
 assert.equal(result.total,1);assert.equal(result.rows[0].id,'start');assert.equal(result.metric,0);assert.equal(result.missing,0);
 assert.equal(queryWidget(snapshot,selected,widget('accounts')).total,1);assert.equal(queryWidget(snapshot,selected,widget('taps')).total,20,'Current records do not disappear under a historical date range');
});

test('numeric comparisons and empty conditions preserve zero, false and unknown values',()=>{
 const snapshot=fixture();snapshot.procurement.lines=[purchase('zero',0),purchase('unknown',null),purchase('empty',''),purchase('invalid',Infinity),purchase('number',12.5)];
 const rows=getSourceRows(snapshot,'purchases');assert.equal(rows.find(row=>row.id==='empty')?.knownAmount,null);assert.equal(rows.find(row=>row.id==='invalid')?.knownAmount,null);
 assert.deepEqual(filterRows(rows,[{field:'knownAmount',operator:'empty',value:null}],'purchases').map(row=>row.id),['unknown','empty','invalid']);
 assert.deepEqual(filterRows(rows,[{field:'knownAmount',operator:'gte',value:0},{field:'knownAmount',operator:'lt',value:1}],'purchases').map(row=>row.id),['zero']);
 assert.deepEqual(filterRows(rows,[{field:'knownAmount',operator:'gt',value:0},{field:'knownAmount',operator:'lte',value:12.5}],'purchases').map(row=>row.id),['number']);
 assert.equal(filterRows(getSourceRows(snapshot,'accounts'),[{field:'disabled',operator:'eq',value:false},{field:'lastLoginAt',operator:'empty',value:null}],'accounts').length,1);
 assert.equal(filterRows(rows,[{field:'beerName',operator:'contains',value:''}],'purchases').length,5);assert.equal(filterRows(rows,[{field:'knownAmount',operator:'notEmpty',value:null}],'purchases').length,2);assert.equal(filterRows(rows,[{field:'knownAmount',operator:'gt',value:0.005}],'purchases').length,1);
 assert.equal(formatAnalyticsValue(false,'accounts','disabled'),'否');assert.equal(formatAnalyticsValue(0,'purchases','knownAmount'),'0.00');assert.equal(formatAnalyticsValue(null,'purchases','knownAmount'),'未填写');assert.equal(formatAnalyticsValue(0.005,'purchases','knownAmount'),'0.01');assert.equal(formatAnalyticsValue('__proto__','suppliers','status'),'__proto__');
});

test('all monetary aggregations use known cents, zero is valid and no known observations return null',()=>{
 const snapshot=fixture();snapshot.procurement.lines=[purchase('a',0.1),purchase('b',0.2),purchase('zero',0),purchase('missing',null),purchase('nan',NaN),purchase('bad','not-a-number')];
 const selected=view();
 for(const [aggregation,expected] of [['sum',0.3],['avg',0.1],['min',0],['max',0.2]] as const){const result=queryWidget(snapshot,selected,widget('purchases',{aggregation,valueField:'knownAmount'}));assert.equal(result.metric,expected);assert.equal(result.missing,3);assert.equal(result.total,6);}
 assert.equal(queryWidget(snapshot,selected,widget('purchases')).metric,6);
 assert.equal(queryWidget(snapshot,selected,widget('purchases',{aggregation:'sum',valueField:'knownAmount',filters:[{field:'knownAmount',operator:'empty',value:null}]})).metric,null);
 assert.equal(queryWidget(snapshot,selected,widget('purchases',{aggregation:'sum',valueField:'knownAmount',filters:[{field:'id',operator:'eq',value:'absent'}]})).metric,null);
 assert.equal(queryWidget(snapshot,selected,widget('purchases',{filters:[{field:'id',operator:'eq',value:'absent'}]})).metric,0);
});

test('sort keeps missing values last within each table group in both directions and retains all rows',()=>{
 const snapshot=fixture();snapshot.procurement.lines=[purchase('missing',null),purchase('high',20,{supplierId:'s2'}),purchase('zero',0),purchase('low',10)];const selected=view();selected.datasets.purchases.sort={field:'knownAmount',direction:'desc'};selected.datasets.purchases.groupBy='supplierId';
 const before=structuredClone(snapshot),result=queryWidget(snapshot,selected,widget('purchases',{type:'table',aggregation:'sum',valueField:'knownAmount'}));
 assert.deepEqual(result.rows.map(row=>row.id),['high','low','zero','missing']);assert.equal(result.groups.length,2);assert.equal(result.groups.reduce((total,group)=>total+group.count,0),4);assert.equal(result.groups.find(group=>group.key==='text:s1')?.value,10);assert.deepEqual(snapshot,before);
 selected.datasets.purchases.sort.direction='asc';assert.deepEqual(queryWidget(snapshot,selected,widget('purchases',{type:'table'})).rows.map(row=>row.id),['zero','low','missing','high']);
});

test('supplier cohorts are recomputed by stable ID including zero-activity masters and unknown costs',()=>{
 const snapshot=fixture();snapshot.procurement.lines=[purchase('old',900,{createdAt:'2026-10-28T15:59:59Z'}),purchase('current',0.3),purchase('different-id',null,{supplierId:'s2'})];
 snapshot.submissions.rows=[{id:'sub1',supplierId:'s1',supplierName:'同名供应商',supplierNameSnapshot:'旧名',status:'pending_review',createdAt:'2026-10-29T00:00:00Z',submittedAt:'2026-10-29T00:00:00Z',version:1,itemCount:1,documentCount:0,purchaseSourceIds:[],href:'/supplier-submissions?submission=sub1'}];
 const selected=view();selected.filters={from:'2026-10-29',to:'2026-10-29'};
 const result=queryWidget(snapshot,selected,widget('suppliers',{type:'table'}));assert.equal(result.total,3);
 const first=result.rows.find(row=>row.supplierId==='s1')!,second=result.rows.find(row=>row.supplierId==='s2')!,empty=result.rows.find(row=>row.supplierId==='s3')!;
 assert.equal(first.lines,1);assert.equal(first.knownAmount,0.3);assert.equal(first.pendingSubmissions,1);assert.equal(first.beerCount,1);assert.equal(second.lines,1);assert.equal(second.knownAmount,null);assert.equal(second.missingPriceLines,1);assert.equal(empty.lines,0);assert.equal(empty.knownAmount,0);assert.equal(empty.submissions,0);
 selected.datasets.suppliers.filters=[{field:'supplierId',operator:'eq',value:'s1'}];assert.equal(queryWidget(snapshot,selected,widget('suppliers',{aggregation:'sum',valueField:'knownAmount'})).metric,0.3);
});

test('charts group dates in Shanghai days and only limit chart groups, never full metrics or table rows',()=>{
 const snapshot=fixture();snapshot.procurement.lines=Array.from({length:25},(_,index)=>purchase('p'+index,index/100,{beerName:'酒款'+index,beerId:'b'+index,supplierId:'s'+index}));
 const result=queryWidget(snapshot,view(),widget('purchases',{type:'chart',groupBy:'beerName',aggregation:'sum',valueField:'knownAmount'}));assert.equal(result.groups.length,20);assert.equal(result.total,25);assert.equal(result.rows.length,25);assert.equal(result.metric,3);assert.equal(result.groups[0].value,0.24);
 snapshot.procurement.lines=[purchase('late',0,{createdAt:'2026-10-28T16:00:00Z'}),purchase('earlier',0,{createdAt:'2026-10-28T15:59:59Z'})];
 const dates=queryWidget(snapshot,view(),widget('purchases',{type:'chart',groupBy:'createdAt'}));assert.deepEqual(dates.groups.map(group=>group.label),['2026-10-28','2026-10-29']);assert.equal(formatAnalyticsValue('2026-10-28T16:00:00Z','purchases','createdAt'),'2026-10-29');
 assert.equal(formatAnalyticsValue('2026-02-30','inventory','expires'),'未填写');
});

test('invalid fields/aggregations and unsafe exact monetary sums fail explicitly without mutation',()=>{
 const snapshot=fixture();snapshot.procurement.lines=[purchase('a',45035996273704.96),purchase('b',45035996273704.96)];const before=structuredClone(snapshot);
 assert.throws(()=>queryWidget(snapshot,view(),widget('purchases',{aggregation:'sum',valueField:'knownAmount'})),/精确计算/);
 assert.throws(()=>queryWidget(snapshot,view(),widget('purchases',{aggregation:'sum',valueField:'beerName'})),/不能执行/);
 assert.throws(()=>filterRows([],[{field:'__proto__',operator:'eq',value:'x'}],'purchases'),/不属于/);
 assert.throws(()=>filterRows([],[{field:'beerName',operator:'gt',value:'x'}],'purchases'),/不适用/);
 assert.deepEqual(snapshot,before);
});


test('table grouping makes interleaved groups contiguous while preserving per-group sort and other widget rows',()=>{
 const snapshot=fixture();snapshot.procurement.lines=[purchase('s1-high',40),purchase('s2-high',30,{supplierId:'s2'}),purchase('s1-low',20),purchase('s2-low',10,{supplierId:'s2'})];
 const selected=view();selected.datasets.purchases.sort={field:'knownAmount',direction:'desc'};selected.datasets.purchases.groupBy='supplierId';
 const before=structuredClone(snapshot),table=queryWidget(snapshot,selected,widget('purchases',{type:'table',aggregation:'sum',valueField:'knownAmount'}));
 assert.deepEqual(table.rows.map(row=>row.id),['s1-high','s1-low','s2-high','s2-low']);assert.deepEqual(table.groups.map(group=>group.key),['text:s1','text:s2']);assert.deepEqual(table.groups.map(group=>group.value),[60,40]);assert.equal(table.metric,100);assert.equal(table.total,4);
 for(const type of ['metric','chart'] as const)assert.deepEqual(queryWidget(snapshot,selected,widget('purchases',{type,groupBy:type==='chart'?'supplierId':null})).rows.map(row=>row.id),['s1-high','s2-high','s1-low','s2-low']);
 assert.deepEqual(snapshot,before);
});


test('current master names group by stable references across sources instead of merging equal display names',()=>{
 const snapshot=fixture();snapshot.procurement.lines=[purchase('p1',1,{beerId:'b1'}),purchase('p2',2,{supplierId:'s2',beerId:'b2'}),purchase('p3',3,{beerId:'b1'})];
 snapshot.inventory.liveKegs=['b1','b2'].map((beerId,index)=>({id:'k'+index,beerId,beerName:'酒款',status:'ready',liters:20,slot:'',expires:'',arrived:'',firstAt:null}));
 snapshot.accounts.internal.rows.push({...snapshot.accounts.internal.rows[0],id:'worker',username:'worker'});
 const selected=view(),chart=queryWidget(snapshot,selected,widget('purchases',{type:'chart',groupBy:'supplierName',aggregation:'sum',valueField:'knownAmount'}));
 assert.equal(chart.groups.length,2);assert.deepEqual(chart.groups.map(group=>group.key).sort(),['reference:supplierId:s1','reference:supplierId:s2']);assert.equal(new Set(chart.groups.map(group=>group.label)).size,2);assert(chart.groups.every(group=>group.label.startsWith('同名供应商（编号 ')));assert.equal(chart.metric,6);
 selected.datasets.purchases.sort={field:'knownAmount',direction:'desc'};selected.datasets.purchases.groupBy='supplierName';const table=queryWidget(snapshot,selected,widget('purchases',{type:'table'}));
 assert.deepEqual(table.rows.map(row=>row.id),['p3','p1','p2']);assert.deepEqual(table.rows.map(row=>getAnalyticsGroupIdentity(row,'purchases','supplierName')),['reference:supplierId:s1','reference:supplierId:s1','reference:supplierId:s2']);
 for(const source of ['purchases','inventory'] as const){const grouped=queryWidget(snapshot,selected,widget(source,{type:'chart',groupBy:'beerName'}));assert.equal(grouped.groups.length,2);assert.deepEqual(grouped.groups.map(group=>group.key).sort(),['reference:beerId:b1','reference:beerId:b2']);assert.equal(new Set(grouped.groups.map(group=>group.label)).size,2);}
 const suppliers=queryWidget(snapshot,selected,widget('suppliers',{type:'chart',groupBy:'supplierName'}));assert.equal(suppliers.groups.length,3);assert.equal(suppliers.groups.find(group=>group.key==='reference:supplierId:s3')?.label,'未发生业务');
 const accounts=queryWidget(snapshot,selected,widget('accounts',{type:'chart',groupBy:'name'}));assert.equal(accounts.groups.length,2);assert.equal(new Set(accounts.groups.map(group=>group.label)).size,2);assert(accounts.groups.every(group=>group.key.startsWith('reference:id:')));
});

test('unbound taps remain one idle value group and historical names keep immutable text grouping',()=>{
 const snapshot=fixture(),idle=queryWidget(snapshot,view(),widget('taps',{type:'chart',groupBy:'beerName'}));assert.equal(idle.groups.length,1);assert.deepEqual(idle.groups[0],{key:'text:空闲',label:'空闲',value:20,count:20});
 snapshot.procurement.lines=[purchase('p1',1),purchase('p2',2,{supplierId:'s2'})];
 const history=queryWidget(snapshot,view(),widget('purchases',{type:'chart',groupBy:'supplierNameSnapshot'}));assert.deepEqual(history.groups,[{key:'text:当时名称',label:'当时名称',value:2,count:2}]);
 const current=queryWidget(snapshot,view(),widget('purchases',{type:'chart',groupBy:'supplierName'}));assert.equal(current.groups.length,2);
 const raw=getSourceRows(snapshot,'purchases');assert.equal(getAnalyticsGroupIdentity(raw[0],'purchases','supplierNameSnapshot'),'text:当时名称');
 assert.equal(getAnalyticsGroupIdentity({...raw[0],beerName:null},'purchases','beerName'),'reference:beerId:b1','A missing display value does not discard an existing root reference');
});

test('identifier suffixes appear only for name collisions and expand until same-tail references are distinguishable',()=>{
 const snapshot=fixture();snapshot.procurement.lines=[purchase('a',1,{supplierId:'alpha-shared999'}),purchase('b',1,{supplierId:'beta-shared999'}),purchase('unique',1,{supplierId:'unique',supplierName:'唯一名称'})];
 const grouped=queryWidget(snapshot,view(),widget('purchases',{type:'chart',groupBy:'supplierName'}));assert.equal(grouped.groups.length,3);assert.equal(new Set(grouped.groups.map(group=>group.label)).size,3);
 assert.equal(grouped.groups.find(group=>group.key==='reference:supplierId:unique')?.label,'唯一名称');assert(grouped.groups.filter(group=>group.key!=='reference:supplierId:unique').every(group=>group.label.includes('（编号 ')));
});

test('the same saved configuration resolves fresh root names and prices for every source without persisting data copies',()=>{
 const state=initial('owner'),beerId=state.beers[0].id,at='2026-10-29T00:00:00Z';state.beers[0].name='根酒款原名';
 state.purchases=[{id:'root-purchase',beerId,supplierId:'root-supplier',supplierName:'不可变采购快照',supplierVersion:1,defaultSettlementTerms:'',settlementTerms:'',paymentStatus:'unpaid',logistics:'transit',futures:false,liters:20,count:2,purchasePrice:'1.10',produced:'',expires:'',arrived:'',batch:'',notes:'',receiptIds:[],createdAt:at,createdBy:'owner',updatedAt:at,receivedAt:null}];
 state.kegs=[{id:'root-keg',beerId,status:'active',liters:20,slot:'A1',produced:'',expires:'',arrived:'',firstAt:at,remaining:'',batch:''}];state.sessions=[{id:'root-binding',kegId:'root-keg',tap:1,slot:'A1',start:at,end:null,paused:false}];
 const sources:AnalyticsSources={suppliers:[{id:'root-supplier',name:'根供应商原名',status:'active'}],internalAccounts:[{id:'owner',name:'根姓名原名',username:'owner',templateId:'owner',disabled:false,mustChangePassword:false,lastLoginAt:null}],supplierAccounts:[],submissions:[{id:'root-submission',supplierId:'root-supplier',supplierNameSnapshot:'不可变提交快照',status:'pending_review',createdAt:at,version:1,itemCount:1,documentCount:0,purchaseSourceIds:[]}]};
 const config=view();config.datasets.purchases.groupBy='supplierName';config.datasets.suppliers.groupBy='supplierName';config.datasets.submissions.groupBy='supplierName';config.datasets.inventory.groupBy='beerName';config.datasets.accounts.groupBy='name';config.datasets.taps.groupBy='beerName';
 config.widgets=[widget('purchases',{aggregation:'sum',valueField:'knownAmount'}),widget('purchases',{type:'chart',groupBy:'beerName',aggregation:'sum',valueField:'knownAmount'}),...(['purchases','suppliers','submissions','inventory','accounts','taps'] as const).map(source=>widget(source,{type:'table'}))].map((item,index)=>({...item,id:'root-widget-'+index}));
 const saved=structuredClone(config),original=buildSystemAnalytics(state,1,sources,analyticsFilter('','')),beforeOriginal=structuredClone(original);
 const changed=structuredClone({state,sources});changed.state.beers[0].name='根酒款更新名';changed.sources.suppliers[0].name='根供应商更新名';changed.sources.internalAccounts[0].name='根姓名更新名';changed.state.purchases[0].purchasePrice='9.75';
 const updated=buildSystemAnalytics(changed.state,2,changed.sources,analyticsFilter('','')),beforeUpdated=structuredClone(updated),oldResults=config.widgets.map(item=>queryWidget(original,config,item)),newResults=config.widgets.map(item=>queryWidget(updated,config,item));
 assert.equal(oldResults[0].metric,2.2);assert.equal(newResults[0].metric,19.5);assert.equal(oldResults[1].groups[0].key,newResults[1].groups[0].key);assert.equal(newResults[1].groups[0].label,'根酒款更新名');
 for(const [index,source] of (['purchases','suppliers','submissions','inventory','accounts','taps'] as const).entries()){
  const result=newResults[index+2];if(['purchases','suppliers','submissions'].includes(source))assert.equal(result.rows[0].supplierName,'根供应商更新名');
  if(source==='inventory'||source==='purchases')assert.equal(result.rows[0].beerName,'根酒款更新名');
  if(source==='accounts')assert.equal(result.rows[0].name,'根姓名更新名');if(source==='taps')assert.equal(result.rows.find(row=>row.kegId==='root-keg')?.beerName,'根酒款更新名');
 }
 assert.equal(newResults[2].rows[0].purchasePrice,'9.75');assert.equal(newResults[2].rows[0].supplierNameSnapshot,'不可变采购快照');assert.equal(newResults[4].rows[0].supplierNameSnapshot,'不可变提交快照');assert.equal(newResults[3].rows[0].knownAmount,19.5);
 assert.deepEqual(config,saved);assert(!JSON.stringify(config).includes('根酒款更新名'));assert(!JSON.stringify(config).includes('9.75'));assert.deepEqual(original,beforeOriginal);assert.deepEqual(updated,beforeUpdated);
});
