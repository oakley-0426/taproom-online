import {sameOrigin} from './auth';
import {readPurchaseImportBody} from './purchase-import-db';
import {PermissionError} from './authorization';
import {supplierReply,SupplierIntakeError} from './supplier-intake';
export async function requestBody(request:Request){
 if(!sameOrigin(request))throw new SupplierIntakeError('来源不匹配',403);
 const key=request.headers.get('Idempotency-Key');
 if(!key||key.length>120)throw new SupplierIntakeError('请使用有效请求标识');
 const input=JSON.parse((await readPurchaseImportBody(request,12*1024*1024)).toString('utf8'));
 return {input,key};
}
export function bookingError(e:unknown){
 if(e instanceof SyntaxError)return supplierReply({message:'请求格式无效'},400);
 const status=e instanceof PermissionError?403:e instanceof SupplierIntakeError?e.status:e instanceof Error&&/mongo|network|connection|transaction/i.test(e.name)?503:400;
 return supplierReply({message:status===503?'保存结果待核对，可安全重试原请求':e instanceof Error?e.message:'付款单未能读取'},status);
}
