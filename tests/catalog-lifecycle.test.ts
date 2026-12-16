import assert from 'node:assert/strict';
import {initial,command,type Beer} from '../lib/domain';
import {catalogValues,catalogCupId,catalogBeer,type CatalogRow} from '../lib/catalog';
import {buildSystemAnalytics,analyticsFilter} from '../lib/system-analytics';
import {catalogLifecycleSources} from '../lib/catalog-lifecycle';
import {lifecycleBeerVersion,lifecyclePurchaseVersion,lifecyclePricing} from '../lib/lifecycle';
import type {LifecyclePlan} from '../lib/lifecycle-types';
import {validStoreRefreshNotice,publishStoreRefresh,subscribeStoreRefresh,type StoreRefreshNotice} from '../lib/store-refresh';
const now='2026-10-23T00:00:00Z',actor={id:'admin',name:'合成管理员'};
let state=initial('admin',now);state.beers[0].catalog={'2':'当前主档介绍','10':'世涛杯','11':'88'};
const suppliers=[{_id:'supplier-a',name:'合成供货A',version:1},{_id:'supplier-b',name:'合成供货B',version:2}],cups=[{id:'cup-330',name:'世涛杯'},{id:'cup-400',name:'标准杯'}];
for(const [index,cost] of [[0,'1000'],[1,'1200']] as const)state=command(state,'purchaseCreate',{beerId:'fixed-normal',supplierId:suppliers[index]._id,supplierName:suppliers[index].name,supplierVersion:suppliers[index].version,defaultSettlementTerms:'',settlementTerms:'',logistics:'transit',count:2,liters:20,purchasePrice:cost},actor,now).state;
// Two orders of the same beer keep their own paid price. The worksheet and
// the supplier totals must not fall back to the shared beer's sale price.
const legacyOrders=structuredClone(state);
for(const [index,item] of legacyOrders.purchases.entries()){
 item.orderRef={id:'order-17387b4e-3df2-49e9-b570-5ba8525fe502',lineId:String(index+1),number:'合成测试'};
 item.booking={labelPrice:'1600',originalQuantity:item.count,orderDate:'2026-10-20',orderNote:'',originalArrival:'2026-11',expectedArrival:'2026-11',cancelled:0,settled:0,history:[]};
}
legacyOrders.purchases[0].purchasePrice='';
const amounts=buildSystemAnalytics(legacyOrders,1,{suppliers:[],internalAccounts:[],supplierAccounts:[],submissions:[]},analyticsFilter(null,null));
assert.deepEqual(catalogLifecycleSources(legacyOrders,[],cups,suppliers).map(line=>line.purchaseCost),['1600','1200']);
assert.deepEqual(amounts.procurement.lines.map(line=>[line.purchasePrice,line.knownAmount]),[['1600',3200],['1200',2400]]);
assert.equal(amounts.metrics.knownPurchaseAmount,5600);
assert.equal(legacyOrders.purchases[0].purchasePrice,'');
const plans:LifecyclePlan[]=state.purchases.map((purchase,index)=>({id:'plan-'+index,version:3,pricingVersion:1,purchaseId:purchase.id,beerId:purchase.beerId,purchaseVersion:lifecyclePurchaseVersion(purchase),supplierVersion:suppliers[index].version,purchaseSnapshot:structuredClone(purchase),pricing:lifecyclePricing(purchase,index?'C400':'C330','none'),cup:{pricingCupId:index?'C400':'C330',catalogCupId:cups[index].id,catalogCupName:cups[index].name},beerConfirmation:{beerId:purchase.beerId,snapshot:structuredClone(state.beers[0]),snapshotHash:lifecycleBeerVersion(state.beers[0]),confirmedAt:now,confirmedBy:actor.id},poster:{archiveId:'archive-'+index,exportVersion:index+1,templateId:String(index),beerSnapshotHash:lifecycleBeerVersion(state.beers[0]),pricingVersion:1,archivedAt:now,assets:{}} as LifecyclePlan['poster'],createdAt:now,createdBy:actor.id,updatedAt:now,updatedBy:actor.id}));
const before=structuredClone({state,plans}),sources=catalogLifecycleSources(state,plans,cups,suppliers);
assert.equal(sources.length,2);assert.deepEqual(sources.map(item=>[item.purchaseId,item.supplierId,item.cupId,item.poster?.archiveId]),[[state.purchases[0].id,'supplier-a','cup-330','archive-0'],[state.purchases[1].id,'supplier-b','cup-400','archive-1']]);
assert(sources.every(item=>item.poster?.current));assert.equal(state.beers[0].catalog?.['11'],'88');assert.deepEqual({state,plans},before);
state.beers[0].catalog!['2']='更新的共享介绍';const stale=catalogLifecycleSources(state,plans,cups,suppliers);assert(stale.every(item=>item.validity?.beerCurrent===false&&item.poster?.current===false));assert.deepEqual(stale.map(item=>item.cupId),['cup-330','cup-400']);
const ambiguous=catalogLifecycleSources(state,[...plans,{...plans[0],id:'duplicate-context'}],cups,suppliers);assert(ambiguous[0].issue);assert.equal(ambiguous[0].planId,undefined);assert.equal(ambiguous[1].planId,'plan-1');
const row:CatalogRow={id:'row',version:1,beerId:'fixed-normal',values:Array(30).fill('')};row.values[2]='旧资料行介绍';row.values[5]='旧行英文名';row.values[10]='标准杯';
const projected=catalogValues(row,state,suppliers,cups);assert.equal(projected[2],'更新的共享介绍');assert.equal(projected[5],'','An empty master must not revive stale worksheet copies');assert.equal(projected[10],'世涛杯');assert.equal(projected[11],'88');
const duplicateCups=[...cups,{id:'other-330',name:'世涛杯'}];assert.equal(catalogCupId(state.beers[0],row,cups),'cup-330');assert.equal(catalogCupId(state.beers[0],row,duplicateCups),'','Duplicate names never guess the first ID');assert.equal(catalogCupId(state.beers[0],{...row,cupId:'other-330'},duplicateCups),'other-330');
const local='/api/beer-images/00000000-0000-4000-8000-000000000001',imageValues=[...projected];imageValues[7]=local;
const details={brewery:'合成',style:'金色艾尔',origin:'中国',tags:[]};assert.equal(catalogBeer(Array(30).fill(''),details).imageUrl,undefined,'New empty images must not add image permissions');assert.equal(catalogBeer(imageValues,details,state.beers[0]).imageUrl,local);imageValues[7]='';assert.equal(catalogBeer(imageValues,details,{...state.beers[0],imageUrl:local} as Beer).imageUrl,'');
assert(validStoreRefreshNotice({scope:'lifecycle',id:'safe-change',at:1,revision:4,purchaseId:'purchase-a'}));
for(const notice of [{scope:'unknown',id:'x',at:1},{scope:'beer',id:'x',at:1,revision:-1},{scope:'beer',id:'x',at:1,password:'forbidden'},{scope:'beer',id:'x',at:1,values:['business facts']}])assert(!validStoreRefreshNotice(notice));
console.log('PASS: precise multi-order source/cup/poster linkage, master precedence, stale-plan disclosure, stable cup IDs, image propagation, and metadata-only refresh notices.');

// Exercise the actual same-window and storage-event bridge. Notices only
// invalidate authorized views; duplicate or malformed messages never become data.
const originalWindow=Object.getOwnPropertyDescriptor(globalThis,'window'),surface=new EventTarget(),writes:{key:string;value:string}[]=[],receivedNotices:StoreRefreshNotice[]=[];
Object.defineProperty(surface,'localStorage',{value:{setItem(key:string,value:string){writes.push({key,value});}}});
Object.defineProperty(globalThis,'window',{configurable:true,value:surface});
try{
 const unsubscribe=subscribeStoreRefresh(notice=>receivedNotices.push(notice));
 publishStoreRefresh({scope:'lifecycle',beerId:'fixed-normal',purchaseId:'synthetic-purchase',revision:12});
 assert.equal(receivedNotices.length,1);assert.equal(writes.length,1);assert.equal(receivedNotices[0].revision,12);
 const encoded=JSON.parse(writes[0].value);assert(validStoreRefreshNotice(encoded));assert.deepEqual(encoded,receivedNotices[0]);assert(!('values' in encoded));
 const deliverStorage=(key:string,newValue:string)=>{const event=new Event('storage');Object.defineProperties(event,{key:{value:key},newValue:{value:newValue}});surface.dispatchEvent(event);};
 deliverStorage(writes[0].key,writes[0].value);assert.equal(receivedNotices.length,1,'Duplicate notice IDs do not trigger a second reread');
 deliverStorage(writes[0].key,JSON.stringify({...encoded,id:'another-tab-completed',scope:'inventory',revision:13}));assert.equal(receivedNotices.length,2);assert.equal(receivedNotices[1].revision,13);
 deliverStorage(writes[0].key,'{bad json');deliverStorage('an-unrelated-channel',JSON.stringify({...encoded,id:'unrelated'}));deliverStorage(writes[0].key,JSON.stringify({...encoded,id:'untrusted-payload',values:['not allowed']}));assert.equal(receivedNotices.length,2);
 publishStoreRefresh({scope:'beer',revision:-1});assert.equal(writes.length,1,'Invalid metadata is never broadcast');
 unsubscribe();publishStoreRefresh({scope:'beer',revision:14});assert.equal(receivedNotices.length,2,'Unmounted views stop receiving notices');assert.equal(writes.length,2);
}finally{if(originalWindow)Object.defineProperty(globalThis,'window',originalWindow);else Reflect.deleteProperty(globalThis,'window');}
assert.doesNotThrow(()=>publishStoreRefresh({scope:'catalog'}));assert.doesNotThrow(()=>subscribeStoreRefresh(()=>{} )());
console.log('PASS: completed-change notices reach same-window and cross-tab listeners, deduplicate safely, reject unrelated payloads, and unsubscribe cleanly.');
