import {createHash} from 'node:crypto';
import type {FeishuApprovalConfig,FeishuApprovalDetail,FeishuApprovalField,FeishuApprovalKind,FeishuApprovalMeta,FeishuAttachmentCandidate} from './feishu-approval-types';

export class FeishuApprovalError extends Error {constructor(message:string,public status=400){super(message);this.name='FeishuApprovalError';}}
const API='https://open.feishu.cn/open-apis/approval/v4';
const TOKEN='https://accounts.feishu.cn/oauth/v3/token';
const RESPONSE_LIMIT=2*1024*1024;
const TIMEOUT=15000;
const required=['FEISHU_APP_ID','FEISHU_APP_SECRET','FEISHU_TENANT_KEY','FEISHU_PURCHASE_APPROVAL_CODE','FEISHU_PAYMENT_APPROVAL_CODE'] as const;
export function readFeishuApprovalConfig(env:Record<string,string|undefined>=process.env){
 const enabled=env.FEISHU_APPROVAL_ENABLED==='true';
 const missing=enabled?required.filter(key=>!env[key]?.trim()):[];
 const values=required.map(key=>env[key]?.trim()||'');
 const hosts=(env.FEISHU_APPROVAL_DOWNLOAD_HOSTS||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
 const allowSignedCdn=env.FEISHU_APPROVAL_ALLOW_SIGNED_CDN==='true';
 const dnsMode=env.FEISHU_APPROVAL_DNS??'system',dns=dnsMode==='cloudflare'?'cloudflare':'system';
 const invalid=!['system','cloudflare'].includes(dnsMode)||values.some(v=>v.length>4096||/[\u0000-\u001f\u007f]/.test(v))||[values[0],values[2],values[3],values[4]].some(v=>v&&!/^[A-Za-z0-9_-]{1,160}$/.test(v))||hosts.some(host=>host.length>253||!/^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host));
 if(enabled&&values[3]&&values[3]===values[4])missing.push('FEISHU_PAYMENT_APPROVAL_CODE');
 const ready=enabled&&!missing.length&&!invalid;
 const capability={enabled,ready,missing:[...new Set(missing)],message:!enabled?'飞书手动同步尚未启用':missing.length?'飞书手动同步配置尚未完整':invalid?'飞书手动同步配置格式无效':hosts.length||allowSignedCdn?'飞书手动同步已准备好':'飞书字段读取已准备好，附件下载主机尚未配置'};
 return {capability,...(ready?{config:{appId:values[0],appSecret:values[1],tenantKey:values[2],purchaseApprovalCode:values[3],paymentApprovalCode:values[4],downloadHosts:[...new Set(hosts)],allowSignedCdn,dns} satisfies FeishuApprovalConfig}:{})};
}

type RecordValue=Record<string,unknown>;
function object(value:unknown):RecordValue {return value&&typeof value==='object'&&!Array.isArray(value)?value as RecordValue:{};}
function text(value:unknown,max=240){return typeof value==='string'?value.normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max):'';}
function id(value:unknown){return typeof value==='string'&&value.length<=160&&/^[A-Za-z0-9_-]+$/.test(value)?value:'';}
function timestamp(value:unknown){const n=typeof value==='string'||typeof value==='number'?Number(value):NaN;return Number.isSafeInteger(n)&&n>0?n:0;}
export async function boundedFeishuJson(response:Response,signal:AbortSignal){
 const length=response.headers.get('content-length');
 if(length&&(!/^\d+$/.test(length)||Number(length)>RESPONSE_LIMIT))throw new FeishuApprovalError('飞书响应过大，未读取单据',502);
 const reader=response.body?.getReader();if(!reader)throw new FeishuApprovalError('飞书返回内容为空',502);
 const chunks:Uint8Array[]=[];let size=0;
 const abort=()=>{void reader.cancel().catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
 try{while(true){signal.throwIfAborted();const part=await reader.read();signal.throwIfAborted();if(part.done)break;size+=part.value.byteLength;if(size>RESPONSE_LIMIT)throw new FeishuApprovalError('飞书响应过大，未读取单据',502);chunks.push(part.value);}return object(JSON.parse(Buffer.concat(chunks).toString('utf8')));}
 finally{signal.removeEventListener('abort',abort);await reader.cancel().catch(()=>{});}
}
async function requestJson(fetcher:typeof fetch,url:string|URL,init:RequestInit){
 const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await Promise.race([(async()=>{
  const response=await fetcher(url,{...init,redirect:'error',cache:'no-store',signal:controller.signal});
  if(!response.ok){await response.body?.cancel().catch(()=>{});throw new FeishuApprovalError(response.status===401||response.status===403?'飞书读取权限尚未生效':response.status===429?'飞书请求频率受限，请稍后重试':'飞书读取暂不可用',response.status===401||response.status===403?403:503);}
  return await boundedFeishuJson(response,controller.signal);
 })(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new FeishuApprovalError('飞书读取超时，请稍后重试',503));},TIMEOUT);})]);}
 catch(error){if(error instanceof FeishuApprovalError)throw error;throw new FeishuApprovalError('飞书读取暂不可用，请稍后重试',503);}
 finally{clearTimeout(timer);controller.abort();}
}
type CachedToken={scope?:string;token:string;expiresAt:number;pending?:Promise<string>};
const tokenCache=new Map<string,CachedToken>();
type FeishuAppCredentials=Pick<FeishuApprovalConfig,'appId'|'appSecret'|'tenantKey'>;
function cacheKey(config:FeishuAppCredentials){return createHash('sha256').update(JSON.stringify([config.appId,config.appSecret,config.tenantKey])).digest('hex');}
function businessSuccess(payload:RecordValue){
 if(payload.code===0)return;
 if(Number(payload.code)===1390003)throw new FeishuApprovalError('飞书审批实例已不可读取',410);
 if([99991663,99991664,99991665,99991668,99991672,99991676,99991679,1390009,60009].includes(Number(payload.code)))throw new FeishuApprovalError('飞书读取权限或凭据尚未生效',403);
 throw new FeishuApprovalError('飞书返回读取失败，请稍后重试',503);
}
export async function feishuAccessToken(config:FeishuAppCredentials,fetcher:typeof fetch){
 const key=cacheKey(config),existing=tokenCache.get(key);
 if(existing?.token&&existing.expiresAt>Date.now())return existing.token;
 if(existing?.pending)return existing.pending;
 const entry:CachedToken={token:'',expiresAt:0};
 entry.pending=(async()=>{
  const payload=await requestJson(fetcher,TOKEN,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'client_credentials',client_id:config.appId,client_secret:config.appSecret})});
  businessSuccess(payload);
  if(typeof payload.access_token!=='string'||!payload.access_token||payload.access_token.length>16384||/[\r\n]/.test(payload.access_token)||typeof payload.expires_in!=='number'||!Number.isFinite(payload.expires_in)||payload.expires_in<=0)throw new FeishuApprovalError('飞书凭据响应格式无效',502);
  const lifetime=Math.min(payload.expires_in,7200)*1000;
  entry.scope=typeof payload.scope==='string'?payload.scope:undefined;entry.token=payload.access_token;entry.expiresAt=Date.now()+lifetime-Math.min(30000,lifetime/10);return entry.token;
 })();
 tokenCache.set(key,entry);
 if(tokenCache.size>32)for(const [oldKey,old] of tokenCache){if(oldKey!==key&&!old.pending){tokenCache.delete(oldKey);break;}}
 try{return await entry.pending;}catch(error){tokenCache.delete(key);throw error;}finally{entry.pending=undefined;}
}

/** Explicit recheck after an administrator publishes new application permissions. */
export function invalidateFeishuAccessToken(config:Pick<FeishuApprovalConfig,'appId'|'appSecret'|'tenantKey'>) {
 const key=cacheKey(config);
 if(!tokenCache.get(key)?.pending)tokenCache.delete(key);
}

export function feishuPaymentScopes(config:FeishuApprovalConfig) {
 const scope=tokenCache.get(cacheKey(config))?.scope;
 const permits=(keys:string[])=>scope===undefined?null:keys.some(key=>scope.split(/\s+/).includes(key));
 return {create:permits(['approval:approval','approval:instance']),upload:permits(['approval:approval','approval:approval:readonly'])};
}

const sensitiveType=/^(?:account|bankaccount|phone|mobile|telephone|email|contact|department|address|idcard|identity|signature)(?:V\d+)?$/i;
const sensitiveName=/(?:银行|银行卡|收款|付款)?(?:账[户号]|帐[户号])|开户|银行|身份证|证件号|手机|电话|联系|邮箱|电子邮件|email|phone|mobile|bank|account|password|secret|token|app.?id|app.?secret/i;
const attachmentTypes=new Set(['image','imageV2','attachment','attachmentV2']);
function urlValue(value:string){try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password&&(!url.port||url.port==='443')&&url.href.length<=8192?url.href:'';}catch{return '';}}
function urls(value:unknown):string[]{
 if(Array.isArray(value))return value.filter((v):v is string=>typeof v==='string').flatMap(urls);
 if(typeof value!=='string')return [];
 // The API documents arrays and comma-separated URL strings. Only split at a new HTTPS URL.
 return value.split(/,\s*(?=https:\/\/)/i).map(v=>urlValue(v.trim())).filter(Boolean);
}
function fieldText(value:unknown,depth=0,onTruncate=()=>{}):string {
 if(depth>8){onTruncate();return '';}
 if(typeof value==='string'){const normalized=text(value,2001);if(normalized.length>2000)onTruncate();return normalized.slice(0,2000).replace(/\b(?:https?:\/\/|www\.)\S+/gi,'[外部链接已省略]').replace(/\b\d{11,19}\b/g,'[敏感号码已省略]');}
 if(typeof value==='number'&&Number.isFinite(value)||typeof value==='boolean')return String(value);
 if(Array.isArray(value)){if(value.length>100)onTruncate();const joined=value.slice(0,100).map(item=>fieldText(item,depth+1,onTruncate)).filter(Boolean).join('、');if(joined.length>2000)onTruncate();return joined.slice(0,2000);}
 return '';
}
function normalizedContent(data:RecordValue,meta:FeishuApprovalMeta,config:FeishuApprovalConfig){
 const fields:FeishuApprovalField[]=[],attachments:FeishuAttachmentCandidate[]=[],warnings:string[]=[];
 const warn=(message:string)=>{if(!warnings.includes(message))warnings.push(message);};
 const truncatedField=()=>warn('部分字段文字或选项超过读取上限，未保留完整原文');
 const seen=new Set<string>();let visited=0;
 const addAttachment=(source:unknown,name:unknown,position:string,paymentComment=false)=>{
  const sources=urls(source);
  for(let index=0;index<sources.length;index++){const sourceUrl=sources[index];if(seen.has(sourceUrl))continue;if(attachments.length>=20){if(!warnings.includes('附件超过20个，超出部分未读取'))warnings.push('附件超过20个，超出部分未读取');return;}seen.add(sourceUrl);attachments.push({id:createHash('sha256').update(meta.instanceId+'\0'+position+'\0'+index).digest('hex'),name:text(name,120)||`审批附件${attachments.length+1}`,sourceUrl,...(paymentComment?{paymentComment:true as const}:{})});}
 };
 let raw:unknown;
 try{if(typeof data.form!=='string'||data.form.length>RESPONSE_LIMIT)throw Error();raw=JSON.parse(data.form);if(!Array.isArray(raw))throw Error();}catch{throw new FeishuApprovalError('飞书审批表单格式无效，未保存表单',502);}
 const visit=(list:unknown[],path:string,depth:number)=>{
  if(depth>8){warnings.push('表单层级过深，部分字段未读取');return;}
  for(const value of list){if(++visited>1000||fields.length>=200){if(!warnings.includes('表单字段超过读取上限，部分字段未读取'))warnings.push('表单字段超过读取上限，部分字段未读取');return;}
   const field=object(value),type=text(field.type,64),name=text(field.name,160),fieldId=id(field.id)||'field-'+visited;
   if(sensitiveType.test(type)||sensitiveName.test(name)||sensitiveName.test(text(field.custom_id)))continue;
   if(type==='fieldList'&&Array.isArray(field.value)){if(field.value.length>200)warn('表格超过200行，超出部分未读取，未保留完整原文');for(let row=0;row<field.value.length&&row<200;row++){const cells=field.value[row];if(Array.isArray(cells))visit(cells,`${path}${name||'明细'} 第${row+1}行 / `,depth+1);}continue;}
   if(attachmentTypes.has(type)){addAttachment(field.value,field.ext||name,'form/'+path+fieldId);continue;}
   // Contact/object fields are not flattened into personal data or JSON blobs.
   const content=fieldText(field.value,0,truncatedField);if(!content)continue;
   fields.push({id:(path+fieldId).slice(0,240),name:(path+(name||fieldId)).slice(0,240),type,text:content});
  }
 };
 visit(raw as unknown[],'',0);
 for(const recordType of ['comment_list','timeline']){const records=data[recordType];if(Array.isArray(records))for(const [recordIndex,record] of records.slice(0,500).entries()){const recordObject=object(record),files=recordObject.files;if(Array.isArray(files))for(const [fileIndex,file] of files.slice(0,20).entries()){const entry=object(file);if(entry.type==='image'||entry.type==='attachment')addAttachment(entry.url,entry.title,`${recordType}/${id(recordObject.id)||recordIndex}/${fileIndex}`,meta.kind==='payment'&&(recordType==='comment_list'||String(recordObject.type).toUpperCase()==='COMMENT'||!!text(recordObject.comment)));}}}
 if(attachments.length&&!config.downloadHosts.length&&config.allowSignedCdn!==true)warnings.push('附件下载主机尚未配置，已保留字段，附件待配置后重试');
 return {fields,attachments,warnings:[...new Set(warnings)]};
}

function instanceList(data:RecordValue){
 // Feishu omits instance_list on a successful search with zero matches.
 if(data.instance_list===undefined&&data.count===0&&data.has_more===false)return [];
 return data.instance_list;
}

export function createFeishuApprovalClient(config:FeishuApprovalConfig,fetcher:typeof fetch=fetch){
 const approvalCode=(kind:FeishuApprovalKind)=>kind==='purchase'?config.purchaseApprovalCode:config.paymentApprovalCode;
 const api=async(path:string,init:RequestInit)=>{const token=await feishuAccessToken(config,fetcher);const payload=await requestJson(fetcher,API+path,{...init,headers:{'Content-Type':'application/json; charset=utf-8',Authorization:'Bearer '+token}});businessSuccess(payload);return object(payload.data);};
 return {
  async query(input:{kind:FeishuApprovalKind;from:number;to:number;pageToken?:string}){
   if(!['purchase','payment'].includes(input.kind)||!Number.isSafeInteger(input.from)||!Number.isSafeInteger(input.to)||input.from<0||input.to<input.from||input.to-input.from>30*86400000||input.pageToken!==undefined&&(typeof input.pageToken!=='string'||input.pageToken.length>4096||/[\u0000-\u001f\u007f]/.test(input.pageToken)))throw new FeishuApprovalError('飞书查询范围或分页标记无效');
   const params=new URLSearchParams({page_size:'10',user_id_type:'open_id'});if(input.pageToken)params.set('page_token',input.pageToken);
   const data=await api('/instances/query?'+params,{method:'POST',body:JSON.stringify({approval_code:approvalCode(input.kind),instance_status:'APPROVED',instance_start_time_from:String(input.from),instance_start_time_to:String(input.to)})});
   const rows=instanceList(data);
   if(!Array.isArray(rows)||rows.length>200||typeof data.has_more!=='boolean'||data.has_more&&(typeof data.page_token!=='string'||!data.page_token||data.page_token.length>4096))throw new FeishuApprovalError('飞书分页响应格式无效',502);
   const items:FeishuApprovalMeta[]=[];
   for(const row of rows){const item=object(row),approval=object(item.approval),instance=object(item.instance);
    if(approval.code!==approvalCode(input.kind)||approval.is_external===true||instance.status!=='approved'||!id(instance.code)||!timestamp(instance.end_time))continue;
    items.push({instanceId:id(instance.code),approvalCode:approvalCode(input.kind),kind:input.kind,number:text(instance.serial_id,120),status:'APPROVED',startedAt:timestamp(instance.start_time),completedAt:timestamp(instance.end_time)});
   }
   return {items,hasMore:data.has_more,...(data.has_more?{pageToken:data.page_token as string}:{})};
  },
  async detail(meta:FeishuApprovalMeta):Promise<FeishuApprovalDetail>{
   if(!['purchase','payment'].includes(meta.kind)||meta.approvalCode!==approvalCode(meta.kind)||!id(meta.instanceId)||meta.status!=='APPROVED')throw new FeishuApprovalError('审批来源不在已通过单据范围内',409);
   // A saved source may have changed since the last sync. Check metadata first;
   // absence is ambiguous because this search is delayed and filters recalled instances.
   const summary=await api('/instances/query?page_size=10&user_id_type=open_id',{method:'POST',body:JSON.stringify({approval_code:meta.approvalCode,instance_code:meta.instanceId,instance_status:'ALL'})});
   const rows=instanceList(summary);
   if(!Array.isArray(rows))throw new FeishuApprovalError('飞书审批状态响应格式无效',502);
   const current=rows.map(object).find(row=>object(row.approval).code===meta.approvalCode&&object(row.approval).is_external!==true&&object(row.instance).code===meta.instanceId);
   if(!current)throw new FeishuApprovalError('暂未确认审批最新状态，请稍后重新同步',503);
   if(object(current.instance).status!=='approved'||!timestamp(object(current.instance).end_time))throw new FeishuApprovalError('审批已不处于整单通过状态，未读取表单',409);
   const data=await api('/instances/'+encodeURIComponent(meta.instanceId)+'?user_id_type=open_id',{method:'GET'});
   // Verify the entire instance before touching its form or attachment fields.
   if(data.approval_code!==meta.approvalCode||data.instance_code!==meta.instanceId)throw new FeishuApprovalError('审批来源身份不一致，未读取表单',409);
   if(data.status!=='APPROVED'||data.reverted!==false||!timestamp(data.end_time))throw new FeishuApprovalError('审批已不处于整单通过状态，未读取表单',409);
   const verified={...meta,number:text(data.serial_number,120)||meta.number,startedAt:timestamp(data.start_time)||meta.startedAt,completedAt:timestamp(data.end_time)};
   return {...verified,...normalizedContent(data,verified,config)};
  }
 };
}
