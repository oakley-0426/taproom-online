import {insertionSteps} from '@/lib/board-swap-input';

const spring=(value=0)=>({value,goal:value,velocity:0});
// Exact critically damped step. A reversal keeps its velocity, and the
// result is independent of whether the display is running at 60 or 120 Hz.
function advance(point:ReturnType<typeof spring>,seconds:number) {
  const frequency=34,offset=point.value-point.goal,decay=Math.exp(-frequency*seconds);
  const travel=(point.velocity+frequency*offset)*seconds;
  point.value=point.goal+(offset+travel)*decay;
  point.velocity=(point.velocity-frequency*travel)*decay;
  if(Math.abs(point.value-point.goal)<.12&&Math.abs(point.velocity)<5){
    point.value=point.goal;
    point.velocity=0;
    return false;
  }
  return true;
}

// Keep the five hit areas still. Only the cards inside them move. This lets a
// pointer cross a moving neighbour without picking it up a second time.
export function liftBoardPair(handle:HTMLElement,startX:number,startY:number) {
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const container=handle.closest<HTMLElement>('.board-live-slots');
  if(!container)return;
  const list=container;
  const origin=list.getBoundingClientRect();
  const items=Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-slot-id]')).map(track=>{
    const box=track.getBoundingClientRect();
    return {track,id:track.dataset.slotId!,card:track.querySelector<HTMLElement>('.board-live-card')!,
      badge:track.querySelector<HTMLElement>('.board-swap-handle'),
      top:box.top-origin.top,height:box.height,placed:box.top-origin.top,slide:spring()};
  });
  const picked=items.find(item=>item.track.contains(handle));
  if(!picked||items.some(item=>!item.card))return;
  const source=picked;
  for(const item of items){
    for(const animation of item.card.getAnimations())if(animation.id==='board-landing')animation.cancel();
  }
  const gripY=startY-origin.top-source.top;
  let destination:typeof source|undefined;
  let arrivals=new Map<typeof source,typeof source>();
  const gap=spring(source.top);
  let frame=0,last=0;
  list.dataset.motion='lift';
  source.track.dataset.floating='true';
  list.style.setProperty('--well-height',source.height+'px');
  list.style.setProperty('--well-top',source.top+'px');
  source.card.dataset.route=source.id;
  const at=(y:number)=>'0px '+y+'px';

  function tick(now:number) {
    frame=0;
    if(!list.isConnected)return;
    const dt=Math.max(0,Math.min(.08,(now-last)/1000));
    last=now;
    let moving=advance(gap,dt);
    list.style.setProperty('--well-top',gap.value+'px');
    for(const item of items){
      if(item===source)continue;
      if(advance(item.slide,dt))moving=true;
      item.card.style.translate=at(item.slide.value);
    }
    if(moving)frame=requestAnimationFrame(tick);
    else delete list.dataset.sliding;
  }
  function glide(centre?:number) {
    for(const item of items){
      if(item===source)continue;
      // Make room progressively as the floating tile crosses a seam.
      const distance=item.placed+item.height/2-(centre??gap.goal+source.height/2);
      const reach=(source.height+item.height)/2+14;
      const ratio=Math.min(1,Math.abs(distance)/reach);
      const give=centre===undefined?0:Math.sign(distance)*6*Math.sin(Math.PI*ratio);
      item.slide.goal=item.placed-item.top+give;
    }
    if(!frame){
      last=performance.now();
      list.dataset.sliding='true';
      frame=requestAnimationFrame(tick);
    }
  }
  function clearPreview() {
    for(const item of arrivals.keys()){
      delete item.track.dataset.replacing;
      if(item.badge)delete item.badge.dataset.previewId;
    }
  }
  function arrange(slot?:string) {
    const next=items.find(item=>item.id===slot);
    if(next===destination)return;
    clearPreview();
    destination=next;
    const steps=next?insertionSteps(items,source,next):[];
    arrivals=new Map(steps.map(({from,to})=>[from,to]));
    const occupants=new Map(steps.map(({from,to})=>[to,from]));
    for(const {from,to} of steps){
      if(from!==source)from.track.dataset.replacing='true';
      if(from.badge)from.badge.dataset.previewId=to.id;
    }
    source.card.dataset.route=next?source.id+' → '+next.id:source.id;
    // Reflow at natural heights. Only the crossed rows move, even when
    // a compact empty row is between two taller main/reserve cards.
    let top=0;
    for(const position of items){
      const item=occupants.get(position)??position;
      item.placed=top;
      if(item===source)gap.goal=top;
      top+=item.height;
    }
  }
  function move(x:number,y:number,slot?:string) {
    arrange(slot);
    const bounds=list.getBoundingClientRect();
    const margin=Math.min(8,bounds.width*.01);
    const horizontal=Math.max(-margin,Math.min(margin,(x-startX)*.08));
    // Keep the grip under the pointer on pickup, then centre the tile.
    // Draw it gently into the well even when the destination is shorter.
    const pointer=y-bounds.top;
    const progress=Math.min(1,Math.abs(pointer-source.top-gripY)/(source.height*.55));
    let top=pointer-gripY-(source.height/2-gripY)*progress-4;
    if(destination){
      const distance=Math.abs((pointer-destination.top)/destination.height-.5)*2;
      top+=(gap.goal-top)*Math.max(0,1-distance)*.85;
    }
    top=Math.max(-4,Math.min(bounds.height-source.height-2,top));
    source.card.style.translate=horizontal+'px '+(top-source.top)+'px';
    glide(top+source.height/2);
  }
  function drop(slot:string) {
    arrange(slot);
    list.dataset.motion='drop';
    source.card.style.translate=at(gap.goal-source.top);
    glide();
  }
  function reset(saved=false) {
    cancelAnimationFrame(frame);
    delete list.dataset.sliding;
    // React can replace the contents in the middle of a transition. Measure
    // the visual offsets first, then hand them to the matching saved cards.
    const offsets=items.map(item=>{
      const [x=0,y=0]=getComputedStyle(item.card).translate.split(' ').map(v=>parseFloat(v)||0);
      return {item,x,y:item.top+y};
    });
    delete list.dataset.motion;
    list.style.removeProperty('--well-height');
    list.style.removeProperty('--well-top');
    delete source.track.dataset.floating;
    delete source.card.dataset.route;
    clearPreview();
    for(const {card} of items)card.style.removeProperty('translate');
    if(!list.isConnected||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const top=list.getBoundingClientRect().top;
    for(const offset of offsets){
      const {item,x}=offset;
      const landing=saved?(arrivals.get(item)??item):item;
      const y=offset.y-(landing.track.getBoundingClientRect().top-top);
      const lifted=item===source;
      if(!lifted&&Math.abs(y)<.5)continue;
      landing.card.animate([
        {transform:'translate3d('+x+'px,'+y+'px,0) scale('+(lifted ? .977 : 1)+')',
         opacity:lifted ? .9 : 1,boxShadow:lifted?'0 9px 25px #233a3033':'none',borderRadius:lifted?'12px':'0'},
        {transform:'none',opacity:1,boxShadow:'none',borderRadius:'0'}
      ],{id:'board-landing',duration:lifted?220:185,easing:'cubic-bezier(.2,.8,.25,1)'});
    }
  }
  return {move,drop,reset};
}
