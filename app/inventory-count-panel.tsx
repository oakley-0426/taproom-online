'use client';

import {useEffect, useId, useRef, useState, type FormEvent} from 'react';
import {ScanLine} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import type {Count, Store} from '@/lib/domain';
import type {Permission} from '@/lib/permissions';
import {countLocation, countObservationRequest, inventoryCountReview, measuredMl, normalizeCountKegCode} from '@/lib/inventory-count-review';
import './inventory-count-panel.css';

type Props = {
  s: Store;
  busy: boolean;
  act: (type: string, p?: any) => Promise<any>;
  allowed: (p: Permission) => boolean;
  onOpenKeg: (id: string) => void;
};
type Feedback = {ok: boolean; text: string} | null;
const time = (value: string) => new Date(value).toLocaleString('zh-CN', {timeZone: 'Asia/Shanghai', hour12: false});

export default function InventoryCountPanel({s, busy, act, allowed, onOpenKeg}: Props) {
  const active = s.counts.find(count => !count.end);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [working, setWorking] = useState(false);
  const commandLock = useRef(false);
  async function run(type: string, p?: any) {
    if (busy || commandLock.current) return null;
    commandLock.current = true;
    setWorking(true);
    setFeedback(null);
    try {
      const result = await act(type, p);
      setFeedback(result ? {ok: true, text: result.message || '盘点记录已保存。'} : {ok: false, text: '本次操作未能确认保存，请查看页面错误提示后重试。'});
      return result;
    } catch (error) {
      setFeedback({ok: false, text: error instanceof Error ? error.message : '保存失败，请稍后重试。'});
      return null;
    } finally {
      commandLock.current = false;
      setWorking(false);
    }
  }
  return <section className="count-panel inventory-count-panel" aria-label="实物盘点与差异核查">
    <p className="count-boundary">盘点只记录账实差异，不会自动调整库存或酒头绑定。</p>
    {feedback && <div className={feedback.ok ? 'notice' : 'error-box'} role={feedback.ok ? 'status' : 'alert'}>{feedback.text}</div>}
    {active ? <ActiveCount key={active.id} count={active} s={s} busy={busy || working} act={act} allowed={allowed} onOpenKeg={onOpenKeg} onFinish={() => run('countEnd', {countId: active.id})}/> : <div className="welcome">
      <div><h2>逐桶核对实物与账面</h2><p>先核对冷库，再逐个核对 20 个酒头。每桶都需明确确认实物位置。</p></div>
      <Button disabled={busy || working || !allowed('count.participate')} onClick={() => run('countStart')}>开始本次盘点</Button>
    </div>}
    {!active && !allowed('count.participate') && <p className="muted">当前账号可查看盘点记录，开始盘点需获得“参与盘点”权限。</p>}
    {[...s.counts].filter(count => count.end).reverse().map(count => <details key={count.id} className="history-item count-history">
      <summary>{time(count.end!)} · {count.actor} · 查看逐桶差异</summary>
      <p className="muted">开始 {time(count.start)} · 完成 {time(count.end!)}</p>
      <CountReview s={s} count={count} onOpenKeg={onOpenKeg}/>
      <details className="count-saved-summary"><summary>原保存摘要</summary><p>{count.summary}</p><p className="muted">逐桶对比使用开始时账面；原保存摘要沿用当时服务端口径，期间变动请结合记录核查。</p></details>
    </details>)}
  </section>;
}

function ActiveCount({count, s, busy, act, allowed, onOpenKeg, onFinish}: Props & {count: Count; onFinish: () => Promise<any>}) {
  const [confirmFinish, setConfirmFinish] = useState(false);
  const review = inventoryCountReview(s, count);
  return <>
    <div className="row count-session-heading"><div><h2>本次已核对 {count.seen.length} / 开始时账面 {count.expected.length} 桶</h2><p className="muted">{time(count.start)} 开始 · {count.actor}</p></div>
      <Button variant="outline" disabled={busy || !allowed('count.end')} onClick={() => setConfirmFinish(true)}>完成盘点并核查差异</Button>
    </div>
    {!allowed('count.end') && <p className="muted">结束盘点需获得“结束盘点”权限；已核对记录会保留。</p>}
    {confirmFinish && <div className="count-finish-review" role="region" aria-label="结束盘点前核查">
      <h3>确认保存本次盘点</h3>
      <p>未核对 {review.missing} 桶 · 位置不符 {review.mismatch} 桶 · 新增实见 {review.extra} 桶 · 期间 {review.changedKegs} 桶有变动。</p>
      <p>保存后结束本次盘点，差异仍需人工核查，不会自动更改库存。</p>
      <div className="row"><Button disabled={busy || !allowed('count.end')} onClick={async () => {if (await onFinish()) setConfirmFinish(false);}}>确认结束并保存差异</Button><Button variant="outline" disabled={busy} onClick={() => setConfirmFinish(false)}>继续核对</Button></div>
    </div>}
    {review.receipts.length>0 && <p className="info-box">盘点期间登记收货 {review.receipts.length} 桶，其中 {review.receipts.filter(id=>!count.seen.some(row=>row.id===id)).length} 桶还未扫码。新收货不在开始清单内，请另行核对。</p>}
    {allowed('count.participate') ? <CountObservationForm key={count.id} s={s} count={count} busy={busy} act={act}/> : <p className="info-box">当前账号可查看本次盘点，记录实物核对需获得“参与盘点”权限。</p>}
    <CountReview s={s} count={count} onOpenKeg={onOpenKeg}/>
  </>;
}

function CountObservationForm({count, s, busy, act}: {count: Count; s: Store; busy: boolean; act: Props['act']}) {
  const [remaining, setRemaining] = useState('');
  const [code, setCode] = useState(''), [location, setLocation] = useState(''), [confirmed, setConfirmed] = useState(false);
  const [camera, setCamera] = useState(false), [cameraError, setCameraError] = useState(''), [feedback, setFeedback] = useState<Feedback>(null), [saving, setSaving] = useState(false);
  const lock = useRef(false), video = useRef<HTMLVideoElement>(null), codeInput = useRef<HTMLInputElement>(null);
  const inputId = useId();
  let kegId='';
  if(code.trim()) {
    try {kegId=normalizeCountKegCode(code,window.location.origin);} catch { /* Do not warn while typing a partial code. */ }
  }
  const keg=s.kegs.find(row=>row.id===kegId);
  const last=count.seen.find(row=>row.id===kegId)?.measurement;
  function changeCode(value: string) {setCode(value); setLocation(''); setRemaining(''); setConfirmed(false); setCameraError('');}
  useEffect(() => {
    if (!camera) return;
    let stream: MediaStream | undefined, stopped = false, frame = 0;
    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Error('当前页面无法使用相机，请在 HTTPS 页面扫码或手动输入桶号。');
        const jsQR = (await import('jsqr')).default;
        if (stopped) return;
        stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'environment'}});
        if (stopped) {stream.getTracks().forEach(track => track.stop()); return;}
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const canvas = document.createElement('canvas'), context = canvas.getContext('2d', {willReadFrequently: true});
        if (!context) throw Error('无法读取相机画面，请手动输入桶号。');
        function scan() {
          if (stopped) return;
          if (video.current?.readyState === 4) {
            canvas.width = video.current.videoWidth; canvas.height = video.current.videoHeight;
            context!.drawImage(video.current, 0, 0);
            const pixels = context!.getImageData(0, 0, canvas.width, canvas.height);
            const qr = jsQR(pixels.data, pixels.width, pixels.height);
            if (qr) {
              try {changeCode(normalizeCountKegCode(qr.data, window.location.origin)); setCamera(false); return;}
              catch (error) {setCameraError((error as Error).message);}
            }
          }
          frame = requestAnimationFrame(scan);
        }
        scan();
      } catch (error) {
        if (!stopped) {setCameraError(error instanceof Error && !navigator.mediaDevices?.getUserMedia ? error.message : '无法打开相机，请检查相机权限或手动输入桶号。'); setCamera(false);}
      }
    }
    void start();
    return () => {stopped = true; cancelAnimationFrame(frame); stream?.getTracks().forEach(track => track.stop());};
  }, [camera]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || lock.current) return;
    setFeedback(null);
    try {
      const observation = countObservationRequest({code, location, confirmed}, window.location.origin);
      const ml=measuredMl(remaining.trim(),keg?.liters??0);
      lock.current = true; setSaving(true); setCamera(false);
      const result = await act('countScan', {countId: count.id, ...observation, ...(ml===undefined?{}:{remaining:ml/1000})});
      if (!result) {setFeedback({ok: false, text: '本桶核对未能确认保存，输入已保留，请查看页面错误后重试。'}); return;}
      changeCode('');
      setFeedback({ok: true, text: `${observation.kegId} 已记录 · 实见${countLocation(observation.tap ? Number(observation.tap) : null)}。${result.message || ''} 请扫描下一桶并重新确认位置。`});
      requestAnimationFrame(() => codeInput.current?.focus());
    } catch (error) {setFeedback({ok: false, text: error instanceof Error ? error.message : '保存失败，输入已保留，请稍后重试。'});}
    finally {lock.current = false; setSaving(false);}
  }
  return <form className="form-stack count-observation-form" onSubmit={submit}>
    <div className={'count-current-area ' + (location ? 'is-selected' : '')} aria-live="polite"><span>本桶实物位置</span><strong>{location ? countLocation(location === 'cold' ? null : Number(location)) : '尚未选择'}</strong><small>每桶单独确认，成功后清空；不会沿用上一桶位置。</small></div>
    {feedback && <div className={feedback.ok ? 'notice' : 'error-box'} role={feedback.ok ? 'status' : 'alert'}>{feedback.text}</div>}
    <fieldset disabled={busy || saving}>
      <label htmlFor={inputId + '-code'}>扫描或输入本桶桶号</label>
      <div className="row count-code-entry"><Input ref={codeInput} id={inputId + '-code'} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="K-000001" value={code} onChange={event => changeCode(event.target.value)}/><Button type="button" variant="outline" onClick={() => {setCameraError(''); setCamera(value => !value);}}><ScanLine size={17}/>{camera ? '关闭相机' : '相机扫码'}</Button></div>
      {camera && <video ref={video} playsInline muted className="scan-video" aria-label="盘点扫码相机"/>}
      {cameraError && <p className="error-text" role="alert">{cameraError}</p>}
      <label htmlFor={inputId + '-location'}>本桶实物所在位置<select id={inputId + '-location'} value={location} onChange={event => {setLocation(event.target.value); setConfirmed(false);}}><option value="">请重新选择本桶位置</option><option value="cold">冷库</option>{Array.from({length: 20}, (_, index) => <option key={index} value={index + 1}>{index + 1}号酒头</option>)}</select></label>
      {keg && (keg.status==='active'||keg.status==='partial') && <label htmlFor={inputId+'-remaining'}>
        实测余量（升，选填，最多 {keg.liters} L）
        <Input id={inputId+'-remaining'} inputMode="decimal" autoComplete="off" value={remaining} placeholder="未测请留空，空桶填 0"
          onChange={e=>{setRemaining(e.target.value);setConfirmed(false);}}/>
        <small className="muted">{last ? '上次实测 '+last.ml/1000+' L，留空保留原测量时间与读数。' : '只记录盘点时的余量，不会自动售罄或下枪。'}</small>
      </label>}
      <label className="checkline"><input type="checkbox" checked={confirmed} disabled={!code.trim() || !location} onChange={event => setConfirmed(event.target.checked)}/>已核对当前桶号与“{location ? countLocation(location === 'cold' ? null : Number(location)) : '尚未选择的位置'}”实物一致</label>
      <Button disabled={!code.trim() || !location || !confirmed || busy || saving}>{saving ? '正在保存本桶核对…' : '记录本桶实物核对'}</Button>
    </fieldset>
  </form>;
}

type ReviewFilter = 'all' | 'missing' | 'mismatch' | 'extra' | 'changed';
const reviewLabels = {matched: '已核对一致', missing: '尚未核对', mismatch: '位置不符', extra: '新增实见'};
function CountReview({s, count, onOpenKeg}: {s: Store; count: Count; onOpenKeg: Props['onOpenKeg']}) {
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const review = inventoryCountReview(s, count);
  const filters: {id: ReviewFilter; label: string; total: number}[] = [
    {id: 'all', label: '全部', total: review.rows.length}, {id: 'missing', label: '未核对', total: review.missing},
    {id: 'mismatch', label: '位置不符', total: review.mismatch}, {id: 'extra', label: '新增实见', total: review.extra},
    {id: 'changed', label: '期间变动', total: review.changedKegs},
  ];
  const rows = review.rows.filter(row => filter === 'all' || (filter === 'changed' ? row.changes.length > 0 : row.kind === filter));
  const outsideChanges = review.changes.filter(event => !review.rows.some(row => row.id === event.kegId));
  return <div className="count-review">
    <p className="muted">账面以本次开始时快照为准，实见为本次最后记录的位置。期间业务变动另列，不据此自动改账。</p>
    <div className="filterbar count-review-filters" aria-label="筛选盘点差异">{filters.map(item => <button type="button" aria-pressed={filter === item.id} className={filter === item.id ? 'active' : ''} key={item.id} onClick={() => setFilter(item.id)}>{item.label} {item.total}</button>)}</div>
    <div className="count-review-list">{rows.map(row => <article className={'count-review-row count-review-' + row.kind} key={row.id}>
      <div className="row"><button className="count-keg-link" type="button" onClick={() => onOpenKeg(row.id)}><strong>{row.id}</strong><span>{row.beerName}</span><small>查看酒桶详情</small></button><span className={'pill ' + (row.kind === 'matched' ? 'green' : 'amber')}>{reviewLabels[row.kind]}</span>{row.changes.length > 0 && <span className="pill neutral">期间变动 {row.changes.length} 条</span>}</div>
      <p className="count-location-comparison"><span>账面：{row.expectedTap === undefined ? '开始时不在清单' : countLocation(row.expectedTap)}</span><span aria-hidden="true">→</span><strong>实见：{row.observedAt ? countLocation(row.observedTap) : '未核对'}</strong></p>
      {row.observedAt && <small className="muted">最近核对 {time(row.observedAt)}</small>}
      {row.measurement && <p>实测余量 {row.measurement.ml/1000} L（{time(row.measurement.at)}）</p>}
      {!!row.changes.length && <details className="count-row-changes"><summary>核查期间业务变动</summary>{row.changes.map(event => <p key={event.id}>{time(event.recordedAt)} · {event.summary} · {event.actor}</p>)}</details>}
    </article>)}{!rows.length && !(filter === 'changed' && outsideChanges.length) && <p className="empty-state">此分类没有记录。</p>}</div>
    {filter === 'changed' && outsideChanges.length > 0 && <div className="count-outside-changes"><h3>清单外的期间变动</h3>{outsideChanges.map(event => <p key={event.id}><button type="button" className="count-keg-link" onClick={() => onOpenKeg(event.kegId!)}>{event.kegId}</button> · {time(event.recordedAt)} · {event.summary}</p>)}</div>}
  </div>;
}
