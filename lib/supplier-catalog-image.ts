import {createHash} from 'node:crypto';
import {getDb} from '../scripts/mongo.mjs';
import {catalogReader,sameCatalogReader,catalogFailure} from './supplier-catalog';
import {SupplierIntakeError} from './supplier-intake';
export async function readCatalogImage(request:Request,id:string,imageId:string){try{
 const user=await catalogReader(request),db=await getDb();
 const row=await db.collection('supplier_library').findOne({_id:id as any});
 if(!row||(row.fields?.attachments||[]).every((file:any)=>file.id!==imageId)||!await db.collection('suppliers').findOne({_id:row.supplierId,status:'active'}))throw new SupplierIntakeError('图片不存在或无权查看',404);
 const file=await db.collection('supplier_intake_files').findOne({_id:imageId as any,supplierId:row.supplierId,kind:'product-image'});if(!file)throw new SupplierIntakeError('图片不存在',404);
 const bytes=Buffer.from(file.dataBase64,'base64');if(bytes.length!==file.size||createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw new SupplierIntakeError('图片校验失败',409);
 await sameCatalogReader(request,user);
 return new Response(bytes,{headers:{'Content-Type':file.type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",'Content-Disposition':"inline; filename*=UTF-8''"+encodeURIComponent(file.name)}});
 }catch(error){return catalogFailure(error);}}
