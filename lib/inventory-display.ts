import {isAvailableReserve, type Beer, type Keg} from './domain';

/** Physical stock includes held/expired/undated kegs until their explicit exit. */
export function isPhysicalStock(keg: Pick<Keg,'status'>) {
  return ['ready','active','partial','hold'].includes(keg.status);
}
export function physicalStockCount(kegs: Pick<Keg,'status'>[]) {
  return kegs.filter(isPhysicalStock).length;
}
export function stockOverview(kegs:Keg[],today:string,beerId?:string|null) {
  const current=kegs.filter(k=>(!beerId||k.beerId===beerId)&&isPhysicalStock(k));
  const available=current.filter(k=>isAvailableReserve(k,today));
  const undated=available.filter(k=>!k.expires).length;
  return {physical:current.length,available:available.length,undated,dated:available.length-undated};
}
export function matchingStock(kegs: Keg[], beers: Beer[], filter: string, query: string, today: string) {
  const names = new Map(beers.map(beer=>[beer.id,beer.name]));
  const search = query.trim().toLocaleLowerCase();
  return kegs.filter(keg=>(filter==='all'||filter==='physical'&&isPhysicalStock(keg)||filter==='available'&&isAvailableReserve(keg,today)
    ||filter==='undated'&&!keg.expires&&isAvailableReserve(keg,today)||keg.status===filter)
    && `${keg.id} ${names.get(keg.beerId)||keg.beerId} ${keg.slot}`.toLocaleLowerCase().includes(search));
}
/** Display grouping never mutates or merges independent inventory records. */
export function groupStock(kegs: Keg[]) {
  const groups = new Map<string,Keg[]>();
  for(const keg of kegs) {
    const group = groups.get(keg.beerId);
    if(group) group.push(keg); else groups.set(keg.beerId,[keg]);
  }
  return [...groups].map(([beerId,kegs])=>({beerId,kegs}));
}
