import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import templatesData from '../lib/poster-templates.json';
import {effectivePosterField,posterRuns,validPosterEdit,posterMissingSourceFont} from '../lib/poster-typography';
import {validPosterLayerEdits} from '../lib/poster-layers';
import {fitPosterText} from '../lib/poster-layout';
import {editFor,type PosterTemplate} from '../lib/poster-renderer';
const templates=templatesData as PosterTemplate[];
for(const t of templates){
 const audit=JSON.parse(readFileSync(`public${t.sourceAudit}`,'utf8'));
 for(const f of t.fields){
  const source=audit.layers.find((l:{path:string})=>l.path===f.typography!.sourcePath);
  assert(source&&source.kind==='type'&&source.visible);
  const justification=source.engine.ParagraphRun.RunArray[0].ParagraphSheet.Properties.Justification??0;assert.equal(f.align,({0:'left',1:'right',2:'center'} as Record<number,string>)[justification]??'left','Paragraph alignment must come from PSD metadata');
  assert.equal(f.typography!.referenceText,source.text.replace(/\r/g,'\n'));
  assert.deepEqual(f.typography!.sourceTransform,source.transform);
  assert.equal(f.typography!.runs[0].fontName,source.resources.FontSet[source.engine.StyleRun.RunArray[0].StyleSheet.StyleSheetData.Font].Name);
  if(f.typography!.cacheAffine)assert(f.typography!.cacheRegistration!.verified,'Do not apply failed cache registrations');
 }
}
const purple=templates[2],headline=purple.fields.find(f=>f.key==='headline')!,taste=purple.fields.find(f=>f.key==='taste')!;
assert.equal(headline.typography!.fontSize,312.5);
assert.equal(purple.fields.find(f=>f.key==='title')!.font,'PosterHeavy');
assert.equal(purple.fields.find(f=>f.key==='rating')!.font,'PosterImpact');
assert(purple.fields.every(f=>f.typography!.cacheRegistration!.verified));
const sourceBefore=JSON.stringify(headline),edit={text:headline.typography!.referenceText,scale:1,color:'#123456',fontSize:110,leading:150,tracking:20,horizontalScale:1.1,offsetX:12,width:1600};
const field=effectivePosterField(headline,edit),runs=posterRuns(field,edit.text,110,edit);
assert.equal(runs[0].fontSize,110);assert.equal(runs[0].leading,150);assert.equal(runs[0].tracking,20);assert.equal(runs[0].horizontalScale,1.1);assert.equal(field.x,headline.x+12);assert.equal(field.width,1600);assert.equal(JSON.stringify(headline),sourceBefore);
const original=fitPosterText(headline,headline.typography!.referenceText,1,(s,size)=>s.length*size);
assert(original.fits);assert(original.lines.length<=2);assert(original.size<312.5,'Reference headline fits the fixed two-line box through measurement');assert.deepEqual(fitPosterText(taste,taste.typography!.referenceText,1,(s,size)=>s.length*size).lines,['香甜','浓郁']);
assert(validPosterEdit(edit));assert(!validPosterEdit({...edit,affine:[1,0,NaN,1,0,0]}));assert(!validPosterEdit({...edit,font:'__proto__'}));assert(!validPosterEdit({...edit,fontSize:Infinity}));
assert(validPosterLayerEdits({'0/0':{hidden:true,opacity:.4,offsetX:50}}));assert(!validPosterLayerEdits({'0/0':{opacity:2}}));assert(!validPosterLayerEdits({'0/0':{offsetY:NaN}}));
const blueYellow=templates.find(template=>template.id==='5')!;assert.equal(blueYellow.name,'特酷杯浅酒');
const longTitle='海滩木太平洋海岸高速 20L\n印度淡色艾尔',titleField=blueYellow.fields.find(field=>field.key==='title')!;
const fittedTitle=fitPosterText(titleField,longTitle,1,(text,size)=>Array.from(text).length*size);
assert(fittedTitle.fits);assert.equal(fittedTitle.lines.join('').replace(/\s/g,''),longTitle.replace(/\s/g,''),'Adaptive wrapping keeps every title character');assert(fittedTitle.size<titleField.typography!.fontSize);
const footer=blueYellow.fields.find(field=>field.key==='attributes')!,footerText='合成特酷杯375mL ¥48';
const fittedFooter=fitPosterText(footer,footerText,1,(text,size)=>Array.from(text).length*size);assert(fittedFooter.fits);assert.deepEqual(fittedFooter.lines,[footerText]);
const explicitTitle=fitPosterText(effectivePosterField(titleField,{text:longTitle,scale:1,color:'#123456',fontSize:110}),longTitle,1,(text,size)=>Array.from(text).length*size,true);
assert.equal(explicitTitle.size,110,'An explicit title font size is never silently shrunk');assert(!explicitTitle.fits,'Oversized manual text requires an explicit correction');assert(explicitTitle.lines.length>2,'Explicit title formatting retains the original wrapping behavior');
for(const template of templates){const title=template.fields.find(field=>field.key==='title');if(title){const layout=fitPosterText(title,'一款很长但完整的合成中文酒名 20L\n合成酒型',1,(text,size)=>Array.from(text).length*size);assert(layout.fits,template.name);assert(layout.lines.length>=2);}}
console.log('PASS: source PSD typography provenance, native font identities, reference size/indent, affine calibration confidence, precise edits and corrupt draft rejection.');

const sourceLocked=fitPosterText(headline,'一段放不下原字号的文字',1,(text,size)=>Array.from(text).length*size,false,true);
assert(sourceLocked.size<headline.typography!.fontSize,'The headline always adapts inside the same box');assert(sourceLocked.fits);assert(sourceLocked.lines.length<=2);
const adapted=fitPosterText(headline,'来聊一杯',1,(text,size)=>Array.from(text).length*size,false,false);assert(adapted.fits);
const originalLocked=fitPosterText(taste,taste.typography!.referenceText,1,(text,size)=>Array.from(text).length*size,false,true);assert.equal(originalLocked.size,taste.typography!.fontSize);assert(originalLocked.fits);assert.deepEqual(originalLocked.lines,taste.typography!.referenceText.split('\n'));
assert(validPosterEdit({...edit,fit:'source'}));assert(validPosterEdit({...edit,fit:'adapt'}));assert(!validPosterEdit({...edit,fit:'automatic' as 'source'}));

const missing=templates.find(t=>t.id==='7')!.fields.find(f=>f.key==='tagline')!;
assert.equal(posterMissingSourceFont(missing,{text:'来一杯',scale:1,color:'#000000'}),'');
assert.equal(posterMissingSourceFont(missing,{text:'来一杯',scale:1,color:'#000000',fit:'adapt'}),'');
assert.equal(posterMissingSourceFont(missing,{text:'来一杯',scale:1,color:'#000000',font:'PosterHeavy'}),'');

const mixedFooter=templates.find(t=>t.id==='12')!.fields.find(f=>f.key==='attributes')!,sourceFooterRuns=posterRuns(mixedFooter,mixedFooter.typography!.referenceText,mixedFooter.typography!.fontSize);
assert.equal(sourceFooterRuns[3].fontName,'AdobeHeitiStd-Regular');assert.equal(sourceFooterRuns[3].fontSize,mixedFooter.typography!.fontSize);
assert.equal(sourceFooterRuns[3].advanceAdjustment,mixedFooter.typography!.fontSize/4,'The cached PSD ASCII colon retains its source half-em advance without changing font size');
assert.equal(sourceFooterRuns[3].glyphOffset,mixedFooter.typography!.fontSize/8,'The original colon glyph stays centered in its measured source advance');
assert.equal(posterRuns(mixedFooter,'本单新杯价',mixedFooter.typography!.fontSize)[0].advanceAdjustment,undefined,'Source-character offsets never leak into unrelated new content');

// A blank standalone editor must fit without silently changing the PSD type size.
// Keep this check separate from adaptive model-copy fitting above.
for(const template of templates){
 for(const key of ['headline','tagline']){
  const field=template.fields.find(item=>item.key===key)!;
  const edit=editFor(field,{}),sourceSize=field.typography!.fontSize;
  const layout=fitPosterText(field,edit.text,edit.scale,(text,size)=>Array.from(text).length*size*(field.typography?.horizontalScale??1),false,true);
  assert(layout.fits,`${template.name}: fresh ${key} fits at strict source size`);
  if(key==='tagline')assert.equal(layout.size,sourceSize);else assert(layout.size<=sourceSize);
  assert.equal(layout.lines.length,1);
  const previous={...edit,text:'先前用户保留的完整文案',fit:'source' as const};
  assert.equal(editFor(field,{[key]:previous}),previous,'Default sample updates must not replace an existing user edit');
 }
}

// Mixed display faces use Adobe for the wave symbol only, including in changed copy.
for(const [id,key] of [['9','headline'],['13','tagline'],['14','tagline'],['15','tagline']]){
 const field=templates.find(t=>t.id===id)!.fields.find(f=>f.key===key)!;
 const text='金色泡沫铺开一小片',size=136;
 assert.deepEqual(posterRuns(field,text,size).map(run=>[run.font,run.fontName,run.length]),[
  ['PosterDisplay','MFZaoZiGongFangNoncommercial-Regular',text.length]
 ]);
 assert.deepEqual(posterRuns(field,text+'～',size).map(run=>[run.font,run.length]),[['PosterDisplay',text.length],['PosterAdobeHeiti',1]]);
 const custom={text:'IPA麦香',font:'PosterImpact',scale:1,color:'#000000'};
 assert.deepEqual(posterRuns(effectivePosterField(field,custom),custom.text,size,custom).map(run=>[run.fontName,run.length]),[['Impact',3],['SourceHanSansSC-Heavy',2]]);
}
