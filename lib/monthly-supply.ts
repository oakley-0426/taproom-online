import {beerOperatingRole, dayOf, slots as saleSlots, type Beer, type Event, type Keg, type Session, type Store} from './domain';
import type {MonthlyPeriod} from './monthly-period';

const HOUR = 3_600_000;
const DAY = HOUR * 24;
const unknownTap = '物理酒头待核对';
const unknownSlot = '待安排销售位';
const labels: Record<string, string> = {
  mount: '上枪', pause: '暂停', resume: '恢复', temporary: '临时下枪',
  abnormal: '异常下枪', finish: '售罄下枪', dispose: '处置', assign: '补充销售位',
  inventoryHold: '备用桶异常', end: '下枪原因待核对',
};
const categories: Record<string, string> = {
  '美式IPA': 'IPA', '西海岸IPA': 'IPA', '浑浊IPA': 'IPA', '双倍IPA': 'IPA', '三倍IPA': 'IPA',
  '皮尔森': '拉格', '拉格': '拉格', '金色艾尔': '艾尔', '淡色艾尔': '艾尔',
  '小麦': '小麦', '酸啤': '酸啤', '赛松': '赛松', '世涛': '世涛与波特', '波特': '世涛与波特', '其他': '其他',
};
const time = (value: string | null | undefined) => value ? Date.parse(value) : NaN;
type Span = {start:number; end:number};
type SupplySpan = Span & {tap:string; slot:string; beerId:string; kegId:string};
type Trail = {type:string; at:string; tap:string; slot:string};
type Cycle = {
  id:string; beerId:string; name:string; liters:number; category:string; style:string; role:string;
  status:string; hours:number; lifeHours:number; complete:boolean; issues:string[]; events:Trail[];
  waitDays:number|null; nextHours:number|null; finished:boolean; active:boolean;
};
type GroupKind = 'category'|'style'|'role';
type Source = Pick<Store,'beers'|'kegs'|'sessions'|'events'>;

function bucket<T>(items:T[], key:(item:T)=>string) {
  const buckets = new Map<string,T[]>();
  for (const item of items) {
    const id = key(item);
    const values = buckets.get(id);
    if (values) values.push(item);
    else buckets.set(id,[item]);
  }
  return buckets;
}
function between(interval:Span, start:number, end:number) {
  return Math.max(0, Math.min(end, interval.end) - Math.max(start, interval.start));
}
function duration(spans:Span[]) {
  return spans.reduce((sum,span)=>sum+span.end-span.start,0)/HOUR;
}
function clip<T extends Span>(spans:T[], start:number,end:number):T[] {
  return spans.filter(span=>between(span,start,end)>0).map(span=>({...span,start:Math.max(start,span.start),end:Math.min(end,span.end)}));
}
// Sweep distinct beers. Two sessions meeting at the same instant never create overlap.
function availability(spans:SupplySpan[]) {
  const points = spans.flatMap(span=>[{at:span.start,beer:span.beerId,delta:1},{at:span.end,beer:span.beerId,delta:-1}]).sort((a,b)=>a.at-b.at);
  const active = new Map<string,number>();
  let coverage=0, parallel=0, peak=0, last=0;
  for (const point of points) {
    if (point.at>last && active.size) {
      coverage += point.at-last;
      if (active.size>1) parallel += point.at-last;
      peak=Math.max(peak,active.size);
    }
    const count=(active.get(point.beer)||0)+point.delta;
    if (count>0) active.set(point.beer,count);
    else active.delete(point.beer);
    last=point.at;
  }
  return {coverage:coverage/HOUR,parallel:parallel/HOUR,peak};
}
function median(values:number[]) {
  if (!values.length) return null;
  const sorted=[...values].sort((a,b)=>a-b);
  return (sorted[Math.floor((sorted.length-1)/2)] + sorted[Math.floor(sorted.length/2)]) / 2;
}
// Only match explicit IPA designations in the original style when the standard field is generic.
function ipaStyle(label:string) {
  const normalized=label.normalize('NFKC').toLowerCase().trim();
  if (!/(?:\bipa\b|\b(?:double|triple|session|hazy|west coast|american|imperial|new england)\s*ipa\b|india pale ale|(?:浑浊|西海岸|美式|双倍|三倍)\s*ipa)/i.test(normalized)) return null;
  if (/三倍|triple/.test(normalized)) return '三倍IPA';
  if (/双倍|double|imperial/.test(normalized)) return '双倍IPA';
  if (/浑浊|hazy|new england/.test(normalized)) return '浑浊IPA';
  if (/西海岸|west[\s-]*coast/.test(normalized)) return '西海岸IPA';
  if (/美式|american/.test(normalized)) return '美式IPA';
  return 'IPA';
}
function classify(beer:Beer | undefined) {
  const standard=beer?.style?.trim()||'待分类';
  const raw=beer?.styleLabel?.trim()||'';
  const generic=!categories[standard] || standard==='其他';
  const recognized=ipaStyle(raw||standard);
  const style=recognized || raw || standard;
  const role=(beer && beerOperatingRole(beer)) || '未标注';
  return {category:generic && recognized ? 'IPA' : categories[standard] || '待分类',style,role};
}

function kegHistory(keg:Keg, beer:Beer|undefined, sessions:Session[], events:Event[], period:MonthlyPeriod) {
  const {start,cutoff,now,month} = period;
  const supplied:SupplySpan[] = [], bound:SupplySpan[] = [], pauses:SupplySpan[] = [];
  const issues = new Set<string>();
  const trail:Trail[]=[];
  const timed = events.filter(e=>Number.isFinite(time(e.occurredAt))).sort((a,b)=>time(a.occurredAt)-time(b.occurredAt));
  const bindings=[...sessions].sort((a,b)=>time(a.start)-time(b.start));
  const transitions = timed.filter(e=>['pause','resume','assign'].includes(e.type));
  const matched = new Set<Event>();
  const first=bindings[0] ? time(bindings[0].start) : NaN;
  let status='', atEnd=false, active=false, finished=false, lastEnd=-Infinity, finishedAt=NaN;
  let occupiedThisPeriod=false;
  let cycleUncertain=false;
  const issue=(message:string)=>{issues.add(message);cycleUncertain=true;};
  const addTrail=(kind:string,at:number,tap:string,slot:string)=>{
    if (Number.isFinite(at)) trail.push({type:labels[kind]||kind,at:new Date(at).toISOString(),tap,slot});
  };
  for (const session of bindings) {
    const mount=time(session.start), removed=time(session.end);
    const terminal=timed.find(e=>e.type===session.endKind && time(e.occurredAt)===removed);
    const finishThisMonth=session.endKind==='finish' && removed<=now && (terminal?.day ? terminal.day.slice(0,7)===month : removed>=start && removed<cutoff);
    if (finishThisMonth) {finished=true;finishedAt=removed;}
    // Backdated events have an independently recorded business day.
    const limit=finishThisMonth && removed>=cutoff ? Math.max(cutoff,removed+1) : cutoff;
    if (mount>=limit) continue;
    if (!Number.isFinite(mount) || session.end && (!Number.isFinite(removed) || removed<mount)) {
      issue('绑定起止时刻缺失或顺序异常');
      continue;
    }
    if (mount<lastEnd) {
      issue('同桶绑定区间重叠，重复时段待核对');
    }
    const left=Math.max(mount,lastEnd);
    const end=Math.min(limit,session.end ? removed : limit);
    lastEnd=Math.max(lastEnd,end);
    if (left>end) continue;
    const tap=session.tapSource==='specified' && session.tap>=1 && session.tap<=20 ? String(session.tap).padStart(2,'0') : unknownTap;
    const moves=transitions.filter(e=>time(e.occurredAt)>=mount && time(e.occurredAt)<=end && time(e.occurredAt)<limit && !matched.has(e));
    // An active binding can acquire a sales position later. Its saved slot is then the final one.
    const mountEvent=timed.find(e=>e.type==='mount'&&time(e.occurredAt)===mount);
    const assignedDuringBinding=transitions.some(e=>e.type==='assign' && time(e.occurredAt)>=mount && time(e.occurredAt)<(session.end ? removed : Infinity));
    let slot=mountEvent ? mountEvent.slot||unknownSlot : assignedDuringBinding ? unknownSlot : session.slot||unknownSlot;
    let cursor=left, serving=true, lastTransition=left;
    addTrail('mount',mount,tap,slot);
    const span=(from:number,to:number,where:string):SupplySpan=>({start:from,end:to,kegId:keg.id,beerId:keg.beerId,tap,slot:where});
    if (end>left) bound.push(span(left,end,slot));
    if (between({start:left,end},start,cutoff)>0) occupiedThisPeriod=true;
    let segmentSpans:SupplySpan[] = [];
    for (const move of moves) {
      matched.add(move);
      const at=time(move.occurredAt);
      if (at<cursor) continue;
      const duplicate=(move.type==='pause'&&!serving)||(move.type==='resume'&&serving);
      if (duplicate) {
        issue('暂停或恢复事件未成对，已扣除边界不明的时段');
        segmentSpans=segmentSpans.filter(slice=>slice.end<=lastTransition);
      } else if (at>cursor) {
        if (serving) segmentSpans.push(span(cursor,at,slot));
        else pauses.push(span(cursor,at,slot));
      }
      if (move.type==='assign') slot=move.slot||unknownSlot;
      else {serving=move.type==='resume'; lastTransition=at;}
      addTrail(move.type,at,tap,slot);
      cursor=at;
    }
    const laterMoves=transitions.some(e=>(e.type==='pause'||e.type==='resume')&&time(e.occurredAt)>=limit);
    const unresolved = !session.end && !laterMoves && session.paused===serving;
    if (unresolved) {
      issue('当前暂停状态与事件不符，最后一段的起止待核对');
      segmentSpans=segmentSpans.filter(slice=>slice.end<=lastTransition);
    } else if (end>cursor) {
      if (serving) segmentSpans.push(span(cursor,end,slot));
      else pauses.push(span(cursor,end,slot));
    }
    supplied.push(...segmentSpans);
    if (removed<limit) {
      if (removed>=start && removed<cutoff) occupiedThisPeriod=true;
      if (!session.endKind) issue('下枪原因缺失');
      if (session.endKind==='finish' && !serving) issue('暂停后售罄，缺少可核对的恢复时刻');
      if (session.endKind==='finish' && !terminal?.day && (!period.startVerified || !period.endVerified)) issue('售罄营业日缺失，归月待核对');
      addTrail(session.endKind||'end',removed,tap,slot);
      active=false;atEnd=false;
      status=labels[session.endKind||'end'] || '下枪原因待核对';
    } else {
      active=serving&&!unresolved;
      atEnd=true;
      status=unresolved?'供应状态待核对':serving?'供应中':'暂停中';
    }
  }
  for (const event of timed) {
    const at=time(event.occurredAt);
    if (at>=now || at>=cutoff && !(event.type==='finish' && event.day?.slice(0,7)===month && at===cutoff && !period.endVerified)) continue;
    if (['inventoryHold','dispose'].includes(event.type)) {
      status=event.type==='dispose' && event.summary.includes('退货')?'已退货':event.type==='dispose'?'已报废':'异常待处理';
      if (at>=start || event.day?.slice(0,7)===month) occupiedThisPeriod=true;
      active=false;atEnd=false;
      addTrail(status,at,unknownTap,event.slot||unknownSlot);
    }
    if (['pause','resume'].includes(event.type)&&!matched.has(event)) issue('暂停或恢复事件缺少对应绑定');
    if (event.type==='finish' && event.day?.slice(0,7)===month && !bindings.some(s=>s.endKind==='finish'&&time(s.end)===at)) {
      finished=true;finishedAt=at;status='售罄下枪';issue('售罄事件缺少对应绑定');addTrail('finish',at,unknownTap,event.slot||unknownSlot);
    }
  }
  if (events.some(e=>['pause','resume'].includes(e.type)&&!Number.isFinite(time(e.occurredAt))&&e.day?.slice(0,7)<=month)) {
    issue('暂停或恢复缺少实际发生时间，此桶供应时长待核对');
    supplied.length=0;
  }
  const missingHistory=keg.firstAt && time(keg.firstAt)<cutoff && (!bindings.length || first!==time(keg.firstAt));
  if (missingHistory) issue('首次上枪与绑定记录不齐');
  // Undated seed/imported kegs have no trustworthy historical end state.
  const receivedAfterCutoff=timed.some(e=>e.type==='receive' && time(e.occurredAt)>=cutoff) ||
    !!keg.arrived && time(keg.arrived+'T00:00:00+08:00')>=cutoff;
  if (!bindings.length && !receivedAfterCutoff && (missingHistory || cutoff===now && ['active','partial','empty','hold','discarded','returned'].includes(keg.status))) {
    issue('缺少酒头绑定记录');
    status ||= '记录不全';
    occupiedThisPeriod=true;
  }
  const inMonth=clip(supplied,start,cutoff);
  if (!period.startVerified && bound.some(s=>s.start<start&&s.end>=start) || !period.endVerified && bound.some(s=>s.start<cutoff&&s.end>=cutoff)) {
    issues.add('跨营业月的截点待核对，仅计可定位时段');
  }
  const reference=Number.isFinite(first)?first:time(keg.firstAt);
  const wait=Number.isFinite(reference)&&reference<cutoff&&keg.arrived ?
    (time(dayOf(new Date(reference).toISOString()))-time(keg.arrived))/DAY : NaN;
  const row:Cycle={
    id:keg.id,beerId:keg.beerId,name:beer?.name||keg.beerId,liters:keg.liters,
    ...classify(beer),status:status||'记录不全',hours:duration(inMonth),lifeHours:duration(supplied),
    complete:!cycleUncertain,issues:[...issues],events:trail.sort((a,b)=>time(a.at)-time(b.at)),
    waitDays:Number.isFinite(wait)&&wait>=0?wait:null,nextHours:null,active,finished,
  };
  return {row,inMonth,bound:clip(bound,start,cutoff),paused:clip(pauses,start,cutoff),first,finishedAt,
    included:occupiedThisPeriod||atEnd||finished||status==='临时下枪'||(issues.size>0&&timed.some(e=>e.day?.slice(0,7)===month))};
}
/** The same pause/resume projection used by the monthly report, across the keg's full history. */
export function salesSupplyHistory(state:Source, now:number) {
  const beers = new Map(state.beers.map(beer => [beer.id, beer]));
  const sessions = bucket(state.sessions, session => session.kegId);
  const events = bucket(state.events.filter(event => event.kegId), event => event.kegId!);
  const period = {month:dayOf(new Date(now).toISOString()).slice(0,7),start:0,end:now,cutoff:now,now,startVerified:true,endVerified:true,notes:[]};
  return state.kegs.map(keg => {
    const bindings = sessions.get(keg.id) ?? [];
    const trace = kegHistory(keg, beers.get(keg.beerId), bindings, events.get(keg.id) ?? [], period);
    const confirmed = bindings.filter(s=>s.endKind==='finish' && s.end).map(s=>Date.parse(s.end!)).filter(t=>Number.isFinite(t) && t<=now);
    return {keg, historyComplete:trace.row.complete, intervals:trace.inMonth, soldOutAtMs:confirmed.length===1?confirmed[0]:null};
  });
}
export function monthlySupply(state:Source, period:MonthlyPeriod) {
  const beerById=new Map(state.beers.map(beer=>[beer.id,beer]));
  const eventsByKeg=bucket(state.events.filter(e=>e.kegId),e=>e.kegId!);
  const sessionsByKeg=bucket(state.sessions,s=>s.kegId);
  const histories=state.kegs.map(keg=>kegHistory(keg,beerById.get(keg.beerId),sessionsByKeg.get(keg.id)||[],eventsByKeg.get(keg.id)||[],period));
  const byBeer=bucket(histories,h=>h.row.beerId);
  for (const history of histories) {
    if (!history.row.finished) continue;
    const next=byBeer.get(history.row.beerId)?.filter(h=>h.row.id!==history.row.id && h.first>=history.finishedAt && h.first<period.cutoff).sort((a,b)=>a.first-b.first)[0];
    if (next) history.row.nextHours=(next.first-history.finishedAt)/HOUR;
  }
  const selected=histories.filter(h=>h.included);
  const kegs=selected.map(h=>h.row);
  const spans=selected.flatMap(h=>h.inMonth);
  const hours=duration(spans);
  const groups=(['category','style','role'] as GroupKind[]).flatMap(kind=>
    [...bucket(selected,h=>h.row[kind]).entries()].map(([name,items])=>{
      const ranges=items.flatMap(h=>h.inMonth),groupHours=duration(ranges), coverage=availability(ranges);
      const finished=items.filter(h=>h.row.finished), leaders=[...bucket(finished,h=>h.row.beerId).values()].sort((a,b)=>b.length-a.length);
      return {kind,name,hours:groupHours,share:hours?groupHours/hours:0,coverage:coverage.coverage,peak:coverage.peak,
        finished:finished.length,beerCount:new Set(items.map(h=>h.row.beerId)).size,leader:leaders[0]?.[0].row.name||'',
        leaderShare:finished.length?leaders[0].length/finished.length:0};
    }).sort((a,b)=>b.hours-a.hours)
  );
  const beers=[...bucket(kegs,k=>JSON.stringify([k.beerId,k.liters])).values()].map(rows=>{
    const sample=rows.filter(r=>r.finished&&r.complete).map(r=>r.lifeHours);
    const {beerId,name,liters}=rows[0];
    const prior=(byBeer.get(beerId)||[]).filter(h=>h.row.liters===liters&&h.row.complete&&
      h.row.status==='售罄下枪'&&h.row.events.some(e=>e.type==='售罄下枪'&&time(e.at)<period.start)).map(h=>h.row.lifeHours);
    return {beerId,name,liters,count:sample.length,median:median(sample),min:sample.length?Math.min(...sample):null,
      max:sample.length?Math.max(...sample):null,open:rows.filter(r=>['供应中','暂停中','临时下枪','供应状态待核对'].includes(r.status)).length,
      excluded:rows.filter(r=>r.finished&&!r.complete).length,priorMedian:median(prior),priorCount:prior.length};
  });
  const weeklyGroups=bucket(selected,h=>h.row.category);
  const weeks:{start:string;end:string;category:string;coverage:number;parallel:number;gap:number}[]=[];
  for (let start=period.start;start<period.cutoff;start+=DAY*7) {
    const end=Math.min(start+DAY*7,period.cutoff);
    for (const [category,items] of weeklyGroups) {
      const week=availability(clip(items.flatMap(h=>h.inMonth),start,end));
      weeks.push({start:new Date(start).toISOString(),end:new Date(end).toISOString(),category,
        coverage:week.coverage,parallel:week.parallel,gap:Math.max(0,(end-start)/HOUR-week.coverage)});
    }
  }
  const bindings=selected.flatMap(h=>h.bound);
  const pauseRanges=selected.flatMap(h=>h.paused);
  const unknown=bindings.some(b=>b.tap===unknownTap);
  const tapNumbers=Array.from({length:20},(_,i)=>String(i+1).padStart(2,'0'));
  if (unknown) tapNumbers.push(unknownTap);
  const taps=tapNumbers.map(tap=>{
    const ranges=bindings.filter(b=>b.tap===tap);
    const occupied=tap===unknownTap?duration(ranges):availability(ranges).coverage;
    const supplied=duration(spans.filter(s=>s.tap===tap));
    const paused=duration(pauseRanges.filter(s=>s.tap===tap));
    const idle=unknown||!period.startVerified||!period.endVerified||!bindings.length ? null :
      Math.max(0,(period.cutoff-period.start)/HOUR-occupied);
    return {tap,occupied,supplied,paused,idle};
  });
  const byKeg=new Map(kegs.map(k=>[k.id,k]));
  const slots=[...new Set([...saleSlots.map(s=>s.id),...spans.map(s=>s.slot)])].map(slot=>{
    const plan=saleSlots.find(s=>s.id===slot);
    const serving=spans.filter(s=>s.slot===slot);
    const actual=serving.map(s=>byKeg.get(s.kegId)!);
    const beers=[...bucket(serving,span=>span.beerId)].map(([beerId,ranges])=>{
      const row=byKeg.get(ranges[0].kegId)!;
      return {beerId,name:row.name,style:row.style,role:row.role,hours:duration(ranges)};
    }).sort((a,b)=>b.hours-a.hours);
    return {slot,boardIndex:plan?.board ?? null,beers,hours:duration(serving),
      styles:[...new Set(actual.map(r=>r.style))].join('、'),roles:[...new Set(actual.map(r=>r.role))].join('、')};
  });
  const notes=[
    '有效供应含闭店期间的连续在枪时间。系统未记录可核实的整段开门和打烊时间，营业内覆盖率待核对。',
    '大类按酒款主档标准风格归并；标准风格为其他或待分类时使用原名中明确的 IPA 标识。西海岸、浑浊等中英文别名统一到对应细分风格。经营角色按酒款资料统计，销售位按实际供应记录归集。',
    '周表从可定位的月初起每七天分段。无覆盖指该段内没有已知供应记录的小时数。已知暂停计入占用，营业日交界和物理位置缺失会影响空置判断。',
  ];
  if (!period.startVerified || !period.endVerified) notes.push('营业月交界有记录缺口。有效酒头小时和期末状态按可定位的统计窗口计算。');
  if (unknown) notes.push('存在未指定物理酒头的绑定，其占用单列，具体酒头的空置时长待核对。');
  if (kegs.some(k=>k.issues.length)) notes.push('有记录缺口的桶已列出原因；缺失暂停、恢复或绑定的桶不参与精确周期对比。');
  return {hours,finished:kegs.filter(k=>k.finished).length,active:kegs.filter(k=>k.active).length,
    incomplete:kegs.filter(k=>k.issues.length).length,beers,kegs,groups,taps,slots,weeks,notes};
}

export type MonthlySupply = ReturnType<typeof monthlySupply>;
