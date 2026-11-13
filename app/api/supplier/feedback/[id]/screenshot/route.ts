import {supplierFeedbackScreenshot} from '@/lib/supplier-feedback';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){return supplierFeedbackScreenshot(request,(await params).id);}
