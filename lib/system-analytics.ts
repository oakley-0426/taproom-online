import type {Store} from './domain';

export type AnalyticsFilter={from:string;to:string};
export type AnalyticsBucket={key:string;label:string;count:number};
export type AnalyticsSupplier={id:string;name:string;status:string};
export type AnalyticsAccount={id:string;name:string;username:string;templateId:string;disabled:boolean;mustChangePassword:boolean;lastLoginAt:string|null};
export type AnalyticsSupplierAccount={supplierId:string;disabled:boolean;mustChangePassword:boolean};
export type AnalyticsSubmission={id:string;supplierId:string;supplierNameSnapshot:string;status:string;createdAt:string;version:number;itemCount:number;documentCount:number;purchaseSourceIds:string[]};
export type AnalyticsSources={suppliers:AnalyticsSupplier[];internalAccounts:AnalyticsAccount[];supplierAccounts:AnalyticsSupplierAccount[];submissions:AnalyticsSubmission[]};
export type AnalyticsPurchaseRow={id:string;orderNumber:string;beerId:string;beerName:string;supplierId:string;supplierName:string;supplierNameSnapshot:string;orderedKegs:number;receivedKegs:number;outstandingKegs:number;liters:number;purchasePrice:string;knownAmount:number|null;paymentStatus:string;logistics:string;createdAt:string;href:string};
export type AnalyticsSupplierRow={supplierId:string;supplierName:string;status:string;lines:number;orderedKegs:number;receivedKegs:number;outstandingKegs:number;knownAmount:number;missingPriceLines:number;submissions:number;pendingSubmissions:number;beerCount:number};
export type AnalyticsSubmissionRow=AnalyticsSubmission&{supplierName:string;submittedAt:string;href:string};
export type AnalyticsTapRow={tap:number;sessionId:string|null;kegId:string|null;beerId:string|null;beerName:string;paused:boolean;slot:string;firstAt:string|null};
export type SystemManagementSnapshot={
 generatedAt:string;timezone:'Asia/Shanghai';filter:AnalyticsFilter;revision:number;businessDay:string;
 metrics:{beers:number;suppliers:number;physicalKegs:number;occupiedTaps:number;pausedTaps:number;orderedKegs:number;receivedKegs:number;outstandingKegs:number;knownPurchaseAmount:number;missingPriceLines:number;pendingSubmissions:number};
 inventory:{byStatus:AnalyticsBucket[];taps:AnalyticsTapRow[];liveKegs:{id:string;beerId:string;beerName:string;status:string;liters:number;slot:string;expires:string;arrived:string;firstAt:string|null}[]};
 procurement:{lines:AnalyticsPurchaseRow[];bySupplier:AnalyticsSupplierRow[]};
 submissions:{rows:AnalyticsSubmissionRow[];byStatus:AnalyticsBucket[];trend:{day:string;count:number}[]};
 accounts:{internal:{total:number;enabled:number;disabled:number;mustChangePassword:number;rows:AnalyticsAccount[]};suppliers:{total:number;enabled:number;disabled:number;blockedByMaster:number;mustChangePassword:number;unopened:number}};
 activity:{events:number;reports:number;stocktakes:number};notes:string[];
};

const inventoryStatuses=[['ready','未上枪'],['active','在售'],['partial','部分剩余'],['hold','异常待处理'],['empty','已售罄'],['discarded','已报废'],['returned','已退货']] as const;
const submissionStatuses=[['pending_review','待审核'],['accepted','已接受'],['rejected','已退回'],['changes_requested','待补充']] as const;
const physicalStatuses=new Set(['ready','active','partial','hold']);
export function shanghaiDay(value:string|Date):string{
 const at=typeof value==='string'?Date.parse(value):value.getTime();
 return Number.isFinite(at)?new Date(at+8*3600000).toISOString().slice(0,10):'';
}
function validDay(value:string){return /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;}
export function analyticsFilter(from:string|null,to:string|null):AnalyticsFilter{
 if(from!==null&&from!==''&&!validDay(from)||to!==null&&to!==''&&!validDay(to))throw Error('请选择有效的起止日期');
 const range={from:from||'',to:to||''};if(range.from&&range.to&&range.from>range.to)throw Error('开始日期不能晚于结束日期');return range;
}
/** An empty or malformed price is unknown. Zero is a recorded, valid price. */
export function purchasePriceCents(value:unknown):number|null{
 if(typeof value!=='string'||!/^\d{1,8}(?:\.\d{1,2})?$/.test(value))return null;
 const [whole,fraction='']=value.split('.'),cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 return Number.isSafeInteger(cents)?cents:null;
}
function inRange(value:string,range:AnalyticsFilter){const day=shanghaiDay(value);return !!day&&(!range.from||day>=range.from)&&(!range.to||day<=range.to);}
function knownTotal(rows:AnalyticsPurchaseRow[]){let total=0;for(const row of rows){if(row.knownAmount===null)continue;total+=Math.round(row.knownAmount*100);if(!Number.isSafeInteger(total))throw Error('采购金额汇总超出可精确计算范围');}return total/100;}

/** Pure read model: stable IDs join masters; historical supplier names remain explicit. */
export function buildSystemAnalytics(state:Store,revision:number,sources:AnalyticsSources,filter:AnalyticsFilter,now=new Date()):SystemManagementSnapshot{
 const beerById=new Map(state.beers.map(beer=>[beer.id,beer])),supplierById=new Map(sources.suppliers.map(supplier=>[supplier.id,supplier]));
 const lines:AnalyticsPurchaseRow[]=state.purchases.filter(row=>inRange(row.createdAt,filter)).map(row=>{
  const cents=purchasePriceCents(row.purchasePrice),receivedKegs=row.receiptIds.length;
  const amount=cents===null||!Number.isSafeInteger(cents*row.count)?null:cents*row.count;
  return {id:row.id,orderNumber:row.orderRef?.number||'',beerId:row.beerId,beerName:beerById.get(row.beerId)?.name||'酒款主档缺失',supplierId:row.supplierId,supplierName:supplierById.get(row.supplierId)?.name||'供应商主档缺失',supplierNameSnapshot:row.supplierName,orderedKegs:row.count,receivedKegs,outstandingKegs:row.count-receivedKegs,liters:row.liters,purchasePrice:cents===null?'':row.purchasePrice,knownAmount:amount===null?null:amount/100,paymentStatus:row.paymentStatus,logistics:row.logistics,createdAt:row.createdAt,href:'/orders?purchaseId='+encodeURIComponent(row.id)};
 });
 const submissions:AnalyticsSubmissionRow[]=sources.submissions.filter(row=>inRange(row.createdAt,filter)).map(row=>({...row,supplierName:supplierById.get(row.supplierId)?.name||'供应商主档缺失',submittedAt:row.createdAt,href:'/supplier-submissions?submission='+encodeURIComponent(row.id)})).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 const supplierIds=new Set([...sources.suppliers.map(row=>row.id),...lines.map(row=>row.supplierId),...submissions.map(row=>row.supplierId)]);
 const bySupplier:AnalyticsSupplierRow[]=[...supplierIds].map(supplierId=>{
  const supplier=supplierById.get(supplierId),purchases=lines.filter(row=>row.supplierId===supplierId),submitted=submissions.filter(row=>row.supplierId===supplierId);
  return {supplierId,supplierName:supplier?.name||'供应商主档缺失',status:supplier?.status||'missing',lines:purchases.length,orderedKegs:purchases.reduce((sum,row)=>sum+row.orderedKegs,0),receivedKegs:purchases.reduce((sum,row)=>sum+row.receivedKegs,0),outstandingKegs:purchases.reduce((sum,row)=>sum+row.outstandingKegs,0),knownAmount:knownTotal(purchases),missingPriceLines:purchases.filter(row=>row.knownAmount===null).length,submissions:submitted.length,pendingSubmissions:submitted.filter(row=>row.status==='pending_review').length,beerCount:new Set(purchases.map(row=>row.beerId)).size};
 }).sort((a,b)=>b.outstandingKegs-a.outstandingKegs||a.supplierName.localeCompare(b.supplierName,'zh-CN'));
 const activeSessions=state.sessions.filter(row=>!row.end),taps:AnalyticsTapRow[]=Array.from({length:20},(_,index)=>{
  const tap=index+1,binding=activeSessions.find(row=>row.tap===tap),keg=binding?state.kegs.find(row=>row.id===binding.kegId):null;
  return {tap,sessionId:binding?.id||null,kegId:keg?.id||null,beerId:keg?.beerId||null,beerName:keg?beerById.get(keg.beerId)?.name||'酒款主档缺失':'空闲',paused:binding?.paused===true,slot:binding?.slot||'',firstAt:keg?.firstAt||null};
 });
 const liveKegs=state.kegs.filter(row=>physicalStatuses.has(row.status)).map(row=>({id:row.id,beerId:row.beerId,beerName:beerById.get(row.beerId)?.name||'酒款主档缺失',status:row.status,liters:row.liters,slot:row.slot,expires:row.expires,arrived:row.arrived,firstAt:row.firstAt}));
 const trend=new Map<string,number>();for(const row of submissions){const day=shanghaiDay(row.createdAt);trend.set(day,(trend.get(day)||0)+1);}
 const internal=sources.internalAccounts,accounts=sources.supplierAccounts,enabled=accounts.filter(row=>!row.disabled&&supplierById.get(row.supplierId)?.status==='active').length;
 return {
  generatedAt:now.toISOString(),timezone:'Asia/Shanghai',filter,revision,businessDay:state.businessDay,
  metrics:{beers:state.beers.length,suppliers:sources.suppliers.length,physicalKegs:liveKegs.length,occupiedTaps:activeSessions.length,pausedTaps:activeSessions.filter(row=>row.paused).length,orderedKegs:lines.reduce((sum,row)=>sum+row.orderedKegs,0),receivedKegs:lines.reduce((sum,row)=>sum+row.receivedKegs,0),outstandingKegs:lines.reduce((sum,row)=>sum+row.outstandingKegs,0),knownPurchaseAmount:knownTotal(lines),missingPriceLines:lines.filter(row=>row.knownAmount===null).length,pendingSubmissions:submissions.filter(row=>row.status==='pending_review').length},
  inventory:{byStatus:inventoryStatuses.map(([key,label])=>({key,label,count:state.kegs.filter(row=>row.status===key).length})),taps,liveKegs},
  procurement:{lines,bySupplier},
  submissions:{rows:submissions,byStatus:submissionStatuses.map(([key,label])=>({key,label,count:submissions.filter(row=>row.status===key).length})),trend:[...trend].sort(([a],[b])=>a.localeCompare(b)).map(([day,count])=>({day,count}))},
  accounts:{internal:{total:internal.length,enabled:internal.filter(row=>!row.disabled).length,disabled:internal.filter(row=>row.disabled).length,mustChangePassword:internal.filter(row=>row.mustChangePassword).length,rows:internal},suppliers:{total:accounts.length,enabled,disabled:accounts.filter(row=>row.disabled).length,blockedByMaster:accounts.filter(row=>!row.disabled&&supplierById.get(row.supplierId)?.status!=='active').length,mustChangePassword:accounts.filter(row=>row.mustChangePassword).length,unopened:sources.suppliers.filter(row=>!accounts.some(account=>account.supplierId===row.id)).length}},
  activity:{events:state.events.filter(row=>inRange(row.occurredAt,filter)).length,reports:state.reports.filter(row=>inRange(row.at,filter)).length,stocktakes:state.counts.filter(row=>inRange(row.start,filter)).length},
  notes:['实时库存包括未上枪、在售、部分剩余与异常待处理酒桶；暂停仍占用物理酒头，不估算剩余升数。','日期含首尾，按Asia/Shanghai自然日筛选采购创建、供应商提交及活动记录；实收及欠货为该批采购截至快照的累计进度。库存、酒头、主档与账号始终显示当前快照。','已知采购金额＝已记录每桶单价×订购桶数；缺失或无效单价独立列示，不当作零成本。付款状态不是实际支付流水，金额不代表营业收入、利润或应付账款。','采购实收数取原采购关联的酒桶编号数量，欠货＝订购数−实收数；供应商资料接受不等于采购、付款或入库。','酒款名称和供应商名称显示当前主档；采购、提交另保留当时供应商名称。采购及提交按记录全量汇总，未按名称猜测合并。'],
 };
}
