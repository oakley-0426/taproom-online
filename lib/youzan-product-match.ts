import {catalogCupPricingId} from './cup-template-link';
import {pricingConfiguration} from './pricing';

const cups = pricingConfiguration().cups;
const normalizeName = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

export function uniqueBeerMatch<T extends {name: string}>(beers: readonly T[], title: string): T | null {
  const name = normalizeName(title);
  if (!name) return null;
  const matches = beers.filter(beer => normalizeName(beer.name) === name);
  return matches.length === 1 ? matches[0] : null;
}

// Only a single serving is eligible. In particular a glass supplied with a bottle
// or a set is not a serving specification, even if its size is explicit.
export const packagedSale = (text:string) => /瓶装|罐装|听装|(?:瓶|罐|听)(?:$|[\s）)]|装)|\b(?:bottles?|cans?)\b/i.test(text);
export const ambiguousSale = (text:string) => /整桶|桶装|组合|套装|套餐|礼盒|赠|附送|买.*送|换购|周边|杯具|空杯|不含|不带|不送|无需|不要|非杯|无杯/i.test(text);
const otherSale = /瓶|罐|听装|整桶|桶装|组合|套装|套餐|礼盒|赠|附送|买.*送|换购|周边|杯具|空杯|不含|不带|不送|无需|不要|非杯|无杯|[×*x]\s*\d|\d\s*[×*x]|(?:bottles?|cans?|packs?)\b/i;

export function saleCupSpec(sku: string): {cupMl: number | null} | null {
  const text = sku.normalize('NFKC').trim().replace(/^(?:售卖杯型|杯型|规格)\s*:\s*/, '');
  if (!text || otherSale.test(text)) return null;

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
