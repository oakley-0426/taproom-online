import assert from 'node:assert/strict';
import {assertScopedBoardInput,assertScopedBoardPlan,boardOverview} from '../lib/board-overview';
import {command,initial} from '../lib/domain';
import {builtInTemplates,requiredCommandPermissions,type Permission} from '../lib/permissions';
import type {SuccessionPlan} from '../lib/succession';

const day='2026-11-10', now=day+'T03:00:00.000Z', beerId='fixed-normal';
const owner={id:'owner',name:'店长'};
const staff={id:'staff',name:'店员',permissions:builtInTemplates.staff.permissions};
const manager={id:'manager',name:'店长',permissions:builtInTemplates.manager.permissions};
const readsOnly={...staff,permissions:['inventory.view','beer.view'] as Permission[]};
const received=command(initial(owner.id,now),'receive',{beerId,count:1,liters:20},owner,now).state;
const kegId=received.kegs[0].id, assign={kegId,slot:'A1'};
const scoped={source:'board',action:'save',revision:1,slotId:'A1',version:0,nextBeerId:beerId,expectedOn:'',liters:null,preparationDays:null,supply:null,confirmed:true};
const cancel={source:'board',action:'cancel',revision:1,slotId:'A1',version:1,confirmed:true};
const plan:SuccessionPlan={_id:'A1',id:'plan',slotId:'A1',version:1,nextBeerId:beerId,expectedOn:'',liters:null,preparationDays:null,supply:null,reviewReason:'',createdAt:now,createdBy:owner.id,updatedAt:now,updatedBy:owner.id,history:[],mutations:[]};

assert.deepEqual(requiredCommandPermissions('assign',assign,received,staff),['board.operate']);
assert.deepEqual(requiredCommandPermissions('assign',assign,received,manager),['inventory.assign']);
assert.deepEqual(requiredCommandPermissions('mount',{assignForBoard:true},received,staff),['tap.mount','board.operate']);
assert.deepEqual(requiredCommandPermissions('boardReserveMount',{assignForBoard:true,sessionId:'s'},received,staff),['tap.mount','tap.finish','board.operate']);
assert.deepEqual(requiredCommandPermissions('receive',{beerId,slot:'A1'},received,staff),['inventory.receive','inventory.assign']);
assert.deepEqual(requiredCommandPermissions('purchaseReceive',{slot:'A1'},received,staff),['purchase.view','purchase.receive','inventory.receive','inventory.assign']);
assert.equal(command(received,'assign',assign,staff,now).state.kegs[0].slot,'A1');
assert.equal(command(received,'mount',{kegId,tap:1,boardSlot:'A1',boardWaitingId:'',assignForBoard:true,connectionConfirmed:true,liveMount:true},staff,now).state.sessions[0].slot,'A1');
assert.throws(()=>command(received,'assign',assign,readsOnly,now),/权限/);
assert.throws(()=>command(received,'mount',{kegId,tap:1,boardSlot:'A1',boardWaitingId:'',assignForBoard:false,connectionConfirmed:true,liveMount:true},staff,now),/分配授权/);
const partial={...received,kegs:[{...received.kegs[0],status:'partial' as const,firstAt:now}]};
assert.throws(()=>command(partial,'assign',assign,staff,now),/余酒/);
assert.equal(command(partial,'assign',assign,manager,now).state.kegs[0].slot,'A1');

assert.doesNotThrow(()=>assertScopedBoardInput(scoped));
assert.doesNotThrow(()=>assertScopedBoardInput(cancel));
for(const payload of [{...scoped,source:undefined},{...scoped,expectedOn:day},{...scoped,liters:20},{...scoped,preparationDays:0},{...scoped,supply:{kind:'purchase',purchaseId:'p',unit:1}},{...scoped,ruleConfirmed:true},{...cancel,supply:{kind:'keg',kegId,adoptPartial:true,reason:'fake'}}]){
 assert.throws(()=>assertScopedBoardInput(payload),(error:any)=>error.status===403);
}
assert.doesNotThrow(()=>assertScopedBoardPlan(undefined));
assert.doesNotThrow(()=>assertScopedBoardPlan(plan));
const purchasePlan={...plan,supply:{kind:'purchase' as const,purchaseId:'p',unit:1}};
for(const value of [purchasePlan,{...plan,supply:{kind:'keg' as const,kegId,adoptPartial:true,reason:'confirmed'}},{...plan,expectedOn:day},{...plan,liters:20},{...plan,preparationDays:0}]){
 assert.throws(()=>assertScopedBoardPlan(value),(error:any)=>error.status===403);
}
assert.equal(boardOverview(received,[purchasePlan],[],day,{scopedPicks:true}).boards[0].live[0].pickBlocked,true);
assert.equal(boardOverview(received,[purchasePlan],[],day).boards[0].live[0].pickBlocked,undefined);
assert.equal(boardOverview(received,[plan],[],day,{scopedPicks:true}).boards[0].live[0].pickBlocked,undefined);
console.log('PASS staff board eligibility and permission isolation');
