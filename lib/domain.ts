import {claimTap,correctKegBatch} from './keg-batch';
import {countPositionDiffers,inventoryCountReview,measuredMl} from './inventory-count-review';
export {countPositionDiffers} from './inventory-count-review';
import {canAdjustSource,correctableReceipt,protectedBoardKegs} from './source-data';
import {paidUnitPrice} from './paid-unit-price';
import {boardRotation,eligibleForImplicitReserve} from './board-rotation';
import {dailyBoardSnapshot,dailyBoardText,type DailyBoardSnapshot} from './daily-board-report';
import {BEER_BOARDS,optionalBeerBoard,type BeerBoardId} from './beer-board';
import {beerAbvIssue,optionalBeerEnglishName,optionalBeerIbu} from './beer-information';
import {can,isLiveMount,requiresClosedDayCorrection,requiredCommandPermissions,type Permission} from './permissions';
import {purchaseInput,purchaseReceiptProgress,purchasePaymentProgress,purchaseAmountCents,purchaseCny,optionalCalendarDate,checkBatchDates,optionalPurchasePrice,purchaseOrderReference,purchaseSourceItem,type Purchase} from './procurement';
export const operatingRoles = ['常驻','轮换','新品试售'] as const;
export type OperatingRole = typeof operatingRoles[number] | '';
export function isOperatingRole(value: unknown): value is OperatingRole {
 return value === '' || operatingRoles.some(role => role === value);
}
export function beerOperatingRole(beer: Pick<Beer,'id'|'tags'|'operatingRole'>): OperatingRole {
 if (isOperatingRole(beer.operatingRole)) return beer.operatingRole;
 const tagged = operatingRoles.filter(role => beer.tags.includes(role));
 if (tagged.length) return tagged.length === 1 ? tagged[0] : '';
 return ['fixed-normal','fixed-chat','fixed-east','fixed-maao'].includes(beer.id) ? '常驻' : '';
}
export type Beer={operatingRole?:OperatingRole;board?:BeerBoardId|'';ibu?:string;breweryEnglishName?:string;catalogCupId?:string;styleLabel?:string;originLabel?:string;catalog?:Record<string,string>;imageUrl?:string;id:string;name:string;brewery:string;style:string;origin:string;abv:string;tags:string[]};
export type Keg={shelfLifeDays?:number;openingInventory?:boolean;openingInventoryAt?:string;feishuArrivalRecordId?:string;purchasePrice?:string;purchaseId?:string;id:string;beerId:string;liters:number;slot:string;produced:string;expires:string;arrived:string;status:'ready'|'active'|'partial'|'hold'|'empty'|'discarded'|'returned'|'voided';firstAt:string|null;remaining:string;batch:string};
export type Session={rotationKey?:string;id:string;kegId:string;tap:number;tapSource?:'automatic'|'specified'|'unknown';slot:string;start:string;end:string|null;endKind?:string;boardReserveMount?:boolean;previousWaitingKegId?:string;successorKegId?:string|null;successorPlanVersion?:number;paused:boolean;historical?:boolean};
export type Event={sourceBeerId?:string;sourceChanges?:{field:string;before:string;after:string}[];sourceAdjustment?:{mode:'add'|'void';before:number;after:number};actorId?:string;id:string;type:string;kegId?:string;slot?:string;summary:string;actor:string;occurredAt:string;recordedAt:string;day:string;reason:string};
export type Report={salesSnapshot?:import('./daily-report-snapshot').DailySalesSnapshot;publicText?:string;id:string;day:string;version:number;text:string;at:string;boardSnapshot?:DailyBoardSnapshot};
export type CountMeasurement={ml:number;at:string;liters:number;status:'active'|'partial';tap:number|null;sessionId?:string};
export type Count={id:string;start:string;end:string|null;expected:{id:string;status:string;tap:number|null;tapUnspecified?:boolean}[];seen:{id:string;at:string;tap:number|null;measurement?:CountMeasurement}[];summary:string;actor:string};
// Empty slot is a real unarranged binding, never a synthetic sales position.
export type MountArrangement={selectedAt?:string|null;slotId:string;nextBeerId:string;liters:number|null;version:number;boardSelection?:boolean;explicitSelection?:boolean;supplyKind:'keg'|'purchase'|null;kegId:string|null;adoptPartial?:boolean;purchaseId?:string;shipmentId?:string;shipmentKegIds?:string[]};
export type Store={boardSlotOrder?:string[];reportSupplyGaps?:import('./daily-board-report').DailySupplyGap[];mountArrangements?:MountArrangement[];owner:string;beers:Beer[];purchases:Purchase[];kegs:Keg[];sessions:Session[];events:Event[];reports:Report[];counts:Count[];businessDay:string;closedDays:string[];nextKeg:number;processed:{key:string;hash:string;result:any}[]};
export type Slot={id:string;board:number;title:string;rule:string};
export const styles=['金色艾尔','淡色艾尔','拉格','皮尔森','美式IPA','西海岸IPA','浑浊IPA','双倍IPA','三倍IPA','世涛','波特','小麦','赛松','酸啤','其他','待分类'];
export const boardNames=BEER_BOARDS.map(board=>board.name);
export const slots:Slot[]=BEER_BOARDS.flatMap((board,index)=>Array.from({length:5},(_,offset)=>{
 const id=String.fromCharCode(65+index)+(offset+1);
 return {id,board:index,title:id,rule:''};
}));
// A board swap changes current assignments. Closed sessions keep their actual
// sale position. Only succession lookups follow the group to its new position.
export function successionSlot(state:Pick<Store,'boardSlotOrder'>,session:Pick<Session,'slot'|'end'|'rotationKey'>){
 if(!session.end||!session.slot||!state.boardSlotOrder)return session.slot;
 return state.boardSlotOrder[slots.findIndex(slot=>slot.id===(session.rotationKey??session.slot))];
}
export const statusNames:Record<string,string>={ready:'未开桶',active:'上枪中',partial:'余酒待用',hold:'异常待处理',empty:'已售罄',discarded:'已报废',returned:'已退货',voided:'已更正出库'};
export const uid=()=>crypto.randomUUID();
export const dayOf=(iso:string)=>new Date(new Date(iso).getTime()+8*3600000).toISOString().slice(0,10);
export {match} from './beer-board';
export function availablePhysicalTaps(state: Pick<Store, 'sessions'>): number[] {
 const active = state.sessions.filter(session => !session.end);
 if(active.length>=20)return [];
 const occupied = new Set(active.filter(session=>session.tapSource!=='automatic').map(session => session.tap));
 return Array.from({length: 20}, (_, index) => index + 1).filter(tap => !occupied.has(tap));
}

export function firstAvailableTap(state: Pick<Store, 'sessions'>, reserved?: ReadonlySet<number>): number | undefined {
 const used = new Set(state.sessions.filter(row=>!row.end).map(row=>row.tap));
 return Array.from({length:20},(_,i)=>i+1).find(tap=>!used.has(tap)&&!reserved?.has(tap));
}

function tapProvided(value:unknown) {
 return value !== undefined && value !== null && value !== '';
}

function resolveMountTap(s:Store, payload:{tap?:unknown; renewalSessionId?:string}) {
 if (tapProvided(payload.tap)) {
  const tap = Number(payload.tap);
  if (!['string','number'].includes(typeof payload.tap) || !Number.isInteger(tap) || tap < 1 || tap > 20) fail('请选择01–20号酒头');
  return tap;
 }
 if (payload.renewalSessionId) {
  const previous = s.sessions.find(session => session.id === payload.renewalSessionId);
  if (!previous) fail('原换桶绑定已变化，请重新核对当前酒头');
  return previous.tap;
 }
 return firstAvailableTap(s) ?? fail('20 个物理酒头均已绑定，请先释放一个酒头。');
}

// The unique binding number still reserves capacity when its physical location is unknown.
function sessionLocation(session: Session) {
 const board = session.slot ? '销售位 ' + session.slot : '待安排销售位';
 return session.tapSource === 'specified' ? board + ' · 指定酒头 ' + session.tap : board;
}
function countPosition(session: Session | undefined) {
 if (!session) return {tap:null};
 return session.tapSource === 'specified' ? {tap:session.tap} : {tap:null,tapUnspecified:true};
}
export function current(s:Store,id:string){return s.sessions.find(x=>x.kegId===id&&!x.end);}
/** Resolve saved intent only. Free positions, tap numbers and names are never allocation evidence. */
export function mountArrangement(s:Pick<Store,'kegs'|'sessions'>&Partial<Pick<Store,'beers'|'mountArrangements'>>,keg:Keg,renewal?:{sessionId:string;tap:number}){
 const plans=(s.mountArrangements||[]).filter(plan=>plan.nextBeerId),explicit=plans.filter(plan=>plan.kegId===keg.id||!keg.slot&&plan.supplyKind==='purchase'&&!!keg.purchaseId&&plan.purchaseId===keg.purchaseId&&(!plan.shipmentId||plan.shipmentKegIds?.includes(keg.id)));
 const inferred=keg.slot?[]:plans.filter(plan=>!plan.supplyKind&&eligibleForImplicitReserve(keg,plan.selectedAt)&&plan.nextBeerId===keg.beerId&&(plan.liters===null||plan.liters===keg.liters));
 const candidates=[...explicit,...inferred];
 if(new Set(candidates.map(plan=>plan.slotId)).size>1)fail('该桶存在多个销售位安排，请在接续页核对冲突后再上枪');
 const plan=candidates[0];if(plan&&(plan.nextBeerId!==keg.beerId||plan.liters!==null&&plan.liters!==keg.liters))fail('接续保障的酒款或规格已变化，请在接续页核对');
 if(plan&&keg.slot&&keg.slot!==plan.slotId)fail('酒桶分位与接续保障冲突，请在接续页明确释放或调整');
 let slot=keg.slot||plan?.slotId||'';
 if(renewal){const previous=s.sessions.find(row=>row.id===renewal.sessionId),latest=s.sessions.filter(row=>row.tap===renewal.tap).at(-1);if(!previous||previous!==latest||!previous.end||previous.endKind!=='finish')fail('原换桶绑定已变化，请重新核对当前酒头');const outgoing=s.kegs.find(row=>row.id===previous.kegId);if(outgoing?.beerId===keg.beerId&&previous.slot){if(slot&&slot!==previous.slot)fail('新桶已有安排与原同款销售位冲突，请在接续页核对');slot=previous.slot;}}
 if(plan&&!slots.some(position=>position.id===slot))fail('原安排销售位无效，请在接续页重新核对');
 if(slot&&s.sessions.some(row=>!row.end&&row.kegId!==keg.id&&row.slot===slot))fail('销售位已有酒在枪上，请先核对已有绑定');
 return {slot,plan};
}
// The board entry names a sales position, independently of the physical tap.
export function boardMountTarget(s:Store,keg:Keg,slotId:string,expectedWaitingId:string,today:string,waiting=boardRotation(s,s.mountArrangements||[],today).get(slotId)?.waiting?.id||''){
 const slot=slots.find(slot=>slot.id===slotId),beer=s.beers.find(beer=>beer.id===keg.beerId);
 if(!slot||!beer)throw Error('酒款或销售位不存在');
 if(s.sessions.some(session=>session.slot===slotId&&!session.end))throw Error('销售位已有酒在枪上，请返回酒板重新核对');
 if(waiting!==expectedWaitingId||waiting&&waiting!==keg.id)throw Error('待上枪桶已变化，请返回酒板重新核对');
 const resolved=mountArrangement(s,keg);
 if(resolved.slot&&resolved.slot!==slotId)throw Error('酒桶已安排在其他销售位，请重新核对');
 return {slot:slotId,assign:!resolved.slot};
}
export function boardReserveTarget(state:Store,slotId:string,kegId:string,expectedSessionId:string,expectedWaitingId:string,today:string){
 const slot=slots.find(slot=>slot.id===slotId);
 const position=boardRotation(state,state.mountArrangements||[],today).get(slotId);
 const incoming=position?.reserve;
 if(!slot||!incoming||incoming.id!==kegId)throw Error('该销售位的备桶已变化，请重新核对');
 const current=state.sessions.find(row=>!row.end&&row.slot===slotId);
 if((current?.id||'')!==expectedSessionId||(position?.waiting?.id||'')!==expectedWaitingId)throw Error('销售位当前桶已变化，请重新核对');
 if(state.sessions.some(row=>!row.end&&row.id!==current?.id&&state.kegs.find(k=>k.id===row.kegId)?.beerId===incoming.beerId))throw Error('同款酒已在另一酒头上枪，请先核对');
 const beer=state.beers.find(beer=>beer.id===incoming.beerId);
 if(!beer)throw Error('备桶的酒款资料不存在');
 const plan=state.mountArrangements?.find(plan=>plan.slotId===slotId&&plan.nextBeerId===incoming.beerId&&
  (plan.liters===null||plan.liters===incoming.liters)&&
  (plan.supplyKind==='keg'?plan.kegId===incoming.id:
   plan.supplyKind==='purchase'?plan.purchaseId===incoming.purchaseId&&(!plan.shipmentId||plan.shipmentKegIds?.includes(incoming.id)):plan.explicitSelection!==false));
 const assign=!incoming.slot&&!plan;
 return {slot:slotId,current,incoming,assign};
}
// Calendar dates use Shanghai's current date, independently of the business day.
// Expired kegs remain physical inventory; their status is never changed by a read.
export function isAvailableReserve(k:Keg,today:string){try{return ['ready','partial'].includes(k.status)&&(!optionalCalendarDate(k.expires,'到期日期')||k.expires>=today);}catch{return false;}}
export function reserves(s:Store,id:string,today=dayOf(new Date().toISOString())){return s.kegs.filter(k=>k.slot===id&&isAvailableReserve(k,today)).sort((a,b)=>(a.expires||'9999-12-31').localeCompare(b.expires||'9999-12-31')||a.id.localeCompare(b.id));}
export function mountReservePriority(s:Store,k:Keg,today:string,slot=k.slot){return (slot?reserves(s,slot,today):s.kegs.filter(row=>row.beerId===k.beerId&&isAvailableReserve(row,today)).sort((a,b)=>(a.expires||'9999-12-31').localeCompare(b.expires||'9999-12-31')||a.id.localeCompare(b.id)))[0];}
export function shortage(s:Store,today=dayOf(new Date().toISOString())){return slots.map(p=>{const reserve=reserves(s,p.id,today);return {slot:p,live:s.sessions.find(x=>!x.end&&x.slot===p.id),reserve,missing:Math.max(0,1-reserve.length)};});}
export function initial(owner:string,now=new Date().toISOString()):Store{return {owner,beers:[{id:'fixed-normal',name:'正常人',brewery:'顽啤猴',style:'金色艾尔',origin:'中国',abv:'',tags:[]},{id:'fixed-chat',name:'聊天记录',brewery:'顽啤猴',style:'双倍IPA',origin:'中国',abv:'',tags:[]},{id:'fixed-east',name:'跳东湖',brewery:'18号',style:'美式IPA',origin:'中国',abv:'',tags:[]},{id:'fixed-maao',name:'马傲五星拉格',brewery:'待核实',style:'拉格',origin:'未知',abv:'',tags:[]}],purchases:[],kegs:[],sessions:[],events:[],reports:[],counts:[],businessDay:dayOf(now),closedDays:[],nextKeg:1,processed:[]};}
function fail(message:string):never{throw new Error(message);}
const beerIdsName=(s:Store,id:string)=>s.beers.find(beer=>beer.id===id)?.name||id;
function text(v:any,label:string){if(typeof v!=='string'||!v.trim()||v.length>500)fail(`请填写${label}（不超过500字）`);return v.trim();}
function date(v:any,label:string){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)fail(`${label}不正确`);return v;}
export function validate(s:Store){
 const uniqueIds=(rows:{id:string}[],label:string)=>{const ids=new Set<string>();for(const row of rows){if(typeof row.id!=='string'||!row.id.trim()||ids.has(row.id))fail(`${label}编号缺失或重复`);ids.add(row.id);}return ids;};
 const beerIds=uniqueIds(s.beers,'酒款'),kegIds=uniqueIds(s.kegs,'酒桶');uniqueIds(s.sessions,'绑定');
 const kegById=new Map(s.kegs.map(keg=>[keg.id,keg]));
 for(const beer of s.beers)optionalBeerBoard(beer.board);
 if(s.purchases){const purchaseIds=uniqueIds(s.purchases,'采购'),received=new Set<string>();for(const purchase of s.purchases){
  purchaseOrderReference(purchase.orderRef);
  const source=purchaseSourceItem(purchase.sourceItem);if(purchase.beerId?!beerIds.has(purchase.beerId):!source||!purchase.orderRef||source.itemId!==purchase.orderRef.lineId||purchase.receiptIds.length>0)fail('采购关联酒款或待关联来源无效，请管理员核查');
  if(!['reserved','transit','arrived'].includes(purchase.logistics)||!['paid','unpaid'].includes(purchase.paymentStatus)||!['','cash','monthly'].includes(purchase.settlementTerms)||!['','cash','monthly'].includes(purchase.defaultSettlementTerms))fail('采购物流或结算状态无效');
  if(!Number.isInteger(purchase.count)||purchase.count<1||purchase.count>100||!Number.isFinite(purchase.liters)||purchase.liters<=0||purchase.liters>1000||!Array.isArray(purchase.receiptIds))fail('采购数量或收货记录无效');
  if(purchase.booking){
   const plan=purchase.booking;
   if(!purchase.orderRef||plan.originalQuantity!==purchase.count||!Number.isSafeInteger(plan.cancelled)||plan.cancelled<0||plan.cancelled+purchase.receiptIds.length>purchase.count||
    !Number.isSafeInteger(plan.settled)||plan.settled<0||plan.settled+plan.cancelled>purchase.count||!Array.isArray(plan.history)||
    (plan.checkedQuantity!==undefined&&(!Number.isSafeInteger(plan.checkedQuantity)||plan.checkedQuantity<plan.settled||plan.checkedQuantity+plan.cancelled>purchase.count))||
    (plan.checkedCents!==undefined&&(!Number.isSafeInteger(plan.checkedCents)||plan.checkedCents<0)))fail('订购计划、付款分配或取消数量不一致');
  }
  purchasePaymentProgress(purchase);
  const progress=purchaseReceiptProgress(purchase);
  if(progress.received>progress.ordered||(progress.remaining===0&&progress.received>0)!==(purchase.logistics==='arrived')||(progress.received===0?purchase.receivedAt!==null:!purchase.receivedAt))fail('采购收货状态不一致');
  for(const id of purchase.receiptIds){const item=kegById.get(id);if(received.has(id)||!item||item.purchaseId!==purchase.id||item.beerId!==purchase.beerId||item.liters!==purchase.liters)fail('采购收货酒桶缺失、重复或引用不一致');received.add(id);}
 }
 const orderLines=new Set<string>(),orderHeads=new Map<string,string>();for(const item of s.purchases){if(!item.orderRef)continue;const key=JSON.stringify([item.orderRef.id,item.orderRef.lineId]);if(orderLines.has(key)||orderHeads.has(item.orderRef.id)&&orderHeads.get(item.orderRef.id)!==item.orderRef.number)fail('订购单头或明细编号冲突');orderLines.add(key);orderHeads.set(item.orderRef.id,item.orderRef.number);}
 for(const item of s.kegs)if(item.purchaseId&&(!purchaseIds.has(item.purchaseId)||!received.has(item.id)))fail('酒桶采购引用不一致，请管理员核查');}
 // Backup relation checks also use the core beer/keg/session subset. Full
 // snapshots additionally protect append-only records and the keg sequence.
 if(s.events){uniqueIds(s.events,'事件');for(const e of s.events)if(e.kegId&&!kegIds.has(e.kegId))fail('事件关联酒桶不存在，请管理员核查');}
 if(s.reports){uniqueIds(s.reports,'日报');const versions=new Set<string>();for(const report of s.reports){const key=JSON.stringify([report.day,report.version]);if(!Number.isSafeInteger(report.version)||report.version<1||versions.has(key))fail('日报日期版本无效或重复');versions.add(key);}}
 if(s.counts){
  uniqueIds(s.counts,'盘点');
  for(const count of s.counts){
   for(const rows of [count.expected,count.seen]){
    uniqueIds(rows,'盘点酒桶');
    for(const row of rows)if(!kegIds.has(row.id)||row.tap!==null&&(!Number.isInteger(row.tap)||row.tap<1||row.tap>20))fail('盘点关联酒桶或酒头无效，请管理员核查');
   }
   for(const row of count.seen){
    const m=row.measurement;
    if(m===undefined)continue;
    if(!m||!Number.isSafeInteger(m.ml)||m.ml<0||!Number.isFinite(m.liters)||m.liters<=0||m.ml>Math.round(m.liters*1000)||
       !['active','partial'].includes(m.status)||!Number.isFinite(Date.parse(m.at))||Date.parse(m.at)<Date.parse(count.start)||
       Date.parse(m.at)>Date.parse(row.at)||count.end&&Date.parse(m.at)>Date.parse(count.end)||
       m.tap!==null&&(!Number.isInteger(m.tap)||m.tap<1||m.tap>20))
      fail('盘点余量或记录时间无效，请管理员核查');
   }
  }
 }
 if(s.processed){const keys=new Set<string>();for(const item of s.processed){if(typeof item.key!=='string'||!item.key.trim()||keys.has(item.key)||typeof item.hash!=='string'||!item.hash)fail('幂等记录编号缺失、重复或指纹无效');keys.add(item.key);}}
 const slotIds=new Set(slots.map(x=>x.id));
 const order=s.boardSlotOrder;
 if(order!==undefined&&(!Array.isArray(order)||order.length!==slots.length||new Set(order).size!==slots.length||
  slots.some(slot=>!order.includes(slot.id))))fail('酒板销售位顺序无效，请管理员核查');
 for(const session of s.sessions)if(session.rotationKey!==undefined&&(!session.end||!session.slot||!slotIds.has(session.rotationKey)))fail('接续销售位关联无效，请管理员核查');
 for(const k of s.kegs){if(!beerIds.has(k.beerId))fail('酒桶关联酒款不存在，请管理员核查');if(k.slot!==''&&!slotIds.has(k.slot))fail('酒桶销售位无效，请管理员核查');}
 for(const x of s.sessions){if(!kegIds.has(x.kegId))fail('绑定关联酒桶不存在，请管理员核查');if((x.slot!==''&&!slotIds.has(x.slot))||!Number.isInteger(x.tap)||x.tap<1||x.tap>20)fail('绑定酒头或销售位无效，请管理员核查');}
 const taps=new Set(),kegs=new Set(),beers=new Set(),positions=new Set();for(const x of s.sessions.filter(x=>!x.end)){const k=kegById.get(x.kegId);if(!k||k.status!=='active'||k.slot!==x.slot)fail('绑定数据不一致');for(const [set,value] of [[taps,x.tap],[kegs,k.id],[beers,k.beerId],[positions,x.slot]] as [Set<any>,any][]){if(set===positions&&value==='')continue;if(set.has(value))fail('酒头、销售位或同款酒重复绑定');set.add(value);}}for(const k of s.kegs)if(k.status==='active'&&!kegs.has(k.id))fail('在售桶缺少绑定');
 if(s.nextKeg!==undefined){const largest=s.kegs.reduce((max,k)=>{const number=/^K-(\d+)$/.exec(k.id);return Math.max(max,number?Number(number[1]):0);},0);if(!Number.isSafeInteger(s.nextKeg)||s.nextKeg<1||s.nextKeg<=largest)fail('桶号序列无效或会重复使用已有编号，请管理员核查');}
}
export function command(original:Store,type:string,p:any,actor:{id:string;name:string;permissions?:Permission[];mustChangePassword?:boolean},now=new Date().toISOString(),options:{bookingPayment?:boolean;beerInformation?:'draft';supplierOrder?:boolean;parentCommand?:'boardReserveMount';inheritedTapSource?:Session['tapSource']}={}):{state:Store;result:any}{
 validate(original);
 const subject=actor.permissions?{...actor,permissions:actor.permissions}:undefined;
 const required=requiredCommandPermissions(type,p,original,subject,options.parentCommand);if(subject&&required.some(permission=>!can(subject,permission)))fail('权限不足或已被撤销');
 const scopedBoard=can(subject,'board.operate')&&!can(subject,'inventory.assign');
 if(type==='sourceAdjust'){
  if(!canAdjustSource(subject,p.mode==='void'))fail('无权更正实物库存');
  if(!['add','void'].includes(p.mode)||p.confirmed!==true||p.occurredAt||p.businessDay)fail('请重新核对更正方式');
  if(p.mode==='add'&&(!Number.isSafeInteger(p.count)||p.count<1||p.count>100||
   !Number.isFinite(p.liters)||p.liters<0.01||p.liters>1000||Number(p.liters.toFixed(2))!==p.liters))fail('补录桶数应为 1–100 的整数，容量为 0.01–1000 L，最多两位小数');
  const reason=text(p.reason,'更正原因');
  const b=original.beers.find(beer=>beer.id===p.beerId)||fail('酒款不存在，请刷新');
  const before=original.kegs.filter(k=>k.beerId===b.id&&['ready','active','partial','hold'].includes(k.status)).length;
  if(p.expectedCount!==before)fail('实物数量已变化，请刷新核对');
  const closed=original.closedDays.includes(original.businessDay);
  if(closed)text(p.correctionReason,'营业结束后的补录原因');
  const state=p.mode==='add'?command(original,'receive',{beerId:b.id,count:p.count,liters:p.liters,reason,correctionReason:closed?reason:undefined},actor,now).state:structuredClone(original);
  const affected=state.kegs.slice(original.kegs.length);
  if(p.mode==='void'){
   const k=state.kegs.find(row=>row.id===p.kegId&&row.beerId===b.id);
   if(!k||!correctableReceipt(state,k,protectedBoardKegs(state,dayOf(now))))fail('仅能更正未使用、未分配、未占用备桶且无订单关联的手工入库桶');
   k.status='voided';affected.push(k);
  }
  const after=before+(p.mode==='add'?affected.length:-1);
  const summary='实物库存更正 · '+b.name+' · '+before+' → '+after+' 桶';
  for(const k of affected)state.events.push({id:uid(),type,kegId:k.id,sourceAdjustment:{mode:p.mode,before,after},summary:(p.mode==='void'?'撤销误录 · ':'')+summary+' · '+k.id,actor:actor.name,actorId:actor.id,occurredAt:now,recordedAt:now,day:state.businessDay,reason});
  validate(state);
  return {state,result:{message:summary,ids:affected.map(k=>k.id),before,after,mode:p.mode}};
 }
 if(type==='boardReserveMount'){
  const target=boardReserveTarget(original,p.boardSlot,p.kegId,p.sessionId,p.boardWaitingId,dayOf(now));
  if(scopedBoard&&target.assign&&target.incoming.status==='partial')fail('余酒须由店长明确采用');
  if(target.assign&&(p.assignForBoard!==true||!actor.permissions&&original.owner!==actor.id))fail('未分配的酒桶须有销售位分配授权');
  if(target.current&&(p.soldOutConfirmed!==true||tapProvided(p.tap)&&Number(p.tap)!==target.current.tap))fail('换桶须确认原桶已售罄并沿用原酒头');
  // Both ordinary commands are evaluated privately. A failed mount discards
  // the provisional finish, and the outer store transaction writes just once.
  const timing={liveMount:p.liveMount,occurredAt:p.occurredAt,businessDay:p.businessDay,correctionReason:p.correctionReason};
  const next=target.current?command(original,'finish',{...timing,kegId:target.current.kegId,sessionId:target.current.id},actor,now,{parentCommand:'boardReserveMount'}).state:structuredClone(original);
  const incoming=next.kegs.find(keg=>keg.id===target.incoming.id)!;
  incoming.slot=target.slot;
  const mounted=command(next,'mount',{...timing,kegId:incoming.id,tap:tapProvided(p.tap)?p.tap:target.current?.tap,scannedCode:p.scannedCode,reason:p.reason,connectionConfirmed:p.connectionConfirmed},actor,now,{inheritedTapSource:target.current?(target.current.tapSource??'unknown'):undefined});
  const binding=mounted.state.sessions.at(-1)!;
  binding.boardReserveMount=true;
  if(p.boardWaitingId)binding.previousWaitingKegId=p.boardWaitingId;
  return {...mounted,result:{...mounted.result,message:target.current?'原桶已售罄，备桶已上枪':'备桶已上枪'}};
 }
 // A batch is evaluated on private snapshots and saved by the existing caller
 // once. A later command failure therefore cannot leave an earlier write behind.
 if(type==='assistantBatch'){
  let state=original;const results:any[]=[];
  for(const item of p.commands){const outcome=command(state,item.type,item.payload,actor,now);state=outcome.state;results.push(outcome.result);}
  const actions=Array.isArray(p.actions)?p.actions.map((action:any)=>{
   const selected=(Array.isArray(action.commandIndexes)?action.commandIndexes:[]).map((index:number)=>results[index]).filter(Boolean);
   return {...action,message:selected.map((item:any)=>item.message).join('；')||'已完成',ids:[...new Set(selected.flatMap((item:any)=>item.ids||[]))]};
  }):[];
  return {state,result:{message:`已完成 ${actions.length||p.commands.length} 项业务操作`,actions,results,navigations:[{href:'/?view=taps',label:'查看酒头'},{href:'/?view=stock',label:'查看库存与订购单'}]}};
 }
 const s=structuredClone(original),admin=actor.permissions?true:s.owner===actor.id;const needAdmin=()=>{if(!admin)fail('仅管理员可以执行此操作');};const today=dayOf(now);let occurredAt=now,day=s.businessDay;
 if(s.closedDays.includes(day)&&isLiveMount(type,p,options.parentCommand))day=today;
 if(p.occurredAt){needAdmin();if(!Number.isFinite(Date.parse(p.occurredAt))||Date.parse(p.occurredAt)>Date.parse(now))fail('补录时间不能晚于现在');occurredAt=new Date(p.occurredAt).toISOString();day=date(p.businessDay,'营业日');if(day>dayOf(occurredAt))fail('营业日不能晚于实际操作日期');text(p.correctionReason,'补录原因');}
 if(s.closedDays.includes(day)&&requiresClosedDayCorrection(type,p,options.parentCommand)){needAdmin();text(p.correctionReason,'营业结束后的补录原因');}
 const event=(summary:string,k?:Keg,reason=p.reason||p.correctionReason||'')=>s.events.push({id:uid(),type,kegId:k?.id,slot:k?.slot||p.slot,summary,actor:actor.name,actorId:actor.id,occurredAt,recordedAt:now,day,reason});
 const keg=()=>s.kegs.find(k=>k.id===p.kegId)||fail('没有找到这桶酒，请刷新');const beer=(k:Keg)=>s.beers.find(b=>b.id===k.beerId)!;let result:any={message:'已保存'};
 if(['purchaseUpdate','purchasePayment','purchasePaymentRecord','purchaseReceive'].includes(type)&&p.expectedUpdatedAt!==undefined){const item=s.purchases.find(x=>x.id===p.purchaseId);if(item&&item.updatedAt!==p.expectedUpdatedAt)fail('采购版本冲突，输入已保留；请刷新核对');}
 if(type==='beerLabel'){
  needAdmin();const b=s.beers.find(b=>b.id===p.beerId)||fail('酒款不存在');if(typeof p.imageUrl!=='string'||!/^\/api\/beer-images\/[a-f0-9-]{36}$/.test(p.imageUrl))fail('酒标地址无效');b.catalog={...b.catalog,'6':p.imageUrl};event(`更新酒款酒标：${b.name}`);result={message:'酒款酒标已保存到酒库'};
 }else if(type==='beerImage'){
 const b=s.beers.find(b=>b.id===p.beerId)||fail('酒款不存在');if(typeof p.imageUrl!=='string'||!/^\/api\/beer-images\/[a-f0-9-]{36}$/.test(p.imageUrl))fail('图片地址无效');b.imageUrl=p.imageUrl;if(b.catalog)b.catalog['7']=p.imageUrl;event(`更新酒款图片：${b.name}`);result={message:'酒款图片已更新'};
 }else if(type==='beerProfileUpdate'){
  needAdmin();
  const b=s.beers.find(beer=>beer.id===p.beerId)||fail('酒款不存在，请重新读取');
  const fields=['style','styleLabel','origin','originLabel','brewery','abv','operatingRole'];
  if(!fields.some(field=>Object.hasOwn(p,field)) ||
     Object.keys(p).some(key=>!['beerId','correctionReason',...fields].includes(key)))fail('请选择要维护的酒款资料');
  for(const [base,label,choices] of [
   ['style','styleLabel',styles],['origin','originLabel',['中国','日本','欧洲','美洲','其他','未知']]
  ] as const){
   if(!Object.hasOwn(p,base)){
    if(Object.hasOwn(p,label))fail('详细分类须同时指定基础分类');
    continue;
   }
   if(!choices.includes(p[base]))fail('请选择有效的酒型或产地分类');
   const value=p[label]??(p[base]===b[base]?b[label]:'');
   if(value!==undefined&&(typeof value!=='string'||value.length>100||/[\r\n\u0000]/.test(value)))fail('分类名称格式错误');
   b[base]=p[base];
   if(value)b[label]=value;else delete b[label];
  }
  if(Object.hasOwn(p,'brewery')){
   const brewery=text(p.brewery,'酒厂');
   if(s.beers.some(other=>other.id!==b.id&&other.name.toLowerCase()===b.name.toLowerCase()&&other.brewery.toLowerCase()===brewery.toLowerCase()))fail('该酒厂已有同名酒款');
   b.brewery=brewery;
  }
  if(Object.hasOwn(p,'abv')){
   const issue=beerAbvIssue(p.abv,{required:true});
   if(issue)fail(issue);
   b.abv=String(p.abv).trim();
  }
  if(Object.hasOwn(p,'operatingRole')){
   if(!isOperatingRole(p.operatingRole))fail('请选择有效的经营角色');
   b.operatingRole=p.operatingRole;
  }
  event(`维护酒款资料：${b.name}`);
  result={message:'酒款资料已保存',beerId:b.id};
 }else if(type==='beerSave'){
  needAdmin();const name=text(p.name,'酒名'),brewery=text(p.brewery,'酒厂');if(!styles.includes(p.style))fail('请选择酒型');if(!['中国','日本','欧洲','美洲','其他','未知'].includes(p.origin))fail('请选择产地');const abvIssue=beerAbvIssue(p.abv,{required:options.beerInformation!=='draft'});if(abvIssue)fail(abvIssue);const abv=p.abv==null?'':String(p.abv).trim();if(s.beers.some(b=>b.id!==p.id&&b.name.toLowerCase()===name.toLowerCase()&&b.brewery.toLowerCase()===brewery.toLowerCase()))fail('该酒厂已有同名酒款');const existing=p.id?s.beers.find(b=>b.id===p.id):null;if(p.id&&!existing)fail('酒款不存在');if(p.imageUrl!==undefined&&p.imageUrl!==''&&(typeof p.imageUrl!=='string'||!/^\/api\/beer-images\/[a-f0-9-]{36}$/.test(p.imageUrl)))fail('图片地址无效');if(p.catalog!==undefined&&(typeof p.catalog!=='object'||p.catalog===null||Array.isArray(p.catalog)||Object.keys(p.catalog).some(key=>!['2','3','5','6','7','8','10','11','12','13','26'].includes(key)||typeof p.catalog[key]!=='string'||p.catalog[key].length>4000)))fail('扩展酒款资料格式错误');if(p.catalog)for(const key of ['6','7','8'])if(p.catalog[key]&&!/^https:\/\//.test(p.catalog[key])&&!/^\/api\/beer-images\/[a-f0-9-]{36}$/.test(p.catalog[key]))fail('图片地址无效');const labels:Partial<Beer>={};for(const [key,base] of [['styleLabel','style'],['originLabel','origin']] as const){const value=p[key]===undefined?(p[base]===existing?.[base]?existing?.[key]:undefined):p[key];if(value!==undefined&&(typeof value!=='string'||value.length>100||/[\r\n\u0000]/.test(value)))fail('分类名称格式错误');if(existing&&p[base]!==existing[base]&&value?.trim()&&value.trim()===existing[key])fail('选项与基础分类不匹配，请重新选择');labels[key]=value?.trim()||undefined;}if(p.catalogCupId!=null&&(typeof p.catalogCupId!=='string'||p.catalogCupId.length>150))fail('资料杯型ID格式错误');const catalogCupId=p.catalogCupId===undefined?(p.catalog===undefined||p.catalog?.['10']===existing?.catalog?.['10']?existing?.catalogCupId:undefined):p.catalogCupId||undefined;const breweryEnglishName=optionalBeerEnglishName(p.breweryEnglishName,existing?.breweryEnglishName),ibu=optionalBeerIbu(p.ibu,existing?.ibu);const board=optionalBeerBoard(p.board,existing?.board);
  if(p.operatingRole!==undefined&&!isOperatingRole(p.operatingRole))fail('请选择有效的经营角色');
  // A legacy edit may sanitize flavor tags. Preserve any explicit legacy role before that happens.
  const legacyRole=existing?.tags.some(tag=>operatingRoles.some(role=>role===tag))?beerOperatingRole(existing):undefined;
  const operatingRole=p.operatingRole ?? existing?.operatingRole ?? legacyRole;
  const next:Beer={...labels,...(operatingRole!==undefined?{operatingRole}:{}),...(board!==undefined?{board}:{}),...(ibu?{ibu}:{}),...(breweryEnglishName?{breweryEnglishName}:{}),...(catalogCupId?{catalogCupId}:{}),catalog:p.catalog===undefined?existing?.catalog:p.catalog,imageUrl:p.imageUrl===undefined?existing?.imageUrl:p.imageUrl,id:existing?.id||uid(),name,brewery,style:p.style,origin:p.origin,abv,tags:Array.isArray(p.tags)?p.tags.filter((t:string)=>['果泥','酸','偏酸','偏甜'].includes(t)):[]};if(p.imageUrl!==undefined&&next.catalog)next.catalog={...next.catalog,'7':p.imageUrl};if(existing){if(!ibu)delete existing.ibu;if(!catalogCupId)delete existing.catalogCupId;if(!breweryEnglishName)delete existing.breweryEnglishName;Object.assign(existing,next);}else s.beers.push(next);event(`维护酒款资料：${brewery} · ${name}`);result={message:'酒款资料已保存',beerId:next.id};
 }else if(type==='purchaseCreate'||type==='purchaseUpdate'){
  needAdmin();const existing=type==='purchaseUpdate'?s.purchases.find(x=>x.id===p.purchaseId)||fail('采购不存在，请刷新'):null;
  if(existing&&purchaseReceiptProgress(existing).received>0)fail('已收货或部分收货采购不可通过旧编辑流程更改酒款、数量、规格、批次或物流；未收齐可继续收货，付款状态可单独更新');
  if(p.sourceItem!==undefined&&!options.supplierOrder)fail('订单来源由供应商确认流程维护，不接受手工替换');
  if(existing?.sourceItem&&p.beerId!==existing.beerId)fail('供应商订单的酒款关联须在准备页明确核对');
  const input=purchaseInput(p,today),sourceItem=existing?.sourceItem||purchaseSourceItem(p.sourceItem);if(!s.beers.some(b=>b.id===p.beerId)&&!(p.beerId===''&&sourceItem&&(options.supplierOrder||existing?.sourceItem)&&p.orderRef))fail('请选择有效酒款；供应商订单可在资料准备中明确关联后收货');
  if(typeof p.supplierId!=='string'||!p.supplierId||typeof p.supplierName!=='string'||!p.supplierName||!Number.isInteger(p.supplierVersion)||!['','cash','monthly'].includes(p.defaultSettlementTerms))fail('供应商资料无效，请刷新');
  if(input.settlementTerms!==p.defaultSettlementTerms&&p.settlementOverrideConfirmed!==true)fail('结算方式与供应商默认不同，请核对并明确确认；建议沿用原默认');
  const paymentStatus=existing?.paymentStatus||(p.paymentStatus||'unpaid');if(!['paid','unpaid'].includes(paymentStatus))fail('每笔采购仅支持已付或未付');
  if(existing&&p.paymentStatus!==undefined&&p.paymentStatus!==existing.paymentStatus)fail('请通过独立付款操作更新已付或未付状态');
  if(existing?.booking)fail('预订明细已留档，请从原订购单维护');
  let detailedPayment:Partial<Purchase>={};
  if(existing){const money=purchasePaymentProgress(existing),nextUnit=purchaseAmountCents(input.purchasePrice),nextTotal=nextUnit===null?null:nextUnit*input.count,changed=input.purchasePrice!==existing.purchasePrice||input.count!==existing.count;
   if((money.paidCents!==null&&money.paidCents>0||money.detailed||money.legacyPaidUnknown)&&(p.supplierId!==existing.supplierId||p.beerId!==existing.beerId))fail('已有付款状态或记录的采购不能重绑供应商或酒款');
   if(changed&&(money.legacyPaidUnknown||money.paidCents!==null&&money.paidCents>0&&(nextTotal===null||nextTotal<money.paidCents)||money.detailed&&nextTotal===null))fail('修改后的订单金额不能小于累计付款或变为未知；请先核对原付款记录');
   if(money.detailed)detailedPayment={paymentRecords:existing.paymentRecords,paymentOpeningBalanceCents:existing.paymentOpeningBalanceCents??0,paymentStatus:money.paidCents===nextTotal?'paid':'unpaid'};
   else if(changed&&existing.paymentStatus==='paid'&&money.paidCents!==null)detailedPayment={paymentRecords:[],paymentOpeningBalanceCents:money.paidCents,paymentStatus:money.paidCents===nextTotal?'paid':'unpaid'};
  }
  const incomingOrder=purchaseOrderReference(p.orderRef);if(existing&&incomingOrder&&JSON.stringify(incomingOrder)!==JSON.stringify(existing.orderRef))fail('订购单与明细关联不可通过编辑重绑');
  const item:Purchase={...input,...(sourceItem?{sourceItem}:{}),...((existing?.orderRef||incomingOrder)?{orderRef:existing?.orderRef||incomingOrder}:{}),id:existing?.id||uid(),beerId:p.beerId,supplierId:p.supplierId,supplierName:p.supplierName,supplierVersion:p.supplierVersion,defaultSettlementTerms:p.defaultSettlementTerms,paymentStatus,...detailedPayment,receiptIds:[],createdAt:existing?.createdAt||now,createdBy:existing?.createdBy||actor.id,updatedAt:now,receivedAt:null};
  if(existing)Object.assign(existing,item);else s.purchases.push(item);event(`${existing?'更新':'登记'}采购 · ${beerIdsName(s,p.beerId)} · ${input.count}桶 · ${input.logistics==='transit'?'在途':'预定'}（店外）`);result={message:existing?'采购已更新':'采购已登记，尚未计入店内实物',purchaseId:item.id};
 }else if(type==='purchasePayment'||type==='purchasePaymentRecord'){
  needAdmin();const item=s.purchases.find(x=>x.id===p.purchaseId)||fail('采购不存在，请刷新'),money=purchasePaymentProgress(item);
  if(item.booking&&!options.bookingPayment)fail('请从已核对的供应商付款单逐行登记实付和结清桶数');
  if(type==='purchasePaymentRecord'){
   if(Object.keys(p).some(key=>!['purchaseId','expectedUpdatedAt','confirmed','amount','note','occurredAt','businessDay','correctionReason'].includes(key))||p.confirmed!==true||typeof p.expectedUpdatedAt!=='string'||!p.expectedUpdatedAt)fail('请核对订单版本并明确确认本次付款');
   const amount=purchaseAmountCents(p.amount);if(amount===null||amount<=0||money.outstandingCents===null||amount>money.outstandingCents)fail('本次付款须为大于0且不超过待付余额的金额，最多两位小数；单价未知时请先核对');
   if(p.note!==undefined&&(typeof p.note!=='string'||p.note.length>500||/[\u0000-\u001f\u007f]/.test(p.note)))fail('付款说明不正确');
   item.paymentOpeningBalanceCents=money.detailed?item.paymentOpeningBalanceCents??0:money.paidCents??0;item.paymentRecords=[...(item.paymentRecords||[]),{id:'payment-'+uid(),amountCents:amount,kind:'payment',occurredAt,recordedAt:now,recordedBy:actor.id,note:p.note||''}];
   item.paymentStatus=Number(money.paidCents)+amount===money.totalCents?'paid':'unpaid';item.updatedAt=now;
   event(`采购分次付款 · ${beerIdsName(s,item.beerId)} · 本次${purchaseCny(amount)}元，累计${purchaseCny(Number(money.paidCents)+amount)}元`);
   result={message:'本次付款已记录；收货和库存独立保留',purchaseId:item.id,paymentRecordId:item.paymentRecords.at(-1)!.id,paidAmount:purchaseCny(Number(money.paidCents)+amount),outstandingAmount:purchaseCny(Number(money.outstandingCents)-amount)};
  }else{
   if(!['paid','unpaid'].includes(p.paymentStatus)||['paidAmount','partialPayment','paymentAmount','paymentRecords','paymentOpeningBalanceCents'].some(key=>Object.hasOwn(p,key)))fail('付款状态请选择已付或未付；分次付款请使用独立记录入口');
   if(money.detailed){const delta=p.paymentStatus==='paid'?Number(money.outstandingCents):-Number(money.paidCents);if(delta){item.paymentRecords!.push({id:'payment-'+uid(),amountCents:delta,kind:delta>0?'payment':'reversal',occurredAt,recordedAt:now,recordedBy:actor.id,note:delta>0?'人工确认将本笔余额付清':'人工确认冲回本笔累计付款，保留原付款历史'});item.updatedAt=now;}item.paymentStatus=p.paymentStatus;
   }else if(item.paymentStatus!==p.paymentStatus){item.paymentStatus=p.paymentStatus;item.updatedAt=now;}
   if(item.updatedAt===now)event(`采购付款状态 · ${beerIdsName(s,item.beerId)} · ${p.paymentStatus==='paid'?'已付':'未付'}`);
   result={message:'付款状态已保存；物流状态独立保留',purchaseId:item.id};
  }
 }else if(type==='purchaseReceive'){
  needAdmin();const item=s.purchases.find(x=>x.id===p.purchaseId)||fail('采购不存在，请刷新');
  const progress=purchaseReceiptProgress(item);
  if(progress.remaining===0){result={message:'此采购已收货，未重复新增酒桶',ids:[...item.receiptIds],purchaseId:item.id,actualCount:0,receivedCount:progress.received,remainingCount:0};}
  else{
   if(!item.beerId)fail('本款订单已保存，请先在酒款准备中明确关联共享酒款，再办理实收');
   if(p.confirmed!==true)fail('请明确确认实际到店收货');
   const count=p.count===undefined?progress.remaining:p.count;
   if(typeof count!=='number'||!Number.isInteger(count)||count<1||count>progress.remaining)fail(`本次实收桶数须为1–${progress.remaining}整数，不可超过剩余待收数量`);
   const input={beerId:item.beerId,count,liters:item.liters,produced:p.produced??item.produced,expires:p.expires??item.expires,arrived:p.arrived??item.arrived,batch:p.batch??item.batch,purchasePrice:paidUnitPrice(item),slot:p.slot||'',ruleConfirmed:p.ruleConfirmed,...(p.correctionReason?{correctionReason:p.correctionReason}:{})};
   const receipt=command(s,'receive',input,actor,now);Object.assign(s,receipt.state);const saved=s.purchases.find(x=>x.id===item.id)!,ids:string[]=[...receipt.result.ids];
   saved.receiptIds.push(...ids);const next=purchaseReceiptProgress(saved);if(next.remaining===0)saved.logistics='arrived';
   // Receipt dates/batches belong to this delivery's kegs; preserve the order's original inputs.
   // receivedAt records the latest actual receipt operation, not an invented calendar arrival date.
   saved.receivedAt=now;saved.updatedAt=now;
   for(const id of ids)s.kegs.find(k=>k.id===id)!.purchaseId=saved.id;
   event(`采购明确收货 · ${beerIdsName(s,saved.beerId)} · 本次${count}桶，累计${next.received}/${next.ordered}桶，剩余${next.remaining}桶，付款${saved.paymentStatus==='paid'?'已付':'未付'}`);
   result={message:`本次${count}桶已收货入库；累计${next.received}/${next.ordered}桶，剩余${next.remaining}桶；付款状态独立保留`,ids,purchaseId:saved.id,actualCount:count,receivedCount:next.received,remainingCount:next.remaining};
  }
 }else if(type==='receive'){
  const produced=optionalCalendarDate(p.produced,'生产日期'),expires=optionalCalendarDate(p.expires,'到期日期'),arrived=optionalCalendarDate(p.arrived,'到货日期');checkBatchDates(produced,expires,arrived,today);const liters=Number(p.liters),count=Number(p.count);if(!Number.isFinite(liters)||liters<=0||liters>1000||!Number.isInteger(count)||count<1||count>100)fail('容量须为正数，桶数为1–100整数');
  let b=s.beers.find(b=>b.id===p.beerId);if(p.beerId&&!b)fail('关联酒款不存在，请刷新并重新选择');if(!b){const name=text(p.name,'酒名'),brewery=text(p.brewery,'酒厂');if(s.beers.some(b=>b.name.toLowerCase()===name.toLowerCase()&&b.brewery.toLowerCase()===brewery.toLowerCase()))fail('已有相同酒款，请从档案选择');b={id:uid(),name,brewery,...(p.styleLabel?{styleLabel:p.styleLabel}:{}),...(p.originLabel?{originLabel:p.originLabel}:{}),style:styles.includes(p.style)?p.style:'待分类',origin:['中国','日本','欧洲','美洲','其他','未知'].includes(p.origin)?p.origin:'未知',abv:String(p.abv||''),tags:Array.isArray(p.tags)?p.tags.filter((x:string)=>['果泥','酸','偏酸','偏甜'].includes(x)):[]};if(b.abv&&(!Number.isFinite(Number(b.abv))||Number(b.abv)<0||Number(b.abv)>100))fail('酒精度应为0–100');s.beers.push(b);}
  if(p.imageUrl!==undefined){if(typeof p.imageUrl!=='string'||!/^\/api\/beer-images\/[a-f0-9-]{36}$/.test(p.imageUrl))fail('图片地址无效');b.imageUrl=p.imageUrl;if(b.catalog)b.catalog['7']=p.imageUrl;}
  const slot=slots.find(x=>x.id===p.slot);if(p.slot&&!slot)fail('销售位无效');if(slot)needAdmin();
  const ids=[];for(let i=0;i<count;i++){const k:Keg={id:`K-${String(s.nextKeg++).padStart(6,'0')}`,beerId:b.id,liters,slot:slot?.id||'',produced,expires,arrived,status:'ready',firstAt:null,remaining:'未知',batch:String(p.batch||'').slice(0,100),purchasePrice:optionalPurchasePrice(p.purchasePrice)};s.kegs.push(k);ids.push(k.id);event(`入库 ${b.name} · ${k.id} · ${liters}L`,k);}result={message:`${count}桶已入库`,ids};
 }else if(type==='kegEdit'){
  needAdmin();const k=keg();text(p.reason,'更正原因');
  event(correctKegBatch(s,k,p,today,now),k);
 }else if(type==='assign'){
  needAdmin();const k=keg(),slot=slots.find(x=>x.id===p.slot)||fail('请选择销售位');const binding=current(s,k.id);if(!['ready','partial'].includes(k.status)&&!(k.status==='active'&&binding&&binding.slot===''))fail('仅可用备用桶或待安排的在枪桶能分配');if(binding&&s.sessions.some(x=>!x.end&&x.id!==binding.id&&x.slot===slot.id))fail('销售位已有酒在枪上');if(!binding&&!isAvailableReserve(k,today))fail('此桶已超过到期日期，不能分配为可用备用');
  if(scopedBoard){
   if(k.status==='partial')fail('余酒须由店长明确采用');
   const protectedPlan=(s.mountArrangements||[]).find(plan=>plan.nextBeerId&&plan.supplyKind&&
    (plan.kegId===k.id||plan.supplyKind==='purchase'&&!!k.purchaseId&&k.purchaseId===plan.purchaseId&&(!plan.shipmentId||plan.shipmentKegIds?.includes(k.id)))&&plan.slotId!==slot.id);
   if(protectedPlan)fail('此桶已关联原接续安排，请由店长调整');
  }
  const old=k.slot;k.slot=slot.id;if(binding)binding.slot=slot.id;event(`${binding?'补充在枪销售位':'备用分配'} ${old||'待安排'} → ${slot.id}`,k);
 }else if(type==='mount'){
  const k=keg();if(!['ready','partial'].includes(k.status))fail('该桶当前不能上枪');const tap=resolveMountTap(s,p);
  const arrangement=mountArrangement(s,k,p.renewalSessionId?{sessionId:p.renewalSessionId,tap}:undefined);if(p.boardSlot!==undefined){
   const target=boardMountTarget(s,k,p.boardSlot,p.boardWaitingId,today);
   if(target.assign){if(scopedBoard&&k.status==='partial')fail('余酒须由店长明确采用');if(p.assignForBoard!==true)fail('未分配的酒桶须有销售位分配授权');needAdmin();}
   k.slot=target.slot;
  }else k.slot=arrangement.slot;
  optionalCalendarDate(k.expires,'到期日期');if(k.expires&&k.expires<today)fail('此桶已超过到期日期');if(tapProvided(p.tap)&&p.automaticTap!==true&&!p.renewalSessionId)claimTap(s,tap);
  if(s.sessions.some(x=>!x.end&&x.tap===tap))fail('酒头已被占用');if(k.slot&&s.sessions.some(x=>!x.end&&x.slot===k.slot))fail('销售位已有酒在枪上');if(s.sessions.some(x=>!x.end&&s.kegs.find(y=>y.id===x.kegId)?.beerId===k.beerId))fail('同款酒不能同时占用两个酒头');if(p.scannedCode!==undefined&&p.scannedCode!==k.id)fail('辅助核对的桶号与所选酒桶不一致');if(p.connectionConfirmed!==true)fail(p.liveMount===true?'请先核对酒桶和销售位安排':'请确认实际接桶与管路处理');const prior=mountReservePriority(s,k,today);if(prior?.expires&&k.expires&&prior.expires<k.expires)text(p.reason,`跳过较早到期桶 ${prior.id} 的原因`);const latest=s.sessions.filter(x=>x.kegId===k.id).map(x=>x.end||x.start).sort().at(-1);if(latest&&occurredAt<latest)fail('时间不能早于上一段记录');k.status='active';k.firstAt=k.firstAt||occurredAt;const previous=p.renewalSessionId?s.sessions.find(row=>row.id===p.renewalSessionId):undefined;
  const tapSource=options.inheritedTapSource ?? (previous?(previous.tapSource??'unknown'):!tapProvided(p.tap)||p.automaticTap===true?'automatic':'specified');
  const binding:Session={id:uid(),kegId:k.id,tap,tapSource,slot:k.slot,start:occurredAt,end:null,paused:false,...(p.occurredAt?{historical:true}:{})};
  s.sessions.push(binding);
  event(`上枪 ${beer(k).name} · ${sessionLocation(binding)} · ${k.id}`,k);
 }else if(['finish','temporary','abnormal','pause','resume'].includes(type)){
  const k=keg(),session=current(s,k.id)||fail('绑定已变化，请刷新');if(session.id!==p.sessionId)fail('不能操作旧绑定，请刷新');if(occurredAt<session.start)fail('时间不能早于本次上枪');if(type==='pause'||type==='resume'){if(type==='pause')text(p.reason,'暂停原因');if(session.paused===(type==='pause'))fail('状态已变化');session.paused=type==='pause';event(`${type==='pause'?'暂停供应':'恢复供应'} · ${sessionLocation(session)} · ${k.id}`,k);}else{if(type!=='finish')text(p.reason,'下枪原因');if(type==='temporary'&&p.remaining&&(!Number.isFinite(Number(p.remaining))||Number(p.remaining)<0||Number(p.remaining)>k.liters))fail('余量不能超出容量');if(type==='finish'&&session.slot&&!p.occurredAt){
   const next=boardRotation(s,s.mountArrangements||[],today).get(session.slot)?.reserve;
   session.successorKegId=next?.id||null;
   if(next){
    next.slot=session.slot;
    session.successorPlanVersion=s.mountArrangements?.find(plan=>plan.slotId===session.slot)?.version||0;
   }
  }
  if(session.slot&&s.boardSlotOrder){
   const key=slots[s.boardSlotOrder.indexOf(session.slot)].id;
   if(key!==session.slot)session.rotationKey=key;
  }
  session.end=occurredAt;session.endKind=type;session.paused=false;k.status=type==='finish'?'empty':type==='temporary'?'partial':'hold';k.remaining=type==='temporary'&&p.remaining?`${p.remaining} L（人工估计）`:'未知';event(`${type==='finish'?'售罄下枪':type==='temporary'?'临时下枪，返回冷库':'异常下枪，停止售卖'} · ${beer(k).name} · ${sessionLocation(session)} · ${k.id}`,k);}
 }else if(type==='inventoryHold'){
  needAdmin();const k=keg();if(!['ready','partial'].includes(k.status))fail('仅未开桶或余酒备用桶可标记异常，请先处理在枪绑定');text(p.reason,'异常原因');k.status='hold';event(`备用桶标记异常待处理 · ${beer(k).name} · ${k.id}`,k);result={message:'已标记异常待处理，请核实后选择报废或退货'};
 }else if(type==='dispose'){needAdmin();const k=keg();if(k.status!=='hold')fail('仅处理异常桶');text(p.reason,'处置原因');if(!['discarded','returned'].includes(p.destination))fail('请选择报废或退货');k.status=p.destination;event(`${statusNames[k.status]} · ${beer(k).name}`,k);
 }else if(type==='print'){if(!Array.isArray(p.ids)||!p.ids.length||p.ids.some((id:string)=>!s.kegs.some(k=>k.id===id)))fail('打印桶号无效');event(`请求打印 ${p.ids.length} 张标签：${p.ids.join('、')}`);result={message:'标签已准备，请在系统窗口确认打印',ids:p.ids};
 }else if(type==='countStart'){if(s.counts.some(c=>!c.end))fail('已有进行中的盘点');s.counts.push({id:uid(),start:now,end:null,expected:s.kegs.filter(k=>['ready','active','partial','hold'].includes(k.status)).map(k=>({id:k.id,status:k.status,...countPosition(current(s,k.id))})),seen:[],summary:'',actor:actor.name});event('开始每周实物盘点');
 }else if(type==='countScan'){
  const c=s.counts.find(c=>c.id===p.countId&&!c.end)||fail('盘点已结束');
  const k=keg();
  if(!['ready','active','partial','hold'].includes(k.status))fail('此桶已售罄或离库，请核实标签');
  // The assistant sends numeric 0 for cold storage. A measured 0 L is independent.
  const observed=p.tap===undefined||p.tap===''||p.tap===null||p.tap===0 ? null : Number(p.tap);
  if(observed!==null&&(!['string','number'].includes(typeof p.tap)||!Number.isInteger(observed)||observed<1||observed>20))fail('酒头号应为1–20');
  const prev=c.seen.find(x=>x.id===k.id), expected=c.expected.find(x=>x.id===k.id);
  const ml=measuredMl(p.remaining,k.liters);
  let measurement=prev?.measurement;
  if(ml!==undefined){
   if(k.status!=='active'&&k.status!=='partial')fail('仅在枪和余酒桶可记录实测余量');
   const binding=current(s,k.id);
   measurement={ml,at:now,liters:k.liters,status:k.status,tap:observed,...(binding?{sessionId:binding.id}:{})};
  }
  const scan={id:k.id,at:now,tap:observed,...(measurement?{measurement}:{})};
  if(prev)Object.assign(prev,scan);else c.seen.push(scan);
  const feedback=!expected?'已记录新增实见，请核查期间变动':countPositionDiffers(expected,observed)?'已记录位置差异，请核查':'已核对 '+k.id;
  result={message:feedback+(ml===undefined?'':'，实测余量 '+ml/1000+' L')};
 }else if(type==='countEnd'){
  const c=s.counts.find(c=>c.id===p.countId&&!c.end)||fail('盘点已结束');
  c.end=now;
  const review=inventoryCountReview(s,c);
  c.summary=`已核对${c.seen.length}桶，未核对${review.missing}桶，位置差异${review.mismatch}桶，新增实见${review.extra}桶。期间${review.changedKegs}桶有变动，其中收货${review.receipts.length}桶。仅记录差异，未自动更改库存。`;
  event(`完成盘点：${c.summary}`);result={message:'盘点已保存，差异请管理员核实'};
 }else if(type==='close'){
  needAdmin();const target=date(p.day||s.businessDay,'营业日');if(target>s.businessDay)fail('不能结束未来营业日');const prev=s.reports.filter(r=>r.day===target);const closingAgain=prev.length>0&&!p.regenerate&&target===s.businessDay&&!s.closedDays.includes(target);
  if(p.regenerate&&!prev.length)fail('所选营业日尚无日报');
  if(prev.length&&!closingAgain&&!p.regenerate)fail('已有日报，请选择更新日报');
  if(!p.regenerate&&(target!==s.businessDay||s.closedDays.includes(target)))fail('仅可结束正在营业的当前营业日');
  const updateReason=closingAgain?'恢复营业后再次结束营业':prev.length?text(p.reason,'重新生成原因'):'';
  const version=Math.max(0,...prev.map(report=>report.version))+1;
  const boardSnapshot=dailyBoardSnapshot(s,target,now);
  const events=s.events.filter(e=>e.day===target&&!['close','print','open'].includes(e.type));
  const describeEvent=(e:Event)=>`• ${e.summary}${e.reason?'；原因：'+e.reason:''}`;
  const lines=(canViewPurchases:boolean)=>[
   `桶与酒头｜营业日报 ${target} · 第${version}版`,
   `生成时间：${new Date(now).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}`,`记录人：${actor.name}`,
   ...(updateReason?[`更新原因：${updateReason}`]:[]),'',...dailyBoardText(boardSnapshot),
   '','【当日记录】',...events.filter(e=>canViewPurchases||!e.type.startsWith('purchase')).map(describeEvent),
   '','【生成时在枪待安排销售位】',...s.sessions.filter(x=>!x.end&&!x.slot).map(x=>`• ${x.kegId} · ${sessionLocation(x)}，不计入任何销售位`),
   '','【生成时暂停与异常】',...s.sessions.filter(x=>!x.end&&x.paused).map(x=>`• ${sessionLocation(x)} · ${x.kegId} 暂停供应`),...s.kegs.filter(k=>k.status==='hold').map(k=>`• ${k.id} ${beer(k).name}：异常待处理`)
  ];
  const r:Report={id:uid(),day:target,version,text:lines(true).join('\n'),publicText:lines(false).join('\n'),at:now,boardSnapshot};
  s.reports.push(r);
  if(!p.regenerate)s.closedDays.push(target);
  event(`${p.regenerate?'更新':'生成'} ${target} 日报第${version}版`,undefined,updateReason);result={message:'日报已保存，可复制',reportId:r.id};
 }else if(type==='reopen'){
  needAdmin();
  if(p.confirmed!==true||p.day!==s.businessDay||p.occurredAt||p.businessDay)fail('请核对当前营业日后确认恢复');
  if(!s.closedDays.includes(s.businessDay))fail('当前营业日已在营业中');
  s.closedDays=s.closedDays.filter(closed=>closed!==s.businessDay);
  event(`恢复 ${s.businessDay} 日营业`,undefined,'经办人确认恢复当日营业');
  result={message:`${s.businessDay} 已恢复营业`};
 }else if(type==='open'){needAdmin();if(!s.closedDays.includes(s.businessDay))fail('请先结束当前营业日');const next=date(p.day,'新营业日');if(next<=s.businessDay||next>today)fail('新营业日须晚于上一日，且不晚于今天');s.businessDay=next;event(`开始营业日 ${next}`);result={message:'新营业日已开始'};
 }else if(type==='demo'){
  needAdmin();if(s.kegs.length)fail('仅空库存可以载入测试数据');const ago=(n:number)=>new Date(Date.parse(now)-n*86400000).toISOString().slice(0,10);for(let i=0;i<slots.length;i++){const sl=slots[i];const b:Beer={id:uid(),name:`演示酒款 ${sl.id}`,brewery:'演示酒厂',style:'其他',origin:'未知',abv:'',tags:[],board:BEER_BOARDS[sl.board].id};s.beers.push(b);for(let j=0;j<(i%4===0?1:2);j++){const k:Keg={id:`K-${String(s.nextKeg++).padStart(6,'0')}`,beerId:b.id,liters:20,slot:sl.id,produced:ago(20),expires:ago(-60),arrived:ago(5),status:j===0&&i<16?'active':'ready',firstAt:j===0&&i<16?new Date(Date.parse(now)-(i%5*24+5)*3600000).toISOString():null,remaining:'未知',batch:'演示批次'};s.kegs.push(k);if(k.status==='active')s.sessions.push({id:uid(),kegId:k.id,tap:(i*7)%20+1,slot:sl.id,start:k.firstAt!,end:null,paused:i===3});}}event('载入测试库存；日期和容量仅为演示');result={message:'测试库存已载入'};
 }else fail('不支持的操作');
 if(['beerSave','beerProfileUpdate','beerImage','beerLabel'].includes(type)){
  const id=result.beerId||p.beerId,entry=s.events.at(-1);
  const before=original.beers.find(row=>row.id===id),after=s.beers.find(row=>row.id===id);
  if(entry&&entry.type===type&&after){
   entry.sourceBeerId=id;
   const fields={name:'酒名',brewery:'酒厂',style:'风格',styleLabel:'风格分类',origin:'产地',originLabel:'产地分类',abv:'酒精度',ibu:'苦度',operatingRole:'经营角色',board:'所属酒板'} as const;
   entry.sourceChanges=(Object.keys(fields) as Array<keyof typeof fields>).flatMap(key=>{
    const old=before?.[key]||'',next=after[key]||'';
    return old===next?[]:[{field:fields[key],before:old,after:next}];
   });
  }
 }
 validate(s);return {state:s,result};
}
