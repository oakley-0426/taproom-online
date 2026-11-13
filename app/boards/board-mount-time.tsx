'use client';

import {useEffect, useState} from 'react';

const hourMs = 3_600_000;
const storeTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function mountElapsedLabel(elapsedMs: number) {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return '待核对';
  const hours = Math.floor(elapsedMs / hourMs);
  if (hours === 0) return '不足1小时';
  return Math.floor(hours / 24) + '天 ' + (hours % 24) + '小时';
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
      const delay = elapsed < 0 ? Math.min(-elapsed, hourMs) : hourMs - elapsed % hourMs;
      timer = window.setTimeout(update, delay);
    }
    update();
    return () => window.clearTimeout(timer);
  }, [start]);

  const hasTime = Number.isFinite(start);
  return <span className="board-live-timing">
    <span className="board-mount-start">实际上枪 {hasTime
      ? <time dateTime={mountedAt!}>{storeTime.format(start)}</time>
      : '时间待核对'}</span>
    <span className="board-mount-elapsed">本次在枪 <b>{!hasTime ? '待核对' : now === null ? '—' : mountElapsedLabel(now - start)}</b></span>
  </span>;
}
