import type {Psd,Layer} from 'ag-psd';
import {POSTER_WIDTH,POSTER_HEIGHT,editFor,drawPosterText,drawPosterArtwork,posterArtworkBox,loadPosterImage,type PosterTemplate,type PosterEdits} from './poster-renderer';
import {posterRuns,posterMissingSourceFont,posterSourceCalibrationPending} from './poster-typography';
import {posterLayerName,validPosterLayers,type PosterLayerManifest,type PosterLayerEdits} from './poster-layers';
export {validPosterLayers} from './poster-layers';
export type {PosterLayerManifest,PosterRasterLayer} from './poster-layers';
type ExportRuntime={createCanvas?:(width:number,height:number)=>HTMLCanvasElement;loadImage?:typeof loadPosterImage;manifest?:PosterLayerManifest;layerEdits?:PosterLayerEdits};
function rgb(hex:string){return {r:parseInt(hex.slice(1,3),16),g:parseInt(hex.slice(3,5),16),b:parseInt(hex.slice(5,7),16)};}
export async function createPosterPsd(template:PosterTemplate,edits:PosterEdits,artwork:string,composite:HTMLCanvasElement,runtime:ExportRuntime={}):Promise<Psd>{
 const create=runtime.createCanvas??((width,height)=>{const c=document.createElement('canvas');c.width=width;c.height=height;return c;}),load=runtime.loadImage??loadPosterImage;
 let manifest=runtime.manifest;
 if(!manifest){if(!template.layerManifest)throw Error('此模板尚未准备分层素材');const response=await fetch(template.layerManifest);if(!response.ok)throw Error('分层素材加载失败，请刷新后重试');manifest=await response.json();}
 if(!validPosterLayers(manifest,template.sourceTemplateId??template.id))throw Error('模板分层数据错误');
 const backgroundLayers:Layer[]=[];
 // Load sequentially to bound memory for full-size bitmaps.
 for(const [index,raster] of manifest.layers.entries()){
  const image=await load(raster.image),bitmap=create(raster.width,raster.height);bitmap.getContext('2d')!.drawImage(image,0,0,raster.width,raster.height);
  const e=runtime.layerEdits?.[raster.sourcePath??String(index)]??{};
  backgroundLayers.push({name:posterLayerName(raster,index),left:raster.x+(e.offsetX??0),top:raster.y+(e.offsetY??0),hidden:e.hidden,opacity:e.opacity??1,canvas:bitmap});
 }
 const textLayers:Layer[]=[];
 for(const field of template.fields){
  const edit=editFor(field,edits),missingFont=posterMissingSourceFont(field,edit);if(missingFont&&!edit.hidden&&edit.text)throw Error(`${field.label}缺少原稿字体 ${missingFont}，无法严格按原稿导出`);if(posterSourceCalibrationPending(field,edit)&&!edit.hidden&&edit.text)throw Error(`${field.label}的原稿字距尚未完成校准，无法严格按原稿导出`);
  const pad=40,left=Math.floor(field.x+(edit.offsetX??0))-pad,top=Math.floor(field.y+(edit.offsetY??0))-pad,bitmap=create((edit.width??field.width)+pad*2,(edit.height??field.height)+pad*2),ctx=bitmap.getContext('2d')!,layout=drawPosterText(ctx,field,{...edit,hidden:false,opacity:1},left,top);
  if(!layout.fits&&!edit.hidden)throw Error(`${field.label}文字过长，请缩短后导出`);
  const f=layout.field,t=f.typography,text=layout.lines.join('\n');
  // Resolve the same source/style runs per rendered row as the canvas. An
  // inserted wrap newline must not discard the source font of mixed text.
  const runs=layout.lines.flatMap((line,index)=>{const row=posterRuns(f,line,layout.size,edit);if(index<layout.lines.length-1){if(row.length)row[row.length-1]={...row[row.length-1],length:row[row.length-1].length+1};else row.push({...posterRuns(f,' ',layout.size,edit)[0],length:1});}return row;});
  const affine=edit.affine??t?.cacheAffine??[1,0,0,1,0,0],cx=f.x+f.width/2,cy=f.y+f.height/2,transform=[affine[0],affine[1],affine[2],affine[3],cx+affine[4]+affine[0]*(layout.x-cx)+affine[2]*(layout.baseline-cy),cy+affine[5]+affine[1]*(layout.x-cx)+affine[3]*(layout.baseline-cy)];
  const styles=runs.map(r=>({length:r.length,style:{font:{name:r.fontName},fontSize:r.fontSize,autoLeading:false,leading:r.leading,tracking:r.tracking,horizontalScale:r.horizontalScale,verticalScale:r.verticalScale,fauxBold:r.fauxBold,fauxItalic:r.fauxItalic,baselineShift:r.baselineShift,fontCaps:r.fontCaps??0,fillColor:rgb(edit.color)}}));
  textLayers.push({name:field.label,left,top,canvas:bitmap,hidden:edit.hidden,opacity:edit.opacity??1,text:{text,transform,shapeType:'point',pointBase:[0,0],orientation:'horizontal',antiAlias:'smooth',style:styles[0]?.style,styleRuns:styles,paragraphStyle:{justification:f.align==='center'?'center':f.align==='right'?'right':'left',autoLeading:1.2},paragraphStyleRuns:layout.lines.map((line,i)=>({length:line.length+(i<layout.lines.length-1?1:0),style:{justification:f.align==='center'?'center':f.align==='right'?'right':'left',firstLineIndent:field.key==='taste'&&i>0?(t?.lineIndent??0)*layout.size/(t?.fontSize??layout.size):0}}))}});

 }
 const box=posterArtworkBox(template),pad=4,logoBitmap=create(box.width+pad*2,box.height+pad*2),logo=artwork?await load(artwork):null;
 drawPosterArtwork(logoBitmap.getContext('2d')!,template,logo,box.x-pad,box.y-pad);
 return {width:POSTER_WIDTH,height:POSTER_HEIGHT,canvas:composite,children:[{name:'背景与装饰',opened:false,children:backgroundLayers},{name:'可编辑文字',opened:true,children:textLayers},{name:artwork?'酒标图片':'酒标占位（可替换）',left:box.x-pad,top:box.y-pad,canvas:logoBitmap}],imageResources:{resolutionInfo:{horizontalResolution:300,horizontalResolutionUnit:'PPI',widthUnit:'Inches',verticalResolution:300,verticalResolutionUnit:'PPI',heightUnit:'Inches'}}};
}
export async function exportPosterPsd(template:PosterTemplate,edits:PosterEdits,artwork:string,composite:HTMLCanvasElement,layerEdits:PosterLayerEdits={}){
 const {writePsdUint8Array}=await import('ag-psd');
 const psd=await createPosterPsd(template,edits,artwork,composite,{layerEdits});
 return writePsdUint8Array(psd,{generateThumbnail:true});
}
