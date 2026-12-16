import {dayOf,type Store} from './domain';

export type PreorderCapacityHistory = {
  liters: number;
  date: string;
  kind: 'purchase'|'receipt';
  reference: string;
};

type Candidate = PreorderCapacityHistory & {id:string;createdAt:string};

function latest(rows:Candidate[]):PreorderCapacityHistory|undefined {
  const compare = (a:string,b:string) => a===b ? 0 : a>b ? -1 : 1;
  const row = rows.sort((a,b)=>compare(a.date,b.date)||compare(a.createdAt,b.createdAt)||compare(a.id,b.id))[0];
  if(row) return {liters:row.liters,date:row.date,kind:row.kind,reference:row.reference};
}

export function validPreorderCapacity(liters:number):boolean {
  return Number.isFinite(liters)&&liters>0&&liters<=1000;
}

/** Purchases and physical kegs both store liters. An explicit mL source is normalized at import. */
export function preorderCapacityHistory(state:Pick<Store,'purchases'|'kegs'>,beerId:string) {
  if(!beerId)return;
  const purchases = state.purchases.flatMap((row):Candidate[]=>{
    if(row.beerId!==beerId||!validPreorderCapacity(row.liters)||row.count<=(row.booking?.cancelled??0))return [];
    const date = row.booking?.orderDate || (Number.isFinite(Date.parse(row.createdAt)) ? dayOf(row.createdAt) : '');
    if(!date)return [];
    return [{kind:'purchase',liters:row.liters,date,createdAt:row.createdAt,id:row.id,reference:row.orderRef?.number||row.id}];
  });
  return latest(purchases) ?? latest(state.kegs.flatMap((row):Candidate[]=>{
    if(row.beerId!==beerId||!validPreorderCapacity(row.liters)||!row.arrived||row.openingInventory||row.status==='voided')return [];
    return [{kind:'receipt',liters:row.liters,date:row.arrived,createdAt:'',id:row.id,reference:row.id}];
  }));
}
