/** Shared grid geometry. Gesture previews never mutate the saved widget array. */
export const widgetWidths=['small','medium','wide','full'] as const;
export type WidgetWidth=typeof widgetWidths[number];
export type GridWidget={id:string;width:WidgetWidth;height:number};
export type GridRect={id:string;x:number;y:number;width:number;height:number};
export const gridHeight=(height:number)=>Math.max(2,Math.min(6,Math.round(Number.isFinite(height)?height:3)));
export function gridSpan(width:WidgetWidth,columns:number){
 if(columns<=2)return 2;
 return (columns<=6?{small:2,medium:3,wide:5,full:6}:{small:3,medium:6,wide:9,full:12})[width]||columns;
}
export function reorderWidget<T extends GridWidget>(items:readonly T[],id:string,targetId:string,after=false):T[]{
 const from=items.findIndex(item=>item.id===id),target=items.findIndex(item=>item.id===targetId);
 if(from<0||target<0||from===target)return [...items];
 const result=items.filter(item=>item.id!==id),at=result.findIndex(item=>item.id===targetId)+(after?1:0);
 result.splice(at,0,items[from]);return result;
}
/** Matches CSS Grid's ordered row auto-placement, including taller occupied cells. */
export function gridLayout(items:readonly GridWidget[],columns:number,width:number,gap:number,rowHeight:number):GridRect[]{
 const occupied=new Set<string>(),unit=(width-gap*(columns-1))/columns,result:GridRect[]=[];let row=0,column=0;
 for(const item of items){
  const span=gridSpan(item.width,columns),height=gridHeight(item.height);
  const fits=()=>{if(column+span>columns)return false;for(let y=row;y<row+height;y++)for(let x=column;x<column+span;x++)if(occupied.has(y+':'+x))return false;return true;};
  while(!fits()){column++;if(column>=columns){column=0;row++;}}
  result.push({id:item.id,x:column*(unit+gap),y:row*(rowHeight+gap),width:unit*span+gap*(span-1),height:rowHeight*height+gap*(height-1)});
  for(let y=row;y<row+height;y++)for(let x=column;x<column+span;x++)occupied.add(y+':'+x);
  column+=span;
 }
 return result;
}
export function resizeWidget<T extends GridWidget>(item:T,dx:number,dy:number,columns:number,width:number,gap:number,rowHeight:number):T{
 const unit=(width-gap*(columns-1))/columns,currentSpan=gridSpan(item.width,columns),wanted=currentSpan+dx/(unit+gap);
 let nextWidth=item.width;
 if(columns>2&&Math.abs(dx)>Math.max(12,(unit+gap)*.45))nextWidth=widgetWidths.reduce((best,value)=>Math.abs(gridSpan(value,columns)-wanted)<Math.abs(gridSpan(best,columns)-wanted)?value:best,item.width);
 return {...item,width:nextWidth,height:gridHeight(item.height+dy/(rowHeight+gap))};
}
export function widgetDropTarget(rects:readonly GridRect[],point:{x:number;y:number},exclude:string):{id:string;after:boolean}|null{
 const available=rects.filter(rect=>rect.id!==exclude);if(!available.length)return null;
 const inside=available.find(rect=>point.x>=rect.x&&point.x<=rect.x+rect.width&&point.y>=rect.y&&point.y<=rect.y+rect.height);
 const target=inside||available.reduce((best,rect)=>{const distance=(r:GridRect)=>Math.hypot(Math.max(r.x-point.x,0,point.x-r.x-r.width),Math.max(r.y-point.y,0,point.y-r.y-r.height));return distance(rect)<distance(best)?rect:best;});
 const vertical=(point.y-target.y)/target.height;
 return {id:target.id,after:vertical>.7?true:vertical<.3?false:point.x>target.x+target.width/2};
}
export function gestureActivated(dx:number,dy:number,pointerType:string){return Math.hypot(dx,dy)>=(pointerType==='touch'?12:7);}
