import assert from 'node:assert/strict';
import test from 'node:test';
import {createFeishuApprovalDnsResolver,FEISHU_APPROVAL_DNS_LIMIT,FEISHU_APPROVAL_DNS_MESSAGE,type FeishuApprovalDnsTransport} from '../lib/feishu-approval-dns';
import {FeishuApprovalError} from '../lib/feishu-approval-client';

const hostname='lf9-approval-sign.feishucdn.com',publicIp='93.184.216.34';
const a=(name=hostname,data=publicIp)=>({name:name+'.',type:1,TTL:60,data});
const cname=(name:string,target:string)=>({name:name+'.',type:5,TTL:60,data:target+'.'});
const answer=(records:unknown[]=[a()])=>({Status:0,TC:false,Question:[{name:hostname+'.',type:1}],Answer:records});
const loaded=(value:unknown)=>({status:200,headers:{'content-type':'application/dns-json'},bytes:Buffer.from(JSON.stringify(value))});
const safeFailure=(e:unknown)=>e instanceof FeishuApprovalError&&e.status===503&&e.message===FEISHU_APPROVAL_DNS_MESSAGE;

test('fixed Cloudflare bootstrap, TLS hostname, headers and hostname-only IPv4 query',async()=>{
 let calls=0;
 const resolve=createFeishuApprovalDnsResolver({transport:async(url,options)=>{
  calls++;assert.equal(url.origin,'https://cloudflare-dns.com');assert.equal(url.pathname,'/dns-query');assert.deepEqual([...url.searchParams.keys()],['name','type']);assert.equal(url.searchParams.get('name'),hostname);assert.equal(url.searchParams.get('type'),'A');
  assert.equal(options.method,'GET');assert.equal(options.servername,'cloudflare-dns.com');assert.equal(options.rejectUnauthorized,true);assert.equal(options.agent,false);assert(options.signal);assert.deepEqual(options.headers,{Host:'cloudflare-dns.com',Accept:'application/dns-json','Accept-Encoding':'identity'});
  const lookup=options.lookup as any;lookup('cloudflare-dns.com',{all:true},(error:unknown,addresses:unknown)=>{assert.equal(error,null);assert.deepEqual(addresses,[{address:'1.1.1.1',family:4}]);});
  return loaded(answer());
 }});
 assert.deepEqual(await resolve(hostname),[{address:publicIp,family:4}]);assert.equal(calls,1);
});

test('valid bounded CNAME chain accepts only terminal public IPv4 addresses and deduplicates',async()=>{
 const resolve=createFeishuApprovalDnsResolver({transport:async()=>loaded(answer([cname(hostname,'edge.public-cdn.example'),cname('edge.public-cdn.example','terminal.public-cdn.example'),a('terminal.public-cdn.example'),a('terminal.public-cdn.example')]))});
 assert.deepEqual(await resolve(hostname.toUpperCase()+'.'),[{address:publicIp,family:4}]);
 const records:unknown[]=[];let owner=hostname;for(let index=0;index<8;index++){const next='edge'+index+'.public-cdn.example';records.push(cname(owner,next));owner=next;}records.push(a(owner));
 assert.equal((await createFeishuApprovalDnsResolver({transport:async()=>loaded(answer(records))})(hostname)).length,1);
});

test('unrelated records, ambiguous/CNAME loops, excessive chains, private and mixed IPs fail closed',async()=>{
 const longChain:unknown[]=[];let owner=hostname;for(let index=0;index<9;index++){const next='edge'+index+'.public-cdn.example';longChain.push(cname(owner,next));owner=next;}longChain.push(a(owner));
 const malformed=[
  answer([a(),a('unrelated.example')]),answer([a(),cname('unrelated.example','other.example')]),
  answer([cname(hostname,'edge.example'),cname('edge.example',hostname)]),answer([cname(hostname,hostname)]),
  answer([cname(hostname,'edge.example'),cname(hostname,'other.example'),a('edge.example')]),
  answer([cname(hostname,'edge.example'),a(),a('edge.example')]),answer(longChain),answer([cname(hostname,'edge.example')]),
  answer([a(hostname,'127.0.0.1')]),answer([a(),a(hostname,'198.18.0.1')]),answer([a(),a(hostname,'10.0.0.1')]),
  answer([{...a(),data:'2606:4700:4700::1111'}]),answer([{...a(),type:28}]),answer(Array.from({length:65},()=>a()))
 ];
 for(const payload of malformed)await assert.rejects(()=>createFeishuApprovalDnsResolver({transport:async()=>loaded(payload)})(hostname),safeFailure);
});

test('DNS status, Question binding, invalid input and malformed JSON cannot alter the query target',async()=>{
 for(const changes of [{Status:'0'},{Status:3},{TC:true},{Question:[]},{Question:[{name:'other.example.',type:1}]},{Question:[{name:hostname+'.',type:28}]},{Question:[{name:hostname+'.',type:'1'}]},{Answer:[]},{Answer:null}])await assert.rejects(()=>createFeishuApprovalDnsResolver({transport:async()=>loaded({...answer(),...changes})})(hostname),safeFailure);
 let calls=0;const resolve=createFeishuApprovalDnsResolver({transport:async()=>{calls++;return loaded(answer());}});
 for(const name of ['https://'+hostname+'/PRIVATE?signature=PRIVATE',hostname+'?token=PRIVATE','user@'+hostname,'127.0.0.1',hostname+'\nPRIVATE'])await assert.rejects(()=>resolve(name),safeFailure);assert.equal(calls,0);
 const invalidJson=createFeishuApprovalDnsResolver({transport:async()=>({status:200,headers:{'content-type':'application/dns-json'},bytes:Buffer.from('PRIVATE-SIGNED-URL')})});await assert.rejects(()=>invalidJson(hostname),safeFailure);
});

test('redirects, oversized headers/bytes, invalid response types and raw transport errors stay bounded and safe',async()=>{
 const variants=[
  {...loaded(answer()),status:302,headers:{'content-type':'application/dns-json',location:'https://evil.example/PRIVATE'}},
  {...loaded(answer()),headers:{'content-type':'application/dns-json','content-length':String(FEISHU_APPROVAL_DNS_LIMIT+1)}},
  {...loaded(answer()),bytes:Buffer.alloc(FEISHU_APPROVAL_DNS_LIMIT+1)},
  {...loaded(answer()),headers:{'content-type':'text/html'}}
 ];
 for(const response of variants){let calls=0;await assert.rejects(()=>createFeishuApprovalDnsResolver({transport:async()=>{calls++;return response;}})(hostname),safeFailure);assert.equal(calls,1,'DoH errors must not retry or follow redirects');}
 await assert.rejects(()=>createFeishuApprovalDnsResolver({transport:async()=>{throw Error('PRIVATE TOKEN https://private.example/?signature=PRIVATE');}})(hostname),safeFailure);
});

test('five-second deadline and caller cancellation abort even a stalled injected transport',async t=>{
 let transportSignal:AbortSignal|undefined;
 const transport:FeishuApprovalDnsTransport=async(_url,options)=>{transportSignal=options.signal;return new Promise(()=>{});};
 const resolve=createFeishuApprovalDnsResolver({transport});
 const abort=new AbortController(),pending=resolve(hostname,abort.signal);abort.abort();await assert.rejects(()=>pending,safeFailure);assert.equal(transportSignal?.aborted,true);
 let calls=0;const preAborted=createFeishuApprovalDnsResolver({transport:async()=>{calls++;return loaded(answer());}});await assert.rejects(()=>preAborted(hostname,abort.signal),safeFailure);assert.equal(calls,0);
 t.mock.timers.enable({apis:['setTimeout']});
 try{const deadline=resolve(hostname);t.mock.timers.tick(4999);assert.equal(transportSignal?.aborted,false);t.mock.timers.tick(1);await assert.rejects(()=>deadline,safeFailure);assert.equal(transportSignal?.aborted,true);}finally{t.mock.timers.reset();}
});
