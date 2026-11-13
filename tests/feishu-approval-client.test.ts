import assert from 'node:assert/strict';
import test from 'node:test';
import {createFeishuApprovalClient,FeishuApprovalError,readFeishuApprovalConfig} from '../lib/feishu-approval-client';
import type {FeishuApprovalConfig,FeishuApprovalMeta} from '../lib/feishu-approval-types';

let serial=0;
const config=():FeishuApprovalConfig=>({appId:'cli_synthetic_'+(++serial),appSecret:'synthetic-secret',tenantKey:'synthetic-tenant',purchaseApprovalCode:'purchase-definition',paymentApprovalCode:'payment-definition',downloadHosts:[]});
const meta:FeishuApprovalMeta={instanceId:'synthetic-instance',approvalCode:'purchase-definition',kind:'purchase',number:'SYNTHETIC-1',status:'APPROVED',startedAt:1000,completedAt:2000};
const json=(value:unknown)=>Response.json(value);
const token=()=>json({code:0,access_token:'synthetic-access-token',expires_in:7200});
const detail=(change:Record<string,unknown>={})=>({code:0,data:{approval_code:meta.approvalCode,instance_code:meta.instanceId,status:'APPROVED',end_time:'2000',start_time:'1000',reverted:false,serial_number:meta.number,form:'[]',...change}});
const transport=(handler:(url:URL,init:RequestInit)=>Response|Promise<Response>):typeof fetch=>(async(input,init)=>handler(new URL(String(input)),init||{})) as typeof fetch;
const list=(hasMore=false)=>({code:0,data:{instance_list:[{approval:{code:'purchase-definition',is_external:false},instance:{code:'synthetic-instance',serial_id:'SYNTHETIC-1',status:'approved',start_time:'1000',end_time:'2000',extra:'DO NOT COLLECT'}}],has_more:hasMore,...(hasMore?{page_token:'synthetic-next'}:{})}});
const detailTransport=(handler:(url:URL,init:RequestInit)=>Response|Promise<Response>)=>transport((url,init)=>{
 if(url.pathname.endsWith('/instances/query')){const body=JSON.parse(String(init.body));assert.equal(body.instance_code,meta.instanceId);assert.equal(body.approval_code,meta.approvalCode);assert.equal(body.instance_status,'ALL');return json(list());}
 return handler(url,init);
});

test('default disabled config never needs credentials; exact host and distinct definition validation',()=>{
 assert.deepEqual(readFeishuApprovalConfig({}).capability,{enabled:false,ready:false,missing:[],message:'飞书手动同步尚未启用'});
 assert.equal(readFeishuApprovalConfig({FEISHU_APPROVAL_ENABLED:'true'}).capability.missing.length,5);
 const env={FEISHU_APPROVAL_ENABLED:'true',FEISHU_APP_ID:'cli_synthetic',FEISHU_APP_SECRET:'synthetic-secret',FEISHU_TENANT_KEY:'synthetic',FEISHU_PURCHASE_APPROVAL_CODE:'purchase',FEISHU_PAYMENT_APPROVAL_CODE:'payment'};
 const ready=readFeishuApprovalConfig(env);assert(ready.config);assert.equal(ready.capability.ready,true);assert.match(ready.capability.message,/附件.*未配置/);
 assert.equal(ready.config.allowSignedCdn,false);
 assert.equal(ready.config.dns,'system');assert.equal(readFeishuApprovalConfig({...env,FEISHU_APPROVAL_DNS:'cloudflare'}).config?.dns,'cloudflare');
 for(const value of ['','CLOUDFLARE','https://evil.example/dns-query','other']){const invalidDns=readFeishuApprovalConfig({...env,FEISHU_APPROVAL_DNS:value});assert.equal(invalidDns.capability.ready,false);assert.equal(invalidDns.config,undefined);}
 const rotating=readFeishuApprovalConfig({...env,FEISHU_APPROVAL_ALLOW_SIGNED_CDN:'true'});assert.equal(rotating.config?.allowSignedCdn,true);assert.equal(rotating.capability.ready,true);assert(!rotating.capability.message.includes('未配置'));
 for(const value of ['false','TRUE','1'])assert.equal(readFeishuApprovalConfig({...env,FEISHU_APPROVAL_ALLOW_SIGNED_CDN:value}).config?.allowSignedCdn,false);
 for(const host of ['https://cdn.example.com','*.example.com','cdn.example.com:443','cdn.example.com/path'])assert.equal(readFeishuApprovalConfig({...env,FEISHU_APPROVAL_DOWNLOAD_HOSTS:host}).capability.ready,false);
 assert.equal(readFeishuApprovalConfig({...env,FEISHU_PAYMENT_APPROVAL_CODE:'purchase'}).capability.ready,false);
 assert.deepEqual(readFeishuApprovalConfig({...env,FEISHU_APPROVAL_DOWNLOAD_HOSTS:'CDN.EXAMPLE.COM,cdn.example.com'}).config?.downloadHosts,['cdn.example.com']);
});

test('recommended OAuth token protocol, concurrent deduplication, approved-only query and opaque pagination',async()=>{
 const calls:{url:URL;init:RequestInit}[]=[];
 const client=createFeishuApprovalClient(config(),transport(async(url,init)=>{
  calls.push({url,init});assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');assert(init.signal);
  if(url.hostname==='accounts.feishu.cn'){
   assert.equal(url.pathname,'/oauth/v3/token');assert.equal(init.method,'POST');
   const body=new URLSearchParams(String(init.body));assert.equal(body.get('grant_type'),'client_credentials');assert.equal(body.get('client_secret'),'synthetic-secret');assert.equal(new Headers(init.headers).has('Authorization'),false);
   await new Promise(resolve=>setImmediate(resolve));return token();
  }
  assert.equal(url.hostname,'open.feishu.cn');assert.equal(url.searchParams.get('page_size'),'10');assert.equal(url.searchParams.get('user_id_type'),'open_id');
  const body=JSON.parse(String(init.body));assert.equal(body.instance_status,'APPROVED');assert.equal(body.instance_start_time_from,'0');assert.equal(body.instance_start_time_to,'3000');assert.equal(new Headers(init.headers).get('Authorization'),'Bearer synthetic-access-token');
  const payload=list(true);if(body.approval_code==='payment-definition')payload.data.instance_list[0].approval.code='payment-definition';return json(payload);
 }));
 const [purchase,payment]=await Promise.all([client.query({kind:'purchase',from:0,to:3000,pageToken:'opaque+/=&'}),client.query({kind:'payment',from:0,to:3000})]);
 assert.equal(calls.filter(call=>call.url.hostname==='accounts.feishu.cn').length,1);assert.equal(purchase.hasMore,true);assert.equal(purchase.pageToken,'synthetic-next');assert.equal(purchase.items[0].kind,'purchase');assert.equal(payment.items[0].kind,'payment');assert(!JSON.stringify(purchase).includes('DO NOT COLLECT'));assert.equal(calls[1].url.searchParams.get('page_token'),'opaque+/=&');
});

test('zero-count final response may omit the instance list',async()=>{
 const data={count:0,has_more:false};
 const client=createFeishuApprovalClient(config(),transport(url=>url.hostname==='accounts.feishu.cn'?token():json({code:0,data})));
 assert.deepEqual(await client.query({kind:'purchase',from:0,to:3000}),{items:[],hasMore:false});
 await assert.rejects(()=>client.detail(meta),(e:unknown)=>e instanceof FeishuApprovalError&&e.status===503);
});

test('ambiguous or malformed responses with no valid instance list are rejected',async()=>{
 for(const data of [{has_more:false},{count:1,has_more:false},{count:'0',has_more:false},{count:0},{count:0,has_more:true,page_token:'next'},{count:0,has_more:false,instance_list:null}]){
  const client=createFeishuApprovalClient(config(),transport(url=>url.hostname==='accounts.feishu.cn'?token():json({code:0,data})));
  await assert.rejects(()=>client.query({kind:'purchase',from:0,to:3000}),(e:unknown)=>e instanceof FeishuApprovalError&&e.status===502);
  await assert.rejects(()=>client.detail(meta),(e:unknown)=>e instanceof FeishuApprovalError&&e.status===502);
 }
});

test('token cache refreshes before actual lifetime and is tenant isolated',async()=>{
 const originalNow=Date.now;let now=10000;Date.now=()=>now;
 try{let issued=0;const cfg=config(),fetcher=transport(url=>url.hostname==='accounts.feishu.cn'?(issued++,json({code:0,access_token:'synthetic-'+issued,expires_in:10})):json(list()));
  const a=createFeishuApprovalClient(cfg,fetcher);await a.query({kind:'purchase',from:0,to:3000});now+=8000;await createFeishuApprovalClient(cfg,fetcher).query({kind:'purchase',from:0,to:3000});assert.equal(issued,1);now+=2000;await a.query({kind:'purchase',from:0,to:3000});assert.equal(issued,2);await createFeishuApprovalClient({...cfg,tenantKey:'other-synthetic-tenant'},fetcher).query({kind:'purchase',from:0,to:3000});assert.equal(issued,3);
 }finally{Date.now=originalNow;}
});

test('query refuses non-approved, missing completion, external and foreign definition metadata',async()=>{
 const payload=list();payload.data.instance_list.push(...[
  {approval:{code:'purchase-definition',is_external:false},instance:{code:'pending',status:'pending',start_time:'1000',end_time:'2000',serial_id:'x',extra:''}},
  {approval:{code:'foreign-definition',is_external:false},instance:{code:'foreign',status:'approved',start_time:'1000',end_time:'2000',serial_id:'x',extra:''}},
  {approval:{code:'purchase-definition',is_external:true},instance:{code:'external',status:'approved',start_time:'1000',end_time:'2000',serial_id:'x',extra:''}},
  {approval:{code:'purchase-definition',is_external:false},instance:{code:'not-complete',status:'approved',start_time:'1000',end_time:'0',serial_id:'x',extra:''}}
 ]);
 const client=createFeishuApprovalClient(config(),transport(url=>url.hostname==='accounts.feishu.cn'?token():json(payload)));assert.equal((await client.query({kind:'purchase',from:0,to:3000})).items.length,1);
 await assert.rejects(()=>client.query({kind:'purchase',from:0,to:31*86400000}),/范围/);
});

test('detail checks instance identity, approved status, completion and reversion before parsing form',async()=>{
 for(const changes of [{status:'PENDING'},{reverted:true},{end_time:'0'},{approval_code:'foreign-definition'},{instance_code:'foreign-instance'}]){
  const client=createFeishuApprovalClient(config(),detailTransport(url=>url.hostname==='accounts.feishu.cn'?token():json(detail({...changes,form:'PRIVATE INVALID FORM'}))));
  await assert.rejects(()=>client.detail(meta),(error:unknown)=>error instanceof FeishuApprovalError&&error.status===409&&!error.message.includes('PRIVATE'));
 }
});

test('detail normalizes rows, omits personal fields and handles array/string attachment URLs',async()=>{
 const form=[{id:'bank',name:'收款银行账号',type:'input',value:'PRIVATE-ACCOUNT'},{id:'phone',name:'联系方式',type:'input',value:'PRIVATE-PHONE'},{id:'person',name:'发起人',type:'contact',value:['PRIVATE-PERSON']},{id:'cost',name:'采购金额',type:'amount',value:100},{id:'note',name:'说明',type:'textarea',value:'联系13800138000 https://private.example.com/?signature=private'},{id:'rows',name:'桶装酒',type:'fieldList',value:[[{id:'beer',name:'酒名',type:'input',value:'合成酒A'}],[{id:'beer',name:'酒名',type:'input',value:'合成酒B'}]]},{id:'image',name:'订购截图',type:'imageV2',value:['https://p3-approval-sign.byteimg.com/synthetic.png?signature=synthetic']},{id:'files',name:'凭据',type:'attachmentV2',ext:'合成附件',value:'https://p3-approval-sign.byteimg.com/a.pdf,https://p3-approval-sign.byteimg.com/b.pdf'}];
 const client=createFeishuApprovalClient(config(),detailTransport(url=>url.hostname==='accounts.feishu.cn'?token():json(detail({form:JSON.stringify(form),comment_list:[{files:[{type:'attachment',title:'审批记录',url:'https://p3-approval-sign.byteimg.com/c.pdf'}]}]}))));
 const result=await client.detail(meta);const serialized=JSON.stringify(result.fields);assert(!serialized.includes('PRIVATE'));assert(!serialized.includes('13800138000'));assert(!serialized.includes('signature'));assert.equal(result.fields.find(field=>field.id==='cost')?.text,'100');assert(result.fields.some(field=>field.name.includes('第1行')&&field.text==='合成酒A'));assert(result.fields.some(field=>field.name.includes('第2行')&&field.text==='合成酒B'));assert.equal(result.attachments.length,4);assert(result.warnings.some(w=>/下载主机/.test(w)));
});

test('payment comment candidates exclude order form and non-comment timeline files',async()=>{
 const payment={...meta,approvalCode:'payment-definition',kind:'payment' as const};
 const attachment=(name:string)=>({type:'image',title:name,url:'https://files.synthetic.invalid/'+name+'.png'});
 const client=createFeishuApprovalClient(config(),transport(url=>{
   if(url.hostname==='accounts.feishu.cn')return token();
   if(url.pathname.endsWith('/instances/query')){const page=list();page.data.instance_list[0].approval.code=payment.approvalCode;return json(page);}
   return json(detail({approval_code:payment.approvalCode,form:JSON.stringify([{id:'order',type:'imageV2',value:[attachment('order').url]}]),
    comment_list:[{id:'paid',files:[attachment('first')]}],timeline:[{type:'COMMENT',files:[attachment('first'),attachment('second')]},{type:'START',files:[attachment('other')]}]}));
 }));
 const result=await client.detail(payment);
 assert.deepEqual(result.attachments.filter(file=>file.paymentComment).map(file=>file.name),['first','second']);
 assert.equal(result.attachments.length,4);
});

test('field and attachment limits bound normalized data',async()=>{
 const form=[...Array.from({length:30},(_,i)=>({id:'image'+i,name:'凭据',type:'image',value:['https://p3-approval-sign.byteimg.com/'+i+'.png']})),...Array.from({length:250},(_,i)=>({id:'f'+i,name:'合成字段',type:'input',value:String(i)}))];
 const client=createFeishuApprovalClient(config(),detailTransport(url=>url.hostname==='accounts.feishu.cn'?token():json(detail({form:JSON.stringify(form)}))));const result=await client.detail(meta);assert.equal(result.fields.length,200);assert.equal(result.attachments.length,20);assert.equal(result.warnings.length,3);
});

test('explicit signed-CDN configuration avoids a false missing-host warning',async()=>{
 const client=createFeishuApprovalClient({...config(),allowSignedCdn:true},detailTransport(url=>url.hostname==='accounts.feishu.cn'?token():json(detail({form:JSON.stringify([{id:'proof',name:'订购截图',type:'imageV2',value:['https://lf9-approval-sign.feishucdn.com/synthetic.png']}])}))));
 const result=await client.detail(meta);assert.equal(result.attachments.length,1);assert(!result.warnings.some(warning=>warning.includes('主机尚未配置')));
});

test('attachment identities use stable form/row/record positions across refreshed signatures',async()=>{
 let signature=1;
 const client=createFeishuApprovalClient(config(),detailTransport(url=>url.hostname==='accounts.feishu.cn'?token():json(detail({form:JSON.stringify([{id:'rows',name:'桶装酒',type:'fieldList',value:[[{id:'proof',name:'订购截图',type:'imageV2',value:[`https://p3-approval-sign.byteimg.com/synthetic.png?signature=${signature}`]}]]}]),comment_list:[{id:'synthetic-comment',files:[{type:'attachment',title:'合成PDF',url:`https://p3-approval-sign.byteimg.com/synthetic.pdf?signature=${signature}`}]}]}))));
 const first=await client.detail(meta);signature=2;const second=await client.detail(meta);
 assert.deepEqual(first.attachments.map(item=>item.id),second.attachments.map(item=>item.id));assert.notEqual(first.attachments[0].sourceUrl,second.attachments[0].sourceUrl);
});

test('actual text, option-array, joined-value and row truncation has deduplicated warnings',async()=>{
 const read=async(form:unknown[])=>createFeishuApprovalClient(config(),detailTransport(url=>url.hostname==='accounts.feishu.cn'?token():json(detail({form:JSON.stringify(form)})))).detail(meta);
 const short=await read([{id:'normal',name:'说明',type:'textarea',value:'完整文字'},{id:'options',name:'选项',type:'checkboxV2',value:['甲','乙']}]);assert.equal(short.warnings.length,0);
 let nested:unknown='深层文字';for(let depth=0;depth<10;depth++)nested=[nested];
 const result=await read([
  {id:'long',name:'采购说明',type:'textarea',value:'合'.repeat(2001)},
  {id:'long2',name:'付款说明',type:'textarea',value:'成'.repeat(2001)},
  {id:'options',name:'选项',type:'checkboxV2',value:Array.from({length:101},(_,index)=>'选项'+index)},
  {id:'joined',name:'合并内容',type:'checkboxV2',value:Array.from({length:3},()=> '合'.repeat(800))},
  {id:'deep',name:'嵌套选项',type:'checkboxV2',value:nested},
  {id:'bank',name:'银行账号',type:'textarea',value:'PRIVATE'.repeat(1000)}
 ]);
 assert.equal(result.fields.find(field=>field.id==='long')?.text.length,2000);assert(!result.fields.find(field=>field.id==='options')?.text.includes('选项100'));assert.equal(result.fields.find(field=>field.id==='joined')?.text.length,2000);assert(!result.fields.some(field=>field.id==='deep'||field.id==='bank'));
 assert.deepEqual(result.warnings,['部分字段文字或选项超过读取上限，未保留完整原文']);assert(!JSON.stringify(result).includes('PRIVATE'));
 const rows=await read([{id:'rows',name:'明细',type:'fieldList',value:Array.from({length:201},(_,index)=>index===200?[{id:'omitted',name:'酒名',type:'input',value:'不应读取的第201行'}]:[])}]);
 assert.equal(rows.fields.length,0);assert.deepEqual(rows.warnings,['表格超过200行，超出部分未读取，未保留完整原文']);
});

test('business failures, redirects, invalid JSON and oversized streamed responses expose only safe messages',async()=>{
 for(const response of [()=>json({code:99991676,msg:'PRIVATE TOKEN URL'}),()=>new Response('PRIVATE TOKEN URL',{status:302,headers:{Location:'https://evil.example.com'}}),()=>new Response('PRIVATE TOKEN URL'),()=>new Response('x'.repeat(2*1024*1024+1)),()=>new Response('x',{headers:{'content-length':'99999999'}})]){
  const client=createFeishuApprovalClient(config(),transport(url=>url.hostname==='accounts.feishu.cn'?token():response()));await assert.rejects(()=>client.query({kind:'purchase',from:0,to:3000}),(error:unknown)=>error instanceof FeishuApprovalError&&!/PRIVATE|TOKEN|URL|evil/.test(error.message));
 }
 const forbidden=createFeishuApprovalClient(config(),detailTransport(url=>url.hostname==='accounts.feishu.cn'?token():new Response('',{status:403})));await assert.rejects(()=>forbidden.detail(meta),(e:unknown)=>e instanceof FeishuApprovalError&&e.status===403);
});

test('refresh performs metadata-only state check and never GETs incomplete, rejected or unknown instances',async()=>{
 for(const state of ['pending','rejected','canceled','deleted','missing']){
  let details=0;const client=createFeishuApprovalClient(config(),transport(url=>{
   if(url.hostname==='accounts.feishu.cn')return token();
   if(url.pathname.endsWith('/instances/query')){const page=list();if(state==='missing')page.data.instance_list=[];else page.data.instance_list[0].instance.status=state;return json(page);}
   details++;return json(detail());
  }));
  await assert.rejects(()=>client.detail(meta),(e:unknown)=>e instanceof FeishuApprovalError&&e.status===(state==='missing'?503:409));assert.equal(details,0);
 }
});
