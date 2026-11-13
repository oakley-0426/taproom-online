import assert from 'node:assert/strict';
import {command, initial, type Count, type Event} from '../lib/domain';
import {countLocation, countObservationRequest, inventoryCountReview, normalizeCountKegCode} from '../lib/inventory-count-review';

const actor = {id: 'synthetic-count-owner', name: '合成盘点员'};
const at = (minute: number) => `2026-10-21T08:${String(minute).padStart(2, '0')}:00.000Z`;
let state = initial(actor.id, at(0));
state = command(state, 'receive', {beerId: 'fixed-normal', liters: 20, count: 3, expires: '2026-12-31', slot: 'A1'}, actor, at(1)).state;
state = command(state, 'mount', {kegId: 'K-000001', tap: 5, scannedCode: 'K-000001', connectionConfirmed: true}, actor, at(2)).state;
state = command(state, 'countStart', {}, actor, at(3)).state;
const countId = state.counts[0].id;
state = command(state, 'countScan', {countId, kegId: 'K-000001', tap: 5}, actor, at(4)).state;
state = command(state, 'countScan', {countId, kegId: 'K-000002', tap: 6}, actor, at(5)).state;
state = command(state, 'temporary', {kegId: 'K-000001', sessionId: state.sessions[0].id, reason: '合成期间变动'}, actor, at(6)).state;
state = command(state, 'receive', {beerId: 'fixed-normal', liters: 20, count: 1, expires: '2026-12-31'}, actor, at(7)).state;
state = command(state, 'countScan', {countId, kegId: 'K-000004', tap: ''}, actor, at(8)).state;

let review = inventoryCountReview(state, state.counts[0]);
assert.deepEqual(review.rows.map(row => [row.id, row.kind, row.expectedTap, row.observedTap]), [
  ['K-000001', 'matched', 5, 5],
  ['K-000002', 'mismatch', null, 6],
  ['K-000003', 'missing', null, undefined],
  ['K-000004', 'extra', undefined, null],
]);
assert.equal(review.missing, 1);
assert.equal(review.mismatch, 1);
assert.equal(review.extra, 1);
assert.equal(review.changedKegs, 2, 'in-period mount changes and newly received observations remain distinguishable');
assert.equal(review.rows[0].changes.length, 1);
assert.match(review.rows[0].changes[0].summary, /临时下枪/);
assert.equal(review.rows[1].changes.length, 0, 'an observation is not invented as a stock adjustment');

// Ended views must use saved observation/start data, including when later bindings differ.
state = command(state, 'countEnd', {countId}, actor, at(9)).state;
const ended = structuredClone(state.counts[0]);
state = command(state, 'mount', {kegId: 'K-000001', tap: 9, scannedCode: 'K-000001', connectionConfirmed: true}, actor, at(10)).state;
const before = JSON.stringify(state);
review = inventoryCountReview(state, ended);
assert.equal(review.rows[0].kind, 'matched', 'history never reinterprets a saved scan against today\'s 9th tap');
assert.equal(review.rows[0].expectedTap, 5);
assert.equal(review.rows[0].observedTap, 5);
assert.equal(review.rows[0].changes.length, 1, 'events after completion do not enter history');
assert.equal(JSON.stringify(state), before, 'reading review never changes stock, sessions or saved counts');

// Kegs received but not scanned during the count still appear in the period-change audit.
const outside: Event = {id: 'outside', kegId: 'K-000005', type: 'receive', actor: actor.name, summary: '清单外入库', occurredAt: at(7), recordedAt: at(7), day: state.businessDay, reason: ''};
const outsideReview = inventoryCountReview({...state, events: [...state.events, outside]}, ended);
assert.equal(outsideReview.changedKegs, 3);
assert.equal(outsideReview.rows.length, 4, 'an unscanned new receipt must not pretend to be an observation');
assert(outsideReview.changes.some(event => event.id === 'outside'));
const empty: Count = {...ended, id: 'empty', expected: [], seen: []};
assert.equal(inventoryCountReview({...state, events: []}, empty).rows.length, 0);

const origin = 'https://synthetic-count.example';
assert.equal(normalizeCountKegCode(' K-000001 ', origin), 'K-000001');
assert.equal(normalizeCountKegCode(origin + '/?keg=K-000002', origin), 'K-000002');
assert.throws(() => normalizeCountKegCode('https://another.example/?keg=K-000001', origin), /不是当前系统/);
for (const invalid of ['', 'k-000001', 'K-1', 'javascript:alert(1)', origin + '/?keg=']) assert.throws(() => normalizeCountKegCode(invalid, origin));
assert.deepEqual(countObservationRequest({code: 'K-000001', location: 'cold', confirmed: true}, origin), {kegId: 'K-000001', tap: ''});
for (let tap = 1; tap <= 20; tap++) assert.equal(countObservationRequest({code: 'K-000001', location: String(tap), confirmed: true}, origin).tap, String(tap));
for (const location of ['', '0', '21', '-1', '1.5', '01', 'old-tap']) assert.throws(() => countObservationRequest({code: 'K-000001', location, confirmed: true}, origin), /明确选择/);
assert.throws(() => countObservationRequest({code: 'K-000001', location: '5', confirmed: false}, origin), /勾选确认/);
assert.equal(countLocation(undefined), '未记录');
assert.equal(countLocation(null), '冷库');
assert.equal(countLocation(20), '20号酒头');
console.log('PASS inventory count review: independent difference classes, start snapshot history, period bounds, no stock mutation and explicit observation guards');
