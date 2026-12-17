import type {Beer} from './domain';
import type {ManualBeerImageRow} from './manual-beer-image';

const compact=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[\s·•]+/gu,'');
const makerKeys=(text:string)=>[text,...text.split(/[（）()／/]/)].map(compact).filter(key=>key&&!['待核实','待确认','未知'].includes(key));
const cleanName=(text:string)=>compact(text).replace(/(?:\(桶\)|桶装|\(keg\))?(?:\d+(?:\.\d+)?(?:l|升))?(?:\(桶\)|桶装|\(keg\))$/u,'').replace(/(?:\(桶\)|桶装|\(keg\))\d+(?:\.\d+)?(?:l|升)$/u,'');
function variants(text:string,makers:string[]){
 const raw=cleanName(text);
 return [raw,...makers.filter(m=>m.length>=2&&raw.startsWith(m)).map(m=>raw.slice(m.length))].filter(Boolean);
}
type Identification={name:string;brewery:string};
export type ImageBeerMatch={beerId:string;newBeer?:Identification;recognizedBeer?:Identification};

// A style is a search hint, never sufficient evidence of a catalog identity.
const styleHints:Record<string,RegExp>={
 '黑啤':/黑啤|黑生|黑拉格|世涛|波特|schwarzbier|darklager|stout|porter/u,
 '白啤':/白啤|小麦|witbier|weissbier/u,
 '小麦':/小麦|weizen|wheat|witbier/u,
 '拉格':/拉格|lager/u,
 '世涛':/世涛|stout/u,
 'ipa':/ipa|印度淡色艾尔/u,
};
export function suggestedImageBeers(input:Identification,beers:Beer[],linked:ReadonlySet<string>){
 const key=cleanName(input.name),maker=makerKeys(input.brewery);
 if(key.length<2)return [];
 const hint=Object.hasOwn(styleHints,key)?styleHints[key]:undefined;
 return beers.flatMap(beer=>{
  const makers=[...makerKeys(beer.brewery),...makerKeys(beer.breweryEnglishName||'')];
  if(maker.length&&!makers.some(m=>maker.includes(m)))return [];
  const labels=[beer.name,beer.catalog?.['5']||''];
  const names=labels.flatMap(n=>variants(n,makers));
  const style=compact([beer.name,beer.style,beer.styleLabel].join(' '));
  const score=names.includes(key)?100:labels.some(n=>n.split(/[\s·•/()（）-]+/).map(compact).includes(key))?80:
    names.some(n=>n.includes(key))?60:hint?.test(style)?20:0;
  return score?[{beer,linked:linked.has(beer.id),score:score+(linked.has(beer.id)?(hint?90:15):0)}]:[];
 }).sort((a,b)=>b.score-a.score||a.beer.name.localeCompare(b.beer.name,'zh-CN')).slice(0,4);
}

/** Only an unambiguous catalog identity may bind a line. Keep vintage and version in the name. */
export function imageBeerMatch(input:Identification,beers:Beer[],canCreate:boolean,shorthand=false):ImageBeerMatch{
 const original={name:input.name.trim(),brewery:input.brewery.trim()};
 const requested=makerKeys(input.brewery);
 const exact:Beer[]=[];
 let uncertain=false;
 for(const beer of beers){
  const makers=[...makerKeys(beer.brewery),...makerKeys(beer.breweryEnglishName||'')];
  const compatible=!requested.length||requested.some(k=>makers.includes(k));
  const names=[beer.name,beer.catalog?.['5']||''].flatMap(name=>variants(name,makers));
  const inputs=variants(input.name,requested.length?requested:makers);
  const same=inputs.some(name=>names.includes(name));
  if(same&&compatible)exact.push(beer);
  else if(same||compatible&&inputs.some(name=>names.some(candidate=>name.length>=2&&candidate.length>=2&&(name.includes(candidate)||candidate.includes(name)))))uncertain=true;
 }
 const generic=!requested.length&&Object.hasOwn(styleHints,cleanName(original.name));
 if(!generic&&exact.length===1)return {beerId:exact[0].id,newBeer:undefined,recognizedBeer:undefined};
 const identifiable=!!original.name&&!/^(?:未知|待核实|未识别|不详|unknown|[?？-]+)$/i.test(original.name);
 return canCreate&&identifiable&&!exact.length&&!uncertain&&!generic&&!shorthand
   ?{beerId:'',newBeer:original,recognizedBeer:undefined}
   :{beerId:'',newBeer:undefined,recognizedBeer:original};
}

export function amountCents(value:string|undefined):number|null{
 if(!value||!/^\d{1,10}(?:\.\d{1,2})?$/.test(value))return null;
 const [whole,fraction='']=value.split('.');
 const cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 return cents>0?cents:null;
}
export function moneyText(cents:number|null){
 return cents===null?'':(cents/100).toFixed(2).replace(/\.00$/,'');
}
export function unitTotal(row:{count:string;purchasePrice?:string;labelPrice?:string}){
 const unit=amountCents(row.purchasePrice||row.labelPrice);
 return unit&&/^\d+$/.test(row.count)&&Number(row.count)>0&&Number(row.count)<=100?unit*Number(row.count):null;
}
export function recognizedLine(row:ManualBeerImageRow,beers:Beer[],canCreate:boolean,onlyRowTotal?:string){
 const stated=amountCents(row.lineAmount);
 const calculated=unitTotal(row);
 const explicit=stated??amountCents(onlyRowTotal);
 const conflict=!!(stated&&calculated&&row.purchasePrice&&stated!==calculated);
 // Keep a printed line total exact. Never divide and round-trip it through the barrel count.
 return {...imageBeerMatch(row,beers,canCreate,!!row.chatText),count:row.count,liters:row.liters,chatText:row.chatText,
   lineAmount:moneyText(explicit??calculated),unitPrice:explicit===null?row.purchasePrice||row.labelPrice:'',
   amountConflict:conflict?'原图的折后单价与本款合计不一致，请修正实付金额或留空。':''};
}
