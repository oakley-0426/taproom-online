import {purchaseImportActor,getPurchaseImportSource,purchaseImportFailure} from '@/lib/purchase-import-db';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){try{await purchaseImportActor(request);const source=await getPurchaseImportSource((await params).id);await purchaseImportActor(request);return new Response(Buffer.from(source.imageBase64,'base64'),{headers:{'Content-Type':source.mimeType,'Content-Length':String(source.size),'Content-Disposition':'inline','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});}catch(error){return purchaseImportFailure(error);}}
