import {classifySale} from './youzan-product-match';
import {createHash} from 'node:crypto';
import type {ClientSession, Db} from 'mongodb';
import {authorizedTransaction, type AuthorizedActor} from './authorization';
import {type YouzanSalesOrder} from './youzan-client';
import {SyncProblem, validReportDay, youzanReportWindow} from './youzan-sync';

export const mappingPermissions = ['report.view','report.update','beer.view'] as const;
export type MappingPeriod = {fromDay: string; kind: 'beer'|'packaged'|'nonBeer'; beerId: string | null; cupMl: number | null};
export type MappingRecord = {_id: string; kind: 'mapping'; productId: string; skuId: string | null; version: number; periods: MappingPeriod[]};
type Product = {key: string; productId: string; skuId: string | null; title: string; sku: string; quantity: number; mixedLabels?: boolean};
export function salesMappingKey(productId?: string | null, skuId?: string | null) {
  if (typeof productId !== 'string' || !productId.trim()) return null;
  return createHash('sha256').update(JSON.stringify([productId, skuId || null])).digest('hex');
}
export function mappingOnDay(record: MappingRecord | null | undefined, day: string) {
  return record?.periods.reduce<MappingPeriod|null>((best,p) =>
    p.fromDay <= day && (!best || p.fromDay > best.fromDay) ? p : best, null) ?? null;
}
type Command = {day: string; key: string; version: number; kind: MappingPeriod['kind']; beerId: string | null; cupMl: number | null};
export function mappingCommand(body: unknown): Command {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new SyncProblem(400,'请选择待确认的订单商品。');
  const obj=body as Record<string,unknown>;
  const {day,key,version,kind}=obj, beerId=obj.beerId??null, cupMl=obj.cupMl??null;
  if (Object.keys(obj).some(k=>!['day','key','version','kind','beerId','cupMl'].includes(k)) ||
    typeof day!=='string' || !validReportDay(day) || typeof key!=='string' || !/^[0-9a-f]{64}$/.test(key) ||
    typeof version!=='number' || !Number.isSafeInteger(version) || version<0 ||
    (kind!=='beer' && kind!=='packaged' && kind!=='nonBeer') ||
    (beerId!==null && (typeof beerId!=='string' || !beerId || beerId.length>160)) ||
    (kind==='beer' && !beerId) || (kind==='nonBeer' && beerId!==null) ||
    (cupMl!==null && (typeof cupMl!=='number' || kind!=='beer' || !Number.isSafeInteger(cupMl) || cupMl<1 || cupMl>5000)))
    throw new SyncProblem(400,'请核对酒款、商品类型、杯型和营业日。');
  return {day,key,version,kind,beerId,cupMl};
}
export type DayOrder = {order:YouzanSalesOrder;canonical:boolean;refundCoverage?:{complete:boolean;refundIds:string[];orderUpdatedAt:string}};
export async function mappingDayOrders(db: Db, day: string, session?: ClientSession) {
  const window=await youzanReportWindow(db,day,Date.now());
  const orders=new Map<string,DayOrder>();
  const consume=(order:YouzanSalesOrder,canonical:boolean,refundCoverage?:DayOrder['refundCoverage'])=>{
    if(order.shopId!=='45713492') return;
    const prev=orders.get(order.tid);
    if (!prev || order.updatedAt>prev.order.updatedAt || (order.updatedAt===prev.order.updatedAt && canonical)) orders.set(order.tid,{order,canonical,refundCoverage});
  };
  const records=db.collection<{_id:string;kind:string;order:YouzanSalesOrder;refundCoverage?:DayOrder['refundCoverage']}>('youzan_sales_records');
  const dateTest={$gte:window.start,$lte:window.end};
  const timeFields=['createdAt','paidAt','updatedAt','items.orderedAt'];
  const legacy=db.collection<{_id:string;day:string;order:YouzanSalesOrder}>('youzan_report_orders');
  for await (const row of legacy.find({day,'order.shopId':'45713492'},{projection:{order:1},session})) consume(row.order,false);
  const ids=[...orders.keys()].map(tid=>'order/'+tid);
  // A newer canonical version may have removed a line or moved it to another day.
  const query={kind:'order','order.shopId':'45713492',$or:[...timeFields.map(k=>({['order.'+k]:dateTest})),...(ids.length ? [{_id:{$in:ids}}] : [])]};
  for await (const row of records.find(query,{projection:{order:1,refundCoverage:1},session})) consume(row.order,true,row.refundCoverage);
  return {orders,window};
}
export function itemInMappingDay(order:YouzanSalesOrder, item:YouzanSalesOrder['items'][number], window:{start:string;end:string}){
  const inside=(stamp?:string|null)=>!!stamp && stamp>=window.start && stamp<=window.end;
  return item.orderedAt ? inside(item.orderedAt) : [order.createdAt,order.paidAt,order.updatedAt].some(inside);
}
async function dayProducts(db:Db, day:string,session?:ClientSession){
  const {orders,window}=await mappingDayOrders(db,day,session);
  const products=new Map<string,Product>();
  for(const {order} of orders.values()){
    for(const item of order.items){
      if(!itemInMappingDay(order,item,window)) continue;
      const key=salesMappingKey(item.itemId,item.skuId);
      // A named variant with no stable variant ID cannot safely share a product-only mapping.
      if(!key || !item.itemId || (!item.skuId && item.skuName)) continue;
      const existing=products.get(key);
      if(existing) {
        existing.quantity+=item.quantity;
        if(existing.title!==item.title || existing.sku!==(item.skuName??'')) existing.mixedLabels=true;
      }
      else products.set(key,{key,productId:item.itemId,skuId:item.skuId||null,title:item.title,sku:item.skuName||'',quantity:item.quantity});
    }
  }
  return products;
}
export async function readSalesMappings(db:Db,day:string) {
  const products=await dayProducts(db,day);
  const records=await db.collection<MappingRecord>('youzan_sales_records').find({_id:{$in:[...products.keys()].map(k=>'mapping/'+k)},kind:'mapping'}).toArray();
  const byId=new Map(records.map(r=>[r._id,r]));
  const beers=await db.collection<{_id:string;name:string;brewery?:string;style?:string;styleLabel?:string}>('beers').find({},{projection:{name:1,brewery:1,style:1,styleLabel:1}}).sort({name:1,_id:1}).toArray();
  const catalog=beers.map(r=>({...r,id:r._id}));
  const choices=beers.map(r=>({id:r._id,name:r.name}));
  return {day,canEdit:true,beers:choices,products:[...products.values()].map(p=>{
    const record=byId.get('mapping/'+p.key);
    const mapping=mappingOnDay(record,day);
    const match=!p.mixedLabels?classifySale(catalog,p.title,p.sku):null;
    const automatic:Omit<MappingPeriod,'fromDay'>|null=!mapping&&match
      ?match.nonDraft?{kind:match.packaged?'packaged':'nonBeer',beerId:null,cupMl:null}
        :match.beer&&match.cupMl?{kind:'beer',beerId:match.beer.id,cupMl:match.cupMl}:null
      :null;
    return {...p,mapping,automatic,sourceMl:match?.sourceMl??null,matchedBeerId:match?.beer?.id??null,version:record?.version??0};
  }).sort((a,b)=>a.title.localeCompare(b.title,'zh-CN')||a.sku.localeCompare(b.sku,'zh-CN'))};
}
export async function writeSalesMapping(user:AuthorizedActor,command:Command){
  const {key,day,version,kind,beerId,cupMl}=command;
  try {
    return await authorizedTransaction(user,mappingPermissions,'youzan.sales.mapping',key,{day,kind,beerId,cupMl},async(db,session)=>{
      const product=(await dayProducts(db,day,session)).get(key);
      if(!product) throw new SyncProblem(409,'所选营业日的商品已变化，请刷新核对。');
      if(beerId && !await db.collection<{_id:string}>('beers').findOne({_id:beerId},{session,projection:{_id:1}}))
        throw new SyncProblem(400,'所选酒款主档已变更，请重新选择。');
      const records=db.collection<MappingRecord>('youzan_sales_records'), _id='mapping/'+key;
      const current=await records.findOne({_id,kind:'mapping'},{session});
      if((current?.version??0)!==version) throw new SyncProblem(409,'商品对应已由其他人更新，请刷新后重新核对。');
      const mapping:MappingPeriod={fromDay:day,kind,beerId,cupMl};
      const periods=[...(current?.periods??[]).filter(p=>p.fromDay!==day),mapping].sort((a,b)=>a.fromDay.localeCompare(b.fromDay));
      const record:MappingRecord={_id,kind:'mapping',productId:product.productId,skuId:product.skuId,periods,version:version+1};
      if(current){
        const result=await records.replaceOne({_id,version},record,{session});
        if(result.matchedCount!==1) throw new SyncProblem(409,'商品对应已变化，请刷新。');
      }else await records.insertOne(record,{session});
      return {day,key,version:record.version,mapping};
    });
  } catch(error) {
    if((error as {code?:number})?.code===11000)throw new SyncProblem(409,'商品对应已由其他人建立，请刷新。');
    throw error;
  }
}
