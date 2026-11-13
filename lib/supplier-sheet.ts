/** Fixed local disclosure boundary. Only these reviewed product columns may leave
 * the application; original rows and financial/contact cells stay local. */
export const SUPPLIER_RECOGNITION_RULES='supplier-recognition.2026-11-06.v2';
export type SafeSupplierRow={id:string;sheet:string;row:number;fields:Record<string,string>;cells:{field:string;label:string;value:string;address:string}[];warnings:string[]};
const forbidden=/联系人|联系|电话|手机|微信|邮箱|报价|价格|进价|进店价|供货价|到店价|进货价|成本|限价|售价|零售价|单价|总价|数量|金额|银行|支付|付款|收款|运费|账户|账号|优惠|折扣|税|contact|phone|wechat|e-?mail|price|cost|amount|quantity|payment|account|bank|discount/i;
const privateValue=/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|(?:https?:\/\/|www\.)\S+|[¥￥$]\s*\d|\d\s*元|联系人|电话|手机|微信|邮箱|报价|进价|进店价|供货价|到店价|进货价|成本|限价|售价|付款|支付|银行|账号|批发|零售|金额|价格|\b(?:CNY|RMB|USD|EUR|GBP|HKD)\b|\b(?:CNY|RMB|USD|EUR|GBP|HKD)(?=\d)|\d[\d.,]*\s*(?:CNY|RMB|USD|EUR|GBP|HKD)\b|wholesale|retail|contact|phone|wechat|e-?mail|price|cost|amount|payment|bank/i;
const compact=(value:string)=>value.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
/** Only offer-price columns are retained; sales prices, deposits and totals stay separate. */
export function isSupplierQuoteHeader(value:string){
 if(/容量|容积|净含量|capacity|volume/i.test(value)&&!/价格|报价|单价|price|cost/i.test(value))return false;
 return !/售价|零售|建议|限价|押金|运费|优惠|折扣|总价|合计|金额|total|deposit|freight|retail/i.test(value)&&/单桶价|每桶|元[／/]桶|桶价|单价|报价|供货价|进价|进店价|到店价|进货价|采购价|价格|price|cost/i.test(value);
}
function safeSupplierQuoteEntry(entry:{label:string;value:string}){
 const value=(entry.label+' '+entry.value).normalize('NFKC');
 if(/(?:联系|电话|手机|微信|邮箱|https?:|www\.|@|contact|phone|wechat|e-?mail)/i.test(value)||/\d{10,}/.test(value))return false;
 // Long telephone-like sequences may contain spaces, country-code brackets or
 // hyphens. Decimal points and thousands separators are not telephone separators.
 return ![...value.matchAll(/\+?\d[\d\s()-]{8,}\d/g)].some(match=>match[0].replace(/\D/g,'').length>9);
}
export function supplierSourceQuote(entries:{label:string;value:string;address?:string}[],spec:string){
 entries=entries.filter(safeSupplierQuoteEntry);
 const source=entries.map(entry=>entry.label+'：'+entry.value+(entry.address?'（'+entry.address+'）':'')).join('；').slice(0,1000);
 const empty={quotedPrice:'',quoteCurrency:'',quoteBasis:entries.length?'计价依据不明确，待核对':'',quoteSource:source};
 if(!entries.length)return {fields:empty,warnings:[] as string[]};
 const values=entries.map(entry=>{
  const label=entry.label.normalize('NFKC'),raw=entry.value.normalize('NFKC').trim(),context=label+' '+raw;
  const foreign=[['USD',/USD|美元|US\$/i],['EUR',/EUR|欧元|€/i],['HKD',/HKD|港币|港元/i],['GBP',/GBP|英镑|£/i],['JPY',/JPY|日元|日圆/i],['AUD',/AUD|澳元/i],['CAD',/CAD|加元/i],['SGD',/SGD|新币|新加坡元/i],['KRW',/KRW|韩元/i]] as const;
  const currency=foreign.find(([,pattern])=>pattern.test(context))?.[0]||(/CNY|RMB|人民币|元|[¥￥]/i.test(context)?'CNY':/\$|\b[A-Z]{3}\b/.test(context)?'UNKNOWN':/单桶|桶价|每桶|单价|报价|供货价|进货价|采购价|价格|进价|进店价|到店价/.test(label)?'CNY':'UNKNOWN');
  const numeric=raw.replace(/CNY|RMB|USD|EUR|HKD|GBP|JPY|AUD|CAD|SGD|KRW|人民币|美元|欧元|港币|港元|英镑|日元|日圆|澳元|加元|新币|新加坡元|韩元|元|[¥￥$€£]/gi,'').replace(/(?:[／/]\s*(?:桶|keg|L|升)|每桶|每升)\s*$/i,'').trim();
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(numeric)||/瓶|罐|箱|bottle|can|case/i.test(context))return null;
  const units=[...context.matchAll(/[\/／]\s*([A-Za-z0-9\u4e00-\u9fff]+)/g)].map(match=>match[1].toLowerCase());
  if(units.some(unit=>!['桶','keg','升','公升','l'].includes(unit)))return null;
  const perUnit=context.match(/\bper\s+([a-z0-9]+)/i)?.[1].toLowerCase();if(perUnit&&!['keg','l','liter','litre'].includes(perUnit))return null;
  const amount=Number(numeric.replaceAll(',',''));if(amount<=0||amount>999999999)return null;
  const perLiter=/每升|[／/]\s*(?:L\b|升)|元每升|per\s+(?:l\b|liter\b|litre\b)/i.test(context),explicitKeg=/单桶|桶价|每桶|[／/]\s*(?:桶|keg)/i.test(context);
  const liters=spec.match(/(\d+(?:\.\d+)?)\s*(?:L\b|升|公升)/i);
  const capacities=(text:string)=>[...new Set([...text.matchAll(/(\d+(?:\.\d+)?)\s*(?:L\b|升|公升)/gi)].map(match=>Number(match[1])))];
  const offered=capacities(spec),priced=capacities(label);if(offered.length>1||priced.length>1||offered.length&&priced.length&&offered[0]!==priced[0])return null;
  const keg=/桶|keg/i.test(spec)&&!/(?:\d+\s*[x×*]|瓶|罐|箱)/i.test(spec);
  if(!explicitKeg&&!perLiter&&!keg)return null;
  if(perLiter&&(!keg||!liters||offered.length!==1))return null;
  const price=perLiter?amount*Number(liters![1]):amount;
  if(price>999999999||Math.abs(price*100-Math.round(price*100))>0.00001)return null;
  return {price:price.toFixed(2),currency,basis:perLiter?numeric+' '+currency+'/升 × '+liters![1]+'L/桶':explicitKeg?'原表明确单桶报价':'原表报价对应单一桶装供货规格'};
 });
 const resolved=values.filter(Boolean) as {price:string;currency:string;basis:string}[];
 if(resolved.length!==entries.length||new Set(resolved.map(value=>value.price+':'+value.currency)).size!==1)return {fields:empty,warnings:['原表报价存在单位、规格或多报价歧义，未猜填单桶价；原值已保留']};
 const value=resolved[0];
 return {fields:{quotedPrice:value.currency==='CNY'?value.price:'',quoteCurrency:value.currency,quoteBasis:value.basis,quoteSource:source},warnings:value.currency==='CNY'?[]:['原报价币种为'+value.currency+'，未换算为人民币单桶价；原金额已保留']};
}
export function supplierHeaderField(value:string):string|undefined{
 if(isSupplierQuoteHeader(value))return 'quoteSource';
 if(forbidden.test(value))return;
 const pieces=value.split(/[\n\r]|(?<=[\u4e00-\u9fff])(?=[A-Za-z])/).map(part=>part.trim()).filter(Boolean);
 if(pieces.length>1){for(const piece of pieces){const matched=supplierHeaderField(piece);if(matched)return matched;}}
 const key=compact(value);
 const aliases:[string,RegExp][]=[
  ['englishName',/英文.*(?:酒名|名称)|(?:酒名|名称).*英文|english(?:name)?|beernameen/],
  ['beerName',/^(?:中文)?(?:酒名|酒款名称|酒品名称|产品名称|产品名|品名|名称|啤酒名称|商品名称|中文名称|中文名|beername|productname)$|中文.*酒名/],
  ['brewery',/^(?:酒厂|酒厂品牌|品牌酒厂|品牌|生产商|生产厂家|brewery|brand)$/],
  ['style',/^(?:风格|酒款风格|酒品风格|风格类型|酒型|类型|酒款类型|品类|style|beertype)$/],
  ['origin',/^(?:产地|原产地|国家|产国|原产国|origin|country)$/],
  ['abv',/酒精度|酒精含量|^abv$/],['ibu',/^(?:苦度|苦度ibu|ibu)$/],
  ['description',/^(?:酒款介绍|酒品介绍|产品介绍|酒款简介|介绍|简介|描述|风味描述|口感描述|酒款描述|风味|description|tastingnotes)$/],
  ['ingredients',/原料|过敏原|配料|ingredients/],['storageAdvice',/储存|贮存|保存建议|storage/],
  ['productVersion',/^(?:年份|版本|产品版本|批次|vintage|version)$/],
  ['packageSpec',/^(?:规格|包装|包装规格|订货规格|包装订货规格|桶型|桶规格|package|pack|packaging|specification)$/],
  ['liters',/^(?:容量|规格升数|每桶容量l|每桶容量|净含量|容积|capacity|liters|volumel)$/],
  ['untappdRatingCount',/评分人数|评分数|ratingcount/],['untappdSource',/评分来源|untappd来源|ratingsource/],
  ['untappdRating',/^(?:ut|untappd|untappd评分|ut评分|评分|rating)$/],
  ['packagedDate',/罐装日期|灌装日期|包装日期|生产日期|packageddate|canneddate/],
  ['bestBefore',/保质期|到期|有效期|bestbefore|shelflife/],['availability',/供货状态|销售状态|供应状态|availability/],
 ];
 return aliases.find(([,pattern])=>pattern.test(key))?.[0];
}
function maskValidDates(value:string){return value.replace(/\b((?:19|20)\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/g,(raw,year,month,day)=>{const date=new Date(Date.UTC(Number(year),Number(month)-1,Number(day)));return date.getUTCFullYear()===Number(year)&&date.getUTCMonth()+1===Number(month)&&date.getUTCDate()===Number(day)?'':raw;});}
function hasSensitiveValue(value:string){
 const withoutDates=maskValidDates(value);
 if(privateValue.test(withoutDates))return true;
 // Separators do not count as telephone digits: '16 - 16' is a product
 // edition, not a seven-digit telephone number.
 return [...withoutDates.matchAll(/\+?\d[\d\s()-]{5,}\d/g)].some(match=>match[0].replace(/\D/g,'').length>=7);
}
function safeValue(value:unknown){
 if(typeof value!=='string')return '';
 if(value.length>20000)throw Error('单元格文字过多，请拆分资料');
 return value.normalize('NFC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'').split(/([\n;；。])/).filter(part=>!hasSensitiveValue(part)).join('').trim();
}
export function safeSupplierCell(value:unknown){return safeValue(value);}
export function prepareSupplierDisclosure(evidence:any){
 if(!Array.isArray(evidence?.sheets)||evidence.sheets.length>32)throw Error('表格证据无法核对');
 const rows:SafeSupplierRow[]=[],removedColumns=new Set<string>(),skippedRows:{sheet:string;row:number;reason:string}[]=[];
 let scannedRows=0,redactedCells=0;
 for(const [sheetIndex,sheet] of evidence.sheets.entries()){
  let headers=new Map<number,{field:string;label:string}>(),breweryContext='',sectionStatus='',batchContext='';
  for(const original of sheet.rows||[]){
   scannedRows++;
   const cells=(original.cells||[]).filter((c:any)=>typeof c.value==='string');
   const rowText=cells.map((cell:any)=>cell.value).join(' ');
   const heading=cells.length===1?cells[0].value:'';
   if(/生啤产品|(?:酒厂|品牌)[:：]/.test(heading)){const lines=heading.split(/\n/).map((line:string)=>line.trim());const brewery=lines.find((line:string)=>!line.includes('生啤产品')&&!/以下|以上|已售罄|资料查找|预售/.test(line));if(brewery&&safeValue(brewery)===brewery)breweryContext=brewery.replace(/^(?:酒厂|品牌)[:：]\s*/, '');}
   if(heading&&/售罄|sold out/i.test(heading))sectionStatus='来源标注：已售罄／历史资料';else if(heading&&/预售|pre.?order/i.test(heading))sectionStatus='来源标注：预售';
   const recognized=cells.map((cell:any)=>({cell,field:supplierHeaderField(cell.value)})).filter((entry:any)=>entry.field);
   if(recognized.length>=2&&recognized.some((entry:any)=>['beerName','englishName'].includes(entry.field))){
    headers=new Map(recognized.map(({cell,field}:any)=>[cell.column,{field,label:cell.value}]));
    for(const cell of cells)if(forbidden.test(cell.value)&&!isSupplierQuoteHeader(cell.value))removedColumns.add(cell.value);
    skippedRows.push({sheet:sheet.name,row:original.row,reason:'表头'});continue;
   }
   if(heading&&/^\d{4}[-/]\d{1,2}批次$/.test(heading.trim()))batchContext=heading.trim();
   if(heading&&(/生啤产品|易拉罐产品|瓶装产品|该批次生啤已售罄|全线产品均有库存可售/.test(heading)||/^\d{4}[-/]\d{1,2}批次$/.test(heading.trim()))){skippedRows.push({sheet:sheet.name,row:original.row,reason:'酒厂、批次或供货分区标题，未作为酒款发送'});continue;}
   if(!headers.size){skippedRows.push({sheet:sheet.name,row:original.row,reason:'未确认酒款表头，未发送'});continue;}
   const quoteEntries:{label:string;value:string;address?:string}[]=[];
   const fields:Record<string,string>={},disclosed:SafeSupplierRow['cells']=[],warnings:string[]=[];
   for(const [column,header] of headers){
    let cell=cells.find((c:any)=>c.column===column);
    if(!cell){const merge=(sheet.merges||[]).find((m:any)=>m.column===column&&m.first<=original.row&&m.last>=original.row);if(merge)cell={value:merge.value,address:merge.address,merged:true};}
    if(!cell)continue;
    if(header.field==='quoteSource'){quoteEntries.push({label:header.label,value:String(cell.value).slice(0,200),address:cell.address});continue;}
    const value=safeValue(cell.value);
    if(value!==cell.value.trim()){redactedCells++;warnings.push(header.label+'中的联系方式、价格或链接已在本地排除');}
    if(!value)continue;
    fields[header.field]=fields[header.field]?fields[header.field]+'\n'+value:value;
    disclosed.push({field:header.field,label:header.label,value,address:cell.address});
    if(cell.cachedFormula)warnings.push(header.label+'来自公式缓存值，请核对原文件是否已重新计算');
   }
   const safeQuotes=quoteEntries.filter(safeSupplierQuoteEntry);
   if(safeQuotes.length!==quoteEntries.length){redactedCells+=quoteEntries.length-safeQuotes.length;warnings.push('报价单元格中的联系方式、链接或超长号码已在本地排除');}
   const quote=supplierSourceQuote(safeQuotes,(fields.packageSpec||'')+' '+(/^\d+(?:\.\d+)?$/.test(fields.liters||'')?fields.liters+'L':fields.liters||''));Object.assign(fields,quote.fields);warnings.push(...quote.warnings);
   for(const entry of safeQuotes)disclosed.push({field:'quoteSource',label:entry.label,value:entry.value,address:entry.address||''});
   if(!fields.beerName&&!fields.englishName){skippedRows.push({sheet:sheet.name,row:original.row,reason:'无可核对酒名，未发送'});continue;}
   if(fields.beerName&&fields.beerName.includes('\n')){const lines=fields.beerName.split(/\n/).map(line=>line.trim()).filter(Boolean),chinese=lines.filter(line=>/[\u4e00-\u9fff]/.test(line)),english=lines.filter(line=>!/[\u4e00-\u9fff]/.test(line)&&/\p{Script=Latin}/u.test(line));if(chinese.length&&english.length){fields.beerName=chinese.join('\n');fields.englishName=fields.englishName||english.join('\n');}}
   if(!fields.brewery&&breweryContext)fields.brewery=breweryContext;
   if(!fields.productVersion&&batchContext)fields.productVersion=batchContext;
   const name=fields.beerName||fields.englishName;
   if(/^(?:合计|总计|小计|备注|说明|已售罄|售罄|资料查找|以下|以上|新品|预售|total)/i.test(name)&&Object.entries(fields).filter(([key,value])=>value&&!['quotedPrice','quoteCurrency','quoteBasis','quoteSource'].includes(key)).length<3){skippedRows.push({sheet:sheet.name,row:original.row,reason:'分区、备注或合计，未发送'});continue;}
   const status=cells.map((c:any)=>c.value).join(' ');
   if(!fields.availability&&sectionStatus)fields.availability=sectionStatus;
   if(!fields.availability){if(/已售罄|售罄|sold out/i.test(status))fields.availability='来源标注：已售罄';else if(/预售|pre.?order/i.test(status))fields.availability='来源标注：预售';}
   rows.push({id:'s'+(sheetIndex+1)+':r'+original.row,sheet:safeValue(String(sheet.name))||'工作表'+(sheetIndex+1),row:original.row,fields,cells:disclosed,warnings});
   if(rows.length>2000)throw Error('酒款候选超过2000行，请拆分文件');
  }
 }
 if(!rows.length)throw Error('未找到明确的酒款名称与资料表头，未向模型发送；请保留酒名、酒精度、规格、介绍等列后重试');
 return {rows,summary:{rulesVersion:SUPPLIER_RECOGNITION_RULES,scannedRows,productRows:rows.length,excludedColumns:[...removedColumns].map(()=> '报价或联系字段'),excludedColumnCount:removedColumns.size,redactedCells,skippedRows,skippedHiddenSheets:evidence.skippedHiddenSheets||[],disclosedFields:[...new Set(rows.flatMap(row=>Object.keys(row.fields)))]}};
}
/** RFC4180 parser: quoted descriptions and embedded newlines remain one cell. */
export function supplierDelimitedEvidence(text:string,name='CSV'){
 const separator=text.split('\n',1)[0].includes('\t')?'\t':',';
 const records:string[][]=[];let record:string[]=[],value='',quoted=false;
 for(let i=0;i<text.length;i++){
  const char=text[i];
  if(char==='"'){if(quoted&&text[i+1]==='"'){value+='"';i++;}else if(!value||quoted)quoted=!quoted;else value+=char;}
  else if(char===separator&&!quoted){record.push(value);value='';}
  else if((char==='\n'||char==='\r')&&!quoted){if(char==='\r'&&text[i+1]==='\n')i++;record.push(value);records.push(record);record=[];value='';}
  else value+=char;
 }
 if(quoted)throw Error('CSV引号未闭合，请检查文件');
 if(value||record.length){record.push(value);records.push(record);}
 if(records.length>5000||records.some(row=>row.length>128))throw Error('表格行列过多，请拆分文件');
 return {sheets:[{name,rows:records.map((values,index)=>({row:index+1,cells:values.map((value,column)=>({column:column+1,value,address:String(column+1)+':'+(index+1)}))})),merges:[]}],images:[],skippedHiddenSheets:[]};
}

/** Facts read deterministically from source cells take precedence over model
 * guesses. Bottle label volume is kept separately from the offered keg size. */
export function enforceSupplierSourceFacts(fields:any,sources:SafeSupplierRow[]){
 const result={...fields},warnings:string[]=[];
 for(const field of ['beerName','englishName','brewery','style','origin','description','ingredients','productVersion','storageAdvice','packageSpec','untappdRating','untappdRatingCount','untappdSource','packagedDate','bestBefore','availability']){
  const values=[...new Set(sources.map(source=>source.fields[field]).filter(Boolean))];
  if(values.length===1){if(result[field]&&result[field]!==values[0])warnings.push(field+'已采用原表可见值，模型差异保留待核对');result[field]=values[0];}
 }
 const abvs=[...new Set(sources.map(source=>source.fields.abv).filter(Boolean))];
 if(abvs.length===1){const match=abvs[0].match(/^\s*(\d+(?:\.\d+)?)\s*%?\s*$/);if(match&&Number(match[1])<=100){if(result.abv&&Number(result.abv)!==Number(match[1]))warnings.push('酒精度采用原单元格显示值，已排除小数比例混用');result.abv=match[1];}}
 const ibus=[...new Set(sources.map(source=>source.fields.ibu).filter(Boolean))];
 if(ibus.length===1&&/^\d+(?:\.\d+)?$/.test(ibus[0]))result.ibu=ibus[0];
 const specs=sources.map(source=>(source.fields.packageSpec||'')+' '+(source.fields.liters||''));
 const kegLiters=[...new Set(specs.flatMap(spec=>{
  if(!/桶|keg/i.test(spec))return [];
  const match=spec.match(/(\d+(?:\.\d+)?)\s*(?:L(?![a-z])|升|公升)/i);
  return match?[match[1]]:[];
 }))];
 if(kegLiters.length===1){if(result.liters&&Number(result.liters)!==Number(kegLiters[0]))warnings.push('采用原表供货桶容量，酒标瓶罐容量单独保留');result.liters=kegLiters[0];}
 else if(kegLiters.length>1){result.liters='';warnings.push('原行含多个桶容量，须逐规格核对');}
 if(result.untappdRating&&!result.untappdSource)result.untappdSource='供应商原表评分，未核实官网来源及评分人数';
 for(const field of ['quotedPrice','quoteCurrency','quoteBasis','quoteSource']){const values=[...new Set(sources.map(source=>source.fields[field]||''))];result[field]=values.length===1?values[0]:'';}
 // A model cannot reintroduce excluded contacts or order facts.
 for(const field of ['contactName','contactPhone','wechat','orderedCount','quoteValidUntil','leadDays','expectedArrivalDate'])result[field]='';
 for(const field of Object.keys(result))if(typeof result[field]==='string'&&!['quotedPrice','quoteCurrency','quoteBasis','quoteSource'].includes(field))result[field]=safeValue(result[field]);
 return {fields:result,warnings};
}
