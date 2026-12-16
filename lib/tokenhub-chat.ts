// TokenHub uses provider-specific controls to disable reasoning without changing model IDs.
export function researchModelParameters(model:string):{thinking:{type:'disabled'}}|{reasoning_effort:'none'}{
 return /^(?:deepseek\/)?deepseek(?:-|$)/i.test(model)?{thinking:{type:'disabled'}}:{reasoning_effort:'none'};
}
// The exact Flash service ID rejects response_format. JSON/schema validation
// remains local; other model IDs retain their existing JSON-object request.
export function jsonObjectResponseParameters(model:string):{response_format?:{type:'json_object'}}{
 return model==='deepseek/deepseek-flash'?{}:{response_format:{type:'json_object'}};
}
class ModelCallError extends Error{
 constructor(message:string,readonly limited=false){super(message);}
}
// Catch only a sanitized provider error. User and publisher text never
// controls the decision to suppress subsequent model calls.
export const modelCallLimited=(error:unknown)=>error instanceof ModelCallError&&error.limited;
const modelFailure=(message:string,limited=false)=>new ModelCallError(`腾讯研究：${message}；填写内容已保留，未新增资料`,limited);
function modelHttpFailure(status:number,rawCode:unknown){
 const code=typeof rawCode==='string'||typeof rawCode==='number'?String(rawCode):'';
 const messages:Record<string,string>={
  '403005':'当前应用出口 IP 不在 TokenHub API Key 白名单中，请在腾讯云 TokenHub → API Key 管理更新白名单（403005）',
  '403002':'API Key 未获准访问该模型，请检查 TokenHub Key 的可访问范围（403002）',
  '401006':'服务 ID 不存在或与模型不匹配，请核对 TokenHub 在线推理中的模型调用 ID、所在地域与 API Key 可访问范围（401006）',
  '401007':'模型未开通可用额度，请检查 TokenHub 在线推理服务（401007）',
  '401008':'模型免费额度已用完，请检查 TokenHub 在线推理服务（401008）',
  '403004':'TokenHub 账号余额不足或服务已隔离，请检查余额和服务状态（403004）',
  '400004':'模型或服务 ID 不存在，请检查服务端模型配置（400004）',
  '400003':'研究资料超出模型上下文限制，请减少辅助资料（400003）',
 };
 // Never expose the upstream message: it may contain a credential, IP or submitted content.
 const fallback=status===401?'模型 API Key 无效、过期或已禁用，请检查 TokenHub Key':status===403?'模型访问被拒绝，请检查 TokenHub 权限与白名单':status===402?'模型可用额度或余额不足，请检查 TokenHub 服务状态':status===429?'模型请求频率或额度受限，请稍后手动重试':status===400?'模型请求参数未被接受，请检查服务端模型配置':status===504?'模型响应超时，请稍后手动重试':'模型服务暂不可用，请稍后手动重试';
 return modelFailure(messages[code]||`${fallback}（HTTP ${status}）`,status===402||status===429||['401007','401008','403004'].includes(code));
}
async function modelResponse(response:Response){
 const reader=response.body?.getReader();if(!reader)throw modelFailure('模型响应为空');
 const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1000000)throw modelFailure('模型响应超过大小限制');chunks.push(value);}}
 finally{await reader.cancel();}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw modelFailure('模型响应不是有效 JSON');}
}
export async function chat(url:string,key:string,body:unknown,signal?:AbortSignal){
 signal?.throwIfAborted();const timeout=AbortSignal.timeout(120000);
 try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(key?{Authorization:`Bearer ${key}`}:{})},body:JSON.stringify(body),cache:'no-store',redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout});
 let data;try{data=await modelResponse(r);}catch(error){if(!r.ok)throw modelHttpFailure(r.status,undefined);throw error;}
 if(!r.ok)throw modelHttpFailure(r.status,data?.error?.code);return data;
 }catch(error){signal?.throwIfAborted();if(error instanceof ModelCallError)throw error;if(timeout.aborted||(error instanceof Error&&error.name==='TimeoutError'))throw modelFailure('模型请求超时，请稍后手动重试');throw modelFailure('无法连接模型服务，请检查应用网络或代理设置');}
}
