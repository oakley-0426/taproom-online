import {
  TAP_RECOGNITION_LIMITS, TapRecognitionError, type TapAudioInput, type TapImageInput,
  type TapImageAdapter, type TapTextAdapter, type TapTranscriptionAdapter,
} from './tap-control-recognition';
import {createTencentAsrAdapter, TENCENT_ASR_LIMITS, validateTencentAsrWav} from './tap-control-tencent-asr';
import {createTencentTokenhubImageAdapter, createTencentTokenhubTextAdapter, type TencentTokenhubRegion} from './tap-control-tencent-tokenhub';
import {checkedTencentRequest, createTencentServerSession, type TencentTransport} from './tap-control-tencent-transport';

export type TapControlCapabilities = {text:'local'|'tencent';audio:boolean;image:boolean};
export const TAP_CONTROL_REQUEST_BYTES = Object.freeze({text:20_000,audio:3_100_000,image:7_100_000,response:64*1024});
type Runtime = {capabilities:TapControlCapabilities;text?:TapTextAdapter;audio?:TapTranscriptionAdapter;image?:TapImageAdapter};
type TencentRuntimeEnvironment=Readonly<Record<string,string|undefined>>;
const fail = (message:string):never=>{throw new TapRecognitionError('invalid_input',message);};
const keyValid = (value:string|undefined,max=500):value is string=>!!value&&value.length<=max&&!/[\s\u0000-\u001f\u007f]/.test(value);

/** Read only these dedicated server settings. Never reuse research, poster or public keys. */
export function createTapTencentRuntime(env:TencentRuntimeEnvironment=process.env,transport?:TencentTransport):Runtime{
  const capabilities:TapControlCapabilities={text:'local',audio:false,image:false};
  if(env.TAP_CONTROL_TENCENT_ENABLED!=='true')return {capabilities};
  const apiKey=env.TAP_CONTROL_TOKENHUB_API_KEY;
  const region=env.TAP_CONTROL_TOKENHUB_REGION||'ap-guangzhou';
  const regionValid=region==='ap-guangzhou'||region==='ap-singapore';
  const tokenhub=keyValid(apiKey)&&regionValid;
  const textModel=env.TAP_CONTROL_TEXT_MODEL||'hy3';
  const visionModel=env.TAP_CONTROL_VISION_MODEL||'hy-vision-2.0-instruct';
  const secretId=env.TAP_CONTROL_ASR_SECRET_ID,secretKey=env.TAP_CONTROL_ASR_SECRET_KEY;
  const sessionToken=env.TAP_CONTROL_ASR_SESSION_TOKEN||undefined;
  const asr=!!secretId&&/^[A-Za-z0-9_-]{1,128}$/.test(secretId)&&!!secretKey&&/^[A-Za-z0-9+/=_-]{1,256}$/.test(secretKey)
    &&(sessionToken===undefined||keyValid(sessionToken,4000));
  capabilities.text=tokenhub&&textModel==='hy3'?'tencent':'local';
  capabilities.image=!!tokenhub&&visionModel==='hy-vision-2.0-instruct';capabilities.audio=asr;
  // Constructing a transport never sends. Each adapter has exactly one attempt.
  const client=()=>createTencentServerSession(transport??createTencentHttpTransport());
  return {capabilities,
    ...(capabilities.text==='tencent'?{text:createTencentTokenhubTextAdapter({apiKey,model:'hy3',region:region as TencentTokenhubRegion,session:client()})}:{}),
    ...(capabilities.image?{image:createTencentTokenhubImageAdapter({apiKey,model:'hy-vision-2.0-instruct',region:region as TencentTokenhubRegion,session:client()})}:{}),
    ...(asr?{audio:createTencentAsrAdapter({secretId:secretId!,secretKey:secretKey!,...(sessionToken?{sessionToken}:{}),session:client()})}:{}),
  };
}

/** Local configuration presence/format only. Never verifies an account or sends a request. */
export function inspectTapTencentConfiguration(env:TencentRuntimeEnvironment){
  const region=env.TAP_CONTROL_TOKENHUB_REGION||'ap-guangzhou',textModel=env.TAP_CONTROL_TEXT_MODEL||'hy3',visionModel=env.TAP_CONTROL_VISION_MODEL||'hy-vision-2.0-instruct';
  const configured=createTapTencentRuntime({
    TAP_CONTROL_TENCENT_ENABLED:'true',TAP_CONTROL_TOKENHUB_REGION:region,TAP_CONTROL_TEXT_MODEL:textModel,TAP_CONTROL_VISION_MODEL:visionModel,
    TAP_CONTROL_TOKENHUB_API_KEY:env.TAP_CONTROL_TOKENHUB_API_KEY,TAP_CONTROL_ASR_SECRET_ID:env.TAP_CONTROL_ASR_SECRET_ID,
    TAP_CONTROL_ASR_SECRET_KEY:env.TAP_CONTROL_ASR_SECRET_KEY,TAP_CONTROL_ASR_SESSION_TOKEN:env.TAP_CONTROL_ASR_SESSION_TOKEN,
  },async()=>{throw Error('Configuration inspection must never send');});
  return {
    enabled:env.TAP_CONTROL_TENCENT_ENABLED==='true',
    region:region==='ap-guangzhou'||region==='ap-singapore'?region:'invalid',
    textModel:textModel==='hy3'?textModel:'invalid',visionModel:visionModel==='hy-vision-2.0-instruct'?visionModel:'invalid',
    present:{tokenhubKey:!!env.TAP_CONTROL_TOKENHUB_API_KEY,asrId:!!env.TAP_CONTROL_ASR_SECRET_ID,asrKey:!!env.TAP_CONTROL_ASR_SECRET_KEY,asrToken:!!env.TAP_CONTROL_ASR_SESSION_TOKEN},
    syntacticallyReady:configured.capabilities,
    providerVerified:false as const,
  };
}

/** Fixed HTTPS targets, no redirect, no automatic retry, bounded JSON, no logging. */
export function createTencentHttpTransport(fetcher:typeof fetch=globalThis.fetch):TencentTransport{
  return async(request,options)=>{
    options.signal.throwIfAborted();
    const staged=checkedTencentRequest(request);
    const result=await fetcher(staged.url,{method:'POST',headers:staged.headers,body:staged.body,
      signal:options.signal,redirect:'error',cache:'no-store',credentials:'omit'});
    options.signal.throwIfAborted();
    const rejectResponse=async():Promise<never>=>{await result.body?.cancel().catch(()=>{});throw new TapRecognitionError('adapter_failed','腾讯识别响应无效；请手动重试');};
    if(result.status>=300&&result.status<400)return rejectResponse();
    const declared=Number(result.headers.get('content-length'));
    if(Number.isFinite(declared)&&declared>TAP_CONTROL_REQUEST_BYTES.response)return rejectResponse();
    if(!/^application\/json(?:\s*;|$)/i.test(result.headers.get('content-type')||'')||!result.body)return rejectResponse();
    const reader=result.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let size=0,raw='';
    try{
      while(true){
        options.signal.throwIfAborted();const {done,value}=await reader.read();if(done)break;
        size+=value.byteLength;if(size>TAP_CONTROL_REQUEST_BYTES.response){await reader.cancel().catch(()=>{});throw new TapRecognitionError('adapter_failed','腾讯识别响应过大；请手动重试');}
        raw+=decoder.decode(value,{stream:true});
      }
      options.signal.throwIfAborted();raw+=decoder.decode();
      return {status:result.status,body:JSON.parse(raw)};
    }finally{reader.releaseLock();}
  };
}

function mediaRecord(value:unknown,allowed:string[]):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))return fail('媒体请求格式错误');
  const result:Record<string,unknown>=Object.create(null);
  for(const key of Reflect.ownKeys(value)){
    const descriptor=Object.getOwnPropertyDescriptor(value,key)!;
    if(typeof key!=='string'||!allowed.includes(key)||!Object.hasOwn(descriptor,'value'))return fail('媒体请求包含无效字段');
    result[key]=descriptor.value;
  }
  return result;
}
function base64Data(value:unknown,maxBytes:number,maxEncoded:number):Uint8Array{
  if(typeof value!=='string'||!value.length||value.length>maxEncoded||value.length%4!==0||/[^A-Za-z0-9+/=]/.test(value))return fail('媒体编码无效或超过大小限制');
  const bytes=Buffer.from(value,'base64');
  if(!bytes.byteLength||bytes.byteLength>maxBytes||bytes.toString('base64')!==value)return fail('媒体编码无效或超过大小限制');
  return bytes;
}
export function parseTapAudioPayload(value:unknown):TapAudioInput{
  const input=mediaRecord(value,['data','mimeType','durationMs']);
  if(input.mimeType!=='audio/wav'||typeof input.durationMs!=='number')return fail('请提交完整的 WAV 录音');
  const audio:TapAudioInput={data:base64Data(input.data,2_250_000,TENCENT_ASR_LIMITS.base64Bytes),mimeType:input.mimeType,durationMs:input.durationMs};
  validateTencentAsrWav(audio);return audio;
}
export function parseTapImagePayload(value:unknown):TapImageInput{
  const input=mediaRecord(value,['data','mimeType']);
  if(typeof input.mimeType!=='string'||!['image/jpeg','image/png','image/webp'].includes(input.mimeType))return fail('仅支持 JPEG、PNG 或 WebP 图片');
  return {data:base64Data(input.data,TAP_RECOGNITION_LIMITS.imageBytes,Math.ceil(TAP_RECOGNITION_LIMITS.imageBytes/3)*4),mimeType:input.mimeType};
}

export class TapRecognitionRequestError extends Error{constructor(message:string,readonly status:number){super(message);}}
/** Process-local admission only, stores IDs/times, never transcripts, images, audio or responses. */
export function createTapRecognitionAdmission(clock:()=>number=Date.now){
  const seen=new Map<string,number>(),active=new Set<string>(),lifetime=2*60_000;
  return (userId:string,requestId:string|null):(()=>void)=>{
    if(!requestId||!/^[A-Za-z0-9_-]{16,80}$/.test(requestId))throw new TapRecognitionRequestError('识别请求编号无效，请重新发起',400);
    const now=clock();for(const [key,expires]of seen)if(expires<=now)seen.delete(key);
    const key=`${userId}:${requestId}`;
    if(seen.has(key))throw new TapRecognitionRequestError('此识别请求已提交，请核对结果或重新发起',409);
    if(active.has(userId))throw new TapRecognitionRequestError('已有识别正在进行，请等待完成或取消后重试',409);
    if(seen.size>=500)throw new TapRecognitionRequestError('识别请求较多，请稍后重试',429);
    seen.set(key,now+lifetime);active.add(userId);let released=false;
    return ()=>{if(!released){released=true;active.delete(userId);}};
  };
}
const admissionSymbol=Symbol.for('taproom-operations.tap-control-recognition-admission.v07');
const globals=globalThis as unknown as Record<symbol,ReturnType<typeof createTapRecognitionAdmission>>;
export const reserveTapRecognitionRequest=globals[admissionSymbol]??=createTapRecognitionAdmission();
