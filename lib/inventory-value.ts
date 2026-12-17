import {can,type PermissionSubject} from './permissions';
import type {Keg} from './domain';

export function canReadInventoryValue(user?:PermissionSubject|null) {
  return can(user,'inventory.view') && can(user,'purchase.view');
}

export const valueLabels = {
  order:'订单分摊', receipt:'系统进价', arrival:'期初到店估价',
  opening:'期初上枪估价', reserved:'预订报价估价', missing:'待核价',
} as const;
export type ValueSource = keyof typeof valueLabels;
export type KegValue = {
  kegId:string;
  status:Keg['status'];
  capacityMl:number;
  source:ValueSource;
  reason?:'link'|'amount'|'unpriced';
  fullCents:number|null;
  previousCents:number|null;
  remainingCents:number|null;
  remainingMl:number|null;
  basis:'sealed'|'measured'|'manual'|'unknown'|'held';
  observedAt:string|null;
  /** Other physical records to inspect, not a deduction or an identity match. */
  checkAgainst?:string[];
};
export const isEstimated = (v:KegValue)=>['arrival','opening','reserved'].includes(v.source);
export type ValueFilter = 'all'|'estimate'|'unpriced'|'different'|'unmeasured'|'overlap';
export function matchesValue(v:KegValue, filter:ValueFilter) {
  switch(filter) {
    case 'all': return true;
    case 'estimate': return isEstimated(v);
    case 'unpriced': return v.fullCents===null;
    case 'different': return v.previousCents!==null;
    case 'overlap': return !!v.checkAgainst?.length;
    case 'unmeasured': return v.basis==='unknown';
  }
}

function total(values:(number|null)[]) {
  let knownCents=0, missing=0;
  for(const cents of values) {
    if(cents===null) {missing++; continue;}
    if(!Number.isSafeInteger(cents)||cents<0||!Number.isSafeInteger(knownCents+cents)) throw Error('库存金额超出范围');
    knownCents+=cents;
  }
  return {count:values.length,missing,knownCents,cents:missing?null:knownCents};
}

/** Reuse the exact same arithmetic on the API and for subsets selected in stock. */
export function valueTotals(rows:KegValue[]) {
  const full=(list:KegValue[])=>total(list.map(r=>r.fullCents));
  const measuredAt=rows.flatMap(r=>r.observedAt?[r.observedAt]:[]).sort();
  return {
    full:full(rows), ready:full(rows.filter(r=>r.status==='ready')),
    active:full(rows.filter(r=>r.status==='active')),
    estimated:full(rows.filter(isEstimated)), system:full(rows.filter(r=>!isEstimated(r)&&r.fullCents!==null)),
    remaining:total(rows.map(r=>r.remainingCents)),
    different:rows.filter(r=>matchesValue(r,'different')).length,
    overlap:rows.filter(r=>matchesValue(r,'overlap')).length,
    unmeasured:rows.filter(r=>matchesValue(r,'unmeasured')).length,
    manual:rows.filter(r=>r.basis==='manual').length,
    held:rows.filter(r=>r.basis==='held').length,
    firstMeasurement:measuredAt.at(0)??null,lastMeasurement:measuredAt.at(-1)??null,
  };
}
export type InventoryValue = {
  revision:number;
  accountId:string;
  importedAt:string|null;
  rows:KegValue[];
  totals:ReturnType<typeof valueTotals>;
};
