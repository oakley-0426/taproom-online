import {styles} from './domain';
import {optionName} from './catalog-options';
import type {SearchOutcome} from './catalog-search';

// Legacy storage codes are still read by slot rules. They are never a list of dropdown options.
export const origins=['中国','日本','欧洲','美洲','其他','未知'];
export type ClassificationKind='style'|'origin'|'brewery';
export type ClassificationOption={kind:ClassificationKind;name:string;base:string};
type Tag='style'|'origin';
const empty=(kind:Tag)=>kind==='style'?'待分类':'未知';
const codes=(kind:Tag)=>kind==='style'?styles:origins;
export function classificationBasePatch(kind:Tag,base:string){
 return kind==='style'?{style:base,styleLabel:undefined}:{origin:base,originLabel:undefined};
}
const aliases:Record<Tag,Record<string,string>>={
 origin:{us:'美国',usa:'美国',unitedstates:'美国',unitedstatesofamerica:'美国',美利坚合众国:'美国',uk:'英国',unitedkingdom:'英国',greatbritain:'英国',china:'中国',prc:'中国',中国大陆:'中国',japan:'日本',germany:'德国',belgium:'比利时',canada:'加拿大',australia:'澳大利亚',newzealand:'新西兰',netherlands:'荷兰',france:'法国',italy:'意大利',spain:'西班牙',denmark:'丹麦',sweden:'瑞典',norway:'挪威',poland:'波兰',southkorea:'韩国'},
 style:{hazyipa:'浑浊ipa',双倍浑浊印度淡色艾尔:'双倍浑浊ipa',doublehazyipa:'双倍浑浊ipa',hazydoubleipa:'双倍浑浊ipa',westcoastipa:'西海岸ipa',americanipa:'美式ipa',doubleipa:'双倍ipa',dipa:'双倍ipa',tripleipa:'三倍ipa',tipa:'三倍ipa',stout:'世涛',porter:'波特',lager:'拉格',pilsner:'皮尔森',saison:'赛松',paleale:'淡色艾尔',goldenale:'金色艾尔'}
};
export function classificationKey(kind:ClassificationKind,name:string){
 if(kind==='brewery')return name.normalize('NFC').toLowerCase();
 const key=name.normalize('NFKC').toLowerCase().replace(/[\s.·_‐‑–—-]+/gu,'');
 return Object.hasOwn(aliases[kind],key)?aliases[kind][key]:key;
}
export function classificationOption(value:unknown):ClassificationOption{
 if(!value||typeof value!=='object')throw Error('新增选项格式错误');
 const p=value as Record<string,unknown>,name=optionName(p.name);
 if(p.kind!=='style'&&p.kind!=='origin'&&p.kind!=='brewery')throw Error('请选择有效的选项类型');
 const kind=p.kind;
 if(kind==='brewery')return {kind,name,base:''};
 if(!classificationKey(kind,name)||name===empty(kind))throw Error('请填写明确的'+(kind==='style'?'酒型':'产地')+'名称');
 // Old clients may supply a storage code. Flat options need only a name.
 const legacy=String(p.base||'');
 if(legacy&&!codes(kind).includes(legacy))throw Error('历史分类无效');
 if(legacy&&codes(kind).includes(name)&&name!==legacy)throw Error('历史分类与名称不一致');
 return {kind,name,base:legacy||(codes(kind).includes(name)?name:empty(kind))};
}
export function selectedClassificationLabel(kind:Tag,base:string,label:unknown,options:ClassificationOption[]){
 if(label===undefined||label===null||label==='')return '';
 const name=optionName(label);
 if(name===base&&codes(kind).includes(base))return '';
 const issue=classificationIssue(kind,base,name,options);
 if(issue)throw Error(issue);
 return name;
}
export function classificationChoices(kind:Tag,options:ClassificationOption[]){
 const seen=new Set<string>();
 return options.flatMap(o=>{
  if(o.kind!==kind)return [];
  const key=classificationKey(kind,o.name);
  if(!key||seen.has(key))return [];
  seen.add(key);return [{value:o.name,label:o.name}];
 });
}
export function classificationValue(kind:Tag,base?:string,label?:string){
 return label||(!base||base===empty(kind)?'':base);
}
export function classificationPatch(kind:Tag,value:string,options:ClassificationOption[]){
 const option=options.find(o=>o.kind===kind&&o.name===value);
 const base=option?.base||(codes(kind).includes(value)?value:empty(kind)),name=option?.name||value;
 const label=name===base?'':name;
 return kind==='style'?{style:base,styleLabel:label}:{origin:base,originLabel:label};
}
export function classificationAdoption(kind:Tag,value:string,options:ClassificationOption[]){
 const name=value.trim(),key=classificationKey(kind,name);
 const match=options.find(o=>o.kind===kind&&classificationKey(kind,o.name)===key);
 return classificationPatch(kind,match?.name||name,options);
}
export function classificationIssue(kind:Tag,base:string,label:unknown,options:ClassificationOption[]){
 const title=kind==='style'?'酒型':'产地';
 if(!codes(kind).includes(base))return '请重新选择'+title;
 if(label===undefined||label===null||label===''||label===base)return '';
 const name=typeof label==='string'?label.trim():'';
 const option=options.find(o=>o.kind===kind&&o.name===name);
 if(!option)return `${title}“${name}”尚未登记，请选择已有选项或新增。`;
 if(option.base!==base)return `${title}“${name}”的历史分类为“${option.base}”，基础分类不匹配，请重新选择该选项。`;
 return '';
}
export function verifiedClassifications(outcome:SearchOutcome){
 if(outcome.review?.identity!=='matched'||outcome.execution?.kind==='failed')return [];
 return (['style','origin'] as const).flatMap(kind=>{
  const proofs=kind==='style'?outcome.styleEvidence||[]:outcome.review!.evidence.filter(e=>e.field===4);
  const valid=proofs.filter(e=>e.state==='needs_review'&&e.sourceValidated===true&&e.quote.trim()&&outcome.sources.some(s=>s.url===e.url));
  if(!valid.length||proofs.some(e=>e.state==='conflict')||new Set(valid.map(e=>classificationKey(kind,e.value))).size!==1)return [];
  const name=valid[0].value.trim();
  if(!name||name.length>100||/[\r\n\u0000;；?？|<>]|不确定|待核|可能|未知|待分类|不详|^(?:其他|无|unknown|n\/a|null|none)$/i.test(name)||!classificationKey(kind,name))return [];
  return [{kind,name}];
 });
}
export function fillMissingClassifications(row:{style?:string;origin?:string;styleLabel?:string;originLabel?:string},options:ClassificationOption[]){
 const patch:{style?:string;origin?:string;styleLabel?:string;originLabel?:string}={};
 for(const o of options)if(o.kind!=='brewery'&&!classificationValue(o.kind,row[o.kind],o.kind==='style'?row.styleLabel:row.originLabel))
  Object.assign(patch,classificationPatch(o.kind,o.name,options));
 return patch;
}
