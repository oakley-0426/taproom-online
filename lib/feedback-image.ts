import sharp from 'sharp';
import {createHash} from 'node:crypto';

export const FEEDBACK_SCREENSHOT_LIMIT = 5 * 1024 * 1024;
export async function normalizeFeedbackScreenshot(file: File): Promise<{data: Buffer; mimeType: 'image/png'; sha256: string}> {
  if (!file.size || file.size > FEEDBACK_SCREENSHOT_LIMIT) throw Error('截图须为1字节至5MiB');
  const allowed = {'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp'} as const;
  if (!Object.hasOwn(allowed, file.type)) throw Error('截图仅支持静态JPEG、PNG、WebP');
  const input = Buffer.from(await file.arrayBuffer());
  const image = sharp(input, {limitInputPixels: 16_000_000, animated: true});
  const meta = await image.metadata();
  if (meta.format !== allowed[file.type as keyof typeof allowed] || !meta.width || !meta.height || (meta.pages || 1) > 1) {
    throw Error('截图内容与格式不符，或包含动画');
  }
  // Re-encoding removes EXIF/XMP, original filename and other incidental metadata.
  const data = await sharp(input, {limitInputPixels: 16_000_000}).rotate().png().toBuffer();
  if (data.length > FEEDBACK_SCREENSHOT_LIMIT) throw Error('处理后的截图超过5MiB，请裁剪后重试');
  return {data, mimeType: 'image/png', sha256: createHash('sha256').update(data).digest('hex')};
}
