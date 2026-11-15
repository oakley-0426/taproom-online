import assert from 'node:assert/strict';
import type {Db,ClientSession} from 'mongodb';
import {initial,command,validate,type Store,type Keg,type Session} from '../lib/domain';
import {reconcileSuccession} from '../lib/succession-store';
import type {SuccessionPlan} from '../lib/succession';

const at='2026-11-15T11:00:00.000Z',day='2026-11-15',actor={id:'admin',name:'Synthetic owner'};
let receipt=command(initial('admin',at),'purchaseCreate',{beerId:'fixed-normal',supplierId:'synthetic',supplierName:'Synthetic',supplierVersion:1,defaultSettlementTerms:'',settlementTerms:'',logistics:'transit',liters:20,count:1,purchasePrice:'100'},actor,at).state;
receipt=command(receipt,'purchaseReceive',{purchaseId:receipt.purchases[0].id,confirmed:true,count:1,produced:day,expires:'2099-01-01',arrived:day},actor,at).state;
const large=initial('admin',at);
for(let index=0;index<2000;index++){
 const id='K-'+String(index+1).padStart(6,'0'),purchaseId='purchase-'+index;
 large.kegs.push({...receipt.kegs[0],id,purchaseId});
 large.purchases.push({...structuredClone(receipt.purchases[0]),id:purchaseId,receiptIds:[id]});
}
large.nextKeg=2001;
large.kegs.reverse(); // References must be resolved by identity, not array position.
const untouched=structuredClone(large);
validate(large);assert.deepEqual(large,untouched);
const duplicate=structuredClone(large);duplicate.kegs.push({...duplicate.kegs[0]});
assert.throws(()=>validate(duplicate),/酒桶编号缺失或重复/);
const wrongReceipt=structuredClone(large);wrongReceipt.purchases[0].receiptIds=[wrongReceipt.purchases[1].receiptIds[0]];
assert.throws(()=>validate(wrongReceipt),/采购收货酒桶缺失、重复或引用不一致/);
const missingReceipt=structuredClone(large);missingReceipt.purchases[0].receiptIds=['missing-keg'];
assert.throws(()=>validate(missingReceipt),/采购收货酒桶缺失、重复或引用不一致/);

function keg(id:string,beerId:string,status:Keg['status']='empty'):Keg{
 return {id,beerId,status,liters:20,slot:'A1',produced:day,expires:'2099-01-01',arrived:day,firstAt:at,remaining:'',batch:''};
}
function binding(id:string,kegId:string,end:string|null=at,slot='A1'):Session{
 return {id,kegId,slot,tap:1,start:'2026-11-15T10:00:00.000Z',end,paused:false};
}
function fixture(){
 const state=initial('admin',at);
 state.kegs=[keg('old-normal','fixed-normal'),keg('old-chat','fixed-chat'),keg('incoming','fixed-normal','active')];
 const oldSessions=[binding('normal-session','old-normal'),binding('chat-session','old-chat')];
 const incoming={...binding('new-session','incoming',null),start:at};
 state.sessions=[...structuredClone(oldSessions),incoming];
 state.events=[{id:'mount-event',type:'mount',kegId:'incoming',slot:'A1',summary:'Synthetic mount',actor:actor.name,actorId:actor.id,occurredAt:at,recordedAt:at,day,reason:''}];
 const plan:SuccessionPlan={_id:'A1',id:'plan',slotId:'A1',version:2,nextBeerId:'fixed-normal',expectedOn:'',liters:null,preparationDays:null,supply:null,reviewReason:'',createdAt:at,createdBy:actor.id,updatedAt:at,updatedBy:actor.id,history:[],mutations:[]};
 return {state,oldSessions,oldKegs:structuredClone(state.kegs),plan};
}
async function reconcile(input:ReturnType<typeof fixture>){
 const plans=[structuredClone(input.plan)],writes:SuccessionPlan[]=[];
 // No database connection: this isolates the history-selection behavior.
 const db={collection(name:string){assert.equal(name,'succession_plans');return {
  find(){return {async toArray(){return plans;}};},
  async replaceOne(_query:unknown,value:SuccessionPlan){writes.push(structuredClone(value));return {matchedCount:1};}
 };}} as unknown as Db;
 await reconcileSuccession(db,{} as ClientSession,input.state,input.oldSessions,input.oldKegs);
 return writes;
}
const tie=fixture();
assert.equal((await reconcile(tie))[0]?.history.at(-1)?.action,'mounted','equal start times use the last original session (a different beer)');
const reversedTie=fixture();reversedTie.oldSessions.reverse();reversedTie.state.sessions=[...structuredClone(reversedTie.oldSessions),reversedTie.state.sessions.at(-1)!];
assert.equal((await reconcile(reversedTie)).length,0,'equal start times retain a same-beer renewal plan when that session is last');
const temporary=fixture();temporary.oldSessions.push(binding('prior-incoming','incoming'));temporary.state.sessions.splice(2,0,structuredClone(temporary.oldSessions.at(-1)!));
assert.equal((await reconcile(temporary)).length,0,'temporarily removed and reconnected keg retains the next plan');
const supplement=fixture();supplement.oldSessions.push({...supplement.state.sessions.at(-1)!,slot:''});supplement.state.events[0].type='assign';
assert.equal((await reconcile(supplement))[0]?.history.at(-1)?.action,'mounted','assigning an unarranged active binding reconciles its plan');
const editedBackup=fixture();Object.assign(editedBackup.oldSessions[1],{successorKegId:'incoming',successorPlanVersion:1});editedBackup.state.sessions[1]=structuredClone(editedBackup.oldSessions[1]);
assert.equal((await reconcile(editedBackup)).length,0,'an edited next backup is preserved when the already promoted keg mounts');
const unchanged=fixture();unchanged.oldSessions=Array.from({length:6000},(_,index)=>binding('history-'+index,'old-normal'));unchanged.state.sessions=structuredClone(unchanged.oldSessions);unchanged.state.events=[];
assert.equal((await reconcile(unchanged)).length,0,'unrelated saves do not replay historical bindings');
console.log('PASS store validation and succession history: 2000 purchase references, immutable validation, duplicate/missing/mismatched references, equal-time ordering, temporary reconnection, assignment, edited backup and 6000 unchanged bindings.');
