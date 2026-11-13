'use client';

import {useId,useRef,useState,type ReactNode} from 'react';
import {ChartNoAxesCombined,ChevronDown,Database,LayoutDashboard,PanelLeft,Plus,Presentation,Search,Star,Table2,X} from 'lucide-react';
import {analyticsSourceDefinitions,analyticsSources,analyticsWorkspaceLimits,type AnalyticsSource,type AnalyticsView} from '@/lib/analytics-workspace';
import './shell.css';

export type AnalyticsWorkspaceSurface='dashboard'|'table'|'display';
export type AnalyticsWorkspaceShellProps={
 surface:AnalyticsWorkspaceSurface;
 views:readonly Pick<AnalyticsView,'id'|'name'>[];
 activeViewId:string|null;
 defaultViewId:string|null;
 tableSource:AnalyticsSource;
 editing:boolean;
 dirty:boolean;
 busy:boolean;
 toolbar:ReactNode;
 children:ReactNode;
 sourceCounts?:Partial<Record<AnalyticsSource,number>>;
 onSelectView:(id:string)=>void|boolean;
 onSelectSource:(source:AnalyticsSource)=>void|boolean;
 onSelectDisplay:()=>void|boolean;
 onCreateView:()=>void|boolean;
};

/** Presentation and navigation only. The parent owns data, drafts and permission checks. */
export default function AnalyticsWorkspaceShell({surface,views,activeViewId,defaultViewId,tableSource,editing,dirty,busy,toolbar,children,sourceCounts,onSelectView,onSelectSource,onSelectDisplay,onCreateView}:AnalyticsWorkspaceShellProps){
 const [query,setQuery]=useState(''),[tablesOpen,setTablesOpen]=useState(true),[dashboardsOpen,setDashboardsOpen]=useState(true),[mobileOpen,setMobileOpen]=useState(false);
 const navigationId=useId(),tablesId=useId(),dashboardsId=useId(),mobileToggle=useRef<HTMLButtonElement|null>(null);
 const normalized=query.trim().normalize('NFKC').toLocaleLowerCase();
 const matches=(value:string)=>value.normalize('NFKC').toLocaleLowerCase().includes(normalized);
 const sources=analyticsSources.filter(source=>!normalized||matches(analyticsSourceDefinitions[source].label));
 const visibleViews=views.filter(view=>!normalized||matches(view.name));
 const activeView=views.find(view=>view.id===activeViewId);
 const currentLabel=surface==='table'?analyticsSourceDefinitions[tableSource].label:surface==='display'?'数据展示页':activeView?.name||'仪表盘';
 function search(value:string){setQuery(value);if(value.trim()){setTablesOpen(true);setDashboardsOpen(true);}}
 function navigate(action:()=>void|boolean){if(busy)return;if(action()!==false)setMobileOpen(false);}
 function closeMobile(){setMobileOpen(false);mobileToggle.current?.focus({preventScroll:true});}
 return <div className={'aws-shell'+(mobileOpen?' aws-navigation-open':'')+(surface==='display'?' aws-display-surface':'')} data-surface={surface} onKeyDown={event=>{if(event.key==='Escape'&&mobileOpen){event.preventDefault();closeMobile();}}}>
  <button ref={mobileToggle} type="button" className="aws-mobile-navigation" aria-label="数据导航" aria-expanded={mobileOpen} aria-controls={navigationId} onClick={()=>setMobileOpen(open=>!open)}><PanelLeft size={16}/><span>数据导航</span><strong>{currentLabel}</strong><ChevronDown size={14} className={mobileOpen?'aws-chevron-open':''}/></button>
  <aside id={navigationId} className="aws-rail" aria-label="分析工作区导航">
   <div className="aws-rail-heading"><span className="aws-rail-mark"><ChartNoAxesCombined size={17}/></span><div><strong>门店数据空间</strong><span>数据表与仪表盘</span></div><button type="button" className="aws-close-navigation" aria-label="收起数据导航" onClick={closeMobile}><X size={16}/></button></div>
   <div className="aws-search"><Search size={13} aria-hidden="true"/><input aria-label="搜索分析导航" placeholder="搜索数据表或仪表盘" value={query} onChange={event=>search(event.target.value)}/>{query&&<button type="button" aria-label="清除导航搜索" onClick={()=>setQuery('')}><X size={12}/></button>}</div>
   <div className="aws-rail-scroll">
    <section className="aws-navigation-section"><button type="button" className="aws-section-toggle" aria-expanded={tablesOpen} aria-controls={tablesId} onClick={()=>setTablesOpen(open=>!open)}><Database size={13}/><span>数据表</span><small>{analyticsSources.length}</small><ChevronDown size={13} className={tablesOpen?'aws-chevron-open':''}/></button>
     <nav id={tablesId} aria-label="系统根数据表" className="aws-source-list" hidden={!tablesOpen}>{sources.map(source=>{const selected=surface==='table'&&tableSource===source,count=sourceCounts?.[source];return <button key={source} type="button" className={'aws-navigation-item'+(selected?' aws-selected':'')} aria-current={selected?'page':undefined} aria-label={analyticsSourceDefinitions[source].label} disabled={busy} title={analyticsSourceDefinitions[source].label} onClick={()=>navigate(()=>onSelectSource(source))}><Table2 size={14}/><span>{analyticsSourceDefinitions[source].label}</span>{count!==undefined&&Number.isSafeInteger(count)&&count>=0&&<small aria-label={`${count}条记录`}>{count.toLocaleString('zh-CN')}</small>}</button>;})}{normalized&&!sources.length&&<p className="aws-search-empty">没有匹配的数据表</p>}</nav>
    </section>
    <section className="aws-navigation-section"><button type="button" className="aws-section-toggle" aria-expanded={dashboardsOpen} aria-controls={dashboardsId} onClick={()=>setDashboardsOpen(open=>!open)}><LayoutDashboard size={13}/><span>仪表盘</span><small>{views.length}</small><ChevronDown size={13} className={dashboardsOpen?'aws-chevron-open':''}/></button>
     <nav id={dashboardsId} aria-label="已保存的看板视图" className="aws-view-list" hidden={!dashboardsOpen}>{visibleViews.map(view=>{const selected=surface==='dashboard'&&view.id===activeViewId,isDefault=view.id===defaultViewId,hasDraft=dirty&&view.id===activeViewId;return <button key={view.id} type="button" className={'aws-navigation-item'+(selected?' aws-selected':'')} aria-current={selected?'page':undefined} aria-label={view.name} aria-description={[isDefault?'默认视图':'',hasDraft?'有未保存的修改':''].filter(Boolean).join('，')||undefined} disabled={busy} title={view.name+(isDefault?' · 默认视图':'')+(hasDraft?' · 有未保存修改':'')} onClick={()=>navigate(()=>onSelectView(view.id))}><LayoutDashboard size={14}/><span>{view.name}</span>{hasDraft&&<i className="aws-draft-dot" aria-hidden="true"/>}{isDefault&&<Star className="aws-default-star" size={11} aria-hidden="true"/>}</button>;})}{!visibleViews.length&&<p className="aws-search-empty">{normalized?'没有匹配的仪表盘':'还没有保存的仪表盘'}</p>}</nav>
    </section>
    <div className="aws-navigation-divider"/>
    <button type="button" className={'aws-navigation-item aws-display-link'+(surface==='display'?' aws-selected':'')} aria-current={surface==='display'?'page':undefined} disabled={busy||!activeView} onClick={()=>navigate(onSelectDisplay)}><Presentation size={15}/><span>数据展示页</span></button>
   </div>
   <div className="aws-rail-footer"><button type="button" className="aws-create-view" disabled={busy||views.length>=analyticsWorkspaceLimits.views} onClick={()=>navigate(onCreateView)}><Plus size={15}/><span>新建仪表盘</span></button><span className="aws-space-status"><i aria-hidden="true"/>{editing?dirty?'当前视图有未保存修改':'正在编辑当前视图':'连接系统根数据'}</span></div>
  </aside>
  <div className="aws-main"><div className="aws-toolbar" aria-label="分析视图工具栏">{toolbar}</div><div className="aws-canvas">{children}</div></div>
 </div>;
}
