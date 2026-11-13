import assert from 'node:assert/strict';
import {PosterEditHistory} from '../lib/poster-edit-history';
import {posterCopyRepeats} from '../lib/poster-copy';
const history=new PosterEditHistory<{text:string;layer:number}>(3),input={},slider={};
history.reset({text:'原文',layer:1});
history.record({text:'一',layer:1},input,1000);history.record({text:'一段',layer:1},input,1100);history.record({text:'一段文字',layer:1},input,2000);
assert.equal(history.length,1,'Continuous typing should be a single undo action');
history.record({text:'一段文字',layer:.8},slider,2100);history.record({text:'一段文字',layer:.4},slider,2500);
assert.equal(history.length,2);assert.deepEqual(history.undo(),{text:'一段文字',layer:1});assert.deepEqual(history.undo(),{text:'原文',layer:1});assert.equal(history.undo(),undefined);
history.record({text:'编辑',layer:1},input,4000);history.record({text:'另一次编辑',layer:1},input,6000);assert.equal(history.length,2,'Typing after a pause creates another user action');
history.reset({text:'另一作品',layer:1});assert.equal(history.length,0);assert.equal(history.undo(),undefined,'A new work or restored source has no prior-work history');
const copies=[{copy:{taste:'清爽\n麦香',headline:'风吹杯沿',tagline:'坐一会'}},{copy:{taste:'自在\n慢饮',headline:'给朋友留杯',tagline:'聊两句'}}];
assert(posterCopyRepeats([...copies].reverse().map(c=>({copy:{...c.copy,headline:c.copy.headline+'！'}})),copies));assert(!posterCopyRepeats([{copy:{...copies[0].copy,headline:'全新创作'}},copies[1]],copies));assert(!posterCopyRepeats(copies,[]));
console.log('PASS: poster undo groups continuous actions, restores text and layers together, resets work scope, and detects actual repeated copy');

history.reset({text:'原稿',layer:1});history.record({text:'第一套',layer:1},'apply',1000);history.record({text:'第二套',layer:1},'apply',2000);assert.deepEqual(history.undo(),{text:'第一套',layer:1});assert.equal(history.redoLength,1);assert.deepEqual(history.redo(),{text:'第二套',layer:1});history.undo();history.record({text:'手写',layer:1},'text',3000);assert.equal(history.redo(),undefined,'New edits clear stale redo snapshots');
