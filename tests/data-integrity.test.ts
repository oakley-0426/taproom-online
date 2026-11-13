import assert from 'node:assert/strict';
import {command,initial,validate,type Store} from '../lib/domain';

// Synthetic snapshots only. These defects require damaged/internal state;
// normal commands already allocate IDs and check references before and after.
const now='2026-10-18T01:00:00.000Z',owner={id:'owner',name:'Synthetic owner'};
let state=command(initial(owner.id,now),'receive',{beerId:'fixed-normal',produced:'2026-10-01',arrived:'2026-10-18',expires:'2099-01-01',liters:20,count:2,slot:'A1'},owner,now).state;
state=command(state,'mount',{kegId:'K-000001',tap:1,scannedCode:'K-000001',connectionConfirmed:true},owner,now).state;
state=command(state,'countStart',{},owner,now).state;
state=command(state,'countScan',{kegId:'K-000001',countId:state.counts[0].id,tap:1},owner,now).state;
state=command(state,'countEnd',{countId:state.counts[0].id},owner,now).state;
state=command(state,'close',{},owner,now).state;
state.processed.push({key:'owner:synthetic-command',hash:'synthetic-fingerprint',result:{ids:['K-000001']}});
validate(state);

const cases:[string,(s:Store)=>void,RegExp][]=[
 ['non-string beer ID',s=>{s.beers[0].id=1 as any;},/酒款编号/],
 ['keg sequence rollback',s=>{s.nextKeg=1;},/桶号序列/],
 ['fractional keg sequence',s=>{s.nextKeg=3.5;},/桶号序列/],
 ['unsafe keg sequence',s=>{s.nextKeg=Number.MAX_SAFE_INTEGER+1;},/桶号序列/],
 ['duplicate event ID',s=>{s.events.push({...s.events[0]});},/事件编号/],
 ['dangling event keg',s=>{s.events[0].kegId='K-999999';},/事件关联酒桶/],
 ['duplicate report ID',s=>{s.reports.push({...s.reports[0]});},/日报编号/],
 ['duplicate report day/version',s=>{s.reports.push({...s.reports[0],id:'another-report'});},/日报日期版本/],
 ['duplicate stocktake ID',s=>{s.counts.push(structuredClone(s.counts[0]));},/盘点编号/],
 ['duplicate expected keg',s=>{s.counts[0].expected.push({...s.counts[0].expected[0]});},/盘点酒桶编号/],
 ['duplicate observed keg',s=>{s.counts[0].seen.push({...s.counts[0].seen[0]});},/盘点酒桶编号/],
 ['dangling stocktake keg',s=>{s.counts[0].expected[0].id='K-999999';},/盘点关联/],
 ['invalid stocktake tap',s=>{s.counts[0].seen[0].tap=21;},/盘点关联/],
 ['duplicate idempotency key',s=>{s.processed.push({...s.processed[0],hash:'different'});},/幂等记录/],
 ['missing idempotency fingerprint',s=>{s.processed[0].hash='';},/幂等记录/],
];
for(const [name,damage,pattern] of cases){const malformed=structuredClone(state);damage(malformed);assert.throws(()=>validate(malformed),pattern,name);}
assert.throws(()=>command({...state,nextKeg:1},'print',{ids:['K-000001']},owner,now),/桶号序列/);
// Backup validates these core relations separately from sequence and records.
validate({beers:state.beers,kegs:state.kegs,sessions:state.sessions} as Store);
assert.equal(state.nextKeg,3);assert.equal(state.kegs.length,2);
console.log(`PASS: ${cases.length} damaged snapshot cases rejected; command precheck, core backup subset and original snapshot preserved.`);
