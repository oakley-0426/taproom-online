import assert from 'node:assert/strict';
import {test} from 'node:test';
import {analyticsSourceDefinitions,analyticsSources,defaultAnalyticsWorkspace,defaultAnalyticsAppearance,storedAnalyticsWorkspace,validateAnalyticsView,validateAnalyticsWorkspace,parseAnalyticsWorkspaceMutation,applyAnalyticsWorkspaceMutation,AnalyticsWorkspaceError} from '../lib/analytics-workspace';

test('a missing workspace yields an independent deterministic eight-widget default',()=>{
 const first=storedAnalyticsWorkspace(undefined),second=defaultAnalyticsWorkspace();assert.deepEqual(first,second);assert.equal(first.version,0);assert.equal(first.updatedAt,null);assert.equal(first.views[0].widgets.length,8);assert.deepEqual(validateAnalyticsWorkspace(first),first);
 first.views[0].widgets.reverse();assert.notDeepEqual(first,second);assert.equal(second.views[0].widgets[0].id,'widget-stock');
 assert.deepEqual(Object.keys(analyticsSourceDefinitions),analyticsSources);assert.equal(analyticsSourceDefinitions.purchases.fields.find(field=>field.id==='purchasePrice')?.type,'text');assert.equal(analyticsSourceDefinitions.purchases.fields.find(field=>field.id==='knownAmount')?.type,'money');
});
test('named views save widget order, copy independently, rename, set default and delete by stable ID',()=>{
 let workspace=defaultAnalyticsWorkspace();const original=structuredClone(workspace),view=structuredClone(workspace.views[0]);view.id='view-second';view.name='采购分析';view.widgets.reverse();view.widgets[0].width='wide';view.widgets[0].height=5;
 workspace=applyAnalyticsWorkspaceMutation(workspace,parseAnalyticsWorkspaceMutation({action:'create',version:0,view}),new Date('2026-10-29T00:00:00Z')).workspace;assert.equal(workspace.version,1);assert.equal(workspace.views[1].widgets[0].id,'widget-taps');assert.deepEqual(original,defaultAnalyticsWorkspace());
 workspace=applyAnalyticsWorkspaceMutation(workspace,{action:'duplicate',version:1,viewId:view.id,newId:'view-copy',name:'采购副本'}).workspace;
 const changed=structuredClone(workspace.views[2]);changed.widgets[0].title='副本独立标题';workspace=applyAnalyticsWorkspaceMutation(workspace,{action:'save',version:2,view:changed}).workspace;assert.notEqual(workspace.views[1].widgets[0].title,'副本独立标题');
 workspace=applyAnalyticsWorkspaceMutation(workspace,{action:'rename',version:3,viewId:'view-copy',name:'独立分析'}).workspace;workspace=applyAnalyticsWorkspaceMutation(workspace,{action:'set-default',version:4,viewId:'view-copy'}).workspace;assert.equal(workspace.defaultViewId,'view-copy');
 workspace=applyAnalyticsWorkspaceMutation(workspace,{action:'delete',version:5,viewId:'view-copy'}).workspace;assert.equal(workspace.defaultViewId,'view-default');assert.equal(workspace.views.length,2);assert.equal(workspace.version,6);
});
test('version, identity and final-view constraints prevent destructive overwrite',()=>{
 const workspace=defaultAnalyticsWorkspace();assert.throws(()=>applyAnalyticsWorkspaceMutation(workspace,{action:'rename',version:9,viewId:'view-default',name:'新名称'}),(error:unknown)=>error instanceof AnalyticsWorkspaceError&&error.status===409);
 assert.throws(()=>applyAnalyticsWorkspaceMutation(workspace,{action:'delete',version:0,viewId:'view-default'}),/至少保留/);
 assert.throws(()=>applyAnalyticsWorkspaceMutation(workspace,{action:'duplicate',version:0,viewId:'view-default',newId:'view-default',name:'副本'}),/编号已存在/);
 assert.throws(()=>applyAnalyticsWorkspaceMutation(workspace,{action:'duplicate',version:0,viewId:'view-default',newId:'new-id',name:'门店总览'}),/名称不能重复/);
 assert.throws(()=>applyAnalyticsWorkspaceMutation(workspace,{action:'save',version:0,view:{...workspace.views[0],id:'missing'}}),/不存在/);
});
test('only permitted sources, columns, typed filters, layout sizes and aggregate fields are accepted',()=>{
 const fixture=()=>structuredClone(defaultAnalyticsWorkspace().views[0]);
 const rejected=(change:(view:any)=>void)=>{const view=fixture();change(view);assert.throws(()=>validateAnalyticsView(view));};
 rejected(view=>view.widgets[0].source='users');rejected(view=>view.widgets[0].formula='process.env.SECRET');rejected(view=>view.datasets.purchases.visibleColumns.push('passwordHash'));rejected(view=>view.datasets.purchases.sort={field:'__proto__',direction:'asc'});
 rejected(view=>view.widgets[0].aggregation='sum');rejected(view=>{view.widgets[0].aggregation='sum';view.widgets[0].valueField='beerName';});rejected(view=>view.widgets[0].height=1);rejected(view=>view.widgets[0].width='1000px');rejected(view=>view.widgets[4].groupBy=null);rejected(view=>view.widgets[7].source='accounts');
 rejected(view=>view.widgets[0].filters=[{field:'liters',operator:'eq',value:'20'}]);rejected(view=>view.widgets[0].filters=[{field:'liters',operator:'gt',value:Infinity}]);rejected(view=>view.datasets.accounts.filters=[{field:'disabled',operator:'eq',value:'false'}]);rejected(view=>view.datasets.accounts.filters=[{field:'disabled',operator:'contains',value:false}]);rejected(view=>view.datasets.submissions.filters=[{field:'submittedAt',operator:'gte',value:'2026-02-30'}]);
 rejected(view=>view.widgets[0].filters=[{field:'status',operator:'empty',value:'ignored'}]);rejected(view=>view.widgets[0].filters=Array.from({length:9},()=>({field:'status',operator:'eq',value:'active'})));rejected(view=>view.widgets.push(view.widgets[0]));rejected(view=>view.filters={from:'2026-10-30',to:'2026-10-29'});
 const accepted=fixture();accepted.widgets[0].filters=[{field:'status',operator:'eq',value:'active'}];accepted.datasets.inventory.filters=[{field:'liters',operator:'gte',value:20}];assert.deepEqual(validateAnalyticsView(accepted),accepted);
});
test('unsupported persisted schemas and malformed saved layouts never become an empty default',()=>{
 for(const input of [null,{}, {...defaultAnalyticsWorkspace(),schemaVersion:2},{...defaultAnalyticsWorkspace(),views:[]}])assert.throws(()=>storedAnalyticsWorkspace(input),(error:unknown)=>error instanceof AnalyticsWorkspaceError&&error.status===409);
 assert.throws(()=>parseAnalyticsWorkspaceMutation({action:'save',version:0,view:defaultAnalyticsWorkspace().views[0],userId:'another-owner'}));
 assert.throws(()=>parseAnalyticsWorkspaceMutation({action:'rename',version:-1,viewId:'view-default',name:'测试'}));assert.throws(()=>parseAnalyticsWorkspaceMutation({action:'rename',version:0,viewId:'view-default',name:'测试',sql:'DROP TABLE users'}));
});


test('column charts are explicitly supported without changing schema or legacy horizontal bars',()=>{
 const workspace=defaultAnalyticsWorkspace(),original=structuredClone(workspace);workspace.views[0].widgets[4].chartType='column';
 assert.equal(validateAnalyticsWorkspace(workspace).views[0].widgets[4].chartType,'column');assert.equal(workspace.schemaVersion,1);assert.equal(validateAnalyticsWorkspace(original).views[0].widgets[4].chartType,'bar');
 for(const chartType of ['area','eval','__proto__','']){const invalid=structuredClone(workspace) as any;invalid.views[0].widgets[4].chartType=chartType;assert.throws(()=>validateAnalyticsWorkspace(invalid),/图表类型/);}
});


test('optional appearance keeps old layouts unchanged and supports typed themes and a true pie chart',()=>{
 const legacy=defaultAnalyticsWorkspace(),validatedLegacy=validateAnalyticsWorkspace(legacy);assert.deepEqual(validatedLegacy,legacy);assert(!Object.hasOwn(validatedLegacy.views[0].widgets[4],'appearance'));
 assert.deepEqual(defaultAnalyticsAppearance(),{showTitle:true,showLegend:true,showLabels:true,palette:'brand'});const defaults=defaultAnalyticsAppearance();defaults.showTitle=false;assert.equal(defaultAnalyticsAppearance().showTitle,true);
 for(const palette of ['brand','blue','vivid'] as const){const workspace=structuredClone(legacy);workspace.views[0].widgets[4].appearance={showTitle:false,showLegend:false,showLabels:false,palette};workspace.views[0].widgets[4].chartType='pie';const normalized=validateAnalyticsWorkspace(workspace);assert.deepEqual(normalized,workspace);assert.equal(normalized.schemaVersion,1);assert.equal(normalized.views[0].widgets[4].chartType,'pie');assert.equal(normalized.views[0].widgets[5].chartType,'donut');}
});

test('appearance rejects executable styling, unknown keys, partial settings and untyped flags',()=>{
 const valid=defaultAnalyticsAppearance(),bad:unknown[]=[null,[],{}, {...valid,palette:'url(https://untrusted.example/theme.css)'},{...valid,palette:'custom'},{...valid,showTitle:'false'},{...valid,showLegend:0},{...valid,showLabels:null},{...valid,css:'background:url(https://untrusted.example/a)'},{...valid,color:'#f00'},{showTitle:true,showLegend:true,palette:'brand'}];
 for(const appearance of bad){const workspace=defaultAnalyticsWorkspace() as any;workspace.views[0].widgets[4].appearance=appearance;assert.throws(()=>validateAnalyticsWorkspace(workspace));}
 const damaged=defaultAnalyticsWorkspace() as any;damaged.views[0].widgets[4].appearance={...valid,palette:'custom'};assert.throws(()=>storedAnalyticsWorkspace(damaged),(error:unknown)=>error instanceof AnalyticsWorkspaceError&&error.status===409);
});
