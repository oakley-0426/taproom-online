'use client';

import {useEffect, useState} from 'react';

const minuteMs = 60_000;
const storeTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function mountElapsedLabel(elapsedMs: number) {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return '待核对';
  const minutes = Math.floor(elapsedMs / minuteMs);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return Math.floor(hours / 24) + '天 ' + (hours % 24) + '小时';
  if (!minutes) return '不足1分钟';
  return (hours ? hours + '小时' : '') + (minutes % 60 ? (minutes % 60) + '分钟' : '');
}

export default function BoardMountTime({mountedAt}: {mountedAt: string | null}) {
  const start = mountedAt ? Date.parse(mountedAt) : NaN;
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!Number.isFinite(start)) return;
    let timer: number;
    function update() {
      const current = Date.now();
      setNow(current);
      const elapsed = current - start;
      const interval = elapsed >= 86_400_000 ? 60 * minuteMs : minuteMs;
      timer = window.setTimeout(update, elapsed < 0 ? Math.min(-elapsed, interval) : interval - elapsed % interval);
    }
    update();
    return () => window.clearTimeout(timer);
  }, [start]);

  if (!Number.isFinite(start) || (now !== null && start > now)) {
    return <span className="board-live-timing board-live-issue">上枪时间待核对</span>;
  }
  return <span className="board-live-timing">
    <span className="board-mount-start">上枪 <time dateTime={mountedAt!}>{storeTime.format(start)}</time></span>
    <span className="board-mount-elapsed">本次在枪 <b>{now === null ? '—' : mountElapsedLabel(now - start)}</b></span>
  </span>;
}
