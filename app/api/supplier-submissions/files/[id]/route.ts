import {internalSupplierFile} from '@/lib/supplier-review';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){return internalSupplierFile(request,(await params).id);}
