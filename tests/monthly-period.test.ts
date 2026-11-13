import assert from 'node:assert/strict';
import {monthlyPeriod} from '../lib/monthly-period';
import type {Event} from '../lib/domain';
const timestamp = (s: string) => Date.parse(s + '+08:00');
const now = timestamp('2026-12-12T10:00');
const event = (type: string, day: string, summary: string, local: string) =>
  ({type, day, summary, occurredAt: local + '+08:00'} as Event);
const state = {businessDay: '2026-12-12', events: [
  event('open','2026-10-31','开始营业日 2026-11-01','2026-11-01T03:15'),
  event('pause','2026-11-30','','2026-12-01T01:00'),
  event('open','2026-11-30','开始营业日 2026-12-01','2026-12-01T02:00')
]};
const nov = monthlyPeriod(state, '2026-11', now);
assert.equal(nov.start, timestamp('2026-11-01T03:15'));
assert.equal(nov.end, timestamp('2026-12-01T02:00'));
assert.ok(nov.startVerified && nov.endVerified);
assert.equal(monthlyPeriod(state, '2026-12', now).cutoff, now);
state.events.pop();
const missing = monthlyPeriod(state, '2026-11', now);
assert.equal(missing.end, timestamp('2026-12-01T01:00'));
assert.equal(missing.endVerified, false);
console.log('营业月边界、跨月暂停、实时截止及缺失边界通过');
