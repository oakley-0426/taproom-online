'use client';
import {useLayoutEffect,useMemo,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import PosterSizeToolbar from './poster-size-toolbar';
import {POSTER_HEIGHT,POSTER_WIDTH,type PosterField,type PosterEdit} from '@/lib/poster-renderer';
import {caretForOffset,closestStop,posterSelectionLayout} from '@/lib/poster-text-selection';

type Props={
 field:PosterField;edit:PosterEdit;label:string;fontsReady:boolean;
 initialPoint?:{x:number;y:number};onChange:(text:string)=>void;onStyle:(patch:Partial<PosterEdit>)=>void;onBlur:()=>void;onFinish:(cancel:boolean)=>void;
};

export default function PosterInlineEditor({field,edit,label,fontsReady,initialPoint,onChange,onStyle,onBlur,onFinish}:Props){
 const input=useRef<HTMLTextAreaElement>(null),plane=useRef<SVGGElement>(null);
 const anchor=useRef<number|null>(null);
 const [range,setRange]=useState({start:0,end:0,backward:false});
 const [measure]=useState(()=>document.createElement('canvas').getContext('2d')!);
 const geometry=useMemo(()=>posterSelectionLayout(measure,field,edit),[measure,field,edit,fontsReady]);
 const {rows,matrix}=geometry;
 const [a,b,c,d,tx,ty]=matrix;
 const caret=caretForOffset(rows,range.backward?range.start:range.end);
 const caretX=a*caret.x+c*caret.row.top+tx,caretY=b*caret.x+d*caret.row.top+ty;

 function syncRange(el:HTMLTextAreaElement){
  setRange({start:el.selectionStart,end:el.selectionEnd,backward:el.selectionDirection==='backward'});
 }
 function setRangeFrom(start:number,end:number){
  const el=input.current!;
  el.setSelectionRange(Math.min(start,end),Math.max(start,end),end<start?'backward':'forward');
  syncRange(el);
 }
 function offsetAt(x:number,y:number){
  const transform=plane.current?.getScreenCTM();
  if(!transform||Math.abs(transform.a*transform.d-transform.b*transform.c)<1e-8)return edit.text.length;
  const point=new DOMPoint(x,y).matrixTransform(transform.inverse());
  const distance=(row:typeof rows[number])=>Math.max(row.top-point.y,point.y-row.bottom,0);
  const row=rows.reduce((best,next)=>distance(next)<distance(best)?next:best);
  return closestStop(row,point.x).offset;
 }
 useLayoutEffect(()=>{
  const el=input.current!;
  el.focus({preventScroll:true});
  const offset=initialPoint?offsetAt(initialPoint.x,initialPoint.y):el.value.length;
  setRangeFrom(offset,offset);
  // Initialize the caret only when the field opens. Typing and font loads preserve the selection.
 },[]);
 function startSelection(event:ReactPointerEvent<SVGRectElement>){
  if(event.button!==0)return;
  event.preventDefault();
  const offset=offsetAt(event.clientX,event.clientY);
  const from=event.shiftKey?(range.backward?range.end:range.start):offset;
  anchor.current=from;
  event.currentTarget.setPointerCapture(event.pointerId);
  input.current!.focus({preventScroll:true});
  setRangeFrom(from,offset);
 }
 function returnToText(){
  const el=input.current;
  if(!el)return;
  const {selectionStart,selectionEnd,selectionDirection}=el;
  el.focus({preventScroll:true});
  el.setSelectionRange(selectionStart,selectionEnd,selectionDirection);
 }
 return <div className="poster-inline-session" onBlur={event=>{
  if(!event.currentTarget.contains(event.relatedTarget))onBlur();
 }}>
  <textarea ref={input} className="poster-inline-text" aria-label={'在海报上编辑'+label} maxLength={500}
   value={edit.text} rows={1} wrap="off" spellCheck={false}
   style={{left:`clamp(0px, ${caretX/POSTER_WIDTH*100}%, 100% - 2px)`,top:`clamp(0px, ${caretY/POSTER_HEIGHT*100}%, 100% - 16px)`}}
   onSelect={event=>syncRange(event.currentTarget)} onChange={event=>{onChange(event.currentTarget.value);syncRange(event.currentTarget);}}
   onKeyDown={event=>{
    if(event.nativeEvent.isComposing||event.nativeEvent.keyCode===229)return;
    if(event.key==='Escape'||(event.key==='Enter'&&(event.ctrlKey||event.metaKey))){
     event.preventDefault();event.stopPropagation();onFinish(event.key==='Escape');return;
    }
    if(!event.ctrlKey&&!event.metaKey&&!event.altKey&&(event.key==='ArrowUp'||event.key==='ArrowDown')){
     const index=rows.indexOf(caret.row)+(event.key==='ArrowUp'?-1:1);
     const next=rows[index]?closestStop(rows[index],caret.x).offset:index<0?0:edit.text.length;
     event.preventDefault();setRangeFrom(event.shiftKey?(range.backward?range.end:range.start):next,next);
    }
   }}/>
  <svg className="poster-inline-overlay" aria-hidden="true" viewBox={`0 0 ${POSTER_WIDTH} ${POSTER_HEIGHT}`}>
   <g ref={plane} transform={`matrix(${matrix.join(' ')})`}>
    {range.start!==range.end?rows.map((row,i)=>{
     const first=row.stops[0],last=row.stops[row.stops.length-1];
     if(range.start>=last.offset||range.end<=first.offset)return null;
     const from=row.stops.findLast(stop=>stop.offset<=range.start)??first;
     const to=row.stops.find(stop=>stop.offset>=range.end)??last;
     return <rect key={i} className="poster-inline-selection" x={from.x} y={row.top}
      width={Math.max(1,to.x-from.x)} height={row.bottom-row.top}/>;
    }):<line className="poster-inline-caret" x1={caret.x} x2={caret.x} y1={caret.row.top} y2={caret.row.bottom}
       stroke={edit.color} vectorEffect="non-scaling-stroke"/>}
    <rect className="poster-inline-hit" x={geometry.field.x} y={geometry.field.y} width={geometry.field.width} height={geometry.field.height}
     onPointerDown={startSelection} onPointerMove={event=>{
      if(anchor.current!==null&&event.currentTarget.hasPointerCapture(event.pointerId))setRangeFrom(anchor.current,offsetAt(event.clientX,event.clientY));
     }} onLostPointerCapture={()=>{anchor.current=null;}}/>
   </g>
  </svg>
  <PosterSizeToolbar box={geometry.field} size={geometry.size} leading={geometry.leading} visible
   onChange={onStyle} onClose={()=>onFinish(false)} returnToText={returnToText}/>
 </div>;
}
