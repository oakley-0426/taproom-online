import {createFeedback,listFeedback,listFeedbackWorkspace,configuredFeedbackHandlers,feedbackRequestKey,FeedbackApiError} from '@/lib/feedback-db';
import {normalizeFeedbackScreenshot} from '@/lib/feedback-image';
import {assertFeedbackText} from '@/lib/feedback';
import {feedbackActor,feedbackBody,feedbackFailure,feedbackJson,verifyFeedbackDelivery} from './http';
export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(request:Request){try{
 const user=await feedbackActor(request),handlers=configuredFeedbackHandlers().join(','),url=new URL(request.url),result=url.searchParams.get('workspace')==='1'?await listFeedbackWorkspace(user,{search:url.searchParams.get('search')||'',status:url.searchParams.get('status')||'',source:url.searchParams.get('source')||'',page:Number(url.searchParams.get('page')||1),unassigned:url.searchParams.get('unassigned')==='1'}):await listFeedback(user);
 await verifyFeedbackDelivery(request,user,handlers,result.feedbacks.map(item=>item.id));return feedbackJson(result);
}catch(error){return feedbackFailure(error);}}

export async function POST(request:Request){try{
 const user=await feedbackActor(request,true),handlers=configuredFeedbackHandlers().join(','),key=feedbackRequestKey(request.headers.get('Idempotency-Key'));
 const contentType=request.headers.get('Content-Type')||'';if(!contentType.toLowerCase().startsWith('multipart/form-data;'))throw new FeedbackApiError(400,'请使用反馈表单提交');
 const body=await feedbackBody(request,6*1024*1024);let form:FormData;
 try{form=await new Response(body,{headers:{'Content-Type':contentType}}).formData();}catch{throw new FeedbackApiError(400,'反馈表单无法读取');}
 for(const key of form.keys())if(!['what','actual','page','screenshot'].includes(key)||form.getAll(key).length>1)throw new FeedbackApiError(400,'反馈表单字段无效或重复');
 const what=form.get('what'),actual=form.get('actual'),page=form.get('page');if(typeof what!=='string'||typeof actual!=='string'||typeof page!=='string')throw new FeedbackApiError(400,'请填写操作、问题和所在板块');
 try{assertFeedbackText(what);assertFeedbackText(actual);}catch(error){throw new FeedbackApiError(400,error instanceof Error?error.message:'请删除敏感信息');}
 const file=form.get('screenshot');let screenshot;
 if(file!==null){if(!(file instanceof File))throw new FeedbackApiError(400,'截图字段无效');try{screenshot=await normalizeFeedbackScreenshot(file);}catch(error){throw new FeedbackApiError(400,error instanceof Error?error.message:'截图无法读取');}}
 request.signal.throwIfAborted();const result=await createFeedback(user,{what,actual,page,...(screenshot?{screenshot}:{})},key);
 await verifyFeedbackDelivery(request,user,handlers,[result.feedback.id]);return feedbackJson(result);
}catch(error){return feedbackFailure(error);}}
