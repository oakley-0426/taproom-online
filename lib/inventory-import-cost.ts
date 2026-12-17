import {createHash} from 'node:crypto';
import type {Keg,Store} from './domain';
import type {Purchase} from './procurement';
import {purchaseAmountCents} from './paid-unit-price';

type RecordRow = {record_id:string;fields:Record<string,unknown>};
type ImportView = {name:string;viewId:string;rows:RecordRow[]};
export type ImportedPrices = {
  kind:string; importedToLedger:boolean; sourceTime:Date|string; rowCount:number;
  source:{table:string;at:string;views:ImportView[]};
};
type Price = {source:'arrival'|'opening'|'reserved';fullCents:number};
type Quote = {id:string;key:string;name:string;cents:number|null;spec:string;units:unknown};
type Result = {importedAt:string|null;byKeg:Map<string,Price>};
const unavailable=():Result=>({importedAt:null,byKeg:new Map()});
function quote(table:string,view:string,r:RecordRow):Quote {
  const f=r.fields, id=r.record_id;
  const name=Array.isArray(f.酒名)?f.酒名.map(item=>item?.text).join(''):f.酒名;
  return {id,key:createHash('sha256').update([table,view,id].join('|')).digest('hex').slice(0,32),
    name:typeof name==='string'?name.trim():'',cents:purchaseAmountCents(String(f.采购价格)),
    spec:String(f.订货规格).trim().toUpperCase(),units:f.整桶库存};
}
function matches(q:Quote,k:Keg) {
  return q.cents!==null && q.cents>0 && q.name!=='' && q.spec===k.liters+'L';
}

/** This is the dated ledger import. No calls to Feishu and no price writes on reads. */
export function importCosts(s:Pick<Store,'beers'|'kegs'|'purchases'|'events'>,doc:ImportedPrices|null):Result {
  if(!doc || doc.kind!=='feishu.bitable.records.search' || doc.importedToLedger!==true ||
    typeof doc.source?.table!=='string' || !doc.source.table || !Array.isArray(doc.source.views)) return unavailable();
  const {views,at,table}=doc.source, time=Date.parse(at);
  if(!Number.isFinite(time)||new Date(doc.sourceTime).getTime()!==time||
    views.some(v=>!v?.viewId||!Array.isArray(v.rows))||
    views.reduce((n,v)=>n+v.rows.length,0)!==doc.rowCount) return unavailable();
  const quotes=(name:string)=>{
    const list=views.filter(v=>v.name===name);
    if(list.length!==1)return [];
    const view=list[0],seen=new Set<string>(),result:Quote[]=[];
    for(const row of view.rows) {
      if(!row?.fields || typeof row.record_id!=='string' || !row.record_id || seen.has(row.record_id))return [];
      seen.add(row.record_id);
      result.push(quote(table,view.viewId,row));
    }
    return result;
  };
  const arrivals=quotes('到店酒款'), board=quotes('上枪酒款'), reserved=quotes('预订酒款');
  const byKeg=new Map<string,Price>();
  const byArrival=new Map(arrivals.map(q=>[q.id,q]));
  const byBeer=new Map(s.beers.map(b=>[b.id,b]));
  const byPurchase=new Map<string,Purchase>(s.purchases.map(p=>[p.id,p]));
  const openings=new Set(s.events.filter(e=>e.type==='feishuBoardOpening'&&Date.parse(e.recordedAt)===time).map(e=>e.kegId));
  const used=new Map<string,number>();
  for(const k of s.kegs) if(k.feishuArrivalRecordId)used.set(k.feishuArrivalRecordId,(used.get(k.feishuArrivalRecordId)??0)+1);
  const originalBoard=new Map<string,Keg[]>();
  for(const k of s.kegs) {
    if(k.purchaseId) {
      const p=byPurchase.get(k.purchaseId), b=p?.booking;
      if(!p||b?.sourceKind!=='seasonal-workbook'||!b.sourceRow||!Number.isInteger(b.sourceRow))continue;
      const q=reserved[b.sourceRow-1];
      if(q&&p.orderRef?.id==='seasonal-'+q.key&&matches(q,k)&&purchaseAmountCents(b.sourceQuotedPrice)===q.cents)
        byKeg.set(k.id,{source:'reserved',fullCents:q.cents!});
      continue;
    }
    if(k.openingInventory&&k.feishuArrivalRecordId) {
      const q=byArrival.get(k.feishuArrivalRecordId);
      if(q&&Date.parse(k.openingInventoryAt||'')===time&&matches(q,k)&&
        Number.isSafeInteger(q.units)&&Number(q.units)>=used.get(q.id)!)
        byKeg.set(k.id,{source:'arrival',fullCents:q.cents!});
      continue;
    }
    if(!openings.has(k.id)) continue;
    const beer=byBeer.get(k.beerId);
    const candidates=board.filter(q=>{
      if(!matches(q,k))return false;
      if(k.beerId==='feishu-opening-beer-'+q.key)return true;
      // A resident beer has no import-derived ID. Require its complete label AND
      // a received order for the same SKU and size at the same unit cost.
      return beer&&beer.id.startsWith('fixed-')&&[beer.brewery,beer.name,beer.style].every(Boolean)&&
        [beer.brewery,beer.name,beer.style].join(' ')===q.name&&s.purchases.some(p=>
          p.beerId===k.beerId&&p.liters===k.liters&&p.count>0&&p.booking?.lineAmountCents===q.cents!*p.count&&
          p.receiptIds.some(id=>s.kegs.some(r=>r.id===id&&r.purchaseId===p.id&&r.beerId===p.beerId&&r.liters===p.liters)));
    });
    if(candidates.length===1) {
      const id=candidates[0].id;
      originalBoard.set(id,[...(originalBoard.get(id)??[]),k]);
    }
  }
  for(const q of board) {
    const kegs=originalBoard.get(q.id);
    if(kegs?.length===1)byKeg.set(kegs[0].id,{source:'opening',fullCents:q.cents!});
  }
  return {importedAt:new Date(time).toISOString(),byKeg};
}
