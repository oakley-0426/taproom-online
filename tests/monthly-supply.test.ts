import assert from 'node:assert/strict';
import {command, beerOperatingRole, initial, type Event, type Keg, type Session} from '../lib/domain';
import {beerInformationForm,beerInformationSave,encodeBeerInformationDraft,decodeBeerInformationDraft} from '../lib/beer-information-draft';
import {preparationBeerForm,preparationBeerSave} from '../lib/preparation-beer';
import {monthlySupply} from '../lib/monthly-supply';
import type {MonthlyPeriod} from '../lib/monthly-period';

const date=(day:string)=>new Date(day+'+08:00').toISOString();
const hours=(day:string)=>Date.parse(date(day));
const start=hours('2026-11-01T02:00');
const boundary=hours('2026-12-01T02:00');
const now=hours('2026-12-10T18:00');
const november:MonthlyPeriod={month:'2026-11',start,end:boundary,cutoff:boundary,now,startVerified:true,endVerified:true,notes:[]};
const december:MonthlyPeriod={...november,month:'2026-12',start:boundary,end:now,cutoff:now};
const state=initial('test',new Date(now).toISOString());
const beer=state.beers[0];
beer.style='西海岸IPA';
function keg(id:string, first:string, beerId=beer.id, liters=20):Keg {
  const k:Keg={id,beerId,liters,slot:'C2',firstAt:date(first),arrived:'2026-11-01',produced:'',expires:'',status:'empty',remaining:'',batch:''};
  state.kegs.push(k);return k;
}
function session(k:Keg,start:string,end:string|null,kind:string|undefined,tap=1,slot='C2'):Session {
  const s:Session={id:'s'+state.sessions.length,kegId:k.id,start:date(start),end:end?date(end):null,endKind:kind,tap,tapSource:'specified',slot,paused:false};
  state.sessions.push(s);return s;
}
function event(k:Keg,type:string,at:string,day=at.slice(0,10)):Event {
  const e:Event={id:'e'+state.events.length,kegId:k.id,type,day,occurredAt:date(at),recordedAt:date(at),summary:type,actor:'测试',reason:''};
  state.events.push(e);return e;
}
const basic=keg('48','2026-11-10T18:00');
session(basic,'2026-11-10T18:00','2026-11-12T18:00','finish');
event(basic,'finish','2026-11-12T18:00');
let report=monthlySupply(state,november);
assert.equal(report.hours,48);
assert.equal(report.finished,1);
assert.equal(report.beers[0].median,48);
assert.equal(report.beers[0].count,1);

const interrupted=keg('8','2026-11-20T10:00');
session(interrupted,'2026-11-20T10:00','2026-11-20T18:00','temporary');
session(interrupted,'2026-11-21T10:00','2026-11-21T13:00','finish',2);
event(interrupted,'pause','2026-11-20T12:00');
event(interrupted,'resume','2026-11-20T15:00');
event(interrupted,'finish','2026-11-21T13:00');
report=monthlySupply(state,november);
assert.equal(report.kegs.find(k=>k.id==='8')?.lifeHours,8);
assert.equal(report.taps[0].paused,3);
assert.equal(report.taps[1].supplied,3);
assert.equal(report.beers[0].median,28);
assert.equal(report.kegs.find(k=>k.id==='48')?.nextHours,184);
const crossing=keg('cross','2026-11-30T22:00',beer.id,30);
session(crossing,'2026-11-30T22:00','2026-12-01T05:00','finish');
event(crossing,'pause','2026-12-01T01:00','2026-11-30');
event(crossing,'resume','2026-12-01T03:00');
event(crossing,'finish','2026-12-01T05:00');
report=monthlySupply(state,november);
assert.equal(report.kegs.find(k=>k.id==='cross')?.hours,3);
assert.equal(report.kegs.find(k=>k.id==='cross')?.status,'暂停中');
assert.equal(report.finished,2);
report=monthlySupply(state,december);
assert.equal(report.hours,2);
assert.equal(report.finished,1);
assert.equal(report.beers[0].median,5);
assert.equal(report.kegs[0].lifeHours,5);

const concurrent=initial('test',new Date(now).toISOString());
for (const [i,style] of ['浑浊IPA','西海岸IPA'].entries()) {
  const b=concurrent.beers[i];b.style=style;
  const k:Keg={...basic,id:'p'+i,beerId:b.id,firstAt:date('2026-11-14T12:00')};
  concurrent.kegs.push(k);
  concurrent.sessions.push({id:'sp'+i,kegId:k.id,start:k.firstAt!,end:date('2026-11-14T16:00'),endKind:'finish',tap:i+1,tapSource:i===0?'specified':'unknown',slot:'',paused:false});
}
report=monthlySupply(concurrent,november);
const ipa=report.groups.find(g=>g.kind==='category'&&g.name==='IPA');
assert.equal(ipa?.hours,8);
assert.equal(ipa?.coverage,4);
assert.equal(ipa?.peak,2);
assert.equal(ipa?.leaderShare,.5);
assert.equal(report.taps.at(-1)?.occupied,4);
assert.equal(report.taps[0].idle,null);
assert.equal(report.weeks.reduce((s,w)=>s+w.parallel,0),4);
const gap=event(basic,'pause','2026-11-12T12:00');
report=monthlySupply(state,november);
assert.equal(report.kegs.find(k=>k.id==='48')?.complete,false);
assert.equal(report.kegs.find(k=>k.id==='48')?.lifeHours,42);
assert.equal(report.beers.find(b=>b.liters===20)?.excluded,1);
gap.occurredAt='';
report=monthlySupply(state,november);
assert.equal(report.kegs.find(k=>k.id==='48')?.lifeHours,0);
const unverified=monthlySupply(state,{...november,start:hours('2026-11-11T00:00'),startVerified:false});
assert.ok(unverified.kegs.find(k=>k.id==='48')?.issues.some(note=>note.includes('跨营业月')));
for (const [i,label] of ['Hazy IPA','West Coast IPA'].entries()) {
  concurrent.beers[i].style=i===0?'其他':'待分类';
  concurrent.beers[i].styleLabel=label;
}
const canonical=monthlySupply(concurrent,november);
assert.equal(canonical.groups.find(g=>g.kind==='category'&&g.name==='IPA')?.coverage,4);
assert.deepEqual(canonical.groups.filter(g=>g.kind==='style').map(g=>g.name).sort(),['浑浊IPA','西海岸IPA'].sort());
concurrent.beers[0].styleLabel='浑浊 IPA';
assert.equal(monthlySupply(concurrent,november).kegs[0].style,'浑浊IPA');
const boardReport=structuredClone(concurrent);
boardReport.beers[0].name=boardReport.beers[1].name='同名酒款';
for(const session of boardReport.sessions)session.slot='C2';
const boardSlots=monthlySupply(boardReport,november).slots;
assert.equal(boardSlots.filter(s=>s.boardIndex!==null).length,20);
const c2=boardSlots.find(s=>s.slot==='C2')!;
assert.equal(c2.boardIndex,2);
assert.deepEqual(c2.beers.map(b=>b.beerId).sort(),boardReport.beers.slice(0,2).map(b=>b.id).sort());
assert.equal(c2.beers.reduce((sum,b)=>sum+b.hours,0),c2.hours);
assert.deepEqual(monthlySupply(boardReport,december).slots.find(s=>s.slot==='C2')?.beers,[]);
const crossingSession=state.sessions.find(s=>s.kegId==='cross')!;
crossingSession.slot='C3';
const assignment=event(crossing,'assign','2026-12-01T04:00');
assignment.slot='C3';
assert.equal(monthlySupply(state,november).slots.find(s=>s.slot==='待安排销售位')?.hours,3);
assert.equal(monthlySupply(state,december).slots.find(s=>s.slot==='C3')?.hours,1);
const future=keg('received-later','2026-12-08T09:00');
future.firstAt=null;future.status='ready';future.arrived='2026-12-08';
event(future,'receive','2026-12-08T09:00');
assert.ok(!monthlySupply(state,november).kegs.some(k=>k.id===future.id));
const admin={id:'test',name:'测试'};
// Partial master maintenance must work even for an old beer with incomplete identity fields.
const incompleteMaster=structuredClone(concurrent);
const selectedMaster=incompleteMaster.beers[0];
selectedMaster.abv='';
selectedMaster.brewery='';
selectedMaster.style='待分类';
delete selectedMaster.styleLabel;
const profile=command(incompleteMaster,'beerProfileUpdate',{
 beerId:selectedMaster.id,style:'皮尔森',operatingRole:'轮换'
},admin).state;
assert.deepEqual(profile.beers[0],{...selectedMaster,style:'皮尔森',operatingRole:'轮换'});
assert.deepEqual(profile.beers.slice(1),incompleteMaster.beers.slice(1));
assert.deepEqual(profile.kegs,incompleteMaster.kegs);
assert.deepEqual(profile.sessions,incompleteMaster.sessions);
const updatedSupply=monthlySupply(profile,november);
assert.ok(updatedSupply.kegs.some(k=>k.beerId===selectedMaster.id&&k.category==='拉格'&&k.style==='皮尔森'&&k.role==='轮换'));
assert.deepEqual(updatedSupply.beers,monthlySupply(incompleteMaster,november).beers);
assert.throws(()=>command(profile,'beerProfileUpdate',{beerId:selectedMaster.id,style:'拉格',price:'20'},admin),/资料/);
assert.throws(()=>command(profile,'beerProfileUpdate',{beerId:selectedMaster.id,abv:'101'},admin),/酒精度/);

const userForm=beerInformationForm({...concurrent.beers[0],abv:'5'});
const base=JSON.stringify(userForm);
userForm.operatingRole='新品试售';
const draft=encodeBeerInformationDraft('test',userForm,base);
const restored=decodeBeerInformationDraft(draft,'test');
assert.equal(restored?.form.operatingRole,'新品试售');
const marked=command(concurrent,'beerSave',beerInformationSave(restored!.form,base),admin).state;
assert.equal(monthlySupply(marked,november).kegs[0].role,'新品试售');
const prep=preparationBeerSave(marked.beers[0],preparationBeerForm(marked.beers[0]));
assert.ok(!Object.hasOwn(prep,'operatingRole'));
const preserved=command(marked,'beerSave',prep,admin).state;
assert.equal(preserved.beers[0].operatingRole,'新品试售');
const cleared=command(preserved,'beerSave',{...prep,operatingRole:''},admin).state;
assert.equal(beerOperatingRole(cleared.beers[0]),'');
assert.equal(monthlySupply(cleared,november).kegs[0].role,'未标注');
assert.throws(()=>command(preserved,'beerSave',{...prep,operatingRole:'custom'},admin),/经营角色/);
assert.throws(()=>command(preserved,'beerSave',{...prep,operatingRole:'轮换'},{id:'staff',name:'员工'}),/管理员/);
const legacy=structuredClone(marked);
delete legacy.beers[0].operatingRole;
legacy.beers[0].tags=['轮换'];
const legacySave=command(legacy,'beerSave',prep,admin).state;
assert.equal(beerOperatingRole(legacySave.beers[0]),'轮换');
const added=command(cleared,'beerSave',{...prep,id:'',name:'试售新酒',operatingRole:'轮换'},admin).state;
assert.equal(added.beers.at(-1)?.operatingRole,'轮换');
assert.equal(added.kegs.length,cleared.kegs.length);
console.log('monthly supply accounting passed');
