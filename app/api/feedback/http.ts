import {actor,sameOrigin} from '@/lib/auth';
import {PermissionError,type AuthorizedActor} from '@/lib/authorization';
import {configuredFeedbackHandlers,verifyFeedbackVisibility,FeedbackApiError} from '@/lib/feedback-db';

export const feedbackJson=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
export function feedbackFailure(error:unknown){
 if(error instanceof FeedbackApiError)return feedbackJson({message:error.message},error.status);
 if(error instanceof PermissionError)return feedbackJson({message:error.message},403);
 if(error instanceof SyntaxError)return feedbackJson({message:'请求格式错误'},400);
 return feedbackJson({message:'反馈暂不可用，请保留输入后重试'},503);
}
export async function feedbackActor(request:Request,write=false){
 if(write&&!sameOrigin(request))throw new FeedbackApiError(403,'来源不匹配');
 const user=await actor(request);if(!user)throw new FeedbackApiError(401,'请先登录');
 if(user.mustChangePassword)throw new PermissionError('请先修改初始密码');
 const expected=request.headers.get('X-Feedback-User-Id');if(expected&&expected!==user.id)throw new FeedbackApiError(409,'登录账号已变化，请刷新后重新核对');
 return user;
}
const identity=(user:AuthorizedActor)=>JSON.stringify([user.id,user.passwordVersion,user.permissionVersion,user.mustChangePassword,user.isDeveloper,user.feedbackSupportLead,user.permissions]);
export async function verifyFeedbackDelivery(request:Request,user:AuthorizedActor,handlers:string,ids:string[]=[]){
 const fresh=await feedbackActor(request);
 if(identity(fresh)!==identity(user)||configuredFeedbackHandlers().join(',')!==handlers)throw new PermissionError('权限或处理人员配置已变化，请刷新后重试');
 await verifyFeedbackVisibility(fresh,ids);
}
/** Enforce the actual streamed byte budget; Content-Length is only a fast check. */
export async function feedbackBody(request:Request,limit:number){
 if(Number(request.headers.get('Content-Length')||0)>limit)throw new FeedbackApiError(413,'请求过大');
 const reader=request.body?.getReader();if(!reader)throw new FeedbackApiError(400,'请求内容不能为空');
 const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw new FeedbackApiError(413,'请求过大');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
 return Buffer.concat(chunks);
}
