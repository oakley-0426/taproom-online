import {readSupplierFeedbackDetail,changeSupplierFeedback} from '@/lib/supplier-feedback';
export const runtime='nodejs';export const dynamic='force-dynamic';
type Context={params:Promise<{id:string}>};
export async function GET(request:Request,context:Context){return readSupplierFeedbackDetail(request,(await context.params).id);}
export async function PATCH(request:Request,context:Context){return changeSupplierFeedback(request,(await context.params).id);}
