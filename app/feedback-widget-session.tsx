'use client';
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Dialog} from 'radix-ui';
import {X} from 'lucide-react';
import {APP_VERSION_LABEL} from '@/lib/version';
import {feedbackTriggerOffset,type FeedbackRect} from '@/lib/feedback-trigger-position';
import FeedbackPanel,{FeedbackNotificationEntry} from './feedback-panel';
import {internalFeedbackTransport,type FeedbackTransport} from './feedback-transport';
import './feedback-widget.css';
import './feedback-shared-controls.css';
const historyKey='__taproomFeedbackWidget';
function withoutWidgetHistory(state:unknown){const next=state&&typeof state==='object'?{...state as Record<string,unknown>}:{};delete next[historyKey];return next;}
/** Moving the same portal container preserves form/file state while Radix's focus layer unmounts. */
function PanelHost({container, parking}: {container: HTMLElement; parking: React.RefObject<HTMLDivElement | null>}) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    host.current?.appendChild(container);
    return () => {parking.current?.appendChild(container);};
  }, [container, parking]);
  return <div ref={host} className="feedback-widget-body" data-testid="feedback-widget-body" />;
}

export default function FeedbackWidgetSession({userId,page,transport=internalFeedbackTransport}:{userId:string;page:string;transport?:FeedbackTransport}) {
 const pageNames=transport.pages;
  const [portalHost,setPortalHost]=useState<HTMLElement|undefined>();
  const [open, setOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resetToken, setResetToken] = useState(0);
  const [containers, setContainers] = useState<{trigger: HTMLElement; panel: HTMLElement} | null>(null);
  const openRef = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const triggerHost = useRef<HTMLDivElement>(null);
  const parking = useRef<HTMLDivElement>(null);
  const historyToken = useRef<string | null>(null);
  const closingHistory = useRef(false);
  const reopenRequested = useRef(false);

  const close = useCallback(() => {
    if (!openRef.current) return;
    openRef.current = false;
    setOpen(false);
    const token = historyToken.current;
    historyToken.current = null;
    if (token && window.history.state?.[historyKey] === token) {
      closingHistory.current = true;
      window.history.back();
    }
  }, []);
  const show = useCallback(() => {
    if (!openRef.current && document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement;
    if (closingHistory.current) {reopenRequested.current = true; return;}
    if (openRef.current) return;
    openRef.current = true;
    setVisited(true);
    setOpen(true);
    const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    historyToken.current = token;
    window.history.pushState({...withoutWidgetHistory(window.history.state), [historyKey]: token}, '', window.location.href);
  }, []);

  useEffect(() => {
    const nodes = {trigger: document.createElement('div'), panel: document.createElement('div')};
    nodes.trigger.setAttribute('data-feedback-widget', 'trigger');
    nodes.panel.setAttribute('data-feedback-widget', 'panel');
    parking.current?.appendChild(nodes.panel);
    setContainers(nodes);
    let frame=0,shift={x:0,y:0};
    const move=(next:typeof shift)=>{
      if(next.x===shift.x&&next.y===shift.y)return;
      shift=next;
      nodes.trigger.style.setProperty('--feedback-widget-shift-x',`${shift.x}px`);
      nodes.trigger.style.setProperty('--feedback-widget-shift-y',`${shift.y}px`);
    };
    // A trigger inside the current business dialog belongs to its focus/pointer scope.
    // The business dialog and its unfinished form remain mounted underneath feedback.
    const positionTrigger = () => {
      const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"],dialog[open]')].filter(node => !node.hasAttribute('data-feedback-widget-dialog'));
      const dialog = dialogs.at(-1);
      setPortalHost(current=>{const next=dialog instanceof HTMLDialogElement?dialog:undefined;return current===next?current:next;});
      const controls = dialog?.querySelector<HTMLElement>(':scope > [data-slot="dialog-floating-controls"]');
      const host = controls || dialog || triggerHost.current;
      if(nodes.trigger.classList.contains('feedback-widget-trigger-slot')!==!!dialog)nodes.trigger.classList.toggle('feedback-widget-trigger-slot',!!dialog);
      if (host && nodes.trigger.parentElement !== host) {
        if (dialog) host.prepend(nodes.trigger);
        else host.appendChild(nodes.trigger);
      }
      if(dialog){move({x:0,y:0});return;}
      const button=trigger.current;if(!button)return;
      const rect=button.getBoundingClientRect();if(!rect.width||!rect.height)return;
      const visual=window.visualViewport,viewport={x:visual?.offsetLeft||0,y:visual?.offsetTop||0,width:visual?.width||innerWidth,height:visual?.height||innerHeight};
      const obstacles:FeedbackRect[]=[];
      for(const control of document.querySelectorAll<HTMLElement>('button,a[href],input:not([type="hidden"]),select,textarea,[role="button"],[role="combobox"]')){
        if(control.closest('[data-feedback-widget],[data-feedback-widget-dialog]')||!control.getClientRects().length)continue;
        const style=getComputedStyle(control);if(style.visibility==='hidden'||style.visibility==='collapse'||style.display==='none')continue;
        const box=control.getBoundingClientRect();if(box.width<=0||box.height<=0||box.right<=viewport.x||box.left>=viewport.x+viewport.width||box.bottom<=viewport.y||box.top>=viewport.y+viewport.height)continue;
        obstacles.push({x:box.x,y:box.y,width:box.width,height:box.height});
      }
      move(feedbackTriggerOffset({x:rect.x+shift.x,y:rect.y+shift.y,width:rect.width,height:rect.height},viewport,obstacles));
    };
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;positionTrigger();});};
    positionTrigger();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {childList: true, subtree: true, attributes: true, attributeFilter: ['data-state','open','hidden','class','style']});
    const resize=new ResizeObserver(schedule);resize.observe(document.body);
    document.addEventListener('scroll',schedule,{capture:true,passive:true});
    window.addEventListener('resize',schedule,{passive:true});
    window.visualViewport?.addEventListener('resize',schedule,{passive:true});
    window.visualViewport?.addEventListener('scroll',schedule,{passive:true});
    return () => {
      observer.disconnect();
      resize.disconnect();cancelAnimationFrame(frame);
      document.removeEventListener('scroll',schedule,true);
      window.removeEventListener('resize',schedule);
      window.visualViewport?.removeEventListener('resize',schedule);
      window.visualViewport?.removeEventListener('scroll',schedule);
      nodes.trigger.remove(); nodes.panel.remove();
      if (historyToken.current && window.history.state?.[historyKey] === historyToken.current) {
        window.history.replaceState(withoutWidgetHistory(window.history.state), '', window.location.href);
      }
    };
  }, []);
  useEffect(() => {
    const back = () => {
      const reopen = closingHistory.current && reopenRequested.current;
      closingHistory.current = false;
      reopenRequested.current = false;
      // A historical marker can never reopen the widget through Forward or navigation.
      if (openRef.current) {openRef.current = false; setOpen(false);}
      historyToken.current = null;
      if (window.history.state?.[historyKey]) window.history.replaceState(withoutWidgetHistory(window.history.state), '', window.location.href);
      if (reopen) queueMicrotask(show);
    };
    window.addEventListener('popstate', back);
    window.addEventListener('taproom:feedback-open', show);
    return () => {window.removeEventListener('popstate', back); window.removeEventListener('taproom:feedback-open', show);};
  }, [show]);
  useEffect(() => {close();}, [page, close]);

  return <>
    <div ref={triggerHost} />
    <div ref={parking} hidden data-testid="feedback-widget-parking" />
    {containers && createPortal(<FeedbackNotificationEntry userId={userId} transport={transport} buttonRef={trigger} label="反馈问题" className="feedback-widget-trigger" testId="feedback-widget-trigger" expanded={open} onOpen={show} />, containers.trigger)}
    {containers && visited && createPortal(<FeedbackPanel userId={userId} transport={transport} initialPage={page} embedded active={open} resetToken={resetToken} onBusyChange={setBusy} />, containers.panel)}
    <Dialog.Root open={open} onOpenChange={value => {if (value) show(); else close();}}>
      <Dialog.Portal container={portalHost}>
        <Dialog.Overlay className="feedback-widget-overlay" />
        <Dialog.Content
          className="feedback-widget-dialog"
          data-feedback-widget-dialog
          data-testid="feedback-widget-dialog"
          onOpenAutoFocus={event => {event.preventDefault(); closeButton.current?.focus();}}
          onCloseAutoFocus={event => {
            event.preventDefault();
            const opener = returnFocus.current;
            (opener?.isConnected && opener.getClientRects().length ? opener : trigger.current)?.focus({preventScroll: true});
          }}
        >
          <header className="feedback-widget-header">
            <div><Dialog.Title>反馈问题</Dialog.Title><Dialog.Description>当前页面：<span data-testid="feedback-widget-page">{pageNames[page] || page}</span> · {APP_VERSION_LABEL}</Dialog.Description></div>
            <button ref={closeButton} type="button" aria-label="关闭反馈面板" onClick={close}><X size={21} /></button>
          </header>
          <p className="feedback-widget-hint">收起保留本页草稿；清空只删除未提交内容，已提交反馈保留。</p>
          {containers && <PanelHost container={containers.panel} parking={parking} />}
          <footer className="feedback-widget-footer"><button type="button" className="feedback-clear-draft" disabled={busy} onClick={() => setResetToken(value => value + 1)}>清空本次填写</button><button type="button" onClick={close}>收起反馈</button></footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}
