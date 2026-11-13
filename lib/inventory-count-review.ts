import {countPositionDiffers,type Count,type Event,type Store} from './domain';

export type CountReviewKind = 'matched' | 'missing' | 'mismatch' | 'extra';
export type CountReviewRow = {
  id: string;
  beerName: string;
  expectedTap: number | 'unspecified' | null | undefined;
  observedTap: number | null | undefined;
  observedAt?: string;
  kind: CountReviewKind;
  changes: Event[];
};

/** Compare the saved start snapshot with observations, never today's bindings. */
export function inventoryCountReview(s: Store, count: Count) {
  const end = count.end ? Date.parse(count.end) : Infinity;
  const start = Date.parse(count.start);
  const changes = s.events.filter(event => event.kegId && Date.parse(event.recordedAt) > start && Date.parse(event.recordedAt) <= end);
  const expected = new Map(count.expected.map(row => [row.id, row]));
  const seen = new Map(count.seen.map(row => [row.id, row]));
  const ids = [...new Set([...expected.keys(), ...seen.keys()])];
  const rows: CountReviewRow[] = ids.map(id => {
    const before = expected.get(id), observation = seen.get(id);
    const keg = s.kegs.find(keg => keg.id === id);
    return {
      id,
      beerName: s.beers.find(beer => beer.id === keg?.beerId)?.name || '酒款资料待核查',
      expectedTap: before?.tapUnspecified ? 'unspecified' : before?.tap,
      observedTap: observation?.tap,
      observedAt: observation?.at,
      kind: !before ? 'extra' : !observation ? 'missing' : countPositionDiffers(before, observation.tap) ? 'mismatch' : 'matched',
      changes: changes.filter(event => event.kegId === id),
    };
  });
  return {
    rows,
    changes,
    missing: rows.filter(row => row.kind === 'missing').length,
    mismatch: rows.filter(row => row.kind === 'mismatch').length,
    extra: rows.filter(row => row.kind === 'extra').length,
    changedKegs: new Set(changes.map(event => event.kegId)).size,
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
