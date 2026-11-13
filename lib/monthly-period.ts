import type { Event, Store } from './domain';

export type MonthlyPeriod = {
  month: string;
  start: number;
  end: number;
  cutoff: number;
  now: number;
  startVerified: boolean;
  endVerified: boolean;
  notes: string[];
};

export function validMonth(value: string) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value >= '1000-01' && value < '9999-12';
}

export function adjacentMonth(month: string, offset: number) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

function monthBoundary(events: Event[], month: string, now: number) {
  const midnight = Date.parse(month + '-01T00:00:00+08:00');
  let earliest = Infinity;
  let latestPrevious = midnight;
  let transition: number | undefined;
  for (const event of events) {
    const time = Date.parse(event.occurredAt);
    if (!Number.isFinite(time) || time > now || !/^\d{4}-\d{2}-\d{2}$/.test(event.day)) continue;
    const before = event.day.slice(0, 7);
    // The open command stores the old business day on the event and the new day in its summary.
    const target = event.type === 'open' ? /^开始营业日 (\d{4}-\d{2}-\d{2})$/.exec(event.summary)?.[1].slice(0, 7) : undefined;
    if (target && before < month && target >= month && time >= midnight) {
      if (transition !== undefined && transition !== time) return {earliest, latestPrevious, transition: undefined};
      transition = time;
    }
    if ((target || before) >= month && time >= midnight) earliest = Math.min(earliest, time);
    if ((target || before) < month) latestPrevious = Math.max(latestPrevious, time);
  }
  return {earliest, latestPrevious, transition};
}

export function monthlyPeriod(state: Pick<Store, 'businessDay'|'events'>, month: string, now: number): MonthlyPeriod {
  const current = state.businessDay.slice(0, 7);
  const begin = monthBoundary(state.events, month, now);
  const finish = monthBoundary(state.events, adjacentMonth(month, 1), now);
  const live = month === current;
  const end = live ? now : Math.min(now, finish.transition ?? finish.latestPrevious);
  const start = Math.min(end, begin.transition ?? begin.earliest);
  const notes: string[] = [];
  if (begin.transition === undefined) notes.push('缺少月初营业日切换记录，有效时长从能核对的首个时刻起计算。');
  if (!live && finish.transition === undefined) notes.push('缺少月末营业日切换记录，跨月时长及期末余额可能不完整。');
  if (start === end) notes.push('该月缺少可还原的连续时间区间。');
  notes.push('没有独立记录的实际开门、打烊时段，营业内覆盖率暂不可核算。');
  return {month, start, end, cutoff: end, now, startVerified: begin.transition !== undefined,
    endVerified: live || finish.transition !== undefined, notes};
}
