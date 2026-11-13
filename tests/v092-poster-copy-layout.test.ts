import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {currentPosterTemplates} from '../lib/poster-template-versions';
import {fitPosterText,copyConstraint,copyTextProblem,posterLeadingRatio} from '../lib/poster-layout';
import {posterTextLayout,drawPosterText,POSTER_WIDTH,POSTER_HEIGHT,type PosterEdits} from '../lib/poster-renderer';
import {createPosterPsd} from '../lib/poster-psd';
import {makeCopyRequest,restorePosterCopyDraft,type PosterBrief,type PosterCopyDraft} from '../lib/poster-copy';
import {preparationPosterDraftSignature} from '../lib/preparation-poster';
import PosterCopyOptions from '../app/poster-copy-options';
function canvas(width:number,height:number){
 const ctx={font:'64px PosterBold',textBaseline:'',fillStyle:'',textAlign:'',letterSpacing:'',measureText:(text:string)=>({width:Array.from(text).length*Number(ctx.font.match(/([\d.]+)px/)?.[1]??64)*.85,actualBoundingBoxAscent:50}),save(){},restore(){},translate(){},transform(){},scale(){},fillText(){},drawImage(){},fillRect(){},strokeRect(){}};
 return {width,height,getContext:()=>ctx} as unknown as HTMLCanvasElement;
}
const samples=[{text:'碰杯',lines:1},{text:'杯沿吹过一阵风',lines:1},{text:'今天慢一点\n一起聊一杯',lines:2},{text:'Active Low 2026\n混排：一杯 5%!',lines:2}];
let checked=0;
for(const template of currentPosterTemplates){
 const field=template.fields.find(field=>field.key==='headline')!,tagline=template.fields.find(field=>field.key==='tagline')!,before=JSON.stringify(template),ctx=canvas(POSTER_WIDTH,POSTER_HEIGHT).getContext('2d')!;
 assert.equal(copyConstraint(field).maxLines,1);assert.equal(copyConstraint(tagline).maxLines,1);
 for(const sample of samples){
  // Old drafts and a manual pixel size both stay compatible: headline source
  // sizes are caps, while the same original geometry holds every row.
  const edit={text:sample.text,scale:1,color:field.color,fit:'source' as const},layout=posterTextLayout(ctx,field,edit);
  assert(layout.fits,`${template.id}: ${sample.text}`);assert.equal(layout.lines.length,sample.lines,`${template.id}: row count`);
  assert.deepEqual({x:layout.field.x,y:layout.field.y,width:layout.field.width,height:layout.field.height},{x:field.x,y:field.y,width:field.width,height:field.height});
  for(const row of layout.rows)assert(row.width<=field.width+2);
  const type=layout.field.typography!,height=(type.glyphRatio+(layout.lines.length-1)*posterLeadingRatio(layout.field))*layout.size*type.verticalScale;assert(height<=field.height+2);
  const edits:PosterEdits=Object.fromEntries(template.fields.map(field=>[field.key,{text:'',scale:1,color:field.color,hidden:true,fit:'adapt' as const}]));edits.headline=edit;
  const psd=await createPosterPsd(template,edits,'',canvas(POSTER_WIDTH,POSTER_HEIGHT),{manifest:JSON.parse(readFileSync('public'+template.layerManifest,'utf8')),createCanvas:canvas,loadImage:async()=>({width:1,height:1}) as HTMLImageElement});
  const text=psd.children?.find(layer=>layer.name==='可编辑文字')?.children?.find(layer=>layer.name===field.label)?.text;
  assert(text);assert.equal(text.text,layout.lines.join('\n'));assert.equal(text.style?.fontSize,layout.rows[0].parts[0].run.fontSize);assert.equal(text.styleRuns?.reduce((sum,run)=>sum+run.length,0),text.text.length,'All native PSD characters stay editable');
  assert.deepEqual(drawPosterText(ctx,field,edit).lines,layout.lines);checked++;
 }
 const enlarged=posterTextLayout(ctx,field,{text:'大字号\n保留行距',scale:1,color:field.color,fontSize:700,leading:1});assert(enlarged.fits);assert.equal(enlarged.lines.length,2);assert(enlarged.leading>=enlarged.size*1.05);for(const row of enlarged.rows)for(const part of row.parts)assert.equal(part.run.leading,enlarged.leading,'PSD run and preview share the minimum readable row spacing');
 const tooMany='第一行\n第二行\n第三行',bad=posterTextLayout(ctx,field,{text:tooMany,scale:1,color:field.color});assert(!bad.fits);assert.equal(bad.lines.join('\n'),tooMany);assert.match(copyTextProblem(field,tooMany),/最多1行/);
 const extreme=fitPosterText(field,'长'.repeat(500),1,(text,size)=>text.length*size);assert(!extreme.fits);assert.equal(extreme.lines.join(''),'长'.repeat(500));
 const empty=posterTextLayout(ctx,field,{text:'',scale:1,color:field.color});assert(empty.fits);assert.deepEqual(empty.lines,['']);
 assert.deepEqual(posterTextLayout(ctx,tagline,{text:'一起\n碰杯',scale:1,color:tagline.color,fit:'adapt'}).lines,['一起 碰杯']);assert.equal(JSON.stringify(template),before,'Fitting text never mutates template geometry or typography');
}
const candidate={id:'first',title:'第一套',copy:{headline:'过长的文案仍可采用后调整',taste:'今日\n慢饮',tagline:'来坐坐'},basis:[]};
const props={brief:{beerId:'synthetic',beerName:'合成酒款',style:'',tastes:[]},response:{requestKey:'synthetic',provider:'synthetic',candidates:[candidate,{...candidate,id:'second'},{...candidate,id:'third'}]},error:'',generating:false,ready:true,manualCount:0,preserveManual:false,issues:{first:'这套文案不适合当前模板，请缩短文字、调整格式或选择另一套'},onBrief:()=>{},onGenerate:()=>{},onCancel:()=>{},onApply:()=>{},onEdit:()=>{},onPreserve:()=>{}};
const editable=renderToStaticMarkup(createElement(PosterCopyOptions,props));assert.equal((editable.match(/<textarea /g)||[]).length,9);assert.equal((editable.match(/采用这一套<\/button>/g)||[]).length,3);assert(!editable.includes('disabled=""'));
for(const state of [{generating:true},{ready:false}]){const guarded=renderToStaticMarkup(createElement(PosterCopyOptions,{...props,...state}));assert.equal([...guarded.matchAll(/<button\b([^>]*)>/g)].filter(match=>match[1].includes('aria-label="采用')&&match[1].includes('disabled=""')).length,3,'The advisory change cannot bypass generation, permission or handwritten-copy guards');}
console.log(`PASS: ${checked} fixed-box headline layouts match editable PSD rows and size across 17 templates; excessive rows preserve all content; tagline remains single-line; candidate layout advice allows editing/adoption while original guards remain.`);

const brief:PosterBrief={beerId:'beer:synthetic',beerName:'合成酒款',style:'拉格',tastes:[]},request=makeCopyRequest(brief,currentPosterTemplates[0]),candidateDraft:PosterCopyDraft={response:{requestKey:request.key,provider:'合成响应',candidates:[{...candidate,copy:{...candidate.copy,headline:'尚未采用的手工修改\n继续编辑'}}]},manualKeys:{first:['headline']}};
const serialized=JSON.parse(JSON.stringify(candidateDraft));assert.deepEqual(restorePosterCopyDraft(serialized,brief,currentPosterTemplates[0]),candidateDraft);assert.deepEqual(candidateDraft.response.candidates[0].copy.headline,'尚未采用的手工修改\n继续编辑');
for(const changedBrief of [{...brief,beerId:'beer:other'},{...brief,beerName:'不同版本'},{...brief,instruction:'新的创作要求'}])assert.equal(restorePosterCopyDraft(serialized,changedBrief,currentPosterTemplates[0]),undefined,'Unadopted edits cannot revive candidates from a different source');
assert.equal(restorePosterCopyDraft(serialized,brief,currentPosterTemplates[1]),undefined);assert.equal(restorePosterCopyDraft(serialized,brief,currentPosterTemplates[0],'beer:other'),undefined);
const unfinished=structuredClone(serialized);unfinished.response.candidates[0].copy.headline='';assert(restorePosterCopyDraft(unfinished,brief,currentPosterTemplates[0]),'An unfinished candidate must remain editable after draft restore');
const overBudget=structuredClone(serialized);overBudget.response.candidates[0].copy.headline='字'.repeat(200);assert(restorePosterCopyDraft(overBudget,brief,currentPosterTemplates[0]),'Layout budget advice must not discard a handwritten draft');overBudget.response.candidates[0].copy.headline='字'.repeat(501);assert.equal(restorePosterCopyDraft(overBudget,brief,currentPosterTemplates[0]),undefined);
const invalidMark=structuredClone(serialized);invalidMark.manualKeys.first=['title'];assert.equal(restorePosterCopyDraft(invalidMark,brief,currentPosterTemplates[0]),undefined);const invalidSource=structuredClone(serialized);invalidSource.response.requestKey='old';assert.equal(restorePosterCopyDraft(invalidSource,brief,currentPosterTemplates[0]),undefined);
assert.notEqual(preparationPosterDraftSignature({copyDraft:candidateDraft}),preparationPosterDraftSignature({copyDraft:unfinished}),'Candidate-only edits must trigger the original preparation draft callback');
console.log('PASS: unadopted candidate text/manual marks round-trip through the original draft signature; mismatched beer/template/brief or malformed content cannot restore candidates.');

assert(restorePosterCopyDraft(serialized,brief,currentPosterTemplates[0],brief.beerId,{headline:{text:'手写',scale:1,color:'#000000',fontSize:700,width:200,height:30,fit:'wrap'}}),'Resizing and unfinished layout preserve candidates for a fresh fit check at adoption/export');
