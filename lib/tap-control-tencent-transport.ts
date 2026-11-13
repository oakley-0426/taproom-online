import {TapRecognitionError} from './tap-control-recognition';

/** Protocol adapters receive a transport explicitly. Environment selection lives in the server runtime. */
export type TencentRequest = {service:'tokenhub'|'asr';url:string;headers:Record<string,string>;body:string};
export type TencentTransport = (request:TencentRequest, options:{signal:AbortSignal}) => Promise<{status:number;body:unknown}>;
export type TencentApproval = {syntheticOnly:true;maxCalls:number};
export type TencentSession = {send(request:TencentRequest,options:{signal:AbortSignal}):Promise<unknown>;remainingCalls():number};
const endpoints={tokenhub:['https://tokenhub.tencentmaas.com/v1/chat/completions','https://tokenhub-intl.tencentmaas.com/v1/chat/completions'],asr:['https://asr.tencentcloudapi.com/']} as const;
const allowedHeaders={tokenhub:['content-type','authorization'],asr:['content-type','host','authorization','x-tc-action','x-tc-version','x-tc-timestamp','x-tc-token']} as const;
const safeErrors=new WeakSet<Error>();
const failure=(message:string)=>{const error=new TapRecognitionError('adapter_failed',message);safeErrors.add(error);return error;};
const abort=()=>{const error=new Error('已取消腾讯识别请求');error.name='AbortError';return error;};
export const isSafeTencentSessionError=(error:unknown):error is TapRecognitionError=>error instanceof TapRecognitionError&&safeErrors.has(error);

function snapshotRequest(request:TencentRequest):TencentRequest{
 const data=(value:unknown):Record<string,unknown>=>{
  if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw failure('腾讯识别请求格式无效');
  const result:Record<string,unknown>=Object.create(null);
  for(const key of Reflect.ownKeys(value)){
   const descriptor=Object.getOwnPropertyDescriptor(value,key)!;
   if(typeof key!=='string'||!Object.hasOwn(descriptor,'value'))throw failure('腾讯识别请求格式无效');
   result[key]=descriptor.value;
  }
  return result;
 };
 const value=data(request);
 if(Object.keys(value).length!==4||Object.keys(value).some(key=>!['service','url','headers','body'].includes(key)))throw failure('腾讯识别请求格式无效');
 const headers=data(value.headers);
 return {service:value.service as TencentRequest['service'],url:value.url as string,body:value.body as string,headers:headers as Record<string,string>};
}

function validateRequest(request:TencentRequest){
 if(!request||!Object.hasOwn(endpoints,request.service)||!(endpoints[request.service] as readonly string[]).includes(request.url))throw failure('腾讯识别请求目标无效');
 if(typeof request.body!=='string'||Buffer.byteLength(request.body,'utf8')>(request.service==='asr'?3_100_000:8*1024*1024))throw failure('腾讯识别请求过大或格式无效');
 const seen=new Set<string>();
 if(!request.headers||typeof request.headers!=='object'||Array.isArray(request.headers))throw failure('腾讯识别请求头无效');
 for(const [key,value] of Object.entries(request.headers)){
  const lower=key.toLowerCase();
  if(!(allowedHeaders[request.service] as readonly string[]).includes(lower)||seen.has(lower)||typeof value!=='string'||!value||value.length>4000||/[\r\n\u0000]/.test(value))throw failure('腾讯识别请求头无效');
  seen.add(lower);
 }
 const headers=new Headers(request.headers);
 const contentType=headers.get('content-type');
 if(!(request.service==='asr'?['application/json','application/json; charset=utf-8'].includes(contentType||''):contentType==='application/json')||!headers.get('authorization'))throw failure('腾讯识别鉴权请求头不完整');
 if(request.service==='asr'&&(headers.get('host')!=='asr.tencentcloudapi.com'||headers.get('x-tc-action')!=='SentenceRecognition'||headers.get('x-tc-version')!=='2019-06-14'||!/^\d{1,13}$/.test(headers.get('x-tc-timestamp')||'')))throw failure('腾讯语音识别服务或版本无效');
}

/** Shared by the bounded session and HTTP transport; never accept arbitrary URLs or headers. */
export function checkedTencentRequest(request:TencentRequest):TencentRequest{
 const staged=snapshotRequest(request);validateRequest(staged);return staged;
}

function safeProviderFailure(status:number,body:unknown){
 const value=body as any;
 const rawCode=value?.error?.code??value?.Response?.Error?.Code;
 const code=typeof rawCode==='string'||typeof rawCode==='number'?String(rawCode):'';
 const known:Record<string,string>={
  '403005':'TokenHub 来源 IP 白名单未通过（403005）；请由运维核对当前部署出口',
  '403002':'TokenHub API Key 没有该模型的访问权限（403002）',
  '401006':'TokenHub 服务或模型调用 ID 不匹配（401006）',
  '401007':'TokenHub 模型尚无可用额度（401007）',
  '401008':'TokenHub 模型可用额度已耗尽（401008）',
  '403004':'TokenHub 余额不足或服务不可用（403004）',
  'AuthFailure':'腾讯识别鉴权失败，请由运维检查独立凭据与权限',
  'AuthFailure.SignatureFailure':'腾讯语音识别签名校验失败',
  'FailedOperation.UserNotRegistered':'腾讯语音识别服务尚未开通，请由管理员核对后重试或使用文字输入',
  'FailedOperation.ServiceIsolate':'腾讯语音识别因账户状态不可用，请由管理员核对后重试或使用文字输入',
  'FailedOperation.UserHasNoAmount':'腾讯语音识别额度已耗尽，请由管理员核对后重试或使用文字输入',
  'FailedOperation.UserHasNoFreeAmount':'腾讯语音识别没有可用额度，请由管理员核对后重试或使用文字输入',
  'RequestLimitExceeded':'腾讯识别请求频率受限，请手动重试',
  'LimitExceeded':'腾讯识别额度受限，请核对预算后手动重试',
 };
 return failure((Object.hasOwn(known,code)?known[code]:undefined)||(status===429?'腾讯识别请求频率受限，请稍后手动重试':status===451?'本次内容无法识别，请修改内容或使用文字输入':status===504?'腾讯识别响应超时，请稍后手动重试':status===401||status===403?'腾讯识别访问被拒绝，请核对凭据、权限与白名单':'腾讯识别服务暂不可用，请手动重试'));
}

/**
 * A synthetic-data test allowance is not approval for production, fees, or real
 * business data. MaxCalls is
 * a request count, not a currency budget; failed/aborted calls are never refunded.
 */
export function createTencentSession(approval?:TencentApproval,transport?:TencentTransport):TencentSession{
 // Read plain data descriptors once; config getters must not bypass a ceiling.
 const proto=approval&&Object.getPrototypeOf(approval);
 const synthetic=approval&&Object.getOwnPropertyDescriptor(approval,'syntheticOnly');
 const max=approval&&Object.getOwnPropertyDescriptor(approval,'maxCalls');
 const maxCalls=max&&Object.hasOwn(max,'value')?max.value:0;
 const enabled=!!approval&&[Object.prototype,null].includes(proto)&&Reflect.ownKeys(approval).length===2&&!!synthetic&&Object.hasOwn(synthetic,'value')&&synthetic.value===true&&Number.isInteger(maxCalls)&&maxCalls>0&&maxCalls<=50&&typeof transport==='function';
 return boundedSession(enabled,maxCalls,transport);
}

/** Server runtime only: one outbound attempt per explicitly enabled request, never a retry. */
export function createTencentServerSession(transport:TencentTransport):TencentSession{
 return boundedSession(typeof transport==='function',1,transport);
}

function boundedSession(enabled:boolean,maxCalls:number,transport?:TencentTransport):TencentSession{
 let remaining=enabled?maxCalls:0;
 return {
  remainingCalls:()=>remaining,
  async send(request,options){
   if(!enabled)throw new TapRecognitionError('disabled','腾讯适配尚未启用：缺少显式合成数据调用额度或注入的测试传输');
   if(options.signal.aborted)throw abort();
   // Snapshot before the first await/microtask: later caller mutation cannot
   // replace an already validated endpoint, authorization header or payload.
   const staged=checkedTencentRequest(request);
   if(remaining<=0)throw failure('本次腾讯识别调用次数上限已用完；不会自动重试');
   // This synchronous reservation also covers concurrent calls on the session.
   remaining--;
   const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;let cancelled:(()=>void)|undefined;
   try{
    const response=await new Promise<{status:number;body:unknown}>((resolve,reject)=>{
     cancelled=()=>{controller.abort();reject(abort());};
     options.signal.addEventListener('abort',cancelled,{once:true});
     timer=setTimeout(()=>{controller.abort();reject(failure('腾讯识别请求超时；不会自动重试'));},15000);
     Promise.resolve().then(()=>{
      if(options.signal.aborted||controller.signal.aborted)throw abort();
      return transport!(staged,{signal:controller.signal});
     }).then(resolve,()=>reject(options.signal.aborted||controller.signal.aborted?abort():failure('腾讯识别传输异常；没有自动重试或执行业务操作')));
    });
    if(options.signal.aborted||controller.signal.aborted)throw abort();
    if(!response||!Number.isInteger(response.status)||response.status<100||response.status>599)throw failure('腾讯识别响应格式异常');
    // Only constant messages survive; upstream messages can contain keys, IPs,
    // submitted transcripts, pictures, or other private data.
    if(response.status<200||response.status>=300||(response.body as any)?.Response?.Error||(response.body as any)?.error)throw safeProviderFailure(response.status,response.body);
    return response.body;
   }catch(error){
    if(options.signal.aborted)throw abort();
    if(error instanceof TapRecognitionError&&safeErrors.has(error))throw error;
    throw failure('腾讯识别传输异常；没有自动重试或执行业务操作');
   }finally{if(timer)clearTimeout(timer);if(cancelled)options.signal.removeEventListener('abort',cancelled);}
  },
 };
}
