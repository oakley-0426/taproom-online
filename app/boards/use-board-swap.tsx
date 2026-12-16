'use client';

import {useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent} from 'react';
import {GripVertical} from 'lucide-react';
import {liftBoardPair} from './board-swap-motion';
import {rowSteps,slotSnapshot} from '@/lib/board-swap-input';
import type {BoardLiveRow, BoardOverview} from '@/lib/board-overview';

type Row=BoardLiveRow;
type Motion=ReturnType<typeof liftBoardPair>;
type Drag={
  motion?:Motion;pointer:number;row:Row;x:number;y:number;active:boolean;
  button:HTMLElement;direct:boolean;touch:boolean;hold?:number;travelled:boolean;dispose?:()=>void;
};
export type SwapControl={
  revision:number;
  disabled:boolean;
  saving:boolean;
  submit:(from:Row,to:Row)=>void;
  status?:string;
};

const populated=(row:Row)=>!!(row.current||row.waiting||row.reserve||row.plan?.nextBeerId);

export function useBoardSwap(boards:BoardOverview['boards'],control?:SwapControl) {
  const [source,setSource]=useState<Row|null>(null);
  const [over,setOver]=useState('');
  const [hint,setHint]=useState('');
  const drag=useRef<Drag|null>(null);
  const landing=useRef<{motion:NonNullable<Motion>;revision:number;steps:ReturnType<typeof rowSteps>}|null>(null);
  const skipClick=useRef(false);
  const frame=useRef(0);
  const clear=useCallback(()=>{
    const current=drag.current;
    drag.current=null;
    current?.dispose?.();
    current?.motion?.reset();
    cancelAnimationFrame(frame.current);
    if(current?.button.hasPointerCapture(current.pointer))current.button.releasePointerCapture(current.pointer);
    setSource(null);
    setOver('');
    setHint('');
  },[]);
  useLayoutEffect(()=>{
    const pending=landing.current;
    if(!pending||(control?.saving&&control.revision===pending.revision))return;
    landing.current=null;
    const moved=(from:Row,to:Row)=>{
      const now=boards.flatMap(board=>board.live).find(row=>row.slot.id===to.slot.id);
      return !!now&&JSON.stringify(slotSnapshot(now))===JSON.stringify({...slotSnapshot(from),slotId:to.slot.id});
    };
    pending.motion.reset(pending.steps.every(step=>moved(step.from,step.to)));
  },[boards,control?.revision,control?.saving]);
  useEffect(()=>{
    clear();
    const cancel=(event:KeyboardEvent)=>{if(event.key==='Escape')clear();};
    window.addEventListener('keydown',cancel);
    window.addEventListener('blur',clear);
    return ()=>{
      drag.current?.dispose?.();
      window.removeEventListener('keydown',cancel);
      window.removeEventListener('blur',clear);
      cancelAnimationFrame(frame.current);
    };
  },[clear,control?.revision,control?.disabled]);

  const rows=boards.flatMap(board=>board.live);
  function targetAt(x:number,y:number) {
    const id=document.elementFromPoint(x,y)?.closest<HTMLElement>('[data-slot-id]')?.dataset.slotId;
    return id?rows.find(row=>row.slot.id===id):undefined;
  }
  function invalid(from:Row,to?:Row) {
    if(!to||from.slot.id===to.slot.id)return '松开取消移动';
    if(to.slot.board!==from.slot.board)return '只能在同一酒板内移动';
    const steps=rowSteps(rows,from,to);
    if(!steps.length)return '酒板已变化，请重新拖动';
    const blocked=steps.find(step=>step.from.swapBlocked);
    if(blocked)return blocked.from.slot.id+' 含受限安排，请由店长调整';
    return '';
  }
  function finish(from:Row,to?:Row,motion?:Motion) {
    const error=invalid(from,to);
    clear();
    if(!error&&to&&control&&!control.disabled){
      if(motion){
        motion.drop(to.slot.id);
        landing.current={motion,revision:control.revision,steps:rowSteps(rows,from,to)};
      }
      control.submit(from,to);
    }else{
      motion?.reset();
      if(to&&to.slot.id!==from.slot.id)setHint(error);
    }
  }
  function preview() {
    const current=drag.current;
    if(!current?.active)return;
    const {x,y,row}=current;
    const target=targetAt(x,y),error=invalid(row,target);
    current.motion?.move(x,y,error?undefined:target?.slot.id);
    setOver(!error&&target?target.slot.id:'');
    if(error||!target)setHint(error);
    else {
      const distance=rows.indexOf(target)-rows.findIndex(item=>item.slot.id===row.slot.id);
      setHint(row.slot.id+' → '+target.slot.id+'，沿途 '+Math.abs(distance)+' 组主备款'+(distance>0?'上移':'下移')+'一位');
    }
    if(current.travelled&&(y<56||y>window.innerHeight-56)) {
      window.scrollBy(0,y<56?-9:9);
      frame.current=requestAnimationFrame(preview);
    }
  }
  function lift(current:Drag) {
    current.active=true;
    current.motion=liftBoardPair(current.button,current.x,current.y);
    skipClick.current=true;
    setSource(current.row);
  }
  function start(event:PointerEvent<HTMLElement>,row:Row) {
    if(!event.isPrimary||event.button!==0||drag.current)return;
    skipClick.current=false;
    if(!control||control.disabled||row.swapBlocked||!populated(row))return;
    // Capture on the original action so a plain click still opens its dialog.
    const card=event.currentTarget;
    const button=(event.target as Element).closest('button')??card;
    const direct=button.matches('.board-swap-handle'),touch=event.pointerType==='touch';
    button.setPointerCapture(event.pointerId);
    const current:Drag={pointer:event.pointerId,row,x:event.clientX,y:event.clientY,active:false,button,direct,touch,travelled:false};
    drag.current=current;
    if(touch&&!direct){
      // Quick swipes still scroll the page or board rail. Only a held card
      // owns the gesture. Keep the non-passive listener local to this touch.
      const lock=(e:TouchEvent)=>{if(current.active&&e.cancelable)e.preventDefault();};
      card.addEventListener('touchmove',lock,{passive:false});
      current.hold=window.setTimeout(()=>{
        if(drag.current!==current)return;
        lift(current);
        preview();
      },260);
      current.dispose=()=>{
        clearTimeout(current.hold);
        card.removeEventListener('touchmove',lock);
      };
    }
  }
  function move(event:PointerEvent<HTMLElement>) {
    const current=drag.current;
    if(!current||event.pointerId!==current.pointer)return;
    if(!current.travelled) {
      const dx=Math.abs(current.x-event.clientX),dy=Math.abs(current.y-event.clientY);
      if(Math.hypot(dx,dy)<(current.hold?9:6))return;
      if((current.hold&&!current.active)||(!current.direct&&event.pointerType==='mouse'&&dx>dy*2)){
        current.dispose?.();
        drag.current=null;
        return;
      }
      current.travelled=true;
      if(!current.active)lift(current);
    }
    event.stopPropagation();
    current.x=event.clientX;
    current.y=event.clientY;
    cancelAnimationFrame(frame.current);
    preview();
  }
  function end(event:PointerEvent<HTMLElement>) {
    const current=drag.current;
    if(!current||event.pointerId!==current.pointer)return;
    current.dispose?.();
    drag.current=null;
    if(current.active)finish(current.row,current.travelled?targetAt(event.clientX,event.clientY):undefined,current.motion);
  }
  function cardProps(row:Row) {
    if(!control||row.swapBlocked)return {};
    const cancel=(event:PointerEvent<HTMLElement>)=>{if(event.pointerId===drag.current?.pointer)clear();};
    return {
      'data-movable':!control.disabled&&populated(row)?'true':undefined,
      onPointerDown:(event:PointerEvent<HTMLElement>)=>start(event,row),
      onPointerMove:move,onPointerUp:end,onPointerCancel:cancel,onLostPointerCapture:cancel,
      onDragStart:(event:DragEvent<HTMLElement>)=>event.preventDefault(),
      onContextMenu:(event:MouseEvent<HTMLElement>)=>{if(drag.current?.touch)event.preventDefault();},
      onClickCapture:(event:MouseEvent<HTMLElement>)=>{
        if(event.detail>0&&skipClick.current){
          skipClick.current=false;
          event.preventDefault();
          event.stopPropagation();
        }
      },
    };
  }
  function select(row:Row) {
    if(source)return finish(source,row);
    if(!populated(row))return;
    setSource(row);
    setHint('已选 '+row.slot.id+'，点同板位号插入，再点原位取消');
  }
  function handle(row:Row) {
    if(!control||row.swapBlocked)return null;
    const id=row.slot.id;
    const active=source?.slot.id===id;
    return <button type="button" className="board-live-id board-swap-handle" data-swap-id={id}
      disabled={control.disabled||(!source&&!populated(row))}
      aria-pressed={active} aria-label={id+' 主款和备款一起移动'}
      title="拖到同板目标位，沿途主款和备款一起顺移。也可依次点击两个位号"
      onClick={()=>select(row)}>
      <GripVertical size={13} aria-hidden/><span>{id}</span>
    </button>;
  }
  function stateFor(row:Row){
    if(source?.slot.id===row.slot.id)return 'source';
    if(over===row.slot.id)return 'target';
    if(source&&!invalid(source,row))return 'available';
  }
  const message=control&&(hint||control.status||'拖动整行，主款和备款一起顺移。手机长按拖动');
  return {handle,cardProps,stateFor,message,clear};
}
