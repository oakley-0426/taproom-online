const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
const local = (ms:number) => new Date(ms + 8 * hourMs).toISOString().slice(0,19).replace('T',' ');
const epoch = (now:Date | number) => typeof now === 'number' ? now : now.getTime();
export const YOUZAN_WINDOW_POLICY = 'fixed-18-02-v1';
function clock(now:Date|number) {
  const value=local(epoch(now));
  return {today:value.slice(0,10),hour:Number(value.slice(11,13))};
}
const shift = (day:string,n:number) => new Date(Date.parse(day+'T00:00:00Z') + n*dayMs).toISOString().slice(0,10);
export function defaultReportDay(now:Date|number=Date.now()) {
  const {today,hour}=clock(now);
  return hour<18?shift(today,-1):today;
}
export function activeReportDay(now:Date|number=Date.now()) {
  const {today,hour}=clock(now);
  return hour<2?shift(today,-1):hour>=18?today:null;
}
export function latestClosedReportDay(now:Date|number=Date.now()) {
  const {today,hour}=clock(now);
  return shift(today,hour<2?-2:-1);
}
export function fixedYouzanWindow(day:string,now:Date|number=Date.now()) {
  const ms=epoch(now),openMs=Date.parse(day+'T18:00:00+08:00'),closeMs=openMs+8*hourMs;
  const phase=ms<openMs?'upcoming' as const:ms<closeMs?'open' as const:'closed' as const;
  return {start:local(openMs),end:local(phase==='upcoming'?closeMs-1000:Math.min(ms,closeMs-1000)),
    policy:YOUZAN_WINDOW_POLICY,phase,openMs,closeMs,basis:phase==='upcoming'?'营业日尚未开始，北京时间18:00开始营业':
    '北京时间当日18:00至次日02:00（不含）'};
}
export function outsideYouzanWindow(day:string,now:Date|number=Date.now()) {
  const ms=epoch(now),start=Date.parse(day+'T02:00:00+08:00'),stop=start+16*hourMs;
  return {start:local(start),end:local(ms<start?stop-1000:Math.min(ms,stop-1000)),started:ms>=start};
}
