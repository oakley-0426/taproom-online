import {APP_USER_AGENT} from './version';
import {lookup} from 'node:dns/promises';
import {request,type RequestOptions} from 'node:https';
import {BlockList,isIP} from 'node:net';
import {createGunzip,createInflate,createBrotliDecompress} from 'node:zlib';
import {publicSourceUrl} from './catalog-media-sources';

const blocked=new BlockList();
for(const [address,prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['168.63.129.16',32],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]] as const)blocked.addSubnet(address,prefix,'ipv4');
const globalV6=new BlockList();globalV6.addSubnet('2000::',3,'ipv6');
for(const [address,prefix] of [['2001::',32],['2001:db8::',32],['2001:10::',28],['2001:20::',28],['2002::',16]] as const)blocked.addSubnet(address,prefix,'ipv6');
export function publicAddress(address:string){const family=isIP(address);return family===4?!blocked.check(address,'ipv4'):family===6&&globalV6.check(address,'ipv6')&&!blocked.check(address,'ipv6');}
type Endpoint={address:string;family:4|6};
type Resolver=(hostname:string)=>Promise<{address:string;family:number}[]>;
type Loaded={status:number;headers:Record<string,string|string[]|undefined>;bytes:Buffer};
type Loader=(url:URL,endpoint:Endpoint,limit:number,signal:AbortSignal,compressed?:boolean,streaming?:boolean)=>Promise<Loaded>;
export async function publicEndpoint(hostname:string,resolve:Resolver=h=>lookup(h,{all:true,verbatim:true})):Promise<Endpoint>{
 const addresses=await resolve(hostname);
 if(!addresses.length||addresses.some(a=>![4,6].includes(a.family)||isIP(a.address)!==a.family||!publicAddress(a.address)))throw Error('来源域名指向非公网地址');
 const selected=addresses.find(a=>a.family===4)||addresses[0];return {address:selected.address,family:selected.family as 4|6};
}
export function pinnedLookup(endpoint:Endpoint):RequestOptions['lookup']{
 return ((_host:string,options:any,callback:any)=>options?.all?callback(null,[endpoint]):callback(null,endpoint.address,endpoint.family)) as RequestOptions['lookup'];
}
const load:Loader=(url,endpoint,limit,signal,compressed=false,streaming=false)=>new Promise((resolve,reject)=>{
 const req=request(url,{method:'GET',agent:false,...(streaming?{timeout:15000}:{}),lookup:pinnedLookup(endpoint),servername:url.hostname,signal,headers:{'User-Agent':APP_USER_AGENT,'Accept-Encoding':compressed?'gzip, deflate, br':'identity'}},response=>{
  void (async()=>{
   const status=response.statusCode||0,headers=response.headers;
   if(status<200||status>=300){response.destroy();resolve({status,headers,bytes:Buffer.alloc(0)});return;}
   if(Number(headers['content-length']||0)>limit){response.destroy();throw Error('来源网页过大');}
   const encoding=headers['content-encoding'];
   const decoder=encoding==='gzip'?createGunzip():encoding==='deflate'?createInflate():encoding==='br'?createBrotliDecompress():undefined;
   if(encoding&&encoding!=='identity'&&!decoder){response.destroy();throw Error('来源网页压缩格式不支持');}
   if(decoder)response.on('error',e=>decoder.destroy(e));
   const stream=decoder?response.pipe(decoder):response,chunks:Buffer[]=[];let size=0;
   try{for await(const chunk of stream){const bytes=Buffer.from(chunk);size+=bytes.length;if(size>limit)throw Error('来源网页过大');chunks.push(bytes);}}
   finally{stream.destroy();response.destroy();}
   resolve({status,headers,bytes:Buffer.concat(chunks)});
  })().catch(reject);
 });
 // Keep a stalled transfer bounded even while an active original is
 // allowed more time to finish. The outer signal always caps total time.
 if(streaming)req.on('timeout',()=>req.destroy(Error('来源图片传输超时')));
 req.on('error',reject);req.end();
});

export function createPublicPageReader(dependencies:{resolve?:Resolver;load?:Loader;acceptUrl?:(value:string,initial:string)=>boolean}={}){
 return async(source:string,signal?:AbortSignal,format:'html'|'sitemap'='html')=>{
  const combined=signal?AbortSignal.any([signal,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000);
  let value=source;
  for(let hop=0;hop<4;hop++){
   combined.throwIfAborted();const approved=publicSourceUrl(value);if(!approved||dependencies.acceptUrl&&!dependencies.acceptUrl(approved,source))throw Error('来源网址不是已批准的公开HTTPS地址');
   const url=new URL(approved);
   // Race DNS against cancellation; the actual connection uses only the approved address.
   const endpoint=await new Promise<Endpoint>((resolve,reject)=>{
    const abort=()=>reject(combined.reason);combined.addEventListener('abort',abort,{once:true});
    publicEndpoint(url.hostname,dependencies.resolve).then(resolve,reject).finally(()=>combined.removeEventListener('abort',abort));
   });
   combined.throwIfAborted();let response:Loaded;
   // Request compressed HTML and XML. The decoded stream is independently capped.
   try{response=await (dependencies.load||load)(url,endpoint,2000000,combined,true);}catch(error){combined.throwIfAborted();throw error;}
   if([301,302,303,307,308].includes(response.status)){
    const location=response.headers.location;if(typeof location!=='string')throw Error('来源网页跳转地址无效');value=new URL(location,url).href;continue;
   }
   const type=String(response.headers['content-type']||'');
   if(response.status===403||response.status===429)throw Error('来源网站限制访问，未读取图片');
   if(response.status!==200||!(format==='sitemap'?/\b(?:text|application)\/xml\b/i.test(type):/\btext\/html\b/i.test(type)))throw Error('来源网页暂时无法读取');
   if(response.bytes.length>2000000)throw Error('来源网页过大');
   return {html:response.bytes.toString('utf8'),url:url.href};
  }
  throw Error('来源网页跳转过多');
 };
}
export const readPublicProductPage=createPublicPageReader();

/** Same DNS pinning and per-hop public-address checks as product discovery. */
export function createPublicImageReader(dependencies:{resolve?:Resolver;load?:Loader;streamingOriginal?:boolean}={}){
 return async(source:string,signal?:AbortSignal,acceptUrl:(url:string)=>boolean=()=>true)=>{
  const deadline=AbortSignal.timeout(dependencies.streamingOriginal?28000:15000);
  const combined=signal?AbortSignal.any([signal,deadline]):deadline;
  let value=source;const limit=20*1024*1024;
  for(let hop=0;hop<4;hop++){
   combined.throwIfAborted();const approved=publicSourceUrl(value);if(!approved||!acceptUrl(approved))throw Error('图片来源不是获准的公开HTTPS地址');
   const url=new URL(approved);const endpoint=await new Promise<Endpoint>((resolve,reject)=>{const abort=()=>reject(combined.reason);combined.addEventListener('abort',abort,{once:true});publicEndpoint(url.hostname,dependencies.resolve).then(resolve,reject).finally(()=>combined.removeEventListener('abort',abort));});combined.throwIfAborted();
   const response=await (dependencies.load||load)(url,endpoint,limit,combined,false,dependencies.streamingOriginal);
   if([301,302,303,307,308].includes(response.status)){
    if(typeof response.headers.location!=='string')throw Error('图片跳转地址无效');value=new URL(response.headers.location,url).href;continue;
   }
   if(response.status!==200||!(/^(image\/(jpeg|png|webp)|application\/octet-stream)(;|$)/i.test(String(response.headers['content-type']||''))))throw Error('图片来源暂时不可用，请重试或手动上传');
   if(response.bytes.length>limit)throw Error('来源图片超过20MB');return response.bytes;
  }
  throw Error('图片来源跳转过多');
 };
}
export const readPublicImage=createPublicImageReader();
