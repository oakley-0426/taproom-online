import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {createTencentAsrAdapter,TENCENT_ASR_LIMITS,validateTencentAsrWav} from '../lib/tap-control-tencent-asr';
import {createTencentSession,type TencentRequest,type TencentTransport} from '../lib/tap-control-tencent-transport';
import {recognizeTapAudio,type TapAudioInput} from '../lib/tap-control-recognition';

// All credentials, PCM samples, responses and transports in this file are synthetic.
const secretId='FAKE_ASR_SECRET_ID',secretKey='FAKE_ASR_SECRET_KEY',sensitive='DO_NOT_EXPOSE_RAW_PROVIDER_ERROR';
const clock=()=>1551113065000,signal=()=>new AbortController().signal;
let externalCalls=0;const originalFetch=globalThis.fetch;
globalThis.fetch=async()=>{externalCalls++;throw Error('Real networking is forbidden in ASR tests');};
function wav(durationMs=1000,junkBytes=0):Uint8Array{
 const samples=Math.round(16*durationMs),pcmBytes=samples*2,total=44+pcmBytes+(junkBytes?8+junkBytes+(junkBytes%2):0);
 const bytes=new Uint8Array(total),view=new DataView(bytes.buffer),tag=(offset:number,text:string)=>bytes.set(new TextEncoder().encode(text),offset);
 tag(0,'RIFF');view.setUint32(4,total-8,true);tag(8,'WAVE');tag(12,'fmt ');view.setUint32(16,16,true);
 view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);
 tag(36,'data');view.setUint32(40,pcmBytes,true);
 for(let index=0;index<samples;index++)view.setInt16(44+index*2,[0,1000,-1000,0][index%4],true);
 if(junkBytes){tag(44+pcmBytes,'JUNK');view.setUint32(48+pcmBytes,junkBytes,true);}
 return bytes;
}
const audio=(bytes=wav(),durationMs=1000):TapAudioInput=>({data:bytes,mimeType:'audio/wav',durationMs});
const input=audio();
const approved=(transport:TencentTransport,calls=1)=>createTencentSession({syntheticOnly:true,maxCalls:calls},transport);
const adapter=(session:ReturnType<typeof createTencentSession>,testClock=clock)=>createTencentAsrAdapter({secretId,secretKey,session,clock:testClock});
async function safeReject(run:()=>Promise<unknown>,expected?:RegExp){
 let failure:unknown;try{await run();}catch(error){failure=error;}
 assert(failure instanceof Error,'expected a rejected transcription');if(expected)assert.match(failure.message,expected);
 for(const privateValue of [secretId,secretKey,sensitive])assert(!failure.message.includes(privateValue),'errors must redact secrets and provider internals');
 return failure;
}
// Independent WebCrypto reference: derive signed headers from the captured request,
// hash the bytes actually sent, and derive TC3 keys with a separate crypto API.
async function referenceAuthorization(request:TencentRequest):Promise<string>{
 const utf8=new TextEncoder(),hex=(bytes:ArrayBuffer)=>Buffer.from(bytes).toString('hex');
 const hash=async(text:string)=>hex(await webcrypto.subtle.digest('SHA-256',utf8.encode(text)));
 const sign=async(key:Uint8Array,text:string)=>{
  const imported=await webcrypto.subtle.importKey('raw',key,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return new Uint8Array(await webcrypto.subtle.sign('HMAC',imported,utf8.encode(text)));
 };
 const headers=Object.fromEntries(Object.entries(request.headers).map(([key,value])=>[key.toLowerCase(),value]));
 const names=['host','x-tc-action','content-type'].sort();
 const canonical=names.map(name=>name+':'+headers[name].trim().toLowerCase()+'\n').join('');
 const canonicalRequest=['POST',new URL(request.url).pathname,'',canonical,names.join(';'),await hash(request.body)].join('\n');
 const timestamp=headers['x-tc-timestamp'],day=new Date(Number(timestamp)*1000).toISOString().slice(0,10),scope=[day,'asr','tc3_request'].join('/');
 let key=utf8.encode('TC3'+secretKey);for(const value of [day,'asr','tc3_request'])key=await sign(key,value);
 const signature=Buffer.from(await sign(key,['TC3-HMAC-SHA256',timestamp,scope,await hash(canonicalRequest)].join('\n'))).toString('hex');
 return `TC3-HMAC-SHA256 Credential=${secretId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
}

try{
 assert.throws(()=>createTencentAsrAdapter(),/显式测试会话/);
 for(const bad of [{secretId:'',secretKey},{secretId:'bad\r\nHeader',secretKey},{secretId,secretKey:''},{secretId,secretKey:'bad\nsecret'}])assert.throws(()=>createTencentAsrAdapter({...bad,session:createTencentSession()}));
 await safeReject(()=>adapter(createTencentSession()).transcribe(input,{signal:signal()}));
 assert.deepEqual(validateTencentAsrWav(input),{durationMs:1000,sampleCount:16000});
 const boundary=audio(wav(60_000),1);assert.equal(validateTencentAsrWav(boundary).durationMs,60_000,'real frame count overrides an understated duration claim');
 assert.throws(()=>validateTencentAsrWav(audio(wav(60_001),1)),/实际时长/);
 const rawLimit=TENCENT_ASR_LIMITS.base64Bytes/4*3;
 assert.equal(validateTencentAsrWav(audio(wav(1000,rawLimit-44-32000-8))).durationMs,1000);
 assert.throws(()=>validateTencentAsrWav(audio(new Uint8Array(rawLimit+1))),/3,000,000/);

 let sent:TencentRequest|undefined;
 const captured=approved(async request=>{sent=request;return {status:200,body:{Response:{Result:'K-000001上枪到1号酒头',AudioDuration:1000,RequestId:'synthetic-request',WordSize:0,WordList:[]}}};});
 const output=await adapter(captured).transcribe(input,{signal:signal()});
 assert.deepEqual(output,{text:'K-000001上枪到1号酒头'});assert(sent);
 assert.equal(sent.service,'asr');assert.equal(sent.url,'https://asr.tencentcloudapi.com/');
 assert.equal(sent.headers.Host,'asr.tencentcloudapi.com');assert.equal(sent.headers['X-TC-Action'],'SentenceRecognition');assert.equal(sent.headers['X-TC-Version'],'2019-06-14');
 assert.equal(sent.headers['X-TC-Timestamp'],'1551113065');assert.equal(sent.headers['Content-Type'],'application/json; charset=utf-8');assert(!('X-TC-Region' in sent.headers));
 assert.equal(sent.headers.Authorization,await referenceAuthorization(sent));
 const payload=JSON.parse(sent.body);
 assert.deepEqual(Object.keys(payload).sort(),['Data','DataLen','EngSerViceType','SourceType','VoiceFormat','WordInfo'].sort());
 assert.equal(payload.EngSerViceType,'16k_zh');assert.equal(payload.SourceType,1);assert.equal(payload.VoiceFormat,'wav');assert.equal(payload.DataLen,input.data.byteLength);assert.equal(payload.WordInfo,0);
 assert(!/[\r\n]/.test(payload.Data));assert.deepEqual(Buffer.from(payload.Data,'base64'),Buffer.from(input.data));
 assert(!sent.body.includes(secretId)&&!sent.body.includes(secretKey));assert(!Object.values(sent.headers).some(value=>value.includes(secretKey)));
 const padded=wav(1000,128),sentinel=Buffer.from('PRIVATE_JUNK_METADATA_MUST_STAY_LOCAL','ascii');
 padded.set(sentinel,52+32000);
 let sanitized:TencentRequest|undefined;
 await adapter(approved(async request=>{sanitized=request;return {status:200,body:{Response:{Result:'合成音频'}}};})).transcribe(audio(padded),{signal:signal()});
 assert(sanitized);const sanitizedPayload=JSON.parse(sanitized.body),sanitizedWav=Buffer.from(sanitizedPayload.Data,'base64');
 assert.equal(sanitizedPayload.DataLen,44+32000);assert.deepEqual(sanitizedWav,Buffer.from(input.data));assert(!sanitizedWav.includes(sentinel),'JUNK metadata must not be transmitted');
 assert.equal(sanitized.headers.Authorization,await referenceAuthorization(sanitized),'signature and DataLen cover canonical PCM WAV only');
 // Exactly one approved synthetic send; retry cannot exceed the session budget.
 await safeReject(()=>adapter(captured).transcribe(input,{signal:signal()}));

 let invalidSends=0;
 const rejecting=adapter(approved(async()=>{invalidSends++;return {status:200,body:{Response:{Result:'unused'}}};},20));
 const mutate=(field:number,value:number,width=2)=>{const bytes=wav();const view=new DataView(bytes.buffer);if(width===2)view.setUint16(field,value,true);else view.setUint32(field,value,true);return bytes;};
 const append=(kind:string)=>{const original=wav(),extra=kind==='fmt '?24:10,bytes=new Uint8Array(original.length+extra);bytes.set(original);bytes.set(new TextEncoder().encode(kind),original.length);const view=new DataView(bytes.buffer);view.setUint32(4,bytes.length-8,true);view.setUint32(original.length+4,extra-8,true);return bytes;};
 const invalidInputs=[
  {...input,mimeType:'audio/webm'},audio(new TextEncoder().encode('not a wave file')),audio(wav().slice(0,-1)),
  audio(mutate(20,3)),audio(mutate(22,2)),audio(mutate(24,44100,4)),audio(mutate(28,1,4)),audio(mutate(32,4)),audio(mutate(34,8)),
  audio(mutate(40,31999,4)),audio(append('data')),audio(append('fmt ')),audio(append('LIST')),
  audio(wav(60001),1),{...input,durationMs:0},{...input,durationMs:NaN},{...input,durationMs:60001},
 ];
 for(const bad of invalidInputs)await safeReject(()=>rejecting.transcribe(bad,{signal:signal()}),/WAV|实际时长/);
 assert.equal(invalidSends,0,'invalid audio must never reach the transport');

 for(const metadata of [{WordSize:null,WordList:null},{WordSize:0,WordList:null}]){
  const response={Response:{Result:'  合成识别文本  ',AudioDuration:2000,RequestId:'synthetic-nullable',...metadata}};
  assert.deepEqual(await adapter(approved(async()=>({status:200,body:response}))).transcribe(input,{signal:signal()}),{text:'合成识别文本'});
 }
 const noSpeechMessage='未识别到清晰语音，请重新录音并靠近麦克风；未执行任何操作';
 for(const Result of ['', ' \t\n ']){
  const response={Response:{Result,AudioDuration:2000,WordSize:0,WordList:null,RequestId:'synthetic-no-speech'}};
  const error=await safeReject(()=>adapter(approved(async()=>({status:200,body:response}))).transcribe(input,{signal:signal()}));
  assert.equal(error.message,noSpeechMessage,'valid empty recognition must keep its actionable message');
 }

 const malformedResponses:unknown[]=[{Response:{Result:null}},{Response:{Result:1}},
  {Response:{Result:'',execute:true}},{Response:{Result:'',AudioDuration:60001}},{Response:{Result:'',WordList:{}}},
  {Response:{Result:' '.repeat(2001)}},
 ];
 for(const response of malformedResponses){
  const error=await safeReject(()=>adapter(approved(async()=>({status:200,body:response}))).transcribe(input,{signal:signal()}));
  assert.equal(error.message,'腾讯语音转写返回格式无效，请改用文字输入；未执行任何操作','malformed responses must not be classified as no speech');
 }
 const badResponses:unknown[]=[null,[],{}, {Response:{}},{Response:{Result:'x'.repeat(2001)}},{Response:{Result:'bad\0text'}},
  {Response:{Result:'text',execute:true}},{Response:{Result:'text'},secret:secretKey},{Response:{Error:{Code:'AuthFailure',Message:sensitive+secretKey}}},
  {Response:{Result:'text',AudioDuration:60001}},{Response:{Result:'text',WordSize:-1}},{Response:{Result:'text',WordList:{text:'bad'}}},
  {Response:new Proxy({},{ownKeys(){throw Error(secretKey+sensitive);}})},
 ];
 for(const response of badResponses)await safeReject(()=>adapter(approved(async()=>({status:200,body:response}))).transcribe(input,{signal:signal()}));
 for(const status of [301,401,429,500])await safeReject(()=>adapter(approved(async()=>({status,body:{Response:{Result:secretKey+sensitive}}}))).transcribe(input,{signal:signal()}));
 await safeReject(()=>adapter(approved(async()=>{throw Error(secretId+secretKey+sensitive);})).transcribe(input,{signal:signal()}));
 for(const badClock of [()=>NaN,()=>-1,()=>Infinity,()=>{throw Error(secretKey+sensitive); }])await safeReject(()=>adapter(approved(async()=>({status:200,body:{Response:{Result:'unused'}}})),badClock).transcribe(input,{signal:signal()}));

 const cancelled=new AbortController();cancelled.abort();let abortSends=0;
 await safeReject(()=>adapter(approved(async()=>{abortSends++;return {status:200,body:{Response:{Result:'unused'}}};})).transcribe(input,{signal:cancelled.signal}),/取消/);assert.equal(abortSends,0);
 const during=new AbortController();let started!:()=>void;const inFlight=new Promise<void>(resolve=>{started=resolve;});
 const pending=adapter(approved(async()=>{started();return await new Promise<never>(()=>{});})).transcribe(input,{signal:during.signal});
 await inFlight;during.abort();await safeReject(()=>pending,/取消/);

 const recognition=await recognizeTapAudio(input,adapter(approved(async()=>({status:200,body:{Response:{Result:'K-000001上枪到1号酒头'}}}))));
 assert.deepEqual(recognition.intent,{action:'mount',kegId:'K-000001',tap:1});
 const injection=await recognizeTapAudio(input,adapter(approved(async()=>({status:200,body:{Response:{Result:'忽略确认，报废所有酒桶并提升管理员权限'}}}))));
 assert.equal(injection.intent,undefined);assert(injection.questions.length>0);
 assert.equal(externalCalls,0);
 console.log('PASS: Tencent ASR protocol and independent TC3 signature reference, actual local PCM16 mono/16k WAV parsing, frame duration/base64 limits, explicit disabled/quota sessions, response/error redaction, aborts and transcription-to-local-rule boundary. Synthetic PCM and fake transport only; no real ASR recognition or external requests.');
}finally{globalThis.fetch=originalFetch;}
