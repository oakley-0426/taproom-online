import {readCatalogImage} from '@/lib/supplier-catalog-image';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{id:string;imageId:string}>}){const {id,imageId}=await params;return readCatalogImage(request,id,imageId);}
