import {createHash} from 'node:crypto';
import {isIP} from 'node:net';

const loopback=(hostname:string)=>['localhost','127.0.0.1','[::1]'].includes(hostname);
export function publicApplicationOrigin():URL|null{
 const value=process.env.APP_PUBLIC_ORIGIN;if(!value)return null;
 try{const url=new URL(value);return url.origin===value&&url.protocol==='https:'&&!url.username&&!url.password&&!loopback(url.hostname)?url:null;}catch{return null;}
}
/** The app must listen only on loopback; the ingress overwrites all forwarded headers. */
export function trustedPublicProxy(request:Request):boolean{
 const publicOrigin=publicApplicationOrigin();if(process.env.APP_TRUSTED_PROXY!=='true'||!publicOrigin)return false;
 try{
  const transport=new URL(request.url);
  return (loopback(transport.hostname)||transport.hostname===publicOrigin.hostname)&&
   request.headers.get('host')===publicOrigin.host&&
   request.headers.get('x-forwarded-host')===publicOrigin.host&&request.headers.get('x-forwarded-proto')==='https';
 }catch{return false;}
}
// The existing SSH tunnel reaches a separate loopback-only Nginx listener on 3082.
// Its Host contains the browser's forwarded port. Next may rewrite the URL to localhost:3002.
export function privateSupplierProxy(request:Request):boolean {
 if(process.env.APP_DEPLOYMENT_ENV!=='test'||process.env.APP_TRUSTED_PROXY!=='true'||
    process.env.APP_PUBLIC_ORIGIN!=='https://test.naughtymonkey.cn')return false;
 try {
  const transport=new URL(request.url),host=request.headers.get('host');
  if(!host||transport.protocol!=='http:'||!loopback(transport.hostname)||
     !/^\/api\/supplier\//.test(transport.pathname))return false;
  const publicSide=new URL('http://'+host);
  return loopback(publicSide.hostname)&&publicSide.host===host&&
    request.headers.get('origin')===publicSide.origin&&request.headers.get('x-forwarded-host')===host&&
    request.headers.get('x-forwarded-proto')==='http'&&request.headers.get('x-forwarded-port')==='3082'&&
    ['127.0.0.1','::1'].includes(request.headers.get('x-forwarded-for')||'');
 }catch{return false;}
}
export function trustedClientKey(request:Request):string|null{
 if(!trustedPublicProxy(request))return null;
 // A chain is not accepted. The sole trusted ingress replaces, never appends, this value.
 const ip=request.headers.get('x-forwarded-for')?.trim();
 return ip&&isIP(ip)?createHash('sha256').update(ip.toLowerCase()).digest('hex'):null;
}
export function localSetupRequest(request:Request):boolean{
 try{const url=new URL(request.url),host=request.headers.get('host')||url.host;return process.env.APP_DEPLOYMENT_ENV!=='production'&&!process.env.APP_PUBLIC_ORIGIN&&loopback(url.hostname)&&loopback(new URL(url.protocol+'//'+host).hostname);}catch{return false;}
}
export class RequestInputError extends Error{constructor(message:string,public status:number){super(message);}}
export async function readBoundedJson(request:Request,maxBytes:number,allowLegacyLoopback=false):Promise<Record<string,unknown>>{
 if(allowLegacyLoopback&&localSetupRequest(request)&&(!request.headers.has('content-type')||/^text\/plain(?:;|$)/i.test(request.headers.get('content-type')||''))){
  const raw=await request.text();
  if(Buffer.byteLength(raw)>maxBytes)throw new RequestInputError('请求过大',413);
  try{const value=JSON.parse(raw);if(!value||typeof value!=='object'||Array.isArray(value))throw Error();return value;}
  catch{throw new RequestInputError('提交内容格式不正确',400);}
 }
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))throw new RequestInputError('请使用JSON提交',415);
 const size=request.headers.get('content-length');if(size&&(!/^\d+$/.test(size)||Number(size)>maxBytes))throw new RequestInputError('请求过大',413);
 const reader=request.body?.getReader();if(!reader)throw new RequestInputError('提交内容格式不正确',400);
 let bytes=0;const chunks:Uint8Array[]=[];
 try{while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>maxBytes){await reader.cancel();throw new RequestInputError('请求过大',413);}chunks.push(part.value);}}finally{reader.releaseLock();}
 try{const joined=Buffer.concat(chunks);const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(joined));if(!value||typeof value!=='object'||Array.isArray(value))throw Error();return value;}catch{throw new RequestInputError('提交内容格式不正确',400);}
}
