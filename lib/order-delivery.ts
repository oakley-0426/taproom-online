import type {Keg} from './domain';
import {optionalCalendarDate,type Purchase} from './procurement';

type Physical=Pick<Keg,'id'|'beerId'|'purchaseId'|'liters'|'arrived'>;
/** A receipt may have been entered days after arrival. Only the explicitly
 * linked physical deliveries establish the dates, even for identical beers. */
export function orderDelivery(p:Purchase,kegs:ReadonlyMap<string,Physical>){
 const dates=new Map<string,number>();
 let missing=0;
 for(const id of p.receiptIds){
  const keg=kegs.get(id);
  if(!keg||keg.purchaseId!==p.id||keg.beerId!==p.beerId||keg.liters!==p.liters||!keg.arrived){missing++;continue;}
  try{
   const day=optionalCalendarDate(keg.arrived,'实际到货日期');
   if(!day)missing++;
   else dates.set(day,(dates.get(day)||0)+1);
  }catch{missing++;}
 }
 const entries=[...dates].sort(([a],[b])=>a.localeCompare(b));
 const actual=entries.length===1&&!missing?entries[0][0]:
  [...entries.map(([day,n])=>day+' × '+n+' 桶'),...(missing?[missing+' 桶日期待补']:[])].join('、');
 const b=p.booking,source=b?.sourceKind==='seasonal-workbook'?b.sourceLogistics:undefined;
 const checked=source?.beerId===p.beerId&&(source.status==='到店'||source.status==='已订货')&&Number.isFinite(Date.parse(source.checkedAt))?
  {status:source.status,name:source.name,checkedAt:source.checkedAt}:undefined;
 return {actual,checked,range:b?.sourceArrivalRange||'',transit:p.logistics==='transit'};
}
