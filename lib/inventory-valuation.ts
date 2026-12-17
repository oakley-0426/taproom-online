import {isPhysicalStock} from './inventory-display';
import {measuredMl} from './inventory-count-review';
import {importCosts,type ImportedPrices} from './inventory-import-cost';
import {valueTotals,type KegValue} from './inventory-value';
import {paidUnitPrice,purchaseAmountCents} from './paid-unit-price';
import {dayOf,type Keg,type Store} from './domain';
import type {Purchase} from './procurement';

type Price=Pick<KegValue,'source'|'fullCents'|'previousCents'|'reason'>;
type Stock=Pick<Store,'beers'|'kegs'|'purchases'|'events'|'sessions'|'counts'>;
type Amount=Pick<KegValue,'basis'|'remainingMl'|'observedAt'>;
const missing=(reason:Price['reason']):Price=>({source:'missing',reason,fullCents:null,previousCents:null});

function costReader(s:Stock, imports:ReturnType<typeof importCosts>) {
  // Require reciprocal evidence. Never use an order by a fuzzy name or just a SKU.
  const receipts=new Map<string,{p:Purchase;index:number}|null>();
  const unique=new Set<string>(),duplicates=new Set<string>();
  for(const p of s.purchases){
    if(unique.has(p.id))duplicates.add(p.id);
    unique.add(p.id);
    p.receiptIds.forEach((id,index)=>receipts.set(id,receipts.has(id)?null:{p,index}));
  }
  return (k:Keg):Price=>{
    const receipt=receipts.get(k.id),card=purchaseAmountCents(k.purchasePrice);
    if(k.purchaseId||receipts.has(k.id)) {
      if(!receipt)return missing('link');
      const {p,index}=receipt, plan=p.booking;
      if(duplicates.has(p.id)||p.id!==k.purchaseId||p.beerId!==k.beerId||p.liters!==k.liters||
        !Number.isSafeInteger(p.count)||p.count<1||p.receiptIds.length>p.count||
        (plan&&(plan.originalQuantity!==p.count||!Number.isSafeInteger(plan.cancelled)||plan.cancelled<0||
          p.receiptIds.length>p.count-plan.cancelled)))return missing('link');
      const unit=purchaseAmountCents(paidUnitPrice(p)),amount=plan?.lineAmountCents;
      // A corrected line total supersedes frozen receipt prices. Allocate each
      // original unit by cumulative cents so remainder cents are never dropped.
      if(amount!==undefined) {
        if(amount===null||!Number.isSafeInteger(amount)||amount<=0||!Number.isSafeInteger(amount*p.count))return missing('amount');
        const fullCents=Math.round(amount*(index+1)/p.count)-Math.round(amount*index/p.count);
        const previousCents=[card,unit].find(value=>value!==null&&value!==Math.round(amount/p.count))??null;
        return {source:'order',fullCents,previousCents};
      }
      if(unit!==null)return {source:'receipt',fullCents:unit,previousCents:card!==null&&card!==unit?card:null};
      if(p.purchasePrice)return missing('amount');
    }
    if(card!==null)return {source:'receipt',fullCents:card,previousCents:null};
    if(k.purchasePrice)return missing('amount');
    const quote=imports.byKeg.get(k.id);
    return quote?{...quote,previousCents:null}:missing('unpriced');
  };
}

function volumeReader(s:Stock,now:number) {
  const count=s.counts.reduce<Store['counts'][number]|undefined>((latest,c)=>
    !latest||Date.parse(c.start)>Date.parse(latest.start)?c:latest,undefined);
  const seen=new Map(count?.seen.map(row=>[row.id,row]));
  const active=new Map(s.sessions.filter(row=>!row.end).map(row=>[row.kegId,row]));
  const lastMove=new Map<string,number>();
  for(const e of s.events) if(e.kegId&&e.type!=='print')
    lastMove.set(e.kegId,Math.max(lastMove.get(e.kegId)??0,Date.parse(e.recordedAt)));
  return (k:Keg,capacityMl:number):Amount=>{
    if(k.status==='ready')return {basis:'sealed',remainingMl:capacityMl,observedAt:null};
    if(k.status==='hold')return {basis:'held',remainingMl:null,observedAt:null};
    const row=seen.get(k.id),measurement=row?.measurement,binding=active.get(k.id);
    if(count&&row&&measurement){
      const {ml,at,tap,sessionId,liters,status}=measurement,time=Date.parse(at);
      const validLocation=k.status==='active'
        ? !!binding&&binding.id===sessionId&&tap!==null&&(binding.tapSource!=='specified'||binding.tap===tap)
        : !binding&&tap===null;
      if(validLocation&&status===k.status&&row.tap===tap&&liters===k.liters&&
        Number.isSafeInteger(ml)&&ml>=0&&ml<=capacityMl&&time>=Date.parse(count.start)&&
        time<=(count.end?Date.parse(count.end):now)&&time<=now&&time<=Date.parse(row.at)&&
        time>=(lastMove.get(k.id)??0))
        return {basis:'measured',remainingMl:ml,observedAt:at};
    }
    // A previous return-to-storage estimate is stale the moment a keg is remounted.
    const manual=k.status==='partial'&&!binding&&!measurement&&/^([\d.]+) L（人工估计）$/.exec(k.remaining);
    if(manual){
      try {
        const ml=measuredMl(manual[1],k.liters);
        if(ml!==undefined)return {basis:'manual',remainingMl:ml,observedAt:null};
      } catch { /* Invalid historical notes are left unvalued. */ }
    }
    return {basis:'unknown',remainingMl:null,observedAt:null};
  };
}

function prorate(cents:number|null,ml:number|null,capacityMl:number) {
  if(cents===null||ml===null)return null;
  // Keep cent rounding exact even at the maximum supported volume and price.
  return Number((2n*BigInt(cents)*BigInt(ml)+BigInt(capacityMl))/(2n*BigInt(capacityMl)));
}

// A receipt may have been registered after the opening import but delivered on
// the same day. Names are only a review hint; they never select prices or merge rows.
function flagOpeningOverlap(s:Stock,rows:KegValue[]) {
  const kegs=new Map(s.kegs.map(k=>[k.id,k]));
  const names=new Map(s.beers.map(b=>[b.id,b.name.normalize('NFKC').toLowerCase()
    .split('(')[0].trim().split(/[\s—_-]+/)]));
  const byDay=new Map<string,{opening:KegValue[];receipt:KegValue[]}>();
  for(const v of rows) {
    const k=kegs.get(v.kegId)!;
    if(k.status!=='ready'||v.fullCents===null||v.fullCents===0)continue;
    const opening=k.openingInventory&&!k.purchaseId&&k.openingInventoryAt;
    const day=opening&&Number.isFinite(Date.parse(opening))?dayOf(opening):k.purchaseId?k.arrived:'';
    if(!day)continue;
    const key=[day,v.capacityMl,v.fullCents].join('|');
    const group=byDay.get(key)??{opening:[],receipt:[]};
    group[opening?'opening':'receipt'].push(v);
    byDay.set(key,group);
  }
  for(const {opening,receipt} of byDay.values())for(const a of opening)for(const b of receipt) {
    const first=kegs.get(a.kegId)!.beerId,second=kegs.get(b.kegId)!.beerId;
    const left=names.get(first),right=names.get(second);
    // Allow labels that differ only in the final style term, after at least
    // two identical parts (brewery and beer). Never match on brewery alone.
    if(first!==second&&(!left?.[0]||!right?.[0]||left.join(' ')!==right.join(' ')&&
      !(left.length>=3&&right.length>=3&&left.slice(0,-1).join(' ')===right.slice(0,-1).join(' '))))continue;
    (a.checkAgainst??=[]).push(b.kegId);
    (b.checkAgainst??=[]).push(a.kegId);
  }
}

export function inventoryValuation(s:Stock,doc:ImportedPrices|null,now=Date.now()) {
  const imports=importCosts(s,doc),priceOf=costReader(s,imports),volumeOf=volumeReader(s,now);
  const ids=new Set<string>();
  const rows:KegValue[]=s.kegs.filter(isPhysicalStock).map(k=>{
    const capacityMl=Math.round(k.liters*1000);
    if(ids.has(k.id)||!Number.isSafeInteger(capacityMl)||capacityMl<1)throw Error('实物桶号或容量无效');
    ids.add(k.id);
    const price=priceOf(k),volume=volumeOf(k,capacityMl);
    return {kegId:k.id,status:k.status,capacityMl,...price,...volume,
      remainingCents:prorate(price.fullCents,volume.remainingMl,capacityMl)};
  });
  flagOpeningOverlap(s,rows);
  return {importedAt:imports.importedAt,rows,totals:valueTotals(rows)};
}
