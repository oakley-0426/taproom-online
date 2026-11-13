'use client';

import {useEffect,useRef,useState,type CSSProperties,type KeyboardEvent,type PointerEvent,type ReactNode} from 'react';
import {Popover} from 'radix-ui';
import {ArrowDown,ArrowUp,Grip,Maximize2,Minus,MoreHorizontal,Plus,Trash2,X} from 'lucide-react';
import {gestureActivated,gridHeight,gridLayout,gridSpan,reorderWidget,resizeWidget,widgetDropTarget,widgetWidths,type GridRect,type GridWidget} from '@/lib/widget-grid-controller';
import './widget-grid.css';

export type {GridWidget} from '@/lib/widget-grid-controller';
export type WidgetGridProps<T extends GridWidget>={
 items:T[];editable?:boolean;onChange:(items:T[])=>void;renderItem:(item:T)=>ReactNode;
 onSelect?:(id:string)=>void;selectedId?:string|null;onRemove?:(id:string)=>void;
};
type Geometry={columns:number;width:number;gap:number;rowHeight:number};
type Gesture<T extends GridWidget>={
 id:string;kind:'move'|'resize';pointerId:number;pointerType:string;handle:HTMLButtonElement;
 startX:number;startY:number;x:number;y:number;grabX:number;grabY:number;active:boolean;
 items:T[];preview:T[];rects:GridRect[];geometry:Geometry;lastOrder:string;frame:number;
};
const sameLayout=(a:readonly GridWidget[],b:readonly GridWidget[])=>a.length===b.length&&a.every((item,index)=>item.id===b[index].id&&item.width===b[index].width&&item.height===b[index].height);

/** Transform-only gesture frames keep chart trees and persistence outside pointermove. */
export default function WidgetGrid<T extends GridWidget>({items,editable=false,onChange,renderItem,onSelect,selectedId,onRemove}:WidgetGridProps<T>){
 const [layoutOpen,setLayoutOpen]=useState<string|null>(null);
 const grid=useRef<HTMLDivElement|null>(null),live=useRef<HTMLDivElement|null>(null),resizePreview=useRef<HTMLDivElement|null>(null),gesture=useRef<Gesture<T>|null>(null),ignoreClick=useRef(false);
 const options=useRef({items,editable,onChange,onSelect});options.current={items,editable,onChange,onSelect};
 function announce(message:string){if(live.current)live.current.textContent=message;}
 function shells(){return Array.from(grid.current?.querySelectorAll<HTMLElement>(':scope > [data-wg-id]')||[]);}
 function geometry():Geometry{
  const node=grid.current!,style=getComputedStyle(node);
  return {columns:Number(style.getPropertyValue('--wg-columns'))||12,width:node.clientWidth,gap:parseFloat(style.columnGap)||16,rowHeight:parseFloat(style.gridAutoRows)||80};
 }
 function clear(){
  const current=gesture.current;gesture.current=null;if(current){cancelAnimationFrame(current.frame);try{if(current.handle.hasPointerCapture(current.pointerId))current.handle.releasePointerCapture(current.pointerId);}catch{}}
  grid.current?.classList.remove('wg-gesturing','wg-moving','wg-resizing');if(grid.current){grid.current.style.minHeight='';grid.current.removeAttribute('data-wg-active');}
  for(const shell of shells()){shell.classList.remove('wg-drag-source');shell.removeAttribute('data-wg-drop');const card=shell.querySelector<HTMLElement>(':scope > .wg-card');if(card){card.style.transform='';card.style.zIndex='';}}
  if(resizePreview.current){resizePreview.current.hidden=true;resizePreview.current.style.cssText='';}
 }
 function finish(commit:boolean){
  const current=gesture.current;if(!current)return;
  const changed=current.active&&!sameLayout(current.items,current.preview),next=current.preview,id=current.id,kind=current.kind;
  ignoreClick.current=current.active;setTimeout(()=>{ignoreClick.current=false;},0);clear();
  if(commit&&changed){options.current.onChange(next);announce(kind==='move'?`模块已移动到第 ${next.findIndex(item=>item.id===id)+1} 位。`:'模块尺寸已调整。');}
  else announce(commit?'模块位置未改变。':'已取消调整，原布局保留。');
  if(commit&&current.active)options.current.onSelect?.(id);
 }
 function previewLayout(current:Gesture<T>){
  const root=grid.current;if(!root)return;
  const nextRects=gridLayout(current.preview,current.geometry.columns,current.geometry.width,current.geometry.gap,current.geometry.rowHeight),nextById=new Map(nextRects.map(rect=>[rect.id,rect]));
  for(const shell of shells()){
   const id=shell.dataset.wgId!,card=shell.querySelector<HTMLElement>(':scope > .wg-card'),before=current.rects.find(rect=>rect.id===id),after=nextById.get(id);
   if(card&&before&&after&&id!==current.id)card.style.transform=`translate3d(${after.x-before.x}px,${after.y-before.y}px,0)`;
  }
  const extent=Math.max(0,...nextRects.map(rect=>rect.y+rect.height));root.style.minHeight=extent+'px';
  if(current.kind==='resize'&&resizePreview.current){
   const rect=nextById.get(current.id),item=current.preview.find(item=>item.id===current.id);if(rect&&item){
    const node=resizePreview.current;node.hidden=false;Object.assign(node.style,{left:rect.x+'px',top:rect.y+'px',width:rect.width+'px',height:rect.height+'px'});node.textContent=`${{small:'小',medium:'中',wide:'宽',full:'整行'}[item.width]} · ${item.height} 行`;
   }
  }
 }
 function frame(){
  const current=gesture.current,root=grid.current;if(!current||!root)return;
  current.frame=0;
  const dx=current.x-current.startX,dy=current.y-current.startY;
  if(!current.active){
   if(!gestureActivated(dx,dy,current.pointerType))return;
   current.active=true;root.classList.add('wg-gesturing',current.kind==='move'?'wg-moving':'wg-resizing');root.dataset.wgActive=current.id;
   const shell=shells().find(shell=>shell.dataset.wgId===current.id);shell?.classList.add('wg-drag-source');announce(current.kind==='move'?'正在移动模块；按 Escape 取消。':'正在调整模块尺寸；按 Escape 取消。');
  }
  if(current.kind==='move'){
   const bounds=root.getBoundingClientRect(),point={x:current.x-bounds.left,y:current.y-bounds.top};
   const target=widgetDropTarget(current.rects,point,current.id);
   if(target){
    const next=reorderWidget(current.items,current.id,target.id,target.after),signature=next.map(item=>item.id).join('|');
    if(signature!==current.lastOrder){current.preview=next;current.lastOrder=signature;previewLayout(current);for(const shell of shells())shell.removeAttribute('data-wg-drop');const destination=shells().find(shell=>shell.dataset.wgId===target.id);destination?.setAttribute('data-wg-drop',target.after?'after':'before');}
   }
   const source=shells().find(shell=>shell.dataset.wgId===current.id),card=source?.querySelector<HTMLElement>(':scope > .wg-card');
   if(source&&card){const box=source.getBoundingClientRect();card.style.transform=`translate3d(${current.x-current.grabX-box.left}px,${current.y-current.grabY-box.top}px,0) scale(1.015)`;}
   const edge=64,speed=current.y<edge?-Math.ceil((edge-current.y)/7):current.y>window.innerHeight-edge?Math.ceil((current.y-window.innerHeight+edge)/7):0;
   if(speed)window.scrollBy({top:Math.max(-15,Math.min(15,speed)),behavior:'instant'});
  }else{
   const initial=current.items.find(item=>item.id===current.id)!;
   const next=resizeWidget(initial,dx,dy,current.geometry.columns,current.geometry.width,current.geometry.gap,current.geometry.rowHeight),signature=next.width+':'+next.height;
   if(signature!==current.lastOrder){current.preview=current.items.map(item=>item.id===next.id?next:item);current.lastOrder=signature;previewLayout(current);}
  }
  current.frame=requestAnimationFrame(frame);
 }
 function begin(event:PointerEvent<HTMLButtonElement>,id:string,kind:'move'|'resize'){
  if(!options.current.editable||gesture.current||event.button!==0)return;
  setLayoutOpen(null);
  event.stopPropagation();const root=grid.current,shell=shells().find(shell=>shell.dataset.wgId===id);if(!root||!shell)return;
  const box=shell.getBoundingClientRect(),geo=geometry();
  gesture.current={id,kind,pointerId:event.pointerId,pointerType:event.pointerType,handle:event.currentTarget,startX:event.clientX,startY:event.clientY,x:event.clientX,y:event.clientY,grabX:event.clientX-box.left,grabY:event.clientY-box.top,active:false,items:[...options.current.items],preview:[...options.current.items],rects:gridLayout(options.current.items,geo.columns,geo.width,geo.gap,geo.rowHeight),geometry:geo,lastOrder:'',frame:0};
  event.currentTarget.setPointerCapture(event.pointerId);
 }
 function move(event:PointerEvent<HTMLButtonElement>){const current=gesture.current;if(!current||current.pointerId!==event.pointerId)return;event.preventDefault();current.x=event.clientX;current.y=event.clientY;if(!current.frame)current.frame=requestAnimationFrame(frame);}
 function end(event:PointerEvent<HTMLButtonElement>,commit:boolean){if(gesture.current?.pointerId===event.pointerId){event.preventDefault();event.stopPropagation();if(commit){const current=gesture.current;current.x=event.clientX;current.y=event.clientY;cancelAnimationFrame(current.frame);frame();}finish(commit);}}
 function update(id:string,patch:Partial<Pick<T,'width'|'height'>>){if(!options.current.editable)return;const next=options.current.items.map(item=>item.id===id?{...item,...patch}:item);options.current.onChange(next);announce('模块尺寸已调整。');}
 function position(id:string,delta:number| 'first'|'last'){
  const current=options.current.items,index=current.findIndex(item=>item.id===id),to=delta==='first'?0:delta==='last'?current.length-1:Math.max(0,Math.min(current.length-1,index+delta));
  if(index<0||index===to)return;const next=[...current],entry=next.splice(index,1)[0];next.splice(to,0,entry);options.current.onChange(next);options.current.onSelect?.(id);announce(`模块已移动到第 ${to+1} 位。`);
 }
 function keyMove(event:KeyboardEvent<HTMLButtonElement>,id:string){
  const action=({ArrowLeft:-1,ArrowUp:-1,ArrowRight:1,ArrowDown:1,Home:'first',End:'last'} as const)[event.key as 'ArrowLeft'];
  if(action!==undefined){event.preventDefault();event.stopPropagation();position(id,action);}
 }
 useEffect(()=>{
  const escape=(event:globalThis.KeyboardEvent)=>{if(event.key==='Escape'&&gesture.current){event.preventDefault();finish(false);}};
  const cancel=()=>{if(gesture.current)finish(false);};
  document.addEventListener('keydown',escape);window.addEventListener('blur',cancel);window.addEventListener('resize',cancel);
  return()=>{document.removeEventListener('keydown',escape);window.removeEventListener('blur',cancel);window.removeEventListener('resize',cancel);clear();};
 },[]);
 useEffect(()=>{if(gesture.current&&(!editable||!sameLayout(items,gesture.current.items)))finish(false);},[items,editable]);
 useEffect(()=>{if(!editable||layoutOpen&&!items.some(item=>item.id===layoutOpen))setLayoutOpen(null);},[items,editable,layoutOpen]);
 const pointerProps={onPointerMove:move,onPointerUp:(event:PointerEvent<HTMLButtonElement>)=>end(event,true),onPointerCancel:(event:PointerEvent<HTMLButtonElement>)=>end(event,false),onLostPointerCapture:(event:PointerEvent<HTMLButtonElement>)=>end(event,false)};
 return <div className="wg-host">
  {editable&&<p className="wg-help">拖动顶部手柄调整顺序，拖动右下角调整尺寸。“布局选项”提供排序和尺寸按钮；方向键可移动，Escape 取消。</p>}
  <div className={'wg-grid'+(editable?' wg-editable':'')} ref={grid}>
   {items.map((item,index)=><article className={'wg-shell'+(editable&&selectedId===item.id?' wg-selected':'')} data-wg-id={item.id} key={item.id} style={{'--wg-span-12':gridSpan(item.width,12),'--wg-span-6':gridSpan(item.width,6),'--wg-height':gridHeight(item.height)} as CSSProperties}>
    <div className="wg-card" onClickCapture={event=>{if(ignoreClick.current){event.preventDefault();event.stopPropagation();ignoreClick.current=false;}}} onClick={()=>{if(editable)onSelect?.(item.id);}}>
     {editable&&<div className="wg-tools" aria-label={`模块 ${index+1} 布局工具`}>
      <button type="button" className="wg-move-handle" aria-label={`移动第 ${index+1} 个模块，方向键调整顺序`} title="拖动调整顺序；方向键移动，Home / End 置顶或置底" onPointerDown={event=>begin(event,item.id,'move')} onKeyDown={event=>keyMove(event,item.id)} {...pointerProps}><Grip size={15}/><span>{index+1}</span></button>
      <Popover.Root open={layoutOpen===item.id} onOpenChange={open=>setLayoutOpen(open?item.id:null)}>
       <Popover.Trigger asChild><button type="button" className="wg-layout-trigger" aria-label={`模块 ${index+1} 布局选项`} title="布局选项" onClick={event=>event.stopPropagation()}><MoreHorizontal size={16}/></button></Popover.Trigger>
       <Popover.Portal><Popover.Content className="wg-layout-popover" align="end" sideOffset={7} collisionPadding={12} aria-label={`模块 ${index+1} 布局选项`} onClick={event=>event.stopPropagation()} onPointerDown={event=>event.stopPropagation()}>
        <div className="wg-layout-heading"><strong>模块 {index+1} · 布局</strong><Popover.Close asChild><button type="button" aria-label="关闭布局选项"><X size={14}/></button></Popover.Close></div>
        <div className="wg-layout-order"><button type="button" disabled={index===0} aria-label={`模块 ${index+1} 前移`} onClick={()=>position(item.id,-1)}><ArrowUp size={14}/>前移</button><button type="button" disabled={index===items.length-1} aria-label={`模块 ${index+1} 后移`} onClick={()=>position(item.id,1)}><ArrowDown size={14}/>后移</button></div>
        <label className="wg-layout-width">宽度<select aria-label={`模块 ${index+1} 宽度`} value={item.width} onChange={event=>update(item.id,{width:event.target.value as T['width']} as Partial<Pick<T,'width'|'height'>>)}>{widgetWidths.map(value=><option key={value} value={value}>{{small:'小',medium:'中',wide:'宽',full:'整行'}[value]}</option>)}</select></label>
        <div className="wg-layout-height"><span>高度</span><div><button type="button" disabled={gridHeight(item.height)<=2} aria-label={`模块 ${index+1} 降低高度`} onClick={()=>update(item.id,{height:gridHeight(item.height)-1} as Partial<Pick<T,'width'|'height'>>)}><Minus size={13}/></button><span className="wg-height-label" aria-label={`高度 ${gridHeight(item.height)} 行`}>{gridHeight(item.height)} 行</span><button type="button" disabled={gridHeight(item.height)>=6} aria-label={`模块 ${index+1} 增加高度`} onClick={()=>update(item.id,{height:gridHeight(item.height)+1} as Partial<Pick<T,'width'|'height'>>)}><Plus size={13}/></button></div></div>
        {onRemove&&<button type="button" className="wg-layout-remove" aria-label={`移除模块 ${index+1}`} onClick={()=>{setLayoutOpen(null);onRemove(item.id);}}><Trash2 size={13}/>移除模块</button>}
        <p>也可选中移动手柄，用方向键调整顺序。</p>
       </Popover.Content></Popover.Portal>
      </Popover.Root>
     </div>}
     <div className="wg-content">{renderItem(item)}</div>
     {editable&&<button type="button" className="wg-resize-handle" title="拖动调整尺寸；也可使用顶部尺寸按钮" aria-label={`拖动调整模块 ${index+1} 尺寸，或使用顶部宽度与高度按钮`} onPointerDown={event=>begin(event,item.id,'resize')} {...pointerProps}><Maximize2 size={15}/></button>}
    </div>
   </article>)}
   <div className="wg-resize-preview" ref={resizePreview} hidden aria-hidden="true"/>
  </div>
  <div className="wg-sr-only" role="status" aria-live="polite" aria-atomic="true" ref={live}/>
 </div>;
}
