import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

export async function verifyReviewedGuide(directory = new URL('../docs/reference/', import.meta.url)) {
  const source = JSON.parse(await readFile(new URL('feedback-guide.json', directory), 'utf8'));
  if (source.repository !== 'oakley-0426/taproom-operations' ||
      source.commit !== 'e8a0daa708dc9c2b69fc49edda97136494ccb340' ||
      source.originalPath !== 'docs/system-user-guide.md' ||
      source.snapshot !== 'system-user-guide.e8a0daa.md' ||
      source.sha256 !== 'de2605de23f898156e2022e1f545963134b0f4e314f6dd7f473a4c88e720b24d') {
    throw Error('反馈审定依据的来源清单不匹配。');
  }
  const bytes = await readFile(new URL(source.snapshot, directory));
  if (bytes.length !== 23464 || createHash('sha256').update(bytes).digest('hex') !== source.sha256) {
    throw Error('反馈审定依据缺失或已变更；请恢复原始快照，不跳过摘录断言。');
  }
  return {guide: bytes.toString('utf8'), source};
}
