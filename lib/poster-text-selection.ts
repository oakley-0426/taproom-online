import {posterTextLayout,type PosterField,type PosterEdit} from './poster-renderer';
import {canvasFont} from './poster-typography';

type Stop={offset:number;x:number};
export type EditorRow={stops:Stop[];top:number;bottom:number};
const graphemes=new Intl.Segmenter(undefined,{granularity:'grapheme'});

/** Read caret stops in the same coordinate system as drawPosterText. Offsets
 * refer to the original textarea value, even where the layout trims or wraps. */
export function posterSelectionLayout(ctx:CanvasRenderingContext2D,field:PosterField,edit:PosterEdit){
 const layout=posterTextLayout(ctx,field,edit);
 const rows:EditorRow[]=[];
 let cursor=0;
 for(const [i,row] of layout.rows.entries()){
  const first=row.parts[0]?.sourceText[0];
  if(first&&!/\s/u.test(first))while(cursor<edit.text.length&&/\s/u.test(edit.text[cursor]))cursor++;
  const stops:Stop[]=[{offset:cursor,x:row.left}];
  const base=layout.baseline+i*layout.leading*(layout.field.typography?.verticalScale??1);
  let top=Infinity,bottom=-Infinity;
  for(const part of row.parts){
   const run=part.run;
   ctx.font=canvasFont(run.font,run.fontSize,run.fauxBold,run.fauxItalic);
   ctx.letterSpacing=run.tracking/1000*run.fontSize+'px';
   const metrics=ctx.measureText(part.text),height=run.fontSize*run.verticalScale;
   const baseline=layout.baseline+i*layout.leading*run.verticalScale-(run.baselineShift??0);
   top=Math.min(top,baseline-Math.max(height*.78,metrics.actualBoundingBoxAscent*run.verticalScale));
   bottom=Math.max(bottom,baseline+Math.max(height*.12,metrics.actualBoundingBoxDescent*run.verticalScale));
   let prefix='';
   for(const {segment} of graphemes.segment(part.sourceText)){
    // A normalized single-line field can display a space in place of a newline.
    if(!/\s/u.test(segment)&&!edit.text.startsWith(segment,cursor)){
     const next=edit.text.indexOf(segment,cursor);
     if(next>=0){cursor=next;stops[stops.length-1].offset=cursor;}
    }
    prefix+=part.sourceText===part.text?segment:segment.toUpperCase();
    cursor=Math.min(edit.text.length,cursor+segment.length);
    stops.push({offset:cursor,x:row.left+part.x+ctx.measureText(prefix).width*run.horizontalScale});
   }
  }
  if(!row.parts.length){top=base-layout.size*.8;bottom=base+layout.size*.2;}
  rows.push({stops,top,bottom});
  // An explicit empty line owns its own insertion point. A soft wrap does not consume a character.
  if(edit.text[cursor]==='\n')cursor++;
 }
 return {rows,matrix:layout.matrix,field:layout.field,size:layout.size,leading:layout.leading};
}

export function caretForOffset(rows:EditorRow[],offset:number){
 // At a soft break, put the caret on the new line.
 const row=rows.findLast(item=>item.stops[0].offset<=offset)??rows[0];
 const stop=row.stops.findLast(item=>item.offset<=offset)??row.stops[0];
 return {row,x:stop.x};
}

export function closestStop(row:EditorRow,x:number){
 return row.stops.reduce((best,next)=>Math.abs(next.x-x)<Math.abs(best.x-x)?next:best);
}
