import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readPsd,writePsdUint8Array} from 'ag-psd';
import {createPosterPsd,validPosterLayers,type PosterLayerManifest} from '../lib/poster-psd';
import templatesData from '../lib/poster-templates.json';
import {POSTER_WIDTH,POSTER_HEIGHT,drawPosterText,type PosterTemplate} from '../lib/poster-renderer';
const templates=templatesData as PosterTemplate[];
for(const template of templates){
 const m=JSON.parse(readFileSync(`public${template.layerManifest}`,'utf8')) as PosterLayerManifest;
 assert(validPosterLayers(m,template.id));assert(m.layers.length>=4);
 for(const l of m.layers)assert(readFileSync(`public${l.image}`).length>0);
 assert(!validPosterLayers({layers:[{...m.layers[0],image:'/api/auth'}]},template.id));
 assert(!validPosterLayers({layers:[{...m.layers[0],width:99999}]},template.id));
}
// Small transparent bitmap caches exercise real PSD encoding without allocating
// the entire 2250×3855 document. Text metadata still uses real template geometry.
function canvas(width:number,height:number){const context={font:'80px PosterSans',textBaseline:'',fillStyle:'',textAlign:'',lineWidth:0,strokeStyle:'',measureText:(s:string)=>({width:Array.from(s).reduce((sum,char)=>sum+Number(context.font.match(/([\d.]+)px/)?.[1]??80)*(/[\u3000-\uffff]/u.test(char)?1:.55),0),fontBoundingBoxAscent:Number(context.font.match(/([\d.]+)px/)?.[1]??80)*.8,fontBoundingBoxDescent:Number(context.font.match(/([\d.]+)px/)?.[1]??80)*.2}),save(){},restore(){},translate(){},transform(){},scale(){},fillText(){},drawImage(){},fillRect(){},strokeRect(){},getImageData:()=>({width,height,data:new Uint8ClampedArray(width*height*4)})};return {width,height,getContext:()=>context} as unknown as HTMLCanvasElement;}
async function run(){
 const template=templates[13],field=template.fields.find(f=>f.key==='headline')!,edits={...Object.fromEntries(template.fields.map(f=>[f.key,{text:f.typography!.referenceText,scale:1,color:f.color}])),headline:{text:'杯里的\n新惊喜',color:'#123456',scale:1,fontSize:100,leading:130,tracking:25,offsetX:12,affine:[1,-.06,0,1,3,5]},tagline:{text:'来一口\n试试',color:'#123456',scale:1}},manifest=JSON.parse(readFileSync(`public${template.layerManifest}`,'utf8'));
 const psd=await createPosterPsd(template,edits,'',canvas(POSTER_WIDTH,POSTER_HEIGHT),{manifest,layerEdits:{[manifest.layers[0].sourcePath]:{opacity:.4,hidden:true,offsetX:18}},createCanvas:canvas,loadImage:async()=>({width:100,height:100}) as HTMLImageElement});
 const encoded=writePsdUint8Array(psd),decoded=readPsd(encoded,{skipLayerImageData:true,skipCompositeImageData:true,skipThumbnail:true});
 assert.equal(decoded.width,2250);assert.equal(decoded.height,3855);assert.equal(decoded.children?.length,3);
 assert.equal(decoded.children?.[0].name,'背景与装饰');assert.equal(decoded.children?.[0].children?.[0].hidden,true);assert(Math.abs((decoded.children?.[0].children?.[0].opacity??0)-.4)<.005);assert.equal(decoded.children?.[0].children?.[0].left,manifest.layers[0].x+18);assert.equal(decoded.children?.[0].children?.length,manifest.layers.length);
 const headline=decoded.children?.[1].children?.find(l=>l.name===field.label);
 assert.equal(headline?.text?.text,'杯里的\n新惊喜');assert.equal(decoded.children?.[1].children?.find(l=>l.name===template.fields.find(f=>f.key==='tagline')!.label)?.text?.text,'来一口 试试');assert.equal(edits.headline.text,'杯里的\n新惊喜','Export does not rewrite the stored draft');assert.equal(headline?.text?.style?.fontSize,100);assert.equal(headline?.text?.style?.leading,130);assert.equal(headline?.text?.style?.tracking,25);assert.equal(headline?.text?.transform?.[1],-.06);assert.equal(headline?.text?.style?.font?.name,'MFZaoZiGongFangNoncommercial-Regular');assert.deepEqual(Object.fromEntries(Object.entries(headline?.text?.style?.fillColor??{}).map(([k,v])=>[k,Math.round(v as number)])),{r:18,g:52,b:86});
 assert.equal(decoded.children?.[1].children?.length,template.fields.length);assert(decoded.children?.[1].children?.every(l=>l.text));assert.equal(decoded.children?.[2].left,template.artwork!.x-4);
 const affected=templates.find(item=>item.id==='5')!,longName='海滩木太平洋海岸高速 20L\n印度淡色艾尔',price='合成特酷杯375mL ¥48';
 const affectedEdits={...Object.fromEntries(affected.fields.map(f=>[f.key,{text:f.typography!.referenceText,scale:1,color:f.color}])),title:{text:longName,scale:1,color:'#123456',fit:'adapt' as const},attributes:{text:price,scale:1,color:'#123456',fit:'adapt' as const}};
 const affectedPsd=await createPosterPsd(affected,affectedEdits,'',canvas(POSTER_WIDTH,POSTER_HEIGHT),{manifest:{layers:[{name:'合成布局验收层',image:'/posters/layers/5/0.webp',x:0,y:0,width:1,height:1}]},createCanvas:canvas,loadImage:async()=>({width:1,height:1}) as HTMLImageElement});
 const affectedDecoded=readPsd(writePsdUint8Array(affectedPsd),{skipLayerImageData:true,skipCompositeImageData:true,skipThumbnail:true}),affectedTexts=affectedDecoded.children?.[1].children;
 assert.equal(affectedTexts?.find(layer=>layer.name===affected.fields.find(field=>field.key==='title')!.label)?.text?.text.replace(/\s/g,''),longName.replace(/\s/g,''),'PSD preserves every title character while wrapping within the original frame');
 assert.equal(affectedTexts?.find(layer=>layer.name===affected.fields.find(field=>field.key==='attributes')!.label)?.text?.text,price,'Confirmed cup/price remains one line in the PSD');
 assert.equal(affectedEdits.title.text,longName,'Export never rewrites the saved original');
 const manualTitle={text:longName,scale:1,color:'#123456',fontSize:60},manualRuntime={manifest:{layers:[{name:'合成字号验收层',image:'/posters/layers/5/0.webp',x:0,y:0,width:1,height:1}]},createCanvas:canvas,loadImage:async()=>({width:1,height:1}) as HTMLImageElement};
 const pngLayout=drawPosterText(canvas(POSTER_WIDTH,POSTER_HEIGHT).getContext('2d')!,affected.fields.find(field=>field.key==='title')!,manualTitle);assert(pngLayout.fits);assert.equal(pngLayout.size,60,'PNG rendering honors an explicit title size');
 const manualPsd=await createPosterPsd(affected,{...affectedEdits,title:manualTitle},'',canvas(POSTER_WIDTH,POSTER_HEIGHT),manualRuntime),manualDecoded=readPsd(writePsdUint8Array(manualPsd),{skipLayerImageData:true,skipCompositeImageData:true,skipThumbnail:true});assert.equal(manualDecoded.children?.[1].children?.find(layer=>layer.name===affected.fields.find(field=>field.key==='title')!.label)?.text?.style?.fontSize,60,'Editable PSD retains the exact manual title size');
 await assert.rejects(()=>createPosterPsd(affected,{...affectedEdits,title:{...manualTitle,fontSize:110}},'',canvas(POSTER_WIDTH,POSTER_HEIGHT),manualRuntime),/文字过长/,'Oversized manual typography is rejected instead of silently exported at a different size');
 const straight=templates.find(item=>item.id==='9')!;
 const straightEdits=Object.fromEntries(straight.fields.map(f=>[f.key,{text:'',scale:1,color:f.color}]));
 const sample='金色泡沫铺开一小片';
 const mixed=await createPosterPsd(straight,{...straightEdits,headline:{text:sample,scale:1,color:'#000000'},tagline:{text:'IPA麦香',scale:1,color:'#123456',font:'PosterImpact'}},'',canvas(POSTER_WIDTH,POSTER_HEIGHT),{...manualRuntime,manifest:{layers:[{...manualRuntime.manifest.layers[0],image:'/posters/layers/9/0.webp'}]}});
 const mixedLayers=readPsd(writePsdUint8Array(mixed),{skipLayerImageData:true,skipCompositeImageData:true,skipThumbnail:true}).children?.[1].children;
 assert.equal(mixedLayers?.find(layer=>layer.text?.text===sample)?.text?.style?.font?.name,'MFZaoZiGongFangNoncommercial-Regular');
 const taglinePsd=mixedLayers?.find(layer=>layer.text?.text==='IPA麦香')?.text;
 assert.deepEqual(taglinePsd?.styleRuns?.map(run=>[run.length,run.style.font?.name]),[[3,'Impact'],[2,'SourceHanSansSC-Heavy']]);
 console.log('PASS: all 17 template layer assets; real PSD round-trip retains separate background, native editable text, font/color, logo and source artwork positions.');
}
void run().catch(e=>{console.error(e);process.exitCode=1;});
