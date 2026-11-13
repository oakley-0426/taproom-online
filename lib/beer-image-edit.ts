/** The preview and saved raster share these pixel coordinates. No enlargement. */
export type BeerImageEdit={turns:number;square:boolean;zoom:number;x:number;y:number};
export const originalBeerImageEdit=():BeerImageEdit=>({turns:0,square:false,zoom:1,x:0,y:0});
export function beerImageEditGeometry(width:number,height:number,edit:BeerImageEdit){
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1||width*height>40000000)throw Error('图片尺寸无效或超过4000万像素，请选择较小原图。');
 const turns=((Math.round(edit.turns)%4)+4)%4,rotatedWidth=turns%2?height:width,rotatedHeight=turns%2?width:height,zoom=Math.max(1,Math.min(3,Number.isFinite(edit.zoom)?edit.zoom:1));
 const cropWidth=Math.max(1,Math.floor((edit.square?Math.min(rotatedWidth,rotatedHeight):rotatedWidth)/zoom)),cropHeight=Math.max(1,Math.floor((edit.square?Math.min(rotatedWidth,rotatedHeight):rotatedHeight)/zoom));
 const position=(v:number)=>Math.max(-100,Math.min(100,Number.isFinite(v)?v:0));
 return {turns,rotatedWidth,rotatedHeight,width:cropWidth,height:cropHeight,left:Math.round((rotatedWidth-cropWidth)*(position(edit.x)+100)/200),top:Math.round((rotatedHeight-cropHeight)*(position(edit.y)+100)/200)};
}
export function drawBeerImageEdit(canvas:HTMLCanvasElement,image:HTMLImageElement,edit:BeerImageEdit,preview=false){
 const box=beerImageEditGeometry(image.naturalWidth,image.naturalHeight,edit),scale=preview?Math.min(1,1200/Math.max(box.width,box.height)):1;
 canvas.width=Math.max(1,Math.round(box.width*scale));canvas.height=Math.max(1,Math.round(box.height*scale));
 const context=canvas.getContext('2d');if(!context)throw Error('浏览器暂不支持图片编辑，请更换浏览器后重试。');
 context.scale(canvas.width/box.width,canvas.height/box.height);context.translate(-box.left,-box.top);context.translate(box.rotatedWidth/2,box.rotatedHeight/2);context.rotate(box.turns*Math.PI/2);context.drawImage(image,-image.naturalWidth/2,-image.naturalHeight/2);return box;
}
export const beerImageFileIssue=(file:Pick<File,'size'|'type'>)=>!file.size?'请选择非空图片。':file.size>20*1024*1024?'图片不能超过20MB。':!['image/jpeg','image/png','image/webp'].includes(file.type)?'请选择静态 JPG、PNG 或 WebP 图片。':'';
