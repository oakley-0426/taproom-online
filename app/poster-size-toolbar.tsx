'use client';
import PosterNumberInput from './poster-number-input';
import {POSTER_HEIGHT,POSTER_WIDTH,type PosterBox,type PosterEdit} from '@/lib/poster-renderer';

type Props={
 box:PosterBox;size:number;leading:number;visible:boolean;
 onChange:(patch:Partial<PosterEdit>)=>void;onClose:()=>void;returnToText?:()=>void;
};
const min=12,max=700;

export default function PosterSizeToolbar({box,size,leading,visible,onChange,onClose,returnToText}:Props){
 function apply(value:number){
  if(!Number.isFinite(value)||value<min||value>max||value===size)return;
  onChange({fontSize:value,leading:Math.max(1,Math.min(1000,leading/size*value)),fit:'wrap',scale:1});
 }
 function step(amount:number){
  apply(Math.max(min,Math.min(max,Math.round(size)+amount)));
  returnToText?.();
 }
 return <div className="poster-floating-type" role="group" aria-label="文字框字号" data-visible={visible||undefined}
  style={{left:`clamp(0px, calc(${(box.x+box.width/2)/POSTER_WIDTH*100}% - 120px), max(0px, calc(100% - 240px)))`,
   top:`calc(${Math.min(100,(box.y+box.height)/POSTER_HEIGHT*100)}% + 15px)`}}>
  <div className="poster-size-values">
   <button type="button" aria-label="减小所选文字字号" disabled={size<=min}
    onPointerDown={e=>{if(returnToText)e.preventDefault();}} onClick={()=>step(-2)}>−</button>
   <label>整框字号 <PosterNumberInput aria-label="所选文字字号 px" min={min} max={max} step="1"
    value={size} onValue={apply} onReturnToText={returnToText}/> px</label>
   <button type="button" aria-label="增大所选文字字号" disabled={size>=max}
    onPointerDown={e=>{if(returnToText)e.preventDefault();}} onClick={()=>step(2)}>＋</button>
  </div>
  <input type="range" aria-label="实时调整文字框字号" min={min} max={max} step="1"
   value={Math.round(size)} aria-valuetext={Math.round(size)+' px'} onChange={e=>apply(e.currentTarget.valueAsNumber)}
   onPointerUp={()=>{if(returnToText)requestAnimationFrame(returnToText);}}
   onKeyDown={e=>{if(returnToText&&(e.key==='Enter'||e.key==='Escape')){e.preventDefault();returnToText();}}}/>
  <button className="poster-floating-close" type="button" aria-label={returnToText?'完成文字编辑':'收起字号工具条'}
   onPointerDown={e=>{if(returnToText)e.preventDefault();}} onClick={e=>{if(!returnToText)e.currentTarget.blur();onClose();}}>
   {returnToText?'✓':'×'}
  </button>
 </div>;
}
