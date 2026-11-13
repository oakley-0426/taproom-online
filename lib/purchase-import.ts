import {readDelimited} from './catalog-material';
import type {Beer} from './domain';

export const PURCHASE_IMPORT_MAX_ROWS = 20;
export type PurchaseImportDraftRow = {
  id:string; raw:string; name:string; brewery:string; liters:string; count:string;
  purchasePrice:string; priceBasis:'per-keg'|'line-total'|'unknown';
  packaging:'keg'|'unsupported'|'unknown'; warnings:string[];
};
export type PurchaseImportAnalysis = {rows:PurchaseImportDraftRow[]; unassigned:string[]};
export type PurchaseImportSourceKind = 'local-image'|'feishu-approval';
// A future trusted Feishu adapter must verify tenant, definition and final status
// before passing attachment bytes into the same local intake. Client requests
// cannot assert this provenance or execute instructions printed in an image.
export type FeishuPurchaseImportReference = {
  kind:'feishu-approval'; approvalCode:string; instanceCode:string; attachmentId:string;
};
type Field = 'name'|'brewery'|'capacity'|'quantity'|'unit'|'price'|'total';
type Column = {field:Field; unit?:'ml'|'l'; keg?:boolean; perKeg?:boolean; unitPrice?:boolean};
type Values = Partial<Record<Field,string>>;
const numberPattern = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
const compact = (s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
const clean = (s:string,n=300)=>s.normalize('NFKC').trim().slice(0,n);
const amount = (s:string)=>{
  const value=s.normalize('NFKC').replace(/[,\s￥¥]/g,'').replace(/(?:人民币|元|CNY|RMB)/gi,'');
  if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(value))return '';
  const [whole,fraction]=value.split('.');
  return `${BigInt(whole)}${fraction!==undefined?'.'+fraction:''}`;
};
function column(label:string):Column|undefined{
  const key=compact(label);
  if(['酒名','酒款','酒款名称','品名','产品','产品名称','商品名称','名称','beer','beername','英文名称'].includes(key))return {field:'name'};
  if(['酒厂','厂牌','酿造厂','品牌','brewery'].includes(key))return {field:'brewery'};
  if(/^(?:规格|容量|每桶容量|桶容量|订货规格|采购规格|毫升数|毫升|ml|升|liters|volume)(?:ml|l|毫升|升)?$/.test(key))return {field:'capacity',unit:/ml|毫升/.test(key)?'ml':/(?:l|升)$/.test(key)?'l':undefined,keg:/桶/.test(key)};
  if(['数量','桶数','订购数量','订货数量','采购数量','订购桶数','订货桶数','采购桶数','数量桶','qty','quantity','kegs'].includes(key))return {field:'quantity',keg:/桶|kegs/.test(key)};
  if(['单位','包装','包装类型','包装单位','unit','packaging'].includes(key))return {field:'unit'};
  if(/^(?:每桶进货价|每桶单价|每桶采购价|每桶价格|每桶价|桶价|单款价格|单价|进货价|采购单价|采购价|价格|unitprice|price)(?:元|人民币|cny|rmb)?(?:桶)?$/.test(key))return {field:'price',perKeg:/桶/.test(key),unitPrice:/^(?:每桶|桶价|单价|进货价|采购单价|unitprice)/.test(key)};
  if(['金额','行金额','行合计','小计','总价','行总价','合计','总额','total','amount'].includes(key))return {field:'total'};
  return undefined;
}
const foreignCurrency = /\$|€|£|美元|美金|港币|港元|欧元|英镑|\b(?:USD|HKD|EUR|GBP)(?=\s*\d|\b)/i;
const unsupported = /瓶|罐|听|箱|\b(?:bottles?|cans?|cartons?|cases?)\b/i;
const keg = /桶|\bkegs?\b/i;
function makeRow(values:Values,raw:string,id:string,columns:Column[]=[]):PurchaseImportDraftRow{
  const warnings:string[]=[];
  const capacity=values.capacity||'',quantity=values.quantity||'',unit=values.unit||'';
  const packagingEvidence=[capacity,quantity,unit].join(' ');
  const packaging:PurchaseImportDraftRow['packaging']=unsupported.test(packagingEvidence)?'unsupported':keg.test(packagingEvidence)||columns.some(c=>c.keg)?'keg':'unknown';
  if(packaging==='unsupported')warnings.push('发现瓶、罐或箱单位，本次仅支持桶装酒；请对照原图核实。');
  else if(packaging==='unknown')warnings.push('包装单位未明确，必须核对确为桶装酒。');
  const capacities=[...capacity.matchAll(new RegExp(`(?<![\\d.,+\\-−])(${numberPattern})\\s*(mL|毫升|L|公升|升)`,'gi'))];
  const capacityColumn=columns.find(c=>c.field==='capacity');
  let liters='';
  const capacityAmbiguous=/总容量|合计容量|合计|(?:^|\s)共|或|至|[~～]|\d\s*[-–—]\s*\d/.test(capacity);
  if(capacityAmbiguous)warnings.push('容量含总量、范围或其他歧义，请明确每桶容量。');
  if(!capacityAmbiguous&&capacities.length===1){const n=Number(capacities[0][1].replace(/,/g,'')),u=capacities[0][2].toLowerCase();const converted=/ml|毫升/.test(u)?n/1000:n;if(converted>0&&converted<=1000)liters=String(converted);}
  else if(!capacityAmbiguous&&!capacities.length&&capacityColumn?.unit&&new RegExp(`^${numberPattern}$`).test(capacity.trim())){const n=Number(capacity.replace(/,/g,''));const converted=capacityColumn.unit==='ml'?n/1000:n;if(converted>0&&converted<=1000)liters=String(converted);}
  if(!liters)warnings.push(capacities.length>1?'出现多个容量，不能确定每桶规格。':'未识别到明确的每桶容量和单位，请补充。');
  if(liters&&Number(liters)<1)warnings.push('容量小于1L，请特别核对是否为桶装规格。');
  const countMatch=quantity.trim().match(/^(\d+)\s*(?:桶|kegs?)?$/i);
  const n=countMatch?Number(countMatch[1]):NaN;
  const count=Number.isInteger(n)&&n>=1&&n<=100?String(n):'';
  if(!count)warnings.push('订购桶数缺失或无效，须明确填写1至100的整数。');
  const priceText=values.price||'';
  let priceBasis:PurchaseImportDraftRow['priceBasis']=values.total&&!priceText?'line-total':'unknown';
  let purchasePrice='';
  if(priceText){
    if(/(?:\/|每)\s*(?:桶|keg)|每桶|桶价/i.test(priceText)||columns.some(c=>c.field==='price'&&c.perKeg)||packaging==='keg'&&columns.some(c=>c.field==='price'&&c.unitPrice))priceBasis='per-keg';
    if(/行合计|行总价|小计|总价|合计|总额/.test(priceText))priceBasis='line-total';
    if(foreignCurrency.test(priceText))warnings.push('出现非人民币币种，不能直接作为本系统每桶进货价。');
    else if(priceBasis==='per-keg'){
      const stripped=priceText.replace(/(?:每桶|桶价|单价|进货价|价格|采购价)\s*[:：]?/g,'').replace(/(?:\/|每)\s*(?:桶|kegs?)/gi,'');
      purchasePrice=amount(stripped);
      if(!purchasePrice)warnings.push('每桶进货价格式无法确认，须为非负金额且最多两位小数。');
    }
  }
  if(priceBasis==='line-total')warnings.push('此金额是行合计或总价，未自动换算为每桶单价。');
  if(!purchasePrice)warnings.push('未识别到可采用的每桶进货价，可核对后补充或留空。');
  if(purchasePrice&&count&&values.total){
    const total=amount(values.total);
    if(total){const cents=(s:string)=>{const [a,b='']=s.split('.');return BigInt(a)*100n+BigInt(b.padEnd(2,'0'));};if(cents(purchasePrice)*BigInt(count)!==cents(total))warnings.push('桶数乘每桶单价与行合计不一致，请核对折扣、运费及原图。');}
  }
  return {id,raw:clean(raw,6000),name:clean(values.name||''),brewery:clean(values.brewery||''),liters,count,purchasePrice,priceBasis,packaging,warnings:[...new Set(warnings)]};
}
function inlineValues(line:string):{values:Values;columns:Column[];hasName:boolean}|undefined{
  const labels=[...line.matchAll(/(?:^|[\s;；|])([^\s:：;；|]{1,15})\s*[:：]\s*/g)].map(m=>({match:m,column:column(m[1])})).filter(x=>x.column);
  if(!labels.length)return;
  const values:Values={},columns:Column[]=[];
  for(let i=0;i<labels.length;i++){const {match:m,column:c}=labels[i];values[c!.field]=line.slice(m.index!+m[0].length,i+1<labels.length?labels[i+1].match.index:line.length).trim();columns.push(c!);}
  return {values,columns,hasName:!!values.name};
}
function freeValues(line:string):Values|undefined{
  // Keep every volume and the complete price token. Taking only a matched
  // numeric substring could turn alternatives into certainty or -680 into 680.
  const sizes=[...line.matchAll(new RegExp( `(?<![\\d.,+\\-−])${numberPattern}\\s*(?:mL|毫升|L|公升|升)(?:\\s*[/／]\\s*(?:桶|瓶|罐))?`,'gi'))];
  const size=sizes[0];
  const quantity=line.match(/(?<![\d.,+\-−])([+\-−]?\d+)\s*(桶|瓶|罐|箱|kegs?)(?![\p{L}])/iu)||line.match(/[×*]\s*([+\-−]?\d+)\s*(桶|瓶|罐|箱|kegs?)?\s*(?:$|[;；|])/i);
  const currency='(?:USD|HKD|EUR|GBP|CNY|RMB|美元|港币|港元|欧元|英镑|人民币|[￥¥$€£])';
  const price=line.match(new RegExp(`(?:${currency}\\s*)?${numberPattern}\\s*(?:元|CNY|RMB)?\\s*[/／]\\s*(?:桶|kegs?)`,'i'))||line.match(new RegExp(`每桶\\s*(?:${currency}\\s*)?${numberPattern}\\s*(?:元|CNY|RMB)?`,'i'))||line.match(new RegExp(`(?:单价|进货价|价格)\\s*[:：]?\\s*(?:${currency}\\s*)?${numberPattern}\\s*(?:元|CNY|RMB)?`,'i'));
  if(!size&&!quantity&&!price)return;
  const positions=[size?.index,quantity?.index,price?.index].filter((x):x is number=>x!==undefined);
  const name=line.slice(0,Math.min(...positions)).replace(/^\d+[.、)）]\s*/,'').replace(/[;；|·\s]+$/,'').trim();
  if(!name)return;
  let priceText='';
  if(price){
    const before=line.slice(0,price.index),after=line.slice(price.index!+price[0].length);
    priceText=(before.match(/[^\s;；|]*$/)?.[0]||'')+price[0]+(after.match(/^[^\s;；|]*/)?.[0]||'');
  }
  return {name,capacity:(/总容量|合计容量|共\s*\d/.test(line)?'总容量 ':'')+sizes.map(value=>value[0]).join(' 或 '),quantity:quantity?`${quantity[1]}${quantity[2]||''}`:'',price:priceText};
}
export function analyzePurchaseImport(raw:string):PurchaseImportAnalysis{
  if(typeof raw!=='string'||raw.length>120000)throw Error('订购文字须在120000字以内，请分批处理');
  const text=raw.normalize('NFKC').replace(/^\uFEFF/,'').trim();
  if(!text)return {rows:[],unassigned:[]};
  const rows:PurchaseImportDraftRow[]=[],unassigned:string[]=[];
  function add(values:Values,evidence:string,id:string,columns:Column[]=[]){
    if(rows.length>=PURCHASE_IMPORT_MAX_ROWS)throw Error(`一次最多核对${PURCHASE_IMPORT_MAX_ROWS}款桶装酒，请分批处理`);
    rows.push(makeRow(values,evidence,id,columns));
  }
  let table:string[][]|undefined,header=-1,columns:(Column|undefined)[]=[];
  for(const separator of ['\t','|',',']){
    if(!text.includes(separator))continue;
    let candidate:string[][];try{candidate=readDelimited(text,separator);}catch{continue;}
    const index=candidate.findIndex((r,i)=>i<25&&r.some(v=>column(v)?.field==='name')&&r.filter(v=>column(v)).length>=2);
    if(index>=0){table=candidate;header=index;columns=candidate[index].map(column);break;}
  }
  if(table){
    table.slice(0,header).forEach(r=>unassigned.push(r.join(' ')));
    for(let i=header+1;i<table.length;i++){
      const cells=table[i];if(cells.every((v,j)=>compact(v)===compact(table![header][j]||'')))continue;
      const values:Values={};columns.forEach((c,j)=>{if(c)values[c.field]=(cells[j]||'').trim();});
      const evidence=cells.join(' | ');
      if(!values.name||/^(?:合计|总计|小计|备注|TOTAL)(?:$|[\s:：])/i.test(values.name)){unassigned.push(evidence);continue;}
      add(values,evidence,`row-${i+1}`,columns.filter((x):x is Column=>!!x));
    }
  }else{
    let current:{values:Values;raw:string[];id:string;columns:Column[]}|undefined;
    const finish=()=>{if(current){add(current.values,current.raw.join('\n'),current.id,current.columns);current=undefined;}};
    const metadata=/^(?:桶装酒订购清单|订购清单|采购清单|采购单|采购订单|订购单|订货单|报价单|产品目录|订单号|单号|日期|供应商|联系人|电话|地址|合计|总计|小计|运费|付款|收款|备注|提示|说明)(?:\s*[:：]|\s|$)/;
    for(const [index,input] of text.split(/\r?\n/).entries()){
      const line=input.trim();if(!line)continue;
      if(metadata.test(line)){finish();unassigned.push(line);continue;}
      const labelled=inlineValues(line);
      if(labelled){
        if(labelled.hasName){finish();current={values:labelled.values,raw:[line],id:`row-${index+1}`,columns:labelled.columns};}
        else if(current){Object.assign(current.values,labelled.values);current.raw.push(line);current.columns.push(...labelled.columns);}
        else unassigned.push(line);
        continue;
      }
      const values=freeValues(line);
      if(values){finish();add(values,line,`row-${index+1}`);}
      else unassigned.push(line);
    }
    finish();
  }
  const names=new Map<string,number>();for(const row of rows){const key=compact(row.name);names.set(key,(names.get(key)||0)+1);}
  for(const row of rows)if((names.get(compact(row.name))||0)>1)row.warnings.push('材料中有同名条目，请核对酒厂、版本和规格，不自动合并。');
  return {rows,unassigned};
}
export function purchaseImportBeerCandidates(row:Pick<PurchaseImportDraftRow,'name'|'brewery'>,beers:Beer[]):Beer[]{
  const name=compact(row.name),brewery=compact(row.brewery);if(name.length<2)return [];
  return beers.map(beer=>{const candidate=compact(beer.name);const score=(candidate===name?4:candidate.length>=2&&(candidate.includes(name)||name.includes(candidate))?2:0)+(brewery&&compact(beer.brewery)===brewery?1:0);return {beer,score};}).filter(x=>x.score>=2).sort((a,b)=>b.score-a.score||a.beer.name.localeCompare(b.beer.name)).slice(0,10).map(x=>x.beer);
}
