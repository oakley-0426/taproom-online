import assert from 'node:assert/strict';
import {assistantConfirmationBlockers,physicalConnectionIssues} from '../lib/assistant-confirmation-state';

// The signed preview identifies the barrel; every action still needs a physical check.
assert.deepEqual(physicalConnectionIssues('K-000001','',true,2),[]);
assert.deepEqual(physicalConnectionIssues('K-000001','',false,2,true),['第 2 项：尚未核对酒桶和酒板安排。']);
assert.match(physicalConnectionIssues('K-000001','K-000001 ',true).join(' '),/桶号.*不一致/);
assert.match(physicalConnectionIssues('K-000001','k-000001',true).join(' '),/桶号.*不一致/);
assert.match(physicalConnectionIssues('K-000001','K-000001',false).join(' '),/尚未确认实际接桶/);
assert.deepEqual(physicalConnectionIssues('K-000001','K-000001',true),[]);
const checks={first:{scannedCode:'K-000001',connectionConfirmed:true},second:{scannedCode:'',connectionConfirmed:false}};
const batch=[{id:'first',kegId:'K-000001'},{id:'second',kegId:'K-000002'}].flatMap((action,index)=>physicalConnectionIssues(action.kegId,checks[action.id as keyof typeof checks].scannedCode,checks[action.id as keyof typeof checks].connectionConfirmed,index+1));
assert.equal(batch.length,1);assert.match(batch[0],/第 2 项.*尚未确认/);
const ready={requiresPreview:false,expiresAt:2000,now:1000,conflictingUnknown:false,hasPendingText:false,connectionIssues:[],paymentRequired:false,paymentConfirmed:false,receiptInvalid:false};
assert.deepEqual(assistantConfirmationBlockers(ready),[]);
assert.match(assistantConfirmationBlockers({...ready,busy:'execute'}).join(' '),/正在提交本次确认/);
assert.match(assistantConfirmationBlockers({...ready,expiresAt:1000}).join(' '),/已过期/);
assert.match(assistantConfirmationBlockers({...ready,requiresPreview:true}).join(' '),/重新预览/);
assert.match(assistantConfirmationBlockers({...ready,conflictingUnknown:true}).join(' '),/待核实回执/);
assert.match(assistantConfirmationBlockers({...ready,connectionIssues:batch}).join(' '),/第 2 项/);
console.log('Assistant confirmation feedback: physical checks, independent actions, busy, stale and pending-result guards passed.');
