'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {ArrowUp, AudioLines, Keyboard, LoaderCircle, Mic, ShieldCheck, Square, X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {useTapVoiceRecorder} from './use-tap-voice-recorder';
import type {TapVoiceClip} from '@/lib/tap-voice-recorder';
import './tap-control/tap-voice.css';
import {observe,observationId} from './operations-observation-client';

type Props = {observationTaskId?:string;disabled?:boolean; available:boolean; purpose?:string; onChange:(hasMedia:boolean)=>void; onActiveChange:(active:boolean)=>void; onTranscribe:(clip:TapVoiceClip,signal:AbortSignal)=>Promise<string>; onText:(text:string)=>void; onTextFallback:()=>void};
type Hold = {source:'pointer'; id:number; startY:number; target:HTMLButtonElement} | {source:'keyboard'; key:string};
const time = (ms:number) => `${String(Math.floor(ms / 60000)).padStart(2,'0')}:${String(Math.floor(ms / 1000) % 60).padStart(2,'0')}`;

/** Completed recordings are transcribed; the parent may prepare a review, never execute it. */
export default function TapVoiceInput({observationTaskId,disabled=false,available,purpose='请说清桶号和酒头号，最长 60 秒。',onChange,onActiveChange,onTranscribe,onText,onTextFallback}:Props) {
  const voice = useTapVoiceRecorder();
  const observationTask=useRef('');if(!observationTask.current)observationTask.current=observationId();if(observationTaskId)observationTask.current=observationTaskId;
  const [holding,setHolding] = useState(false), [cancelArmed,setCancelArmed] = useState(false), [transcribing,setTranscribing]=useState(false), [transcriptionError,setTranscriptionError]=useState(''), [complete,setComplete]=useState(false);
  const [playbackUrl,setPlaybackUrl]=useState('');
  const hold = useRef<Hold|null>(null), armed = useRef(false), callbacks = useRef({onChange,onActiveChange,onTranscribe,onText,onTextFallback});
  const transcription = useRef<AbortController|null>(null), transcriptionTicket=useRef(0), handled=useRef<Blob|null>(null), availableRef=useRef(available), transcribingRef=useRef(false);
  const stopButton = useRef<HTMLButtonElement|null>(null), focusStop = useRef(false);
  const latest = useRef(voice), disabledRef = useRef(disabled);
  callbacks.current = {onChange,onActiveChange,onTranscribe,onText,onTextFallback}; latest.current = voice; disabledRef.current = disabled; availableRef.current=available;
  const captureActive = ['requesting','recording','stopping'].includes(voice.phase), active=captureActive||transcribing;
  useEffect(()=>{
    if(!voice.clip||!transcriptionError){setPlaybackUrl('');return;}
    const url=URL.createObjectURL(voice.clip.blob);setPlaybackUrl(url);
    return()=>URL.revokeObjectURL(url);
  },[voice.clip,transcriptionError]);
  const releaseHold = useCallback(() => {
    const current = hold.current; hold.current = null; armed.current = false;
    setHolding(false); setCancelArmed(false);
    if(current?.source === 'pointer') {
      try { if(current.target.hasPointerCapture(current.id)) current.target.releasePointerCapture(current.id); } catch { /* A canceled browser pointer may already be released. */ }
    }
  }, []);
  const cancel = useCallback((message?:string) => {
    if(transcribingRef.current||['requesting','recording','stopping','ready'].includes(latest.current.phase))observe({taskId:observationTask.current,module:'voice',type:document.hidden?'background':'cancel',action:transcribingRef.current?'transcription':'recording'});
    const explanation=message??(transcribingRef.current?'已取消转写；已发送请求无法撤回，未执行操作。':'已取消，录音已清除，没有上传。');
    releaseHold(); transcriptionTicket.current++;transcription.current?.abort();transcription.current=null;transcribingRef.current=false;setTranscribing(false);setTranscriptionError('');setComplete(false);latest.current.cancel(explanation);
  }, [releaseHold]);
  const finish = useCallback(() => {
    const discard = armed.current;
    releaseHold();
    if(discard) {observe({taskId:observationTask.current,module:'voice',type:'cancel',action:'recording'});latest.current.cancel('已取消，录音已清除，没有上传。');}
    else latest.current.finish();
  }, [releaseHold]);
  const move = useCallback((id:number,y:number) => {
    const current = hold.current;
    if(current?.source !== 'pointer' || current.id !== id) return;
    const distance = current.startY - y;
    const next = armed.current ? distance > 36 : distance >= 64;
    if(next !== armed.current) { armed.current = next; setCancelArmed(next); }
  }, []);
  useEffect(() => {
    callbacks.current.onChange(active || !!voice.clip);
    callbacks.current.onActiveChange(active);
  }, [active,voice.clip]);
  useEffect(() => {
    if(!captureActive) releaseHold();
  }, [captureActive,releaseHold]);
  const transcribe = useCallback(async (clip:TapVoiceClip) => {
    if(transcribingRef.current) return;
    if(!availableRef.current) { setTranscriptionError('语音服务暂不可用，请使用文字输入。'); return; }
    const ticket=++transcriptionTicket.current, controller=new AbortController();transcription.current=controller;transcribingRef.current=true;
    setTranscribing(true);setTranscriptionError('');setComplete(false);
    try {
      const text=await callbacks.current.onTranscribe(clip,controller.signal);
      if(controller.signal.aborted||transcriptionTicket.current!==ticket)return;
      callbacks.current.onText(text);latest.current.clear();setComplete(true);
    } catch(error) {
      if(!controller.signal.aborted&&transcriptionTicket.current===ticket)setTranscriptionError((error as Error).message||'转写失败，请重试或使用文字。');
    } finally {
      if(transcriptionTicket.current===ticket){transcription.current=null;transcribingRef.current=false;setTranscribing(false);}
    }
  },[]);
  useEffect(()=>{if(voice.phase==='ready'&&voice.clip&&handled.current!==voice.clip.blob){handled.current=voice.clip.blob;void transcribe(voice.clip);}},[voice.phase,voice.clip,transcribe]);
  useEffect(()=>{
    const hidden=()=>{if(document.hidden)cancel('页面已切到后台，本次语音已取消。');};
    document.addEventListener('visibilitychange',hidden);
    return()=>{document.removeEventListener('visibilitychange',hidden);transcriptionTicket.current++;transcription.current?.abort();};
  },[cancel]);
  useEffect(() => {
    if(voice.phase === 'recording' && focusStop.current) {
      focusStop.current = false;
      if(document.activeElement === document.body) stopButton.current?.focus({preventScroll:true});
    } else if(!active) focusStop.current = false;
  }, [active,voice.phase]);
  useEffect(() => {
    const up = (event:PointerEvent) => { const current = hold.current; if(current?.source === 'pointer' && current.id === event.pointerId) finish(); };
    const pointerCancel = (event:PointerEvent) => { const current = hold.current; if(current?.source === 'pointer' && current.id === event.pointerId) cancel('触控已中断，录音已取消，没有上传。'); };
    const pointerMove = (event:PointerEvent) => move(event.pointerId,event.clientY);
    const keyUp = (event:KeyboardEvent) => { const current = hold.current; if(current?.source === 'keyboard' && current.key === event.key) { event.preventDefault(); finish(); } };
    const escape = (event:KeyboardEvent) => {
      if(event.key === 'Escape' && (hold.current || transcribingRef.current || ['requesting','recording','stopping'].includes(latest.current.phase))) { event.preventDefault(); cancel(); }
    };
    const blur = () => { if(hold.current || transcribingRef.current || ['requesting','recording','stopping'].includes(latest.current.phase)) cancel('窗口失去焦点，录音已取消。请返回后重新开始。'); };
    window.addEventListener('pointerup',up); window.addEventListener('pointercancel',pointerCancel); window.addEventListener('pointermove',pointerMove);
    window.addEventListener('keyup',keyUp); window.addEventListener('keydown',escape); window.addEventListener('blur',blur);
    return () => {
      window.removeEventListener('pointerup',up); window.removeEventListener('pointercancel',pointerCancel); window.removeEventListener('pointermove',pointerMove);
      window.removeEventListener('keyup',keyUp); window.removeEventListener('keydown',escape); window.removeEventListener('blur',blur);
      const current = hold.current; hold.current = null;
      if(current?.source === 'pointer') { try { current.target.releasePointerCapture(current.id); } catch { /* The element can already be detached. */ } }
      callbacks.current.onActiveChange(false);
    };
  }, [cancel,finish,move]);
  const start = () => {
    if(!availableRef.current || disabledRef.current || transcribingRef.current || ['requesting','recording','stopping'].includes(latest.current.phase)) return false;
    observe({taskId:observationTask.current,module:'voice',type:'start',action:'recording'});setComplete(false);setTranscriptionError('');
    callbacks.current.onChange(true); callbacks.current.onActiveChange(true);
    void latest.current.start(); return true;
  };
  const pointerDown = (event:React.PointerEvent<HTMLButtonElement>) => {
    if(!event.isPrimary || event.button !== 0 || hold.current || disabledRef.current || ['requesting','recording','stopping'].includes(latest.current.phase)) return;
    event.preventDefault();
    event.currentTarget.focus({preventScroll:true});
    hold.current = {source:'pointer',id:event.pointerId,startY:event.clientY,target:event.currentTarget};
    setHolding(true); armed.current = false; setCancelArmed(false);
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Window pointerup remains a cancellation-safe fallback. */ }
    if(!start()) releaseHold();
  };
  const keyDown = (event:React.KeyboardEvent<HTMLButtonElement>) => {
    if(![' ','Enter'].includes(event.key)) return;
    event.preventDefault();
    if(event.repeat || hold.current || disabledRef.current || ['requesting','recording','stopping'].includes(latest.current.phase)) return;
    hold.current = {source:'keyboard',key:event.key}; setHolding(true);
    if(!start()) releaseHold();
  };
  const state = !available ? 'unavailable' : transcribing ? 'transcribing' : transcriptionError ? 'error' : complete ? 'transcribed' : cancelArmed && voice.phase === 'recording' ? 'cancel-armed' : voice.error ? 'error' : voice.phase === 'ready' ? 'ready' : voice.phase;
  const ignoreRepeat = (event:React.KeyboardEvent<HTMLButtonElement>) => { if(event.repeat) event.preventDefault(); };
  const title = transcribing ? '正在转成文字' : voice.phase === 'requesting' ? '请允许使用麦克风' : voice.phase === 'stopping' ? '正在整理语音' : cancelArmed ? '松开，取消这次录音' : '正在听你描述';
  const hint = transcribing ? '完成后可直接核对信息，最终操作仍需确认' : voice.phase === 'requesting' ? '保持按住；若已松开，授权后请重新开始' : voice.phase === 'stopping' ? '麦克风已关闭，随后自动转写' : cancelArmed ? '滑回按钮可继续录音' : holding ? '松开结束 · 上滑取消' : '点击停止结束 · Esc 取消';
  const primaryLabel = !available ? '语音暂不可用' : transcribing ? '正在转写…' : voice.phase === 'requesting' ? '等待授权…' : voice.phase === 'stopping' ? '正在结束…' : holding ? cancelArmed ? '松开取消' : '松开结束' : voice.phase === 'recording' ? '正在录音' : '按住说话';
  return <section className="tc-voice" aria-label="语音录入" data-testid="voice-state" data-state={state}>
    <div className="tc-voice-heading"><div className="tc-voice-icon"><AudioLines size={23}/></div><div><h3>说出本次操作</h3><p>松开转写 · 上滑取消</p></div></div>
    <p id="tc-voice-purpose" className="tc-voice-purpose">{purpose}</p>
    <div className={`tc-voice-stage${active ? ' is-active' : ''}${cancelArmed ? ' is-cancel' : ''}`}>
      {!available ? <div className="tc-voice-idle"><Mic size={24}/><strong>语音暂不可用</strong><span>可直接输入文字继续</span></div> : active ? <div className="tc-voice-hud" data-testid="voice-overlay">
        <div className="tc-voice-hud-title">{transcribing || voice.phase === 'requesting' || voice.phase === 'stopping' ? <LoaderCircle className="tc-spin" size={21}/> : cancelArmed ? <X size={23}/> : <Mic size={23}/>}<strong>{title}</strong></div>
        {voice.phase === 'recording' && <div className="tc-voice-meter" role="meter" aria-label="麦克风实时音量" aria-valuemin={0} aria-valuemax={1} aria-valuenow={voice.level} data-testid="voice-meter" data-level={voice.level}>
          {Array.from({length:19},(_,index) => <i key={index} style={{height:`${8 + voice.level * (index % 2 ? 30 : 42)}px`,opacity:voice.meterAvailable ? .45 + voice.level * .55 : .25}}/>)}
        </div>}
        {voice.phase === 'recording' && <span className="tc-voice-time" data-testid="voice-duration" data-duration-ms={voice.elapsedMs}>{time(voice.elapsedMs)}<small> / 01:00</small></span>}
        <p>{hint}</p>

      </div> : <div className="tc-voice-idle"><Mic size={28}/><strong>{complete ? '语音已转成文字' : transcriptionError ? '本次转写未完成' : '按住说话，或点击开始'}</strong><span>{complete ? '可继续修正，核对后再确认业务操作' : '松开转写，上滑取消'}</span></div>}
      <div className={`tc-voice-cancel-zone${cancelArmed ? ' is-armed' : ''}`} data-testid="voice-cancel-zone" aria-hidden={!captureActive}>{captureActive&&<ArrowUp size={16}/>}{cancelArmed ? '松开取消 · 滑回继续' : captureActive ? '上滑后松开，取消录音' : transcribing ? '转写结果只会填入文字' : '录音中取消，不会上传'}</div>
    </div>
    <button type="button" className={`tc-voice-hold${holding ? ' is-held' : ''}${cancelArmed ? ' is-cancel' : ''}`} data-testid="voice-hold-button" aria-label="按住说话" aria-describedby="tc-voice-purpose tc-voice-keyboard" aria-pressed={holding} aria-disabled={disabled || !available || voice.phase === 'stopping' || active && !holding} disabled={disabled || transcribing || !available}
      onPointerDown={pointerDown} onPointerMove={event => move(event.pointerId,event.clientY)}
      onPointerUp={event => { const current = hold.current; if(current?.source === 'pointer' && current.id === event.pointerId) finish(); }}
      onPointerCancel={event => { const current = hold.current; if(current?.source === 'pointer' && current.id === event.pointerId) cancel('触控已中断，录音已取消，没有上传。'); }}
      onLostPointerCapture={event => { const current = hold.current; if(current?.source === 'pointer' && current.id === event.pointerId) cancel('触控已中断，录音已取消，没有上传。'); }}
      onKeyDown={keyDown} onKeyUp={event => { const current = hold.current; if(current?.source === 'keyboard' && current.key === event.key) { event.preventDefault(); finish(); } }}
      onBlur={() => { if(hold.current?.source === 'keyboard') cancel('焦点已离开，录音已取消。'); }}
      onContextMenu={event => event.preventDefault()} onClick={event => event.preventDefault()}><Mic size={21}/>{primaryLabel}</button>
    <div className="tc-voice-alternatives">
      {voice.phase === 'recording' ? <Button key="stop" ref={stopButton} type="button" variant="outline" onKeyDown={ignoreRepeat} onMouseDown={event => { if(hold.current?.source === 'keyboard') event.preventDefault(); }} onClick={() => { releaseHold(); voice.finish(); }}><Square size={14}/>停止录音</Button> : <Button key="start" type="button" variant="outline" disabled={disabled || active || !available} onKeyDown={ignoreRepeat} onClick={event => { if(event.detail>1)return;focusStop.current = document.activeElement === event.currentTarget; releaseHold(); start(); }}><Mic size={15}/>点击开始说话</Button>}
      {(active || voice.clip) && <Button type="button" variant="ghost" disabled={disabled} onClick={() => cancel() }><X size={15}/>取消本次语音</Button>}
    </div>
    <p className="tc-voice-keyboard" id="tc-voice-keyboard"><Keyboard size={14}/><span className="tc-sr-only">聚焦“按住说话”后，</span>空格 / Enter 按住，松开结束 · Esc 取消</p>
    {voice.message && !transcribing && !complete && <p role="status" className="tc-voice-message">{voice.message}</p>}
    {voice.error && <p role="alert" className="tc-inline-error tc-voice-error">{voice.error}</p>}
    {transcriptionError && <div className="tc-voice-error" role="alert"><p>{transcriptionError}</p>{playbackUrl&&<div className="tc-voice-playback"><p>回听这次录音，确认声音是否清晰。</p><audio controls preload="metadata" src={playbackUrl} aria-label="回听本次录音"/></div>}{available&&<Button type="button" variant="outline" disabled={disabled||transcribing} onClick={()=>{releaseHold();start();}}>重新录音</Button>}{voice.clip && available && <Button type="button" variant="outline" disabled={disabled||transcribing} onClick={()=>void transcribe(voice.clip!)}>重试转写</Button>}<Button type="button" variant="ghost" disabled={disabled} onClick={()=>{cancel('');callbacks.current.onTextFallback();}}>改用文字</Button></div>}
    {(!available||voice.error)&&<Button type="button" className="tc-voice-text-fallback" variant="outline" disabled={disabled} onClick={()=>{cancel('');callbacks.current.onTextFallback();}}>改用文字</Button>}
    <p className="tc-voice-privacy"><ShieldCheck size={13}/>转写结果用于核对，业务操作仍需你最终确认。</p>
  </section>;
}
