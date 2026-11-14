import path from 'node:path';
import sharp from 'sharp';
import fontkit from '@pdf-lib/fontkit';
import {openTypeFromWoff} from './woff-font';
import type {Report} from './domain';
import {presentDailyReport} from './daily-board-report';

const fontfile=path.join(process.cwd(),'public/posters/fonts/bold.woff');
const width=1600, margin=32, gap=16, padding=19, top=132;
const cardWidth=(width-margin*2-gap*3)/4;
const accents=['#b68a43','#639280','#b57c45','#8d729d'];
const ink='#29352e', muted='#536259', paper='#fffefa';
export async function dailyBoardImage(report:Pick<Report,'day'|'version'|'text'|'boardSnapshot'>):Promise<Buffer>{
 const snapshot=presentDailyReport(report).boardSnapshot;
 if(!snapshot||snapshot.boards.length!==4)throw Error('此版日报缺少四板快照，无法生成酒板截图。');
 const font=fontkit.create(await openTypeFromWoff(fontfile));
 const paths=new Map<number,string>(), layers:string[]=[];
 function label(value:string,left:number,y:number,maxWidth:number,size:number,color=ink){
  const scale=size/font.unitsPerEm, lineHeight=Math.ceil(size*1.5);
  let x=0, baseline=y+size;
  const uses:string[]=[];
  for(const character of value.trim()){
   if(character==='\r')continue;
   const glyph=font.glyphForCodePoint(character.codePointAt(0)!);
   const advance=glyph.advanceWidth*scale;
   if(character==='\n'||(x>0&&x+advance>maxWidth)){
    baseline+=lineHeight;x=0;
   }
   if(baseline>11900)throw Error('本版日报内容超出飞书单张图片尺寸。');
   if(character==='\n')continue;
   if(!paths.has(glyph.id))paths.set(glyph.id,glyph.path.toSVG());
   uses.push('<use xlink:href="#g'+glyph.id+'" transform="translate('+(left+x)+' '+baseline+') scale('+scale+' '+(-scale)+')"/>');
   x+=advance;
  }
  layers.push('<g fill="'+color+'">'+uses.join('')+'</g>');
  return baseline+Math.ceil(size*.25);
 }
 label('营业日报    '+report.day+' · 第'+report.version+'版',margin,28,width-margin*2,35);
 label('每日消耗按售罄记录列示，实际升数待核对。待采购按关店时的备用缺口列示。',margin,86,width-margin*2,22,muted);
 let bottom=top;
 for(const [i,board] of snapshot.boards.entries()){
  const x=margin+i*(cardWidth+gap)+padding,inner=cardWidth-padding*2;
  let y=label(board.name,x,top+22,inner,29);
  for(const [heading,items,empty] of [
   ['每日消耗',board.consumption,'未记录售罄；实际消耗待核对'],
   ['待采购',board.purchasing,'生成时未见备用缺口；仍需按原订单核对']
  ] as const){
   y=label(heading,x,y+26,inner,23);
   for(const line of items.length?items:[empty])y=label('• '+line,x,y+12,inner,21);
  }
  bottom=Math.max(bottom,y+padding);
 }
 let end=bottom;
 if(snapshot.unclassified.length){
  end=label('待核对归属',margin,end+24,width-2*margin,23);
  for(const line of snapshot.unclassified)end=label('• '+line,margin,end+8,width-2*margin,21);
 }
 const height=end+margin;
 const cards=snapshot.boards.map((_,i)=>{
  const x=margin+i*(cardWidth+gap);
  return '<rect x="'+x+'" y="'+top+'" width="'+cardWidth+'" height="'+(bottom-top)+'" rx="10" fill="'+paper+'" stroke="#dbdfd4" stroke-width="2"/>'+
   '<rect x="'+(x+1)+'" y="'+top+'" width="'+(cardWidth-2)+'" height="6" rx="3" fill="'+accents[i]+'"/>';
 }).join('');
 const defs=[...paths].map(([id,d])=>'<path id="g'+id+'" d="'+d+'"/>').join('');
 const svg='<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="'+width+'" height="'+height+'"><defs>'+defs+'</defs><rect width="100%" height="100%" fill="#fff"/>'+cards+layers.join('')+'</svg>';
 return sharp(Buffer.from(svg)).png().toBuffer();
}
