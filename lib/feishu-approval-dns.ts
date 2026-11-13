import {request,type RequestOptions} from 'node:https';
import {isIP} from 'node:net';
import {publicAddress,pinnedLookup} from './public-product-page';
import {FeishuApprovalError} from './feishu-approval-client';

export const FEISHU_APPROVAL_DNS_MESSAGE='飞书附件主机未能解析为可验证的公网地址，请核对网络后补采';
export const FEISHU_APPROVAL_DNS_LIMIT=64*1024;
type Loaded={status:number;headers:Record<string,string|string[]|undefined>;bytes:Buffer};
export type FeishuApprovalDnsTransport=(url:URL,options:RequestOptions&{signal:AbortSignal})=>Promise<Loaded>;
const failure=()=>new FeishuApprovalError(FEISHU_APPROVAL_DNS_MESSAGE,503);

const transport:FeishuApprovalDnsTransport=(url,options)=>new Promise((resolve,reject)=>{
 const req=request(url,options,response=>{
  void(async()=>{
   const status=response.statusCode||0,headers=response.headers;
   // node:https never follows redirects; reject before reading a redirect body.
   if(status!==200){response.destroy();resolve({status,headers,bytes:Buffer.alloc(0)});return;}
   const length=headers['content-length'];
   if(length&&(!/^\d+$/.test(length)||Number(length)>FEISHU_APPROVAL_DNS_LIMIT)){response.destroy();throw failure();}
   if(headers['content-encoding']&&headers['content-encoding']!=='identity'){response.destroy();throw failure();}
   const chunks:Buffer[]=[];let size=0;
   try{for await(const chunk of response){const bytes=Buffer.from(chunk);size+=bytes.length;if(size>FEISHU_APPROVAL_DNS_LIMIT)throw failure();chunks.push(bytes);}}
   finally{response.destroy();}
   resolve({status,headers,bytes:Buffer.concat(chunks)});
  })().catch(reject);
 });
 req.on('error',reject);req.end();
});

type RecordValue=Record<string,unknown>;
const object=(value:unknown):RecordValue=>value&&typeof value==='object'&&!Array.isArray(value)?value as RecordValue:{};
function dnsName(value:unknown){
 if(typeof value!=='string')throw failure();
 const name=(value.endsWith('.')?value.slice(0,-1):value).toLowerCase();
 if(!name||name.length>253||isIP(name)||!name.split('.').every(label=>label.length<=63&&/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)))throw failure();
 return name;
}
function addresses(payload:unknown,hostname:string){
 const data=object(payload);
 if(data.Status!==0||data.TC===true||!Array.isArray(data.Question)||data.Question.length!==1)throw failure();
 const question=object(data.Question[0]);if(question.type!==1||dnsName(question.name)!==hostname)throw failure();
 if(!Array.isArray(data.Answer)||!data.Answer.length||data.Answer.length>64)throw failure();
 const aliases=new Map<string,string>(),ipv4:{owner:string;address:string}[]=[];
 for(const value of data.Answer){
  const record=object(value),owner=dnsName(record.name);
  if(record.type===5){if(aliases.has(owner))throw failure();aliases.set(owner,dnsName(record.data));}
  else if(record.type===1){if(typeof record.data!=='string'||isIP(record.data)!==4||!publicAddress(record.data))throw failure();ipv4.push({owner,address:record.data});}
  else throw failure();
 }
 const chain=new Set([hostname]);let terminal=hostname,hops=0;
 while(aliases.has(terminal)){
  if(hops++>=8||ipv4.some(record=>record.owner===terminal))throw failure();
  const next=aliases.get(terminal)!;if(chain.has(next))throw failure();chain.add(next);terminal=next;
 }
 // Unrelated answers never become candidate IPs, even when they are public.
 if([...aliases.keys()].some(owner=>!chain.has(owner))||!ipv4.length||ipv4.some(record=>record.owner!==terminal))throw failure();
 return [...new Set(ipv4.map(record=>record.address))].map(address=>({address,family:4 as const}));
}

/** Attachment-only resolver. The caller admits the source hostname before invoking it. */
export function createFeishuApprovalDnsResolver(dependencies:{transport?:FeishuApprovalDnsTransport}={}){
 return async(host:string,signal?:AbortSignal)=>{
  let hostname:string;try{hostname=dnsName(host);}catch{throw failure();}
  if(signal?.aborted)throw failure();
  const controller=new AbortController(),combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
  let timer:ReturnType<typeof setTimeout>|undefined,onAbort:()=>void=()=>{};
  const aborted=new Promise<never>((_,reject)=>{onAbort=()=>reject(failure());combined.addEventListener('abort',onAbort,{once:true});});
  timer=setTimeout(()=>controller.abort(),5000);
  try{return await Promise.race([(async()=>{
   const url=new URL('https://cloudflare-dns.com/dns-query');url.searchParams.set('name',hostname);url.searchParams.set('type','A');
   const options:RequestOptions&{signal:AbortSignal}={method:'GET',agent:false,lookup:pinnedLookup({address:'1.1.1.1',family:4}),servername:'cloudflare-dns.com',rejectUnauthorized:true,signal:combined,headers:{Host:'cloudflare-dns.com',Accept:'application/dns-json','Accept-Encoding':'identity'}};
   const loaded=await(dependencies.transport||transport)(url,options);combined.throwIfAborted();
   const length=loaded.headers['content-length'],mime=String(loaded.headers['content-type']||'').split(';')[0].trim().toLowerCase();
   if(loaded.status!==200||!['application/dns-json','application/json'].includes(mime)||loaded.bytes.length>FEISHU_APPROVAL_DNS_LIMIT||length!==undefined&&(typeof length!=='string'||!/^\d+$/.test(length)||Number(length)>FEISHU_APPROVAL_DNS_LIMIT))throw failure();
   return addresses(JSON.parse(loaded.bytes.toString('utf8')),hostname);
  })(),aborted]);}
  catch{throw failure();}
  finally{clearTimeout(timer);combined.removeEventListener('abort',onAbort);controller.abort();}
 };
}
