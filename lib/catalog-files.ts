import {createHash} from 'node:crypto';
export const catalogFileTypes:Record<string,string>={pdf:'application/pdf',txt:'text/plain',csv:'text/csv',tsv:'text/tab-separated-values',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'};
export type CatalogFileInfo={id:string;name:string;size:number;createdAt:string;textStatus?:'ready'|'failed'|'pending';textError?:string};
export function catalogFileName(name:string){
 const clean=name.split(/[\\/]/).at(-1)!.replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,180),extension=clean.split('.').at(-1)!.toLowerCase();
 if(!clean||!catalogFileTypes[extension])throw Error('支持PDF、TXT、CSV、TSV、XLSX、PNG、JPG和WebP');
 return {name:clean,mime:catalogFileTypes[extension],extension};
}
export function catalogFileHeader(extension:string,header:Buffer,size:number){
 if(!size)throw Error('请选择非空文件');
 if(extension==='pdf'&&!header.subarray(0,1024).includes(Buffer.from('%PDF-')))throw Error('文件不是有效的PDF');
}
export function prepareCatalogFile(name:string,bytes:Buffer){
 const info=catalogFileName(name);catalogFileHeader(info.extension,bytes,bytes.length);
 return {id:createHash('sha256').update(bytes).digest('hex'),name:info.name,size:bytes.length,mime:info.mime};
}
