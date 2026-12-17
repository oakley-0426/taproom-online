import type {Count, Event, Store} from './domain';

export function countPositionDiffers(expected:{tap:number|null;tapUnspecified?:boolean}, observed:number|null) {
  return expected.tapUnspecified ? observed === null : expected.tap !== observed;
}

/** Observation only. An empty entry conveys no new measurement, while zero is explicit. */
export function measuredMl(value: unknown, capacityL: number): number | undefined {
  if (value === undefined || value === '') return;
  if ((typeof value !== 'string' && typeof value !== 'number') ||
    !/^(?:0|[1-9]\d{0,3})(?:\.\d{1,3})?$/.test(String(value)))
    throw Error('余量请按升填写，最多保留三位小数。');
  const [liters, fraction=''] = String(value).split('.');
  const ml = Number(liters) * 1000 + Number(fraction.padEnd(3,'0'));
  if (!Number.isFinite(capacityL) || capacityL <= 0 || ml > Math.round(capacityL * 1000))
    throw Error('实测余量不能超过酒桶容量。');
  return ml;
}

export type CountReviewKind = 'matched' | 'missing' | 'mismatch' | 'extra';
export type CountReviewRow = {
  id: string;
  beerName: string;
  expectedTap: number | 'unspecified' | null | undefined;
  observedTap: number | null | undefined;
  observedAt?: string;
  measurement?: Count['seen'][number]['measurement'];
  kind: CountReviewKind;
  changes: Event[];
};

/** Compare the saved start snapshot with observations, never today's bindings. */
export function inventoryCountReview(s: Store, count: Count) {
  const end = count.end ? Date.parse(count.end) : Infinity;
  const start = Date.parse(count.start);
  const changes = s.events.filter(event => event.kegId && Date.parse(event.recordedAt) > start && Date.parse(event.recordedAt) <= end);
  const changesById = new Map<string,Event[]>();
  for(const event of changes) {
    const group=changesById.get(event.kegId!)??[];
    group.push(event);
    changesById.set(event.kegId!,group);
  }
  const kegs = new Map(s.kegs.map(row=>[row.id,row]));
  const beers = new Map(s.beers.map(row=>[row.id,row.name]));
  const expected = new Map(count.expected.map(row => [row.id, row]));
  const seen = new Map(count.seen.map(row => [row.id, row]));
  const ids = [...new Set([...expected.keys(), ...seen.keys()])];
  const rows: CountReviewRow[] = ids.map(id => {
    const before = expected.get(id), observation = seen.get(id);
    const keg = kegs.get(id);
    return {
      id,
      beerName: keg&&beers.get(keg.beerId) || '酒款资料待核查',
      expectedTap: before?.tapUnspecified ? 'unspecified' : before?.tap,
      observedTap: observation?.tap,
      observedAt: observation?.at,
      measurement: observation?.measurement,
      kind: !before ? 'extra' : !observation ? 'missing' : countPositionDiffers(before, observation.tap) ? 'mismatch' : 'matched',
      changes: changesById.get(id)??[],
    };
  });
  return {
    rows,
    changes,
    missing: rows.filter(row => row.kind === 'missing').length,
    mismatch: rows.filter(row => row.kind === 'mismatch').length,
    extra: rows.filter(row => row.kind === 'extra').length,
    changedKegs: changesById.size,
    receipts: [...new Set(changes.filter(e => e.type === 'receive' && e.kegId && !expected.has(e.kegId)).map(e => e.kegId!))],
  };
}

export function countLocation(tap: number | 'unspecified' | null | undefined) {
  return tap === 'unspecified' ? '在枪，酒头号待核对' : tap === undefined ? '未记录' : tap === null ? '冷库' : `${tap}号酒头`;
}

/** Keep the same-system QR boundary; manual keg IDs remain available offline. */
export function normalizeCountKegCode(raw: string, origin: string) {
  let id = raw.trim();
  if (/^https?:/i.test(id)) {
    let url: URL;
    try { url = new URL(id); } catch { throw Error('二维码地址不完整，请扫描本系统桶码或手动输入桶号。'); }
    if (url.origin !== origin) throw Error('不是当前系统的二维码，请核对标签或手动输入本系统桶号。');
    id = url.searchParams.get('keg') || '';
  }
  if (!/^K-\d{6}$/.test(id)) throw Error('请使用本系统桶号，如 K-000001。');
  return id;
}

export type CountObservationDraft = {code: string; location: string; confirmed: boolean};
export function countObservationRequest(draft: CountObservationDraft, origin: string) {
  const kegId = normalizeCountKegCode(draft.code, origin);
  if (!/^(cold|[1-9]|1\d|20)$/.test(draft.location)) throw Error('请明确选择本桶实物所在位置。');
  if (!draft.confirmed) throw Error('请核对本桶实物位置后勾选确认。');
  return {kegId, tap: draft.location === 'cold' ? '' : draft.location};
}
