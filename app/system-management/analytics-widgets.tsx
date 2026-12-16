'use client';

import {Fragment,memo,useDeferredValue,useMemo,useState} from 'react';
import {Database} from 'lucide-react';
import type {SystemManagementSnapshot} from '@/lib/system-analytics';
import {analyticsSourceDefinitions,defaultAnalyticsAppearance,type AnalyticsView,type AnalyticsWidget} from '@/lib/analytics-workspace';
import {formatAnalyticsValue,getAnalyticsGroupIdentity,queryWidget,type AnalyticsQueryResult,type AnalyticsRow} from '@/lib/analytics-view-engine';

export const analyticsWidgetPalettes={
 brand:['#60836b','#b18b51','#8699a7','#b68a81','#929471','#7e7496','#5f8e90','#bd9b65'],
 blue:['#3370ff','#6c96f0','#91b4f8','#4f76bf','#aac7f5','#5c8ccc','#7e9ed7','#c2d6f8'],
 vivid:['#557be3','#63b5a2','#edb36e','#a987d4','#dd8998','#74a9cf','#b5c16c','#c99a79'],
} as const;
function Placeholder({children}:{children:React.ReactNode}){return <div className="av-empty">{children}</div>;}
function RecordLink({source,row,children,editing}:{source:AnalyticsWidget['source'];row:AnalyticsRow;children:React.ReactNode;editing:boolean}){
 const id=String(row.id||'');
 const href=source==='purchases'?'/orders?purchaseId='+encodeURIComponent(id):source==='submissions'?'/supplier-submissions?submission='+encodeURIComponent(id):source==='accounts'?'/system-management?tab=internal':source==='inventory'?'/?view=stock':source==='suppliers'?'/?view=suppliers':'/?view=taps';
 return editing?<>{children}</>:<a href={href}>{children}</a>;
}
function DataTable({result,view,widget,editing}:{result:AnalyticsQueryResult;view:AnalyticsView;widget:AnalyticsWidget;editing:boolean}){
 const [search,setSearch]=useState(''),[page,setPage]=useState(1),deferred=useDeferredValue(search),dataset=view.datasets[widget.source];
 const fields=dataset.visibleColumns.map(id=>analyticsSourceDefinitions[widget.source].fields.find(field=>field.id===id)).filter(field=>!!field);
 const rows=useMemo(()=>!deferred.trim()?result.rows:result.rows.filter(row=>fields.some(field=>formatAnalyticsValue(row[field.id]??null,widget.source,field.id).toLocaleLowerCase().includes(deferred.trim().toLocaleLowerCase()))),[result.rows,deferred,dataset.visibleColumns,widget.source]);
 const pages=Math.max(1,Math.ceil(rows.length/30)),current=Math.min(page,pages),visible=rows.slice((current-1)*30,current*30),groupField=dataset.groupBy;
 return <div className="av-table-widget"><div className="av-table-search"><input aria-label={widget.title+'搜索'} value={search} onChange={event=>{setSearch(event.target.value);setPage(1);}} placeholder="在当前表格中查找…"/><span>{rows.length} 条{deferred!==search?' · 筛选中…':''}</span></div>
  {rows.length?<div className="av-table-scroll" role="region" aria-label={widget.title+'数据表格'} tabIndex={0}><table className="analytics-table"><thead><tr>{fields.map(field=><th key={field.id} scope="col">{field.label}</th>)}</tr></thead><tbody>{visible.map((row,index)=>{
   const groupKey=groupField?getAnalyticsGroupIdentity(row,widget.source,groupField):null,group=groupField?result.groups.find(item=>item.key===groupKey)?.label||formatAnalyticsValue(row[groupField]??null,widget.source,groupField):null,previous=index?visible[index-1]:null,newGroup=groupField&&(!previous||getAnalyticsGroupIdentity(previous,widget.source,groupField)!==groupKey);
   return <Fragment key={String(row.id||row.supplierId||row.tap||index)}>{newGroup&&<tr className="av-group-row"><td colSpan={fields.length}>{analyticsSourceDefinitions[widget.source].fields.find(field=>field.id===groupField)?.label} · {group}</td></tr>}<tr>{fields.map((field,column)=><td key={field.id} className={field.type==='money'||field.type==='number'?'numeric':undefined}>{column===0?<RecordLink source={widget.source} row={row} editing={editing}>{formatAnalyticsValue(row[field.id]??null,widget.source,field.id)}</RecordLink>:formatAnalyticsValue(row[field.id]??null,widget.source,field.id)}</td>)}</tr></Fragment>;
  })}</tbody></table></div>:<Placeholder>{search?'没有符合搜索条件的记录':'当前条件下暂无记录'}</Placeholder>}
  <div className="av-table-pagination"><span>{groupField?'已按字段分组 · ':''}横向滚动查看更多字段</span><button type="button" disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><span>{current} / {pages}</span><button type="button" disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></div>
 </div>;
}
function Chart({result,widget}:{result:AnalyticsQueryResult;widget:AnalyticsWidget}){
 const [highlight,setHighlight]=useState<string|null>(null),groups=result.groups,maximum=Math.max(1,...groups.map(group=>Math.abs(group.value??0))),sum=groups.reduce((total,group)=>total+(group.value??0),0);
 const appearance={...defaultAnalyticsAppearance(),...widget.appearance},colors=analyticsWidgetPalettes[appearance.palette];
 if(!groups.length)return <Placeholder>当前条件下暂无可绘制的数据</Placeholder>;
 if(groups.every(group=>group.value===null))return <Placeholder>所选数值字段暂无已记录的值</Placeholder>;
 const valueLabel=(value:number|null)=>value===null?'未记录':new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(value);
 if(widget.chartType==='donut'||widget.chartType==='pie'){
  if(groups.some(group=>(group.value??0)<0))return <Placeholder>饼图与环形图需要非负数值，请切换条形图或柱状图</Placeholder>;
  if(sum===0)return <Placeholder>当前数值合计为 0，暂无可绘制的比例</Placeholder>;
  let offset=0;const gradient=groups.map((group,index)=>{const start=offset;offset+=(group.value??0)/sum*100;return `${colors[index%colors.length]} ${start}% ${offset}%`;}).join(',');
  let angle=-Math.PI/2;
  const sectors=groups.map((group,index)=>{const portion=(group.value??0)/sum,start=angle;angle+=portion*Math.PI*2;const end=angle,mid=(start+end)/2;return {group,index,portion,path:`M100 100 L${100+88*Math.cos(start)} ${100+88*Math.sin(start)} A88 88 0 ${portion>.5?1:0} 1 ${100+88*Math.cos(end)} ${100+88*Math.sin(end)} Z`,labelX:100+58*Math.cos(mid),labelY:100+58*Math.sin(mid)};});
  return <div className={'av-donut-layout appearance-round-layout'+(!appearance.showLegend?' appearance-no-legend':'')}>
   {widget.chartType==='pie'?<svg className="appearance-solid-pie" viewBox="0 0 200 200" role="img" aria-label={groups.map(group=>group.label+' '+valueLabel(group.value)).join('；')}>{sectors.filter(sector=>sector.portion>0).map(sector=><g key={sector.group.key} opacity={highlight&&highlight!==sector.group.key? .35:1}><title>{sector.group.label+'：'+valueLabel(sector.group.value)}</title>{sector.portion>=.999999?<circle cx="100" cy="100" r="88" fill={colors[sector.index%colors.length]}/>:<path d={sector.path} fill={colors[sector.index%colors.length]} stroke="#fff" strokeWidth="1.5"/>}{appearance.showLabels&&sector.portion>=.06&&<text className="appearance-value-label" x={sector.labelX} y={sector.labelY} textAnchor="middle" dominantBaseline="middle" fill="#fff" fontSize="11" fontWeight="600">{valueLabel(sector.group.value)}</text>}</g>)}</svg>:<div className="av-donut" style={{background:`conic-gradient(${gradient})`}} role="img" aria-label={groups.map(group=>group.label+' '+valueLabel(group.value)).join('；')}><div>{appearance.showLabels&&<strong className="appearance-value-label">{valueLabel(sum)}</strong>}<span>{appearance.showLabels?'分组合计':'分类构成'}</span></div></div>}
   {appearance.showLegend&&<div className="av-legend">{groups.map((group,index)=><button type="button" key={group.key} aria-pressed={highlight===group.key} onClick={()=>setHighlight(highlight===group.key?null:group.key)} title={group.label+'：'+valueLabel(group.value)}><i style={{background:colors[index%colors.length]}}/><span>{group.label}</span>{appearance.showLabels&&<b className="appearance-value-label">{valueLabel(group.value)}</b>}</button>)}</div>}
  </div>;
 }
 if(widget.chartType==='column'){
  const width=620,height=205,padding=24,plotHeight=155,step=(width-padding*2)/groups.length,barWidth=Math.min(45,step*.62);
  return <div className="av-column-chart"><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={groups.map(group=>group.label+'：'+valueLabel(group.value)).join('；')}><line x1={padding} x2={width-padding} y1={plotHeight} y2={plotHeight} stroke="#ded6c7"/>{groups.map((group,index)=>{const barHeight=Math.abs(group.value??0)/maximum*(plotHeight-20),x=padding+index*step+(step-barWidth)/2;return <g key={group.key}><title>{group.label+'：'+valueLabel(group.value)}</title><rect x={x} y={plotHeight-barHeight} width={barWidth} height={barHeight} fill={colors[index%colors.length]} rx="3"/>{(groups.length<10||index%Math.ceil(groups.length/8)===0)&&<text x={x+barWidth/2} y={plotHeight+22} textAnchor="middle" fontSize="10" fill="#8c7b5f">{group.label.length>7?group.label.slice(0,6)+'…':group.label}</text>}{appearance.showLabels&&<text className="appearance-value-label" x={x+barWidth/2} y={Math.max(11,plotHeight-barHeight-7)} textAnchor="middle" fontSize="10" fill={colors[0]}>{valueLabel(group.value)}</text>}</g>;})}</svg></div>;
 }
 if(widget.chartType==='line'){
  const valid=groups.filter(group=>group.value!==null),width=600,height=180,padding=17,minimum=Math.min(0,...valid.map(group=>group.value!)),max=Math.max(1,...valid.map(group=>group.value!)),range=max-minimum||1;
  const points=valid.map((group,index)=>({group,x:padding+(valid.length===1?.5:index/(valid.length-1))*(width-2*padding),y:height-padding-(group.value!-minimum)/range*(height-2*padding)}));
  return <div className="av-line-chart"><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={valid.map(group=>group.label+'：'+valueLabel(group.value)).join('；')}><line x1={padding} x2={width-padding} y1={height-padding} y2={height-padding} stroke="#dfd7c8"/><polyline points={points.map(point=>point.x+','+point.y).join(' ')} fill="none" stroke={colors[0]} strokeWidth="3" strokeLinejoin="round"/>{points.map(point=><g key={point.group.key}><title>{point.group.label+'：'+valueLabel(point.group.value)}</title><circle cx={point.x} cy={point.y} r="5" fill={colors[0]} stroke="white" strokeWidth="2"/>{appearance.showLabels&&<text className="appearance-value-label" x={point.x} y={Math.max(11,point.y-11)} textAnchor="middle" fontSize="10" fill={colors[0]}>{valueLabel(point.group.value)}</text>}</g>)}</svg><div className="av-line-labels">{valid.filter((_,index)=>index===0||index===valid.length-1||index%Math.max(1,Math.ceil(valid.length/6))===0).map(group=><span key={group.key} title={group.label}>{group.label}</span>)}</div></div>;
 }
 return <div className="av-chart-bars" role="list" aria-label={widget.title}>{groups.map((group,index)=><div className="av-chart-bar" key={group.key} role="listitem" title={group.label+'：'+valueLabel(group.value)}><div><span>{group.label}</span>{appearance.showLabels&&<b className="appearance-value-label">{valueLabel(group.value)}</b>}</div><div className="av-bar-track"><i style={{width:Math.abs(group.value??0)/maximum*100+'%',background:colors[index%colors.length]}}/></div></div>)}</div>;
}
function WidgetContent({snapshot,view,widget,editing,onInspectSource}:{snapshot:SystemManagementSnapshot;view:AnalyticsView;widget:AnalyticsWidget;editing:boolean;onInspectSource?:(source:AnalyticsWidget['source'],field:string|null)=>void}){
 const appearance={...defaultAnalyticsAppearance(),...widget.appearance};
 const dataset=view.datasets[widget.source],computed=useMemo(()=>{try{return {result:queryWidget(snapshot,view,widget),error:''};}catch(failure){return {result:null,error:(failure as Error).message};}},[snapshot,dataset,view.filters,widget.type,widget.source,widget.aggregation,widget.valueField,widget.groupBy,widget.filters]);
 if(!computed.result)return <div className="av-widget" role="group" aria-label={widget.title}><header className="av-widget-heading"><h3 className={!appearance.showTitle?'appearance-hidden-title':undefined}>{widget.title}</h3></header><div className="av-widget-body" role="status"><Placeholder>{computed.error}。请调整此组件的配置。</Placeholder></div></div>;
 const result=computed.result;
 const source=analyticsSourceDefinitions[widget.source],field=source.fields.find(item=>item.id===widget.valueField),isMoney=field?.type==='money'&&widget.aggregation!=='count';
 const value=result.metric===null?'—':new Intl.NumberFormat('zh-CN',{maximumFractionDigits:isMoney?2:2,minimumFractionDigits:isMoney?2:0}).format(result.metric);
 return <div className={'av-widget av-widget-'+widget.type} role="group" aria-label={widget.title}><header className={'av-widget-heading'+(!appearance.showTitle?' appearance-heading-title-hidden':'')}><div className={!appearance.showTitle?'appearance-hidden-title':undefined}><h3>{widget.title}</h3><p>{source.label}{widget.type==='chart'&&widget.groupBy?' · '+source.fields.find(item=>item.id===widget.groupBy)?.label:''}</p></div>{onInspectSource?<button type="button" className="av-root-link" aria-label={'查看'+source.label+'根数据'} title={'引用：'+source.label+(field?' / '+field.label:' / 原始记录')} onClick={event=>{event.stopPropagation();onInspectSource(widget.source,widget.valueField||widget.groupBy);}}><Database size={11}/><span>根数据</span></button>:!editing&&widget.type==='table'&&<span className="av-view-badge">数据视图</span>}</header>
  <div className="av-widget-body">{widget.type==='metric'?<div className="av-metric"><strong>{isMoney&&result.metric!==null?'¥':''}{value}</strong><span>{widget.aggregation==='count'?'记录计数':({sum:'合计',avg:'平均',min:'最小值',max:'最大值'} as const)[widget.aggregation]}{field?' · '+field.label:''}</span><small>{result.total} 条记录{result.missing?` · ${result.missing} 项未记录，不计作零值`:''}</small></div>:widget.type==='chart'?<Chart result={result} widget={widget}/>:widget.type==='table'?<DataTable result={result} view={view} widget={widget} editing={editing}/>:<div className="av-tap-grid">{result.rows.map(row=><div key={String(row.id)} className={'av-tap'+(row.kegId?(row.paused?' paused':' occupied'):'')} title={String(row.beerName||'空闲')}><strong>{formatAnalyticsValue(row.tap,'taps','tap').padStart(2,'0')}</strong><span>{row.kegId?row.paused?'暂停':String(row.beerName):'空闲'}</span><small>{row.kegId?String(row.slot||'待安排销售位'):'未绑定'}</small></div>)}</div>}</div>
  {widget.type==='chart'&&<footer className="av-widget-footer">{result.total} 条来源记录 · 最多展示 20 个分组{result.missing?` · ${result.missing} 项数值未记录`:''}</footer>}
 </div>;
}
export default memo(WidgetContent);
