/** Read-only comparison with original PSD files. Never rewrites source assets. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {readPsd} from 'ag-psd';
const directory=process.argv[2];
if(!directory)throw Error('Usage: node scripts/verify-poster-sources.mjs SOURCE_DIRECTORY');
const root=path.resolve(import.meta.dirname,'..'),read=name=>JSON.parse(readFileSync(path.join(root,name),'utf8'));
const templates=read('lib/poster-templates.json'),sources=read('scripts/poster-template-sources.json');
let fields=0;const sizes=new Set(),missingFonts=new Set();
const normalized=text=>text.replace(/\r/g,'\n').trim();
for(const source of sources){
 const document=readPsd(readFileSync(path.join(directory,source.file)),{skipLayerImageData:true,skipCompositeImageData:true,skipThumbnail:true}),template=templates.find(item=>item.id===source.id),textLayers=[];
 const collect=layers=>{for(const layer of layers){if(layer.text)textLayers.push(layer.text);if(layer.children)collect(layer.children);}};collect(document.children??[]);
 const audit=read('public'+template.sourceAudit),sy=3855/document.height;
 for(const field of template.fields){
  const t=field.typography,original=textLayers.find(text=>normalized(text.text)===normalized(t.referenceText)&&JSON.stringify(text.transform)===JSON.stringify(t.sourceTransform));
  assert(original,`${source.id}/${field.key}: original text or transform differs`);
  const sourceLayer=audit.layers.find(layer=>layer.path===t.sourcePath);
  assert(sourceLayer,`${source.id}/${field.key}: original layer path missing`);
  const style={...original.style,...original.styleRuns?.[0]?.style},factor=Math.hypot(...original.transform.slice(2,4))*sy;
  if(style.font)assert.equal(style.font.name,t.fontName,`${source.id}/${field.key}: source font differs`);
  if(style.fontSize!==undefined)assert(Math.abs(style.fontSize*factor-t.fontSize)<.001,`${source.id}/${field.key}: source size differs`);
  assert.equal(normalized(sourceLayer.text),normalized(original.text));
  if(t.fontName==='MFJiaHei_Noncommercial-Regular')missingFonts.add(t.fontName);
  fields++;
 }
 sizes.add(`${document.width}x${document.height}`);
}
console.log(JSON.stringify({templates:sources.length,textFields:fields,sourceCanvasSizes:[...sizes].sort(),outputCanvas:'2250x3855',textFontSizeAndTransforms:'matched',missingOriginalFonts:[...missingFonts],visualAcceptance:'pending browser preview, exported files and Photoshop comparison'},null,2));
