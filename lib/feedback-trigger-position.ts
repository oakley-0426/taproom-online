export type FeedbackRect={x:number;y:number;width:number;height:number};
type Viewport={x:number;y:number;width:number;height:number};
const overlaps=(a:FeedbackRect,b:FeedbackRect,gap=0)=>a.x<b.x+b.width+gap&&a.x+a.width>b.x-gap&&a.y<b.y+b.height+gap&&a.y+a.height>b.y-gap;

/** Keep the default corner unless it covers a control. Prefer moving up on the same edge. */
export function feedbackTriggerOffset(base:FeedbackRect,viewport:Viewport,controls:FeedbackRect[],gap=8){
 const left=viewport.x+gap,top=viewport.y+gap,right=viewport.x+viewport.width-gap,bottom=viewport.y+viewport.height-gap;
 const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(Math.max(min,max),value));
 const initial={...base,x:clamp(base.x,left,right-base.width),y:clamp(base.y,top,bottom-base.height)};
 if(!controls.some(rect=>overlaps(initial,rect)))return {x:base.x-initial.x,y:base.y-initial.y};
 const columns=[initial.x,left].filter((x,index,list)=>list.indexOf(x)===index);
 let fallback=initial,leastOverlap=Infinity;
 for(const x of columns){
  const nearby=controls.filter(rect=>x<rect.x+rect.width+gap&&x+base.width>rect.x-gap);
  const positions=[initial.y,...nearby.map(rect=>rect.y-base.height-gap),top].filter(y=>y>=top&&y<=initial.y).sort((a,b)=>b-a);
  for(const y of positions){
   const candidate={...base,x,y};
   if(!nearby.some(rect=>overlaps(candidate,rect,gap)))return {x:base.x-x,y:base.y-y};
   const covered=nearby.reduce((area,rect)=>area+Math.max(0,Math.min(x+base.width,rect.x+rect.width)-Math.max(x,rect.x))*Math.max(0,Math.min(y+base.height,rect.y+rect.height)-Math.max(y,rect.y)),0);
   if(covered<leastOverlap){leastOverlap=covered;fallback=candidate;}
  }
 }
 // A viewport completely filled by controls has no collision-free corner.
 // Keep the launcher visible at the least-covered candidate instead of moving it off screen.
 return {x:base.x-fallback.x,y:base.y-fallback.y};
}
