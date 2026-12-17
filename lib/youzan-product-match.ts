import {catalogCupPricingId} from './cup-template-link';
import {pricingConfiguration} from './pricing';

const cups = pricingConfiguration().cups;
const normalizeName = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
type CatalogBeer = {name:string; brewery?:string; style?:string; styleLabel?:string};

// Only confirmed, single-serving POS names. A number in an arbitrary discount
// or bundle is not evidence of volume. Membership status affects price only.
export function storeServing(sku:string) {
  const normalized=normalizeName(sku).replace(/^(?:售卖杯型|杯型|规格):/,'');
  if (/^会员折扣(?:440|\(440\))(?:ml|毫升)?$/.test(normalized) || /^会员折扣\(440(?:ml|毫升)\)$/.test(normalized))
    return {name:'会员杯',cupMl:440};
  if (/^收腰拉格杯(?:270|\(270\))(?:ml|毫升)?$/.test(normalized) || /^收腰拉格杯\(270(?:ml|毫升)\)$/.test(normalized))
    return {name:'收腰拉格杯',cupMl:270};
  return null;
}

// Exact menu labels, never infer a classification from zero price or a missing SKU.
const operatorRows=new Set(['石头','石头-分项','小郭','小郭-分项','小郭-收桌','小郭-500款','补单-不打']);
const nonBeerRows=new Set(['餐具','半斤八两烤肉','半斤八两烤肉(辣)','红薯条','美式粗薯','墨西哥辣椒圈',
  '牛肉酱玉米片','手工生煎肠','酸黄瓜','香辣酥','炸鸡翅(小份)','炸鸡翅(大份)',
  '虾仁意面','黑橄榄','火腿奶酪冷盘(小份)','芥末章鱼','三文鱼三明治','鲜柠乳酸菌气泡水(无醇)',
  '火腿沙拉','香辣鸡米花','番茄tapas','气泡水-晚','鸡胸肉沙拉','意大利肉酱面','(晚)冰拿铁',
  '塞亚去核黑橄榄','烟熏三文鱼沙拉']);
export function storeNonBeer(title:string,sku:string) {
  const name=normalizeName(title),spec=normalizeName(sku);
  if(name==='vip会员身份证'&&(!spec||spec===name))return '会员服务';
  if (spec && spec!=='件') return null;
  if (operatorRows.has(name)) return '操作员信息';
  if (nonBeerRows.has(name)) return '餐食与餐具';
  return null;
}

export function uniqueBeerMatch<T extends CatalogBeer>(beers: readonly T[], title: string): T | null {
  const name = normalizeName(title);
  if (!name) return null;
  const matches = beers.filter(beer => {
    if(normalizeName(beer.name)===name) return true;
    // The POS also uses "brewery + short name + style". Require the entire label.
    if(!beer.brewery || !beer.name) return false;
    const prefix=normalizeName(beer.brewery+beer.name);
    const styles=[beer.style, beer.styleLabel];
    if(prefix==='18号跳东湖' && beer.style==='美式IPA') styles.push('IPA');
    return styles.some(style=>!!style && prefix+normalizeName(style)===name);
  });
  return matches.length === 1 ? matches[0] : null;
}

// Only a single serving is eligible. In particular a glass supplied with a bottle
// or a set is not a serving specification, even if its size is explicit.
export const packagedSale = (text:string) => /易拉罐|瓶装|罐装|听装|(?:瓶|罐|听)(?:$|[\s）)]|装)|\b(?:bottles?|cans?)\b/i.test(text);
export const ambiguousSale = (text:string) => /整桶|桶装|组合|套装|套餐|礼盒|赠|附送|买.*送|换购|周边|杯具|空杯|不含|不带|不送|无需|不要|非杯|无杯/i.test(text);
const otherSale = /瓶|罐|听装|整桶|桶装|组合|套装|套餐|礼盒|赠|附送|买.*送|换购|周边|杯具|空杯|不含|不带|不送|无需|不要|非杯|无杯|[×*x]\s*\d|\d\s*[×*x]|(?:bottles?|cans?|packs?)\b/i;

export function saleCupSpec(sku: string): {cupMl: number | null} | null {
  const text = sku.normalize('NFKC').trim().replace(/^(?:售卖杯型|杯型|规格)\s*:\s*/, '');
  if (!text || otherSale.test(text)) return null;
  const serving=storeServing(text);
  if(serving) return {cupMl:serving.cupMl};

  // A normalized alias may be followed by a parenthetical synonym, as in 标准杯（直杯）.
  const synonyms = /^([^()]+杯)\s*\(([^()]+杯)\)$/.exec(text);
  if (synonyms) {
    const first = catalogCupPricingId({id:'', name:synonyms[1]});
    const second = catalogCupPricingId({id:'', name:synonyms[2]});
    return first && first === second ? {cupMl:cups[first].nominalMl} : null;
  }

  // Store SKUs use both 特酷杯（375） and 直筒高脚杯355. A bare trailing
  // number only confirms a known shape's nominal size.
  const match = /^([\p{Script=Han}a-zA-Z]*杯)\s*(?:\(\s*([1-9]\d{0,3})\s*(?:ml|毫升)?\s*\)|([1-9]\d{0,3})\s*(ml|毫升)?)?$/iu.exec(text);
  if (!match) return null;
  const shape = match[1];
  const alias = catalogCupPricingId({id:'', name:shape});
  const amount = match[2] || match[3] ? Number(match[2] ?? match[3]) : null;
  if (amount !== null && amount > 5000) return null;
  if (alias) {
    const nominal = cups[alias].nominalMl;
    return amount === null || amount === nominal ? {cupMl:nominal} : null;
  }
  return {cupMl:match[2] || match[4] ? amount : null};
}

export function explicitCupMl(text: string): number | null {
  const value = text.normalize('NFKC');
  if (otherSale.test(value)) return null;
  const found = new Set<number>();
  for (const part of value.split(/[｜|,，;；:：/（）()\[\]]/)) {
    const token = part.trim();
    const alias = catalogCupPricingId({id:'', name:token});
    if (alias) {
      found.add(cups[alias].nominalMl);
      continue;
    }
    const size = /^(?:[^\d]*杯\s*)?([1-9]\d{0,3})\s*(?:ml|毫升)$/i.exec(token);
    if (size && Number(size[1]) <= 5000) {
      found.add(Number(size[1]));
      continue;
    }
    if (/\d\s*(?:ml|毫升|L\b|升)/i.test(token)) return null;
    // A parenthetical capacity may contradict an alias elsewhere in the same SKU.
    if (/^[1-9]\d{0,3}$/.test(token) && found.size && !found.has(Number(token))) return null;
  }
  return found.size === 1 ? [...found][0] : null;
}

type ProductMapping={kind:'beer'|'nonBeer'|'packaged';beerId:string|null;cupMl:number|null};
export function classifySale<T extends CatalogBeer & {id:string}>(beers:readonly T[],title:string,sku:string,period?:ProductMapping|null) {
  const spec=saleCupSpec(sku);
  const ambiguous=!period && (ambiguousSale(sku)||(!spec&&ambiguousSale(title)));
  const nonBeer=period ? period.kind==='nonBeer' : !!storeNonBeer(title,sku);
  const packaged=period ? period.kind==='packaged' : !nonBeer&&!ambiguous&&packagedSale(sku+' '+title);
  const nonDraft=packaged||nonBeer;
  const beer=nonDraft || ambiguous ? null : period
    ? beers.find(b=>b.id===period.beerId)??null : uniqueBeerMatch(beers,title);
  const serving=storeServing(sku);
  const sourceMl=nonDraft||ambiguous ? null : spec?.cupMl??explicitCupMl(sku)??explicitCupMl(title);
  const cupMl=sourceMl??(period?.kind==='beer'?period.cupMl:null);
  // A retired special size cannot be reconstructed from the normal glass.
  const allowPrepared=!/(?:\d|杯|毫升|\bml\b)/.test(normalizeName(sku));
  return {packaged,nonDraft,beer,ambiguous,sourceMl,cupMl,cupName:serving?.name,allowPrepared};
}
