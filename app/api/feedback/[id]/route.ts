import {changeFeedback,getFeedback,configuredFeedbackHandlers,feedbackRequestKey,FeedbackApiError,type FeedbackChange} from '@/lib/feedback-db';
import {assertFeedbackText} from '@/lib/feedback';
import {feedbackActor,feedbackBody,feedbackFailure,feedbackJson,verifyFeedbackDelivery} from '../http';
export const runtime='nodejs';
export const dynamic='force-dynamic';
type Context={params:Promise<{id:string}>};
export async function GET(request:Request,{params}:Context){try{
 const user=await feedbackActor(request),handlers=configuredFeedbackHandlers().join(','),{id}=await params,result=await getFeedback(user,id);
 await verifyFeedbackDelivery(request,user,handlers,[id]);return feedbackJson(result);
}catch(error){return feedbackFailure(error);}}

export async function PATCH(request:Request,{params}:Context){try{
 const user=await feedbackActor(request,true),handlers=configuredFeedbackHandlers().join(','),key=feedbackRequestKey(request.headers.get('Idempotency-Key')),{id}=await params;
 const input=JSON.parse((await feedbackBody(request,16000)).toString('utf8')) as FeedbackChange;
 if(input&&typeof input.text==='string')try{assertFeedbackText(input.text);}catch(error){throw new FeedbackApiError(400,error instanceof Error?error.message:'请删除敏感信息');}
 const result=await changeFeedback(user,id,input,key);await verifyFeedbackDelivery(request,user,handlers,[id]);return feedbackJson(result);
}catch(error){return feedbackFailure(error);}}
