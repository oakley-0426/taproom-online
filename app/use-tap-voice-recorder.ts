'use client';

import {useCallback,useEffect,useRef,useSyncExternalStore} from 'react';
import {createTapVoiceRecorder,TAP_VOICE_INITIAL_SNAPSHOT,type TapVoiceDependencies,type TapVoiceRecorder} from '@/lib/tap-voice-recorder';

export function useTapVoiceRecorder(dependencies?:Partial<TapVoiceDependencies>){
 const recorderRef=useRef<TapVoiceRecorder|null>(null),mounted=useRef(false);
 if(!recorderRef.current)recorderRef.current=createTapVoiceRecorder(dependencies);
 const recorder=recorderRef.current;
 const snapshot=useSyncExternalStore(recorder.subscribe,recorder.getSnapshot,()=>TAP_VOICE_INITIAL_SNAPSHOT);
 useEffect(()=>{
  mounted.current=true;
  const hidden=()=>{if(document.hidden)recorder.cancel('页面已切到后台，本地录音已取消并清除。');};
  const leaving=()=>recorder.cancel('已离开页面，本地录音已取消并清除。');
  document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',leaving);
  return()=>{
   mounted.current=false;document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',leaving);
   // cancel is reusable during React Strict Mode's setup/cleanup/setup cycle.
   // A stale hook start callback is separately blocked by mounted.current.
   recorder.clear();
  };
 },[recorder]);
 const start=useCallback(async()=>{if(mounted.current)await recorder.start();},[recorder]);
 return {...snapshot,start,finish:recorder.finish,cancel:recorder.cancel,clear:recorder.clear};
}
