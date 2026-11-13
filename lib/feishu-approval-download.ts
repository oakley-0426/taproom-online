import {createHash} from 'node:crypto';
import {request} from 'node:https';
import {isIP} from 'node:net';
import sharp from 'sharp';
import {publicEndpoint,pinnedLookup} from './public-product-page';
import {FeishuApprovalError} from './feishu-approval-client';
import {createFeishuApprovalDnsResolver,FEISHU_APPROVAL_DNS_MESSAGE,type FeishuApprovalDnsTransport} from './feishu-approval-dns';
import type {FeishuApprovalConfig,FeishuAttachmentCandidate} from './feishu-approval-types';

export const FEISHU_APPROVAL_FILE_LIMIT=5*1024*1024;
type Endpoint={address:string;family:4|6};
type Resolver=(hostname:string)=>Promise<{address:string;family:number}[]>;
type Loaded={status:number;headers:Record<string,string|string[]|undefined>;bytes:Buffer};
type Loader=(url:URL,endpoint:Endpoint,limit:number,signal:AbortSignal)=>Promise<Loaded>;
type Mime='image/png'|'image/jpeg'|'image/webp'|'application/pdf';
const allowed:Record<string,string>={'image/png':'png','image/jpeg':'jpeg','image/webp':'webp','application/pdf':'pdf'};
// Narrow project admission rule for observed approval CDN nodes, not an official exhaustive host list.
const signedCdnHost=/^(?:p|lf)[0-9]{1,2}-approval-sign\.feishucdn\.com$/;
const limitError=(limit:number)=>new FeishuApprovalError(limit<FEISHU_APPROVAL_FILE_LIMIT?'飞书附件超过本次剩余下载额度，未下载':'飞书附件超过5MiB，未下载',413);
const load:Loader=(url,endpoint,limit,signal)=>new Promise((resolve,reject)=>{
 const req=request(url,{method:'GET',agent:false,lookup:pinnedLookup(endpoint),servername:url.hostname,signal,headers:{Accept:'image/png,image/jpeg,image/webp,application/pdf','Accept-Encoding':'identity'}},response=>{
  void(async()=>{
   const status=response.statusCode||0,headers=response.headers;
   if(status<200||status>=300){response.destroy();resolve({status,headers,bytes:Buffer.alloc(0)});return;}
   const length=headers['content-length'];
   if(length&&(!/^\d+$/.test(length)||Number(length)>limit)){response.destroy();throw limitError(limit);}
   if(headers['content-encoding']&&headers['content-encoding']!=='identity'){response.destroy();throw new FeishuApprovalError('飞书附件响应格式不支持',422);}
   const chunks:Buffer[]=[];let size=0;
   try{for await(const chunk of response){const part=Buffer.from(chunk);size+=part.length;if(size>limit)throw limitError(limit);chunks.push(part);}}
   finally{response.destroy();}
   resolve({status,headers,bytes:Buffer.concat(chunks)});
  })().catch(reject);
 });
 req.on('error',reject);req.end();
});
function checkedUrl(value:string,hosts:string[],allowSignedCdn:boolean){
 let url:URL;try{url=new URL(value);}catch{throw new FeishuApprovalError('飞书附件地址无效',422);}
 const approvedHost=hosts.includes(url.hostname.toLowerCase())||allowSignedCdn&&signedCdnHost.test(url.hostname);
 if(value.length>8192||url.protocol!=='https:'||url.username||url.password||url.port&&url.port!=='443'||isIP(url.hostname)||!approvedHost)throw new FeishuApprovalError('飞书附件来源未获准，未下载',422);
 return url;
}
export function approvalAttachmentName(value:string,mime:Mime){
 const name=value.normalize('NFKC').replace(/[\u0000-\u001f\u007f/\\]/g,'').replace(/https?:\S+/gi,'').trim().slice(0,100)||'审批附件';
 return name.replace(/\.(?:png|jpe?g|webp|pdf)$/i,'')+'.'+(mime==='image/jpeg'?'jpg':allowed[mime]);
}
export async function validateApprovalAttachment(bytes:Buffer,mime:Mime){
 if(!bytes.length||bytes.length>FEISHU_APPROVAL_FILE_LIMIT)throw new FeishuApprovalError('飞书附件为空或超过5MiB',413);
 if(mime==='application/pdf'){
  if(!bytes.subarray(0,8).toString('ascii').match(/^%PDF-\d\.\d/)||!bytes.subarray(Math.max(0,bytes.length-1024)).toString('latin1').includes('%%EOF'))throw new FeishuApprovalError('飞书PDF附件内容无效',422);
  return;
 }
 try{const image=sharp(bytes,{limitInputPixels:16000000,animated:true,failOn:'warning'}),metadata=await image.metadata();if(metadata.format!==allowed[mime]||!metadata.width||!metadata.height||(metadata.pages||1)!==1)throw Error();await image.raw().toBuffer();}
 catch{throw new FeishuApprovalError('飞书图片损坏、格式不符、超过像素上限或包含动画',422);}
}
export function createFeishuApprovalDownloader(config:FeishuApprovalConfig,dependencies:{resolve?:Resolver;load?:Loader;dnsTransport?:FeishuApprovalDnsTransport}={}){
 const hosts=[...new Set(config.downloadHosts.map(host=>host.toLowerCase()))];
 const allowSignedCdn=config.allowSignedCdn===true;
 const cloudflareDns=createFeishuApprovalDnsResolver({transport:dependencies.dnsTransport});
 return async(candidate:FeishuAttachmentCandidate,signal?:AbortSignal,limitBytes=FEISHU_APPROVAL_FILE_LIMIT):Promise<{bytes:Buffer;name:string;mimeType:Mime;sha256:string}>=>{
  if(!Number.isSafeInteger(limitBytes)||limitBytes<=0||limitBytes>FEISHU_APPROVAL_FILE_LIMIT)throw new FeishuApprovalError('飞书附件下载额度无效，未下载',413);
  if(!hosts.length&&!allowSignedCdn)throw new FeishuApprovalError('尚未配置飞书附件下载主机，未下载附件',503);
  const controller=new AbortController(),combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{return await Promise.race([(async()=>{
   let source=candidate.sourceUrl;
   for(let hop=0;hop<4;hop++){
    combined.throwIfAborted();const url=checkedUrl(source,hosts,allowSignedCdn);
    let endpoint:Endpoint;
    try{endpoint=await publicEndpoint(url.hostname,dependencies.resolve||(config.dns==='cloudflare'?(host=>cloudflareDns(host,combined)):undefined));}
    catch{combined.throwIfAborted();throw new FeishuApprovalError(FEISHU_APPROVAL_DNS_MESSAGE,503);}
    combined.throwIfAborted();
    const response=await(dependencies.load||load)(url,endpoint,limitBytes,combined);combined.throwIfAborted();
    if([301,302,303,307,308].includes(response.status)){
     const location=response.headers.location;if(typeof location!=='string')throw new FeishuApprovalError('飞书附件跳转地址无效',422);
     try{source=new URL(location,url).href;}catch{throw new FeishuApprovalError('飞书附件跳转地址无效',422);}continue;
    }
    if(response.status===401||response.status===403||response.status===404)throw new FeishuApprovalError('飞书附件链接已失效或不可读取，请重新同步',422);
    if(response.status!==200)throw new FeishuApprovalError('飞书附件暂不可读取，请重试',503);
    const length=response.headers['content-length'];
    if(length!==undefined&&(typeof length!=='string'||!/^\d+$/.test(length)||Number(length)>limitBytes)||response.bytes.length>limitBytes)throw limitError(limitBytes);
    const mime=String(response.headers['content-type']||'').split(';')[0].trim().toLowerCase();
    if(!Object.hasOwn(allowed,mime))throw new FeishuApprovalError('飞书附件仅支持PNG、JPEG、WebP或PDF',422);
    await validateApprovalAttachment(response.bytes,mime as Mime);combined.throwIfAborted();
    return {bytes:response.bytes,name:approvalAttachmentName(candidate.name,mime as Mime),mimeType:mime as Mime,sha256:createHash('sha256').update(response.bytes).digest('hex')};
   }
   throw new FeishuApprovalError('飞书附件跳转过多，未下载',422);
  })(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new FeishuApprovalError('飞书附件下载超时，请重试',503));},15000);}),...(signal?[new Promise<never>((_,reject)=>{if(signal.aborted)reject(new FeishuApprovalError('飞书附件下载已取消',503));else combined.addEventListener('abort',()=>reject(new FeishuApprovalError('飞书附件下载已取消',503)),{once:true});})]:[])]);}
  catch(error){if(error instanceof FeishuApprovalError)throw error;throw new FeishuApprovalError('飞书附件来源或连接不可用，未下载',503);}
  finally{clearTimeout(timer);controller.abort();}
 };
}
