import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import {createFeishuApprovalDownloader,FEISHU_APPROVAL_FILE_LIMIT} from '../lib/feishu-approval-download';
import {FeishuApprovalError} from '../lib/feishu-approval-client';
import type {FeishuApprovalConfig} from '../lib/feishu-approval-types';

const config:FeishuApprovalConfig={appId:'cli_synthetic_download',appSecret:'synthetic-secret',tenantKey:'synthetic-tenant',purchaseApprovalCode:'synthetic-purchase',paymentApprovalCode:'synthetic-payment',downloadHosts:['p3-approval-sign.byteimg.com','other-approved.example.com']};
const candidate={id:'synthetic-file',name:'合成凭据.png',sourceUrl:'https://p3-approval-sign.byteimg.com/synthetic.png?signature=PRIVATE-SIGNATURE'};
const publicDns=async()=>[{address:'93.184.216.34',family:4}];
const png=await sharp({create:{width:2,height:2,channels:3,background:'#123456'}}).png().toBuffer();

test('downloads only approved HTTPS hosts, pins public DNS and verifies image pixels',async()=>{
 let calls=0;
 const download=createFeishuApprovalDownloader(config,{resolve:publicDns,load:async(url,endpoint,limit,signal)=>{
  calls++;assert.equal(url.hostname,'p3-approval-sign.byteimg.com');assert.equal(endpoint.address,'93.184.216.34');assert.equal(endpoint.family,4);assert.equal(limit,5*1024*1024);assert.equal(signal.aborted,false);return {status:200,headers:{'content-type':'image/png'},bytes:png};
 }});
 const file=await download(candidate);assert.equal(file.bytes.equals(png),true);assert.equal(file.mimeType,'image/png');assert.equal(file.name,'合成凭据.png');assert.match(file.sha256,/^[a-f0-9]{64}$/);assert.equal(calls,1);assert(!JSON.stringify({...file,bytes:undefined}).includes('PRIVATE'));
 for(const url of ['http://p3-approval-sign.byteimg.com/a','https://p3-approval-sign.byteimg.com:444/a','https://user@p3-approval-sign.byteimg.com/a','https://p3-approval-sign.byteimg.com.evil.example.com/a','https://127.0.0.1/a','https://p3-approval-sign.byteimg.com@evil.example.com/a'])await assert.rejects(()=>download({...candidate,sourceUrl:url}),/未获准/);
 assert.equal(calls,1,'Rejected URLs must never reach the loader');
});

test('empty host config stays field-only and never resolves or downloads',async()=>{
 const download=createFeishuApprovalDownloader({...config,downloadHosts:[]},{resolve:async()=>{throw Error('MUST NOT RESOLVE');},load:async()=>{throw Error('MUST NOT LOAD');}});
 await assert.rejects(()=>download(candidate),/尚未配置/);
});

test('signed-CDN rotation is opt-in and confined to the strict approval namespace on every hop',async()=>{
 let calls=0;const resolved:string[]=[];
 const dependencies={resolve:async(host:string)=>{resolved.push(host);return publicDns();},load:async()=>{calls++;return {status:200,headers:{'content-type':'image/png'},bytes:png};}};
 const disabled=createFeishuApprovalDownloader(config,dependencies);
 for(const host of ['lf9-approval-sign.feishucdn.com','p6-approval-sign.feishucdn.com'])await assert.rejects(()=>disabled({...candidate,sourceUrl:`https://${host}/synthetic.png`}),/未获准/);
 assert.equal(calls,0);assert.equal(resolved.length,0);
 const enabled=createFeishuApprovalDownloader({...config,downloadHosts:[],allowSignedCdn:true},dependencies);
 for(const host of ['lf9-approval-sign.feishucdn.com','p6-approval-sign.feishucdn.com'])assert.equal((await enabled({...candidate,sourceUrl:`https://${host}/synthetic.png`})).mimeType,'image/png');
 const denied=['p6-approval-sign.feishucdn.com.evil.example.com','sub.p6-approval-sign.feishucdn.com','p6-approval.feishucdn.com','other.feishucdn.com','p100-approval-sign.feishucdn.com','p6-approval-sign.byteimg.com','p6-approval-sign.feishucdn.com.'];
 for(const host of denied)await assert.rejects(()=>enabled({...candidate,sourceUrl:`https://${host}/synthetic.png`}),/未获准/);
 assert.equal(calls,2);assert.equal(resolved.length,2,'Denied namespace variants must not reach DNS');
 const redirect=createFeishuApprovalDownloader({...config,downloadHosts:[],allowSignedCdn:true},{resolve:publicDns,load:async()=>({status:302,headers:{location:'https://other.feishucdn.com/synthetic.png'},bytes:Buffer.alloc(0)})});
 await assert.rejects(()=>redirect({...candidate,sourceUrl:'https://lf9-approval-sign.feishucdn.com/synthetic.png'}),/未获准/);
 // The namespace opt-in never removes HTTPS, credential, port, or public-DNS checks.
 for(const sourceUrl of ['http://lf9-approval-sign.feishucdn.com/a','https://user@lf9-approval-sign.feishucdn.com/a','https://lf9-approval-sign.feishucdn.com:444/a'])await assert.rejects(()=>enabled({...candidate,sourceUrl}),/未获准/);
 const privateNode=createFeishuApprovalDownloader({...config,downloadHosts:[],allowSignedCdn:true},{resolve:async()=>[{address:'127.0.0.1',family:4}],load:async()=>{throw Error('MUST NOT CONNECT');}});await assert.rejects(()=>privateNode({...candidate,sourceUrl:'https://p6-approval-sign.feishucdn.com/a'}),/可验证的公网地址.*核对网络后补采/);
 const exact=createFeishuApprovalDownloader({...config,allowSignedCdn:true},dependencies);assert.equal((await exact(candidate)).mimeType,'image/png','Verified exact byteimg host remains supported alongside the namespace');
});

test('remaining source budget reaches the loader and rejects oversized headers/bytes before decode',async()=>{
 const remaining=1024*1024;let calls=0;
 const header=createFeishuApprovalDownloader(config,{resolve:publicDns,load:async(_url,_endpoint,limit)=>{calls++;assert.equal(limit,remaining);return {status:200,headers:{'content-type':'image/png','content-length':String(remaining+1)},bytes:png};}});
 await assert.rejects(()=>header(candidate,undefined,remaining),(e:unknown)=>e instanceof FeishuApprovalError&&e.status===413&&/剩余下载额度/.test(e.message));
 const streamed=createFeishuApprovalDownloader(config,{resolve:publicDns,load:async(_url,_endpoint,limit)=>{assert.equal(limit,remaining);return {status:200,headers:{'content-type':'image/png'},bytes:Buffer.alloc(remaining+1)};}});
 await assert.rejects(()=>streamed(candidate,undefined,remaining),/剩余下载额度/);
 const fits=createFeishuApprovalDownloader(config,{resolve:publicDns,load:async(_url,_endpoint,limit)=>{assert.equal(limit,png.length);return {status:200,headers:{'content-type':'image/png'},bytes:png};}});
 assert.equal((await fits(candidate,undefined,png.length)).bytes.length,png.length);
 for(const invalid of [0,-1,1.5,NaN,Infinity,FEISHU_APPROVAL_FILE_LIMIT+1])await assert.rejects(()=>header(candidate,undefined,invalid),/额度无效/);
 assert.equal(calls,1,'Invalid or exhausted budgets must not reach DNS/loader');
});

test('optional Cloudflare DNS resolves admitted attachment hosts and keeps fixed CDN connections',async()=>{
 const queries:string[]=[],connections:string[]=[];
 const download=createFeishuApprovalDownloader({...config,dns:'cloudflare',downloadHosts:[],allowSignedCdn:true},{dnsTransport:async(url)=>{
  assert.deepEqual([...url.searchParams.keys()],['name','type']);const host=url.searchParams.get('name')!;queries.push(host);assert(!url.href.includes('PRIVATE'));
  return {status:200,headers:{'content-type':'application/dns-json'},bytes:Buffer.from(JSON.stringify({Status:0,Question:[{name:host+'.',type:1}],Answer:[{name:host+'.',type:1,data:'93.184.216.34'}]}))};
 },load:async(url,endpoint)=>{connections.push(url.hostname);assert.deepEqual(endpoint,{address:'93.184.216.34',family:4});return url.hostname==='lf9-approval-sign.feishucdn.com'?{status:302,headers:{location:'https://p6-approval-sign.feishucdn.com/synthetic.png?signature=PRIVATE'},bytes:Buffer.alloc(0)}:{status:200,headers:{'content-type':'image/png'},bytes:png};}});
 assert.equal((await download({...candidate,sourceUrl:'https://lf9-approval-sign.feishucdn.com/synthetic.png?signature=PRIVATE'})).mimeType,'image/png');assert.deepEqual(queries,['lf9-approval-sign.feishucdn.com','p6-approval-sign.feishucdn.com']);assert.deepEqual(connections,queries);
 await assert.rejects(()=>download({...candidate,sourceUrl:'https://other.feishucdn.com/synthetic.png?signature=PRIVATE'}),/未获准/);assert.equal(queries.length,2,'Unadmitted hosts must never reach DoH');
 const failed=createFeishuApprovalDownloader({...config,dns:'cloudflare'},{dnsTransport:async()=>{throw Error('PRIVATE DNS FAILURE');},load:async()=>{throw Error('MUST NOT CONNECT');}});await assert.rejects(()=>failed(candidate),/可验证的公网地址/);
});

test('DNS rebinding and every redirect destination are checked before connecting',async()=>{
 let calls=0;const resolved:string[]=[];
 const download=createFeishuApprovalDownloader(config,{resolve:async hostname=>{resolved.push(hostname);return hostname==='other-approved.example.com'?[{address:'10.0.0.2',family:4}]:publicDns();},load:async()=>{calls++;return {status:302,headers:{location:'https://other-approved.example.com/private'},bytes:Buffer.alloc(0)};}});
 await assert.rejects(()=>download(candidate),/可验证的公网地址.*核对网络后补采/);assert.equal(calls,1);assert.deepEqual(resolved,['p3-approval-sign.byteimg.com','other-approved.example.com']);
 const mixed=createFeishuApprovalDownloader(config,{resolve:async()=>[{address:'93.184.216.34',family:4},{address:'127.0.0.1',family:4}],load:async()=>{throw Error('MUST NOT CONNECT');}});await assert.rejects(()=>mixed(candidate),/可验证的公网地址.*核对网络后补采/);
 const dnsFailure=createFeishuApprovalDownloader(config,{resolve:async()=>{throw Error('PRIVATE-DNS-DETAIL 127.0.0.1 '+candidate.sourceUrl);},load:async()=>{throw Error('MUST NOT CONNECT');}});
 await assert.rejects(()=>dnsFailure(candidate),(e:unknown)=>e instanceof FeishuApprovalError&&e.status===503&&/核对网络后补采/.test(e.message)&&!/PRIVATE|127\.0\.0\.1|https:/.test(e.message));
 const external=createFeishuApprovalDownloader(config,{resolve:publicDns,load:async()=>({status:302,headers:{location:'https://unknown.example.com/PRIVATE-SIGNATURE'},bytes:Buffer.alloc(0)})});await assert.rejects(()=>external(candidate),(e:unknown)=>e instanceof FeishuApprovalError&&!e.message.includes('PRIVATE')&&e.status===422);
 const loop=createFeishuApprovalDownloader(config,{resolve:publicDns,load:async()=>({status:302,headers:{location:candidate.sourceUrl},bytes:Buffer.alloc(0)})});await assert.rejects(()=>loop(candidate),/跳转过多/);
});

test('only bounded validated PNG/JPEG/WebP/PDF payloads are accepted',async()=>{
 for(const [mime,bytes] of [['image/gif',png],['text/html',Buffer.from('<h1>PRIVATE</h1>')],['image/jpeg',png],['image/png',Buffer.from('PRIVATE')],['image/png',png.subarray(0,30)],['application/pdf',Buffer.from('PRIVATE')],['image/png',Buffer.alloc(FEISHU_APPROVAL_FILE_LIMIT+1)]] as const){
  const download=createFeishuApprovalDownloader(config,{resolve:publicDns,load:async()=>({status:200,headers:{'content-type':mime},bytes})});await assert.rejects(()=>download(candidate),(e:unknown)=>e instanceof FeishuApprovalError&&!e.message.includes('PRIVATE'));
 }
 const jpeg=await sharp(png).jpeg().toBuffer(),webp=await sharp(png).webp().toBuffer(),pdf=Buffer.from('%PDF-1.7\n% synthetic fixture only\n%%EOF\n');
 for(const [mime,bytes] of [['image/jpeg',jpeg],['image/webp',webp],['application/pdf',pdf]] as const){const download=createFeishuApprovalDownloader(config,{resolve:publicDns,load:async()=>({status:200,headers:{'content-type':mime+'; charset=binary'},bytes})});assert.equal((await download(candidate)).mimeType,mime);}
 const huge=await sharp({create:{width:4001,height:4001,channels:3,background:'#000'}}).png().toBuffer();const tooManyPixels=createFeishuApprovalDownloader(config,{resolve:publicDns,load:async()=>({status:200,headers:{'content-type':'image/png'},bytes:huge})});await assert.rejects(()=>tooManyPixels(candidate),/像素/);
});

test('expired signed links are recoverable failures without URL or credentials in errors',async()=>{
 for(const status of [401,403,404,429,500]){const download=createFeishuApprovalDownloader(config,{resolve:publicDns,load:async()=>({status,headers:{},bytes:Buffer.from('PRIVATE-SIGNATURE')})});await assert.rejects(()=>download(candidate),(e:unknown)=>e instanceof FeishuApprovalError&&!/PRIVATE|https|signature|secret/i.test(e.message));}
 const network=createFeishuApprovalDownloader(config,{resolve:publicDns,load:async()=>{throw Error(candidate.sourceUrl+' synthetic-secret');}});await assert.rejects(()=>network(candidate),(e:unknown)=>e instanceof FeishuApprovalError&&!/PRIVATE|https|signature|secret/i.test(e.message));
});

test('cancellation and total timeout bound even stalled DNS without making a connection',async t=>{
 const download=createFeishuApprovalDownloader(config,{resolve:async()=>new Promise(()=>{}),load:async()=>{throw Error('MUST NOT CONNECT');}});
 const abort=new AbortController(),pending=download(candidate,abort.signal);abort.abort();await assert.rejects(()=>pending,/取消/);
 t.mock.timers.enable({apis:['setTimeout']});
 try{const timeout=download(candidate);t.mock.timers.tick(15000);await assert.rejects(()=>timeout,/超时/);}finally{t.mock.timers.reset();}
});
