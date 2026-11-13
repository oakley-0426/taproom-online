'use client';
import {useRef,type PointerEvent as ReactPointerEvent} from 'react';
import PosterSizeToolbar from './poster-size-toolbar';
import {posterResizeBox,type PosterResizeEdge} from '@/lib/poster-drag';
import {posterTextLayout,POSTER_WIDTH,POSTER_HEIGHT,type PosterEdit,type PosterField} from '@/lib/poster-renderer';

type Props={visible?:boolean;onHide?:()=>void;field:PosterField;edit:PosterEdit;canvas:()=>HTMLCanvasElement|null;onChange:(edit:Partial<PosterEdit>)=>void;onCommit:(edit:PosterEdit)=>void};
const edges:PosterResizeEdge[]=['nw','n','ne','e','se','s','sw','w'];
const names:Record<PosterResizeEdge,string>={nw:'左上',n:'上边',ne:'右上',e:'右边',se:'右下',s:'下边',sw:'左下',w:'左边'};
export default function PosterTextFrame({visible=false,onHide,field,edit,canvas,onChange,onCommit}:Props){
 const active=useRef<{pointer:number;edge:PosterResizeEdge;x:number;y:number;box:{x:number;y:number;width:number;height:number};viewport:{width:number;height:number};edit:PosterEdit}|null>(null);
 const box={x:field.x+(edit.offsetX??0),y:field.y+(edit.offsetY??0),width:edit.width??field.width,height:edit.height??field.height};
 const context=canvas()?.getContext('2d'),layout=context?posterTextLayout(context,field,edit):null,size=layout?.size??(edit.fontSize??field.typography?.fontSize??130)*edit.scale;
 function start(event:ReactPointerEvent<HTMLButtonElement>,edge:PosterResizeEdge){
  if(event.button!==0)return;const target=canvas();if(!target)return;event.preventDefault();event.stopPropagation();
  const rect=target.getBoundingClientRect(),ctx=target.getContext('2d'),current=ctx?posterTextLayout(ctx,field,edit):null;
  // Freeze the current rendered size, including an older adaptive draft, once.
  const value={...edit,fit:'wrap' as const,fontSize:current?.size??size,leading:current?.leading??field.typography?.leading??size*1.16,scale:1};
  active.current={pointer:event.pointerId,edge,x:event.clientX,y:event.clientY,box,viewport:{width:rect.width,height:rect.height},edit:value};event.currentTarget.setPointerCapture(event.pointerId);onChange(value);
 }
 function resized(event:ReactPointerEvent<HTMLButtonElement>){const action=active.current;if(!action||action.pointer!==event.pointerId)return null;const next=posterResizeBox(action.box,action.edge,{x:event.clientX-action.x,y:event.clientY-action.y},action.viewport);return {...action.edit,width:next.width,height:next.height,offsetX:next.x-field.x,offsetY:next.y-field.y};}
 function move(event:ReactPointerEvent<HTMLButtonElement>){const value=resized(event);if(value)onChange(value);}
 function finish(event:ReactPointerEvent<HTMLButtonElement>){if(!active.current||active.current.pointer!==event.pointerId)return;const value=event.type==='pointercancel'?edit:resized(event);active.current=null;if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);if(value){onChange(value);onCommit(value);}}
 return <div className="poster-frame-controls" aria-label="所选文字框工具">
  {edges.map(edge=><button key={edge} type="button" className={'poster-resize-handle poster-resize-'+edge} aria-label={'调整文字框'+names[edge]} style={{left:(box.x+(edge.includes('w')?0:edge.includes('e')?box.width:box.width/2))/POSTER_WIDTH*100+'%',top:(box.y+(edge.includes('n')?0:edge.includes('s')?box.height:box.height/2))/POSTER_HEIGHT*100+'%'}} onPointerDown={event=>start(event,edge)} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onKeyDown={event=>{const movement={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];if(!movement)return;event.preventDefault();const amount=event.shiftKey?20:5,next=posterResizeBox(box,edge,{x:movement[0]*amount,y:movement[1]*amount},{width:POSTER_WIDTH,height:POSTER_HEIGHT}),value={...edit,fit:'wrap' as const,fontSize:size,leading:layout?.leading??size*1.16,scale:1,width:next.width,height:next.height,offsetX:next.x-field.x,offsetY:next.y-field.y};onChange(value);onCommit(value);}}/>) }
  <PosterSizeToolbar key={field.key} box={box} size={size} leading={layout?.leading??size*1.16}
   visible={visible} onChange={onChange} onClose={()=>onHide?.()}/>
 </div>;
}
