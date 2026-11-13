/** Browser microphone samples become a canonical PCM16 mono 16kHz WAV. */
export const TAP_PCM_RATE=16_000;
export type TapPcmCapture={stop:()=>Promise<void>;cancel:()=>void};
export type TapPcmSink=(samples:Float32Array)=>void;

export function encodeTapVoiceWav(chunks:readonly Float32Array[],sourceRate:number,maxMs=60_000):{blob:Blob;durationMs:number}{
 if(!Number.isFinite(sourceRate)||sourceRate<8_000||sourceRate>192_000||!Number.isFinite(maxMs)||maxMs<=0||maxMs>60_000)throw Error('Invalid PCM sample rate');
 const total=chunks.reduce((count,chunk)=>count+chunk.length,0),limit=Math.floor(sourceRate*maxMs/1000);
 if(!total||total>limit)throw Error('Invalid PCM sample count');
 const source=new Float32Array(total);let offset=0;
 for(const chunk of chunks){if(!chunk.every(Number.isFinite))throw Error('Invalid PCM sample');source.set(chunk,offset);offset+=chunk.length;}
 const count=Math.floor(total*TAP_PCM_RATE/sourceRate);if(!count)throw Error('Empty PCM audio');
 const bytes=new Uint8Array(44+count*2),view=new DataView(bytes.buffer);
 const tag=(start:number,value:string)=>{for(let index=0;index<value.length;index++)bytes[start+index]=value.charCodeAt(index);};
 tag(0,'RIFF');view.setUint32(4,bytes.length-8,true);tag(8,'WAVE');tag(12,'fmt ');view.setUint32(16,16,true);
 view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,TAP_PCM_RATE,true);view.setUint32(28,TAP_PCM_RATE*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);tag(36,'data');view.setUint32(40,count*2,true);
 // Area averaging preserves DC and limits aliasing when hardware ignores a
 // requested rate (common on Safari/iPhone at 44.1/48kHz). No codec dependency.
 const ratio=sourceRate/TAP_PCM_RATE;
 for(let index=0;index<count;index++){
  const begin=index*ratio,end=(index+1)*ratio;let sum=0,position=begin;
  while(position<end){const next=Math.min(end,Math.floor(position)+1);sum+=source[Math.min(total-1,Math.floor(position))]*(next-position);position=next;}
  const value=Math.max(-1,Math.min(1,sum/ratio));view.setInt16(44+index*2,Math.round(value*(value<0?32768:32767)),true);
 }
 return {blob:new Blob([bytes],{type:'audio/wav'}),durationMs:count/TAP_PCM_RATE*1000};
}

/** The graph's output is silent: microphone audio never reaches the speakers. */
export async function createBrowserPcmCapture(context:AudioContext,stream:MediaStream,sink:TapPcmSink):Promise<TapPcmCapture>{
 const source=context.createMediaStreamSource(stream),silent=context.createGain();silent.gain.value=0;silent.connect(context.destination);
 let ended=false,processor:AudioWorkletNode|ScriptProcessorNode|null=null,resolveStop:(()=>void)|null=null;
 const disconnect=()=>{try{source.disconnect();}catch{}try{processor?.disconnect();}catch{}try{silent.disconnect();}catch{}};
 const cancel=()=>{ended=true;if(typeof AudioWorkletNode!=='undefined'&&processor instanceof AudioWorkletNode){processor.port.onmessage=null;processor.port.close();}else if(processor&&'onaudioprocess' in processor)processor.onaudioprocess=null;disconnect();resolveStop?.();resolveStop=null;};
 try{
  if(context.audioWorklet&&typeof AudioWorkletNode!=='undefined'){
   try{
    await context.audioWorklet.addModule('/tap-voice-worklet.js');
    const node=new AudioWorkletNode(context,'tap-voice-pcm',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});processor=node;
    node.port.onmessage=event=>{if(ended)return;if(event.data?.type==='samples'&&event.data.samples instanceof Float32Array)sink(event.data.samples);else if(event.data?.type==='done'){ended=true;disconnect();resolveStop?.();resolveStop=null;node.port.onmessage=null;node.port.close();}};
   }catch{processor=null;}
  }
  if(!processor){
   // Compatibility fallback for older WebKit and restrictive worklet policies.
   // ScriptProcessor is deprecated, but keeps PCM capture available without
   // relying on Safari's MediaRecorder container/codec implementation.
   const node=context.createScriptProcessor(2048,1,1);processor=node;
   node.onaudioprocess=event=>{if(ended)return;const input=event.inputBuffer,mono=new Float32Array(input.length);for(let channel=0;channel<input.numberOfChannels;channel++){const data=input.getChannelData(channel);for(let i=0;i<mono.length;i++)mono[i]+=data[i]/input.numberOfChannels;}sink(mono);};
  }
  source.connect(processor);processor.connect(silent);
  return {cancel,stop:()=>{
   if(ended)return Promise.resolve();try{source.disconnect();}catch{}
   if(typeof AudioWorkletNode!=='undefined'&&processor instanceof AudioWorkletNode){const node=processor;return new Promise<void>(resolve=>{resolveStop=resolve;node.port.postMessage({type:'finish'});});}
   cancel();return Promise.resolve();
  }};
 }catch(error){cancel();throw error;}
}
