import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {inflateSync} from 'node:zlib';
import {PDFDocument,rgb,type PDFPage} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
export type StatementPdfInput={title:string;supplierName:string;month:string;number:string;version:number;status:string;exportedAt?:string;confirmedBy?:string;confirmedAt?:string;logo?:Uint8Array;rows:{order:string;date:string;beer:string;quantity:string;unit:string;amount:string;logistics?:string}[];totals:{label:string;value:string}[];notes?:string[]};
export const STATEMENT_PDF_MAX_BYTES=5_000_000;
export class StatementPdfError extends Error {}
export function assertStatementPdfSize(bytes:Uint8Array){if(bytes.byteLength>=STATEMENT_PDF_MAX_BYTES)throw new StatementPdfError('结算单超过5 MB，导出未完成，请重试或联系管理员');}
const W=841.89,H=595.276,M=32;
/** Pure presentation: downloads never mutate confirmation, approval or payment. */
export async function statementPdf(input:StatementPdfInput){
 const textCorpus=[input.title,input.supplierName,input.month,input.number,String(input.version),input.status,input.exportedAt||'',input.confirmedBy||'',input.confirmedAt||'',...input.rows.flatMap(row=>Object.values(row)),...input.totals.flatMap(item=>[item.label,item.value]),...(input.notes||[]),'NAUGHTY MONKEY v0123456789 单号 / 版本 · 未提供 订单 日期 酒款 / 规格 数量 单价 金额 确认记录（续） 我方确认：已记录人员 待核对：尚未在系统内确认本版本 线下核对 / 签字：__________________ 第 / 页 导出 / 付款信息截至 '+new Date().toISOString()].join('\n');
 const codepoints=[...new Set([...Array.from({length:95},(_,index)=>index+32),...Array.from(textCorpus,character=>character.codePointAt(0)!)])];
 const doc=await PDFDocument.create();
 // Retain only the glyphs used in this document. Reconstructing the OTF below
 // also gives fontkit correct CFF table offsets (direct WOFF subsetting does not).
 doc.registerFontkit({create(data:Uint8Array){
  const parsed:any=fontkit.create(Buffer.from(data)),layout=parsed.layout.bind(parsed),shaped=new Map<string,any>();
  // fontkit's CID CFF subsetter assigns a returning glyph to the last seen
  // font dictionary. Chinese and Latin runs revisit dictionaries, so track
  // each original dictionary explicitly (including its own local subroutines).
  const createSubset=parsed.createSubset.bind(parsed);
  parsed.createSubset=()=>{const subset=createSubset();
   // The bundled encoder writes the CFF table byte length into the one-byte
   // header offSize. It must be 1..4; four bytes cover all supported PDFs.
   if(subset.cff){const encode=subset.encode.bind(subset);subset.encode=(stream:any)=>{const length=subset.cff.length;subset.cff.length=4;try{return encode(stream);}finally{subset.cff.length=length;}};}
   if(typeof subset.subsetFontdict==='function')subset.subsetFontdict=function(top:any){
   top.FDArray=[];top.FDSelect={version:0,fds:[]};const dictionaries=new Map<number,{index:number;used:Record<string,boolean>}>();
   for(const gid of this.glyphs){const original=this.cff.fdForGlyph(gid);if(original==null)continue;let entry=dictionaries.get(original);
    if(!entry){entry={index:top.FDArray.length,used:{}};dictionaries.set(original,entry);top.FDArray.push({...this.cff.topDict.FDArray[original]});}
    top.FDSelect.fds.push(entry.index);const glyph=this.font.getGlyph(gid);void glyph.path;for(const id in glyph._usedSubrs)entry.used[id]=true;
   }
   for(const {index,used} of dictionaries.values()){const dictionary=top.FDArray[index];dictionary.FontName=this.addString('StatementSubset'+index);if(dictionary.Private?.Subrs)dictionary.Private={...dictionary.Private,Subrs:this.subsetSubrs(dictionary.Private.Subrs,used)};}
  };return subset;};
  Object.defineProperty(parsed,'characterSet',{value:codepoints.filter(code=>parsed.hasGlyphForCodePoint(code)),configurable:true});
  // Wrapping asks for the same prefixes for each repeated product/column. Cache
  // immutable glyph runs within this document only, with a bounded entry count.
  parsed.layout=(value:string,...options:any[])=>{const key=JSON.stringify([value,options]);if(shaped.has(key))return shaped.get(key);const run=layout(value,...options);if(shaped.size>=4096)shaped.clear();shaped.set(key,run);return run;};
  return parsed;
 }});
 doc.setTitle(input.title+' '+input.supplierName+' '+input.month);doc.setAuthor('Naughty Monkey');
 const woff=await readFile(path.join(process.cwd(),'public/posters/fonts/adobe-heiti.woff'));
 if(woff.toString('ascii',0,4)!=='wOFF')throw Error('账单字体格式不正确');
 // Reconstruct the original OpenType container from the WOFF table directory.
 const count=woff.readUInt16BE(12),bytes=Buffer.alloc(woff.readUInt32BE(16));woff.copy(bytes,0,4,8);bytes.writeUInt16BE(count,4);const power=2**Math.floor(Math.log2(count));bytes.writeUInt16BE(power*16,6);bytes.writeUInt16BE(Math.log2(power),8);bytes.writeUInt16BE(count*16-power*16,10);let offset=12+count*16;
 for(let i=0;i<count;i++){const at=44+i*20,entry=12+i*16,source=woff.readUInt32BE(at+4),compressed=woff.readUInt32BE(at+8),length=woff.readUInt32BE(at+12),stored=woff.subarray(source,source+compressed),table=compressed===length?stored:inflateSync(stored);if(table.length!==length)throw Error('账单字体表不完整');woff.copy(bytes,entry,at,at+4);bytes.writeUInt32BE(woff.readUInt32BE(at+16),entry+4);bytes.writeUInt32BE(offset,entry+8);bytes.writeUInt32BE(length,entry+12);table.copy(bytes,offset);offset=(offset+length+3)&~3;}
 const font=await doc.embedFont(bytes,{subset:true}),logo=await doc.embedPng(input.logo||await readFile(path.join(process.cwd(),'public/brand/statement-logo.png')));
 const ink=rgb(.14,.2,.17),muted=rgb(.39,.43,.4),green=rgb(.25,.38,.28),line=rgb(.83,.86,.82),pages:PDFPage[]=[];
 let page!:PDFPage,y=0;
 function wrap(text:string,width:number,size:number){const lines:string[]=[];let s='';for(const c of String(text||'未提供').replace(/[\u0000-\u001f]/g,' ')){if(s&&font.widthOfTextAtSize(s+c,size)>width){lines.push(s);s=c;}else s+=c;}if(s)lines.push(s);return lines.length?lines:['未提供'];}
 function text(value:string,x:number,yy:number,size=9,color=ink){page.drawText(String(value),{x,y:yy,font,size,color});}
 function header(withTable=true){page=doc.addPage([W,H]);pages.push(page);const dims=logo.scaleToFit(52,47);page.drawImage(logo,{x:M,y:H-78,width:dims.width,height:dims.height});text('NAUGHTY MONKEY',M+66,H-45,10,green);text(input.title,M+66,H-68,18);y=H-109;text(input.supplierName,M,y,12);text(input.month+' · '+input.status,W-220,y,10,green);y-=22;text('单号 '+input.number+'  /  版本 '+input.version,M,y,8,muted);y-=19;page.drawLine({start:{x:M,y},end:{x:W-M,y},thickness:1,color:line});y-=23;if(withTable)tableHead();}
 const cols=[M,M+125,M+222,M+525,M+580,M+665],widths=[119,91,297,49,79,107],labels=['订单','日期','酒款 / 规格','数量','单价','金额'];
 function tableHead(){page.drawRectangle({x:M,y:y-7,width:W-M*2,height:25,color:rgb(.93,.95,.92)});labels.forEach((s,i)=>text(s,cols[i]+3,y+1,9,green));y-=27;}
 function ensure(height:number,withTable=true){if(y-height<M+40)header(withTable);}
 header();
 for(const row of input.rows){
  const cells=[row.order,row.date,row.beer,row.quantity,row.unit,row.amount].map((s,i)=>wrap(s,widths[i]-7,8.5));let offset=0,max=Math.max(...cells.map(c=>c.length));const fullHeight=max*13+23+(row.logistics?wrap(row.logistics,W-M*2-12,8).length*13:0);if(fullHeight<H-250)ensure(fullHeight);
  while(offset<max){ensure(32);const available=Math.max(1,Math.floor((y-M-45)/13)),count=Math.min(max-offset,available);for(let i=0;i<cells.length;i++)for(let j=0;j<count;j++){const value=cells[i][offset+j];if(value!==undefined)text(value,cols[i]+3,y-j*13,8.5);}y-=count*13+10;offset+=count;if(offset<max)header();}
  if(row.logistics){for(const ln of wrap(row.logistics,W-M*2-12,8)){ensure(17);text(ln,M+6,y,8,muted);y-=13;}}
  page.drawLine({start:{x:M,y:y+4},end:{x:W-M,y:y+4},thickness:.4,color:line});y-=12;
 }
 // Use the landscape width for money so a short order retains its complete
 // confirmation section on one page instead of spending five vertical rows.
 const moneyColumns=Math.min(6,Math.max(1,input.totals.length)),moneyGap=8,moneyWidth=(W-M*2-moneyGap*(moneyColumns-1))/moneyColumns;
 for(let start=0;start<input.totals.length;start+=moneyColumns){
  const cards=input.totals.slice(start,start+moneyColumns).map(item=>({label:wrap(item.label,moneyWidth-16,8.5),value:wrap(item.value,moneyWidth-16,11)}));
  const labelsHeight=Math.max(...cards.map(card=>card.label.length))*11,valuesHeight=Math.max(...cards.map(card=>card.value.length))*14,height=labelsHeight+valuesHeight+19;ensure(height+10,false);
  cards.forEach((card,index)=>{const x=M+index*(moneyWidth+moneyGap);page.drawRectangle({x,y:y-height+4,width:moneyWidth,height,borderWidth:.5,borderColor:line,color:rgb(.96,.97,.95)});card.label.forEach((value,row)=>text(value,x+8,y-8-row*11,8.5,muted));card.value.forEach((value,row)=>text(value,x+moneyWidth-8-font.widthOfTextAtSize(value,11),y-labelsHeight-15-row*14,11,green));});y-=height+10;
 }
 const confirmationRows:{value:string;size:number;color:ReturnType<typeof rgb>;height:number}[]=[{value:'确认记录',size:11,color:green,height:20},...wrap(input.confirmedAt?`我方确认：${input.confirmedBy||'已记录人员'} / ${input.confirmedAt}`:'待核对：尚未在系统内确认本版本',W-M*2,9).map(value=>({value,size:9,color:ink,height:14}))];
 for(const note of input.notes||[]){const lines=wrap(note,W-M*2,8);lines.forEach((value,index)=>confirmationRows.push({value,size:8,color:muted,height:12+(index===lines.length-1?3:0)}));}
 const signatureHeight=28,bottom=M+40,maxConfirmationHeight=H-173-bottom,confirmationHeight=confirmationRows.reduce((sum,row)=>sum+row.height,0)+signatureHeight;
 if(confirmationHeight<=maxConfirmationHeight)ensure(confirmationHeight,false);else ensure(100,false);
 for(let index=0;index<confirmationRows.length;index++){
  const row=confirmationRows[index],remaining=confirmationRows.slice(index).reduce((sum,item)=>sum+item.height,0)+signatureHeight;
  // A large notes section may continue, while its final note and signature
  // always move together. A signature is never allowed to create its own page.
  if((remaining<=maxConfirmationHeight-20&&y-remaining<bottom)||y-row.height<bottom){header(false);if(index>0){text('确认记录（续）',M,y,11,green);y-=20;}}
  text(row.value,M,y,row.size,row.color);y-=row.height;
 }
 text('线下核对 / 签字：__________________',M,y-16,9,muted);
 const exported=input.exportedAt||new Date().toISOString();
 pages.forEach((p,i)=>{page=p;page.drawLine({start:{x:M,y:44},end:{x:W-M,y:44},thickness:.5,color:line});text(input.number+' · v'+input.version,M,29,7,muted);text('第 '+(i+1)+' / '+pages.length+' 页',W-M-65,29,8,muted);text('导出 / 付款信息截至 '+exported,M,15,7,muted);});
 // pdf-lib declares its CFF subset as CIDFontType0C; do not relabel that
 // raw subset as a whole OpenType font. One shared subset serves every page.
 const result=new Uint8Array(await doc.save());assertStatementPdfSize(result);return result;
}
export function pdfDownload(bytes:Uint8Array,filename:string){assertStatementPdfSize(bytes);return new Response(bytes as BodyInit,{headers:{'Content-Type':'application/pdf','Content-Disposition':"attachment; filename=statement.pdf; filename*=UTF-8''"+encodeURIComponent(filename+'.pdf'),'Cache-Control':'private, no-store','Vary':'Cookie','X-Content-Type-Options':'nosniff'}});}
