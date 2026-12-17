import {moveSteps} from '@/lib/board-swap-input';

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

// Keep the hit areas fixed. Use rail coordinates so a card can cross a
// gutter, and keep following the pointer as off-screen boards scroll in.
export function liftBoardPair(handle:HTMLElement,startX:number,startY:number) {
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const container=handle.closest<HTMLElement>('.board-live-rail');
  if(!container)return;
  const rail=container;
  const origin=rail.getBoundingClientRect(),left=rail.scrollLeft;
  const lists=Array.from(rail.querySelectorAll<HTMLElement>('.board-live-slots'),list=>{
    const box=list.getBoundingClientRect();
    return {list,x:box.left-origin.left+left,y:box.top-origin.top,width:box.width};
  });
  const items=lists.flatMap(column=>
    Array.from(column.list.querySelectorAll<HTMLElement>(':scope > [data-slot-id]'),track=>{
      const box=track.getBoundingClientRect(),top=box.top-origin.top;
      return {track,column,id:track.dataset.slotId!,card:track.querySelector<HTMLElement>('.board-live-card')!,
        badge:track.querySelector<HTMLElement>('.board-swap-handle'),
        top,height:box.height,placed:top,dx:spring(),dy:spring()};
    })
  );
  const picked=items.find(item=>item.track.contains(handle));
  if(!picked||items.some(item=>!item.card))return;
  const source=picked;
  for(const item of items){
    for(const animation of item.card.getAnimations())if(animation.id==='board-landing')animation.cancel();
  }
  const gripY=startY-origin.top-source.top;
  let destination:typeof source|undefined;
  let arrivals=new Map<typeof source,typeof source>();
  let well=source.column;
  const gap=spring(source.top);
  let frame=0,last=0;
  rail.dataset.dragging='true';
  for(const {list} of lists)list.dataset.motion='lift';
  source.track.dataset.floating='true';
  source.card.dataset.route=source.id;
  const at=(x:number,y:number)=>x+'px '+y+'px';
  function placeWell(){
    well.list.dataset.well='true';
    well.list.style.setProperty('--well-top',gap.value-well.y+'px');
    well.list.style.setProperty('--well-height',source.height+'px');
  }
  function removeWell(){
    delete well.list.dataset.well;
    well.list.style.removeProperty('--well-top');
    well.list.style.removeProperty('--well-height');
  }
  placeWell();

  function tick(now:number) {
    frame=0;
    if(!rail.isConnected)return;
    const dt=Math.max(0,Math.min(.08,(now-last)/1000));
    last=now;
    let moving=advance(gap,dt);
    well.list.style.setProperty('--well-top',gap.value-well.y+'px');
    for(const item of items){
      if(item===source)continue;
      if(advance(item.dx,dt))moving=true;
      if(advance(item.dy,dt))moving=true;
      item.card.style.translate=at(item.dx.value,item.dy.value);
    }
    if(moving)frame=requestAnimationFrame(tick);
    else delete rail.dataset.sliding;
  }
  function glide(centre?:number) {
    for(const item of items){
      if(item===source)continue;
      const column=(arrivals.get(item)??item).column;
      // Make room progressively as the floating tile crosses a seam.
      const distance=item.placed+item.height/2-(centre??gap.goal+source.height/2);
      const reach=(source.height+item.height)/2+14;
      const ratio=Math.min(1,Math.abs(distance)/reach);
      const give=centre===undefined||column!==well?0:Math.sign(distance)*6*Math.sin(Math.PI*ratio);
      item.dx.goal=column.x-item.column.x;
      item.dy.goal=item.placed-item.top+give;
    }
    if(!frame){
      last=performance.now();
      rail.dataset.sliding='true';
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
    const cross=next&&next.column!==source.column;
    const steps=next?moveSteps(items,source,next,cross?'exchange':'insert'):[];
    arrivals=new Map(steps.map(({from,to})=>[from,to]));
    const occupants=new Map(steps.map(({from,to})=>[to,from]));
    for(const {from,to} of steps){
      if(from!==source)from.track.dataset.replacing='true';
      if(from.badge)from.badge.dataset.previewId=to.id;
    }
    source.card.dataset.route=next?source.id+(cross?' ↔ ':' → ')+next.id:source.id;
    // Reflow each column at natural card heights. Only the contents move,
    // so a tall incoming row cannot change the position under the pointer.
    const column=(next??source).column;
    if(column!==well)removeWell();
    const tops=new Map(lists.map(list=>[list,list.y]));
    for(const position of items){
      const item=occupants.get(position)??position;
      const top=tops.get(position.column)!;
      item.placed=top;
      if(item===source)gap.goal=top;
      tops.set(position.column,top+item.height);
    }
    for(const [col,bottom] of tops)col.list.style.height=bottom-col.y+'px';
    if(column!==well){
      well=column;
      gap.value=gap.goal;
      gap.velocity=0;
      placeWell();
    }
  }
  function move(x:number,y:number,slot?:string) {
    arrange(slot);
    const bounds=rail.getBoundingClientRect();
    const scroll=rail.scrollLeft;
    const width=source.column.width;
    // Keep the old slight horizontal give for vertical moves. Across the
    // gutter the lifted card follows the pointer, then centres on the board.
    const travel=x-startX+scroll-left;
    const pointerX=x-bounds.left+scroll;
    const follow=Math.min(1,Math.max(0,(Math.abs(travel)-24)/(width*.42)));
    const centred=pointerX-width/2;
    const magnet=destination?Math.max(0,1-Math.abs(centred-well.x)/(width*.52)):0;
    const aim=centred+(well.x-centred)*magnet;
    const natural=source.column.x+Math.max(-8,Math.min(8,travel*.08));
    const cardX=Math.max(scroll,Math.min(scroll+bounds.width-width,natural+(aim-natural)*follow));
    const pointer=y-bounds.top;
    const progress=Math.min(1,Math.abs(pointer-source.top-gripY)/(source.height*.55));
    let top=pointer-gripY-(source.height/2-gripY)*progress-4;
    if(destination){
      const distance=Math.abs((pointer-destination.top)/destination.height-.5)*2;
      top+=(gap.goal-top)*Math.max(0,1-distance)*.85;
    }
    top=Math.max(well.y-4,Math.min(well.y+well.list.offsetHeight-source.height-2,top));
    source.card.style.translate=at(cardX-source.column.x,top-source.top);
    glide(top+source.height/2);
  }
  function drop(slot:string) {
    arrange(slot);
    for(const {list} of lists)list.dataset.motion='drop';
    source.card.style.translate=at(well.x-source.column.x,gap.goal-source.top);
    glide();
  }
  function reset(saved=false) {
    cancelAnimationFrame(frame);
    delete rail.dataset.sliding;
    // React may already have rendered the saved data. Match the previous
    // visual offsets to the new occupants before removing the translations.
    const offsets=items.map(item=>{
      const [x=0,y=0]=getComputedStyle(item.card).translate.split(' ').map(v=>parseFloat(v)||0);
      return {item,x:item.column.x+x,y:item.top+y};
    });
    removeWell();
    for(const {list} of lists){
      delete list.dataset.motion;
      list.style.removeProperty('height');
    }
    delete rail.dataset.dragging;
    delete source.track.dataset.floating;
    delete source.card.dataset.route;
    clearPreview();
    for(const {card} of items)card.style.removeProperty('translate');
    if(!rail.isConnected||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const bounds=rail.getBoundingClientRect();
    for(const offset of offsets){
      const {item}=offset;
      const landing=saved?(arrivals.get(item)??item):item;
      const box=landing.track.getBoundingClientRect();
      const x=offset.x-(box.left-bounds.left+rail.scrollLeft);
      const y=offset.y-(box.top-bounds.top);
      const lifted=item===source;
      if(!lifted&&Math.abs(x)<.5&&Math.abs(y)<.5)continue;
      landing.card.animate([
        {transform:'translate3d('+x+'px,'+y+'px,0) scale('+(lifted ? .977 : 1)+')',
         opacity:lifted ? .9 : 1,boxShadow:lifted?'0 9px 25px #233a3033':'none',borderRadius:lifted?'12px':'0'},
        {transform:'none',opacity:1,boxShadow:'none',borderRadius:'0'}
      ],{id:'board-landing',duration:lifted?220:185,easing:'cubic-bezier(.2,.8,.25,1)'});
    }
  }
  return {move,drop,reset};
}
