import type {Db, ClientSession} from 'mongodb';
import type {Beer} from './domain';
import type {LifecyclePlan} from './lifecycle-types';
import {isDeepStrictEqual} from 'node:util';

type Variant = {id:string; name:string; priceCents:number; available:boolean; barcode?:string};
type Product = {_id:string; name:string; groups:string[]; status:'pending'|'off'|'active'|'soldOut'; source:'prepared'|'manual'|'youzan'; variants:Variant[]; version:number; beerId?:string|null; imageUrl?:string; preparation?:Record<string,string>; preparedPrices?:{cupId:string;cupPrice:number;canPrice:number}};
const products = (db:Db) => db.collection<Product>('table_order_products');
export class MenuIssue extends Error { constructor(message:string, readonly status=400){super(message);} }
function check(value:unknown, message:string, status=400): asserts value {
  if(!value) throw new MenuIssue(message,status);
}
function bounded(value:unknown,max:number) {
  return typeof value==='string' && value.trim().length>0 && value.length<=max && !/[\u0000-\u001f\u007f]/.test(value);
}
function amount(value:unknown){return Number.isSafeInteger(value) && Number(value)>=0 && Number(value)<=999999999;}
function toCents(value:unknown) {
  check(typeof value==='string' && /^\d{1,7}(?:\.\d{1,2})?$/.test(value),'售价须为非负金额，最多两位小数');
  const cents=Math.round(Number(value)*100);
  check(amount(cents),'售价超出范围');
  return cents;
}
function view(p:Product) {
  return {id:p._id,name:p.name,groups:p.groups,status:p.status,source:p.source,version:p.version,
    beerId:p.beerId,imageUrl:p.imageUrl,variants:p.variants.map(v=>({id:v.id,name:v.name,priceCents:v.priceCents,available:v.available}))};
}
export async function queryMenu(db:Db,query:URLSearchParams) {
  if(query.get('linkChoices')==='1') {
    const rows=await db.collection('beers').find({},{projection:{name:1,brewery:1}}).sort({name:1,_id:1}).toArray();
    return {beers:rows.map(row=>({id:String(row._id),name:row.name,brewery:row.brewery}))};
  }
  const q=(query.get('q')||'').trim(),group=query.get('group')||'',beerId=query.get('beerId'),page=Number(query.get('page')||1);
  check(q.length<=160 && group.length<=120 && (!beerId||bounded(beerId,200)) && Number.isSafeInteger(page)&&page>0&&page<=100000,'查询条件无效');
  const active=query.get('manage')==='1'?{}:{status:'active' as const,'variants.available':true};
  const search=q?new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i'):null;
  const filter={...active,...(group?{groups:group}:{}),...(beerId?{beerId}:{}),...(search?{$or:[{name:search},{'variants.name':search},{barcode:q},{'variants.barcode':q}]}:{})};
  const coll=products(db),pageSize=30;
  const [rows,total,names,declared]=await Promise.all([coll.find(filter).sort({name:1,_id:1}).skip((page-1)*pageSize).limit(pageSize).toArray(),coll.countDocuments(filter),coll.distinct('groups',active),db.collection('table_order_groups').find({}).sort({position:1}).toArray()]);
  return {products:rows.map(view),total,page,pageSize,groups:[...new Set([...declared.map(g=>String(g.name)),...names.sort()])]};
}
export async function lookupOrderSku(db:Db,session:ClientSession,productId:string,skuId:string) {
  const p=await products(db).findOne({_id:productId,status:'active'},{session});
  const sku=p?.variants.find(v=>v.id===skuId && v.available && amount(v.priceCents));
  return p&&sku?{name:p.name,spec:sku.name,unitPriceCents:sku.priceCents}:null;
}
export function menuCommand(value:any) {
  check(value&&bounded(value.id,250)&&Number.isSafeInteger(value.version)&&value.version>=0,'商品编号或版本无效');
  check(bounded(value.name,180)&&Array.isArray(value.groups)&&value.groups.length>0&&value.groups.length<=30&&value.groups.every((s:unknown)=>bounded(s,120)),'请输入商品名称、分组');
  check(['off','active','soldOut','pending'].includes(value.status),'状态无效');
  check(Array.isArray(value.variants)&&value.variants.length>0&&value.variants.length<=100,'请填写 1 至 100 个规格');
  const ids=new Set<string>();
  const variants:Variant[]=value.variants.map((v:any)=>{
    check(v&&bounded(v.id,250)&&!ids.has(v.id)&&bounded(v.name,160)&&amount(v.priceCents)&&typeof v.available==='boolean','请核对规格编号、名称与售价');
    ids.add(v.id);
    return {id:v.id,name:v.name.trim(),priceCents:v.priceCents,available:v.available};
  });
  check(value.beerId===undefined||value.beerId===null||bounded(value.beerId,200),'酒款编号无效');
  return {beerId:value.beerId as string|null|undefined,id:value.id as string,version:value.version as number,name:value.name.trim() as string,groups:[...new Set<string>(value.groups.map((g:string)=>g.trim()))],status:value.status as Product['status'],variants};
}
export async function saveMenuProduct(db:Db,session:ClientSession,cmd:ReturnType<typeof menuCommand>) {
  const coll=products(db),old=await coll.findOne({_id:cmd.id},{session});
  check(old||/^(?:manual[-:])?[a-f0-9-]{36}$/i.test(cmd.id),'新商品编号无效');
  check(old?.source!=='prepared'||old.status!=='pending'||cmd.status==='pending','准备中的酒款首次上枪后才可上架');
  check(cmd.status!=='pending'||old?.source==='prepared'&&old.status==='pending','待上架仅用于尚未首次上枪的准备商品');
  if(old?.source==='youzan') check(old.variants.every(v=>cmd.variants.some(s=>s.id===v.id)),'请保留有赞原规格，可将其设为不可点');
  const variants=cmd.variants.map(v=>({...old?.variants.find(s=>s.id===v.id),...v}));
  if(cmd.beerId!==undefined){
    check(old?.source==='youzan','仅有赞商品可调整关联酒款');
    if(cmd.beerId)check(await db.collection<{_id:string}>('beers').findOne({_id:cmd.beerId},{session,projection:{_id:1}}),'关联酒款已不存在');
  }
  const fields={...(cmd.beerId!==undefined?{beerId:cmd.beerId}:{}),name:cmd.name,groups:cmd.groups,status:cmd.status,variants};
  if(old?.version===cmd.version+1 && Object.entries(fields).every(([k,v])=>isDeepStrictEqual(v,old[k as keyof Product]))) return view(old);
  check((old?.version||0)===cmd.version,'商品已更新，请重新读取',409);
  const row:Product={...old,_id:cmd.id,source:old?.source||'manual',version:cmd.version+1,...fields};
  if(old)await coll.replaceOne({_id:cmd.id,version:cmd.version},row,{session});
  else await coll.insertOne(row,{session});
  return view(row);
}

export async function confirmMenuPreparation(db:Db,session:ClientSession,plan:LifecyclePlan,beer:Beer,options?:Record<string,unknown>) {
  const coll=products(db),old=await coll.findOne({beerId:beer.id,source:'prepared'},{session});
  // An imported SKU's identity and price stay attached to its original product.
  if(!old && await coll.findOne({beerId:beer.id,source:'youzan'},{session,projection:{_id:1}}))return;
  check(options===undefined||options!==null&&typeof options==='object'&&!Array.isArray(options),'点单商品参数无效');
  const name=options?.name||old?.name||beer.name;
  const groups=options?.group?[options.group]:old?.groups||['生啤'];
  check(bounded(name,180)&&groups.every(g=>bounded(g,120)),'点单显示名或分组无效');
  // Older life-cycle records can lack a usable menu price. An information-only
  // confirmation must still work without publishing an unpriced SKU.
  if(!plan.cup?.pricingCupId||!plan.pricing?.storePrice||!plan.pricing.canPrice)return;
  const preparedPrices={cupId:plan.cup.pricingCupId,cupPrice:toCents(plan.pricing.storePrice),canPrice:toCents(plan.pricing.canPrice)};
  const variants=old?.variants.slice()||[];
  function updatePrice(id:string,name:string,cents:number) {
    const i=variants.findIndex(v=>v.id===id);
    if(i<0)variants.push({id,name,priceCents:cents,available:true});
    else variants[i]={...variants[i],name,priceCents:cents};
  }
  if(!isDeepStrictEqual(old?.preparedPrices,preparedPrices)){
    const oldCup=old?.preparedPrices?.cupId;
    if(oldCup&&oldCup!==preparedPrices.cupId){
      const i=variants.findIndex(v=>v.id===oldCup);
      if(i>=0)variants.splice(i,1);
    }
    updatePrice(preparedPrices.cupId,plan.cup.catalogCupName,preparedPrices.cupPrice);
    updatePrice('CAN','易拉罐',preparedPrices.canPrice);
  }
  const member=options?.memberPrice;
  if(member!==undefined && member!=='')updatePrice('MEMBER440','会员杯（440）',toCents(member));
  if(member===''){
    const i=variants.findIndex(v=>v.id==='MEMBER440');
    if(i>=0)variants.splice(i,1);
  }
  const mounted=!old && await db.collection('tap_sessions').findOne({beerId:beer.id},{session,projection:{_id:1}});
  const row:Product={_id:old?._id||'prepared:'+beer.id,source:'prepared',version:(old?.version||0)+1,beerId:beer.id,
    preparedPrices,name:String(name).trim(),groups:groups.map(g=>String(g).trim()),variants,status:old?.status||(mounted?'active':'pending'),
    imageUrl:beer.catalog?.['7']||beer.imageUrl||'',preparation:{brewery:beer.brewery,style:beer.styleLabel||beer.style,origin:beer.originLabel||beer.origin,abv:beer.abv,description:beer.catalog?.['2']||''}};
  if(old) await coll.replaceOne({_id:old._id},row,{session});
  else await coll.insertOne(row,{session});
}
export async function openPreparedMenu(db:Db,session:ClientSession,beerIds:string[]) {
  if(beerIds.length) await products(db).updateMany({beerId:{$in:beerIds},source:'prepared',status:'pending'},{$set:{status:'active'},$inc:{version:1}},{session});
}
