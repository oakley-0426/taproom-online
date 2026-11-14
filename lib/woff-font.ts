import {readFile} from 'node:fs/promises';
import {inflateSync} from 'node:zlib';

/** Restore the OpenType table offsets needed by fontkit when reading CFF outlines. */
export async function openTypeFromWoff(filename:string){
 const woff=await readFile(filename);
 if(woff.toString('ascii',0,4)!=='wOFF')throw Error('字体格式不正确');
 const count=woff.readUInt16BE(12), bytes=Buffer.alloc(woff.readUInt32BE(16));
 woff.copy(bytes,0,4,8);
 bytes.writeUInt16BE(count,4);
 const power=2**Math.floor(Math.log2(count));
 bytes.writeUInt16BE(power*16,6);
 bytes.writeUInt16BE(Math.log2(power),8);
 bytes.writeUInt16BE(count*16-power*16,10);
 let offset=12+count*16;
 for(let i=0;i<count;i++){
  const at=44+i*20, entry=12+i*16, source=woff.readUInt32BE(at+4);
  const compressed=woff.readUInt32BE(at+8), length=woff.readUInt32BE(at+12);
  const stored=woff.subarray(source,source+compressed);
  const table=compressed===length?stored:inflateSync(stored);
  if(table.length!==length)throw Error('字体表不完整');
  woff.copy(bytes,entry,at,at+4);
  bytes.writeUInt32BE(woff.readUInt32BE(at+16),entry+4);
  bytes.writeUInt32BE(offset,entry+8);
  bytes.writeUInt32BE(length,entry+12);
  table.copy(bytes,offset);
  offset=(offset+length+3)&~3;
 }
 return bytes;
}
