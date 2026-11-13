import {randomUUID} from 'node:crypto';
import {GridFSBucket,type Db} from 'mongodb';
import {IMAGE_STORAGE_LIMIT,type prepareBeerImage} from './beer-image-storage';
type PreparedImage=Awaited<ReturnType<typeof prepareBeerImage>>;
export async function stageBeerImage(db:Db,prepared:PreparedImage,metadata:Record<string,unknown>){
 const {bytes,...image}=prepared,id=randomUUID(),bucket=new GridFSBucket(db,{bucketName:'beer_image_files'});
 const stream=bucket.openUploadStream(String(metadata.filename||id),{metadata:{mime:image.mime}});
 try{await new Promise<void>((resolve,reject)=>{stream.once('finish',resolve);stream.once('error',reject);stream.end(bytes);});}
 catch(error){await stream.abort().catch(()=>{});await bucket.delete(stream.id).catch(()=>{});throw error;}
 return {_id:id as any,fileId:stream.id,...image,...metadata};
}
export async function storeBeerImage(db:Db,prepared:PreparedImage,metadata:Record<string,unknown>,beforePublish?:()=>Promise<void>,publish?:(document:Awaited<ReturnType<typeof stageBeerImage>>)=>Promise<void>){
 const document=await stageBeerImage(db,prepared,metadata);
 try{await beforePublish?.();if(publish)await publish(document);else await db.collection('beer_images').insertOne(document);}
 catch(e){await new GridFSBucket(db,{bucketName:'beer_image_files'}).delete(document.fileId);throw e;}
 return {imageUrl:'/api/beer-images/'+document._id,mime:document.mime,size:document.size,width:document.width,height:document.height,quality:document.quality};
}
export async function readBeerImageBytes(db:Db,image:any){
 if(typeof image.base64==='string')return Buffer.from(image.base64,'base64');
 if(!image.fileId)throw Error('图片文件不存在');
 const stream=new GridFSBucket(db,{bucketName:'beer_image_files'}).openDownloadStream(image.fileId),chunks:Buffer[]=[];let size=0;
 for await(const chunk of stream){size+=chunk.length;if(size>IMAGE_STORAGE_LIMIT){stream.destroy();throw Error('图片超过20MB');}chunks.push(chunk);}
 return Buffer.concat(chunks);
}
