import {createBrowserPcmCapture,encodeTapVoiceWav,type TapPcmCapture,type TapPcmSink} from './tap-voice-pcm';
export type TapVoicePhase='idle'|'requesting'|'recording'|'stopping'|'ready'|'error';
export type TapVoiceClip={blob:Blob;mimeType:string;durationMs:number};
export type TapVoiceSnapshot={phase:TapVoicePhase;elapsedMs:number;level:number;meterAvailable:boolean;clip:TapVoiceClip|null;error:string;message:string};
export const TAP_VOICE_INITIAL_SNAPSHOT:TapVoiceSnapshot=Object.freeze({phase:'idle',elapsedMs:0,level:0,meterAvailable:false,clip:null,error:'',message:''});
export const TAP_VOICE_LIMITS=Object.freeze({minMs:800,maxMs:60000,maxBytes:1_920_044,permissionWaitMs:20000,stopWaitMs:5000});
export type TapVoiceDependencies={
 getUserMedia:(constraints:MediaStreamConstraints)=>Promise<MediaStream>;
 createAudioContext:()=>AudioContext|null;
 createPcmCapture:(context:AudioContext,stream:MediaStream,sink:TapPcmSink)=>Promise<TapPcmCapture>;
 now:()=>number;setTimeout:(callback:()=>void,delay:number)=>unknown;clearTimeout:(handle:unknown)=>void;
};
export type TapVoiceRecorder={getSnapshot:()=>TapVoiceSnapshot;subscribe:(listener:()=>void)=>()=>void;start:()=>Promise<void>;finish:()=>void;cancel:(message?:string)=>void;clear:()=>void;dispose:()=>void};
function browserDependencies():TapVoiceDependencies{return {
 getUserMedia:async constraints=>{if(typeof navigator==='undefined'||!navigator.mediaDevices?.getUserMedia)throw Object.assign(Error(),{name:'NotSupportedError'});return navigator.mediaDevices.getUserMedia(constraints);},
 // Capture at the device's preferred rate; the WAV encoder resamples to 16 kHz.
 createAudioContext:()=>{const constructors=globalThis as typeof globalThis&{webkitAudioContext?:typeof AudioContext};const Constructor=constructors.AudioContext||constructors.webkitAudioContext;return Constructor?new Constructor():null;},
 createPcmCapture:createBrowserPcmCapture,now:()=>typeof performance==='undefined'?Date.now():performance.now(),
 setTimeout:(callback,delay)=>globalThis.setTimeout(callback,delay),clearTimeout:handle=>globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};}
type Attempt={token:number;stream:MediaStream|null;capture:TapPcmCapture|null;context:AudioContext|null;startedAt:number|null;durationMs:number;chunks:Float32Array[];samples:number;closed:boolean;finishing:boolean;timers:Set<unknown>;trackCleanups:(()=>void)[];resolveStart:(()=>void)|null};
const stopTracks=(stream:MediaStream|null)=>{if(stream)for(const track of stream.getTracks())try{track.stop();}catch{}};
/** Capture is local. Only a completed, uncancelled WAV can be offered to the UI. */
export function createTapVoiceRecorder(overrides:Partial<TapVoiceDependencies>={}):TapVoiceRecorder{
 const deps={...browserDependencies(),...overrides};let snapshot:TapVoiceSnapshot=TAP_VOICE_INITIAL_SNAPSHOT,current:Attempt|null=null,generation=0,disposed=false;const listeners=new Set<()=>void>();
 const publish=(patch:Partial<TapVoiceSnapshot>)=>{if(!Object.entries(patch).some(([key,value])=>snapshot[key as keyof TapVoiceSnapshot]!==value))return;snapshot={...snapshot,...patch};for(const listener of listeners)try{listener();}catch{}};
 const active=(attempt:Attempt)=>!disposed&&current===attempt&&generation===attempt.token&&!attempt.closed;
 const timer=(attempt:Attempt,callback:()=>void,delay:number)=>{const handle=deps.setTimeout(()=>{attempt.timers.delete(handle);if(active(attempt))callback();},delay);attempt.timers.add(handle);return handle;};
 const clearTimers=(attempt:Attempt)=>{for(const handle of attempt.timers)deps.clearTimeout(handle);attempt.timers.clear();};
 const releaseMic=(attempt:Attempt)=>{for(const cleanup of attempt.trackCleanups.splice(0))try{cleanup();}catch{}stopTracks(attempt.stream);attempt.stream=null;};
 const release=(attempt:Attempt)=>{clearTimers(attempt);releaseMic(attempt);try{attempt.capture?.cancel();}catch{}attempt.capture=null;const context=attempt.context;attempt.context=null;if(context)try{void context.close().catch(()=>{});}catch{}};
 const abandon=(attempt:Attempt)=>{attempt.closed=true;generation++;if(current===attempt)current=null;release(attempt);attempt.chunks=[];attempt.samples=0;attempt.resolveStart?.();attempt.resolveStart=null;};
 const fail=(attempt:Attempt,message:string)=>{if(!active(attempt))return;abandon(attempt);publish({phase:'error',elapsedMs:0,level:0,meterAvailable:false,clip:null,error:message,message:''});};
 const cancel=(message='已取消，没有上传本次录音。')=>{if(current)abandon(current);else generation++;publish({phase:'idle',elapsedMs:0,level:0,meterAvailable:false,clip:null,error:'',message});};
 const elapsed=(attempt:Attempt)=>attempt.startedAt===null?0:Math.max(0,Math.min(TAP_VOICE_LIMITS.maxMs,deps.now()-attempt.startedAt));
 const stop=(timeout=false)=>{
  const attempt=current;if(!attempt||!active(attempt)||attempt.finishing)return;
  if(snapshot.phase==='requesting'){cancel('已松开，未开始录音；授权后请再次按住。');return;}
  if(snapshot.phase!=='recording')return;
  attempt.finishing=true;attempt.durationMs=elapsed(attempt);clearTimers(attempt);
  publish({phase:'stopping',elapsedMs:attempt.durationMs,level:0,meterAvailable:false,error:'',message:timeout?'已达 60 秒上限，正在转写…':'正在转写…'});
  if(!active(attempt))return;
  // Release the microphone immediately, before waiting for queued PCM frames.
  releaseMic(attempt);
  timer(attempt,()=>fail(attempt,'录音整理超时，请重试或使用文字。'),TAP_VOICE_LIMITS.stopWaitMs);
  let completion:Promise<void>;try{completion=attempt.capture?.stop()||Promise.reject(Error());}catch{fail(attempt,'录音无法结束，请重试或使用文字。');return;}
  void completion.then(()=>{
   if(!active(attempt))return;
   if(attempt.durationMs<TAP_VOICE_LIMITS.minMs){fail(attempt,'录音太短，请至少按住 0.8 秒后松开。');return;}
   if(attempt.samples>0&&!attempt.chunks.some(chunk=>chunk.some(sample=>sample!==0))){fail(attempt,'未采集到声音，请检查麦克风并重新录音；没有上传本次录音。');return;}
   try{
    const result=encodeTapVoiceWav(attempt.chunks,attempt.context!.sampleRate);
    if(result.blob.size>TAP_VOICE_LIMITS.maxBytes)throw Error();
    const clip={...result,mimeType:'audio/wav'};attempt.closed=true;current=null;release(attempt);attempt.chunks=[];
    publish({phase:'ready',clip,elapsedMs:clip.durationMs,level:0,meterAvailable:false,error:'',message:timeout?'已达 60 秒上限，请核对转写文字。':''});
   }catch{fail(attempt,'未取得有效录音，请重试或使用文字。');}
  },()=>fail(attempt,'录音无法整理，请重试或使用文字。'));
 };
 const permissionMessage=(error:unknown)=>{const name=(error as {name?:string})?.name;if(name==='NotAllowedError'||name==='SecurityError')return '麦克风权限未获允许。请检查浏览器授权后重试，或使用文字。';if(name==='NotSupportedError')return '当前浏览器或连接不支持录音，请使用安全连接或文字输入。';if(name==='NotFoundError'||name==='NotReadableError')return '麦克风不存在或被占用，请检查后重试。';return '麦克风无法使用，请重试或使用文字。';};
 const start=async()=>{
  if(disposed||current)return;
  const attempt:Attempt={token:++generation,stream:null,capture:null,context:null,startedAt:null,durationMs:0,chunks:[],samples:0,closed:false,finishing:false,timers:new Set(),trackCleanups:[],resolveStart:null};current=attempt;
  publish({phase:'requesting',clip:null,elapsedMs:0,level:0,meterAvailable:false,error:'',message:'等待麦克风授权；松开后不会自动开始。'});if(!active(attempt))return;
  // WebKit requires context creation/resume in the original user gesture.
  try{
   attempt.context=deps.createAudioContext();if(!attempt.context)throw Object.assign(Error(),{name:'NotSupportedError'});
   const context=attempt.context;
   if(typeof context.addEventListener==='function'){
    const interrupted=()=>{if(active(attempt)&&!attempt.finishing&&snapshot.phase==='recording'&&context.state!=='running')fail(attempt,'录音已中断，请重新录音或使用文字。');};
    context.addEventListener('statechange',interrupted);attempt.trackCleanups.push(()=>context.removeEventListener('statechange',interrupted));
   }
   if(context.state==='suspended')void context.resume().catch(()=>{});
  }catch(error){fail(attempt,permissionMessage(error));return;}
  await new Promise<void>(resolve=>{
   attempt.resolveStart=resolve;timer(attempt,()=>fail(attempt,attempt.stream?'音频采集启动超时，请重试或使用文字。':'等待麦克风授权超时；稍后授权也不会自动录音。'),TAP_VOICE_LIMITS.permissionWaitMs);
   let request:Promise<MediaStream>;try{request=deps.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false});}catch(error){fail(attempt,permissionMessage(error));return;}
   void request.then(async stream=>{
    if(!active(attempt)){stopTracks(stream);return;}attempt.stream=stream;
    try{
     const tracks=stream.getAudioTracks();if(!tracks.length||tracks.some(track=>track.readyState==='ended'||track.muted))throw Error();
     for(const track of tracks)for(const type of ['ended','mute'] as const){const interrupted=()=>fail(attempt,'麦克风已中断，请重新录音或使用文字。');track.addEventListener(type,interrupted);attempt.trackCleanups.push(()=>track.removeEventListener(type,interrupted));}
     const capture=await deps.createPcmCapture(attempt.context!,stream,samples=>{
      if(!active(attempt)||!samples.length)return;
      if(!samples.every(Number.isFinite)){fail(attempt,'音频采集异常，请重新录音。');return;}
      const remaining=Math.floor(attempt.context!.sampleRate*TAP_VOICE_LIMITS.maxMs/1000)-attempt.samples;
      if(remaining<=0)return;const copy=samples.slice(0,remaining);attempt.chunks.push(copy);attempt.samples+=copy.length;
      if(!attempt.finishing)publish({level:Math.min(1,Math.sqrt(copy.reduce((sum,value)=>sum+value*value,0)/copy.length)),meterAvailable:true});
     });
     if(!active(attempt)){capture.cancel();return;}attempt.capture=capture;
     if(attempt.context!.state!=='running')throw Error();
     clearTimers(attempt);attempt.startedAt=deps.now();publish({phase:'recording',elapsedMs:0,error:'',message:''});
     if(!active(attempt))return;
     const tick=()=>{publish({elapsedMs:elapsed(attempt)});if(active(attempt)&&!attempt.finishing)timer(attempt,tick,100);};timer(attempt,tick,100);timer(attempt,()=>stop(true),TAP_VOICE_LIMITS.maxMs);
     resolve();attempt.resolveStart=null;
    }catch(error){if(active(attempt))fail(attempt,permissionMessage(error));}
   },error=>{if(active(attempt))fail(attempt,permissionMessage(error));});
  });
 };
 return {getSnapshot:()=>snapshot,subscribe:listener=>{listeners.add(listener);return()=>{listeners.delete(listener);};},start,finish:()=>stop(),cancel,clear:()=>cancel(''),dispose:()=>{disposed=true;cancel('');listeners.clear();}};
}
