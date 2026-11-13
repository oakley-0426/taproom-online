'use client';

import {useMemo,useState,type CSSProperties} from 'react';
import {ArrowRight,Beer,ChartBar,ChartColumn,LayoutDashboard,LineChart,PanelTop,PieChart,Plus,Search,Table2,X,type LucideIcon} from 'lucide-react';
import type {AnalyticsSource,AnalyticsWidget} from '@/lib/analytics-workspace';
import './library.css';

export type AnalyticsComponentTemplateKey='metric'|'bar'|'column'|'line'|'pie'|'donut'|'table'|'taps';
type ComponentCategory='chart'|'data';
export type AnalyticsComponentTemplateDefinition={
 key:AnalyticsComponentTemplateKey;label:string;description:string;type:AnalyticsWidget['type'];chartType:'bar'|'column'|'line'|'pie'|'donut';source:AnalyticsSource;groupBy:string|null;category:ComponentCategory;icon:LucideIcon;keywords:readonly string[];
};
/** The catalog contains working renderers only; templates store references, not copied business values. */
export const analyticsComponentTemplates=[
 {key:'metric',label:'指标卡',description:'集中展示记录数、合计、平均或极值。',type:'metric',chartType:'bar',source:'purchases',groupBy:null,category:'data',icon:PanelTop,keywords:['指标','数字','统计','数量','金额','求和','平均','metric']},
 {key:'bar',label:'条形图',description:'横向比较不同分组，名称较长时也清晰。',type:'chart',chartType:'bar',source:'submissions',groupBy:'status',category:'chart',icon:ChartBar,keywords:['条形','横向','比较','排行','bar']},
 {key:'column',label:'柱状图',description:'用竖向柱形比较各组数量或金额。',type:'chart',chartType:'column',source:'submissions',groupBy:'status',category:'chart',icon:ChartColumn,keywords:['柱状','竖向','数量','比较','column']},
 {key:'line',label:'折线图',description:'按日期观察变化，也可比较分类趋势。',type:'chart',chartType:'line',source:'submissions',groupBy:'submittedAt',category:'chart',icon:LineChart,keywords:['折线','趋势','时间','日期','line']},
 {key:'pie',label:'饼图',description:'用实心扇区直观比较分类占比。',type:'chart',chartType:'pie',source:'submissions',groupBy:'status',category:'chart',icon:PieChart,keywords:['饼图','实心','占比','比例','分类','pie']},
 {key:'donut',label:'环形图',description:'查看分类构成和各组所占的比例。',type:'chart',chartType:'donut',source:'submissions',groupBy:'status',category:'chart',icon:PieChart,keywords:['环形','饼图','占比','比例','分类','donut','pie']},
 {key:'table',label:'数据表',description:'逐条查看原始记录，自选字段与筛选。',type:'table',chartType:'bar',source:'purchases',groupBy:null,category:'data',icon:Table2,keywords:['表格','明细','记录','多维表格','字段','table']},
 {key:'taps',label:'酒头视图',description:'查看20个物理酒头的绑定和暂停状态。',type:'taps',chartType:'bar',source:'taps',groupBy:null,category:'data',icon:Beer,keywords:['酒头','在售','暂停','绑定','物理','taps']},
] as const satisfies readonly AnalyticsComponentTemplateDefinition[];
export type AnalyticsComponentTemplate=typeof analyticsComponentTemplates[number];
export type AnalyticsComponentLibraryProps={onAdd:(key:AnalyticsComponentTemplateKey)=>void;mode:'dialog'|'canvas';disabled?:boolean};

function Miniature({kind}:{kind:AnalyticsComponentTemplateKey}){
 if(kind==='metric')return <div className="acl-mini acl-mini-metric" aria-hidden="true"><span className="acl-mini-caption"/><strong>—</strong><div className="acl-mini-metric-foot"><i/><span/></div></div>;
 if(kind==='bar')return <div className="acl-mini acl-mini-bars" aria-hidden="true">{[82,60,41].map((width,index)=><div key={index}><span/><i style={{'--acl-length':width+'%','--acl-index':index} as CSSProperties}/></div>)}</div>;
 if(kind==='column')return <div className="acl-mini acl-mini-columns" aria-hidden="true">{[36,63,47,86,69].map((height,index)=><i key={index} style={{height:height+'%','--acl-index':index} as CSSProperties}/>)}</div>;
 if(kind==='line')return <div className="acl-mini acl-mini-line" aria-hidden="true"><svg viewBox="0 0 200 80" fill="none"><path d="M7 69H194M7 43H194M7 17H194" stroke="#e9edf4" strokeWidth="1"/><path d="M8 59L46 40L82 48L119 24L155 32L192 11L192 70H8Z" fill="url(#acl-line-fill)"/><path d="M8 59L46 40L82 48L119 24L155 32L192 11" stroke="#5b87eb" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>{[[8,59],[46,40],[82,48],[119,24],[155,32],[192,11]].map(([x,y])=><circle key={x} cx={x} cy={y} r="3" fill="#fff" stroke="#5b87eb" strokeWidth="2"/>)}<defs><linearGradient id="acl-line-fill" x1="0" y1="0" x2="0" y2="80" gradientUnits="userSpaceOnUse"><stop stopColor="#6e98ef" stopOpacity=".22"/><stop offset="1" stopColor="#6e98ef" stopOpacity="0"/></linearGradient></defs></svg></div>;
 if(kind==='donut')return <div className="acl-mini acl-mini-donut" aria-hidden="true"><div className="acl-mini-ring"><i/></div><div className="acl-mini-ring-legend"><span/><span/><span/></div></div>;
 if(kind==='pie')return <div className="acl-mini acl-mini-donut" aria-hidden="true"><div className="acl-mini-solid-pie"/><div className="acl-mini-ring-legend"><span/><span/><span/></div></div>;
 if(kind==='table')return <div className="acl-mini acl-mini-table" aria-hidden="true"><div className="acl-mini-table-head"><i/><i/><i/></div>{[0,1,2].map(index=><div className="acl-mini-table-row" key={index}><i/><i/><i/></div>)}</div>;
 return <div className="acl-mini acl-mini-taps" aria-hidden="true">{Array.from({length:20},(_,index)=><i className={index<7?'is-bound':index===8?'is-paused':''} key={index}/>)}</div>;
}

const categories=[{id:'all',label:'全部组件'},{id:'chart',label:'图表'},{id:'data',label:'数据与明细'}] as const;
export default function AnalyticsComponentLibrary({onAdd,mode,disabled=false}:AnalyticsComponentLibraryProps){
 const [query,setQuery]=useState(''),[category,setCategory]=useState<'all'|ComponentCategory>('all');
 const filtered=useMemo(()=>{const normalized=query.trim().normalize('NFKC').toLocaleLowerCase();return analyticsComponentTemplates.filter(template=>(category==='all'||template.category===category)&&(!normalized||[template.label,template.description,...template.keywords].join(' ').normalize('NFKC').toLocaleLowerCase().includes(normalized)));},[query,category]);
 const add=(key:AnalyticsComponentTemplateKey)=>{if(!disabled)onAdd(key);};
 return <section className={'acl-library acl-mode-'+mode} aria-label={mode==='dialog'?'看板组件库':'空白看板组件库'} aria-busy={disabled}>
  {mode==='canvas'&&<header className="acl-welcome"><div className="acl-welcome-mark"><LayoutDashboard size={26}/><i/><i/></div><div><span className="acl-eyebrow">从系统数据开始</span><h3>把你关心的数据，放在同一张看板里</h3><p>先添加一个组件，再选择数据来源、字段和筛选条件。随时拖动调整，保存成自己的工作视图。</p></div><div className="acl-quick-start" aria-label="快速开始"><button type="button" disabled={disabled} onClick={()=>add('table')}><Table2 size={15}/><span>先放一张数据表</span><ArrowRight size={13}/></button><button type="button" disabled={disabled} onClick={()=>add('metric')}><PanelTop size={15}/><span>添加关键指标</span><ArrowRight size={13}/></button><button type="button" disabled={disabled} onClick={()=>add('column')}><ChartColumn size={15}/><span>比较不同分组</span><ArrowRight size={13}/></button></div></header>}
  <div className="acl-library-toolbar"><nav className="acl-categories" aria-label="组件分类">{categories.map(item=><button type="button" key={item.id} aria-pressed={category===item.id} disabled={disabled} onClick={()=>setCategory(item.id)}>{item.label}</button>)}</nav><div className="acl-search"><Search size={15} aria-hidden="true"/><input type="search" aria-label="搜索看板组件" placeholder="搜索组件" value={query} disabled={disabled} onChange={event=>setQuery(event.target.value)}/>{query&&<button type="button" aria-label="清空组件搜索" disabled={disabled} onClick={()=>setQuery('')}><X size={13}/></button>}</div></div>
  <div className="acl-result-meta" role="status">{query?`找到 ${filtered.length} 个组件`:`${filtered.length} 个可用组件`}<span>添加后可继续配置</span></div>
  <div className="acl-component-grid">{filtered.map(template=><button type="button" className="acl-component-card" key={template.key} data-component-key={template.key} aria-label={'添加'+template.label} disabled={disabled} onClick={()=>add(template.key)}>
   <div className={'acl-preview acl-preview-'+template.key}><Miniature kind={template.key}/><span className="acl-preview-tag">示意</span></div>
   <div className="acl-card-info"><div className="acl-card-title"><span className={'acl-card-icon acl-icon-'+template.category}><template.icon size={15}/></span><h4>{template.label}</h4><Plus size={14} className="acl-card-add" aria-hidden="true"/></div><p>{template.description}</p></div>
  </button>)}</div>
  {!filtered.length&&<div className="acl-no-results"><Search size={25}/><strong>没有找到匹配的组件</strong><p>试试“图表”“指标”或“表格”，也可以清空搜索。</p><button type="button" disabled={disabled} onClick={()=>{setQuery('');setCategory('all');}}>查看全部组件</button></div>}
  <footer className="acl-library-note"><span className="acl-note-dot"/><p>组件引用原始系统记录，只保存数据来源、字段和展示配置；调整看板不会修改业务数据。</p></footer>
 </section>;
}
