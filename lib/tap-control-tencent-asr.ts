import {createHash,createHmac} from 'node:crypto';
import {TapRecognitionError,TAP_RECOGNITION_LIMITS,type AdapterOptions,type TapAudioInput,type TapTranscriptionAdapter} from './tap-control-recognition';
import {isSafeTencentSessionError,type TencentRequest,type TencentSession} from './tap-control-tencent-transport';

/**
 * Protocol integration. It has no environment lookup, network client,
 * credential discovery, Store access, or execution command.
 * https://cloud.tencent.com/document/product/1093/35646
 * https://cloud.tencent.com/document/api/1093/35641
 */
export type TencentAsrConfig={secretId:string;secretKey:string;sessionToken?:string;session:TencentSession;clock?:()=>number};
export const TENCENT_ASR_LIMITS=Object.freeze({base64Bytes:3_000_000,durationMs:60_000,sampleRate:16_000});
const host='asr.tencentcloudapi.com';
const action='SentenceRecognition';
const version='2019-06-14';
const contentType='application/json; charset=utf-8';
const signedHeaders='content-type;host;x-tc-action';
const unavailable='腾讯语音转写暂不可用，请改用文字输入；未执行任何操作';
const invalidAudio='首版仅接受完整的 WAV PCM16、单声道、16kHz 音频，实际时长须在 60 秒以内；WebM 等格式请先转换';
const invalidResult='腾讯语音转写返回格式无效，请改用文字输入；未执行任何操作';
const noSpeechResult='未识别到清晰语音，请重新录音并靠近麦克风；未执行任何操作';
const failAudio=():never=>{throw new TapRecognitionError('invalid_input',invalidAudio);};
const abortError=()=>{const error=new Error('已取消语音转写');error.name='AbortError';return error;};

/** Parse the actual RIFF container and PCM frame count, never trust MIME/duration alone. */
function inspectTencentAsrWav(input:TapAudioInput):{durationMs:number;sampleCount:number;dataOffset:number;dataBytes:number}{
 if(!input||input.mimeType!=='audio/wav'||!(input.data instanceof Uint8Array)||input.data.byteLength<44||
  !Number.isFinite(input.durationMs)||input.durationMs<=0||input.durationMs>TENCENT_ASR_LIMITS.durationMs)failAudio();
 // Base64 is ASCII; this bound is exact and can be checked before allocating it.
 if(Math.ceil(input.data.byteLength/3)*4>TENCENT_ASR_LIMITS.base64Bytes)throw new TapRecognitionError('invalid_input','语音 Base64 编码后不能超过 3,000,000 字节');
 const bytes=input.data,view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const tag=(offset:number)=>String.fromCharCode(...bytes.subarray(offset,offset+4));
 if(tag(0)!=='RIFF'||tag(8)!=='WAVE'||view.getUint32(4,true)+8!==bytes.byteLength)failAudio();
 let offset=12,formatSeen=false,dataSeen=false,dataBytes=0,dataOffset=0,chunks=0;
 while(offset<bytes.byteLength){
  if(++chunks>64||offset+8>bytes.byteLength)failAudio();
  const kind=tag(offset),length=view.getUint32(offset+4,true),start=offset+8,end=start+length;
  if(end>bytes.byteLength)failAudio();
  if(kind==='fmt '){
   if(formatSeen||dataSeen||![16,18].includes(length))failAudio();
   if(view.getUint16(start,true)!==1||view.getUint16(start+2,true)!==1||view.getUint32(start+4,true)!==16_000||
    view.getUint32(start+8,true)!==32_000||view.getUint16(start+12,true)!==2||view.getUint16(start+14,true)!==16||
    length===18&&view.getUint16(start+16,true)!==0)failAudio();
   formatSeen=true;
  }else if(kind==='data'){
   if(!formatSeen||dataSeen||length===0||length%2!==0)failAudio();
   dataSeen=true;dataBytes=length;dataOffset=start;
  }else if(!['JUNK','PAD '].includes(kind))failAudio();
  offset=end+(length%2);
  if(offset>bytes.byteLength)failAudio();
 }
 if(!formatSeen||!dataSeen||offset!==bytes.byteLength)failAudio();
 const sampleCount=dataBytes/2,durationMs=sampleCount/16_000*1000;
 if(durationMs<=0||durationMs>TENCENT_ASR_LIMITS.durationMs)failAudio();
 return {durationMs,sampleCount,dataOffset,dataBytes};
}

export function validateTencentAsrWav(input:TapAudioInput):{durationMs:number;sampleCount:number}{
 const {durationMs,sampleCount}=inspectTencentAsrWav(input);return {durationMs,sampleCount};
}

/** Only validated PCM frames leave the adapter; padding/metadata is discarded. */
function canonicalPcmWav(bytes:Uint8Array,pcm:{dataOffset:number;dataBytes:number}):Uint8Array{
 const result=new Uint8Array(44+pcm.dataBytes),view=new DataView(result.buffer);
 const tag=(offset:number,value:string)=>result.set(Buffer.from(value,'ascii'),offset);
 tag(0,'RIFF');view.setUint32(4,result.length-8,true);tag(8,'WAVE');tag(12,'fmt ');view.setUint32(16,16,true);
 view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);
 tag(36,'data');view.setUint32(40,pcm.dataBytes,true);result.set(bytes.subarray(pcm.dataOffset,pcm.dataOffset+pcm.dataBytes),44);
 return result;
}

const sha256=(text:string)=>createHash('sha256').update(text,'utf8').digest('hex');
const hmac=(key:string|Buffer,text:string)=>createHmac('sha256',key).update(text,'utf8').digest();
function requestFor(audio:Uint8Array,secretId:string,secretKey:string,millis:number,sessionToken?:string):TencentRequest{
 if(!Number.isFinite(millis)||millis<0||millis>8_640_000_000_000_000)throw new TapRecognitionError('disabled','腾讯语音转写时钟配置无效');
 const timestamp=Math.floor(millis/1000),date=new Date(timestamp*1000).toISOString().slice(0,10);
 const body=JSON.stringify({EngSerViceType:'16k_zh',SourceType:1,VoiceFormat:'wav',Data:Buffer.from(audio).toString('base64'),DataLen:audio.byteLength,WordInfo:0});
 const canonicalHeaders=`content-type:${contentType}\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n`;
 const canonicalRequest=['POST','/','',canonicalHeaders,signedHeaders,sha256(body)].join('\n');
 const scope=`${date}/asr/tc3_request`;
 const toSign=['TC3-HMAC-SHA256',String(timestamp),scope,sha256(canonicalRequest)].join('\n');
 const signature=hmac(hmac(hmac(hmac('TC3'+secretKey,date),'asr'),'tc3_request'),toSign).toString('hex');
 return {service:'asr',url:`https://${host}/`,headers:{
  'Content-Type':contentType,Host:host,'X-TC-Action':action,'X-TC-Version':version,'X-TC-Timestamp':String(timestamp),
  Authorization:`TC3-HMAC-SHA256 Credential=${secretId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  ...(sessionToken?{'X-TC-Token':sessionToken}:{}),
 },body};
}

function record(input:unknown):Record<string,unknown>{
 if(!input||typeof input!=='object'||Array.isArray(input)||![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw new TapRecognitionError('invalid_output',invalidResult);
 const result:Record<string,unknown>=Object.create(null);
 for(const key of Reflect.ownKeys(input)){
  const descriptor=Object.getOwnPropertyDescriptor(input,key)!;
  if(typeof key!=='string'||!('value' in descriptor))throw new TapRecognitionError('invalid_output',invalidResult);
  result[key]=descriptor.value;
 }
 return result;
}
function transcription(input:unknown):{text:string}{
 const outer=record(input);
 if(Object.keys(outer).some(key=>key!=='Response'))throw new TapRecognitionError('invalid_output',invalidResult);
 const response=record(outer.Response),allowed=['Result','AudioDuration','RequestId','WordSize','WordList'];
 if(Object.keys(response).some(key=>!allowed.includes(key))||typeof response.Result!=='string'||
  response.Result.length>TAP_RECOGNITION_LIMITS.textCharacters||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(response.Result))throw new TapRecognitionError('invalid_output',invalidResult);
 if('AudioDuration' in response&&(!Number.isFinite(response.AudioDuration)||typeof response.AudioDuration!=='number'||response.AudioDuration<0||response.AudioDuration>TENCENT_ASR_LIMITS.durationMs))throw new TapRecognitionError('invalid_output',invalidResult);
 if('RequestId' in response&&(typeof response.RequestId!=='string'||response.RequestId.length>128||/[\u0000-\u001f\u007f]/.test(response.RequestId)))throw new TapRecognitionError('invalid_output',invalidResult);
 if('WordSize' in response&&response.WordSize!==null&&(!Number.isInteger(response.WordSize)||typeof response.WordSize!=='number'||response.WordSize<0||response.WordSize>2000))throw new TapRecognitionError('invalid_output',invalidResult);
 if('WordList' in response&&response.WordList!==null&&(!Array.isArray(response.WordList)||response.WordList.length>2000))throw new TapRecognitionError('invalid_output',invalidResult);
 return {text:response.Result.trim()};
}

async function send(session:TencentSession,request:TencentRequest,options:AdapterOptions):Promise<unknown>{
 const {signal}=options;if(signal.aborted)throw abortError();
 let cancelled:(()=>void)|undefined;
 try{
  return await new Promise((resolve,reject)=>{
   cancelled=()=>reject(abortError());signal.addEventListener('abort',cancelled,{once:true});
   if(signal.aborted){cancelled();return;}
   Promise.resolve().then(()=>{if(signal.aborted)throw abortError();return session.send(request,{signal});}).then(value=>{if(signal.aborted)reject(abortError());else resolve(value);},reject);
  });
 }catch(error){if(signal.aborted)throw abortError();if(isSafeTencentSessionError(error))throw error;throw new TapRecognitionError('adapter_failed',unavailable);}
 finally{if(cancelled)signal.removeEventListener('abort',cancelled);}
}

/** Explicit credentials + injected transport session only; nothing auto-enables it. */
export function createTencentAsrAdapter(config?:TencentAsrConfig):TapTranscriptionAdapter{
 if(!config||typeof config.secretId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(config.secretId)||
  typeof config.secretKey!=='string'||!/^[A-Za-z0-9+/=_-]{1,256}$/.test(config.secretKey)||
  config.sessionToken!==undefined&&(typeof config.sessionToken!=='string'||!config.sessionToken||config.sessionToken.length>4000||/[\s\u0000-\u001f\u007f]/.test(config.sessionToken))||
  !config.session||typeof config.session.send!=='function'||config.clock!==undefined&&typeof config.clock!=='function')throw new TapRecognitionError('disabled','腾讯语音转写尚未配置显式测试会话');
 const {secretId,secretKey,sessionToken,session}=config,clock=config.clock||Date.now;
 return {provider:'tencent-asr-sentence-v2019-06-14',async transcribe(input,options){
  if(options.signal.aborted)throw abortError();
  const pcm=inspectTencentAsrWav(input),canonicalAudio=canonicalPcmWav(input.data,pcm);
  let millis:number;try{millis=clock();}catch{throw new TapRecognitionError('disabled','腾讯语音转写时钟配置无效');}
  const response=await send(session,requestFor(canonicalAudio,secretId,secretKey,millis,sessionToken),options);
  let result:{text:string};
  try{result=transcription(response);}catch{throw new TapRecognitionError('invalid_output',invalidResult);}
  // Empty recognition is a valid response shape, but cannot become review text.
  if(!result.text)throw new TapRecognitionError('invalid_output',noSpeechResult);
  return result;
 }};
}
