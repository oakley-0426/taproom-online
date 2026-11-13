import {configuredFeedbackHandlers,listFeedbackNotifications,markFeedbackNotificationsRead} from '@/lib/feedback-db';
import {feedbackActor,feedbackBody,feedbackFailure,feedbackJson,verifyFeedbackDelivery} from '../http';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request){try{
 const user=await feedbackActor(request),handlers=configuredFeedbackHandlers().join(','),result=await listFeedbackNotifications(user);
 await verifyFeedbackDelivery(request,user,handlers,[...new Set<string>(result.notifications.map((item:{feedbackId:string})=>item.feedbackId))]);return feedbackJson(result);
}catch(error){return feedbackFailure(error);}}
export async function PATCH(request:Request){try{
 const user=await feedbackActor(request,true),handlers=configuredFeedbackHandlers().join(','),input=JSON.parse((await feedbackBody(request,16000)).toString('utf8'));
 const result=await markFeedbackNotificationsRead(user,input?.ids);await verifyFeedbackDelivery(request,user,handlers,[...new Set<string>(result.notifications.map((item:{feedbackId:string})=>item.feedbackId))]);return feedbackJson(result);
}catch(error){return feedbackFailure(error);}}
