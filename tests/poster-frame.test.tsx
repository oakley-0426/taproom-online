import assert from 'node:assert/strict';
import {createElement} from 'react';
import {caretForOffset,closestStop,posterSelectionLayout} from '../lib/poster-text-selection';
import {renderToStaticMarkup} from 'react-dom/server';
import {posterResizeBox,type PosterResizeEdge} from '../lib/poster-drag';
import {posterTextLayout,POSTER_WIDTH,POSTER_HEIGHT,type PosterEdit,type PosterEdits} from '../lib/poster-renderer';
import {validPosterEdit,posterRuns} from '../lib/poster-typography';
import {currentPosterTemplates} from '../lib/poster-template-versions';
import {createPosterPsd} from '../lib/poster-psd';
import {preparationPosterDraftSignature} from '../lib/preparation-poster';
import PosterTextFrame from '../app/poster-text-frame';
function canvas(width:number,height:number){const ctx={font:'64px PosterBold',textBaseline:'',fillStyle:'',textAlign:'',letterSpacing:'',measureText:(text:string)=>({width:Array.from(text).length*Number(ctx.font.match(/([\d.]+)px/)?.[1]??64)*.85,actualBoundingBoxAscent:32,actualBoundingBoxDescent:8}),save(){},restore(){},translate(){},transform(){},scale(){},fillText(){},drawImage(){},fillRect(){},strokeRect(){}};return {width,height,getContext:()=>ctx} as unknown as HTMLCanvasElement;}
const original={x:300,y:400,width:600,height:200},viewport={width:450,height:771};
assert.deepEqual(posterResizeBox(original,'se',{x:20,y:10},viewport),{x:300,y:400,width:700,height:250});
assert.deepEqual(posterResizeBox(original,'nw',{x:20,y:10},viewport),{x:400,y:450,width:500,height:150});
assert.deepEqual(posterResizeBox(original,'w',{x:1000,y:0},viewport),{x:899,y:400,width:1,height:200},'Dragging through the opposite edge cannot invert the frame');
for(const edge of ['nw','n','ne','e','se','s','sw','w'] as PosterResizeEdge[]){for(const delta of [{x:-9999,y:-9999},{x:9999,y:9999}]){const box=posterResizeBox(original,edge,delta,viewport);assert(box.x>=0&&box.y>=0&&box.width>=1&&box.height>=1&&box.x+box.width<=POSTER_WIDTH&&box.y+box.height<=POSTER_HEIGHT);}}
assert.deepEqual(posterResizeBox(original,'se',{x:99,y:99},{width:0,height:0}),original);
let fieldsChecked=0;
for(const template of currentPosterTemplates){for(const field of template.fields){
 const edit:PosterEdit={text:'合成酒款中文资料需要完整换行',scale:1,color:field.color,fontSize:40,leading:50,width:260,height:1500,fit:'wrap'};
 const ctx=canvas(POSTER_WIDTH,POSTER_HEIGHT).getContext('2d')!,narrow=posterTextLayout(ctx,field,edit),wide=posterTextLayout(ctx,field,{...edit,width:700});
 assert(narrow.fits&&wide.fits,template.id+':'+field.key);assert.equal(narrow.size,40);assert.equal(wide.size,40);assert(narrow.lines.length>wide.lines.length,'Width alone controls wrapping, including title, tagline and price');
 assert.equal(narrow.lines.join(''),edit.text);assert.equal(wide.lines.join(''),edit.text);assert.equal(narrow.rows[0].parts[0].run.font,wide.rows[0].parts[0].run.font);assert.equal(narrow.rows[0].parts[0].run.fontSize,wide.rows[0].parts[0].run.fontSize);
 const short=posterTextLayout(ctx,field,{...edit,height:1});assert.equal(short.size,40);assert(!short.fits,'Height overflow is actionable and cannot silently reduce the font');
 const restored=JSON.parse(JSON.stringify(edit));assert(validPosterEdit(restored));assert.deepEqual(posterTextLayout(ctx,field,restored).lines,narrow.lines);fieldsChecked++;
}}
const template=currentPosterTemplates[0],field=template.fields.find(field=>field.key==='title')!,edit:PosterEdit={text:'合成酒款完整中文资料',scale:1,color:field.color,fontSize:40,leading:50,width:260,height:1000,fit:'wrap',offsetX:20,offsetY:-10};
const edits:PosterEdits=Object.fromEntries(template.fields.map(field=>[field.key,{text:'',scale:1,color:field.color,hidden:true,fit:'adapt'}]));edits.title=edit;
const ctx=canvas(POSTER_WIDTH,POSTER_HEIGHT).getContext('2d')!,layout=posterTextLayout(ctx,field,edit);
// The textarea uses UTF-16 offsets. The drawn caret follows actual wrapping,
 // grapheme clusters, alignment and the same transform as the poster.
const typing={...edit,text:'麦🍺A\n\n泡沫',width:1000,align:'right',affine:[1,-.06,0,1,4,8]};
const positions=posterSelectionLayout(ctx,field,typing);
const painted=posterTextLayout(ctx,field,typing);
assert.deepEqual(positions.matrix,painted.matrix);
assert.deepEqual(positions.rows.map(row=>row.stops.map(stop=>stop.offset)),[[0,1,3,4],[5],[6,7,8]]);
assert.equal(positions.rows[0].stops[0].x,painted.rows[0].left);
assert.equal(caretForOffset(positions.rows,5).row,positions.rows[1]);
assert.equal(closestStop(positions.rows[0],positions.rows[0].stops[2].x).offset,3);
assert(positions.rows.every(row=>row.bottom>row.top));
const psd=await createPosterPsd(template,edits,'',canvas(POSTER_WIDTH,POSTER_HEIGHT),{manifest:{layers:[{name:'合成背景',image:`/posters/layers/${template.sourceTemplateId}/0.webp`,x:0,y:0,width:1,height:1}]},createCanvas:canvas,loadImage:async()=>({width:1,height:1}) as HTMLImageElement});
const exported=psd.children?.find(layer=>layer.name==='可编辑文字')?.children?.find(layer=>layer.name===field.label);
assert.equal(exported?.text?.text,layout.lines.join('\n'));assert.equal(exported?.text?.style?.fontSize,40);assert.equal(exported?.text?.style?.font?.name,layout.rows[0].parts[0].run.fontName);assert.equal(exported?.canvas?.width,340);assert.equal(exported?.canvas?.height,1080,'PSD bitmap frame preserves saved width and height');
assert.notEqual(preparationPosterDraftSignature({edits}),preparationPosterDraftSignature({edits:{...edits,title:{...edit,width:700}}}),'Resizing invalidates the archived preparation signature');
// Original mixed-script source text must keep the row-level source font runs
// after automatic wraps are inserted into the editable PSD text string.
const mixedTemplate=currentPosterTemplates.find(template=>template.fields.some(field=>field.typography?.runs.some(run=>run.font!==field.font)))!,mixedField=mixedTemplate.fields.find(field=>field.typography?.runs.some(run=>run.font!==field.font))!;
const mixedEdit:PosterEdit={text:mixedField.typography!.referenceText,scale:1,color:mixedField.color,fontSize:40,leading:50,width:260,height:2000,fit:'wrap'},mixedLayout=posterTextLayout(ctx,mixedField,mixedEdit);
assert(mixedLayout.fits);const mixedEdits:PosterEdits=Object.fromEntries(mixedTemplate.fields.map(field=>[field.key,{text:'',scale:1,color:field.color,hidden:true,fit:'adapt'}]));mixedEdits[mixedField.key]=mixedEdit;
const mixedPsd=await createPosterPsd(mixedTemplate,mixedEdits,'',canvas(POSTER_WIDTH,POSTER_HEIGHT),{manifest:{layers:[{name:'合成混排背景',image:`/posters/layers/${mixedTemplate.sourceTemplateId}/0.webp`,x:0,y:0,width:1,height:1}]},createCanvas:canvas,loadImage:async()=>({width:1,height:1}) as HTMLImageElement});
const mixedText=mixedPsd.children?.find(layer=>layer.name==='可编辑文字')?.children?.find(layer=>layer.name===mixedField.label)?.text;
const expectedFonts=mixedLayout.lines.flatMap(line=>posterRuns(mixedLayout.field,line,mixedLayout.size,mixedEdit).map(run=>run.fontName));assert.deepEqual(mixedText?.styleRuns?.map(run=>run.style.font?.name),expectedFonts);assert.equal(mixedText?.styleRuns?.reduce((sum,run)=>sum+run.length,0),mixedText?.text.length);
const markup=renderToStaticMarkup(createElement(PosterTextFrame,{field,edit,canvas:()=>null,onChange:()=>{},onCommit:()=>{}}));
assert.equal((markup.match(/class="poster-resize-handle /g)||[]).length,8);assert(markup.includes('所选文字字号 px'));assert(markup.includes('poster-floating-type'));
console.log(`PASS: eight resize directions stay within canvas without inverted geometry; ${fieldsChecked} text frames retain font/size, wrap, restore and flag height overflow; editable PSD shares rows, font and saved frame; floating controls render.`);
