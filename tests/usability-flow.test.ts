import assert from 'node:assert/strict';
import {storeActionFailure,nextBusinessDayDefault,dayAfter} from '../lib/store-action-feedback';

assert.equal(nextBusinessDayDefault('2026-10-20','2026-10-21'),'2026-10-21');
assert.equal(nextBusinessDayDefault('2026-10-21','2026-10-21'),'');
assert.equal(nextBusinessDayDefault('2026-10-22','2026-10-21'),'');
assert.equal(dayAfter('2026-12-31'),'2027-01-01');
assert.equal(dayAfter('2028-02-28'),'2028-02-29');
assert.equal(storeActionFailure({message:'连接中断'}).kind,'unknown');
assert.equal(storeActionFailure({message:'权限变化',executionStatus:'unknown'}).kind,'unknown');
assert.deepEqual(storeActionFailure({message:'未填写补录原因',executionStatus:'rejected'}),{kind:'rejected',message:'未填写补录原因'});
assert.equal(storeActionFailure(null).kind,'unknown');
console.log('PASS usability flow: legal business-day defaults and conservative execution feedback');
