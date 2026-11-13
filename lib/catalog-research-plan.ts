import {breweryOfficialHosts} from './catalog-media-sources';
import type {SearchHints} from './catalog-name-input';
export type ResearchTarget={english?:string;brewery?:string;breweryEnglishName?:string;breweryAliases?:string[];officialHost?:string;hints?:SearchHints};
export const normalizeIdentity=(value:string)=>value.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9\u4e00-\u9fff]/g,'');
/** Placeholder form values are absence of context, never part of a web query. */
export const researchHint=(value:string|undefined)=>value?.trim()&&!/^(?:待核实|待分类|未知|不详|未填写|n\/?a|unknown|tbd)$/i.test(value.trim())?value.trim():'';
const chineseText=/[\u4e00-\u9fff]/;
const styleFragment=/^(?:(?:hazy|west coast|east coast|new england|american|india|imperial|double|triple|session|dry hopped|pale|milk|pastry|sour|ddh|tdh|fruited)\s+)*(?:ipa|dipa|tipa|neipa|wcipa|xpa|apa|ipa ale|ale|lager|pilsner|pils|stout|porter|gose|sour|beer)(?:\s+[\d.]+)?$/i;

/** Strip units and packaging, leaving batch, vintage and recipe identifiers intact. */
function unpackedName(name:string){
 return name.normalize('NFKC')
  .replace(/\(\s*(?:桶装?|罐装?|瓶装?|keg|can|bottle)\s*\)/gi,' ')
  .replace(/\d+(?:\.\d+)?\s*(?:毫升|升|(?:ml|cl|l)(?![a-z]))(?:\s*(?:桶装|罐装|瓶装|[桶罐瓶](?![\u4e00-\u9fff])|\b(?:keg|can|bottle)\b))?/gi,' ')
  .replace(/\(\s*\)/g,' ').replace(/\s+/g,' ').trim();
}
function explicitResearchName(target:ResearchTarget){
 return unpackedName(researchHint(target.hints?.english))||unpackedName(researchHint(target.english));
}
export function primaryResearchName(name:string,target:ResearchTarget={}){
 const explicit=explicitResearchName(target);
 if(explicit)return explicit;
 const cleaned=unpackedName(name);
 if(!chineseText.test(cleaned))return cleaned;
 // An acronym like IPA in a Chinese product name is a style, not a bilingual alias.
 const breweryHints=[target.hints?.breweryEnglish,target.breweryEnglishName,target.hints?.brewery,target.brewery]
  .map(value=>normalizeIdentity(researchHint(value))).filter(Boolean);
 const versions=cleaned.match(/\d+/g)||[];
 const segments=cleaned.match(/\p{Script=Latin}[\p{Script=Latin}\p{M}0-9'’ &()./:+–—-]*/gu)||[];
 const aliases=segments.map(value=>value.trim().replace(/[\s:;/–—-]+$/g,''))
  .filter(value=>value.length>=3&&!styleFragment.test(value)&&!breweryHints.includes(normalizeIdentity(value))
   &&versions.every(version=>value.match(/\d+/g)?.includes(version)));
 return aliases.sort((a,b)=>b.length-a.length)[0]||cleaned;
}
/** The unmodified order description remains available as model context. */
export function focusedResearchName(name:string){
 const cleaned=unpackedName(name);
 const focused=cleaned.replace(/(?:印度淡色[艾爱]尔(?:啤酒)?|啤酒)\s*$/,'').trim();
 return focused.length>=2?focused:cleaned;
}
export function identityRatingQuery(name:string,brewery:string){return `${name.slice(0,200)} "${brewery.slice(0,200)}" site:untappd.com/b/ rating ratings`;}
export function researchQueries(name:string,target:ResearchTarget={}){
 const english=primaryResearchName(name,target),brewery=primaryResearchName(researchHint(target.hints?.breweryEnglish)||researchHint(target.breweryEnglishName)||researchHint(target.hints?.brewery)||researchHint(target.brewery));
 if(!english)throw Error('请补充酒款名称，容量或包装无法单独检索');
 const searchName=focusedResearchName(english);
 const primary=[searchName,brewery].filter(Boolean).join(' ');
 const officialHost=target.officialHost||(normalizeIdentity(brewery).includes('halfwaycrooks')?'halfwaycrooks.beer':normalizeIdentity(brewery).includes('hudsonvalley')?'hudsonvalleybrewery.com':normalizeIdentity(brewery).includes('beachwood')?'shop.beachwoodbrewing.com':normalizeIdentity(brewery)==='hongkongbeerco'?'hkbeerco.com':'');
 const auxiliary=[researchHint(target.hints?.style),researchHint(target.hints?.origin),researchHint(target.hints?.abv)?`${researchHint(target.hints?.abv)}% ABV`:''].filter(Boolean).join(' ').slice(0,100);
 const original=researchHint(target.hints?.originalDescription);
 const chineseOnly=chineseText.test(english),focused=focusedResearchName(name);
 const queries=[...(chineseOnly?[{purpose:'中文产品与原文身份',query:`${focused} 啤酒 英文名 酒厂`}]:[]),{purpose:'酒款、版本与产地',query:`${original||`"${searchName}"`} ${brewery} beer ABV IBU bitterness ingredients description country ${auxiliary}`.trim()},
  ...(!chineseOnly&&normalizeIdentity(unpackedName(name))!==normalizeIdentity(english)?[{purpose:'中文名称交叉核对',query:`${name} ${brewery} 啤酒`}]:[]),
  {purpose:'Untappd 评分',query:`${primary} rating ratings site:untappd.com/b/`},
  {purpose:'官网介绍与包装',query:`${primary} ${officialHost?`site:${officialHost}`:''} ingredients tasting notes IBU 苦度 can bottle`}];
 return queries.slice(0,4).map(plan=>({...plan,query:plan.query.slice(0,500)}));
}
export function imageResearchIdentity(name:string,target:ResearchTarget={},verified?:{name?:string;brewery?:string}){
 // Prefer supplied/saved English identity, then a verified source name. Never translate.
 const preferred=(values:string[])=>values.find(v=>/[A-Za-z]/.test(v)&&!chineseText.test(v))||values.find(Boolean)||'';
 const names=[explicitResearchName(target),focusedResearchName(primaryResearchName(name,target)),primaryResearchName(researchHint(verified?.name))];
 const breweries=[target.hints?.breweryEnglish,target.breweryEnglishName,target.hints?.brewery,target.brewery,verified?.brewery]
  .map(value=>primaryResearchName(researchHint(value)));
 return {name:preferred(names),brewery:preferred(breweries)};
}
export function imageResearchQueries(name:string,brewery:string){
 const identity=imageResearchIdentity(name,{brewery}),official=breweryOfficialHosts(identity.brewery)[0];
 // Keep the query broad so other product sources still fill missing categories.
 const source=' official brewery'+(official?` ${official}`:'');
 return [{purpose:'酒标／Logo及原图',query:`"${identity.name}" ${identity.brewery} beer label logo artwork image${source}`},{purpose:'罐瓶实拍与产品原图',query:`"${identity.name}" ${identity.brewery} beer can bottle product photo${source}`}].map(p=>({...p,query:p.query.slice(0,500)}));
}
export function targetMatches(draft:{name?:string;brewery?:string},target:ResearchTarget){
 const englishBrewery=researchHint(target.hints?.breweryEnglish)||researchHint(target.breweryEnglishName);
 const breweryHint=researchHint(target.hints?.brewery);
 const supplied=englishBrewery?[englishBrewery]:breweryHint?[breweryHint]:[target.brewery||'',...(target.breweryAliases||[])];
 const expected=supplied.map(researchHint).filter(Boolean).map(value=>normalizeIdentity(primaryResearchName(value)));
 const actual=normalizeIdentity(draft.brewery||''),isChinese=(value:string)=>/[\u4e00-\u9fff]/.test(value);
 // A Chinese-only brand hint is not an English alias. Let the evidence verifier
 // establish cross-language identity; exact checks still apply to supplied English names.
 const comparable=expected.filter(value=>isChinese(value)===isChinese(actual));
 const breweryOk=!expected.length||comparable.some(value=>value===actual)||!englishBrewery&&!comparable.length;
 const english=explicitResearchName(target);
 const nameOk=!english||normalizeIdentity(english)===normalizeIdentity(draft.name||'');
 return breweryOk&&nameOk;
}
