// Both values are local store calendar dates, not browser-local instants.
export const NEAR_EXPIRY_DAYS = 7;
export function expiryNotice(expires: string | undefined, today: string) {
  if (!expires || !today) return '';
  const days = (Date.parse(expires) - Date.parse(today)) / 86_400_000;
  if (!Number.isFinite(days)) return '';
  if (days < 0) return '已过期';
  if (days === 0) return '今日到期';
  return days <= NEAR_EXPIRY_DAYS ? '临近到期' : '';
}
