import {paidUnitPrice} from './paid-unit-price';
import {command,current,dayOf,firstAvailableTap,isAvailableReserve,mountArrangement,match,slots,statusNames,type Beer,type Keg,type Store} from './domain';
import {can,requiredCommandPermissions,type Permission} from './permissions';
import {optionalCalendarDate,optionalPurchasePrice,purchaseReceiptProgress} from './procurement';
import type {AssistantContext,AssistantIntent,AssistantReceiptReview,AssistantToolResolution} from './system-assistant-tools';
import {assistantLifecycleModelFacts} from './system-assistant-lifecycle';
import type {SystemAssistantBusinessContext} from './system-assistant-tencent';
import {matchesReceiptOptionalFact,mentionsReceiptOptionalFact} from './system-assistant-receipt';

export type AssistantBusinessOperation={action:'mount'|'finish'|'replace'|'receive';tap?:number;beer?:string;target?:string;count?:number;liters?:number;source?:'direct'|'purchase';purchase?:string;slot?:string;reason?:string;sameBeer?:boolean;wholeOrder?:boolean;purchasePrice?:string;produced?:string;expires?:string;arrived?:string;batch?:string};
export type AssistantBusinessAction={id:string;index:number;tool:string;summary:string;impact:string[];target:Record<string,unknown>;commandIndexes:number[];lifecycle?:{purchaseId:string;beerId:string;action:string;planId?:string};receiptReview?:AssistantReceiptReview};
export type AssistantBusinessConfirmation={actionId:string;kind:'physical_connection';kegId:string;commandIndex:number;automaticTap?:boolean};
type StoreCommand={type:string;payload:Record<string,unknown>};
class NeedInformation extends Error{}
/** A fixed internal type lets the outer resolver preserve only real permission failures. */
export class AssistantBusinessPermissionError extends Error {
 readonly code='FORBIDDEN';
 constructor(message:string){super(message);this.name='AssistantToolError';}
}
function forbidden(message:string):never{throw new AssistantBusinessPermissionError(message);}
const norm=(value:string)=>value.normalize('NFKC').trim().toLocaleLowerCase('zh-CN');
const title=(beer:Beer)=>`${beer.brewery} · ${beer.name}`;
function identifyBeer(state:Store,ref:unknown):Beer{
 if(typeof ref!=='string'||!ref)throw new NeedInformation('请明确酒款名称或编号。');
 const key=norm(ref),exact=state.beers.find(item=>item.id===ref),rows=exact?[exact]:state.beers.filter(item=>norm(item.name)===key||norm(title(item))===key||norm(`${item.brewery}的${item.name}`)===key);
 if(rows.length!==1)throw new NeedInformation(rows.length?`酒名有歧义，请明确酒厂或编号：${rows.slice(0,8).map(item=>`${title(item)}（${item.id}）`).join('；')}`:`没有找到酒款“${ref}”，请提供已有酒款的准确名称或编号。`);
 return rows[0];
}
function numeric(raw:string){
 const value=norm(raw).replaceAll('两','二').replaceAll('〇','零').replace('点','.');if(/^\d+(?:\.\d+)?$/.test(value))return Number(value);
 const digits:Record<string,number>={零:0,一:1,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};let sum=0,next=0;
 const [whole,fraction,...extra]=value.split('.');if(extra.length||whole.length>1&&!/[十百]/.test(whole)||/[一二三四五六七八九]{2}/.test(whole))return NaN;
 for(const char of whole){if(char in digits)next=digits[char];else if(char==='十'||char==='百'){sum+=(next||1)*(char==='十'?10:100);next=0;}else return NaN;}
 if(fraction===undefined)return sum+next;const decimal=[...fraction].map(char=>char in digits?String(digits[char]):/^\d$/.test(char)?char:'?').join('');return !decimal||decimal.includes('?')?NaN:Number(`${sum+next}.${decimal}`);
}
/** User facts, rather than an order total or model inference, establish actual receipt quantities. */
function actualMeasureEvidence(turns:string[]|undefined,expected:number,kind:'count'|'liters',beer:Beer,beers:Beer[],receiptActions:number,purchaseId?:string){
 if(!turns)return true;let latest:number|undefined;
 for(const turn of turns){
  const normalized=norm(turn),values:number[]=[];let priorScope:string|undefined;
  const turnNames=beers.filter(item=>normalized.includes(norm(item.name))||normalized.includes(norm(item.id)));
  for(const clause of normalized.split(/[，,。；;\n]/)){
   const refs=beers.flatMap(item=>[item.name,item.id].flatMap(ref=>{const at=clause.indexOf(norm(ref));return at<0?[]:[{id:item.id,at,end:at+norm(ref).length}];})).sort((left,right)=>left.at-right.at);
   if(purchaseId&&clause.includes(norm(purchaseId))){const at=clause.indexOf(norm(purchaseId));refs.push({id:beer.id,at,end:at+purchaseId.length});refs.sort((left,right)=>left.at-right.at);}
   // Consume the complete numeric token; a fractional barrel must never become its integer suffix.
   const pattern=kind==='count'?/(?<![0-9零〇一二两三四五六七八九十百.点负+-])([-+负]?[0-9零〇一二两三四五六七八九十百.点]+)\s*桶/g:/(?<![0-9零〇一二两三四五六七八九十百.点负+-])([-+负]?[0-9零〇一二两三四五六七八九十百.点]+)\s*(?:升|l)(?![a-z])/gi;
   const matches=[...clause.matchAll(pattern)];
   const withdrawalScope=refs.at(-1)?.id||priorScope||(receiptActions===1&&!turnNames.length?beer.id:undefined);
   if(kind==='count'&&withdrawalScope===beer.id&&/(?:没有|没|未|尚未)(?:确认|核实)?(?:实际)?(?:收到|到货|到店)|(?:实收|到货)(?:还)?(?:未|没|没有)(?:确认|核实)|(?:别|不要|暂不)收货/.test(clause)){latest=undefined;values.length=0;}
   for(const found of matches){
    const previous=refs.filter(ref=>ref.end<=found.index!).at(-1),next=refs.find(ref=>ref.at>=found.index!+found[0].length);
    const connecting=previous&&/(?:和|以及|还有|、)[^，。；]*$/.test(clause.slice(previous.end,found.index));
    const scope=(connecting?next:previous||next)?.id||priorScope||(receiptActions===1&&!turnNames.length?beer.id:undefined);
    const shared=kind==='liters'&&/(?:每桶|规格).*(?:都|均|统一)|(?:都|均|统一).*(?:每桶|规格)/.test(clause);
    if(scope!==beer.id&&!shared)continue;
    if(/[?？]|[吗么](?=$|[，,。；;！!\s])|(?:如果|要是|假设|倘若|可能|大概|没收到|没有收到|未收到|尚未收到|没有到|没到|未到|不要|是否|不确定|不是|并非|还是|或者)/.test(clause)){latest=undefined;values.length=0;continue;}
    if(kind==='count'){
     if(/(?:订单|采购|订购|订了|应到|预定|计划|未收|累计)/.test(clause)&&!/(?:实收|实际|收到|到货|到店|到了|入库)/.test(clause))continue;
     if(!/(?:实收|实际|收到|收到了|到货|到店|到了|入库|更正|改为|改成)/.test(clause)&&!/^\s*[0-9零〇一二两三四五六七八九十百]+\s*桶\s*$/.test(clause))continue;
    }
    const value=numeric(found[1]);if(Number.isFinite(value)&&(kind!=='count'||Number.isInteger(value)&&value>=1&&value<=100))values.push(value);else{latest=undefined;values.length=0;}
   }
   if(refs.length)priorScope=refs.at(-1)!.id;
  }
  if(values.length)latest=new Set(values).size===1?values[0]:/(?:更正|改为|改成)/.test(normalized)?values.at(-1):undefined;
 }
 return latest===expected;
}
function wholeOrderEvidence(turns:string[]|undefined,beer:Beer,beers:Beer[],receiptActions:number,purchaseId:string){
 if(!turns)return true;let whole=false;
 for(const turn of turns){const normalized=norm(turn),turnHasNames=beers.some(item=>normalized.includes(norm(item.name))||normalized.includes(norm(item.id)));let scope:string|undefined;
  for(const clause of normalized.split(/[，,。；;\n]/)){
   const named=beers.filter(item=>clause.includes(norm(item.name))||clause.includes(norm(item.id)));
   if(clause.includes(norm(purchaseId)))scope=beer.id;else if(named.length===1)scope=named[0].id;else if(named.length>1)scope=undefined;
   const matches=scope===beer.id||receiptActions===1&&!turnHasNames;
   if(!matches)continue;
   if(/(?:整单|整笔|全单|全部|全都|全到|到齐|收齐)/.test(clause)&&/(?:到|收|入库)/.test(clause))whole=!/[?？]|(?:是否|没|未|不要|不确定|不是|部分|只到|先到)/.test(clause);
   else if(/(?:部分|只到|先到|实收|实际收到)/.test(clause)&&/桶/.test(clause))whole=false;
  }
 }
 return whole;
}
const safeTarget=(state:Store,keg:Keg,tap?:number)=>({beerId:keg.beerId,beerName:state.beers.find(item=>item.id===keg.beerId)?.name||keg.beerId,kegId:keg.id,liters:keg.liters,slot:keg.slot,...(tap?{tap}:{}),currentStatus:statusNames[keg.status]});
function receiptOptionalEvidence(turns:string[]|undefined,key:'produced'|'expires'|'arrived'|'batch'|'purchasePrice',value:string,beer:Beer,beers:Beer[],receiptActions:number,today:string,purchaseId?:string,known?:string){
 if(!turns)return true;let supported=value===(known??'');
 // Only the latest relevant statement about this field survives corrections or withdrawals.
 for(const turn of turns){const normalized=norm(turn),turnHasNames=beers.some(item=>normalized.includes(norm(item.name))||normalized.includes(norm(item.id)));let scope:string|undefined;
  for(const clause of normalized.split(/[，,。；;\n]/)){
   const named=beers.filter(item=>clause.includes(norm(item.name))||clause.includes(norm(item.id)));
   if(purchaseId&&clause.includes(norm(purchaseId)))scope=beer.id;else if(named.length===1)scope=named[0].id;else if(named.length>1)scope=undefined;
   const shared=/(?:都|均|统一)/.test(clause)&&(!named.length||named.some(item=>item.id===beer.id));
   if((scope===beer.id||shared||receiptActions===1&&!turnHasNames)&&mentionsReceiptOptionalFact(key,clause))supported=matchesReceiptOptionalFact(key,value,clause,today);
  }
 }
 return supported;
}

/** Pure planner: resolves all actions against evolving private snapshots and never persists a draft. */
export function resolveAssistantBusiness(intent:AssistantIntent,context:AssistantContext,now=Date.now()):AssistantToolResolution{
 const operations=intent.args.operations as AssistantBusinessOperation[],permissions=context.permissions as Permission[];
 const common={intent,tool:'plan_operations',label:'业务操作计划',risk:'write' as const};
 let state=structuredClone(context.state);const commands:StoreCommand[]=[],actions:AssistantBusinessAction[]=[],confirmations:AssistantBusinessConfirmation[]=[],needed=new Set<Permission>(['inventory.view']),questions:string[]=[],seenTaps=new Set<number>(),seenPurchases=new Set<string>();
 // Preserve explicitly requested taps even when their actions occur later in the batch.
 const explicitTaps=new Set(operations.flatMap(operation=>operation.action!=='receive'&&operation.tap!==undefined?[operation.tap]:[]));
 const actor={id:state.owner,name:'助手预检',permissions},iso=new Date(now).toISOString(),today=dayOf(iso);
 const add=(type:string,payload:Record<string,unknown>)=>{
  const required=requiredCommandPermissions(type,payload,state,{permissions});for(const permission of required){needed.add(permission);if(!can({permissions},permission))forbidden(`当前账号缺少“${permission}”权限，请由有权限的账号完成。`);}
  const dry={...payload,...(type==='purchaseReceive'?{confirmed:true}:{}),...(type==='mount'?{connectionConfirmed:true}:{})};
  const next=command(state,type,dry,actor,iso);commands.push({type,payload});state=next.state;return commands.length-1;
 };
 for(let index=0;index<operations.length;index++){
  const operation=operations[index],id=`action-${index+1}`,startCommands=commands.length,before=structuredClone(state),startConfirmations=confirmations.length,priorNeeded=[...needed];
  try{
   if(context.mustChangePassword||!can({permissions},'inventory.view'))forbidden('当前账号没有库存查看权限，请先核对账号权限。');
   for(const permission of (operation.action==='replace'?['tap.finish','tap.mount']:operation.action==='mount'?['tap.mount']:operation.action==='finish'?['tap.finish']:['inventory.receive']) as Permission[])if(!can({permissions},permission))forbidden(`当前账号缺少“${permission}”权限，请由有权限的账号完成。`);
   const localQuestions:string[]=[];let beer:Beer|undefined,purchase=operation.purchase?state.purchases.find(item=>item.id===operation.purchase):undefined;
   if(operation.action==='receive'){
    if(!can({permissions},'inventory.receive'))forbidden('当前账号没有收货入库权限。');
    if(operation.beer){try{beer=identifyBeer(state,operation.beer);}catch(error){if(error instanceof NeedInformation)localQuestions.push(error.message);else throw error;}}
    if(operation.purchase&&!can({permissions},'purchase.view'))forbidden('关联订购单需要采购查看权限。');
    if(operation.purchase&&!purchase)localQuestions.push('未找到指定订购单，请提供准确单号。');
    if(purchase&&beer&&purchase.beerId!==beer.id)localQuestions.push('指定的酒款与订购单不一致，请核对。');
    if(!purchase&&operation.source!=='direct'&&can({permissions},'purchase.view')&&beer){
     const pending=state.purchases.filter(item=>item.beerId===beer!.id&&purchaseReceiptProgress(item).remaining>0&&item.logistics!=='arrived');
     if(pending.length===1)purchase=pending[0];else if(pending.length>1)localQuestions.push(`有多笔未收齐订购单，请明确本次单号：${pending.slice(0,8).map(item=>`${item.id}（${item.liters}L，未收${purchaseReceiptProgress(item).remaining}桶）`).join('；')}`);
    }
    if(purchase&&!beer)beer=state.beers.find(item=>item.id===purchase!.beerId);
    if(purchase&&seenPurchases.has(purchase.id))localQuestions.push('同一订购单请合并为本次实收总数，不在同一批次重复收货。');
    if(!beer&&!localQuestions.length)localQuestions.push('请明确实际到货的已有酒款。');
    if(operation.source==='direct'&&operation.purchase)localQuestions.push('直接入库和关联订购单不能同时指定。');
    if(operation.source==='purchase'&&!purchase&&!localQuestions.length)localQuestions.push('请明确需要收货的订购单。');
    const progress=purchase?purchaseReceiptProgress(purchase):undefined;
    const wholeOrder=operation.wholeOrder===true&&purchase&&beer&&wholeOrderEvidence(context.turns,beer,state.beers,operations.filter(item=>item.action==='receive').length,purchase.id);
    if(operation.wholeOrder&&!wholeOrder)localQuestions.push('请明确本次整单已经实际到齐，或填写本次实收桶数。');
    const count=operation.count??(wholeOrder?progress?.remaining:undefined),liters=purchase?.liters??operation.liters;
    if(wholeOrder&&operation.count!==undefined&&operation.count!==progress?.remaining)localQuestions.push('明确实收桶数与整单未收数量不一致，请核对本次部分到货还是整单到齐。');
    if(count===undefined)localQuestions.push('本次实际收到多少桶？订购数量不会代替实收数量。');
    else if(beer&&!wholeOrder&&!actualMeasureEvidence(context.turns,count,'count',beer,state.beers,operations.filter(item=>item.action==='receive').length,purchase?.id))localQuestions.push('请明确该酒款本次实际到店的桶数，不能使用其他酒款、订购数量或推测值。');
    if(liters===undefined)localQuestions.push('每桶多少升？不会默认容量。');
    else if(!purchase&&beer&&!actualMeasureEvidence(context.turns,liters,'liters',beer,state.beers,operations.filter(item=>item.action==='receive').length))localQuestions.push('请明确该酒款每桶多少升，不能使用其他酒款规格或推测容量。');
    if(purchase&&operation.liters!==undefined&&operation.liters!==purchase.liters)localQuestions.push(`本次容量${operation.liters}L与订单${purchase.liters}L不一致，请核对。`);
    if(progress&&count!==undefined&&(progress.remaining<=0||count>progress.remaining))localQuestions.push(`本次实收不能超过订单未收${progress.remaining}桶；已收齐的订购单不会重复入库。`);
    const orderPrice=purchase?paidUnitPrice(purchase):undefined;
    for(const [key,label] of [['produced','生产日期'],['expires','到期日期'],['arrived','到货日期'],['batch','批次'],['purchasePrice','实付价']] as const){
     const value=operation[key]??(key==='purchasePrice'?orderPrice:purchase?.[key]);if(value===undefined||!beer)continue;
     if(purchase&&key==='purchasePrice'){
      if(value!==orderPrice&&!(value!==''&&orderPrice!==''&&Number(value)===Number(orderPrice)))localQuestions.push('采购收货沿用订单实付价，本次操作不能覆盖采购成本，请在原采购页面核对。');
      else if(!receiptOptionalEvidence(context.turns,key,value,beer,state.beers,operations.filter(item=>item.action==='receive').length,today,purchase.id,orderPrice))localQuestions.push('本次实付价描述与订单成本不一致，请先在原采购页面核对；收货不会静默覆盖或忽略成本更正。');
     }else if(!receiptOptionalEvidence(context.turns,key,value,beer,state.beers,operations.filter(item=>item.action==='receive').length,today,purchase?.id,purchase?.[key]))localQuestions.push(`请明确${label}：${value||'留空'}；用户描述和关联订购单中没有这项依据，尚不会写入。`);
    }
    if(localQuestions.length)throw new NeedInformation(localQuestions.join(' '));
    const metadata:Record<string,unknown>={};for(const key of ['produced','expires','arrived'] as const)if(operation[key]!==undefined)metadata[key]=optionalCalendarDate(operation[key],key);if(operation.batch!==undefined)metadata.batch=operation.batch;
    const from=purchase?'purchase':'direct',oldIds=new Set(state.kegs.map(item=>item.id));
    if(purchase)add('purchaseReceive',{purchaseId:purchase.id,expectedUpdatedAt:purchase.updatedAt,count,...metadata});
    else add('receive',{beerId:beer!.id,count,liters,purchasePrice:optionalPurchasePrice(operation.purchasePrice),...metadata});
    const received=state.kegs.filter(item=>!oldIds.has(item.id)),ids=received.map(item=>item.id),batch=received[0],review:AssistantReceiptReview={source:from,beerName:beer!.name,actualCount:count,liters,missingFields:[],...(purchase?{purchaseId:purchase.id,...(can({permissions},'supplier.view')?{supplierName:purchase.supplierName}:{}),orderedCount:progress!.ordered,receivedCount:progress!.received,remainingCount:progress!.remaining,afterReceivedCount:progress!.received+count!,afterRemainingCount:progress!.remaining-count!}:{})};
    actions.push({id,index:index+1,tool:operation.action,summary:`${beer!.name}：实收${count}桶 × ${liters}L${purchase?'，关联订购单 '+purchase.id:'，直接入库'}`,impact:[`新增桶号：${ids.join('、')}。`,`生产日期：${batch.produced||'未填写'}；到期日期：${batch.expires||'未知，待核查'}；到货日期：${batch.arrived||'未填写'}。`,`批次：${batch.batch||'未填写'}；实付价：${batch.purchasePrice===''||batch.purchasePrice===undefined?'未填写':batch.purchasePrice+'元/桶'}。`,...(progress?[`订单已收 ${progress.received} → ${progress.received+count!} 桶；未收 ${progress.remaining} → ${progress.remaining-count!} 桶。`]:[]),'付款状态保留；不新建酒款主档。'],target:{beerId:beer!.id,beerName:beer!.name,count,liters,ids,...(purchase?{purchaseId:purchase.id}:{}),before:{inventoryCount:before.kegs.filter(item=>item.beerId===beer!.id&&['ready','partial','active','hold'].includes(item.status)).length},after:{inventoryCount:state.kegs.filter(item=>item.beerId===beer!.id&&['ready','partial','active','hold'].includes(item.status)).length}},commandIndexes:[startCommands],receiptReview:review});
    if(purchase)seenPurchases.add(purchase.id);continue;
   }
   const tap=operation.tap??(operation.action==='mount'?firstAvailableTap(state,explicitTaps):undefined);
   if(tap===undefined)localQuestions.push(operation.action==='mount'?'本批没有可用于上枪的空闲酒头。请核对当前绑定和本批已指定的酒头。':'请明确物理酒头号（1–20）。');
   else if(seenTaps.has(tap))localQuestions.push('同一批次每个酒头只接受一项上枪、下枪或换酒，请合并该酒头的操作。');
   if(operation.action==='mount'&&!operation.beer&&!operation.target)localQuestions.push('请明确要上枪的酒款或完整桶号。');
   if(localQuestions.length||tap===undefined)throw new NeedInformation(localQuestions.join(' '));
   const binding=state.sessions.find(item=>!item.end&&item.tapSource==='specified'&&item.tap===tap),old=binding?state.kegs.find(item=>item.id===binding.kegId):undefined;
   if(operation.action==='finish'){
    if(!binding||!old)throw new NeedInformation(`${tap}号酒头没有有效绑定，请核对酒头号。`);
    if(operation.beer&&identifyBeer(state,operation.beer).id!==old.beerId||operation.target&&operation.target!==old.id)throw new NeedInformation(`${tap}号当前绑定与指定对象不一致，请核对。`);
    add('finish',{kegId:old.id,sessionId:binding.id,reason:operation.reason||''});seenTaps.add(tap);
    actions.push({id,index:index+1,tool:operation.action,summary:`${tap}号售罄下枪：${state.beers.find(item=>item.id===old.beerId)!.name} · ${old.id}`,impact:['结束当前绑定；旧桶记为已售罄。','酒头释放，酒款主档和付款保持原值。'],target:{...safeTarget(before,old,tap),count:1,before:{tap,kegId:old.id,status:statusNames[old.status]},after:{tap,kegId:null,status:'已售罄'}},commandIndexes:[startCommands]});continue;
   }
   if(operation.action==='replace'){
    if(!binding||!old)throw new NeedInformation(`${tap}号没有在枪酒桶，请确认是换酒还是直接上枪。`);
    const targetBeer=operation.target?state.kegs.find(item=>item.id===operation.target)?.beerId:undefined;
    if(operation.target&&!targetBeer)throw new NeedInformation('未找到指定桶号，请提供完整有效桶号。');
    beer=operation.beer?identifyBeer(state,operation.beer):identifyBeer(state,targetBeer||old.beerId);
    if(operation.sameBeer&&beer.id!==old.beerId)throw new NeedInformation('同款换桶与指定新酒款不一致，请核对。');
    add('finish',{kegId:old.id,sessionId:binding.id,reason:operation.reason||''});
   }else{
    if(binding)throw new NeedInformation(`${tap}号已绑定 ${old?.id}，请明确是否售罄下枪后换酒。`);
    if(operation.beer)beer=identifyBeer(state,operation.beer);
   }
   let keg:Keg|undefined;
   if(operation.target){keg=state.kegs.find(item=>item.id===operation.target);if(!keg)throw new NeedInformation('未找到指定桶号，请提供完整有效桶号。');if(beer&&keg.beerId!==beer.id)throw new NeedInformation('指定桶号与酒款不一致，请核对。');beer=identifyBeer(state,keg.beerId);}
   if(!beer)throw new NeedInformation('请明确要上枪的酒款。');
   const candidates=state.kegs.filter(item=>item.beerId===beer!.id&&isAvailableReserve(item,today)&&!current(state,item.id)).sort((left,right)=>(left.expires||'9999-12-31').localeCompare(right.expires||'9999-12-31')||left.arrived.localeCompare(right.arrived)||left.id.localeCompare(right.id));
   keg??=candidates[0];if(!keg)throw new NeedInformation(`${beer.name}没有可上枪的有效备用桶，请核对到货入库或库存。`);
   if(!isAvailableReserve(keg,today))throw new NeedInformation(`${keg.id}当前状态或到期日期不允许上枪，请核对。`);
   const renewal=operation.action==='replace'&&old?.beerId===keg.beerId&&binding?{sessionId:binding.id,tap}:undefined,arrangement=mountArrangement(state,keg,renewal);
   if(operation.slot&&operation.slot!==arrangement.slot)throw new NeedInformation('本次指定销售位与已有安排不一致，请由获准人员在库存或接续页明确调整后再上枪。');
   const commandIndex=add('mount',{kegId:keg.id,tap,...(operation.tap===undefined?{automaticTap:true}:{}),reason:operation.reason||'',...(renewal?{renewalSessionId:renewal.sessionId}:{})});keg=state.kegs.find(row=>row.id===keg!.id)!;const automaticTap=operation.tap===undefined;
   const displayedTap=automaticTap?{}:{tap};
   confirmations.push({actionId:id,kind:'physical_connection',kegId:keg.id,commandIndex,...(automaticTap?{automaticTap:true}:{})});seenTaps.add(tap);
   actions.push({id,index:index+1,tool:operation.action,summary:`${operation.tap===undefined?(keg.slot?'销售位 '+keg.slot:'待安排销售位'):tap+'号酒头'}${operation.action==='replace'?'换酒':'上枪'}：${beer.name} · ${keg.id}`,impact:[...(old?[`先将 ${old.id} 售罄下枪，再接 ${keg.id}。`]:[]),`使用 ${keg.liters}L 桶，${keg.slot?'销售位 '+keg.slot:'销售位待安排；可由获准人员稍后补位'}。`,`已知效期按最早到期优先，未知日期保持未知；再按到货日期、桶号选择；本次确定为 ${keg.id}。`,automaticTap?'确认酒桶和酒板安排后上枪。':'执行前必须核对完整桶号并确认实际接桶及管路处理。'],target:{...safeTarget(before,keg,operation.tap),count:1,before:{...displayedTap,kegId:old?.id||null,status:old?'已绑定':'空闲'},after:{...displayedTap,kegId:keg.id,beerId:beer.id,beerName:beer.name,status:'上枪中'}},commandIndexes:Array.from({length:commands.length-startCommands},(_,offset)=>startCommands+offset)});
  }catch(error){
   if(error instanceof Error&&error.name==='AssistantToolError')throw error;
   state=before;commands.splice(startCommands);confirmations.splice(startConfirmations);needed.clear();for(const permission of priorNeeded)needed.add(permission);
   questions.push(`第${index+1}项：${error instanceof Error?error.message:'请核对业务信息。'}`);
  }
 }
 if(questions.length)return {...common,status:'needs_clarification',summary:'请集中补充以下信息，整批尚未执行',questions};
 return {...common,status:'ready',summary:`确认后按顺序执行 ${actions.length} 项业务操作`,impact:['本批次一起提交；任一步失败整批不写入。',...actions.map(item=>`${item.index}. ${item.summary}`)],requiredPermissions:[...needed],command:{type:'assistantBatch',payload:{commands,actions}},actions,confirmations};
}

/** Minimal authorized facts for the provider; private labels, contacts and prices never leave this boundary. */
export function systemAssistantBusinessContext(state:Store,revision:number,permissions:readonly string[],text='',lifecycleContext?:AssistantContext):SystemAssistantBusinessContext{
 const subject={permissions},canInventory=can(subject,'inventory.view'),canBeer=canInventory||can(subject,'beer.view'),canPurchase=can(subject,'purchase.view'),today=dayOf(new Date().toISOString());
 const related=new Set(state.beers.filter(item=>text.includes(item.id)||text.includes(item.name)).map(item=>item.id));
 const order=<T extends {beerId:string}>(rows:T[])=>rows.sort((left,right)=>Number(related.has(right.beerId))-Number(related.has(left.beerId)));
 const visibleBeers=canBeer?[...state.beers].sort((left,right)=>Number(related.has(right.id))-Number(related.has(left.id))):[],pending=canPurchase?order(state.purchases.filter(item=>item.logistics!=='arrived'&&purchaseReceiptProgress(item).remaining>0)):[];
 const allStock=canInventory?visibleBeers.flatMap(beer=>{const kegs=state.kegs.filter(keg=>keg.beerId===beer.id&&isAvailableReserve(keg,today));return [...new Set(kegs.map(keg=>keg.liters))].map(liters=>{const group=kegs.filter(keg=>keg.liters===liters);return {beerId:beer.id,liters,available:group.length,kegIds:group.slice(0,16).map(keg=>keg.id)};});}):[];
 const result:SystemAssistantBusinessContext={revision,beers:visibleBeers.slice(0,200).map(item=>({id:item.id,name:item.name.slice(0,200),brewery:item.brewery.slice(0,200)})),taps:canInventory?Array.from({length:20},(_,index)=>{const tap=index+1,binding=state.sessions.find(item=>!item.end&&item.tapSource==='specified'&&item.tap===tap),keg=binding&&state.kegs.find(item=>item.id===binding.kegId);return {tap,...(keg?{kegId:keg.id,beerId:keg.beerId,status:binding!.paused?'paused' as const:'active' as const}:{})};}):[],stock:allStock.slice(0,200),purchases:pending.slice(0,50).map(item=>{const progress=purchaseReceiptProgress(item);return {id:item.id,...(can(subject,'supplier.view')?{supplier:item.supplierName.slice(0,200)}:{}),status:item.logistics,lines:[{lineId:item.id,beerId:item.beerId,liters:item.liters,ordered:progress.ordered,received:progress.received}]};}),...(visibleBeers.length>200||allStock.length>200||pending.length>50?{truncated:true}:{})};
 if(lifecycleContext){const lifecycle=assistantLifecycleModelFacts(lifecycleContext);if(lifecycle)result.lifecycle=lifecycle;}
 while(JSON.stringify(result).length>44000){result.truncated=true;if(result.stock.length)result.stock.pop();else if(result.purchases.length)result.purchases.pop();else if(result.beers.length)result.beers.pop();else if(result.lifecycle?.workOrders.length)result.lifecycle.workOrders.pop();else if(result.lifecycle?.orderGroups.length)result.lifecycle.orderGroups.pop();else if(result.lifecycle?.cups.length)result.lifecycle.cups.pop();else break;}
 return result;
}
