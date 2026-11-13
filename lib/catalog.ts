import {optionalBeerBoard,type BeerBoardId} from './beer-board';
import type {MediaCandidate} from './catalog-media';
import type {SearchProResult} from './tencent-searchpro';
import type {ResearchReview} from './catalog-search';
import type {Store,Beer} from './domain';
import type {ImageInfo} from './catalog-adoption';
import {optionalPurchasePrice} from './procurement';
export const catalogFields=['酒名','酒精度','酒款介绍','Untappd 评分','原产地','英文酒名','酒标','酒体图','海报','供应商','杯型','售卖价格','易拉罐价格','会员杯提档','订货规格','采购价格','仓储','备用款','物流状态','上枪状态','黑板位置','生产日期','到期日期','填写人','父记录','进店价','微信酒单描述备注','备注','整桶库存','合计'];
export const masterFields=[2,3,5,6,8,10,11,12,13,26];
export const operationalFields=[19,20,21,22,28,29];
export type CatalogRow={board?:BeerBoardId|'';tags?:string[];ibu?:string;catalogInventory?:CatalogInventoryProjection;breweryEnglishName?:string;purchasePrice?:string|null;legacyPurchasePriceValues?:{values:[string,string];resolvedAt:string;resolvedBy:string};id:string;version:number;values:string[];beerId?:string;supplierId?:string;cupId?:string;quantity?:number;status?:string;sources?:{label:string;url:string}[];mediaCandidates?:MediaCandidate[];searchPro?:SearchProResult;review?:ResearchReview;referenceLabels?:Record<string,string>;brewery?:string;style?:string;origin?:string;styleLabel?:string;originLabel?:string;imageInfo?:Record<number,ImageInfo>};
export type CatalogInventoryProjection={availableReserve:number;reservedOutside:number|null;transitOutstanding:number|null;physicalTotal:number;unopened:number;asOfDay:string;lines:{purchaseId:string;submissionId?:string;itemId?:string;ordered:number;shipped:number|null;received:number;canceled:number;reservedOutside:number|null;transitOutstanding:number|null;needsReview:boolean}[];needsReview:boolean};
export const purchasePriceFields=[15,25] as const;
const pricePairEqual=(a:string[],b:string[])=>purchasePriceFields.every(index=>a[index]===b[index]);
/** Keep typing/draft strings intact; validation happens on explicit server save. */
export function linkCatalogPurchasePrice(values:string[],field:number,value:string){const next=[...values];if(purchasePriceFields.includes(field as 15|25))for(const index of purchasePriceFields)next[index]=value;else next[field]=value;return next;}
export function linkChangedCatalogPurchasePrices(incoming:string[],baseline:string[]){const changed=purchasePriceFields.filter(index=>incoming[index]!==baseline[index]);return changed.length===1?linkCatalogPurchasePrice(incoming,changed[0],incoming[changed[0]]):[...incoming];}
function canonicalPurchasePrice(value:string){const price=optionalPurchasePrice(value);if(!price)return '';const [whole,fraction='']=price.split('.'),tail=fraction.replace(/0+$/,'');return BigInt(whole).toString()+(tail?'.'+tail:'');}
export function catalogPurchasePriceState(values:string[]){const conflict=values[15]!==values[25];if(conflict)return {conflict:true,invalid:false,purchasePrice:null};try{return {conflict:false,invalid:false,purchasePrice:canonicalPurchasePrice(values[15])};}catch{return {conflict:false,invalid:true,purchasePrice:null};}}
/** Old clients may edit either alias. Unedited historical pairs are preserved verbatim. */
export function reconcileCatalogPurchasePrices(incoming:string[],baseline:string[]){
 const changed=purchasePriceFields.filter(index=>incoming[index]!==baseline[index]);
 if(!changed.length)return {values:[...incoming],changed:false,legacyConflict:baseline[15]!==baseline[25],purchasePrice:catalogPurchasePriceState(baseline).purchasePrice};
 const selected=canonicalPurchasePrice(incoming[changed[0]]);
 if(changed.length===2&&canonicalPurchasePrice(incoming[changed[1]])!==selected)throw Error('采购价格与进店价为同一进货价，两列本次修改不一致，请明确统一后保存');
 return {values:linkCatalogPurchasePrice(incoming,15,selected),changed:true,legacyConflict:baseline[15]!==baseline[25],purchasePrice:selected};
}
/** Three-way draft merges must treat the two aliases as one editable price. */
export function mergeCatalogPurchasePriceDraft(server:string[],local:string[],baseline:string[]|null){
 const mine=baseline?linkChangedCatalogPurchasePrices(local,baseline):[...local],changed=!baseline||!pricePairEqual(mine,baseline);
 return {values:changed?mine:[...server],conflict:changed&&!pricePairEqual(mine,server)&&(!baseline||!pricePairEqual(server,baseline))};
}
export type Cup={id:string;name:string};
/** A legacy name is only a fallback when it identifies exactly one option. */
export function catalogCupId(beer:Beer|undefined,row:CatalogRow,cups:Cup[]){
 if(!beer)return row.cupId||'';
 if(beer.catalogCupId)return cups.some(cup=>cup.id===beer.catalogCupId&&cup.name===beer.catalog?.['10'])?beer.catalogCupId:'';
 const name=beer.catalog?.['10']||'';if(!name)return '';
 if(row.cupId&&cups.some(cup=>cup.id===row.cupId&&cup.name===name))return row.cupId;
 const matches=cups.filter(cup=>cup.name===name);return matches.length===1?matches[0].id:'';
}
export function catalogValues(row:CatalogRow,s:Store,suppliers:{_id:unknown;name:string}[],cups:Cup[]){
 const v=[...row.values],b=s.beers.find(b=>b.id===row.beerId);
 if(b){v[0]=b.name;v[1]=b.abv;v[4]=b.origin;v[7]=b.catalog?.['7']??b.imageUrl??'';for(const i of masterFields)v[i]=b.catalog?.[String(i)]??'';
  const kegs=s.kegs.filter(k=>k.beerId===b.id),live=s.sessions.filter(x=>!x.end&&kegs.some(k=>k.id===x.kegId));
  v[19]=live.map(x=>`${String(x.tap).padStart(2,'0')}号${x.paused?'暂停':'上枪'}`).join('、')||'未上枪';v[20]=[...new Set(kegs.filter(k=>['ready','partial','active'].includes(k.status)).map(k=>k.slot).filter(Boolean))].join('、');
  for(const [i,key] of [[21,'produced'],[22,'expires']] as const)v[i]=[...new Set(kegs.filter(k=>['ready','partial','active','hold'].includes(k.status)).map(k=>k[key]))].join('、');
  v[28]=String(kegs.filter(k=>k.status==='ready').length);v[29]=String(kegs.filter(k=>['ready','partial','active','hold'].includes(k.status)).length);
 }
 if(row.supplierId)v[9]=suppliers.find(x=>String(x._id)===row.supplierId)?.name||'供应商已不可用';
 if(row.cupId&&!b)v[10]=cups.find(x=>x.id===row.cupId)?.name||'杯型已不可用';
 return v;
}
export function catalogBeer(values:string[],details:{board?:BeerBoardId|'';brewery:string;breweryEnglishName?:string;style:string;origin:string;styleLabel?:string;originLabel?:string;tags?:string[];ibu?:string},existing?:Beer){
 const catalog={...existing?.catalog};for(const i of [...masterFields,7])catalog[String(i)]=values[i];
 return {...details,...(optionalBeerBoard(details.board,existing?.board)!==undefined?{board:optionalBeerBoard(details.board,existing?.board)}:{}),tags:details.tags??existing?.tags??[],ibu:details.ibu??existing?.ibu,id:existing?.id,name:values[0],abv:values[1],catalog,...(values[7]!== (existing?.catalog?.['7']??existing?.imageUrl??'')&&(values[7]===''||/^\/api\/beer-images\/[a-f0-9-]{36}$/.test(values[7]))?{imageUrl:values[7]}:{})};
}
