import {supplierMedia} from '@/lib/identity-media';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{kind:string}>}){return supplierMedia(request,(await params).kind);}
export const PUT=GET;
