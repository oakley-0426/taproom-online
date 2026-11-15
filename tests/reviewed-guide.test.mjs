import assert from 'node:assert/strict';
import {mkdtemp, cp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {verifyReviewedGuide} from '../scripts/reviewed-guide.mjs';
await verifyReviewedGuide();
const temp = await mkdtemp(join(tmpdir(), 'taproom-guide-test-'));
const directory = pathToFileURL(temp + '/');
try {
  await cp(new URL('../docs/reference/', import.meta.url), temp, {recursive: true});
  const file = join(temp, 'system-user-guide.e8a0daa.md');
  const original = await readFile(file);
  await writeFile(file, Buffer.concat([original, Buffer.from('changed')]));
  await assert.rejects(verifyReviewedGuide(directory), /缺失或已变更/);
  await rm(file);
  await assert.rejects(verifyReviewedGuide(directory), {code: 'ENOENT'});
  await writeFile(file, original);
  const manifest = join(temp, 'feedback-guide.json');
  const source = JSON.parse(await readFile(manifest, 'utf8'));
  await writeFile(manifest, JSON.stringify({...source, commit: 'unreviewed'}));
  await assert.rejects(verifyReviewedGuide(directory), /来源清单不匹配/);
} finally {await rm(temp, {recursive: true, force: true});}
console.log('PASS: reviewed guide works without legacy Git objects; changed, missing and false provenance rejected.');
