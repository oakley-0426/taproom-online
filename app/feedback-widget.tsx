'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import FeedbackWidgetSession from './feedback-widget-session';
import {usePathname} from 'next/navigation';

type FeedbackContext = {userId: string | null; page: string};
const pageNames: Record<string, string> = {'system-management':'系统管理',taps: '酒头', boards: '黑板', stock: '库存', count: '周盘点', reports: '营业日报', suppliers: '供应商', beers: '酒款资料库', catalog: '酒款资料工作表', posters: '海报设计', feedback: '问题反馈', account: '我的账号', team: '员工与权限', 'tap-control':'语音助手', procurement:'采购与到货', pricing:'酒价计算', orders:'订购单', preparation:'酒款准备'};
const routePages: Record<string, string> = {'/system-management':'system-management','/catalog': 'catalog', '/posters': 'posters', '/suppliers': 'suppliers', '/feedback': 'feedback', '/account': 'account', '/team': 'team', '/tap-control':'tap-control', '/orders':'orders', '/preparation':'preparation', '/procurement':'procurement', '/pricing':'pricing'};
const pageForPath = (path: string) => routePages[path] || 'taps';
/** The shared layout owns authentication; no business data or URL query is copied into feedback. */
export default function FeedbackWidget() {
  const pathname = usePathname();
  const [userId, setUserId] = useState<string | null>(null);
  const [page, setPage] = useState('taps');
  const authRequest = useRef<AbortController | null>(null);
  const authSequence = useRef(0);
  const refreshIdentity = useCallback(async () => {
    authRequest.current?.abort();
    const controller = new AbortController();
    authRequest.current = controller;
    const sequence = ++authSequence.current;
    try {
      const response = await fetch('/api/account', {cache: 'no-store', signal: controller.signal});
      const data = await response.json();
      if (controller.signal.aborted || sequence !== authSequence.current) return;
      if (response.status === 401) {setUserId(null); return;}
      if (response.ok) setUserId(data.user?.id && !data.user.mustChangePassword ? data.user.id : null);
    } catch { /* A temporary connection failure does not replace the established account. */ }
  }, []);

  useEffect(() => {
    setPage(pageForPath(pathname));
    void refreshIdentity();
  }, [pathname, refreshIdentity]);
  useEffect(() => {
    const context = (event: Event) => {
      const value = (event as CustomEvent<FeedbackContext>).detail;
      if (!value || !(value.page in pageNames)) return;
      authRequest.current?.abort();
      ++authSequence.current;
      setPage(value.page);
      setUserId(value.userId);
    };
    const refresh = () => {if (!document.hidden && navigator.onLine) void refreshIdentity();};
    const unavailable = () => {setUserId(null); void refreshIdentity();};
    window.addEventListener('taproom:feedback-context', context);
    window.addEventListener('taproom:feedback-unavailable', unavailable);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    const timer = window.setInterval(refresh, 12000);
    return () => {
      authRequest.current?.abort();
      ++authSequence.current;
      clearInterval(timer);
      window.removeEventListener('taproom:feedback-context', context);
      window.removeEventListener('taproom:feedback-unavailable', unavailable);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [refreshIdentity]);

  return userId ? <FeedbackWidgetSession key={userId} userId={userId} page={page} /> : null;
}
