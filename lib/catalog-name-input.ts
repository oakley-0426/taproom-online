export type SearchHints={english?:string;brewery?:string;breweryEnglish?:string;originalDescription?:string;style?:string;origin?:string;abv?:string;notes?:string;context?:{field:number;value:string}[]};
export type NameQuery={name:string;quantity?:number;hints?:SearchHints};
export function searchHints(raw:unknown):SearchHints{
 if(raw===undefined)return {};
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('辅助搜索条件格式无效');
 const p=raw as Record<string,unknown>,hints:SearchHints={};
 for(const key of ['english','brewery','breweryEnglish','originalDescription','style','origin','abv','notes'] as const){
  const value=p[key];if(value===undefined)continue;
  if(typeof value!=='string'||value.length>500||/[\r\n\u0000]/.test(value))throw Error('辅助搜索条件无效');
  if(value.trim())hints[key]=value.trim();
 }
 if(p.context!==undefined){
  if(!Array.isArray(p.context)||p.context.length>30)throw Error('辅助搜索字段过多');
  hints.context=p.context.map(v=>{if(!v||!Number.isInteger(v.field)||v.field<1||v.field>27||[6,7,8,19,20,21,22,23,28,29].includes(v.field)||typeof v.value!=='string'||v.value.length>500||v.value.includes('\u0000'))throw Error('辅助搜索字段无效');return {field:v.field,value:v.value.trim()};}).filter(v=>v.value);
 }
 return hints;
}
export function parseNames(text:string):NameQuery[]{
 if(text.length>10000)throw Error('酒名清单过长');
 const lines=text.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);if(!lines.length||lines.length>20)throw Error('请填写1—20款酒，每行一款');
 return lines.map(line=>{const match=line.match(/\s*[*×]\s*(\d+)\s*(?:桶|瓶|罐|箱)?$/);const name=line.slice(0,match?.index??line.length).replace(/^\d+[.、]\s*/,'').trim();if(!name||name.length>300)throw Error('酒名须为1—300字');const quantity=match?Number(match[1]):undefined;if(quantity!==undefined&&(quantity<1||quantity>10000))throw Error('订购数量须为1—10000');return {name,quantity};});
}
