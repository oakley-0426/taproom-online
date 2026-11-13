import type {PosterField} from './poster-renderer';
export const COPY_KEYS=['taste','headline','tagline'] as const;
export type CopyKey=typeof COPY_KEYS[number];
export const isCopyKey=(key:string):key is CopyKey=>COPY_KEYS.some(k=>k===key);
export const isSingleLineCopy=(key:string)=>key==='tagline';
// Historical handwritten headline paragraphs remain editable; generated headlines use a single-line budget.
// This shared path is used by preview, PNG and editable PSD.
export const singleLinePosterText=(text:string)=>text.replace(/[^\S\r\n\u2028\u2029]*[\r\n\u2028\u2029]+[^\S\r\n\u2028\u2029]*/gu,' ').trim();
export type CopyConstraint={key:CopyKey;maxChars:number;maxLines:number;maxCharsPerLine:number;preferredFont:number;minFont:number};
// The badge is two short beats; the central sentence and aside have separate budgets.
export function copyConstraint(field:PosterField):CopyConstraint{
 const key=field.key as CopyKey;
 const preferredFont=field.typography?.fontSize??(key==='taste'?130:key==='headline'?150:100);
 const minFont=Math.min(preferredFont,key==='taste'?90:key==='headline'?72:48);
 const t=field.typography,verticalScale=t?.verticalScale??1,horizontalScale=t?.horizontalScale??1;
 const rowHeight=(t?.glyphRatio??1.16)*minFont*verticalScale;
 const secondRowHeight=rowHeight+posterLeadingRatio(field)*minFont*verticalScale;
 const maxLines=key==='taste'&&secondRowHeight<=field.height+2?2:1;
 const indent=key==='taste'?(t?.lineIndent??0)*minFont/preferredFont:0;
 const charWidth=minFont*(horizontalScale+Math.max(0,t?.tracking??0)/1000);
 const maxCharsPerLine=rowHeight>field.height+2?0:Math.max(0,Math.floor((field.width-indent-2)/Math.max(1,charWidth)));
 const maxChars=key==='taste'?Math.min(3,maxCharsPerLine)*2:Math.min(key==='headline'?16:10,maxCharsPerLine*maxLines);
 return {key,maxChars,maxLines,maxCharsPerLine:key==='taste'?Math.min(3,maxCharsPerLine):maxCharsPerLine,preferredFont,minFont};
}
// Headline pixels are a size cap. Keep two rows readable even if an old
// absolute leading value is paired with a much larger requested font size.
export function posterLeadingRatio(field:PosterField){const ratio=field.typography?field.typography.leading/field.typography.fontSize:1.16;return field.key==='headline'?Math.max(1.05,ratio):ratio;}
export type TextMeasure=(text:string,size:number)=>number;
function wrap(text:string,width:number,size:number,measure:TextMeasure){
 const lines:string[]=[];
 for(const paragraph of text.split('\n')){
  let line='';
  const tokens=paragraph.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|[^\S\n]+|./gu)??[];
  for(const token of tokens){
   if(line&&measure(line+token,size)>width){lines.push(line.trimEnd());line='';}
   if(!line&&!token.trim())continue;
   if(measure(token,size)<=width){line+=token;continue;}
   for(const char of Array.from(token)){if(line&&measure(line+char,size)>width){lines.push(line);line=char;}else line+=char;}
  }
  lines.push(line.trimEnd());
 }
 return lines;
}
export function fitPosterText(field:PosterField,text:string,scale:number,measure:TextMeasure,fixedSize=false,strictSource=false,fixedWrap=false){
 const constraint=isCopyKey(field.key)?copyConstraint(field):undefined;
 // Product names preserve explicit paragraphs and may wrap before reducing the original size.
 // The attributes region also carries confirmed cup/price and must stay on one
 // line; both preview and PSD use this same measured layout.
 const headline=field.key==='headline',normalized=text.replace(/\r\n|[\r\u2028\u2029]/gu,'\n'),singleLine=isSingleLineCopy(field.key)||headline&&!normalized.includes('\n')||field.key==='attributes'&&!fixedSize,content=singleLine?singleLinePosterText(text):normalized;
 const t=field.typography,cap=t?.fontSize??constraint?.preferredFont??(field.key==='title'?160:field.key==='rating'?200:130);
 // Source mode keeps the PSD size and explicit lines. New single-line copy
 // still follows the confirmed headline/tagline convention. Overflow requires
 // an explicit edit or choosing adaptive type; preview and PSD share this path.
 // Resized text frames wrap at the selected pixel size. No fitting loop or
 // copy-generation line budget may change that size or erase explicit breaks.
 if(fixedWrap){
  const size=cap*scale,width=Math.max(1,field.width-(field.key==='taste'?(t?.lineIndent??0)*size/cap:0));
  const lines=wrap(text.replace(/\r\n|[\r\u2028\u2029]/gu,'\n'),width,size,measure);
  const height=((t?.glyphRatio??1.16)+(lines.length-1)*posterLeadingRatio(field))*size*(t?.verticalScale??1);
  return {size,lines,fits:height<=field.height+2&&lines.every(line=>measure(line,size)<=width+2)};
 }
 if(strictSource&&!headline){
  const size=cap*scale,sourceText=!!t&&text===t.referenceText;
  const lines=(sourceText?text:content).split('\n');
  const width=field.width-(field.key==='taste'?(t?.lineIndent??0)*size/cap:0);
  const height=((t?.glyphRatio??1.16)+(lines.length-1)*(t?t.leading/t.fontSize:1.16))*size*(t?.verticalScale??1);
  return {size,lines,fits:sourceText&&scale===1&&!fixedSize||height<=field.height+2&&lines.every(line=>measure(line,size)<=width+2)};
 }
 const min=singleLine||headline?Math.min(constraint?.minFont??24,cap*scale):constraint?.minFont??Math.min(24,cap);
 if(!singleLine&&!headline&&t&&text===t.referenceText&&scale===1&&!fixedSize)return {size:cap,lines:text.split('\n').map(line=>field.key==='taste'?line.trimStart():line),fits:true};
 const initial=fixedSize?cap*scale:Math.max(min,cap*scale),leadingRatio=posterLeadingRatio(field),glyphRatio=t?.glyphRatio??1.16;
 for(let size=initial;;size=Math.max(min,size-2)){
  const width=field.width-(field.key==='taste'?(t?.lineIndent??0)*size/cap:0);
  const lines=singleLine?[content]:wrap(content,width,size,measure);
  const height=(glyphRatio+(lines.length-1)*leadingRatio)*size*(t?.verticalScale??1);
  const fits=height<=field.height+2&&lines.every(line=>measure(line,size)<=width+2)&&(!constraint||lines.length<=(headline?2:constraint.maxLines));
  if(fits||size===min||(fixedSize&&!isSingleLineCopy(field.key)&&!headline&&!constraint))return {size,lines,fits};
 }

}
export function copyTextProblem(field:PosterField,text:string){
 const c=copyConstraint(field),lines=text.split(/\r\n|[\r\n\u2028\u2029]/u),length=Array.from(lines.join('')).length;
 if(length>c.maxChars)return `${field.label}最多${c.maxChars}字`;
 if(lines.length>c.maxLines)return `${field.label}最多${c.maxLines}行`;
 if(field.key==='taste'&&(lines.length!==2||lines.some(l=>!l.trim()||Array.from(l).length>c.maxCharsPerLine)))return `口味词需两行，每行1—${c.maxCharsPerLine}字`;
 return '';
}
