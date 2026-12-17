'use client';

import {useEffect,useRef,useState} from 'react';
import {AudioLines,CalendarDays,ChartColumn,LayoutDashboard,Beer,Calculator,ChevronDown,ClipboardCheck,ClipboardList,FileText,LayoutGrid,LogOut,MessageSquare,MoreHorizontal,Package,Palette,Settings,ShoppingCart,UserRound,UsersRound} from 'lucide-react';
import {type PermissionSubject} from '@/lib/permissions';
import {canNavigateTo,primaryNavigation,systemNavigation,systemNavigationGroups,type SystemPage,type WorkspaceView} from '@/lib/system-navigation';
import {BrandLogo} from './brand';
import BuildIdentity from './build-identity';
import {useStockCount} from './use-stock-count';
import './workspace-navigation.css';

const icons={overview:LayoutDashboard,'counter-orders':ClipboardList,'order-calendar':CalendarDays,'monthly-report':ChartColumn,'board-overview':LayoutGrid,succession:ClipboardCheck,procurement:ShoppingCart,preparation:ClipboardCheck,orders:ClipboardList,catalog:FileText,posters:Palette,taps:Beer,boards:LayoutGrid,stock:Package,count:ClipboardCheck,reports:FileText,suppliers:Package,beers:Beer,pricing:Calculator,feedback:MessageSquare,'tap-control':AudioLines,team:UsersRound,account:UserRound,'developer-feedback':MessageSquare,'system-management':Settings};
const routePages=new Set<SystemPage>(['overview','counter-orders','board-overview','succession','preparation','team','account','system-management','developer-feedback','monthly-report']);

export default function SystemSidebar({user,current,onNavigate,stockCount,onLogout}:{user:PermissionSubject;current:SystemPage;onNavigate?:(view:WorkspaceView)=>void;stockCount?:number|null;onLogout?:()=>void}) {
  const stock=useStockCount(user,stockCount),navigation=useRef<HTMLElement|null>(null);
  const entries=systemNavigation.filter(entry=>!['suppliers','team','system-management'].includes(entry.id)&&canNavigateTo(user,entry.id)),primary=primaryNavigation(user),more=entries.filter(entry=>entry.group!=='main'),currentInMore=more.some(entry=>entry.id===current);
  const [moreOpen,setMoreOpen]=useState(false),entryKey=entries.map(entry=>entry.id).join(',');
  useEffect(()=>{
    const narrow=window.matchMedia('(max-width:700px)');
    const sync=()=>setMoreOpen(!narrow.matches&&currentInMore);
    sync();narrow.addEventListener('change',sync);
    return()=>narrow.removeEventListener('change',sync);
  },[currentInMore]);
  useEffect(()=>{
    if(!moreOpen)return;
    const outside=(event:PointerEvent)=>{
      const target=event.target as Element|null;
      // A primary link may have just scrolled into the narrow navigation row.
      // Keep it stationary through pointerup; its click or native navigation
      // closes the disclosure after choosing the intended destination.
      if(target?.closest('.system-navigation-primary'))return;
      if(!target?.closest('.system-more'))setMoreOpen(false);
    };
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){setMoreOpen(false);navigation.current?.querySelector<HTMLButtonElement>('.system-more-toggle')?.focus({preventScroll:true});}};
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
  },[moreOpen]);
  useEffect(()=>{
    const revealSelected=()=>{
      const nav=navigation.current,selected=nav?.querySelector<HTMLElement>('[aria-current="page"]');
      if(!nav||!selected)return;
      const viewport=nav.getBoundingClientRect(),item=selected.getBoundingClientRect();
      if(window.matchMedia('(max-width:700px)').matches){
        const target=currentInMore?nav.querySelector<HTMLElement>('.system-more-toggle')?.getBoundingClientRect():item;
        if(!target)return;
        const scroller=selected.closest<HTMLElement>('.system-navigation-primary');
        const primaryViewport=scroller?.getBoundingClientRect();
        if(!currentInMore&&scroller&&primaryViewport&&getComputedStyle(scroller).overflowX==='auto'){
          if(!primaryViewport.width)return;
          if(item.left<primaryViewport.left)scroller.scrollLeft+=item.left-primaryViewport.left;
          else if(item.right>primaryViewport.right)scroller.scrollLeft+=item.right-primaryViewport.right;
        }else{
          if(target.left<viewport.left)nav.scrollLeft+=target.left-viewport.left;
          else if(target.right>viewport.right)nav.scrollLeft+=target.right-viewport.right;
        }
      }else{
        const scroller=nav.closest<HTMLElement>('.system-sidebar')||nav,visible=scroller.getBoundingClientRect();
        if(item.top<visible.top)scroller.scrollTop+=item.top-visible.top;
        else if(item.bottom>visible.bottom)scroller.scrollTop+=item.bottom-visible.bottom;
      }
      const panel=selected.closest<HTMLElement>('.system-more-panel');
      if(panel&&moreOpen){const visible=panel.getBoundingClientRect();if(item.top<visible.top)panel.scrollTop+=item.top-visible.top;else if(item.bottom>visible.bottom)panel.scrollTop+=item.bottom-visible.bottom;}
    };
    // The mobile strip can still have zero width at the first resize event.
    // Observe its final layout without fighting a manual horizontal swipe.
    const strip=navigation.current?.querySelector<HTMLElement>('.system-navigation-primary');
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(revealSelected);
    if(strip)observer?.observe(strip);
    revealSelected();window.addEventListener('resize',revealSelected);
    return()=>{observer?.disconnect();window.removeEventListener('resize',revealSelected);};
  },[current,entryKey,currentInMore,moreOpen]);
  const renderEntry=(entry:typeof systemNavigation[number])=>{
    const Icon=icons[entry.id],selected=current===entry.id;
    const contents=<><Icon size={19}/><span className="system-navigation-title">{entry.label}</span>{entry.id==='stock'&&stock&&<span aria-label={stock.label} title={stock.label} data-testid="stock-count">{stock.text}</span>}</>;
    const shared={className:selected?'nav-item selected':'nav-item','aria-current':selected?'page' as const:undefined};
    return onNavigate&&!routePages.has(entry.id)?<button key={entry.id} type="button" {...shared} onClick={()=>{onNavigate(entry.id as WorkspaceView);setMoreOpen(false);}}>{contents}</button>:<a key={entry.id} href={entry.href} {...shared}>{contents}</a>;
  };
  return <aside className="sidebar system-sidebar">
    <a className="wordmark" href="/tap-control" aria-label="顽啤猴 · 返回门店主页"><BrandLogo/><span>门店管理</span></a>
    <BuildIdentity className="env-label"/>
    <nav ref={navigation} aria-label="系统导航">
      <section className="system-navigation-primary" aria-label="核心操作">{primary.map(entry=>renderEntry(entry))}</section>
      {more.length>0&&<div className="system-more"><button className={'nav-item system-more-toggle'+(currentInMore?' selected':'')} type="button" aria-expanded={moreOpen} aria-controls="system-more-navigation" onClick={()=>setMoreOpen(open=>!open)}><MoreHorizontal size={19}/><span className="system-navigation-title">更多</span><ChevronDown size={14} className={moreOpen?'expanded':''}/></button><div id="system-more-navigation" className="system-more-panel" hidden={!moreOpen}>{systemNavigationGroups.filter(group=>more.some(entry=>entry.group===group.id)).map(group=><section className="system-navigation-group" key={group.id} aria-label={group.label}><h2 className="system-navigation-label">{group.label}</h2>{more.filter(entry=>entry.group===group.id).map(entry=>renderEntry(entry))}</section>)}</div></div>}
    </nav>
    <div className="sidebar-bottom">{onLogout&&<button type="button" onClick={onLogout}>退出登录 <LogOut size={14}/></button>}</div>
  </aside>;
}
