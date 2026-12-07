import assert from 'node:assert/strict';
import {command,initial,validate} from '../lib/domain';
import {visibleStore} from '../lib/visibility';
import {allPermissions} from '../lib/permissions';
import {physicalStockCount} from '../lib/inventory-display';
import {canManageSource,canAdjustSource,correctableReceipt,protectedBoardKegs} from '../lib/source-data';

const manager={id:'mgr',name:'管理人员',templateId:'manager',permissions:allPermissions};
const employee={...manager,templateId:'staff'};
const now='2026-12-07T08:00:00.000Z',state=initial('owner',now),beerId=state.beers[0].id;
const add={mode:'add',expectedCount:0,beerId,count:2,liters:20,reason:'现场核对漏记两桶',confirmed:true};
const adjust=(payload:object,actor=manager)=>command(state,'sourceAdjust',payload,actor,now);
assert.equal(canManageSource(employee),false);
assert.equal(canManageSource({...employee,isDeveloper:true}),true);
assert.equal(canManageSource({...employee,isOwner:true,templateId:'owner'}),true);
assert.equal(canManageSource({...employee,isOwner:true,templateId:'legacy-owner'}),false);
assert.equal(canManageSource({...manager,mustChangePassword:true}),false);
assert.equal(canAdjustSource({...manager,permissions:allPermissions.filter(p=>p!=='history.write')},false),false);
assert.throws(()=>adjust(add,employee),/无权/);
for(const change of [{confirmed:false},{count:1.5},{count:true},{count:'1'},{liters:true},{liters:'20'},{liters:0.005},{liters:20.111},{liters:Infinity},{liters:1000.01},{count:0},{count:101},{reason:' '},{expectedCount:1},{beerId:'unknown'},{liters:-1}]){
 assert.throws(()=>adjust({...add,...change}));
}
const added=adjust(add);
assert.equal(physicalStockCount(state.kegs),0);
assert.equal(physicalStockCount(added.state.kegs),2);
assert.equal(added.result.ids.length,2);
assert.deepEqual(added.state.events.at(-1)?.sourceAdjustment,{mode:'add',before:0,after:2});
const keg=added.state.kegs[0],voidInput={mode:'void',beerId,kegId:keg.id,confirmed:true,expectedCount:2,reason:'重复录入'};
const none=protectedBoardKegs(added.state,'2026-12-07');
assert(correctableReceipt(added.state,keg,none));
for(const patch of [{purchaseId:'order'},{openingInventory:true},{slot:'A1'},{firstAt:now},{status:'active' as const},{status:'hold' as const}]){
 assert(!correctableReceipt(added.state,{...keg,...patch},none));
}
const assigned=structuredClone(added.state);assigned.kegs[0].slot='A1';
assert.throws(()=>command(assigned,'sourceAdjust',voidInput,manager,now),/未分配/);
const onTap=command(assigned,'mount',{kegId:keg.id,connectionConfirmed:true},manager,now).state;
const backup=onTap.kegs[1];
const protectedIds=protectedBoardKegs(onTap,'2026-12-07');
assert(protectedIds.has(backup.id));
assert(!correctableReceipt(onTap,backup,protectedIds));
assert.throws(()=>command(onTap,'sourceAdjust',{...voidInput,kegId:backup.id},manager,now),/备桶/);
const changed=command(added.state,'sourceAdjust',voidInput,manager,now);
assert.equal(physicalStockCount(changed.state.kegs),1);
assert.equal(changed.state.kegs.length,2);
assert.equal(changed.state.kegs[0].status,'voided');
assert.equal(changed.state.kegs[0].id,keg.id);
assert.equal(changed.state.events.at(-1)?.reason,voidInput.reason);
assert.deepEqual(changed.state.events.at(-1)?.sourceAdjustment,{mode:'void',before:2,after:1});
assert.throws(()=>command(changed.state,'sourceAdjust',{...voidInput,expectedCount:1},manager,now));
assert.equal(changed.state.nextKeg,3);
validate(changed.state);
const edited=command(added.state,'beerProfileUpdate',{beerId,brewery:'核对后的酒厂'},manager,now).state;
assert.deepEqual(edited.events.at(-1)?.sourceChanges,[{field:'酒厂',before:state.beers[0].brewery,after:'核对后的酒厂'}]);
assert.equal(visibleStore(edited,employee).events.at(-1)?.sourceChanges,undefined);
assert.equal(visibleStore(edited,{...employee,isOwner:true,templateId:'legacy-owner'} as typeof manager).events.at(-1)?.sourceChanges,undefined);
assert.equal(visibleStore(edited,manager).events.at(-1)?.sourceChanges[0]?.after,'核对后的酒厂');
assert.equal(physicalStockCount(edited.kegs),2);
console.log('PASS source inventory role, adjustments, linked/assigned protection, ledger and retained identities');
