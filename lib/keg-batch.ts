import type {Keg, Session, Store} from './domain';
import {checkBatchDates, optionalCalendarDate, optionalPurchasePrice} from './procurement';

/** Calendar days from the printed production date. No local-time or DST rounding. */
export function expiryFromDays(produced: string, days: number): string {
 if (!produced || !Number.isSafeInteger(days) || days <= 0) return '';
 const value = new Date(Date.parse(produced + 'T00:00:00Z') + days * 86400000);
 return Number.isFinite(value.valueOf()) && value.getUTCFullYear() <= 9999 ? value.toISOString().slice(0, 10) : '';
}

function shelfLife(value: unknown): number | undefined {
 if (value === '' || value == null) return undefined;
 if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d+$/.test(String(value))
  || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > 3652058)
  throw Error('保质期请填写正整数天数');
 return Number(value);
}

function checkedTime(raw: unknown, label: string, now: string): string {
 if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw)
  || !Number.isFinite(Date.parse(raw)) || !optionalCalendarDate(raw.slice(0,10), label)) throw Error(label + '不正确');
 if (Date.parse(raw) > Date.parse(now)) throw Error(label + '不能晚于现在');
 return new Date(raw).toISOString();
}

/** session.tap is also a unique capacity key. Only specified means a verified physical number.
 * Move an automatic placeholder, never a named or legacy binding. Caller works on a private clone. */
export function claimTap(s: Pick<Store,'sessions'>, tap: number, edited?: Session) {
 const conflict = s.sessions.find(row => !row.end && row !== edited && row.tap === tap);
 if (!conflict) return;
 if (conflict.tapSource !== 'automatic') throw Error('酒头已被占用，请核对当前绑定');
 const spare = edited?.tap ?? Array.from({length:20}, (_, i) => i + 1)
  .find(candidate => !s.sessions.some(row => !row.end && row.tap === candidate));
 if (spare === undefined) throw Error('20 个物理酒头均已绑定，请先释放一个酒头。');
 conflict.tap = spare;
}

/** Keep transitions attached to the original session. A pre-mount allocation
 * can have the same timestamp as a mount, so use ledger order to break ties. */
function checkTransitions(s:Store, session:Session, originalStart:string, previousEnd?:string | null) {
 const revised=Date.parse(session.start);
 const start=Date.parse(originalStart);
 if (Number.isFinite(start) && revised<=start) return;
 const floor=Number.isFinite(start)?start:previousEnd?Date.parse(previousEnd):-Infinity;
 const end=session.end?Date.parse(session.end):Infinity;
 const mountIndex=s.events.findIndex(e=>e.kegId===session.kegId&&e.type==='mount'&&Date.parse(e.occurredAt)===start);
 const stranded=s.events.some((e,index)=>{
  if (e.kegId!==session.kegId || !['pause','resume','assign'].includes(e.type)) return false;
  const at=Date.parse(e.occurredAt);
  if (at===start && mountIndex>=0 && index<mountIndex) return false;
  return at>=floor && at<=end && at<revised;
 });
 if (stranded) throw Error('上枪时间不能晚于此段已记录的暂停、恢复或销售位安排');
}

function correctTimes(s:Store, keg:Keg, live:Session | undefined, p:Record<string,unknown>, now:string) {
 if (p.firstAt === undefined && p.mountedAt === undefined) return;
 const history = s.sessions.filter(row => row.kegId === keg.id);
 if (!history.length) throw Error('尚未上枪，不能补录上枪时间');
 const initial = history[0];
 const initialStart=initial.start, liveStart=live?.start;
 const knownFirst = !!keg.firstAt && initial.start === keg.firstAt;
 const same = !!live && initial === live && knownFirst;
 if (p.firstAt !== undefined) keg.firstAt = checkedTime(p.firstAt,'首次上枪时间',now);
 if (live && p.mountedAt !== undefined) live.start = checkedTime(p.mountedAt,'本次上枪时间',now);
 // One confirmed first mount and its start are the same fact. Imported history
 // may predate the first recorded session and must not be silently overwritten.
 if (same && live) {
  if (p.firstAt === undefined) keg.firstAt = live.start;
  else if (p.mountedAt === undefined) live.start = keg.firstAt!;
  else if (keg.firstAt !== live.start) throw Error('只有一次上枪记录，首次与本次上枪时间须一致');
 }
 if (p.firstAt!==undefined && initial!==live && knownFirst) {
  if(initial.end && Date.parse(keg.firstAt!)>Date.parse(initial.end)) throw Error('首次上枪时间不能晚于首次下枪时间');
  initial.start=keg.firstAt!;
 }
 if (live && history.some(row => row.end && Date.parse(row.end) > Date.parse(live.start)))
  throw Error('本次上枪不能早于上一段下枪时间');
 if (initial.start!==initialStart) checkTransitions(s,initial,initialStart);
 if (live && live!==initial && live.start!==liveStart)
  checkTransitions(s,live,liveStart||'',history.at(-2)?.end);
 if (keg.firstAt && initial.start && Date.parse(keg.firstAt) > Date.parse(initial.start))
  throw Error('首次上枪时间不能晚于最早的上枪记录');
}

function summary(k:Keg, live?:Session) {
 return [k.produced || '未填',k.expires || '未填','到货'+(k.arrived || '未知'),
  '保质期'+(k.shelfLifeDays ? k.shelfLifeDays+'天':'未知'),
  '首次'+(k.firstAt || '未知'),
  ...(live ? ['本次'+(live.start || '未知'),'酒头'+(live.tapSource==='specified'?live.tap:'未设置')] : [])].join(' / ');
}

export function correctKegBatch(s:Store,k:Keg,p:Record<string,unknown>,today:string,now:string) {
 const live=s.sessions.find(row=>row.kegId===k.id&&!row.end);
 if ((p.physicalTap!==undefined || p.mountedAt!==undefined || p.sessionId!==undefined) && (!live || live.id!==p.sessionId))
  throw Error('当前绑定已变化，请刷新后重新核对');
 const before=summary(k,live);
 const produced=optionalCalendarDate(p.produced===undefined?k.produced:p.produced,'生产日期');
 const arrived=optionalCalendarDate(p.arrived===undefined?k.arrived:p.arrived,'实际到货日期');
 const days=shelfLife(p.shelfLifeDays===undefined?k.shelfLifeDays:p.shelfLifeDays);
 let expires=optionalCalendarDate(p.expires===undefined?k.expires:p.expires,'到期日期');
 if (days && produced) {
  const calculated=expiryFromDays(produced,days);
  if (!calculated) throw Error('请核对保质期和生产日期');
  if (p.expires && expires!==calculated) throw Error('到期日期与保质期不符，请核对生产日期和天数');
  expires=calculated;
 }
 checkBatchDates(produced,expires,arrived,today);
 if (k.status==='active' && expires && expires<today) throw Error('在售桶不能更正为已过期，请先异常下枪');
 k.produced=produced;k.arrived=arrived;k.expires=expires;
 if (days) k.shelfLifeDays=days;
 else delete k.shelfLifeDays;
 if (p.purchasePrice!==undefined) {
  if (k.purchaseId) throw Error('关联订购单的价格请在原订单中更正');
  if (typeof p.purchasePrice!=='string' && typeof p.purchasePrice!=='number') throw Error('采购单价无效');
  k.purchasePrice=optionalPurchasePrice(p.purchasePrice);
 }
 correctTimes(s,k,live,p,now);
 if (live && p.physicalTap!==undefined) {
  if (p.physicalTap==='' || p.physicalTap===null) live.tapSource='automatic';
  else {
   if (!['string','number'].includes(typeof p.physicalTap) || !/^(?:0?[1-9]|1\d|20)$/.test(String(p.physicalTap))) throw Error('请选择01–20号酒头');
   const tap=Number(p.physicalTap);
   claimTap(s,tap,live);
   live.tap=tap;live.tapSource='specified';
  }
 }
 return '更正酒桶资料 '+k.id+'：'+before+' → '+summary(k,live)+(p.purchasePrice!==undefined?' · 更正采购单价':'');
}
