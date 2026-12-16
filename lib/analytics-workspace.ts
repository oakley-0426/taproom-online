import {analyticsFilter} from './system-analytics';

export const analyticsSources=['purchases','suppliers','submissions','inventory','accounts','taps'] as const;
export type AnalyticsSource=typeof analyticsSources[number];
export const analyticsAggregations=['count','sum','avg','min','max'] as const;
export type AnalyticsAggregation=typeof analyticsAggregations[number];
export type AnalyticsFieldType='text'|'number'|'money'|'date'|'boolean';
export type AnalyticsFieldDefinition={id:string;label:string;type:AnalyticsFieldType;aggregations:readonly AnalyticsAggregation[];referenceKey?:string};
export type AnalyticsSourceDefinition={id:AnalyticsSource;label:string;fields:readonly AnalyticsFieldDefinition[]};
export type AnalyticsFilterOperator='eq'|'neq'|'contains'|'gt'|'gte'|'lt'|'lte'|'empty'|'notEmpty';
export type AnalyticsRowFilter={field:string;operator:AnalyticsFilterOperator;value:string|number|boolean|null};
export type AnalyticsDatasetView={visibleColumns:string[];sort:null|{field:string;direction:'asc'|'desc'};groupBy:string|null;filters:AnalyticsRowFilter[]};
export type AnalyticsWidgetAppearance={showTitle:boolean;showLegend:boolean;showLabels:boolean;palette:'brand'|'blue'|'vivid'};
export function defaultAnalyticsAppearance():AnalyticsWidgetAppearance{return {showTitle:true,showLegend:true,showLabels:true,palette:'brand'};}
export type AnalyticsWidget={id:string;type:'metric'|'chart'|'table'|'taps';title:string;source:AnalyticsSource;aggregation:AnalyticsAggregation;valueField:string|null;groupBy:string|null;chartType:'column'|'bar'|'line'|'pie'|'donut';width:'small'|'medium'|'wide'|'full';height:number;filters:AnalyticsRowFilter[];appearance?:AnalyticsWidgetAppearance};
export type AnalyticsView={id:string;name:string;filters:{from:string;to:string};widgets:AnalyticsWidget[];datasets:Record<AnalyticsSource,AnalyticsDatasetView>};
export type AnalyticsWorkspace={schemaVersion:1;version:number;defaultViewId:string;updatedAt:string|null;views:AnalyticsView[]};
export type AnalyticsWorkspaceMutation=
 |{action:'save'|'create';version:number;view:AnalyticsView}
 |{action:'duplicate';version:number;viewId:string;newId:string;name:string}
 |{action:'rename';version:number;viewId:string;name:string}
 |{action:'delete'|'set-default';version:number;viewId:string};
export class AnalyticsWorkspaceError extends Error{constructor(message:string,public status=400){super(message);this.name='AnalyticsWorkspaceError';}}
const numeric:readonly AnalyticsAggregation[]=['count','sum','avg','min','max'],countOnly:readonly AnalyticsAggregation[]=['count'];
const f=(id:string,label:string,type:AnalyticsFieldType='text',referenceKey?:string):AnalyticsFieldDefinition=>({id,label,type,aggregations:type==='number'||type==='money'?numeric:countOnly,...(referenceKey?{referenceKey}:{})});
export const analyticsSourceDefinitions:Record<AnalyticsSource,AnalyticsSourceDefinition>={
 purchases:{id:'purchases',label:'采购明细',fields:[f('id','采购编号'),f('orderNumber','订购单号'),f('beerId','酒款编号'),f('beerName','酒款','text','beerId'),f('supplierId','供应商编号'),f('supplierName','供应商（当前）','text','supplierId'),f('supplierNameSnapshot','当时供应商名称'),f('orderedKegs','订购桶数','number'),f('receivedKegs','已收桶数','number'),f('outstandingKegs','欠货桶数','number'),f('liters','每桶规格 L','number'),f('purchasePrice','实付价（元/桶）'),f('knownAmount','已知采购金额','money'),f('paymentStatus','付款标记'),f('logistics','物流状态'),f('createdAt','采购登记时间','date')]},
 suppliers:{id:'suppliers',label:'供应商联动',fields:[f('supplierId','供应商编号'),f('supplierName','供应商','text','supplierId'),f('status','合作状态'),f('lines','采购明细数','number'),f('orderedKegs','订购桶数','number'),f('receivedKegs','已收桶数','number'),f('outstandingKegs','欠货桶数','number'),f('knownAmount','已知采购金额','money'),f('missingPriceLines','缺价明细数','number'),f('submissions','提交数','number'),f('pendingSubmissions','待审核数','number'),f('beerCount','涉及采购酒款数','number')]},
 submissions:{id:'submissions',label:'供应商提交',fields:[f('id','记录编号'),f('supplierId','供应商编号'),f('supplierName','供应商（当前）','text','supplierId'),f('supplierNameSnapshot','提交时供应商名称'),f('status','审核状态'),f('submittedAt','提交时间','date'),f('version','来源版本','number'),f('itemCount','酒款数','number'),f('documentCount','原单数','number')]},
 inventory:{id:'inventory',label:'当前实物库存',fields:[f('id','酒桶编号'),f('beerId','酒款编号'),f('beerName','酒款','text','beerId'),f('status','库存状态'),f('liters','标称规格 L','number'),f('slot','销售位'),f('expires','到期日期','date'),f('arrived','到货日期','date'),f('firstAt','首次上枪时间','date')]},
 accounts:{id:'accounts',label:'内部账号',fields:[f('id','账号编号'),f('name','姓名','text','id'),f('username','登录名'),f('templateId','岗位'),f('disabled','已停用','boolean'),f('mustChangePassword','待改密','boolean'),f('lastLoginAt','最近登录','date')]},
 taps:{id:'taps',label:'20个物理酒头',fields:[f('tap','酒头编号','number'),f('sessionId','绑定编号'),f('kegId','酒桶编号'),f('beerId','酒款编号'),f('beerName','酒款','text','beerId'),f('paused','暂停','boolean'),f('slot','销售位'),f('firstAt','首次上枪时间','date')]},
};

const defaultColumns:Record<AnalyticsSource,string[]>={
 purchases:['orderNumber','beerName','supplierName','orderedKegs','receivedKegs','outstandingKegs','purchasePrice','knownAmount','logistics','paymentStatus','createdAt'],
 suppliers:['supplierName','status','orderedKegs','receivedKegs','outstandingKegs','knownAmount','missingPriceLines','submissions','pendingSubmissions'],
 submissions:['supplierName','submittedAt','status','itemCount','documentCount'],
 inventory:['id','beerName','status','liters','slot','arrived','expires','firstAt'],
 accounts:['name','username','templateId','disabled','mustChangePassword','lastLoginAt'],
 taps:['tap','beerName','kegId','slot','paused','firstAt'],
};
export function defaultAnalyticsDataset(source:AnalyticsSource):AnalyticsDatasetView{return {visibleColumns:[...defaultColumns[source]],sort:null,groupBy:null,filters:[]};}
export function defaultAnalyticsWorkspace():AnalyticsWorkspace{
 const widget=(id:string,title:string,type:AnalyticsWidget['type'],source:AnalyticsSource,overrides:Partial<AnalyticsWidget>={}):AnalyticsWidget=>({id,title,type,source,aggregation:'count',valueField:null,groupBy:null,chartType:'bar',width:'medium',height:3,filters:[],...overrides});
 return {schemaVersion:1,version:0,defaultViewId:'view-default',updatedAt:null,views:[{id:'view-default',name:'门店总览',filters:{from:'',to:''},datasets:Object.fromEntries(analyticsSources.map(source=>[source,defaultAnalyticsDataset(source)])) as Record<AnalyticsSource,AnalyticsDatasetView>,widgets:[
  widget('widget-stock','当前实物库存','metric','inventory',{width:'small',height:2}),
  widget('widget-outstanding','待收货桶数','metric','purchases',{width:'small',height:2,aggregation:'sum',valueField:'outstandingKegs'}),
  widget('widget-pending','供应商资料待审核','metric','submissions',{width:'small',height:2,filters:[{field:'status',operator:'eq',value:'pending_review'}]}),
  widget('widget-occupied','占用酒头','metric','taps',{width:'small',height:2,filters:[{field:'kegId',operator:'notEmpty',value:null}]}),
  widget('widget-stock-status','实物库存状态','chart','inventory',{groupBy:'status'}),
  widget('widget-submission-status','供应商提交进度','chart','submissions',{groupBy:'status',chartType:'donut'}),
  widget('widget-purchases','采购明细','table','purchases',{width:'full',height:4}),
  widget('widget-taps','20个物理酒头','taps','taps',{width:'full',height:3}),
 ]}]};
}

export const analyticsWorkspaceLimits=Object.freeze({views:12,widgets:24,datasetFilters:16,widgetFilters:8,requestBytes:192*1024,workspaceBytes:512*1024,replayEntries:20});
function fail(message:string,status=400):never{throw new AnalyticsWorkspaceError(message,status);}
function record(value:unknown,keys:readonly string[],required=keys):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value))||Object.keys(value).some(key=>!keys.includes(key))||required.some(key=>!Object.hasOwn(value,key)))fail('看板配置字段不正确');return value as Record<string,unknown>;
}
function text(value:unknown,label:string,max:number){if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f\u007f]/.test(value))fail(label+'格式不正确');return value.trim();}
function identifier(value:unknown){if(typeof value!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(value))fail('视图或组件编号不正确');return value;}
function sourceName(value:unknown):AnalyticsSource{if(typeof value!=='string'||!analyticsSources.includes(value as AnalyticsSource))fail('数据源不在允许范围内');return value as AnalyticsSource;}
function choice<T extends string>(value:unknown,allowed:readonly T[],label:string):T{if(typeof value!=='string'||!allowed.includes(value as T))fail(label+'不在允许范围内');return value as T;}
function integer(value:unknown,label:string,min:number,max=Number.MAX_SAFE_INTEGER){if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)fail(label+'不正确');return value;}
function field(source:AnalyticsSource,value:unknown):AnalyticsFieldDefinition{const found=typeof value==='string'?analyticsSourceDefinitions[source].fields.find(item=>item.id===value):undefined;if(!found)fail('所选字段不属于该数据源');return found;}
function nullableField(source:AnalyticsSource,value:unknown){return value===null?null:field(source,value).id;}
function dateValue(value:string){if(/^\d{4}-\d{2}-\d{2}$/.test(value)){try{analyticsFilter(value,value);return true;}catch{return false;}}return /^\d{4}-\d{2}-\d{2}T/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;}
function filters(source:AnalyticsSource,value:unknown,maximum:number):AnalyticsRowFilter[]{
 if(!Array.isArray(value)||value.length>maximum)fail('筛选条件数量超出限制');return value.map(input=>{
  const row=record(input,['field','operator','value']),definition=field(source,row.field),operator=choice(row.operator,['eq','neq','contains','gt','gte','lt','lte','empty','notEmpty'] as const,'筛选方式'),value=row.value;
  if(operator==='empty'||operator==='notEmpty'){if(value!==null)fail('空值筛选不能携带额外数值');return {field:definition.id,operator,value:null};}
  if(operator==='contains'&&definition.type!=='text'||['gt','gte','lt','lte'].includes(operator)&&!['number','money','date'].includes(definition.type))fail('筛选方式不适用于该字段');
  if(['number','money'].includes(definition.type)){if(typeof value!=='number'||!Number.isFinite(value)||Math.abs(value)>Number.MAX_SAFE_INTEGER)fail('数值筛选须填写有限数值');}
  else if(definition.type==='boolean'){if(typeof value!=='boolean')fail('状态筛选须选择是或否');}
  else if(typeof value!=='string'||value.length>500||/[\u0000-\u001f\u007f]/.test(value)||definition.type==='date'&&!dateValue(value))fail('文字或日期筛选值不正确');
  return {field:definition.id,operator,value:value as string|number|boolean};
 });
}
export function validateAnalyticsDataset(source:AnalyticsSource,input:unknown):AnalyticsDatasetView{
 const row=record(input,['visibleColumns','sort','groupBy','filters']);if(!Array.isArray(row.visibleColumns)||row.visibleColumns.length<1||row.visibleColumns.length>analyticsSourceDefinitions[source].fields.length)fail('请至少选择一个允许显示的字段');
 const visibleColumns=row.visibleColumns.map(value=>field(source,value).id);if(new Set(visibleColumns).size!==visibleColumns.length)fail('显示字段不能重复');
 const sort=row.sort===null?null:(()=>{const value=record(row.sort,['field','direction']);return {field:field(source,value.field).id,direction:choice(value.direction,['asc','desc'] as const,'排序方向')};})();
 return {visibleColumns,sort,groupBy:nullableField(source,row.groupBy),filters:filters(source,row.filters,analyticsWorkspaceLimits.datasetFilters)};
}
function appearance(input:unknown):AnalyticsWidgetAppearance{
 const row=record(input,['showTitle','showLegend','showLabels','palette']);
 if(['showTitle','showLegend','showLabels'].some(key=>typeof row[key]!=='boolean'))fail('图表显示选项须为是或否');
 return {showTitle:row.showTitle as boolean,showLegend:row.showLegend as boolean,showLabels:row.showLabels as boolean,palette:choice(row.palette,['brand','blue','vivid'] as const,'图表主题')};
}
export function validateAnalyticsWidget(input:unknown):AnalyticsWidget{
 const keys=['id','type','title','source','aggregation','valueField','groupBy','chartType','width','height','filters'] as const;
 const row=record(input,[...keys,'appearance'],keys),source=sourceName(row.source),type=choice(row.type,['metric','chart','table','taps'] as const,'组件类型'),aggregation=choice(row.aggregation,analyticsAggregations,'聚合方式'),valueField=nullableField(source,row.valueField),groupBy=nullableField(source,row.groupBy);
 if(aggregation==='count'&&valueField!==null||aggregation!=='count'&&(valueField===null||!field(source,valueField).aggregations.includes(aggregation)))fail('该字段不能执行所选聚合');
 if(type==='chart'&&groupBy===null)fail('图表需要选择分组字段');
 if(type==='taps'&&(source!=='taps'||aggregation!=='count'||valueField!==null||groupBy!==null))fail('酒头组件只能读取物理酒头数据');
 return {id:identifier(row.id),type,title:text(row.title,'组件标题',120),source,aggregation,valueField,groupBy,chartType:choice(row.chartType,['column','bar','line','pie','donut'] as const,'图表类型'),width:choice(row.width,['small','medium','wide','full'] as const,'组件宽度'),height:integer(row.height,'组件高度',2,6),filters:filters(source,row.filters,analyticsWorkspaceLimits.widgetFilters),...(row.appearance===undefined?{}:{appearance:appearance(row.appearance)})};
}
export function validateAnalyticsView(input:unknown):AnalyticsView{
 const row=record(input,['id','name','filters','widgets','datasets']),range=record(row.filters,['from','to']);if(typeof range.from!=='string'||typeof range.to!=='string')fail('看板日期筛选不正确');let dateRange;try{dateRange=analyticsFilter(range.from,range.to);}catch(error){fail((error as Error).message);}
 if(!Array.isArray(row.widgets)||row.widgets.length>analyticsWorkspaceLimits.widgets)fail('每个视图最多24个组件');const widgets=row.widgets.map(validateAnalyticsWidget);if(new Set(widgets.map(widget=>widget.id)).size!==widgets.length)fail('组件编号不能重复');
 const datasets=record(row.datasets,analyticsSources),normalized=Object.fromEntries(analyticsSources.map(source=>[source,validateAnalyticsDataset(source,datasets[source])])) as Record<AnalyticsSource,AnalyticsDatasetView>;
 return {id:identifier(row.id),name:text(row.name,'视图名称',60),filters:dateRange!,widgets,datasets:normalized};
}
export function validateAnalyticsWorkspace(input:unknown):AnalyticsWorkspace{
 const row=record(input,['schemaVersion','version','defaultViewId','updatedAt','views']);if(row.schemaVersion!==1)fail('看板配置版本暂不支持');const version=integer(row.version,'看板版本',0),defaultViewId=identifier(row.defaultViewId);
 if(row.updatedAt!==null&&(typeof row.updatedAt!=='string'||!Number.isFinite(Date.parse(row.updatedAt))||new Date(row.updatedAt).toISOString()!==row.updatedAt))fail('看板更新时间不正确');
 if(!Array.isArray(row.views)||row.views.length<1||row.views.length>analyticsWorkspaceLimits.views)fail('须保留1至12个视图');const views=row.views.map(validateAnalyticsView);
 if(new Set(views.map(view=>view.id)).size!==views.length||new Set(views.map(view=>view.name.normalize('NFKC').toLocaleLowerCase())).size!==views.length)fail('视图编号或名称不能重复');if(!views.some(view=>view.id===defaultViewId))fail('默认视图不存在');
 const workspace:AnalyticsWorkspace={schemaVersion:1,version,defaultViewId,updatedAt:row.updatedAt as string|null,views};if(new TextEncoder().encode(JSON.stringify(workspace)).length>analyticsWorkspaceLimits.workspaceBytes)fail('看板配置总大小超出限制');return workspace;
}
/** Missing is a deterministic read-only default; a damaged saved layout is an explicit conflict. */
export function storedAnalyticsWorkspace(input:unknown):AnalyticsWorkspace{if(input===undefined)return defaultAnalyticsWorkspace();try{return validateAnalyticsWorkspace(input);}catch{throw new AnalyticsWorkspaceError('已保存的看板配置无法完整读取，请保留现有资料并联系管理员核对',409);}}
export function parseAnalyticsWorkspaceMutation(input:unknown):AnalyticsWorkspaceMutation{
 const row=record(input,['action','version','view','viewId','newId','name'],['action','version']),action=choice(row.action,['save','create','duplicate','rename','delete','set-default'] as const,'看板操作'),version=integer(row.version,'看板版本',0);
 if(action==='save'||action==='create'){record(row,['action','version','view']);return {action,version,view:validateAnalyticsView(row.view)};}
 if(action==='duplicate'){record(row,['action','version','viewId','newId','name']);return {action,version,viewId:identifier(row.viewId),newId:identifier(row.newId),name:text(row.name,'视图名称',60)};}
 if(action==='rename'){record(row,['action','version','viewId','name']);return {action,version,viewId:identifier(row.viewId),name:text(row.name,'视图名称',60)};}
 record(row,['action','version','viewId']);return {action,version,viewId:identifier(row.viewId)};
}
export function applyAnalyticsWorkspaceMutation(current:AnalyticsWorkspace,mutation:AnalyticsWorkspaceMutation,now=new Date()):{workspace:AnalyticsWorkspace;viewId:string}{
 if(current.version!==mutation.version)fail('看板已在其他页面更新，请重新读取并核对后保存',409);
 const next=structuredClone(current),id='view' in mutation?mutation.view.id:mutation.viewId,index=next.views.findIndex(view=>view.id===id);
 if(mutation.action==='create'){if(index!==-1)fail('视图编号已存在',409);next.views.push(structuredClone(mutation.view));}
 else if(index===-1)fail('视图已不存在，请重新读取',409);
 else if(mutation.action==='save')next.views[index]=structuredClone(mutation.view);
 else if(mutation.action==='duplicate'){if(next.views.some(view=>view.id===mutation.newId))fail('副本编号已存在',409);next.views.push({...structuredClone(next.views[index]),id:mutation.newId,name:mutation.name});}
 else if(mutation.action==='rename')next.views[index].name=mutation.name;
 else if(mutation.action==='set-default')next.defaultViewId=id;
 else if(mutation.action==='delete'){if(next.views.length===1)fail('至少保留一个视图');next.views.splice(index,1);if(next.defaultViewId===id)next.defaultViewId=next.views[0].id;}
 next.version=integer(current.version+1,'看板版本',1);next.updatedAt=now.toISOString();return {workspace:validateAnalyticsWorkspace(next),viewId:mutation.action==='duplicate'?mutation.newId:id};
}
