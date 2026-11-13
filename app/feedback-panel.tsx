'use client';

import {useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type Ref} from 'react';
import {MessageSquare} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {useUnsavedChanges} from './use-unsaved-changes';
import './feedback.css';
import {internalFeedbackTransport,type FeedbackTransport} from './feedback-transport';

type FeedbackStatus = 'pending' | 'processing' | 'retest' | 'resolved';
type Feedback = {
  id: string;
  requestId: string;
  what: string;
  actual: string;
  page: string;
  appVersion: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  status: FeedbackStatus;
  hasScreenshot: boolean;
  awaitingAssignment: boolean;
  handlerCount: number;
  isMine: boolean;
  canHandle: boolean;
  canRetest: boolean;
  canDispatch: boolean;
  canAssign?: boolean;
  assignedHandlerIds?: string[];
  source?: {realm:string;page?:string};
  reporterName?: string;
};
type Guidance = {
  matched: boolean;
  ruleId: string | null;
  text: string;
  source: null | {path: string; anchor: string; commit: string; excerpt: string; sha256: string};
};
type Reply = {id: string; kind: 'automatic' | 'human' | 'status'; text: string; actorName: string; createdAt: string; guidance?: Guidance};
type FeedbackNotification = {id: string; feedbackId: string; requestId: string; kind: string; createdAt: string; readAt: string | null};
type Notifications = {notifications: FeedbackNotification[]; unreadCount: number};
type FeedbackDetail = {feedback: Feedback; replies: Reply[]};
type NotificationEvent = CustomEvent<Notifications & {userId: string; connected: boolean}>;

const statusLabels: Record<FeedbackStatus, string> = {pending: '待确认', processing: '处理中', retest: '待复测', resolved: '已解决'};

const formatTime = (time: string) => new Date(time).toLocaleString('zh-CN', {hour12: false});
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('');
const isAbort = (error: unknown) => error instanceof Error && error.name === 'AbortError';
const fileFingerprint = async (file: File) => {
  if (crypto.subtle) return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())), value => value.toString(16).padStart(2, '0')).join('');
  // LAN HTTP can lack SubtleCrypto. The bounded original bytes still give retries an exact identity.
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('截图读取失败，请重新选择。'));
    reader.readAsDataURL(file);
  });
};

class FeedbackApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** Every component owns its requests. Unmount/account changes abort and reject late responses. */
function useFeedbackRequest(userId:string,transport:FeedbackTransport=internalFeedbackTransport) {
  const requests = useRef(new Set<AbortController>());
  const active = useRef(true);
  const abortAll = useCallback(() => {
    requests.current.forEach(controller => controller.abort());
    requests.current.clear();
  }, []);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; abortAll(); };
  }, [abortAll, userId]);

  const request = useCallback(async <T,>(url: string, init: RequestInit = {}): Promise<T> => {
    const controller = new AbortController();
    requests.current.add(controller);
    const timeout = window.setTimeout(() => controller.abort(), init.method && init.method !== 'GET' ? 15000 : 4000);
    try {
      const headers = new Headers(init.headers);
      headers.set('X-Feedback-User-Id', userId);
      const response = await fetch(transport.url(url), {...init, headers, signal: controller.signal, cache: 'no-store'});
      const data = await response.json();
      if (!active.current || controller.signal.aborted) throw new DOMException('请求已取消', 'AbortError');
      if (data.accountChanged || response.status === 409 && String(data.message).includes('登录账号已变化')) {
        window.dispatchEvent(new Event('taproom:feedback-unavailable'));
        window.dispatchEvent(new Event('taproom:refresh'));
        throw new FeedbackApiError('账号已变化，正在刷新。', 401);
      }
      if (!response.ok) throw new FeedbackApiError(data.message || '请求失败，请重试。', response.status);
      if (data.me?.id !== userId) {
        window.dispatchEvent(new Event('taproom:feedback-unavailable'));
        window.dispatchEvent(new Event('taproom:refresh'));
        throw new FeedbackApiError('账号已变化，正在刷新。', 401);
      }
      return data as T;
    } finally {
      clearTimeout(timeout);
      requests.current.delete(controller);
    }
  }, [userId,transport]);
  return {request, abortAll};
}

/** Runs while the system is in the foreground; this is not a mobile background push service. */
export function FeedbackNotificationEntry({userId, onOpen, passive = false, buttonRef, label = '问题反馈', className = '', testId, expanded,transport=internalFeedbackTransport}: {transport?:FeedbackTransport;userId: string; onOpen: () => void; passive?: boolean; buttonRef?: Ref<HTMLButtonElement>; label?: string; className?: string; testId?: string; expanded?: boolean}) {
  const {request, abortAll} = useFeedbackRequest(userId,transport);
  const connectionDescriptionId = useId();
  const [unread, setUnread] = useState(0);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (passive) {
      const updated = (event: Event) => {
        const data = (event as NotificationEvent).detail;
        if (data.userId === userId) { setUnread(data.unreadCount); setConnected(data.connected); }
      };
      const connection = (event: Event) => {
        const data = (event as CustomEvent<{userId: string; connected: boolean}>).detail;
        if (data.userId === userId) setConnected(data.connected);
      };
      const clear = () => {setUnread(0); setConnected(false);};
      window.addEventListener('taproom:feedback-updated', updated);
      window.addEventListener('taproom:feedback-connection', connection);
      window.addEventListener('taproom:feedback-unavailable', clear);
      window.dispatchEvent(new Event('taproom:feedback-refresh'));
      return () => {
      window.removeEventListener('taproom:feedback-updated', updated);
        window.removeEventListener('taproom:feedback-connection', connection);
        window.removeEventListener('taproom:feedback-unavailable', clear);
      };
    }
    let stopped = false;
    let loading = false;
    let signature = '';
    const poll = async () => {
      if (stopped || loading || document.hidden || !navigator.onLine) return;
      loading = true;
      try {
        const data = await request<Notifications>('/api/feedback/notifications');
        if (stopped) return;
        setUnread(data.unreadCount);
        setConnected(true);
        const next = JSON.stringify(data);
        if (next !== signature) {
          signature = next;
          window.dispatchEvent(new CustomEvent('taproom:feedback-updated', {detail: {...data, userId, connected: true}}));
        }
      } catch (error) {
        if (stopped) return;
        setConnected(false);
        signature = '';
        window.dispatchEvent(new CustomEvent('taproom:feedback-connection', {detail: {userId, connected: false}}));
        if (error instanceof FeedbackApiError && [401, 403].includes(error.status)) {
          setUnread(0);
          window.dispatchEvent(new Event('taproom:feedback-unavailable'));
          window.dispatchEvent(new Event('taproom:refresh'));
        }
      } finally { loading = false; }
    };
    const disconnected = () => {
      signature = '';
      setConnected(false);
      abortAll();
      window.dispatchEvent(new CustomEvent('taproom:feedback-connection', {detail: {userId, connected: false}}));
    };
    const refresh = () => {
      if (document.hidden || !navigator.onLine) disconnected();
      else { signature = ''; void poll(); }
    };
    void poll();
    const interval = window.setInterval(poll, 1000);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', disconnected);
    window.addEventListener('focus', refresh);
    window.addEventListener('taproom:feedback-refresh', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      stopped = true;
      clearInterval(interval);
      abortAll();
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', disconnected);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('taproom:feedback-refresh', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [userId, request, abortAll, passive]);

  const connectionDescription = connected ? '反馈通知已连接，前台每秒检查更新' : '反馈通知连接暂停，恢复连接后补齐';
  return <button type="button" ref={buttonRef} className={`feedback-entry ${className}`} data-testid={testId} onPointerDown={event => event.stopPropagation()} onClick={event => {event.stopPropagation(); onOpen();}} aria-haspopup={expanded === undefined ? undefined : 'dialog'} aria-expanded={expanded} aria-label={`${label}，${unread}条未读`} aria-describedby={connectionDescriptionId} title={`${label} · ${connectionDescription}`}>
    <MessageSquare size={20} strokeWidth={1.75} aria-hidden="true" />
    <span>{label}</span>
    {unread > 0 && <span className="feedback-unread" aria-hidden="true">{unread}</span>}
    <span className="feedback-connection-dot" data-connected={connected} aria-hidden="true" />
    <span id={connectionDescriptionId} className="sr-only">{connectionDescription}</span>
  </button>;
}

export default function FeedbackPanel({workspace = false,userId, initialPage = 'feedback', embedded = false, active = true, resetToken = 0, onBusyChange,transport=internalFeedbackTransport}: {workspace?:boolean;transport?:FeedbackTransport;userId: string; initialPage?: string; embedded?: boolean; active?: boolean; resetToken?: number; onBusyChange?: (busy: boolean) => void}) {
  const {request, abortAll} = useFeedbackRequest(userId,transport);
  const pageLabels=transport.pages;
  const [search,setSearch]=useState(''),[statusFilter,setStatusFilter]=useState(''),[sourceFilter,setSourceFilter]=useState(''),[unassigned,setUnassigned]=useState(false),[listPage,setListPage]=useState(1),[total,setTotal]=useState(0),[shownPage,setShownPage]=useState(1),[listLoading,setListLoading]=useState(false);
  const [support,setSupport]=useState<{isLead:boolean;leadConfigured:boolean;handlers:{id:string;name:string}[]}|null>(null),[assignee,setAssignee]=useState('');
  const [feedbacks, setFeedbacks] = useState<Feedback[]>([]);
  const [detail, setDetail] = useState<FeedbackDetail | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [notifications, setNotifications] = useState<Notifications>({notifications: [], unreadCount: 0});
  const [connected, setConnected] = useState(false);
  const [what, setWhat] = useState('');
  const [actual, setActual] = useState('');
  const [page, setPage] = useState(pageLabels[initialPage] ? initialPage : 'feedback');
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [screenshotPreview, setScreenshotPreview] = useState<{file: File; url: string} | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [text, setText] = useState('');
  const [replyStatus, setReplyStatus] = useState<'processing' | 'retest' | 'resolved'>('processing');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const selectedRef = useRef('');
  const busyRef = useRef(false);
  const pending = useRef<{signature: string; key: string; version?: number} | null>(null);
  const listSequence = useRef(0);
  const detailSequence = useRef(0);
  const alive = useRef(true);
  const activeRef = useRef(active);
  const authorizationEpoch = useRef(0);
  const captureRequest = useRef<AbortController | null>(null);
  const captureSequence = useRef(0);
  activeRef.current = active;
  const panelId = useId();
  useUnsavedChanges(active && !!(what || actual || screenshot || text), active && (busy || capturing), '尚未发送的问题描述或回复');
  const stopCapture = useCallback(() => {
    ++captureSequence.current;
    captureRequest.current?.abort();
    captureRequest.current = null;
    setCapturing(false);
  }, []);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      ++captureSequence.current;
      captureRequest.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (!screenshot) {setScreenshotPreview(null); return;}
    const url = URL.createObjectURL(screenshot);
    setScreenshotPreview({file: screenshot, url});
    return () => URL.revokeObjectURL(url);
  }, [screenshot]);
  useLayoutEffect(() => {
    if (!embedded || active) return;
    stopCapture();
    // Keep only the user's unsent inputs while parked. Reopening must authorize
    // server records again, even if this same account lost its handling scope.
    ++authorizationEpoch.current;
    ++listSequence.current; ++detailSequence.current;
    setFeedbacks([]); setDetail(null);
    setNotifications({notifications: [], unreadCount: 0});
    setConnected(false); setNotice('');
  }, [embedded, active, stopCapture]);
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useEffect(() => {
    if (!embedded) return;
    stopCapture();
    setWhat(''); setActual(''); setText(''); setScreenshot(null); setError(''); setNotice('');
    pending.current = null;
    if (fileInput.current) fileInput.current.value = '';
  }, [embedded, resetToken, stopCapture]);
  useEffect(() => {
    if (embedded && !what && !actual && !screenshot) setPage(pageLabels[initialPage] ? initialPage : 'feedback');
  }, [embedded, initialPage, what, actual, screenshot]);

  const handleError = useCallback((failure: unknown) => {
    if (isAbort(failure) || !alive.current) return;
    if (failure instanceof FeedbackApiError && [401, 403].includes(failure.status)) {
      setDetail(null);
      setFeedbacks([]);
      setNotifications({notifications: [], unreadCount: 0});
    }
    setError(failure instanceof Error ? failure.message : '读取失败，请重试。');
  }, []);

  const loadList = useCallback(async () => {
    if (embedded && !activeRef.current) return;
    const sequence = ++listSequence.current;
    if(workspace)setListLoading(true);
    const query=new URLSearchParams({workspace:'1',search,status:statusFilter,source:sourceFilter,page:String(listPage),unassigned:unassigned?'1':'0'});
    let data:{feedbacks: Feedback[];total?:number;page?:number;support?:typeof support};
    try{data = await request<typeof data>('/api/feedback'+(workspace?'?'+query:''));}finally{if(sequence===listSequence.current)setListLoading(false);}
    if (sequence === listSequence.current && alive.current && (!embedded || activeRef.current)) {
      setFeedbacks(data.feedbacks);
      if(workspace){setSupport(data.support||null);setTotal(data.total||0);setShownPage(data.page||1);}
      if (!workspace && selectedRef.current && !data.feedbacks.some(item => item.id === selectedRef.current)) {
        selectedRef.current = '';
        setSelectedId(''); setDetail(null); setText('');
        ++detailSequence.current;
      }
    }
  }, [request, embedded,workspace,search,statusFilter,sourceFilter,listPage,unassigned]);
  const loadDetail = useCallback(async (id: string) => {
    if (embedded && !activeRef.current) return;
    const sequence = ++detailSequence.current;
    try {
      const data = await request<FeedbackDetail>(`/api/feedback/${encodeURIComponent(id)}`);
      if (sequence === detailSequence.current && selectedRef.current === id && alive.current && (!embedded || activeRef.current)) setDetail(current=>current?.feedback.id===data.feedback.id&&current.feedback.version>data.feedback.version?current:data);
    } catch (failure) {
      if (failure instanceof FeedbackApiError && failure.status === 404) {
        if (sequence === detailSequence.current && selectedRef.current === id && alive.current && (!embedded || activeRef.current)) {
          selectedRef.current = '';
          setSelectedId(''); setDetail(null); setText('');
          setError('这条反馈已不在你的授权范围内。');
        }
        return;
      }
      throw failure;
    }
  }, [request, embedded]);

  useEffect(() => {
    if (!active) return;
    const refresh = () => {
      if (document.hidden || !navigator.onLine || embedded && !activeRef.current) return;
      void loadList().catch(handleError);
      if (selectedRef.current) void loadDetail(selectedRef.current).catch(handleError);
    };
    const updated = (event: Event) => {
      const data = (event as NotificationEvent).detail;
      if (data.userId !== userId || embedded && !activeRef.current) return;
      setNotifications(data);
      setConnected(data.connected);
      refresh();
    };
    const connection = (event: Event) => {
      const data = (event as CustomEvent<{userId: string; connected: boolean}>).detail;
      if (data.userId === userId && (!embedded || activeRef.current)) setConnected(data.connected);
    };
    const clear = () => {
      stopCapture();
      abortAll();
      setFeedbacks([]);
      setDetail(null);
      selectedRef.current = '';
      setSelectedId('');
      ++listSequence.current; ++detailSequence.current;
      setNotifications({notifications: [], unreadCount: 0});
      setWhat(''); setActual(''); setText(''); setScreenshot(null);
      pending.current = null;
      if (fileInput.current) fileInput.current.value = '';
    };
    refresh();
    window.dispatchEvent(new Event('taproom:feedback-refresh'));
    window.addEventListener('taproom:feedback-updated', updated);
    window.addEventListener('taproom:feedback-connection', connection);
    window.addEventListener('taproom:feedback-unavailable', clear);
    const workspaceTimer=workspace?window.setInterval(refresh,5000):null;
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      if(workspaceTimer)clearInterval(workspaceTimer);
      window.removeEventListener('taproom:feedback-updated', updated);
      window.removeEventListener('taproom:feedback-connection', connection);
      window.removeEventListener('taproom:feedback-unavailable', clear);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [userId, loadList, loadDetail, handleError, abortAll, active, embedded, stopCapture,workspace]);

  async function captureScreenshot() {
    if (busyRef.current || captureRequest.current) return;
    const controller = new AbortController();
    captureRequest.current = controller;
    const sequence = ++captureSequence.current;
    setCapturing(true); setError('');
    try {
      const {captureFeedbackViewport} = await import('./feedback-capture');
      if (controller.signal.aborted) return;
      const file = await captureFeedbackViewport({signal: controller.signal});
      if (!alive.current || controller.signal.aborted || sequence !== captureSequence.current) return;
      setScreenshot(file);
      if (fileInput.current) fileInput.current.value = '';
    } catch (failure) {
      if (!alive.current || controller.signal.aborted || sequence !== captureSequence.current) return;
      setError(`截取未完成，已保留问题和原有截图。${failure instanceof Error ? failure.message : '请重试或手动选择图片。'}`);
    } finally {
      if (sequence === captureSequence.current) {
        captureRequest.current = null;
        if (alive.current) setCapturing(false);
      }
    }
  }

  function removeScreenshot() {
    stopCapture();
    setScreenshot(null);
    if (fileInput.current) fileInput.current.value = '';
  }

  async function markRead(ids: string[]) {
    if (!ids.length) return;
    const epoch = authorizationEpoch.current;
    try {
      const data = await request<Notifications>('/api/feedback/notifications', {method: 'PATCH', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ids})});
      if (epoch === authorizationEpoch.current && (!embedded || activeRef.current)) setNotifications(data);
      window.dispatchEvent(new Event('taproom:feedback-refresh'));
    } catch (failure) { handleError(failure); }
  }
  async function selectFeedback(id: string) {
    if (text && selectedRef.current !== id && !window.confirm('切换反馈会放弃尚未发送的回复，继续吗？')) return;
    selectedRef.current = id;
    setSelectedId(id);
    setDetail(null);
    setText('');
    setReplyStatus('processing');setAssignee('');
    setError('');
    void markRead(notifications.notifications.filter(item => item.feedbackId === id && !item.readAt).map(item => item.id));
    try { await loadDetail(id); } catch (failure) { handleError(failure); }
  }

  async function runMutation(signature: string, action: (key: string) => Promise<FeedbackDetail>, after?: () => void, version?: number) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError(''); setNotice('');
    if (pending.current?.signature !== signature) pending.current = {signature, key: newKey(), version};
    const epoch = authorizationEpoch.current;
    try {
      const data = await action(pending.current.key);
      if (!alive.current) return;
      pending.current = null;
      selectedRef.current = data.feedback.id;
      setSelectedId(data.feedback.id);
      if (epoch === authorizationEpoch.current && (!embedded || activeRef.current)) setDetail(current=>current?.feedback.id===data.feedback.id&&current.feedback.version>data.feedback.version?current:data);
      after?.();
      setNotice(`已保存 · 请求编号 ${data.feedback.requestId}`);
      await loadList();
      window.dispatchEvent(new Event('taproom:feedback-refresh'));
    } catch (failure) {
      if (failure instanceof FeedbackApiError && failure.status === 409) {
        pending.current = null;
        if (selectedRef.current) void loadDetail(selectedRef.current).catch(handleError);
      }
      if (failure instanceof FeedbackApiError && failure.status === 404) {
        selectedRef.current = '';
        setSelectedId(''); setDetail(null); setText('');
        ++detailSequence.current;
        void loadList().catch(handleError);
      }
      if (isAbort(failure) && alive.current) setError('未能确认保存结果；请保持内容不变重试，系统会防止重复提交。');
      else handleError(failure);
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function submit() {
    if (busyRef.current || captureRequest.current || !what.trim() || !actual.trim()) return;
    busyRef.current = true;
    setBusy(true);
    const form = new FormData();
    form.set('what', what.trim()); form.set('actual', actual.trim()); form.set('page', page);
    if (screenshot) form.set('screenshot', screenshot);
    // Hashing the optional file prevents a changed screenshot from reusing a previous request key.
    let digest: string;
    try { digest = screenshot ? await fileFingerprint(screenshot) : ''; }
    finally { busyRef.current = false; if (alive.current) setBusy(false); }
    if (!alive.current) return;
    const signature = JSON.stringify({what: what.trim(), actual: actual.trim(), page, digest});
    await runMutation(signature, key => request<FeedbackDetail>('/api/feedback', {method: 'POST', headers: {'Idempotency-Key': key}, body: form}), () => {
      setWhat(''); setActual(''); setScreenshot(null);
      if (fileInput.current) fileInput.current.value = '';
    });
  }

  async function changeFeedback(action: string, status?: FeedbackStatus,handlerUserId?:string|null) {
    if (!detail) return;
    const content = {action, status, text: text.trim(),...(handlerUserId!==undefined?{handlerUserId}:{})};
    const signature = JSON.stringify({id: detail.feedback.id, ...content});
    const version = pending.current?.signature === signature ? pending.current.version ?? detail.feedback.version : detail.feedback.version;
    const payload = {...content, version};
    await runMutation(signature, key => request<FeedbackDetail>(`/api/feedback/${encodeURIComponent(detail.feedback.id)}`, {method: 'PATCH', headers: {'Content-Type': 'application/json', 'Idempotency-Key': key}, body: JSON.stringify(payload)}), () => setText(''), version);
  }

  function changeQueue(change:()=>void){if(text&&!window.confirm('调整列表会离开当前工单，是否放弃尚未发送的回复？'))return;setText('');selectedRef.current='';setSelectedId('');setDetail(null);++detailSequence.current;change();}
  const unreadNotifications = notifications.notifications.filter(item => !item.readAt);
  const feedback = detail?.feedback;
  return <div className="feedback-panel">
    {!workspace&&<section className="feedback-card" aria-labelledby={`${panelId}-create-title`}>
      <h2 id={`${panelId}-create-title`}>提交使用问题</h2>
      <p className="muted">描述刚才的操作和遇到的情况。系统会先给出有依据的自动建议，并保留问题供授权处理人员跟进。</p>
      <form className="feedback-form-grid" onSubmit={event => {event.preventDefault(); void submit().catch(handleError);}}>
        <div className="feedback-field"><label htmlFor={`${panelId}-what`}>你刚才做了什么？</label><textarea id={`${panelId}-what`} disabled={busy} required maxLength={1000} value={what} onChange={event => setWhat(event.target.value)} placeholder="例如：在酒头页面选择一桶酒，准备上枪" /></div>
        <div className="feedback-field"><label htmlFor={`${panelId}-actual`}>哪里不对？</label><textarea id={`${panelId}-actual`} disabled={busy} required maxLength={1000} value={actual} onChange={event => setActual(event.target.value)} placeholder="例如：页面提示无法上枪，我不知道下一步怎么做" /></div>
        <label>问题发生页面<select disabled={busy} value={page} onChange={event => setPage(event.target.value)}>{Object.entries(pageLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        <label className="feedback-upload">截图（可选）<input disabled={busy || capturing} ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" onChange={event => {
          const file = event.target.files?.[0] || null;
          if (file && (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024)) {
            setError('截图仅支持不超过5MiB的PNG、JPEG或WebP图片，原有截图已保留。'); event.target.value = ''; return;
          }
          setScreenshot(file); setError('');
        }} /><small>1张，PNG/JPEG/WebP，不超过5MiB。上传前请裁掉密码、密钥、顾客资料和敏感经营内容；不要上传动画。</small></label>
        <div className="feedback-wide feedback-capture-controls" data-feedback-capture-exclude>
          <div className="feedback-actions"><Button type="button" variant="outline" data-testid="feedback-capture-button" disabled={busy || capturing} onClick={() => void captureScreenshot()}>{capturing ? '正在截取…' : screenshot ? '重新截取页面' : '截取当前页面'}</Button>{screenshot && <button type="button" data-testid="feedback-screenshot-remove" disabled={busy} onClick={removeScreenshot}>移除截图</button>}</div>
          <small className="muted">只截取当前系统页面的可见区域，在本机生成预览。先检查可见敏感内容，点击“提交反馈”后才会上传；也可手动选择图片。</small>
          {capturing && <p role="status">正在本机生成截图预览，收起面板可停止截取。</p>}
        </div>
        {screenshot && screenshotPreview?.file === screenshot && <figure className="feedback-wide feedback-screenshot-preview" data-feedback-capture-exclude data-testid="feedback-screenshot-preview"><img src={screenshotPreview.url} alt="待提交截图预览" /><figcaption>待提交截图 · {(screenshot.size / 1024).toFixed(0)} KiB · 仅保存在本页内存中</figcaption></figure>}
        <div className="feedback-wide feedback-actions"><Button disabled={busy || capturing || !what.trim() || !actual.trim()}>{busy ? '正在保存…' : '提交反馈'}</Button><small className="muted">仅记录所选页面、系统版本、时间与请求编号；请勿粘贴会话或完整业务数据。</small></div>
      </form>
    </section>}
    {error && <p className="error-box" role="alert">{error}</p>}
    {notice && <p className="feedback-notice" role="status">{notice}</p>}
    <section className="feedback-card" aria-labelledby={`${panelId}-progress-title`}>
      <div className="feedback-toolbar"><h2 id={`${panelId}-progress-title`}>{workspace?'软件反馈队列':'我的反馈与授权处理'}</h2><div className="feedback-actions"><span className="feedback-live-state" role="status">{connected ? '更新已连接' : '更新暂停 · 联网后同步'} · 未读 <strong data-testid="feedback-unread-count">{notifications.unreadCount}</strong></span><Button variant="outline" disabled={busy} onClick={() => {void loadList().catch(handleError); if (selectedRef.current) void loadDetail(selectedRef.current).catch(handleError); window.dispatchEvent(new Event('taproom:feedback-refresh'));}}>刷新反馈</Button></div></div>
      <p className="muted">{workspace?(support?.isLead?'负责人可查看全部软件反馈及历史，分派后处理人按当前授权办理。':'这里显示当前分派给你的工单。'):'你只能查看本人的问题，以及明确分派给你处理的问题。'}通知需要系统页面在前台运行并保持联网；恢复联网或返回页面时会补读更新。</p>
      {workspace&&<><div className="feedback-toolbar feedback-filters"><label>搜索工单<input value={search} maxLength={120} placeholder="编号、问题或提交人" onChange={event=>{changeQueue(()=>{setListPage(1);setSearch(event.target.value);});}}/></label><label>状态<select value={statusFilter} onChange={event=>{changeQueue(()=>{setListPage(1);setStatusFilter(event.target.value);});}}><option value="">全部状态</option>{Object.entries(statusLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><label>来源<select value={sourceFilter} onChange={event=>{changeQueue(()=>{setListPage(1);setSourceFilter(event.target.value);});}}><option value="">两端全部</option><option value="store">门店端</option><option value="supplier">供应商端</option></select></label>{support?.isLead&&<label className="feedback-check"><input type="checkbox" checked={unassigned} onChange={event=>{changeQueue(()=>{setListPage(1);setUnassigned(event.target.checked);});}}/>只看未分派</label>}</div>{support&&!support.leadConfigured&&<p role="status" className="feedback-assignment">尚无有效开发人员，工单已保留。</p>}<div className="feedback-toolbar"><span>{listLoading?'正在更新 · ':''}共 {total} 条 · 第 {shownPage} 页</span><div className="feedback-actions"><Button variant="outline" disabled={busy||listLoading||listPage<=1} onClick={()=>changeQueue(()=>setListPage(value=>value-1))}>上一页</Button><Button variant="outline" disabled={busy||listLoading||listPage*30>=total} onClick={()=>changeQueue(()=>setListPage(value=>value+1))}>下一页</Button></div></div></>}

      {!!unreadNotifications.length && <div className="feedback-notifications"><div className="feedback-toolbar"><strong>未读提醒</strong><button onClick={() => void markRead(unreadNotifications.map(item => item.id))}>全部标记已读</button></div><div className="feedback-notification-items">{unreadNotifications.map(item => <button disabled={busy} key={item.id} onClick={() => void selectFeedback(item.feedbackId)}>{item.requestId} · 有更新</button>)}</div></div>}
      <div className="feedback-layout"><div className="feedback-list" aria-label="反馈列表">{feedbacks.map(item => <button disabled={busy} className="feedback-list-item" data-testid={`feedback-item-${item.id}`} aria-current={selectedId === item.id} key={item.id} onClick={() => void selectFeedback(item.id)}><span className="feedback-status" data-status={item.status}>{statusLabels[item.status]}</span><strong>{item.what}</strong><small>{item.requestId}</small><small>{item.source?.realm==='supplier'?'供应商端':'门店端'} · {item.isMine ? '我的反馈' : item.canAssign?'支持工单':'已授权我处理'} · {formatTime(item.updatedAt)}</small>{item.awaitingAssignment && <small>尚未分派处理人</small>}</button>)}{!feedbacks.length && <p className="feedback-empty">暂无可查看的反馈。</p>}</div>
        <div aria-live={active ? "polite" : undefined}>{!feedback ? <p className="feedback-empty">选择一条反馈查看进度与回复。</p> : <article aria-label="反馈详情"><div className="feedback-detail-heading"><h3>反馈详情 · <span data-testid="feedback-request-id">{feedback.requestId}</span></h3><span className="feedback-status" data-status={feedback.status} data-testid="feedback-current-status">{statusLabels[feedback.status]}</span></div><div className="feedback-metadata"><span>页面：{pageLabels[feedback.page] || feedback.page}</span><span>版本：{feedback.appVersion}</span><span>提交：{formatTime(feedback.createdAt)}</span></div><p className="feedback-body-label">做了什么</p><p className="feedback-body">{feedback.what}</p><p className="feedback-body-label">遇到的情况</p><p className="feedback-body">{feedback.actual}</p>{feedback.hasScreenshot && <p style={{marginTop: 16}}><a href={transport.url(`/api/feedback/${encodeURIComponent(feedback.id)}/screenshot`)} target="_blank" rel="noopener noreferrer">查看已提交截图（需要授权）</a></p>}
          {feedback.awaitingAssignment && <div className="feedback-assignment"><p>尚未分派处理人。问题已保存，等待配置并授权实际处理人员；自动建议不会结束问题。</p></div>}
          {workspace&&feedback.canAssign&&<section className="feedback-assignment" aria-label="分派工单"><h3>当前分派</h3><p>{feedback.awaitingAssignment?'未分派':(feedback.assignedHandlerIds||[]).map(id=>support?.handlers.find(item=>item.id===id)?.name||id).join('、')}</p><div className="feedback-actions"><label>处理人<select value={assignee} disabled={busy} onChange={event=>setAssignee(event.target.value)}><option value="">选择当前合法处理人</option>{support?.handlers.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label><Button disabled={busy||!assignee} onClick={()=>void changeFeedback('assign',undefined,assignee)}>分派／转派</Button><Button variant="outline" disabled={busy} onClick={()=>void changeFeedback('claim')}>由我接单</Button><Button variant="outline" disabled={busy||feedback.awaitingAssignment} onClick={()=>void changeFeedback('assign',undefined,null)}>移回未分派</Button></div><small>保留原处理历史；转派后原处理人按当前授权收回访问。已解决工单不会自动重开。</small></section>}
          {feedback.canDispatch && <div className="feedback-actions" style={{marginTop: 16}}><Button variant="outline" disabled={busy} onClick={() => void changeFeedback('dispatch')}>重新通知处理人</Button><small className="muted">处理人员配置变化后，可重新检查并通知当前已授权人员。</small></div>}
          <section className="feedback-thread" aria-label="回复记录"><h3>回复与状态记录</h3>{detail.replies.map(reply => <div className="feedback-reply" data-kind={reply.kind} key={reply.id}><div className="feedback-reply-meta"><span className={reply.kind === 'automatic' ? 'feedback-auto-label' : ''}>{reply.kind === 'automatic' ? '自动建议 · 尚未结案' : reply.kind === 'status' ? '状态记录' : reply.actorName || '处理人员'}</span><time dateTime={reply.createdAt}>{formatTime(reply.createdAt)}</time></div><p className="feedback-body">{reply.text}</p>{reply.kind === 'automatic' && <p className="muted" style={{fontSize: 12, marginTop: 9}}>这是基于使用说明的自动建议，可能无法解决当前问题。不会自动结案或更改业务数据，仍可等待人工回复。</p>}{reply.guidance?.source && <details className="feedback-source"><summary>建议依据：{reply.guidance.source.path} · {reply.guidance.source.anchor} · {reply.guidance.source.commit.slice(0, 8)}</summary><p>规则：{reply.guidance.ruleId}</p><blockquote>{reply.guidance.source.excerpt}</blockquote><p>文档版本：<code>{reply.guidance.source.commit}</code></p><p>摘录校验：<code>{reply.guidance.source.sha256}</code></p></details>}</div>)}</section>
          {feedback.canHandle && feedback.status !== 'resolved' && <form className="form-stack feedback-reply-form" onSubmit={event => {event.preventDefault(); void changeFeedback('reply', replyStatus);}}><h3>回复提交人</h3><div className="feedback-field"><label htmlFor={`${panelId}-handler-reply`}>处理回复</label><textarea id={`${panelId}-handler-reply`} disabled={busy} required maxLength={2000} value={text} onChange={event => setText(event.target.value)} placeholder="说明排查结果、后续操作或需要员工核对的内容" /></div><label>回复后状态<select disabled={busy} value={replyStatus} onChange={event => setReplyStatus(event.target.value as 'processing' | 'retest' | 'resolved')}><option value="processing">处理中</option><option value="retest">待复测</option><option value="resolved">已解决并结案</option></select></label><div className="feedback-actions"><Button disabled={busy || !text.trim()}>发送回复</Button>{feedback.status === 'pending' && <Button type="button" variant="outline" disabled={busy} onClick={() => void changeFeedback('status', 'processing')}>开始处理</Button>}</div><small className="muted">开发人员可回复、跟进复测或确认解决并结案。</small></form>}
          {!feedback.canHandle&&<p className="muted">开发人员将跟进处理，可在此查看回复与处理结果。</p>}
        </article>}</div>
      </div>
    </section>
  </div>;
}
