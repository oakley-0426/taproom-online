import {salesSourceWindow} from './youzan-sales-window';
import {activeReportDay, defaultReportDay} from './store-business-hours';
import {pricingConfiguration} from './pricing';
import {makeSupplyMatcher} from './youzan-sales-analysis';
import {asTime, historicCup, prepareYouzanSales, type CupHistory, type SalesProjectionInput} from './youzan-sales-projection';
import type {Keg, Store} from './domain';

const cups = pricingConfiguration().cups;
export const DAY = 86_400_000;
export const moveDay = (day:string, n:number) => new Date(Date.parse(day+'T00:00:00Z') + n*DAY).toISOString().slice(0,10);
export const pct = (n:number,d:number) => d>0 ? Math.round(n*10000/d)/100 : null;
export const capacity = (keg:Keg) => Math.round(keg.liters*1000);

type Pour = {ml:number; cups:number; net:number; moneyComplete:boolean; volumeComplete:boolean};
const emptyPour = ():Pour => ({ml:0,cups:0,net:0,moneyComplete:true,volumeComplete:true});
export type KegDay = Pour & {cost:number|null; theoreticalCost:number|null; day:string};

// Subtract rounded cumulative amounts, never round each cup individually.
// The last share absorbs fractional cents. Calibrated days sum to the original invoice.
export function allocateKeg(cost:number, volume:number, dailyMl:number[]) {
  if (!Number.isSafeInteger(cost) || cost<0 || !Number.isSafeInteger(volume) || volume<=0)
    throw Error('请核对采购成本和容量');
  let sold=0, assigned=0;
  return dailyMl.map(ml=>{
    if(!Number.isSafeInteger(ml) || ml<0) throw Error('请核对销售容量');
    sold+=ml;
    const numerator=BigInt(cost)*BigInt(Math.min(sold,volume));
    const total=Number((numerator+BigInt(Math.floor(volume/2)))/BigInt(volume));
    const share=total-assigned;
    assigned=total;
    return share;
  });
}

export function saleProgress(capacityMl:number, soldMl:number, cupMl:number|null) {
  if(!Number.isSafeInteger(capacityMl)||capacityMl<=0||!Number.isSafeInteger(soldMl)||soldMl<0)
    return {remaining:null,progress:null,over:false};
  const over=soldMl>capacityMl;
  return {
    remaining:cupMl && cupMl>0 ? Math.floor(Math.max(capacityMl-soldMl,0)/cupMl) : null,
    progress:Math.floor(soldMl*1000/capacityMl)/10, over
  };
}

function preparedMl(keg:Keg, history:CupHistory[], from:number, to:number) {
  if(!keg.purchaseId) return null;
  const id=historicCup(keg.beerId,from,to,history,new Set([keg.purchaseId]));
  return id ? cups[id].nominalMl : null;
}

type Bucket = {
  keg:Keg; pours:Map<string,Pour>; byDay:KegDay[]; total:Pour; issues:Set<string>;
  cost:number|null; cupMl:number|null; closed:number|null; calibrated:boolean;
  lossMl:number|null; lossCost:number|null; hours:number; syncComplete:boolean;
};
export type Ledger = ReturnType<typeof projectKegs>;
export type Source = Omit<SalesProjectionInput,'day'|'start'|'end'|'canViewCosts'|'inventory'|'changeAt'|'cutoffs'> & {
  state:Store; paymentEnds:Map<string,string>;
};
export type Totals = {
  day:string; orders:number; net:number|null; draft:number; matched:number; volume:number; cups:number; unknownCups:boolean;
  cost:number; adjustment:number; calibratedGross:number; estimatedGross:number; estimated:boolean;
  issues:number; allocated:number; unknownVolume:boolean; unknownMoney:boolean; missingCost:boolean;
};

export function summarize(rows:Totals[]) {
  const known=rows.filter(d=>d.net!==null);
  const sum=(key:'draft'|'matched'|'orders'|'volume'|'cups'|'cost'|'adjustment'|'calibratedGross'|'estimatedGross'|'allocated')=>
    known.reduce((total,d)=>total+d[key],0);
  // Item quantities are independent of refund completeness. Include confirmed
  // pours even when an order's final net payment cannot be reconstructed yet.
  const cups=rows.reduce((n,d)=>n+d.cups,0),ml=rows.reduce((n,d)=>n+d.volume,0);
  const cupsPartial=rows.some(d=>d.unknownCups),volumePartial=rows.some(d=>d.unknownVolume);
  const net=known.length ? known.reduce((n,d)=>n+d.net!,0) : null;
  const matched=sum('matched'), cost=sum('cost');
  const issues=known.filter(d=>d.issues>0).length;
  const gross=known.length && (sum('allocated')>0 || !issues) ? matched-cost : null;
  return {
    net,orders:net===null?null:sum('orders'),average:net!==null&&sum('orders')?Math.round(net/sum('orders')):null,
    cups:!rows.length||cupsPartial&&!cups?null:cups,ml:!rows.length||volumePartial&&!ml?null:ml,
    volumePartial,cupsPartial,
    gross,margin:gross===null?null:pct(gross,matched),cost:gross===null?null:cost,
    estimated:known.some(d=>d.estimated),partial:issues>0||known.length!==rows.length,
    missing:rows.length-known.length,issues,missingCost:known.some(d=>d.missingCost),
    matched,draft:sum('draft'),adjustment:sum('adjustment'),calibratedGross:sum('calibratedGross'),
    estimatedGross:sum('estimatedGross'),coverage:known.some(d=>d.unknownMoney)?null:pct(matched,sum('draft')),
  };
}


type LedgerSource=Omit<Source,'state'> & {state:Pick<Store,'beers'|'sessions'|'events'|'purchases'|'kegs'>};
export function projectKegs(source:LedgerSource, start:string, projection?:ReturnType<typeof prepareYouzanSales>) {
  const {state,now,cupHistory}=source;
  const today=defaultReportDay(now);
  const end=new Date(now+8*3600_000).toISOString().slice(0,19).replace('T',' ');
  const prepared=projection??prepareYouzanSales({...source,inventory:state,canViewCosts:true,
    day:today,start:start+' 18:00:00',end,changeAt:null});
  const {intervals,kegs,lines,payments,coveredKegs,refundCoveredKegs}=prepared;
  const match=makeSupplyMatcher(intervals,kegs);
  const coverage=new Set(coveredKegs);
  const ranges=source.windows.flatMap(w=>salesSourceWindow(w,'orders')??[])
    .map(r=>({start:asTime(r.dataStart??r.start),end:asTime(r.dataEnd??r.end)+1000}))
    .sort((a,b)=>a.start-b.start);
  const cutoff=ranges.reduce((end,r)=>Math.max(end,r.end),0);
  // The provider has a one-minute publication delay and polls every five
  // minutes. Do not show a multi-hour outage as a freshly counted full keg.
  const expected=activeReportDay(now)?now-10*60_000:asTime(moveDay(today,1)+' 02:00:00');
  const gaps=new Set<string>(),observed=new Set<string>();
  for(const span of intervals) {
    let cursor=span.startMs;
    if(cursor>=cutoff) {gaps.add(span.kegId);continue;}
    for(const r of ranges) {
      if(r.start>cursor) break;
      cursor=Math.max(cursor,r.end);
      if(cursor>=span.endMs) break;
    }
    if(cursor<Math.min(Math.max(cutoff,expected),span.endMs)) gaps.add(span.kegId);
    observed.add(span.kegId);
  }
  const batches=new Map<string,Bucket>();
  const catalog=new Map(state.kegs.map(k=>[k.id,k]));
  for(const row of kegs) {
    const keg=catalog.get(row.kegId)!;
    const issues=new Set<string>();
    if(!row.historyComplete) issues.add('上枪记录待核对');
    if(!(capacity(keg)>0)) issues.add('桶容量待核对');
    batches.set(keg.id,{keg,pours:new Map(),byDay:[],total:emptyPour(),issues,
      cost:row.costFen,cupMl:preparedMl(keg,cupHistory,now,now),closed:row.soldOutAtMs,
      calibrated:false,lossMl:null,lossCost:null,hours:0,syncComplete:coverage.has(keg.id) || (row.soldOutAtMs===null && observed.has(keg.id) && !gaps.has(keg.id))});
  }
  for(const interval of intervals) {
    const b=batches.get(interval.kegId);
    if(b) b.hours+=(interval.endMs-interval.startMs)/3600000;
  }
  const days=new Map<string,Totals>();
  const itemEnds=new Map<string,string>();
  for(const w of source.windows) {
    const range=salesSourceWindow(w,'orders');
    if(range?.start===w.day+' 18:00:00'&&range.end>(itemEnds.get(w.day)??''))itemEnds.set(w.day,range.end);
  }
  for(let day=start;day<=today;day=moveDay(day,1)) {
    days.set(day,{day,orders:0,cups:0,unknownCups:false,net:source.paymentEnds.has(day)?0:null,draft:0,matched:0,volume:0,cost:0,
      adjustment:0,calibratedGross:0,estimatedGross:0,estimated:false,issues:0,allocated:0,
      unknownVolume:false,unknownMoney:false,missingCost:false});
    const last=source.paymentEnds.get(day);
    const itemEnd=itemEnds.get(day);
    const d=days.get(day)!;
    const expectedEnd=day===today?expected:asTime(moveDay(day,1)+' 02:00:00');
    if(!last||!itemEnd||asTime(itemEnd)+1000<expectedEnd||asTime(itemEnd)+10*60_000<asTime(last)) {
      d.unknownVolume=true;
      d.unknownCups=true;
      d.unknownMoney=true;
      d.issues++;
    }
  }
  for(const payment of payments) {
    const day=activeReportDay(asTime(payment.paidAt));
    const d=day && days.get(day);
    if(!d) continue;
    d.orders++;
    d.net=d.net!==null && payment.netFen!==null ? d.net+payment.netFen : null;
    if(payment.issues.includes('缺商品明细')) {d.unknownMoney=true;d.unknownVolume=true;d.unknownCups=true;d.issues++;}
  }

  for(const line of lines) {
    if(line.nonDraft) continue;
    const day=activeReportDay(line.orderDayAtMs!);
    const d=day ? days.get(day) : undefined;
    const timed=line.atMs!==null && !!line.precisionMs;
    const from=line.earliestMs??-Infinity;
    const to=line.latestMs===null||line.latestMs===undefined ? Infinity : line.latestMs+1;
    const {uniquelyCovered,ids,candidates}=match(line.beerId,from,to,timed);
    const b=uniquelyCovered ? batches.get(ids[0]) : undefined;
    // The shared projection already resolved the actual pour size. The current
    // prepared glass is used only to express the remaining regular servings.
    const size=line.cupMl;
    const q=line.quantity;
    const ml=q===0 ? 0 : q!==null && q>0 && size && size>0 ? q*size : null;
    if(d) {
      if(q!==null) d.cups+=q;
      else d.unknownCups=true;
      if(line.netFen===null || (!line.beerId&&!line.cupMl)) d.unknownMoney=true;
      else d.draft+=line.netFen;
      if(ml!==null) d.volume+=ml;
      else if(q!==0) d.unknownVolume=true;
      if(!b || ml===null || line.netFen===null) d.issues++;
    }
    if(!b) {
      // Do not arbitrarily charge a sale to the keg that happens to be on tap now.
      if(q!==0 || line.netFen!==0) for(const id of candidates) {
        const candidate=batches.get(id);
        if(candidate) candidate.issues.add(line.beerId?'出酒桶待核对':'商品归属待核对');
      }
      continue;
    }
    if(ml===null) b.issues.add(q===null?'出杯数待核对':'历史杯型待核对');
    const key=day??defaultReportDay(line.orderDayAtMs!)+' off';
    const p=b.pours.get(key)??emptyPour();
    for(const target of [p,b.total]) {
      if(ml===null) target.volumeComplete=false;
      target.ml+=ml??0;
      target.cups+=q??0;
      if(line.netFen===null) target.moneyComplete=false;
      else target.net+=line.netFen;
    }
    b.pours.set(key,p);
  }

  for(const b of batches.values()) {
    const max=capacity(b.keg), sold=b.total.ml;
    if(sold>max) b.issues.add('折算销量超过桶容量');
    if(!b.pours.size) continue;
    const closed=b.closed!==null;
    const sound=b.issues.size===0;
    // Partial periods can show known sales. Never redistribute an unobserved
    // portion of a keg as loss, or treat a missing price as a free keg.
    const complete=closed && sound && b.syncComplete && sold>0;
    if(complete) b.lossMl=max-sold;
    const canCost=max>0 && b.cost!==null && sold<=max;
    b.calibrated=complete && canCost && refundCoveredKegs.has(b.keg.id) && b.total.moneyComplete;
    const ordered=[...b.pours].sort(([a],[z])=>a.localeCompare(z));
    const volumes=ordered.map(([,p])=>p.ml);
    const nominal=canCost ? allocateKeg(b.cost!,max,volumes) : [];
    const adjusted=b.calibrated ? allocateKeg(b.cost!,sold,volumes) : nominal;
    if(b.calibrated) b.lossCost=b.cost!-nominal.reduce((a,v)=>a+v,0);
    ordered.forEach(([day,p],i)=>{
      const d=days.get(day);
      const cost=adjusted[i]??null;
      b.byDay.push({...p,day,cost,theoreticalCost:nominal[i]??null});
      if(!d) return;
      if(!p.volumeComplete || closed&&!b.calibrated || !p.moneyComplete || cost===null || !max) {
        d.issues++;
        if(b.cost===null) d.missingCost=true;
        return;
      }
      if(!sound || !b.syncComplete) d.issues++;
      d.cost+=cost;
      d.matched+=p.net;
      d.allocated++;
      d.adjustment+=cost-nominal[i];
      if(b.calibrated) d.calibratedGross+=p.net-cost;
      else {
        d.estimated=true;
        d.estimatedGross+=p.net-cost;
      }
    });
  }
  return {batches,days};
}
