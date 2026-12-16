import {AssistantToolError,parseAssistantIntent,type AssistantContext,type AssistantIntent,type AssistantReceiptReview} from './system-assistant-tools';
import type {Beer} from './domain';
import {purchaseReceiptProgress,type Purchase} from './procurement';

/** Only validated receipt fields are retained inside the server-signed conversation. */
export type ReceiptDraft={beer?:string;supplier?:string;count?:number;liters?:number;source?:'direct'|'purchase';purchase?:string;purchasePrice?:string;produced?:string;expires?:string;arrived?:string;batch?:string};
export type ReceiptSelection={turn:number;source?:'direct'|'purchase';purchaseId?:string;beerId?:string};
export type ReceiptChoice={label:string;text:string;selection:Omit<ReceiptSelection,'turn'>};
export type ReceiptPreparation={draft:ReceiptDraft;questions:string[];intent?:AssistantIntent;summary:string;receipt?:Omit<AssistantReceiptReview,'source'>&{source?:'direct'|'purchase'};choices?:ReceiptChoice[]};
const optional=['purchasePrice','produced','expires','arrived','batch'] as const;
const directPermissions=['inventory.view','inventory.receive','beer.view'];
const purchasePermissions=['purchase.view','purchase.receive','inventory.receive'];
const normalize=(s:string)=>s.normalize('NFKC').trim().toLocaleLowerCase('zh-CN');
const title=(beer:Beer)=>`${beer.brewery} · ${beer.name}`;
const numberPattern='[-+负]?[0-9零〇一二两三四五六七八九十百.点]+';
const unconfirmedReceiptSuffix='(?:(?:本次|这次)?(?:实际)?(?:到货|到店|收到|收货|实收)(?:数量|桶数)?(?:尚未|还没|未|没|没有)(?:确认|核实)|(?:本次|这次)?(?:尚未|还没|未|没|没有)(?:确认|核实)(?:实际)?(?:到货|到店|收到|收货|实收))';
const unconfirmedReceiptCount=new RegExp(unconfirmedReceiptSuffix+'[?？]?$');
function ordinary(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new AssistantToolError('收货信息必须是普通对象');
 const output:Record<string,unknown>={};for(const key of Reflect.ownKeys(value)){const descriptor=Object.getOwnPropertyDescriptor(value,key)!;if(typeof key!=='string'||!('value'in descriptor)||['__proto__','prototype','constructor'].includes(key))throw new AssistantToolError('收货信息包含无效字段');output[key]=descriptor.value;}return output;
}
/** Legacy schemas stay strict elsewhere; the preparation boundary accepts only their known partial slots. */
function incoming(raw:unknown):ReceiptDraft{
 const envelope=ordinary(raw);if(Object.keys(envelope).some(key=>!['tool','args'].includes(key))||typeof envelope.tool!=='string'||!['prepare_receipt','receive_stock','receive_purchase'].includes(envelope.tool))throw new AssistantToolError('不是收货准备动作');
 const args=ordinary(envelope.args),allowed=envelope.tool==='receive_purchase'?['purchase','count','produced','expires','arrived','batch']:envelope.tool==='receive_stock'?['beer','count','liters',...optional]:undefined;
 if(allowed&&Object.keys(args).some(key=>!allowed.includes(key)))throw new AssistantToolError('收货信息包含未开放字段');
 return parseAssistantIntent({tool:'prepare_receipt',args}).args as ReceiptDraft;
}
function numeric(text:string):number|undefined{
 const normalized=normalize(text).replaceAll('两','二').replaceAll('〇','零');if(/^\d+(?:\.\d+)?$/.test(normalized))return Number(normalized);
 const digits:Record<string,number>={零:0,一:1,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
 const parts=normalized.split(/[点.]/);if(parts.length>2||parts[0].length>1&&!/[十百]/.test(parts[0])||/[一二三四五六七八九]{2}/.test(parts[0]))return;let total=0,current=0;
 for(const char of parts[0]){if(char in digits)current=digits[char];else if(char==='十'||char==='百'){total+=(current||1)*(char==='十'?10:100);current=0;}else return;}
 const whole=total+current;if(!parts[1])return whole;const fraction=[...parts[1]].map(char=>char in digits?String(digits[char]):/^\d$/.test(char)?char:'?').join('');return fraction.includes('?')?undefined:Number(`${whole}.${fraction}`);
}
function declarative(text:string){
 const statement=text.replace(/还是(?:原来|原先)(?:的)?(?:这|那|同一)(?:一)?(?:笔|单|款)/g,'');
 return !/[?？]|[吗么](?=$|[，,。；;！!\s])|(?:是否|是不是|能否|如果|假如|要是|假设|倘若|可能|大概|也许|应该|或许|还是|或者|或是|不确定|未确定)/.test(statement);
}
function clauses(text:string){return normalize(text).split(/[，,。；;！!\n]/).filter(Boolean);}
function positive(clause:string){return declarative(clause)&&!/(?:不是|并非|不要|不能|不按|不收|不直接|未确认|尚未|没有收到|没收到|未收到|没有到|没到|未到)/.test(clause);}
/** A named object can be certain while its arrival/count predicate is not.
 * Only closed receipt suffixes may be separated; uncertainty before the name
 * or about the object itself must still prevent selection.
 */
function affirmedReceiptReference(clause:string,ref:string){
 if(!hasRef(clause,ref))return false;if(positive(clause))return true;
 const end=clause.indexOf(normalize(ref))+normalize(ref).length,subject=clause.slice(0,end),suffix=clause.slice(end).trim();
 if(!positive(subject))return false;
 const object='(?:(?:这|那|本|该|当前)(?:一)?(?:笔|张|单|款)(?:采购|订单|订购单|酒)?)?(?:的?(?:实际)?(?:实收)?(?:数量|桶数))?';
 const qualifiers='(?:(?:是不是|是否|可能|大概|也许|应该|或许|不是|并非|没有|还|尚|并|完全|已经|全部|实际|本次|这次|只|都|全|已|没|未|不)\\s*){0,8}';
 const measured=new RegExp('^'+object+qualifiers+'(?:(?:收到了?|实收|到了?|到货|到店|收货|入库)'+qualifiers+')?'+numberPattern+'\\s*桶(?:[吗么])?[?？]?(?:我还没核实)?$');
 const pending=new RegExp('^'+object+'(?:还|尚|完全|根本|并)?(?:没有|没|未)(?:实际)?(?:全部|全都|都|全)?(?:到齐|到货|到店|到全|到|收到|收齐)(?:过|了)?$');
 const unconfirmed=new RegExp('^'+object+unconfirmedReceiptSuffix+'[?？]?$');
 return measured.test(suffix)||pending.test(suffix)||unconfirmed.test(suffix);
}
function isOrderChoice(turn:string){return /^\s*选择第[0-9零〇一二两三四五六七八九十百]+笔已有采购收货(?:[：:]|\s|$)/.test(normalize(turn));}
function quantityEvidence(turns:string[],kind:'count'|'liters',beers:Beer[]):{value?:number;disputed:boolean}{
 let latest:number|undefined,disputed=false,latestRefs:string[]=[];
 for(const turn of turns){
  // Generated choice descriptions identify an order; they never correct the quantity actually reported.
  if(isOrderChoice(turn)&&!/(?:更正|改为|改成|实际到货|实际收到)/.test(turn))continue;
  if(kind==='count'&&/(?:订购|订了|订单(?:总数|数量|桶数)|采购(?:总数|数量|桶数)|订单上(?:订|写|记)|应到|预定|计划|总数)/.test(turn)&&!/(?:实收|实际|收到|到货|到店|到了|入库)/.test(turn))continue;
  const unit=kind==='count'?'桶':'(?:升|l)(?![a-z])';
  // Keep the rejected and replacement values in separate clauses even when
  // the speaker omits a pause: “不是五桶是三桶”. Questions remain disputed.
  const correction=new RegExp(`不是\\s*${numberPattern}\\s*${unit}\\s*[，,]?\\s*(?:而)?是\\s*`,'gi');
  const statement=normalize(turn).replace(correction,match=>match.replace(/\s*[，,]?\s*(?:而)?是\s*$/,'，是'));
  const corrected=statement!==normalize(turn)||new RegExp(`不是\\s*${numberPattern}\\s*${unit}\\s*[，,]\\s*(?:而)?是`,'i').test(statement);
  const values:number[]=[];let invalidMeasure=false,ignoredOtherBeer=false,valueRefs=latestRefs;
  for(const clause of clauses(statement)){const pattern=kind==='count'?new RegExp(`(${numberPattern})\\s*桶`,'g'):new RegExp(`(${numberPattern})\\s*(?:升|l)(?![a-z])`,'gi');
   const refs=beers.filter(beer=>hasRef(clause,beer.id)||hasRef(clause,beer.name)).map(beer=>beer.id);
   const withdrawn=kind==='count'&&(/(?:没有|没|未)(?:实际)?(?:到货|到店|收到|到)(?:过|了)?[?？]?$/.test(clause)||unconfirmedReceiptCount.test(clause));
   if(withdrawn||!positive(clause)){if(withdrawn||pattern.test(clause)){if(refs.length&&valueRefs.length&&refs.every(id=>!valueRefs.includes(id))){ignoredOtherBeer=true;continue;}values.length=0;invalidMeasure=true;}continue;}
   if(kind==='liters'&&/(?:罐|毫升|瓶|杯|价格|售价|成本|元|日期|到期|生产日期)/.test(clause)&&!/(?:每桶|桶装|桶容量|规格)/.test(clause))continue;
   for(const match of clause.matchAll(pattern)){
    if(kind==='count'){
     const before=clause.slice(0,match.index),after=clause.slice(match.index!+match[0].length);
     const actual=/(?:收到|收到了|实收|实际(?:到货|收到|到了|到店|到|收)?|本次(?:到货|收到|到店|收货|收)|到货了?|到店了?|到了|入库|更正为|改为|改成)[^桶0-9零〇一二两三四五六七八九十百]*$/.test(before)||corrected&&declarative(turn)&&/^(?:而)?是\s*$/.test(before);
     const remainingArrived=!/(?:假定|预计|预期|计划|打算|准备|将要|将来|明天|后天|万一)/.test(clause)&&/(?:剩下|剩余)(?:的)?\s*$/.test(before)&&/^(?:已经|已)?实际(?:全部|全都|都)?(?:到齐|收齐)(?:了)?$/.test(after);
     const order=/(?:订购|订单|采购单|采购|预定|计划|应到|未收|已收|累计|合计|总共)[^桶]*$/.test(before);
     const standalone=/^\s*$/.test(before)&&/^\s*$/.test(after);
     if(!actual&&!remainingArrived&&(order||!standalone))continue;
    }
    const prefix=clause.slice(Math.max(0,match.index!-4),match.index);if(/(?:不是|不要|不满|不足|少于|超过|最多|至少|约|大概)$/.test(prefix))continue;const value=numeric(match[1]);if(value!==undefined&&(kind==='count'?Number.isInteger(value)&&value>=1&&value<=100:value>=0.01&&value<=1000)){values.push(value);invalidMeasure=false;if(refs.length)valueRefs=refs;}else{values.length=0;invalidMeasure=true;}}
  }
  const touches=kind==='count'?new RegExp(`(?:${numberPattern})\\s*桶`).test(normalize(turn)):new RegExp(`(?:${numberPattern})\\s*(?:升|l)(?![a-z])`,'i').test(normalize(turn));
  if(!invalidMeasure&&values.length&&new Set(values).size===1){latest=values[0];disputed=false;latestRefs=valueRefs;}
  else if(invalidMeasure||new Set(values).size>1||!ignoredOtherBeer&&touches&&!positive(turn)){latest=undefined;disputed=true;}
 }
 return {value:latest,disputed};
}
function sourceEvidence(turns:string[]):{value?:'direct'|'purchase';disputed:boolean}{
 let source:'direct'|'purchase'|undefined,disputed=false;
 for(const turn of turns){let direct=false,purchase=false;for(const clause of clauses(turn)){if(!positive(clause))continue;
  direct ||= /(?:直接入库|普通入库|不关联采购|无采购单|没有采购单|未建采购)/.test(clause);
  // A refusal to associate is direct-intake evidence, not an affirmative
  // occurrence of the substring “关联采购”. Keep any separate affirmation.
  const purchaseClause=clause.replace(/不关联采购|无采购单|没有采购单|未建采购/g,'');
  purchase ||= /(?:已有采购|采购单|采购记录|这笔采购|按采购|采购收货|关联采购)/.test(purchaseClause)&&/(?:收货|到店|收到|选择|关联|按采购)/.test(purchaseClause);
 }if(!declarative(turn)&&/(?:直接入库|普通入库|关联采购|采购收货|已有采购)/.test(turn)){source=undefined;disputed=true;}
 else if(direct!==purchase){source=direct?'direct':'purchase';disputed=false;}else if(/(?:直接入库|普通入库|关联采购|采购收货|已有采购)/.test(turn)&&(!positive(turn)||direct&&purchase)){source=undefined;disputed=true;}}
 return {value:source,disputed};
}
const purchaseReferences=(purchase:Purchase)=>[purchase.id,purchase.orderRef?.number].filter((value):value is string=>!!value);
const purchaseFieldSuffix=new RegExp('^(?:的)?(?:原来|原先|之前|旧|原)*(?:的)?(?:备注|实付价|每桶实付金额|进货价(?:格)?|采购成本|成本|单价|价格|批次(?:号)?|(?:实际)?到货日期|到店日期|到达日期|生产日期|到期日期|效期|实收(?:数量|桶数)?|收货(?:数量|桶数)|订购(?:数量|桶数)|订单总数|数量|桶数|容量|规格|'+numberPattern+'\\s*(?:桶|升|l))');
function purchaseReferenceIsFieldOnly(clause:string,ref:string){
 const suffix=clause.slice(clause.indexOf(normalize(ref))+normalize(ref).length).trimStart().replace(/^(?:不是|并非|不收|不要|不用|不按)\s*/,'');
 return purchaseFieldSuffix.test(suffix);
}
function rejectsPurchaseSelection(clause:string,purchases:Purchase[]){
 if(/取消(?:关联|选择)|撤回(?:关联|选择)|解除关联/.test(clause))return true;
 const negative='(?:不是|并非|不选|不用|不要|不按|别选|别用|暂不按)',references=purchases.flatMap(purchaseReferences).map(normalize),objects:{at:number;end:number}[]=[];
 const append=(at:number,end:number)=>{const gap=clause.slice(end).match(/^\s*(?:(?:编号|单号|[:：#])\s*)?/)![0];for(const ref of references)if(clause.slice(end+gap.length).startsWith(ref)&&hasRef(clause,ref)){end+=gap.length+ref.length;break;}objects.push({at,end});};
 for(const match of clause.matchAll(/(?:这|那|本|该|当前)(?:一)?(?:笔|张|单)(?:采购单|采购|订单|订购单|单据)?/g))append(match.index!,match.index!+match[0].length);
 for(const match of clause.matchAll(/采购单|采购记录|采购|订单|订购单/g))append(match.index!,match.index!+match[0].length);
 for(const ref of references)if(hasRef(clause,ref))for(let at=clause.indexOf(ref);at>=0;at=clause.indexOf(ref,at+ref.length))objects.push({at,end:at+ref.length});
 // Classify the suffix of the complete object once. A shorter optional noun
 // must never backtrack around “的批次/实收数量” and cancel the whole order.
 const complete=objects.filter((item,index,all)=>!all.some((other,otherIndex)=>otherIndex!==index&&other.at<=item.at&&other.end>=item.end&&(other.at<item.at||other.end>item.end||otherIndex<index)));
 const classified=complete.map(object=>({prefix:clause.slice(0,object.at),suffix:clause.slice(object.end).trimStart()})).filter(object=>!purchaseFieldSuffix.test(object.suffix));
 if(/(?:别|不要|暂不|先不)(?:收货|办理实收)/.test(clause))return true;
 return classified.some(({prefix,suffix})=>new RegExp(negative+'\\s*(?:(?:按|关联|选择)\\s*)?$').test(prefix)||/^(?:这单|这笔|这张)?(?:选错了?|不是我要的|不是本次的|不对|不要了)/.test(suffix)||/(?:先|暂时|现在|当前)?(?:不要|别|暂不|先不)(?:收货|入库|办理|使用|选择)/.test(suffix));
}
/** Numbers followed by keg/volume units are measurements, never order IDs. */
const explicitPurchaseSwitch=/(?:改按|改选)\s*(?:采购单|采购|订单|订购单)|(?:另(?:一)?|其他|下一)(?:笔|张|单)(?:采购单|采购|订单|订购单)|(?:改办|换)(?:一)?(?:笔|张|单)(?:采购单|采购|订单|订购单)/;
function unknownPurchaseReference(clause:string,rawPurchase?:string){
 if(explicitPurchaseSwitch.test(clause))return true;
 const references=clause.replace(new RegExp(numberPattern+'\\s*(?:桶|升|l)(?![a-z])','gi'),'');
 const deictic=/^(?:(?:当前|原来|原先|这|那|本|该)(?:的)?)*(?:这|那|本|该)?(?:一)?(?:笔|张|单)(?:采购|订单|订购单)?$/;
 if(rawPurchase&&!deictic.test(rawPurchase)&&hasRef(references,rawPurchase))return true;
 return /(?:采购单|采购记录|采购|订单|订购单)\s*(?:编号|单号|[:：#])?\s*[a-z0-9][a-z0-9_-]{1,149}/i.test(references);
}
function evidenceTurns(value:{turns:string[];selection?:ReceiptSelection}):string[]{
 const source=ordinary(value);if(Object.keys(source).some(key=>!['turns','selection'].includes(key))||!Array.isArray(source.turns)||source.turns.length>6)throw new AssistantToolError('收货对话证据无效');
 const result:string[]=[];for(let index=0;index<source.turns.length;index++){const descriptor=Object.getOwnPropertyDescriptor(source.turns,String(index));if(!descriptor||!('value'in descriptor)||typeof descriptor.value!=='string'||descriptor.value.length>2000)throw new AssistantToolError('收货对话证据无效');result.push(descriptor.value);}if(result.join('').length>6000)throw new AssistantToolError('收货对话过长，请重新开始');return result;
}
function hasRef(turn:string,ref:string){const haystack=normalize(turn),needle=normalize(ref);if(!needle)return false;if(/^[a-z0-9_-]+$/i.test(needle)){const at=haystack.indexOf(needle);return at>=0&&!/[a-z0-9_-]/i.test(haystack[at-1]||'')&&!/[a-z0-9_-]/i.test(haystack[at+needle.length]||'');}return haystack.includes(needle);}
function beerRows(context:AssistantContext,ref:string){const key=normalize(ref),exact=context.state.beers.find(beer=>beer.id===ref);return exact?[exact]:context.state.beers.filter(beer=>normalize(beer.name)===key||normalize(title(beer))===key||normalize(`${beer.brewery}的${beer.name}`)===key);}
function orderChoices(rows:Purchase[],context:AssistantContext){
 const names=context.permissions.includes('beer.view')||context.permissions.includes('inventory.view'),suppliers=context.permissions.includes('supplier.view');
 return rows.slice(0,8).map(purchase=>{const progress=purchaseReceiptProgress(purchase),beer=names?context.state.beers.find(item=>item.id===purchase.beerId):undefined;
  return {label:`单号 ${purchase.id}${suppliers?' · '+purchase.supplierName:''}${beer?' · '+title(beer):''} · ${purchase.liters}L · 订购${progress.ordered}/已收${progress.received}/未收${progress.remaining}桶`,text:`选择已有采购 ${purchase.id} 收货`,selection:{source:'purchase' as const,purchaseId:purchase.id}};
 });
}
const optionalLabels:Record<typeof optional[number],RegExp>={purchasePrice:/实付价|每桶实付金额|进货价|采购价|进店价|成本/,produced:/生产(?:日期)?/,expires:/到期|保质期/,arrived:/到货日期|到店日期|到达日期/,batch:/批次(?:号)?/};
export function mentionsReceiptOptionalFact(key:typeof optional[number],clause:string){
 const genericDates=/日期/.test(clause)&&!/(?:生产|到期|保质|到货|到店|到达)/.test(clause);
 return optionalLabels[key].test(clause)||(['produced','expires','arrived'].includes(key)&&genericDates)||key==='arrived'&&/(?:今天|今日).*(?:到货|到店|到达)|(?:到货|到店|到达).*(?:今天|今日)/.test(clause);
}
function exactFact(clause:string,value:string){
 const escaped=normalize(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const dates=normalize(clause).replace(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*(?:日|号)?/g,(_,year,month,day)=>`${year}-${month.padStart(2,'0')}-${day.padStart(2,'0')}`);
 return new RegExp(`(^|[^a-z0-9_.-])${escaped}(?=$|[^a-z0-9_.-])`,'i').test(dates);
}
/** Shared receipt boundary: a model-supplied optional field needs a labeled user fact. */
export function matchesReceiptOptionalFact(key:typeof optional[number],value:string,clause:string,today?:string){
 if(!mentionsReceiptOptionalFact(key,clause))return false;
 if(value==='')return /(?:不填|不填写|留空|清空|都空|都不填|不要填|未知|不详)/.test(clause);
 if(!positive(clause))return false;
 if(key==='purchasePrice'){const match=clause.match(/(?:实付价|每桶实付金额|进货价|采购价|进店价|成本)\s*(?:更正为|改为|改成|为|是|[:：])?\s*(?:人民币|￥|¥)?\s*(\d+(?:\.\d+)?)/);return !!match&&/^\d+(?:\.\d+)?$/.test(value)&&Number(match[1])===Number(value);}
 if(key==='arrived'&&today===value&&/(?:今天|今日).*(?:到货|到店|到达)|(?:到货|到店|到达).*(?:今天|今日)/.test(clause))return true;
 return exactFact(clause,value);
}
function mergeOptional(draft:ReceiptDraft,raw:ReceiptDraft,turns:string[]){
 for(const clause of clauses(turns.at(-1)||'')){
  const clear=/(?:不填|不填写|留空|清空|都空|都不填|不要填)/.test(clause);
  for(const key of optional){
   const labeled=mentionsReceiptOptionalFact(key,clause);
   if(clear&&labeled){draft[key]='';continue;}
   const value=raw[key];if(value!==undefined&&value!==''&&matchesReceiptOptionalFact(key,value,clause))draft[key]=value;
   else if(labeled&&draft[key]!==undefined&&!matchesReceiptOptionalFact(key,draft[key]!,clause))delete draft[key];
  }
 }
}
/** Only authorized unreceived orders and explicit user facts can prepare a receipt. No writes occur here. */
export function prepareAssistantReceipt(rawIntent:unknown,prior:ReceiptDraft|undefined,context:AssistantContext,evidence:{turns:string[];selection?:ReceiptSelection}):ReceiptPreparation{
 const raw=incoming(rawIntent),draft:ReceiptDraft=prior?parseAssistantIntent({tool:'prepare_receipt',args:ordinary(prior)}).args as ReceiptDraft:{},turns=evidenceTurns(evidence);
 if(context.mustChangePassword||!context.permissions.includes('inventory.receive'))throw new AssistantToolError('当前账号没有收货权限或需先更改密码','FORBIDDEN');
 const can=(permissions:string[])=>permissions.every(permission=>context.permissions.includes(permission)),canBeer=context.permissions.includes('beer.view')||context.permissions.includes('inventory.view'),canDirect=can(directPermissions),canPurchase=can(purchasePermissions),canSupplier=context.permissions.includes('supplier.view');
 if(raw.supplier&&!canSupplier)throw new AssistantToolError('按供应商定位收货需要供应商查看权限','FORBIDDEN');
 const selection=evidence.selection;if(selection&&(!Number.isInteger(selection.turn)||selection.turn<0||selection.turn>=turns.length||Object.keys(selection).some(key=>!['turn','source','purchaseId','beerId'].includes(key))||selection.source!==undefined&&!['direct','purchase'].includes(selection.source)||selection.purchaseId!==undefined&&typeof selection.purchaseId!=='string'||selection.beerId!==undefined&&typeof selection.beerId!=='string'))throw new AssistantToolError('受控选择无效');
 const questions:string[]=[],choices:ReceiptChoice[]=[];let beer:Beer|undefined,selected:Purchase|undefined;
 const done=(summary:string,intent?:AssistantIntent):ReceiptPreparation=>{
  const progress=selected?purchaseReceiptProgress(selected):undefined,receipt={...(draft.source?{source:draft.source}:{}),...(selected?{purchaseId:selected.id,...(canSupplier?{supplierName:selected.supplierName}:{}),orderedCount:progress!.ordered,receivedCount:progress!.received,remainingCount:progress!.remaining}:{}),...(canBeer&&(beer?.name||selected?.sourceItem?.beerName)?{beerName:beer?.name||selected!.sourceItem!.beerName}:{}),...(draft.liters!==undefined?{liters:draft.liters}:{}),...(draft.count!==undefined?{actualCount:draft.count}:{}),missingFields:[...(draft.count===undefined?['count' as const]:[]),...(draft.liters===undefined?['liters' as const]:[])]};
  return {draft,questions,summary,receipt,...(intent?{intent}:{}),...(choices.length?{choices}:{})};
 };
 mergeOptional(draft,raw,turns);
 if(selection?.turn===turns.length-1){if(selection.source){if(selection.source==='direct'&&draft.source==='purchase')delete draft.liters;draft.source=selection.source;delete draft.purchase;}if(selection.purchaseId)draft.purchase=selection.purchaseId;if(selection.beerId){draft.beer=selection.beerId;delete draft.purchase;}}
 const countFact=quantityEvidence(turns,'count',context.state.beers),litersFact=quantityEvidence(turns,'liters',context.state.beers),sourceFact=sourceEvidence(selection?turns.slice(selection.turn+1):turns),actualCount=countFact.value,actualLiters=litersFact.value,actualSource=sourceFact.value;
 if(countFact.disputed)delete draft.count;if(litersFact.disputed)delete draft.liters;if(sourceFact.disputed){delete draft.source;delete draft.purchase;}
 if(actualCount!==undefined)draft.count=actualCount;if(actualLiters!==undefined)draft.liters=actualLiters;
 if(actualSource!==undefined){if(actualSource!==draft.source){if(draft.source==='purchase'&&actualSource==='direct'&&actualLiters===undefined)delete draft.liters;delete draft.purchase;}draft.source=actualSource;}
 const relevant=prior?turns.slice(-1):turns.filter(declarative),objectTurns=prior?turns.slice(-1):turns;
 if(canBeer){for(const turn of objectTurns){
  const parts=clauses(turn),currentBeerIds=draft.beer?beerRows(context,draft.beer).map(item=>item.id):undefined;
  const scopedStrong=context.state.beers.filter(item=>parts.some(clause=>!positive(clause)&&[item.id,title(item),`${item.brewery}的${item.name}`].some(ref=>affirmedReceiptReference(clause,ref))));
  if(currentBeerIds&&scopedStrong.length===1&&!currentBeerIds.includes(scopedStrong[0].id)){
   draft.beer=scopedStrong[0].id;delete draft.purchase;
   const count=quantityEvidence([turn],'count',context.state.beers).value,liters=quantityEvidence([turn],'liters',context.state.beers).value;
   if(count===undefined)delete draft.count;else draft.count=count;if(liters===undefined)delete draft.liters;else draft.liters=liters;
   questions.push('明确的酒厂或酒款与原草稿不同，请核对本次对象、实收数量和规格。');continue;
  }
  const affirmed=(item:Beer,ref:string)=>parts.some(clause=>hasRef(clause,ref)&&(positive(clause)||(!currentBeerIds||currentBeerIds.includes(item.id))&&affirmedReceiptReference(clause,ref)));
  const strong=context.state.beers.filter(item=>[item.id,title(item),`${item.brewery}的${item.name}`].some(ref=>affirmed(item,ref))),mentioned=context.state.beers.filter(item=>affirmed(item,item.name));
  let next:string|undefined;if(strong.length===1)next=strong[0].id;else if(!strong.length&&mentioned.length===1)next=mentioned[0].id;else if(!strong.length&&mentioned.length>1&&new Set(mentioned.map(item=>normalize(item.name))).size===1)next=mentioned[0].name;
  if(next&&next!==draft.beer){draft.beer=next;delete draft.purchase;}
  else if(!next&&context.state.beers.some(item=>hasRef(turn,item.name)||hasRef(turn,item.id))&&(!positive(turn)||strong.length>1||mentioned.length>1)){delete draft.beer;delete draft.purchase;questions.push('酒款选择尚未明确，请重新确认唯一酒厂和酒名。');}
 }}
 if(draft.beer&&canBeer){const matches=beerRows(context,draft.beer);if(matches.length===1){beer=matches[0];draft.beer=beer.id;}else if(matches.length>1){questions.push('酒名对应多个酒款，请选择酒厂和完整酒名。');choices.push(...matches.slice(0,8).map(item=>({label:title(item),text:`确认酒款 ${item.id}`,selection:{beerId:item.id}})));return done('请先选择唯一酒款');}else delete draft.beer;}
 let supplierWithdrawal=-1,supplierAffirmation=-1;
 if(canSupplier){
  const supplierRefs=new Map<string,string>();for(const purchase of context.state.purchases)supplierRefs.set(purchase.supplierId,purchase.supplierName);for(const item of context.suppliers||[]){const id=typeof item.id==='string'?item.id:typeof item._id==='string'?item._id:'';if(id)supplierRefs.set(id,item.name);}
  for(let index=0;index<turns.length;index++)for(const clause of clauses(turns[index])){if([...supplierRefs].some(([id,name])=>hasRef(clause,id)||hasRef(clause,name))){if(positive(clause))supplierAffirmation=index;else supplierWithdrawal=index;}}
  for(const turn of relevant){const refs=[...supplierRefs].filter(([id,name])=>clauses(turn).some(clause=>positive(clause)&&(hasRef(clause,id)||hasRef(clause,name))));if(refs.length===1){if(draft.supplier!==refs[0][0])delete draft.purchase;draft.supplier=refs[0][0];}else if(refs.length>1&&new Set(refs.map(([,name])=>normalize(name))).size===1){draft.supplier=refs[0][1];delete draft.purchase;}}
  if(supplierWithdrawal>Math.max(supplierAffirmation,selection?.turn??-1)){delete draft.supplier;delete draft.purchase;}

 }
 const supplierMatches=(item:Purchase)=>!draft.supplier||canSupplier&&(item.supplierId===draft.supplier||normalize(item.supplierName)===normalize(draft.supplier));
 const pending=canPurchase?context.state.purchases.filter(item=>['reserved','transit'].includes(item.logistics)&&purchaseReceiptProgress(item).remaining>0&&(!beer||item.beerId===beer.id)&&supplierMatches(item)).sort((a,b)=>a.id.localeCompare(b.id)):[];
 let withdrawal=-1,selectionAt=selection?.turn??-1,unresolvedTarget=-1,lastExplicitAt=-1,lastExplicit:Purchase|undefined;
 // Preserve clause order: rejecting one order and affirming a different one in
 // the same sentence must not restore the rejected target or erase the new one.
 for(let index=0;index<turns.length;index++){
  const parts=clauses(turns[index]);for(let part=0;part<parts.length;part++){const clause=parts[part],at=index+(part+1)/(parts.length+1);
   const rejected=rejectsPurchaseSelection(clause,context.state.purchases);if(rejected)withdrawal=at;
   if(explicitPurchaseSwitch.test(clause))unresolvedTarget=at;
   if(rejected)continue;
   const orderWords=/(?:采购|订单|订购单|收货)/.test(clause),referenced=context.state.purchases.filter(item=>hasRef(clause,item.id)),matches=referenced.filter(item=>affirmedReceiptReference(clause,item.id));
   if(matches.length===1){selectionAt=at;lastExplicitAt=at;lastExplicit=matches[0];}
   else if(matches.length>1){unresolvedTarget=at;lastExplicit=undefined;}
   else if(referenced.some(item=>!purchaseReferenceIsFieldOnly(clause,item.id))||!referenced.length&&orderWords&&unknownPurchaseReference(clause,raw.purchase)){unresolvedTarget=at;lastExplicit=undefined;}
  }
 }
 const disputedSelection=sourceFact.disputed||withdrawal>selectionAt||unresolvedTarget>selectionAt||supplierWithdrawal>Math.max(supplierAffirmation,selectionAt);
 if(disputedSelection)delete draft.purchase;
 if(canPurchase&&draft.source!=='direct'){
  if(lastExplicit&&!disputedSelection&&(!prior||Math.floor(lastExplicitAt)===turns.length-1))selected=lastExplicit;
 if(!selected&&draft.purchase)selected=context.state.purchases.find(item=>item.id===draft.purchase);
  if(selected&&(!supplierMatches(selected)||beer&&selected.beerId!==beer.id)){questions.push('单号与明确的酒款或供应商不一致，请重新核对。');delete draft.purchase;selected=undefined;return done('采购信息不一致，未生成预览');}
  // The server has already checked this UI focus. It only supplies an initial
  // target; explicit new objects, direct intake and withdrawals take precedence.
  if(!selected&&!disputedSelection&&!prior){const focused=context.state.purchases.find(item=>item.id===context.lifecycle?.selectedPurchaseId);if(focused&&supplierMatches(focused)&&(!beer||beer.id===focused.beerId))selected=focused;}
  if(!selected&&!disputedSelection&&pending.length===1&&(!!beer||!!draft.supplier)){selected=pending[0];}
  if(selected){draft.source='purchase';draft.purchase=selected.id;}
 }
 if(draft.source==='purchase'&&selected){
  if(!canPurchase)throw new AssistantToolError('未获采购收货权限','FORBIDDEN');const progress=purchaseReceiptProgress(selected);
  if(!['reserved','transit','arrived'].includes(selected.logistics)){questions.push('采购状态异常，请返回原订购单核对；不会生成收货预览。');return done('采购状态待核查');}
  if(selected.logistics==='arrived'||progress.remaining<=0){questions.push('这笔采购已经收齐，请核对原酒桶；不会重复新增库存。');return done('采购已收齐，停止重复入库');}
  if(!selected.beerId||!context.state.beers.some(item=>item.id===selected!.beerId)){delete draft.beer;if(draft.liters===undefined&&!litersFact.disputed)draft.liters=selected.liters;if(actualLiters!==undefined&&actualLiters!==selected.liters)questions.push(`本次明确每桶${actualLiters}升，订单规格为${selected.liters}升，请保留已报容量并核对规格。`);questions.push('本款订单尚未关联有效共享酒款，请先在酒款准备页明确关联后再办理实收；订单、数量及来源继续保留。');return done('订购已保存，待专用准备流程确认酒款关联');}
  if(actualLiters!==undefined&&actualLiters!==selected.liters){questions.push(`本次明确每桶${actualLiters}升，订单规格为${selected.liters}升，请核对规格。`);return done('容量与订单不一致');}
  if(!litersFact.disputed)draft.liters=selected.liters;if(canBeer){draft.beer=selected.beerId;beer=context.state.beers.find(item=>item.id===selected!.beerId);}
  if(draft.count===undefined)questions.push('本次实际收到多少桶？订单数量不会作为实收数量。');
  else if(draft.count>progress.remaining)questions.push(`本次实收${draft.count}桶超过订单未收${progress.remaining}桶，请核对本次数量。`);
  if(litersFact.disputed)questions.push('每桶容量尚未确认，请核对订单规格。');
  if(questions.length){choices.push(...orderChoices(pending,context));if(canDirect)choices.push({label:'直接入库（不关联订购单）',text:'按直接入库处理',selection:{source:'direct'}});return done('已找到订购单，请集中核对本次实收数量和规格');}
  const args:Record<string,unknown>={purchase:selected.id,count:draft.count};for(const key of ['produced','expires','arrived','batch'] as const)if(Object.hasOwn(draft,key))args[key]=draft[key];
  return done(`采购 ${selected.id}：本次${draft.count}桶，原已收${progress.received}桶，确认后剩余${progress.remaining-draft.count!}桶`,parseAssistantIntent({tool:'receive_purchase',args}));
 }
 if(draft.source!=='direct'){
  if(draft.source==='purchase'&&!canPurchase)throw new AssistantToolError('未获采购收货权限','FORBIDDEN');
  if(pending.length){questions.push(pending.length===1?'请明确选择这笔待收货采购。':'找到多笔待收货采购，请选择对应订购单。');choices.push(...orderChoices(pending,context));}
  else questions.push('未找到与明确条件匹配的未收齐采购，可核对单号或明确选择直接入库。');
  if(canDirect)choices.push({label:'直接入库（不关联订购单）',text:'按直接入库处理',selection:{source:'direct'}});
  return done('已查询权限内待收货采购，尚未写入库存');
 }
 if(!canDirect)throw new AssistantToolError('直接入库需要库存查看、库存收货和酒款查看权限','FORBIDDEN');delete draft.purchase;
 if(!beer)questions.push('请提供准确的酒厂和酒款名称。');if(draft.count===undefined)questions.push('本次实际到店多少桶？');if(draft.liters===undefined)questions.push('每桶多少升？不会默认20L。');
 if(questions.length||!beer||draft.count===undefined||draft.liters===undefined)return done('直接入库信息待补充，请在同一卡核对数量和容量');
 const args:Record<string,unknown>={beer:beer.id,count:draft.count,liters:draft.liters};for(const key of optional)if(Object.hasOwn(draft,key))args[key]=draft[key];
 return done(`直接入库：${title(beer)}，本次${draft.count}桶 × ${draft.liters}L`,parseAssistantIntent({tool:'receive_stock',args}));
}
