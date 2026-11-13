import {styles} from './domain';
import {optionName} from './catalog-options';

export const origins=['中国','日本','欧洲','美洲','其他','未知'];
export type ClassificationKind='style'|'origin'|'brewery';
export type ClassificationOption={kind:ClassificationKind;name:string;base:string};
export function classificationBasePatch(kind:'style'|'origin',base:string){
 return kind==='style'?{style:base,styleLabel:undefined}:{origin:base,originLabel:undefined};
}
export function classificationOption(value:unknown):ClassificationOption{
 if(!value||typeof value!=='object')throw Error('新增选项格式错误');
 const p=value as Record<string,unknown>,name=optionName(p.name);
 if(!['style','origin','brewery'].includes(String(p.kind)))throw Error('请选择有效的选项类型');
 const kind=p.kind as ClassificationKind,base=kind==='brewery'?'':String(p.base||'');
 const choices=kind==='style'?styles:kind==='origin'?origins:[];
 if(kind!=='brewery'&&!choices.includes(base))throw Error('请选择所属基础分类');
 if(kind!=='brewery'&&choices.includes(name))throw Error('该名称已有基础选项，请直接选择');
 return {kind,name,base};
}
export function selectedClassificationLabel(kind:'style'|'origin',base:string,label:unknown,options:ClassificationOption[]){
 // MongoDB may encode optional undefined fields as null; both mean no label.
 if(label===undefined||label===null||label==='')return '';
 const name=optionName(label);
 const bases=kind==='style'?styles:origins;
 if(name===base&&bases.includes(base))return '';
 const option=options.find(o=>o.kind===kind&&o.name===name);
 if(!option||option.base!==base)throw Error(classificationIssue(kind,base,name,options));
 return name;
}

/** The editor and API share the same catalogue mapping; labels never decide slot rules. */
export function classificationChoices(kind:'style'|'origin',options:ClassificationOption[]){
 return [...(kind==='style'?styles:origins).map(value=>({value,label:value})),...options.filter(o=>o.kind===kind).map(o=>({value:o.name,label:`${o.name} · ${o.base}`}))];
}
export function classificationPatch(kind:'style'|'origin',value:string,options:ClassificationOption[]){
 const option=options.find(o=>o.kind===kind&&o.name===value);
 return kind==='style'?{style:option?.base||value||'待分类',styleLabel:option?.name||''}:{origin:option?.base||value||'未知',originLabel:option?.name||''};
}
/** Incoming source descriptions require an exact registered choice. Unknown text
 * stays visible as an unresolved label until the user selects or registers it. */
export function classificationAdoption(kind:'style'|'origin',value:string,options:ClassificationOption[]){
 const name=value.trim(),bases=kind==='style'?styles:origins;
 if(!name||bases.includes(name)||options.some(o=>o.kind===kind&&o.name===name))return classificationPatch(kind,name,options);
 return kind==='style'?{style:'待分类',styleLabel:name}:{origin:'未知',originLabel:name};
}
export function classificationIssue(kind:'style'|'origin',base:string,label:unknown,options:ClassificationOption[]){
 const title=kind==='style'?'酒型':'产地',bases=kind==='style'?styles:origins;
 if(!bases.includes(base))return `${title}“${base}”不是有效基础分类，请选择已有分类或登记详细选项。`;
 if(label===undefined||label===null||label==='')return '';
 const name=typeof label==='string'?label.trim():'';
 if(name===base)return '';
 const option=options.find(o=>o.kind===kind&&o.name===name);
 if(!option)return `${title}“${name}”尚未登记，选项与基础分类不匹配；请选择已有选项，或新增并指定所属基础分类。`;
 if(option.base!==base)return `${title}“${name}”属于“${option.base}”，与当前基础分类不匹配（当前“${base}”）；请重新选择该选项。`;
 return '';
}
