import {BEER_BOARDS} from './beer-board';
import {boardRotation} from './board-rotation';
import {dayOf,slots} from './domain';
import {purchasePaymentProgress,purchaseReceiptProgress} from './procurement';
import {defaultReportDay,latestClosedReportDay} from './store-business-hours';
import {salesSourceWindow} from './youzan-sales-window';
import {capacity,DAY,moveDay,projectKegs,saleProgress,summarize,type Source} from './overview-kegs';

export class InvalidRange extends Error {}
export function overviewRange(query:URLSearchParams,now:number) {
  const today=defaultReportDay(now), last=latestClosedReportDay(now);
  const preset=query.get('range')??'current';
  if(!['current','last','week','month','thirty','custom'].includes(preset) ||
    [...query.keys()].some(key=>!['range',...(preset==='custom'?['start','end']:[])].includes(key) || query.getAll(key).length!==1))
    throw new InvalidRange('请选择有效的营业日期');
  const end=preset==='custom'?query.get('end')??'':preset==='last'?last:today;
  const start=preset==='custom'?query.get('start')??'':preset==='month'?end.slice(0,7)+'-01':
    moveDay(end,preset==='thirty'?-29:preset==='week'?-6:0);
  const valid=(d:string)=>/^20\d{2}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&moveDay(d,0)===d;
  const length=1+(Date.parse(end)-Date.parse(start))/DAY;
  if(!valid(start)||!valid(end)||start>end||end>today||length>31||start<moveDay(today,-730))
    throw new InvalidRange('请选择近两年内已开始的营业日，每次最多查询 31 天');
  const compare=length===1?7:length;
  return {start,end,today,last,compare,first:[moveDay(start,-compare),moveDay(end,-27),moveDay(today,-29)].sort()[0]};
}
type Range=ReturnType<typeof overviewRange>;

export function buildOverview(source:Source,period:Range) {
  const {state,now}=source;
  const {batches,days}=projectKegs(source,period.first);
  const {today,start,end,compare}=period;
  const shopDay=dayOf(new Date(now).toISOString());
  const byId=new Map(state.beers.map(b=>[b.id,b]));
  const rotation=boardRotation(state,state.mountArrangements??[],shopDay);
  const itemWindows=source.windows.flatMap(w=>salesSourceWindow(w,'orders')??[]);
  const lastItem=itemWindows.map(w=>w.end).sort().at(-1)??null;
  const lastRefund=source.windows.flatMap(w=>salesSourceWindow(w,'refunds')?.end??[]).sort().at(-1)??null;
  const lastPayment=[...source.paymentEnds.values()].sort().at(-1)??null;

  const boards=BEER_BOARDS.map(board=>({
    name:board.name,
    rows:slots.filter(slot=>slot.board===board.index).map(slot=>{
      const session=state.sessions.find(s=>!s.end && s.slot===slot.id);
      const reserve=rotation.get(slot.id);
      const b=session?batches.get(session.kegId):null;
      const keg=b?.keg??reserve?.waiting??reserve?.reserve;
      const beer=keg&&byId.get(keg.beerId);
      const status=session ? session.paused?'暂停':'在售' : beer?'待上枪':'空位';
      const base={slot:slot.id,status,name:beer?.name??(session?'酒款待核对':'空位'),style:beer?.styleLabel||beer?.style||'',
        backup:reserve?.reserve?byId.get(reserve.reserve.beerId)?.name??null:null};
      if(!b) return {...base,live:null};
      const ml=capacity(b.keg),sold=b.total.ml;
      const {remaining,progress,over}=saleProgress(ml,sold,b.cupMl);
      const issues=[...b.issues];
      // The normal few minutes between now and the latest source cutoff do not
      // invalidate a complete active keg as of that cutoff.
      if(!b.syncComplete) issues.push('明细未覆盖全桶');
      const uncertain=!!issues.length;
      if(!b.cupMl) issues.push('准备杯型待核对');
      const hidden=!sold && uncertain;
      return {...base,live:{kegId:b.keg.id,cupMl:b.cupMl,capacity:ml,cups:b.total.cups,ml:sold,
        remaining:hidden?null:remaining,progress:hidden?null:progress,over,uncertain,issues,
        net:b.total.moneyComplete ? b.total.net : null,
        cost:b.cost!==null && ml>0 && !over && !hidden && b.total.volumeComplete ? Math.round(b.cost*sold/ml):null}};
    }),
  }));
  const all=boards.flatMap(b=>b.rows);
  const selected=(a:string,z:string)=>[...days.values()].filter(d=>d.day>=a && d.day<=z);
  const summary=summarize(selected(start,end));
  const previous=summarize(selected(moveDay(start,-compare),moveDay(end,-compare)));
  const trend=selected(moveDay(end,-27),end).map(d=>({day:d.day,...summarize([d])}));
  const attention:{kind:'audit'|'stock'|'boards'|'orders';label:string;note:string;href:string}[]=[];
  const report='/?view=reports&day='+end;
  if(summary.missing || summary.issues)
    attention.push({kind:'audit',label:summary.missing?summary.missing+' 个营业日数据不完整':'生啤销售明细待核对',
      note:summary.missingCost?'部分酒桶缺少进价，毛利仅含已匹配项':'请在营业日报核对同步、商品、出杯和退款记录',href:report});
  const stock=state.kegs.filter(k=>['ready','partial','active'].includes(k.status));
  const short=stock.filter(k=>k.expires && k.expires<=moveDay(shopDay,7));
  const expired=short.filter(k=>k.expires<shopDay);
  if(short.length) attention.push({kind:'stock',label:short.length+' 桶已到期或将在 7 天内到期',
    note:expired.length?'已过期 '+expired.length+' 桶':'最早 '+short.map(k=>k.expires).sort()[0]+' 到期',href:'/?view=stock'});
  const low=all.filter(r=>r.live && !r.live.uncertain && r.live.progress!==null && r.live.progress>=80);
  const noBackup=low.filter(r=>!r.backup);
  if(low.length) attention.push({kind:'boards',label:low.length+' 个销售位进度达到 80%',
    note:noBackup.length?noBackup.map(r=>r.slot).join('、')+' 暂无备桶':'请确认接续安排',href:'/boards'});
  const held=stock.filter(k=>k.status==='partial');
  const next=all.filter(r=>r.status==='待上枪');
  if(next.length) attention.push({kind:'boards',label:next.length+' 个销售位待上枪',note:next.map(r=>r.slot).join(' · '),href:'/boards'});
  const toReview=all.filter(r=>r.live?.issues.length);
  if(toReview.length) attention.push({kind:'audit',label:toReview.length+' 个销售位数据待核对',note:toReview.slice(0,5).map(r=>r.slot).join(' · ')+'，点击酒板实况查看原因',href:'#live'});
  const unopened=stock.filter(k=>k.status==='ready'&&!k.firstAt);
  const onTap=stock.filter(k=>k.status==='active');
  const values=(items:typeof stock,opened:boolean)=>{
    let total=0,count=0;
    for(const item of items) {
      const b=batches.get(item.id);
      if(!b||b.cost===null) continue;
      if(opened && (b.issues.size||!b.syncComplete||capacity(item)<=0)) continue;
      count++;
      total+=opened ? b.cost-Math.round(b.cost*b.total.ml/capacity(item)) : b.cost;
    }
    return {value:count||!items.length?total:null,count,missing:items.length-count};
  };
  let outstanding=0,unknown=0,pending=0,transit=0;
  for(const item of state.purchases) {
    const due=purchasePaymentProgress(item).outstandingCents;
    if(due===null) unknown++;
    else outstanding+=Math.max(0,due);
    const left=purchaseReceiptProgress(item).remaining;
    pending+=left;
    if(item.logistics==='transit') transit+=left;
  }
  if(pending) attention.push({kind:'orders',label:pending+' 桶已订未收',note:transit+' 桶在途，查看订单到货情况',href:'/orders'});
  const funds={stock:values(unopened,false),open:values([...held,...onTap],true),pending,transit,outstanding,unknown};
  const ranks=new Map<string,{name:string;count:number;gross:number;hours:number}>();
  const adjustments:{name:string;id:string;delta:number;lossMl:number;lossCost:number;gross:number}[]=[];
  const rankFrom=moveDay(today,-29);
  let skipped=0;
  for(const b of batches.values()) {
    if(!b.closed) continue;
    const id=b.keg.beerId,name=byId.get(id)?.name??id;
    const day=defaultReportDay(b.closed);
    if(b.calibrated) {
      const rows=b.byDay.filter(d=>d.day>=start && d.day<=end && !d.day.includes(' '));
      if(rows.length) adjustments.push({name,id:b.keg.id,lossMl:b.lossMl!,lossCost:b.lossCost!,
        delta:rows.reduce((a,d)=>a+d.cost!-d.theoreticalCost!,0),gross:rows.reduce((a,d)=>a+d.net-d.cost!,0)});
    }
    if(day<rankFrom||day>today) continue;
    if(!b.calibrated||b.hours<=0) {skipped++;continue;}
    const rank=ranks.get(id)??{name,count:0,gross:0,hours:0};
    rank.count++;rank.gross+=b.total.net-b.cost!;rank.hours+=b.hours;
    ranks.set(id,rank);
  }
  const ranking=[...ranks.values()].map(r=>({name:r.name,count:r.count,average:Math.round(r.gross/r.count),
    hourly:Math.round(r.gross/r.hours)})).sort((a,b)=>b.hourly-a.hourly);
  return {period,now,summary,previous,trend,boards,attention,funds,ranking,skipped,adjustments,
    cutoff:{lastItem,lastRefund,lastPayment}};
}
export type Overview=ReturnType<typeof buildOverview>;
export type LiveSlot=Overview['boards'][number]['rows'][number];
