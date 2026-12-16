import {publishedBreweryPrefix,breweryOfficialHosts,publicSourceUrl} from './catalog-media-sources';
import {imageNameCore,normalizeIdentity,primaryResearchName,researchHint,packageSpelling,imageStyleOnly} from './catalog-research-plan';

// Work with explicit edition markers in titles, alt text and individual filenames.
// Do not scan a full article (which may compare years) or a dated upload directory.
const editions=[
 /\b(?:sin gluten|gluten free|glutenfrei|sans gluten)\b|无麸质|无谷蛋白/i,
 /\b(?:sin filtrar|un\s*filtered|unfiltered edition)\b|未过滤|无过滤/i,
 /\bwhole\s*cone\b|整穗酒花/i,
 /\b(?:hyperboost|dry hopped edition)\b/i,
 /\b(?:original export|export (?:only|edition|version))\b|出口版|外销版/i,
 /\b(?:fresh|wet) hop(?:s|ped)?\b|鲜酒花|湿酒花/i,
 /\b(?:non alcoholic|alcohol free|zero alcohol|sin alcohol|0[.,]0)\b|无醇|无酒精/i,
 /\b(?:barrel aged|bourbon barrel|oak aged)\b|桶陈|桶藏/i,
 /\b(?:ddh|double dry hopped)\b|双倍干投/i,
 /\b(?:tdh|triple dry hopped)\b|三倍干投/i,
 /\b(?:double(?! dry hopped)|dipa|imperial)\b|双倍(?!干投)|帝国/i,
 /\b(?:triple(?! dry hopped)|tipa)\b|三倍(?!干投)/i,
 /\b(?:anniversary|limited edition|special edition|hdhc)\b|周年|限定版|特別版|特别版/i,
];
export function conflictingImageEdition(text:string,requested:string){
 if(!requested||!text)return false;
 const clean=(s:string)=>s.normalize('NFKC').replace(/[-_]+/g,' ');
 const expected=clean(requested),actual=clean(text);
 if(editions.some(test=>test.test(actual)&&!test.test(expected)))return true;
 const years=(s:string):string[]=>s.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g)||[];
 const wanted=years(expected);
 if(wanted.length&&years(actual).some(year=>!wanted.includes(year)))return true;
 const batch=(s:string)=>s.match(/(?:\b(?:batch|vol\.?|edition|v)\s*#?\s*|第\s*)(\d+)\b/i)?.[1];
 return !!batch(actual)&&batch(actual)!==batch(expected);
}

// Printed Spanish star counts are also written with digits, e.g. “5 Estrellas”.
// Limit this equivalence to the complete phrase, never a batch or vintage.
export const imageSpelling=(text:string)=>text.replace(/\bcinco\s+estrellas\b/gi,'5 Estrellas');
// Require compatible printed styles when both are present. Missing style
// text is common on small labels and does not itself identify another beer.
export function conflictingImageStyle(text:string,requested:string){
 const style=(value:string)=>value.replace(/india pale ale/ig,'IPA').replace(/\bpils\b/ig,'pilsner')
  .match(/\b(ipa|pilsner|stout|porter|saison|lager|ale)\s*$/i)?.[1].toLowerCase();
 const actual=style(text),expected=style(requested);
 return !!actual&&!!expected&&actual!==expected;
}
export function imageFilenameText(url:string){
 try{return decodeURIComponent(new URL(url).pathname.split('/').pop()||'').replace(/[-_+]/g,' ');}catch{return '';}
}

export function imageBrandName(brewery:string){
 // Cross-script aliases also appear in published brewery credits.
 const text=primaryResearchName(researchHint(brewery));
 const prefix=publishedBreweryPrefix(text);
 if(prefix&&/^beer$/i.test(text.slice(prefix.length).trim()))return prefix;
 if(/^(?:18号|拾捌(?:号酒馆|精酿)|十八号(?:酒馆)?|no\.?\s*18(?: brewing(?: & co\.?)?)?)$/i.test(text))return 'No.18';
 return text.replace(/^brauerei\s+/i,'').replace(/\s+(?:(?:beer|brewing)\s+(?:company|co\.?)|brewery|breweries|brewing|beer\s+co\.?)$/i,'').trim();
}

// A publisher may credit the brewery separately from the full product name.
// Require a whole prefix and no abbreviated words. The caller must check the
// corresponding brewery credit in the same page title or search evidence.
export function creditedImageName(name:string,brewery:string){
 const core=imageNameCore(name),pieces=core.split(/\s+/),brand=normalizeIdentity(imageBrandName(brewery));
 if(brand.length<3)return '';
 for(let i=1;i<pieces.length;i++){
  if(normalizeIdentity(pieces.slice(0,i).join(' '))!==brand)continue;
  const product=pieces.slice(i).join(' ');
  if(normalizeIdentity(product).length<6)return '';
  // Unfiltered can be a style description after a named whole-cone release.
  // Retain the release marker, never fall back to the base beer.
  return /\bwhole\s*cone\b/i.test(product)?product.replace(/\s+unfiltered$/i,''):product;
 }
 return '';
}

// Compact filenames are useful only when the entire published stem equals the
// requested product plus an explicit media type. A substring is not an identity.
export function namedImageFile(url:string,name:string,brewery:string){
 const match=imageFilenameText(url).match(/^(.+?)(label|artwork|can|bottle)\.(?:jpe?g|webp|png)$/i);
 if(!match)return;
 const stem=normalizeIdentity(match[1]),brand=normalizeIdentity(imageBrandName(brewery));
 const names=[normalizeIdentity(name),normalizeIdentity(imageNameCore(name))];
 if(!names.some(n=>n.length>=7&&(stem===n||!!brand&&stem===brand+n)))return;
 return /label|artwork/i.test(match[2])?6:7;
}

export function imageBrandMatches(text:string,brand:string){
 if(!brand)return false;
 if(brand==='No.18')return /18号|拾捌(?:号酒馆|精酿)|十八号|\bno\.?\s*18\b/i.test(text);
 const words=(s:string)=>s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
 const expected=words(brand),actual=' '+words(text)+' ';
 if(!expected)return /[\u4e00-\u9fff]/.test(brand)&&normalizeIdentity(text).includes(normalizeIdentity(brand));
 return actual.includes(' '+expected+' ')||actual.includes(' '+expected.replace(/ /g,'')+' ');
}
// Some saved product names omit the brewer. Use an exact title credit
// only for matching images, never to populate the catalog or text evidence.
// A reviewed brewery domain and a second publisher must agree independently.
export function corroboratedImageBrewery(pages:{url:string;label:string}[],name:string){
 const wanted=normalizeIdentity(imageNameCore(name));
 if(wanted.length<8||imageStyleOnly(name))return '';
 const credits=new Map<string,{brand:string;hosts:Set<string>;official:boolean}>();
 for(const page of pages){
  if(!publicSourceUrl(page.url))continue;
  const [product,maker]=page.label.split(/\s+[|·–—-]\s+/);
  if(!maker||normalizeIdentity(product)!==wanted)continue;
  const brand=imageBrandName(maker),key=normalizeIdentity(brand);
  if(key.length<4||!breweryOfficialHosts(brand).length)continue;
  const u=new URL(page.url),host=u.hostname.replace(/^www\./,'');
  const item=credits.get(key)||{brand,hosts:new Set<string>(),official:false};
  item.hosts.add(host);
  if(breweryOfficialHosts(brand).includes(host)&&normalizeIdentity(u.pathname.split('/').filter(Boolean).at(-1)||'')===wanted)item.official=true;
  credits.set(key,item);
 }
 const unique=[...credits.values()].filter(c=>c.official&&c.hosts.size>=2);
 return unique.length===1?unique[0].brand:'';
}
// A bilingual title can link a romanized product to the original script
// printed on its package. Require the complete product and two distinct
// publishers. This is only a clue for vision, never sufficient for adoption.
export function publishedImageAliases(pages:{label:string;url:string}[],name:string,brewery:string){
 const spelling=packageSpelling(name);
 if(spelling)return [spelling.printed];
 const brand=normalizeIdentity(imageBrandName(brewery)),full=normalizeIdentity(name);
 const product=brand&&full.startsWith(brand)?full.slice(brand.length):full;
 if(brand.length<3||product.length<8)return [];
 const sources=new Map<string,Set<string>>();
 for(const page of pages){
  const match=page.label.normalize('NFKC').trim().match(/^(.+?)\s*(?:\(([\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー・]{4,36})\)|\/\s*([\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー・]{4,36}))$/u);
  if(!match||![product,full].includes(normalizeIdentity(match[1])))continue;
  const text=match[2]||match[3];
  if(!/[ぁ-んァ-ヶ]/.test(text)||/^(?:クラフト)?(?:ビール|ラガー|エール|スタウト|ピルスナー)$/.test(text))continue;
  const hosts=sources.get(text)||new Set<string>();
  hosts.add(new URL(page.url).hostname.replace(/^www\./,''));
  sources.set(text,hosts);
 }
 const aliases=[...sources].filter(([,hosts])=>hosts.size>=2).map(([text])=>text);
 return aliases.length===1?aliases:[];
}
