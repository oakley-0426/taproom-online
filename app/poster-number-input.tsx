'use client';
import {useEffect,useState,type ComponentProps} from 'react';

/** Keep unfinished input local; only finite, in-range values reach the poster. */
export default function PosterNumberInput({value,onValue,min,max,onReturnToText,...props}:Omit<ComponentProps<'input'>,'value'|'onChange'|'min'|'max'> & {value:number;min:number;max:number;onValue:(value:number)=>void;onReturnToText?:()=>void}){
 const shown=String(Math.round(value*100)/100),[text,setText]=useState(shown),[editing,setEditing]=useState(false);
 useEffect(()=>{if(!editing)setText(shown);},[shown,editing]);
 const valid=text.trim()!==''&&Number.isFinite(Number(text))&&Number(text)>=min&&Number(text)<=max;
 function finish(){setEditing(false);if(!valid)setText(shown);}
 return <input {...props} type="number" min={min} max={max} value={text} aria-invalid={text!==''&&!valid||undefined} onFocus={()=>setEditing(true)} onChange={event=>{const next=event.target.value;setText(next);if(next.trim()!==''&&Number.isFinite(Number(next))&&Number(next)>=min&&Number(next)<=max)onValue(Number(next));}} onBlur={finish} onKeyDown={event=>{
  if(event.nativeEvent.isComposing||event.key!=='Enter'&&event.key!=='Escape')return;
  event.preventDefault();
  if(event.key==='Escape')setText(shown);
  if(onReturnToText)onReturnToText();else event.currentTarget.blur();
 }}/>;
}
