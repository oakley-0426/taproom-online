import {canvasFont,effectivePosterField,posterRuns,posterMissingSourceFont,posterSourceCalibrationPending,type PosterTypography,type PosterRun} from './poster-typography';
import {loadPosterLayers,type PosterLayerEdits} from './poster-layers';
import {fitPosterText,isSingleLineCopy,posterLeadingRatio} from './poster-layout';
export const POSTER_WIDTH=2250,POSTER_HEIGHT=3855;
export type PosterField={key:string;label:string;x:number;y:number;width:number;height:number;font:string;color:string;align:string;typography?:PosterTypography};
export type PosterBox={x:number;y:number;width:number;height:number};
export type PosterTemplate={id:string;sourceTemplateId?:string;layoutVersion?:string;name:string;group:string;background:string;thumbnail:string;fields:PosterField[];artwork?:PosterBox;layerManifest?:string;sourceAudit?:string};
export type PosterEdit={fit?:'source'|'adapt'|'wrap';text:string;scale:number;color:string;font?:string;fontSize?:number;leading?:number;tracking?:number;horizontalScale?:number;verticalScale?:number;lineIndent?:number;align?:string;offsetX?:number;offsetY?:number;opacity?:number;hidden?:boolean;affine?:number[];width?:number;height?:number;fauxBold?:boolean;fauxItalic?:boolean;baselineShift?:number;fontCaps?:number};
export type PosterEdits=Record<string,PosterEdit>;
export const posterDefaults:Record<string,string>={taste:'多汁\n顺滑',headline:'尝鲜',tagline:'来一杯',rating:'N/A',ratingLabel:'UNTAPPD',brewery:'酒厂名称',brewery1:'合酿酒厂',brewery2:'合酿酒厂',title:'今日新酒\n酒款风格',english:'New Arrival\nBeer Style',attributes:'产地  ABV: —  IBU: N/A',price:'',collaboration:'Brewery / Brewery / Brewery'};
export function editFor(field:PosterField,edits:PosterEdits):PosterEdit{const edit=edits[field.key]??{text:posterDefaults[field.key]??'',scale:1,color:field.color,fit:'adapt' as const};return field.key==='ratingLabel'?{...edit,text:'UNTAPPD'}:edit;}
const posterImageCache=new Map<string,{promise:Promise<HTMLImageElement>;pixels:number}>();
export function loadPosterImage(src:string):Promise<HTMLImageElement>{
 const reusable=!src.startsWith('blob:')&&!src.startsWith('data:');
 const cached=posterImageCache.get(src);if(cached){posterImageCache.delete(src);posterImageCache.set(src,cached);return cached.promise;}
 const entry={pixels:0,promise:null as unknown as Promise<HTMLImageElement>};
 entry.promise=new Promise<HTMLImageElement>((resolve,reject)=>{
  const image=new Image();let finished=false;
  const finish=(error?:Error)=>{if(finished)return;finished=true;clearTimeout(timer);image.onload=null;image.onerror=null;if(error){reject(error);return;}entry.pixels=image.width*image.height;resolve(image);};
  const timer=setTimeout(()=>finish(Error('海报图片加载超过180秒，请重试预览；编辑内容已保留')),180000);
  image.onload=()=>{if(image.decode)image.decode().then(()=>finish(),()=>finish(Error('海报图片解析失败，请重新选择或重试')));else finish();};
  image.onerror=()=>finish(Error('图片加载失败，请重新选择或重试预览'));image.src=src;
 }).then(image=>{let pixels=[...posterImageCache.values()].reduce((sum,item)=>sum+item.pixels,0);for(const [key,item] of posterImageCache){if(posterImageCache.size<=32&&pixels<=32000000)break;if(key===src)continue;posterImageCache.delete(key);pixels-=item.pixels;}return image;}).catch(error=>{if(posterImageCache.get(src)===entry)posterImageCache.delete(src);throw error;});
 if(reusable)posterImageCache.set(src,entry);return entry.promise;
}
type TextPiece={text:string;sourceText:string;run:PosterRun;x:number};
function pieces(ctx:CanvasRenderingContext2D,field:PosterField,text:string,size:number,edit:PosterEdit){
 let offset=0,x=0;const parts:TextPiece[]=[];
 for(const run of posterRuns(field,text,size,edit)){
  const part=text.slice(offset,offset+run.length);offset+=run.length;
  const segments=run.fontCaps===1?Array.from(part):[part];
  for(const segment of segments){
   const small=run.fontCaps===1&&/[a-z]/.test(segment),style=small?{...run,fontSize:run.fontSize*.7}:run;
   ctx.font=canvasFont(style.font,style.fontSize,style.fauxBold,style.fauxItalic);
   const shown=run.fontCaps===2||small?segment.toUpperCase():segment;
   ctx.letterSpacing=`${run.tracking/1000*run.fontSize}px`;
   parts.push({text:shown,sourceText:segment,run:style,x:x+(run.glyphOffset??0)});x+=ctx.measureText(shown).width*run.horizontalScale+(run.advanceAdjustment??0);
  }

 }
 return {parts,width:Math.max(0,x)};
}
export function posterTextLayout(ctx:CanvasRenderingContext2D,source:PosterField,edit:PosterEdit){
 const field=effectivePosterField(source,edit);
 const measure=(text:string,size:number)=>pieces(ctx,field,text,size,edit).width;
 const layout=fitPosterText(field,edit.text,edit.scale,measure,edit.fontSize!==undefined,edit.fit==='source',edit.fit==='wrap'),t=field.typography,leading=posterLeadingRatio(field)*layout.size;
 const rows=layout.lines.map(line=>pieces(ctx,field,field.key==='taste'&&edit.fit==='adapt'?line.trimStart():line,layout.size,edit));
 ctx.font=canvasFont(field.font,layout.size);
 const metrics=ctx.measureText(layout.lines[0]||'国'),ascent=metrics.actualBoundingBoxAscent??metrics.fontBoundingBoxAscent??layout.size*.88;
 const glyphHeight=(t?.glyphRatio??1)*layout.size;
 const height=(glyphHeight+(rows.length-1)*leading)*(t?.verticalScale??1);
 const baseline=field.y+(field.height-height)/2+ascent*(t?.verticalScale??1);
 const x=field.align==='center'?field.x+field.width/2:field.align==='right'?field.x+field.width:field.x;
 const positionedRows=rows.map((row,i)=>{
  const indent=field.key==='taste'&&i>0?(t?.lineIndent??0)*layout.size/(t?.fontSize??layout.size):0;
  const left=x-(field.align==='center'?row.width/2:field.align==='right'?row.width:0)+indent;
  return {...row,left};
 });
 const [a,b,c,d,dx,dy]=edit.affine??t?.cacheAffine??[1,0,0,1,0,0];
 const cx=field.x+field.width/2,cy=field.y+field.height/2;
 const matrix=[a,b,c,d,cx+dx-a*cx-c*cy,cy+dy-b*cx-d*cy] as const;
 return {...layout,baseline,x,leading,rows:positionedRows,field,matrix};
}
export function drawPosterText(ctx:CanvasRenderingContext2D,field:PosterField,edit:PosterEdit,offsetX=0,offsetY=0,showOverflow=false){
 const layout=posterTextLayout(ctx,field,edit);if((!layout.fits&&!showOverflow)||edit.hidden)return layout;
 ctx.save();
 ctx.translate(-offsetX,-offsetY);
 ctx.transform(...layout.matrix);
 if(!layout.fits&&showOverflow){
  const box=layout.field;
  ctx.beginPath();ctx.rect(box.x,box.y,box.width,box.height);ctx.clip();
 }
 ctx.globalAlpha=edit.opacity??1;ctx.fillStyle=edit.color;ctx.textAlign='left';ctx.textBaseline='alphabetic';
 layout.rows.forEach((row,i)=>{
  for(const part of row.parts){const r=part.run;ctx.save();ctx.translate(row.left+part.x,layout.baseline+i*layout.leading*r.verticalScale-(r.baselineShift??0));ctx.scale(r.horizontalScale,r.verticalScale);ctx.font=canvasFont(r.font,r.fontSize,r.fauxBold,r.fauxItalic);ctx.letterSpacing=`${r.tracking/1000*r.fontSize}px`;ctx.fillText(part.text,0,0);ctx.restore();}
 });ctx.restore();return layout;
}
export function posterArtworkBox(template:PosterTemplate){return template.artwork??{x:1555,y:3090,width:525,height:550};}
export function drawPosterArtwork(ctx:CanvasRenderingContext2D,template:PosterTemplate,logo:HTMLImageElement|null,offsetX=0,offsetY=0){
 const original=posterArtworkBox(template),box={...original,x:original.x-offsetX,y:original.y-offsetY};
 if(logo){const ratio=Math.min(box.width/logo.width,box.height/logo.height);ctx.drawImage(logo,box.x+(box.width-logo.width*ratio)/2,box.y+(box.height-logo.height*ratio)/2,logo.width*ratio,logo.height*ratio);}
 else{ctx.fillStyle='#ffffffb3';ctx.fillRect(box.x,box.y,box.width,box.height);ctx.strokeStyle='#27251f';ctx.lineWidth=5;ctx.strokeRect(box.x,box.y,box.width,box.height);ctx.fillStyle='#797260';ctx.font='60px PosterSans';ctx.textBaseline='middle';ctx.textAlign='center';ctx.fillText('酒标图片',box.x+box.width/2,box.y+box.height/2);}
}
export async function paintPoster(canvas:HTMLCanvasElement,template:PosterTemplate,edits:PosterEdits,artwork:string,layerEdits:PosterLayerEdits={},editingField?:string){
 const [background,logo]=await Promise.all([loadPosterImage(template.background),artwork?loadPosterImage(artwork):Promise.resolve(null)]);
 const ctx=canvas.getContext('2d');if(!ctx)throw Error('浏览器不支持海报绘制');
 canvas.width=POSTER_WIDTH;canvas.height=POSTER_HEIGHT;if(Object.keys(layerEdits).length){
  const manifest=await loadPosterLayers(template),visible=manifest.layers.map((l,index)=>({l,e:layerEdits[l.sourcePath??String(index)]??{}})).filter(({e})=>!e.hidden);
  const images=await Promise.all(visible.map(({l})=>loadPosterImage(l.image)));
  for(const [index,{l,e}] of visible.entries()){const img=images[index];ctx.save();ctx.globalAlpha=e.opacity??1;ctx.drawImage(img,l.x+(e.offsetX??0),l.y+(e.offsetY??0),l.width,l.height);ctx.restore();}
 }else ctx.drawImage(background,0,0,POSTER_WIDTH,POSTER_HEIGHT);
 const issues:string[]=[];
 for(const field of template.fields){const edit=editFor(field,edits);if(!edit.text)continue;const missingFont=posterMissingSourceFont(field,edit);if(posterSourceCalibrationPending(field,edit)&&!missingFont&&!edit.hidden)issues.push(`${field.label}的原稿字距尚未完成校准，请明确选择适配或校准后导出`);if(missingFont&&!edit.hidden)issues.push(`${field.label}缺少原稿字体 ${missingFont}，请补齐字体或明确选择替代字体/适配后导出`);if(!drawPosterText(ctx,field,edit,0,0,editingField===field.key).fits&&!edit.hidden)issues.push(edit.fit==='wrap'?`${field.label}超出文字框，请加高或加宽文字框、调小字号；编辑内容保留`:field.key==='headline'?`${field.label}超出文字框，请缩短文字或调整字号；编辑内容保留`:isSingleLineCopy(field.key)?`${field.label}超出单行文本框，请缩短文字或调小字号`:`${field.label}文字过长，请缩短或换行`);}
 drawPosterArtwork(ctx,template,logo);return issues;
}
