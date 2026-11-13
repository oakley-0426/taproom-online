import {configuredFeedbackHandlers,feedbackScreenshot} from '@/lib/feedback-db';
import {feedbackActor,feedbackFailure,verifyFeedbackDelivery} from '../../http';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){try{
 const user=await feedbackActor(request),handlers=configuredFeedbackHandlers().join(','),{id}=await params,bytes=await feedbackScreenshot(user,id);
 await verifyFeedbackDelivery(request,user,handlers,[id]);return new Response(bytes,{headers:{'Content-Type':'image/png','Content-Length':String(bytes.length),'Content-Disposition':'inline; filename="feedback-screenshot.png"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});
}catch(error){return feedbackFailure(error);}}
