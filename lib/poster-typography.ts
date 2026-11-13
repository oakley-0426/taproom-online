import {posterLeadingRatio} from './poster-layout';
import type {PosterField,PosterEdit} from './poster-renderer';
export const POSTER_FONTS={PosterAdobeHeitiFixed:{label:'Adobe 黑体（原稿等宽标点）',name:'AdobeHeitiStd-Regular'},PosterAdobeHeiti:{label:'Adobe 黑体',name:'AdobeHeitiStd-Regular'},PosterLiHei:{label:'造字工房力黑（已批准替代加黑）',name:'MFLiHei_Noncommercial-Regular'},PosterDisplay:{label:'造字工房',name:'MFZaoZiGongFangNoncommercial-Regular'},PosterHeavy:{label:'思源黑体 Heavy',name:'SourceHanSansSC-Heavy'},PosterBold:{label:'思源黑体 Bold',name:'SourceHanSansSC-Bold'},PosterSans:{label:'思源黑体 Heavy（旧草稿兼容）',name:'SourceHanSansSC-Heavy'},PosterLatin:{label:'Mark Pro Bold Italic',name:'MarkPro-BoldItalic'},PosterLatinBold:{label:'Mark Pro Bold',name:'MarkPro-Bold'},PosterLatinHeavy:{label:'Mark Pro Heavy',name:'MarkPro-Heavy'},PosterLatinHeavyItalic:{label:'Mark Pro Heavy Italic',name:'MarkPro-HeavyItalic'},PosterImpact:{label:'Impact',name:'Impact'}};
export type PosterRun={length:number;font:string;fontName:string;fontSize:number;horizontalScale:number;verticalScale:number;tracking:number;leading:number;color:string;fauxBold?:boolean;fauxItalic?:boolean;baselineShift?:number;fontCaps?:number;advanceAdjustment?:number;glyphOffset?:number};
export type PosterTypography=Omit<PosterRun,'length'|'font'|'color'>&{referenceText:string;runs:PosterRun[];glyphRatio:number;lineIndent:number;sourcePath:string;sourceTransform:number[];cacheGlyphSpacing?:{runIndex:number;advanceAdjustment:number;glyphOffset:number;method:string}[];cacheAffine?:number[];cacheRegistration?:{meanSquaredAlphaError:number;verified:boolean;method:string}};
export function effectivePosterField(field:PosterField,edit:PosterEdit):PosterField{
 const t=field.typography;
 return {...field,x:field.x+(edit.offsetX??0),y:field.y+(edit.offsetY??0),width:edit.width??field.width,height:edit.height??field.height,font:edit.font??(posterSourceFontSubstitution(field)?'PosterLiHei':field.font),align:edit.align??field.align,typography:t?{...t,fontSize:edit.fontSize??t.fontSize,leading:edit.leading??t.leading,tracking:edit.tracking??t.tracking,horizontalScale:edit.horizontalScale??t.horizontalScale,verticalScale:edit.verticalScale??t.verticalScale,lineIndent:edit.lineIndent??t.lineIndent,fauxBold:edit.fauxBold??t.fauxBold,fauxItalic:edit.fauxItalic??t.fauxItalic,baselineShift:edit.baselineShift??t.baselineShift,fontCaps:edit.fontCaps??t.fontCaps}:undefined};
}
export function canvasFont(font:string,size:number,fauxBold=false,fauxItalic=false){return `${fauxItalic?'italic ':''}${fauxBold?'bold ':''}${size}px ${font}, PosterHeavy`;}
const hanCharacter=/\p{Script=Han}/u;
const sourcePunctuation=/[\p{P}\p{S}]/u;
const cjkWithoutLatinGlyph=/[\p{Script=Han}\u3000-\u303f\uff01-\uff60]/u;
function usesLatinFont(font:string){return font.startsWith('PosterLatin')||font==='PosterImpact';}

function mixedSourceFonts(field:PosterField){
 const t=field.typography;
 if(!t||!t.runs.some(run=>run.font!==field.font))return;
 const punctuation=new Map<string,string>();
 let hanFont:string|undefined,offset=0;
 for(const run of t.runs){
  const sample=t.referenceText.slice(offset,offset+run.length);
  offset+=run.length;
  if(!hanFont&&hanCharacter.test(sample))hanFont=run.font;
  for(const char of sample){
   if(sourcePunctuation.test(char)&&!punctuation.has(char))punctuation.set(char,run.font);
  }
 }
 return {hanFont:hanFont??(usesLatinFont(field.font)?'PosterHeavy':field.font),punctuation};
}
// Exact source runs for the original text; changed copy uses the same script and
// information-role fonts, so old character offsets cannot corrupt new text.
export function posterRuns(field:PosterField,text:string,size:number,edit?:PosterEdit):PosterRun[]{
 const t=field.typography,ratio=size/(t?.runs[0]?.fontSize??size),start=t?.referenceText.indexOf(text)??-1,original=t&&start>=0;
 if(original&&!edit?.font){let offset=0;return t.runs.flatMap((r,index)=>{const calibration=t.cacheGlyphSpacing?.find(item=>item.runIndex===index);const from=Math.max(offset,start),to=Math.min(offset+r.length,start+text.length);offset+=r.length;return to>from?[{...r,fontName:r.fontName==='MFJiaHei_Noncommercial-Regular'?'MFLiHei_Noncommercial-Regular':r.fontName,advanceAdjustment:(calibration?.advanceAdjustment??0)*ratio,glyphOffset:(calibration?.glyphOffset??0)*ratio,font:r.fontName==='MFJiaHei_Noncommercial-Regular'?'PosterLiHei':r.font==='PosterAdobeHeiti'&&text.slice(from-start,to-start).includes(':')?'PosterAdobeHeitiFixed':r.font,length:to-from,fontSize:r.fontSize*ratio,leading:posterLeadingRatio(field)*size,tracking:edit?.tracking??r.tracking,horizontalScale:edit?.horizontalScale??r.horizontalScale,verticalScale:edit?.verticalScale??r.verticalScale,color:edit?.color??r.color,fauxBold:edit?.fauxBold??r.fauxBold,fauxItalic:edit?.fauxItalic??r.fauxItalic,baselineShift:edit?.baselineShift??r.baselineShift,fontCaps:edit?.fontCaps??r.fontCaps}]:[];});}
 const chars=Array.from(text),runs:PosterRun[]=[];
 const substitution=posterSourceFontSubstitution(field);
 const mixed=!edit?.font&&!substitution?mixedSourceFonts(field):undefined;
 for(const char of chars){
  let font=edit?.font??(substitution?'PosterLiHei':field.font);
  if(mixed&&t){
   if(/[^\u0000-\u024f]/u.test(char))font=mixed.punctuation.get(char)??mixed.hanFont;
   else if(field.key.startsWith('brewery'))font=t.runs.find(r=>r.font.startsWith('PosterLatin'))?.font??font;
   else if(field.key==='attributes')font=/[\d%.\/]/.test(char)?(t.runs.find(r=>r.font==='PosterLatinHeavyItalic')?.font??'PosterLatinBold'):'PosterLatinBold';
  }
  // Mark Pro and Impact lack Han and full-width punctuation. Record the
  // canvas fallback as its own editable PSD run and keep the Latin face elsewhere.
  if(usesLatinFont(font)&&cjkWithoutLatinGlyph.test(char))font='PosterHeavy';
  const r:PosterRun={length:char.length,font,fontName:(!edit?.font&&font!=='PosterLiHei'?t?.runs.find(r=>r.font===font)?.fontName:undefined)??POSTER_FONTS[font as keyof typeof POSTER_FONTS]?.name??font,fontSize:size,horizontalScale:t?.horizontalScale??1,verticalScale:t?.verticalScale??1,tracking:t?.tracking??0,leading:posterLeadingRatio(field)*size,color:edit?.color??field.color,fauxBold:t?.fauxBold,fauxItalic:t?.fauxItalic,baselineShift:(t?.baselineShift??0)*ratio,fontCaps:t?.fontCaps};
  if(runs.at(-1)?.font===font)runs[runs.length-1].length+=char.length;else runs.push(r);
 }
 return runs;
}
export function validPosterEdit(e:PosterEdit){
 const finite=(v:unknown,min:number,max:number)=>v===undefined||(typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max);
 return !!e&&(e.fit===undefined||e.fit==='source'||e.fit==='adapt'||e.fit==='wrap')&&typeof e.text==='string'&&e.text.length<=500&&finite(e.scale,.5,1.5)&&typeof e.scale==='number'&&/^#[0-9a-f]{6}$/i.test(e.color)&&(!e.font||Object.hasOwn(POSTER_FONTS,e.font))&&(!e.align||['left','center','right'].includes(e.align))&&finite(e.fontSize,12,700)&&finite(e.leading,1,1000)&&finite(e.tracking,-500,1000)&&finite(e.horizontalScale,.2,3)&&finite(e.verticalScale,.2,3)&&finite(e.lineIndent,0,800)&&finite(e.offsetX,-2250,2250)&&finite(e.offsetY,-3855,3855)&&finite(e.width,1,2250)&&finite(e.height,1,3855)&&finite(e.baselineShift,-1000,1000)&&finite(e.fontCaps,0,2)&&(e.fauxBold===undefined||typeof e.fauxBold==='boolean')&&(e.fauxItalic===undefined||typeof e.fauxItalic==='boolean')&&finite(e.opacity,0,1)&&(!e.affine||(Array.isArray(e.affine)&&e.affine.length===6&&e.affine.every((v,i)=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=(i<4?3:1000))))&&(e.hidden===undefined||typeof e.hidden==='boolean');
}

export function posterSourceFontSubstitution(field:PosterField){return field.typography?.runs.some(run=>run.fontName==='MFJiaHei_Noncommercial-Regular')?'原稿加黑 → 已批准的造字工房力黑':'';}
/** The approved replacement is explicit; original PSD provenance stays intact. */
export function posterMissingSourceFont(field:PosterField,edit:PosterEdit){
 if(edit.fit==='adapt'||edit.font||posterSourceFontSubstitution(field))return '';
 return field.typography?.runs.find(run=>run.fontName==='MFJiaHei_Noncommercial-Regular')?.fontName??'';
}

export function posterSourceCalibrationPending(field:PosterField,edit:PosterEdit){return edit.fit==='source'&&!edit.font&&!edit.affine&&!posterSourceFontSubstitution(field)&&field.typography?.cacheRegistration?.verified===false;}
