import assert from 'node:assert/strict';
import {verifyReviewedGuide} from '../scripts/reviewed-guide.mjs';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {automaticGuidance, manualGuidance, feedbackPage, assertFeedbackText, FEEDBACK_GUIDE_COMMIT} from '../lib/feedback';
import {normalizeFeedbackScreenshot, FEEDBACK_SCREENSHOT_LIMIT} from '../lib/feedback-image';
import {createWecomFeedbackAdapter} from '../lib/feedback-notification-adapter';
import {builtInTemplates} from '../lib/permissions';

const {guide, source} = await verifyReviewedGuide();
assert.equal(source.commit, FEEDBACK_GUIDE_COMMIT);
for (const symptom of ['保存超时', '保存时提示版本冲突', '浏览器草稿未保存', '会话过期，无法登录']) {
  const result = automaticGuidance('员工操作', symptom, '/');
  assert(result.matched, symptom);
  assert(result.source && guide.includes(result.source.excerpt));
  assert.equal(result.source.sha256, createHash('sha256').update(result.source.excerpt).digest('hex'));
  assert(result.text.includes('自动建议') && result.text.includes('不会自动结案'));
}
for (const symptom of ['按钮是紫色的', '版本冲突，又无法登录', '库存不对，保存超时', '酒已过期']) {
  assert.deepEqual(automaticGuidance('操作', symptom, '/'), manualGuidance());
}
for (const page of ['/?token=DO_NOT_KEEP#fragment', 'https://example.org/catalog?session=SECRET']) {
  assert(!feedbackPage(page).includes('SECRET') && !feedbackPage(page).includes('token'));
}
assert.equal(feedbackPage('/unknown/private/record'), '/');
assert.equal(feedbackPage('stock'), 'stock');
assert.equal(feedbackPage('system-management'), 'system-management');
assert.equal(feedbackPage('/system-management?tab=submissions&submission=PRIVATE'), '/system-management');
for (const page of ['orders', 'procurement', 'pricing', 'preparation', '/orders', '/procurement', '/pricing', '/preparation']) assert.equal(feedbackPage(page), page, 'business feedback keeps the authorized module context');
assert.equal(feedbackPage('/orders?token=DO_NOT_KEEP'), '/orders');
assert.equal(feedbackPage('/preparation?sourceId=PRIVATE&token=DO_NOT_KEEP'), '/preparation');
assertFeedbackText('改密码后无法登录');
for (const text of ['password=secret', 'token:abcdef', 'Cookie: taproom_session=secret', 'Bearer abc123', '密码：1234567890']) {
  assert.throws(() => assertFeedbackText(text), /删除密码/);
}
for (const template of ['manager', 'staff', 'legacy-owner', 'legacy-staff', 'legacy-admin', 'readonly']) {
  assert(!builtInTemplates[template].permissions.includes('feedback.handle'), template);
}

const png = await sharp({create: {width: 60, height: 40, channels: 3, background: '#399a8b'}})
  .withExif({IFD0: {Artist: 'PRIVATE_METADATA'}}).png().toBuffer();
const normalized = await normalizeFeedbackScreenshot(new File([png], 'private-filename.png', {type: 'image/png'}));
assert.equal(normalized.mimeType, 'image/png');
assert.equal((await sharp(normalized.data).metadata()).exif, undefined);
assert.equal(normalized.sha256, createHash('sha256').update(normalized.data).digest('hex'));
await assert.rejects(() => normalizeFeedbackScreenshot(new File([png], 'spoof.jpg', {type: 'image/jpeg'})), /格式不符/);
await assert.rejects(() => normalizeFeedbackScreenshot(new File(['<svg/>'], 'x.svg', {type: 'image/svg+xml'})), /仅支持/);
await assert.rejects(() => normalizeFeedbackScreenshot(new File([new Uint8Array(FEEDBACK_SCREENSHOT_LIMIT + 1)], 'large.png', {type: 'image/png'})), /5MiB/);
const manyPixels = await sharp({create: {width: 4100, height: 4100, channels: 3, background: '#000'}}).png().toBuffer();
await assert.rejects(() => normalizeFeedbackScreenshot(new File([manyPixels], 'large-pixels.png', {type: 'image/png'})));
const frames = Buffer.from([255, 0, 0, 255, 0, 255, 0, 255]);
const animated = await sharp(frames, {raw: {width: 1, height: 2, channels: 4, pageHeight: 1}}).webp({loop: 0, delay: [100, 100]}).toBuffer();
await assert.rejects(() => normalizeFeedbackScreenshot(new File([animated], 'animated.webp', {type: 'image/webp'})), /动画/);
for (const format of ['jpeg', 'webp'] as const) {
  const original = await sharp(png)[format]().toBuffer();
  const saved = await normalizeFeedbackScreenshot(new File([original], `screenshot.${format}`, {type: `image/${format}`}));
  assert.equal((await sharp(saved.data).metadata()).format, 'png');
}

let sent = 0;
const message = {requestId: 'F-mock', event: 'created' as const};
assert.equal(await createWecomFeedbackAdapter(undefined, async () => {sent++;}).deliver(message), 'disabled');
assert.equal(sent, 0);
assert.equal(await createWecomFeedbackAdapter({enabled: true}).deliver(message), 'unconfigured');
assert.equal(await createWecomFeedbackAdapter({enabled: true}, async payload => {
  assert.deepEqual(payload, message); sent++;
}).deliver(message), 'delivered');
assert.equal(await createWecomFeedbackAdapter({enabled: true}, async () => {throw Error('mock offline');}).deliver(message), 'failed');
assert.equal(sent, 1);
console.log('PASS: traceable conservative guidance, ambiguous/manual fallback, metadata/credential exclusion, screenshot validation/metadata stripping and disabled/mock-only WeCom adapter.');
