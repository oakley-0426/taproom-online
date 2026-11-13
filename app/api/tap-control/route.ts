import {withProviderBudget,ProviderBudgetError} from '@/lib/provider-budget';
import {actor,sameOrigin} from '@/lib/auth';
import {PermissionError,requirePermissions,type AuthorizedActor} from '@/lib/authorization';
import {readStore} from '@/db/store';
import {can,requiredCommandPermissions} from '@/lib/permissions';
import {recognizeTapText,recognizeTapTextWithAdapter,recognizeTapImage,transcribeTapAudio,tapImageReviewText,TapRecognitionError,TAP_RECOGNITION_LIMITS,type RecognitionResult} from '@/lib/tap-control-recognition';
import {createTapTencentRuntime,parseTapAudioPayload,parseTapImagePayload,reserveTapRecognitionRequest,TapRecognitionRequestError,TAP_CONTROL_REQUEST_BYTES} from '@/lib/tap-control-tencent-runtime';
import {buildTapControlProposal,executableTapCommand,requireTapControlAccess,sameTapControlActor,tapControlIdempotencyKey,TapControlError,validateTapRecognition,verifyTapProposal} from '@/lib/tap-control';
import {POST as executeStoreCommand} from '@/app/api/store/route';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const response=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
async function readInput(r:Request):Promise<Record<string,unknown>>{
 const media=r.headers.get('X-Tap-Control-Media');
 if(media!==null&&media!=='audio'&&media!=='image')throw new TapControlError('媒体请求类型无效');
 const limit=media==='audio'?TAP_CONTROL_REQUEST_BYTES.audio:media==='image'?TAP_CONTROL_REQUEST_BYTES.image:TAP_CONTROL_REQUEST_BYTES.text,declared=Number(r.headers.get('content-length'));
 if(Number.isFinite(declared)&&declared>limit)throw new TapControlError('请求过大',413);
 const reader=r.body?.getReader();
 if(!reader)throw new TapControlError('请求格式错误');
 const decoder=new TextDecoder('utf-8',{fatal:true});let size=0,raw='';
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   size+=value.byteLength;
   if(size>limit){await reader.cancel().catch(()=>{});throw new TapControlError('请求过大',413);}
   try{raw+=decoder.decode(value,{stream:true});}catch{throw new TapControlError('请求格式错误');}
  }
  try{raw+=decoder.decode();const input=JSON.parse(raw);if(!input||typeof input!=='object'||Array.isArray(input))throw Error();return input;}
  catch{throw new TapControlError('请求格式错误');}
 }finally{reader.releaseLock();}
}
function matchAccount(r:Request,user:AuthorizedActor,required=false){
 const requested=r.headers.get('X-Tap-Control-User-Id');
 if((required&&!requested)||(requested&&requested!==user.id))throw new TapControlError('当前账号已变化，请重新载入操作页面',409);
}
async function currentActor(r:Request,prior?:AuthorizedActor){
 const user=await actor(r);
 if(!user)throw new TapControlError('登录已失效，请重新登录',401);
 requireTapControlAccess(user);
 if(prior&&!sameTapControlActor(user,prior))throw new TapControlError('账号或权限已变化，请重新识别',409);
 return user;
}
function errorResponse(error:unknown){
 if(error instanceof ProviderBudgetError)return response({message:error.message},429);
 if(error instanceof PermissionError)return response({message:error.message},403);
 if(error instanceof TapControlError)return response({message:error.message},error.status);
 if(error instanceof TapRecognitionRequestError)return response({message:error.message},error.status);
 if(error instanceof TapRecognitionError)return response({message:error.message},error.code==='invalid_input'?400:503);
 if(error instanceof Error&&error.name==='AbortError')return response({message:'识别已取消；未执行任何操作'},499);
 // Never expose provider responses, connection strings, or driver internals.
 return response({message:'操作暂不可用，请稍后重新识别'},503);
}
export async function GET(r:Request){
 try{
  const user=await currentActor(r);matchAccount(r,user);
  const {revision}=await readStore(user.id);
  const fresh=await currentActor(r,user);
  return response({me:fresh,revision,capabilities:can(fresh,'model.call')?createTapTencentRuntime().capabilities:{text:'local',audio:false,image:false}});
 }catch(error){return errorResponse(error);}
}
export async function POST(r:Request){
 try{
  const user=await currentActor(r);matchAccount(r,user,true);
  if(!sameOrigin(r))return response({message:'来源不匹配'},403);
  const input=await readInput(r);
  const media=r.headers.get('X-Tap-Control-Media');
  if(media!==null&&!(media==='audio'&&input.mode==='transcribe'||media==='image'&&input.mode==='image'))return response({message:'媒体请求类型与操作不匹配'},400);
  if(input.mode==='transcribe'){
   if(media!=='audio'||Object.keys(input).some(key=>!['mode','audio'].includes(key)))return response({message:'语音请求格式错误'},400);
   requirePermissions(user,['model.call']);
   const audio=parseTapAudioPayload(input.audio),runtime=createTapTencentRuntime();
   if(!runtime.audio)return response({message:'语音转写尚未启用，请使用文字输入'},503);
   requirePermissions(await currentActor(r,user),['model.call']);r.signal.throwIfAborted();
   const release=reserveTapRecognitionRequest(user.id,r.headers.get('X-Tap-Control-Request-Id'));
   try{
    const adapter=runtime.audio;
    const transcript=await withProviderBudget(r,'employee:'+user.id,()=>transcribeTapAudio(audio,adapter,{signal:r.signal}));
    const fresh=await currentActor(r,user);requirePermissions(fresh,['model.call']);r.signal.throwIfAborted();
    return response({me:fresh,...transcript});
   }finally{release();}
  }
  if(input.mode==='recognize'||input.mode==='image'){
   const runtime=can(user,'model.call')?createTapTencentRuntime():undefined;let recognized:RecognitionResult;
   if(input.mode==='recognize'){
   if(Object.keys(input).some(key=>!['mode','text'].includes(key))||typeof input.text!=='string'||!input.text.trim()||input.text.length>TAP_RECOGNITION_LIMITS.textCharacters||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(input.text))return response({message:'请提供2000字以内的操作描述'},400);
    if(runtime?.text){
     requirePermissions(await currentActor(r,user),['model.call']);r.signal.throwIfAborted();
     const release=reserveTapRecognitionRequest(user.id,r.headers.get('X-Tap-Control-Request-Id'));
     const adapter=runtime.text,text=input.text;
     try{recognized=validateTapRecognition(await withProviderBudget(r,'employee:'+user.id,()=>recognizeTapTextWithAdapter(text,adapter,{signal:r.signal})));}finally{release();}
    }else recognized=validateTapRecognition(await recognizeTapText(input.text));
   }else{
    if(media!=='image'||Object.keys(input).some(key=>!['mode','image'].includes(key)))return response({message:'图片请求格式错误'},400);
    requirePermissions(user,['model.call']);
    const image=parseTapImagePayload(input.image);
    if(!runtime?.image)return response({message:'图片识别尚未启用，请使用文字输入'},503);
    requirePermissions(await currentActor(r,user),['model.call']);r.signal.throwIfAborted();
    const release=reserveTapRecognitionRequest(user.id,r.headers.get('X-Tap-Control-Request-Id'));
    const adapter=runtime.image;
    try{recognized=validateTapRecognition(await withProviderBudget(r,'employee:'+user.id,()=>recognizeTapImage(image,adapter,{signal:r.signal})));}finally{release();}
   }
   r.signal.throwIfAborted();
   const fresh=await currentActor(r,user);
   if(input.mode==='image'||runtime?.text)requirePermissions(fresh,['model.call']);
   // Images first become editable facts. Only a later text confirmation can sign a business preview.
   if(input.mode==='image'){r.signal.throwIfAborted();return response({me:fresh,provider:recognized.provider,questions:recognized.questions,text:tapImageReviewText(recognized),reviewSource:'structured_candidate'});}
   const snap=await readStore(fresh.id);
   let preview:{questions:string[];proposal?:unknown}={questions:recognized.questions};
   // A model question signals unresolved ambiguity; it can never authorize a proposal.
   if(!recognized.questions.length&&recognized.intent)preview=buildTapControlProposal(snap.state,snap.revision,fresh,recognized.intent);
   if(!preview.questions.length&&!preview.proposal)preview.questions=['请明确一个上枪或下枪操作，并提供桶号或当前酒头。'];
   const finalUser=await currentActor(r,fresh);
   if(runtime?.text)requirePermissions(finalUser,['model.call']);
   return response({me:finalUser,provider:recognized.provider,...preview});
  }
  if(input.mode==='execution_status'){
   if(Object.keys(input).some(key=>!['mode','token'].includes(key)))return response({message:'回执查询只接受原签名'},400);
   const claims=verifyTapProposal(input.token,user),snap=await readStore(user.id);
   requirePermissions(user,requiredCommandPermissions(claims.proposal.action,claims.payload,snap.state,user));
   const saved=snap.state.processed.find(entry=>entry.key===`${user.id}:${tapControlIdempotencyKey(claims.proposal.id)}`),fresh=await currentActor(r,user);
   return response({me:fresh,revision:snap.revision,status:saved?'completed':'not_recorded',safeToRetry:false,...(saved?{result:saved.result}:{})});
  }
  if(input.mode==='execute'){
   if(Object.keys(input).some(key=>!['mode','token','confirmed','scannedCode','connectionConfirmed'].includes(key)))return response({message:'执行请求不能修改确认内容'},400);
   const claims=verifyTapProposal(input.token,user);
   const command=executableTapCommand(claims,input);
   const snap=await readStore(user.id);
   requirePermissions(user,requiredCommandPermissions(command.type,command.payload,snap.state,user));
   const key=tapControlIdempotencyKey(claims.proposal.id);
   const completed=snap.state.processed.some(entry=>entry.key===`${user.id}:${key}`);
   if(!completed&&(claims.proposal.expiresAt<=Date.now()||snap.revision!==claims.proposal.revision))return response({message:'确认已过期或业务状态已变化，请重新识别并确认'},409);
   const headers=new Headers(r.headers);headers.set('Idempotency-Key',key);headers.set('X-Tap-Control-Confirmation',input.token as string);headers.set('Content-Type','application/json');headers.delete('Content-Length');
   const result=await executeStoreCommand(new Request(new URL('/api/store',r.url),{method:'POST',headers,body:JSON.stringify(command)}));
   const data=await result.json();
   if(!result.ok)return response({message:data.message||'执行失败，请重新识别',...(data.mustChangePassword?{mustChangePassword:true}:{})},result.status);
   try{const fresh=await currentActor(r,user);return response({me:fresh,revision:data.revision,result:data.result});}
   catch(error){if(error instanceof TapControlError||error instanceof PermissionError)return response({message:'操作已完成；当前账号或权限已变化，请重新载入核对结果'},error instanceof PermissionError?403:error.status);throw error;}
  }
  return response({message:'不支持的操作模式'},400);
 }catch(error){return errorResponse(error);}
}
