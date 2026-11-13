import {purchaseImportActor,getPurchaseImportSource,purchaseImportResponse,purchaseImportFailure,purchaseImportSourceView,purchaseImportRegisteredView} from '@/lib/purchase-import-db';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){try{await purchaseImportActor(request);const source=await getPurchaseImportSource((await params).id);await purchaseImportActor(request);return purchaseImportResponse({source:purchaseImportSourceView(source),registered:purchaseImportRegisteredView(source)});}catch(error){return purchaseImportFailure(error);}}
