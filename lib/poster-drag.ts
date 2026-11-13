import {POSTER_WIDTH,POSTER_HEIGHT} from './poster-renderer';
export function posterDragOffset(box:{x:number;y:number;width:number;height:number},start:{offsetX:number;offsetY:number},delta:{x:number;y:number},viewport:{width:number;height:number}){
 if(viewport.width<=0||viewport.height<=0)return start;
 const clamp=(v:number,min:number,max:number)=>Math.round(Math.max(min,Math.min(Math.max(min,max),v))*100)/100;
 return {offsetX:clamp(start.offsetX+delta.x*POSTER_WIDTH/viewport.width,-box.x,POSTER_WIDTH-box.x-box.width),offsetY:clamp(start.offsetY+delta.y*POSTER_HEIGHT/viewport.height,-box.y,POSTER_HEIGHT-box.y-box.height)};
}

export type PosterResizeEdge='n'|'ne'|'e'|'se'|'s'|'sw'|'w'|'nw';
/** Resize geometry only. Typography remains an independent editor value. */
export function posterResizeBox(box:{x:number;y:number;width:number;height:number},edge:PosterResizeEdge,delta:{x:number;y:number},viewport:{width:number;height:number}){
 const bounded=(value:number,min:number,max:number)=>Math.round(Math.max(min,Math.min(max,value))*100)/100;
 const dx=viewport.width>0?delta.x*POSTER_WIDTH/viewport.width:0,dy=viewport.height>0?delta.y*POSTER_HEIGHT/viewport.height:0;
 const left=bounded(box.x,0,POSTER_WIDTH-1),top=bounded(box.y,0,POSTER_HEIGHT-1),right=bounded(box.x+box.width,left+1,POSTER_WIDTH),bottom=bounded(box.y+box.height,top+1,POSTER_HEIGHT);
 const x=edge.includes('w')?bounded(left+dx,0,right-1):left,y=edge.includes('n')?bounded(top+dy,0,bottom-1):top;
 const endX=edge.includes('e')?bounded(right+dx,x+1,POSTER_WIDTH):right,endY=edge.includes('s')?bounded(bottom+dy,y+1,POSTER_HEIGHT):bottom;
 return {x,y,width:Math.round((endX-x)*100)/100,height:Math.round((endY-y)*100)/100};
}
