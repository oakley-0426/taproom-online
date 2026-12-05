import {BEER_BOARDS,beerBoardName,type BeerBoardId} from './beer-board';
import {catalogFields,operationalFields,type CatalogRow} from './catalog';
export type MaterialRecord={board?:BeerBoardId|'';brewery?:string;breweryEnglishName?:string;style?:string;tags?:string[];ibu?:string;values:string[];quantity?:number;warnings:string[];evidence:string[];confidence:'明确字段'|'名称候选'};
export type MaterialKind='order'|'catalog'|'unknown';
export type MaterialAnalysis={kind:MaterialKind;reason:string;records:MaterialRecord[];unassigned:string[]};
const aliases:Record<string,string>={'实付价（元/桶）':'采购价格','实付价':'采购价格','中文酒名':'酒名','酒精度ABV（%）':'酒精度','酒精度ABV(%)':'酒精度','酒标图':'酒标','产品图':'酒体图','酒款海报':'海报','默认杯型':'杯型','门店售价':'售卖价格','易拉罐售价':'易拉罐价格','订购规格':'订货规格','下一款上枪酒':'备用款','销售位':'黑板位置','微信酒单文案':'微信酒单描述备注','未开桶数':'整桶库存','实物总桶数':'合计','酒厂／品牌':'酒厂','酒厂/品牌':'酒厂','英文酒厂/品牌':'英文酒厂／品牌','IBU':'苦度IBU','酒款':'酒名','酒款名称':'酒名','商品名称':'酒名','品名':'酒名','产品':'酒名','产品名称':'酒名','名称':'酒名','BEER':'酒名','BEERNAME':'酒名','ABV':'酒精度','ALC':'酒精度','酒精度数':'酒精度','介绍':'酒款介绍','描述':'酒款介绍','风味':'酒款介绍','风味描述':'酒款介绍','DESCRIPTION':'酒款介绍','产地':'原产地','COUNTRY':'原产地','规格':'订货规格','采购规格':'订货规格','容量':'订货规格','英文名称':'英文酒名','备注信息':'备注','采购数量':'订购数量','订货数量':'订购数量','订购量':'订购数量','数量':'数量待确认','QTY':'数量待确认','酒厂':'酒厂','品牌':'酒厂','酒型':'酒型','风格':'酒型','STYLE':'酒型','库存':'整桶库存'};
const normalize=(value:string)=>{const key=value.trim().replace(/[\s:：]/g,'').toUpperCase();return aliases[key]||key;};
const known=(key:string)=>catalogFields.includes(normalize(key))||['订购数量','数量待确认','酒厂','英文酒厂／品牌','酒型','门店风味标签','苦度IBU','所属酒板'].includes(normalize(key));
export const materialFieldAllowed=(i:number)=>!operationalFields.includes(i)&&![9,10].includes(i);
export function readDelimited(text:string,delimiter:string){
 const rows:string[][]=[];let row:string[]=[],value='',quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}
 else if(!quoted&&(c===delimiter||c==='\n')){row.push(value.replace(/\r$/,''));value='';if(c==='\n'){if(row.some(v=>v.trim()))rows.push(row);row=[];}}
 else value+=c;}
 if(quoted)throw Error('表格引号未闭合，请检查资料');row.push(value.replace(/\r$/,''));if(row.some(v=>v.trim()))rows.push(row);return rows;
}
const nameKey=(text:string)=>text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
export function materialMatches(record:MaterialRecord,rows:CatalogRow[]){
 const name=nameKey(record.values[0]);if(name.length<2)return [];
 return rows.map(row=>{const other=nameKey(row.values[0]),english=nameKey(row.values[5]||'');const score=other===name||english&&english===name?3:other.length>=2&&(name.includes(other)||other.includes(name))?2:0;return {row,score};}).filter(x=>x.score>0).sort((a,b)=>b.score-a.score).slice(0,10).map(x=>x.row);
}
export type MaterialDifference={rowId:string;rowName:string;field:number|'quantity';existing:string;incoming:string};
export function materialReview(record:MaterialRecord,rows:CatalogRow[],records:MaterialRecord[],kind:MaterialKind){
 const matches=materialMatches(record,rows),differences:MaterialDifference[]=[];
 for(const row of matches)for(const [i,value] of materialDisplayValues(record).entries()){
  if(i===0||!materialFieldAllowed(i)||!value.trim()||!materialDisplayValues(row).at(i)?.trim())continue;
  const normalizeValue=(v:string)=>v.trim().replace(/\s+/g,' ');
  if(normalizeValue(value)!==normalizeValue(materialDisplayValues(row)[i]))differences.push({rowId:row.id,rowName:row.values[0],field:i,existing:materialDisplayValues(row)[i],incoming:value});
 }
 if(kind==='order'&&record.quantity!==undefined)for(const row of matches){
  if(row.quantity!=null&&row.quantity!==record.quantity)differences.push({rowId:row.id,rowName:row.values[0],field:'quantity',existing:String(row.quantity),incoming:String(record.quantity)});
 }
 const repeated=records.filter(other=>nameKey(other.values[0])===nameKey(record.values[0])).length>1;
 const reasons=[...record.warnings];
 if(record.confidence==='名称候选')reasons.unshift('酒名由文字特征推测，请确认具体酒厂与版本');
 if(kind==='unknown')reasons.unshift('材料用途尚未确认，数量不默认作为订购量');
 return {matches,differences,repeated,reasons,uncertain:reasons.length>0,conflict:differences.length>0,duplicate:matches.length>0||repeated};
}
export function analyzeMaterial(raw:string):MaterialAnalysis{
 const text=raw.replace(/^\uFEFF/,'').trim();if(!text)throw Error('没有提取到文字，请上传清晰材料或粘贴内容');if(text.length>120000)throw Error('文字过多，请分批处理');
 const lines=text.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
 const beginning=lines.slice(0,12).join('\n');
 const catalogSignal=/产品目录|酒款目录|供应.*酒单|可售酒单|产品清单|产品资料|酒款资料|报价单|价目表|CATALOG|PRICE\s*LIST/i.test(beginning);
 const orderSignal=/采购单|采购订单|订购单|订货单|本次采购|本次订购|我要订|下单|PURCHASE\s*ORDER/i.test(beginning)||lines.some(l=>/(?:^|[,|\t])(采购数量|订购数量|订货数量)\s*(?:[:：,|\t]|$)/.test(l));
 const starQuantity=lines.some(l=>/[*×]\s*\d+\s*(桶|罐|瓶|箱)?$/.test(l));
 const kind:MaterialKind=catalogSignal&&orderSignal?'unknown':catalogSignal?'catalog':orderSignal||starQuantity?'order':'unknown';
 const reason=catalogSignal&&orderSignal?'同时出现采购和资料清单线索，请确认用途':catalogSignal?'发现产品目录／酒单／报价资料标题':orderSignal?'发现采购标题或明确订购数量字段':starQuantity?'发现“酒名×数量”的订购清单格式':'未发现明确材料用途，数量暂不作为采购量采用';
 const records:MaterialRecord[]=[],unassigned:string[]=[];
 function make(evidence:string,confidence:MaterialRecord['confidence']='明确字段'){return {values:Array(30).fill('') as string[],warnings:[],evidence:[evidence],confidence} as MaterialRecord;}
 function assign(record:MaterialRecord,key:string,value:string){
  const name=normalize(key),i=catalogFields.indexOf(name);value=value.trim();if(!value)return;
  if(name==='订购数量'||name==='数量待确认'){
   const match=value.match(/^(\d+)\s*(桶|罐|瓶|箱)?$/);const n=match?Number(match[1]):NaN;
   if(Number.isInteger(n)&&n>=1&&n<=10000){record.quantity=n;if(match?.[2])record.warnings.push('数量单位：'+match[2]);if(name==='数量待确认'&&kind!=='order')record.warnings.push('该数量未确认是采购量，默认不采用');}
   else record.warnings.push('订购数量无法确认：'+value);
  }else if(name==='所属酒板'){const board=BEER_BOARDS.find(board=>board.name===value||board.id===value||['常驻与传统','清爽与拉格','酒花与IPA','尖货与风味'][board.index]===value);if(board)record.board=board.id;else if(value==='待补所属酒板')record.board='';else record.warnings.push('所属酒板无法确认：'+value);}else if(name==='酒厂')record.brewery=value.slice(0,500);else if(name==='英文酒厂／品牌')record.breweryEnglishName=value.slice(0,500);else if(name==='酒型')record.style=value.slice(0,100);else if(name==='苦度IBU')record.ibu=value.slice(0,80);else if(name==='门店风味标签'){const tags=value.split(/[、,，;；|\s]+/).filter(Boolean);if(tags.some(tag=>!['果泥','酸','偏酸','偏甜'].includes(tag)))record.warnings.push('门店风味标签含未批准选项，请只选择果泥、酸、偏酸、偏甜');else record.tags=[...new Set(tags)];
  }else if(i>=0){if(materialFieldAllowed(i)){record.values[i]=(i===1&&/^\d+(\.\d+)?\s*[%％]$/.test(value)?value.replace(/\s*[%％]$/,''):value).slice(0,4000);}else record.warnings.push(`${name}：${value}（请通过选项或酒桶业务确认）`);}
  else record.warnings.push(`${key}：${value}`);
 }
 // Headers may follow a document title, supplier or date; OCR uses tabs for aligned columns.
 let table:string[][]|undefined,headerIndex=-1;
 for(const delimiter of ['\t',',','|']){
  if(!text.includes(delimiter))continue;
  const candidate=readDelimited(text,delimiter);
  const index=candidate.findIndex((r,i)=>i<25&&r.some(v=>normalize(v)==='酒名')&&r.filter(known).length>=2);
  if(index>=0){table=candidate;headerIndex=index;break;}
 }
 if(table){
  table.slice(0,headerIndex).forEach(row=>unassigned.push(row.join(' ')));
  const headers=table[headerIndex].map(normalize);
  for(const cells of table.slice(headerIndex+1)){
   if(cells.every((v,i)=>normalize(v)===headers[i]))continue;
   if(!cells[headers.indexOf('酒名')]?.trim()||/^(合计|总计|小计|备注|TOTAL)(?:$|[\s:：])/i.test(cells[headers.indexOf('酒名')].trim())){unassigned.push(cells.join(' '));continue;}
   const record=make(cells.join(' | '));headers.forEach((h,i)=>assign(record,h,cells[i]||''));records.push(record);
  }
 }else{
  let record:MaterialRecord|undefined;
  const metadata=/^(采购单|采购订单|订购单|订货单|产品目录|产品清单|产品资料|酒款资料|酒款目录|报价单|价目表|.*酒单|订单号|单号|日期|供应商|联系人|电话|收货|地址|合计|总计|小计|运费|付款|配送|感谢|欢迎|备注说明)(?:\s*[:：]|\s|$)/;
  for(const line of lines){
   // Split several labelled fields on the same line without splitting colons inside a beer name.
   const labelPattern=/(?:^|[\s;；|])([^\s:：;；|]{1,12})\s*[:：]\s*/g;
   const labels=[...line.matchAll(labelPattern)].filter(m=>known(m[1]));
   if(labels.length){
    for(let n=0;n<labels.length;n++){
     const label=labels[n],value=line.slice(label.index!+label[0].length,n+1<labels.length?labels[n+1].index:line.length).trim();
     if(normalize(label[1])==='酒名'){
      record=make(line);records.push(record);
     }
     if(record){assign(record,label[1],value);if(!record.evidence.includes(line))record.evidence.push(line);}else unassigned.push(line);
    }
    continue;
   }
   if(metadata.test(line)){unassigned.push(line);continue;}
   const style=/(?:淡色艾尔|酸艾尔|艾尔|拉格|皮尔森|世涛|波特|IPA|PILSNER|LAGER|STOUT|PALE\s*ALE|SOUR)/i.test(line);
   // Continue flavour prose rather than inventing a new beer from every OCR line.
   if(record&&!style&&/香气|口感|酒体|余味|风味|酿造|麦芽|酒花|酸甜|入口|清爽|回甘/.test(line)){
    record.values[2]=[record.values[2],line].filter(Boolean).join('\n').slice(0,4000);record.evidence.push(line);continue;
   }
   if(record&&/^(ABV|ALC|酒精度|\d+(?:\.\d+)?\s*[%％]|\d+(?:\.\d+)?\s*(?:L|升|ML|毫升))\b/i.test(line)){
    const abv=line.match(/(\d+(?:\.\d+)?)\s*[%％]/);const size=line.match(/\d+(?:\.\d+)?\s*(?:ML|L|毫升|升)(?:\s*\/\s*(?:桶|瓶|罐))?/i);if(abv)record.values[1]=abv[1];if(size)record.values[14]=size[0];record.evidence.push(line);continue;
   }
   const quantity=line.match(/\s*[*×]\s*(\d+)\s*(?:桶|罐|瓶|箱)?\s*$/);
   if(!quantity&&!style){unassigned.push(line);continue;}
   record=make(line,'名称候选');records.push(record);
   let name=line.replace(/^\d+[.、]\s*/,'').slice(0,quantity?.index??line.length).trim();
   const abv=name.match(/(?:ABV|ALC|酒精度)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*[%％]?/i)||name.match(/\b(\d+(?:\.\d+)?)\s*[%％]/);
   const size=name.match(/\b\d+(?:\.\d+)?\s*(?:ML|L|毫升|升)(?:\s*\/\s*(?:桶|瓶|罐))?/i);
   if(abv){record.values[1]=abv[1];name=name.replace(abv[0],'');}if(size){record.values[14]=size[0];name=name.replace(size[0],'');}
   record.values[0]=name.replace(/[|;；]+/g,' ').replace(/\s+/g,' ').trim().slice(0,4000);
   if(quantity){assign(record,'订购数量',quantity[1]);record.warnings.push('数量单位、订货规格请核对原材料');}
   record.warnings.push('酒名由文字特征识别，请确认酒厂、名称和版本');
  }
 }
 if(records.length>500)throw Error('一次最多识别500款，请拆分资料');
 return {kind,reason,records,unassigned};
}
export function parseMaterial(raw:string):MaterialRecord[]{const result=analyzeMaterial(raw);if(!result.records.length)throw Error('没有识别到明确酒款，请查看未归属文字');return result.records;}

/** Import preview metadata columns are display-only; values remain exactly 30. */
export function materialDisplayValues(record:{board?:BeerBoardId|'';values:string[];brewery?:string;breweryEnglishName?:string;style?:string;tags?:string[];ibu?:string}){return [...record.values,record.brewery||'',record.breweryEnglishName||'',record.style||'',(record.tags||[]).join('、'),record.ibu??'','','','',record.board!==undefined?beerBoardName(record.board):''];}
