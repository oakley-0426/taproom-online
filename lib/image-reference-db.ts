import type {ClientSession, Db} from 'mongodb';

// Uploading publishes an asset; saving a business reference must verify that
// asset in the same transaction as the reference, including legacy images.
export async function validateLocalImageReferences(db: Db, values: unknown[], session?: ClientSession) {
  const urls = [...new Set(values.filter((value): value is string => typeof value === 'string' && value.startsWith('/api/beer-images/')))];
  for (const url of urls) {
    const id = url.slice('/api/beer-images/'.length);
    if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('图片地址无效');
    const image = await db.collection('beer_images').findOne({_id: id as any}, {session});
    if (!image) throw Error('图片已不存在，请重新上传或选择');
    if (image.fileId) {
      const file = await db.collection('beer_image_files.files').findOne({_id: image.fileId, length: image.size}, {session});
      if (!file || !Number.isSafeInteger(file.length) || file.length <= 0 || file.length > 20 * 1024 * 1024 || !Number.isSafeInteger(file.chunkSize) || file.chunkSize <= 0) throw Error('图片原文件已不可用，请重新上传');
      let n = 0;
      for await (const chunk of db.collection('beer_image_files.chunks').find({files_id: image.fileId}, {session}).sort({n: 1})) {
        const expected = Math.min(file.chunkSize, file.length - n * file.chunkSize);
        if (chunk.n !== n || expected <= 0 || typeof chunk.data?.length !== 'function' || chunk.data.length() !== expected) throw Error('图片原文件分块损坏，请重新上传');
        n++;
      }
      if (n !== Math.ceil(file.length / file.chunkSize)) throw Error('图片原文件分块缺失，请重新上传');
    } else {
      if(typeof image.base64!=='string'||!image.base64||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image.base64))throw Error('图片原文件已不可用，请重新上传');
      const bytes=Buffer.from(image.base64,'base64');
      if(!bytes.length||bytes.length>20*1024*1024||image.size!==undefined&&image.size!==bytes.length)throw Error('图片原文件已损坏，请重新上传');
    }
  }
}
