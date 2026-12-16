import {analyticsFilter,shanghaiDay,type SystemManagementSnapshot} from './system-analytics';
import {analyticsSourceDefinitions,type AnalyticsSource,type AnalyticsFieldDefinition,type AnalyticsRowFilter,type AnalyticsView,type AnalyticsWidget,type AnalyticsAggregation} from './analytics-workspace';

export type AnalyticsCell=string|number|boolean|null;
export type AnalyticsRow=Record<string,AnalyticsCell>;
export type AnalyticsGroupResult={key:string;label:string;value:number|null;count:number};
export type AnalyticsQueryResult={rows:AnalyticsRow[];groups:AnalyticsGroupResult[];metric:number|null;missing:number;total:number};
const missingLabel='未填写';
const labels:Record<string,Record<string,string>>={
 'inventory.status':{ready:'未上枪',active:'在售',partial:'部分剩余',hold:'异常待处理'},
 'suppliers.status':{active:'合作中',inactive:'已停用',missing:'主档缺失'},
 'submissions.status':{pending_review:'待审核',accepted:'已接受',rejected:'已退回',changes_requested:'待补充'},
 'purchases.paymentStatus':{unpaid:'未标记付款',paid:'已标记付款',partial:'部分付款标记'},
 'purchases.logistics':{reserved:'待发货',transit:'运输中',arrived:'已收齐'},
 'accounts.templateId':{owner:'主管理员','legacy-owner':'主管理员',manager:'店长',staff:'员工',readonly:'只读','legacy-admin':'历史管理员','legacy-staff':'历史员工'},
};
function sourceDefinition(source:AnalyticsSource){if(!Object.hasOwn(analyticsSourceDefinitions,source))throw Error('数据源不在允许范围内');return analyticsSourceDefinitions[source];}
function fieldDefinition(source:AnalyticsSource,field:string){const result=sourceDefinition(source).fields.find(item=>item.id===field);if(!result)throw Error('字段不属于该数据源');return result;}
function numeric(value:unknown):number|null{
 if(typeof value==='string'){const text=value.trim();if(!/^-?\d+(?:\.\d+)?$/.test(text))return null;value=Number(text);}
 return typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<=Number.MAX_SAFE_INTEGER?value:null;
}
function moneyCents(value:unknown):number|null{const number=numeric(value);if(number===null)return null;const scaled=number*100,cents=Math.round(scaled);return Number.isSafeInteger(cents)&&Math.abs(scaled-cents)<=1e-6?cents:null;}
function dateDay(value:unknown):string|null{
 if(typeof value!=='string'||!value)return null;
 if(/^\d{4}-\d{2}-\d{2}$/.test(value)){try{analyticsFilter(value,value);return value;}catch{return null;}}
 if(!/^\d{4}-\d{2}-\d{2}T/.test(value)||!Number.isFinite(Date.parse(value)))return null;try{analyticsFilter(value.slice(0,10),value.slice(0,10));return shanghaiDay(value);}catch{return null;}
}
function cell(value:unknown,field:AnalyticsFieldDefinition):AnalyticsCell{
 if(value===null||value===undefined)return null;
 if(field.type==='number')return numeric(value);
 if(field.type==='money'){const cents=moneyCents(value);return cents===null?null:cents/100;}
 if(field.type==='boolean')return typeof value==='boolean'?value:null;
 if(field.type==='date')return dateDay(value)?String(value):null;
 return typeof value==='string'&&value.trim()?value:null;
}
export function formatAnalyticsValue(value:unknown,source:AnalyticsSource,field:string):string{
 const definition=fieldDefinition(source,field),normalized=definition.type==='money'?numeric(value):cell(value,definition);if(normalized===null)return source==='taps'&&field==='tap'?'未设置':missingLabel;
 if(definition.type==='date')return dateDay(normalized)!;
 if(definition.type==='boolean')return normalized?'是':'否';
 if(definition.type==='money')return Number(normalized).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
 if(definition.type==='number')return Number(normalized).toLocaleString('zh-CN',{maximumFractionDigits:8});
 const dictionary=labels[source+'.'+field],key=String(normalized);return dictionary&&Object.hasOwn(dictionary,key)?dictionary[key]:key;
}
function rowsFrom(source:AnalyticsSource,input:readonly unknown[]):AnalyticsRow[]{
 const fields=sourceDefinition(source).fields;
 return input.map(value=>{
  const raw=value as Record<string,unknown>,id=source==='suppliers'?raw.supplierId:source==='taps'&&Number.isSafeInteger(raw.tap)?'tap-'+raw.tap:
   source==='taps'&&raw.tap===null&&typeof raw.sessionId==='string'&&raw.sessionId?'session-'+raw.sessionId:raw.id;
  if(typeof id!=='string'||!id)throw Error('分析数据缺少稳定编号');
  const row:AnalyticsRow=Object.fromEntries(fields.map(field=>[field.id,cell(raw[field.id],field)]));row.id=id;
  if(typeof raw.href==='string'&&raw.href.startsWith('/')&&!raw.href.startsWith('//'))row.href=raw.href;
  return row;
 });
}
/** Detached rows retain stable source IDs and permitted navigation; no records are modified. */
export function getSourceRows(snapshot:SystemManagementSnapshot,source:AnalyticsSource):AnalyticsRow[]{
 const inputs={purchases:snapshot.procurement.lines,suppliers:snapshot.procurement.bySupplier,submissions:snapshot.submissions.rows,inventory:snapshot.inventory.liveKegs,accounts:snapshot.accounts.internal.rows,taps:snapshot.inventory.taps};
 sourceDefinition(source);return rowsFrom(source,inputs[source]);
}
function comparable(value:unknown,field:AnalyticsFieldDefinition):AnalyticsCell{
 const normalized=cell(value,field);return normalized===null?null:field.type==='date'?dateDay(normalized):normalized;
}
/** Conditions are ANDed and checked only against fields in the fixed catalog. */
export function filterRows(rows:readonly AnalyticsRow[],filters:readonly AnalyticsRowFilter[],source:AnalyticsSource):AnalyticsRow[]{
 const conditions=filters.map(filter=>{
  const field=fieldDefinition(source,filter.field);
  if(!['eq','neq','contains','gt','gte','lt','lte','empty','notEmpty'].includes(filter.operator))throw Error('筛选方式不在允许范围内');
  if(filter.operator==='contains'&&field.type!=='text'||['gt','gte','lt','lte'].includes(filter.operator)&&!['number','money','date'].includes(field.type))throw Error('筛选方式不适用于该字段');
  const value=field.type==='text'&&typeof filter.value==='string'?filter.value:field.type==='money'?numeric(filter.value):comparable(filter.value,field);if(!['empty','notEmpty'].includes(filter.operator)&&value===null)throw Error('筛选值无效');
  return {...filter,definition:field,expected:value};
 });
 return rows.filter(row=>conditions.every(filter=>{
  const actual=comparable(row[filter.field],filter.definition);
  if(filter.operator==='empty')return actual===null;if(filter.operator==='notEmpty')return actual!==null;
  if(actual===null)return false;
  const expected=filter.expected!;
  if(filter.operator==='eq')return actual===expected;if(filter.operator==='neq')return actual!==expected;
  if(filter.operator==='contains')return String(actual).normalize('NFKC').toLocaleLowerCase().includes(String(expected).normalize('NFKC').toLocaleLowerCase());
  if(filter.operator==='gt')return actual>expected;if(filter.operator==='gte')return actual>=expected;if(filter.operator==='lt')return actual<expected;return actual<=expected;
 })).map(row=>({...row}));
}
function sum(values:readonly number[],money=false):number{
 const integerOnly=values.every(Number.isInteger);let total=0;for(const value of values){total+=value;if(!Number.isFinite(total)||(money||integerOnly)&&!Number.isSafeInteger(total))throw Error(money?'金额汇总超出可精确计算范围':'数值汇总超出可精确计算范围');}return total;
}
function aggregate(rows:readonly AnalyticsRow[],source:AnalyticsSource,aggregation:AnalyticsAggregation,valueField:string|null):{value:number|null;missing:number}{
 if(aggregation==='count'){if(valueField!==null)throw Error('记录计数不能指定数值字段');return {value:rows.length,missing:0};}
 if(!valueField)throw Error('请选择数值字段');const definition=fieldDefinition(source,valueField);
 if(!definition.aggregations.includes(aggregation)||!['sum','avg','min','max'].includes(aggregation))throw Error('该字段不能执行所选聚合');
 const values=rows.map(row=>definition.type==='money'?moneyCents(row[valueField]):numeric(row[valueField])).filter((value):value is number=>value!==null),missing=rows.length-values.length;
 if(!values.length)return {value:null,missing};
 let value:number;
 if(aggregation==='sum'||aggregation==='avg'){value=sum(values,definition.type==='money');if(aggregation==='avg')value/=values.length;}
 else value=values.reduce((result,item)=>aggregation==='min'?Math.min(result,item):Math.max(result,item),values[0]);
 return {value:definition.type==='money'?value/100:value,missing};
}
function inRange(value:unknown,range:{from:string;to:string}){if(!range.from&&!range.to)return true;const day=dateDay(value);return !!day&&(!range.from||day>=range.from)&&(!range.to||day<=range.to);}
function supplierCohort(snapshot:SystemManagementSnapshot,range:{from:string;to:string}):AnalyticsRow[]{
 const purchases=getSourceRows(snapshot,'purchases').filter(row=>inRange(row.createdAt,range)),submissions=getSourceRows(snapshot,'submissions').filter(row=>inRange(row.submittedAt,range));
 return getSourceRows(snapshot,'suppliers').map(row=>{
  const lines=purchases.filter(item=>item.supplierId===row.supplierId),submitted=submissions.filter(item=>item.supplierId===row.supplierId);
  const amount=aggregate(lines,'purchases','sum','knownAmount');
  const total=(field:string)=>lines.length?aggregate(lines,'purchases','sum',field).value:0;
  return {...row,lines:lines.length,orderedKegs:total('orderedKegs'),receivedKegs:total('receivedKegs'),outstandingKegs:total('outstandingKegs'),knownAmount:lines.length?amount.value:0,missingPriceLines:amount.missing,submissions:submitted.length,pendingSubmissions:submitted.filter(item=>item.status==='pending_review').length,beerCount:new Set(lines.map(item=>item.beerId).filter(Boolean)).size};
 });
}
function compare(left:AnalyticsCell,right:AnalyticsCell,definition:AnalyticsFieldDefinition){
 if(definition.type==='date')return Date.parse(String(left))-Date.parse(String(right));
 if(typeof left==='number'&&typeof right==='number')return left-right;
 if(typeof left==='boolean'&&typeof right==='boolean')return Number(left)-Number(right);
 return String(left).localeCompare(String(right),'zh-CN',{numeric:true});
}
function groupKey(value:AnalyticsCell,definition:AnalyticsFieldDefinition){const normalized=comparable(value,definition);return normalized===null?'empty':definition.type+':'+String(normalized);}
/** Current master names identify their referenced entity; historical text stays a value dimension. */
export function getAnalyticsGroupIdentity(row:AnalyticsRow,source:AnalyticsSource,field:string):string{
 const definition=fieldDefinition(source,field),reference=definition.referenceKey?row[definition.referenceKey]:null;
 return typeof reference==='string'&&reference?`reference:${definition.referenceKey}:${reference}`:groupKey(row[field],definition);
}
type GroupBucket={label:string;rows:AnalyticsRow[];reference:string|null};
function distinguishReferences(buckets:Map<string,GroupBucket>,definition:AnalyticsFieldDefinition){
 if(!definition.referenceKey)return;
 const names=new Map<string,GroupBucket[]>();for(const bucket of buckets.values()){const peers=names.get(bucket.label)||[];peers.push(bucket);names.set(bucket.label,peers);}
 for(const peers of names.values())if(peers.length>1){
  const ids=peers.map(bucket=>bucket.reference).filter((id):id is string=>id!==null),maximum=ids.reduce((maximum,id)=>Math.max(maximum,id.length),6);let length=6;
  while(length<maximum&&new Set(ids.map(id=>id.slice(-length))).size<ids.length)length++;
  for(const bucket of peers){const id=bucket.reference;bucket.label+=id===null?'（未关联主档）':`（编号 ${id.length>length?'…':''}${id.slice(-length)}）`;}
 }
}
/** Dates constrain procurement/submission cohorts; stock, accounts and physical taps stay current. */
export function queryWidget(snapshot:SystemManagementSnapshot,view:AnalyticsView,widget:AnalyticsWidget):AnalyticsQueryResult{
 const source=widget.source,dataset=view.datasets[source],range=analyticsFilter(view.filters.from,view.filters.to);sourceDefinition(source);
 let rows=source==='suppliers'?supplierCohort(snapshot,range):getSourceRows(snapshot,source);
 if(source==='purchases')rows=rows.filter(row=>inRange(row.createdAt,range));if(source==='submissions')rows=rows.filter(row=>inRange(row.submittedAt,range));
 rows=filterRows(rows,[...dataset.filters,...widget.filters],source);
 if(dataset.sort){const sort=dataset.sort,definition=fieldDefinition(source,sort.field);rows.sort((left,right)=>{
  const a=cell(left[sort.field],definition),b=cell(right[sort.field],definition);if(a===null||b===null)return a===b?0:a===null?1:-1;
  return compare(a,b,definition)*(sort.direction==='desc'?-1:1);
 });}
 const result=aggregate(rows,source,widget.aggregation,widget.valueField),groupBy=widget.type==='chart'?widget.groupBy:dataset.groupBy;
 let groups:AnalyticsGroupResult[]=[];
 if(groupBy){
  const definition=fieldDefinition(source,groupBy),buckets=new Map<string,GroupBucket>();
  for(const row of rows){const key=getAnalyticsGroupIdentity(row,source,groupBy),reference=definition.referenceKey?row[definition.referenceKey]:null,bucket=buckets.get(key)||{label:formatAnalyticsValue(row[groupBy],source,groupBy),rows:[],reference:typeof reference==='string'&&reference?reference:null};bucket.rows.push(row);buckets.set(key,bucket);}
  distinguishReferences(buckets,definition);
  if(widget.type==='table')rows=[...buckets.values()].flatMap(bucket=>bucket.rows);
  groups=[...buckets].map(([key,bucket])=>({key,label:bucket.label,value:aggregate(bucket.rows,source,widget.aggregation,widget.valueField).value,count:bucket.rows.length}));
  if(widget.type==='chart'){
   groups.sort((a,b)=>definition.type==='date'?a.label.localeCompare(b.label):a.value===null||b.value===null?a.value===b.value?a.label.localeCompare(b.label,'zh-CN'):a.value===null?1:-1:b.value-a.value||a.label.localeCompare(b.label,'zh-CN'));
   groups=groups.slice(0,20);
  }
 }
 return {rows,groups,metric:result.value,missing:result.missing,total:rows.length};
}
