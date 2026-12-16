import {breweryOfficialHosts,publishedBreweryPrefix} from './catalog-media-sources';
import type {SearchHints} from './catalog-name-input';
export type ResearchTarget={english?:string;imageStyle?:string;brewery?:string;breweryEnglishName?:string;breweryAliases?:string[];officialHost?:string;hints?:SearchHints};
export const normalizeIdentity=(value:string)=>value.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9\u4e00-\u9fff]/g,'');
/** Placeholder form values are absence of context, never part of a web query. */
export const researchHint=(value:string|undefined)=>value?.trim()&&!/^(?:待核实|待分类|未知|不详|未填写|n\/?a|unknown|tbd)$/i.test(value.trim())?value.trim():'';
const chineseText=/[\u4e00-\u9fff]/;
const styleFragment=/^(?:(?:hazy|west coast|east coast|new england|american|india|imperial|double|triple|session|dry hopped|pale|milk|pastry|sour|ddh|tdh|fruited)\s+)*(?:ipa|dipa|tipa|neipa|wcipa|xpa|apa|ipa ale|ale|lager|pilsner|pils|stout|porter|gose|sour|beer)(?:\s+[\d.]+)?$/i;

/** Strip units and packaging, leaving batch, vintage and recipe identifiers intact. */
function unpackedName(name:string){
 return name.normalize('NFKC').replace(/\blPA\b/g,'IPA')
  .replace(/\(\s*(?:桶装?|罐装?|瓶装?|keg|can|bottle)\s*\)/gi,' ')
  .replace(/\d+(?:\.\d+)?\s*(?:毫升|升|(?:ml|cl|l)(?![a-z]))(?:\s*(?:桶装|罐装|瓶装|[桶罐瓶](?![\u4e00-\u9fff])|\b(?:keg|can|bottle)\b))?/gi,' ')
  .replace(/\(\s*\)/g,' ').replace(/\s+/g,' ').trim();
}
function explicitResearchName(target:ResearchTarget){
 return unpackedName(researchHint(target.hints?.english))||unpackedName(researchHint(target.english));
}
// A catalog entry can include a complete Latin name followed by the original
// kana spelling. Keep the latter for package verification, not a dangling "(".
export function packageSpelling(name:string){
 const match=name.normalize('NFKC').trim().match(/^([A-Za-z][A-Za-z0-9 '’&+.()/-]{4,})\s+\(([\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー・\s]{5,50})\)$/u);
 if(match&&/[ぁ-んァ-ヶ]/.test(match[2]))return {name:match[1].trim(),printed:match[2].replace(/\s+/g,'')};
}
export function primaryResearchName(name:string,target:ResearchTarget={}){
 const explicit=explicitResearchName(target);
 if(explicit)return explicit;
 const cleaned=unpackedName(name);
 const spelling=packageSpelling(cleaned);
 if(spelling)return spelling.name;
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
// A style is a usable product name only with a separate brewery credit.
// A language model's choice of brewer cannot disambiguate a bare style.
export function imageStyleOnly(name:string){
 const core=normalizeIdentity(primaryResearchName(name));
 return /^(?:(?:american|german|czech|english|newengland|hazy|westcoast|imperial|double|triple|dryhopped|milk|sweet|pale|india|golden|fruit|fruited|session|dark|light|premium|munich|bavarian|belgian|dry|sour){0,3}(?:beer|ale|lager|ipa|neipa|dipa|tipa|westcoastipa|stout|porter|pils|pilsner|kolsch|altbier|weissbier|hefeweizen|witbier|helles|festbier|marzen|oktoberfest|saison|gose|sour|lambic|cider|bock|doppelbock)|(?:德式|美式|捷克|比利时|英式|双倍|帝国|新英格兰|西海岸|节日|浑浊|牛奶|水果|酸){0,2}(?:啤酒|拉格|艾尔|世涛|世滔|皮尔森|科隆|西打|ipa))$/.test(core);
}
export function imageResearchIdentity(name:string,target:ResearchTarget={},verified?:{name?:string;brewery?:string}){
 // Prefer supplied/saved English identity, then a verified source name. Never translate.
 const preferred=(values:string[])=>values.find(v=>/[A-Za-z]/.test(v)&&!chineseText.test(v))||values.find(Boolean)||'';
 const names=[explicitResearchName(target),focusedResearchName(primaryResearchName(name,target)),primaryResearchName(researchHint(verified?.name))];
 const breweries=[target.hints?.breweryEnglish,target.breweryEnglishName,target.hints?.brewery,target.brewery,verified?.brewery]
  .map(value=>primaryResearchName(researchHint(value)));
 const product=packageSpelling(names[0])?names[0]:preferred(names);
 const brand=preferred(imageStyleOnly(product)?breweries.slice(0,-1):breweries);
 const prefix=publishedBreweryPrefix(product);
 // Use a registered label credit when the product already includes it.
 // Legal suffixes on a verified manufacturer can vary between publishers.
 // Do not shorten an unrelated brand, a location or a collaboration.
 const legalName=prefix&&brand.toLowerCase().startsWith(prefix.toLowerCase()+' ')&&
  /^(?:liquors?|spirits|brewery|beer|brewing)(?:\s+(?:co\.?|company))?(?:,?\s+(?:limited|ltd\.?))?$/i.test(brand.slice(prefix.length).trim());
 return {name:product,brewery:(!brand||chineseText.test(brand)||legalName)&&prefix?prefix:brand};
}
// Catalog imports often store "Brewery Product Style" as one English field.
// Remove only a trailing style, preserving years, batch numbers and recipe names.
export function imageNameCore(name:string){
 const raw=primaryResearchName(name);
 const normalized=raw.replace(/\bun\s+filtered\b/ig,'Unfiltered').replace(/\b(german|czech|american)\s*-\s*style\s+/ig,'$1 ').replace(/\s+double (west coast|new england|hazy|american) IPA$/i,(style)=>/^double\b|\sdouble\b/i.test(raw.slice(0,-style.length))?'':style);
 const core=normalized.replace(/\s+(?:(?:american|west coast|east coast|new england|hazy|sour|milk|pastry|fruited|german|czech|india|pale|golden|premium)\s+)*(?:ipa|ale|lager|stout|porter|pilsner|saison|sour|beer)$/i,'').trim().replace(/\s*[·|–—-]$/,'').trim();
 return normalizeIdentity(core).length>=5?core:raw;
}

export function imageResearchQueries(name:string,brewery:string){
 const identity=imageResearchIdentity(name,{brewery}),official=breweryOfficialHosts(identity.brewery)[0];
 // Keep the query broad so other product sources still fill missing categories.
 const core=imageNameCore(identity.name);
 const prefix=publishedBreweryPrefix(core);
 const credit=normalizeIdentity(identity.brewery).replace(/(?:brewingcompany|brewingco|brewery|brewing)$/,'');
 const short=prefix&&normalizeIdentity(prefix)===credit&&core.slice(prefix.length).trim().length>=5?core.slice(prefix.length).trim():core;
 const source=' official brewery'+(official?` ${official}`:'');
 const chinese=chineseText.test(identity.name);
 const compact=short!==identity.name&&short.length>=5&&(!/\b(?:IPA|lager|stout)$/i.test(identity.name)||short.split(/\s+/).length>1||!!prefix);
 const target='"'+(compact?short:identity.name)+'" '+identity.brewery;
 // Some publishers put the brewer after the release title. Preserve
 // every edition word in the package query, without forcing the two
 // names to be adjacent. This split does not authorize any image.
 const edition=core.match(/^([A-Za-z0-9+&.' -]{3,60}?)\s+((?:Double|Triple|Imperial|DDH|TDH)\s+[A-Za-z0-9+&.' -]{4,95})$/i);
 const separated=edition&&(!credit||credit===normalizeIdentity(edition[1]))&&!imageStyleOnly(edition[2]);
 let photo=target+' beer can bottle product photo'+source+(chinese?' 精酿啤酒 罐装 产品图':'');
 if(edition&&separated)photo='"'+edition[2]+'" "'+edition[1]+'" beer can';
 else if(prefix&&short!==core&&short.split(/\s+/).length>=3&&/\bIPA$/i.test(identity.name))photo='"'+short+'" '+prefix+' IPA beer';
 return [{purpose:'酒标／Logo及原图',query:target+' beer label logo artwork image'+source+(chinese?' 酒标':'')},{purpose:'罐瓶实拍与产品原图',query:photo}].map(p=>({...p,query:p.query.slice(0,500)}));
}
export function targetMatches(draft:{name?:string;brewery?:string},target:ResearchTarget){
 const englishBrewery=[target.hints?.breweryEnglish,target.breweryEnglishName].map(researchHint).find(value=>/[a-z]/i.test(value));
 const breweryHint=researchHint(target.hints?.brewery);
 const supplied=englishBrewery?[englishBrewery]:breweryHint?[breweryHint]:[target.brewery||'',...(target.breweryAliases||[])];
 const expected=supplied.map(researchHint).filter(Boolean).map(value=>normalizeIdentity(primaryResearchName(value)));
 const actual=normalizeIdentity(draft.brewery||''),isChinese=(value:string)=>/[\u4e00-\u9fff]/.test(value);
 // A Chinese-only brand hint is not an English alias. Let the evidence verifier
 // establish cross-language identity; exact checks still apply to supplied English names.
 const comparable=expected.filter(value=>isChinese(value)===isChinese(actual));
 const breweryOk=!expected.length||comparable.some(value=>value===actual)||!englishBrewery&&!comparable.length;
 const english=explicitResearchName(target);
 // An imported full name can repeat the exact brewery stored alongside it.
 // Match a separated credit only when that brewery itself has been supplied
 // and matched. Never drop any part of the product, style, year or batch.
 const parts=english.split(/\s+/),product=normalizeIdentity(draft.name||'');
 const credit=actual.replace(/(?:brewingcompany|brewingco|brewery|brewing|beercompany)$/,'');
 const separated=credit.length>=3&&product.length>=4&&comparable.includes(actual)&&
  !styleFragment.test(draft.name||'')&&parts.some((_,i)=>i>0&&normalizeIdentity(parts.slice(0,i).join(' '))===credit&&normalizeIdentity(parts.slice(i).join(' '))===product);
 const nameOk=!english||normalizeIdentity(english)===product||separated;
 return breweryOk&&nameOk;
}
