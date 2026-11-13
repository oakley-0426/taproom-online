import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {createTencentSession,type TencentRequest,type TencentTransport} from '../lib/tap-control-tencent-transport';
import {TapRecognitionError} from '../lib/tap-control-recognition';

const signal=()=>new AbortController().signal;
const request=():TencentRequest=>({service:'tokenhub',url:'https://tokenhub.tencentmaas.com/v1/chat/completions',headers:{'Content-Type':'application/json',Authorization:'Bearer isolated-test-only'},body:'{}'});
const approval={syntheticOnly:true,maxCalls:1} as const;
let calls=0;
const ok:TencentTransport=async()=>{calls++;return {status:200,body:{choices:[]}};};
for(const session of [createTencentSession(),createTencentSession(approval),createTencentSession(undefined,ok),createTencentSession({syntheticOnly:false,maxCalls:1} as any,ok),createTencentSession({syntheticOnly:true,maxCalls:51},ok)]){
 await assert.rejects(()=>session.send(request(),{signal:signal()}),error=>error instanceof TapRecognitionError&&error.code==='disabled');
}
assert.equal(calls,0,'default and invalid sessions cannot call a transport');
{
 let reads=0;const accessor={syntheticOnly:true,get maxCalls(){reads++;return Infinity;}} as const;
 await assert.rejects(()=>createTencentSession(accessor as any,ok).send(request(),{signal:signal()}));assert.equal(reads,0);assert.equal(calls,0);
}
{
 const session=createTencentSession(approval,ok),controller=new AbortController();controller.abort();
 await assert.rejects(()=>session.send(request(),{signal:controller.signal}),{name:'AbortError'});
 assert.equal(session.remainingCalls(),1);
 await assert.rejects(()=>session.send({...request(),url:'https://untrusted.invalid/'},{signal:signal()}));
 await assert.rejects(()=>session.send({...request(),headers:{...request().headers,'X-Business-Inventory':'not allowed'}},{signal:signal()}));
 assert.equal(session.remainingCalls(),1);
 const outcomes=await Promise.allSettled([session.send(request(),{signal:signal()}),session.send(request(),{signal:signal()})]);
 assert.equal(outcomes.filter(result=>result.status==='fulfilled').length,1);assert.equal(calls,1);assert.equal(session.remainingCalls(),0);
}
{
 const controller=new AbortController();let transportSignal:AbortSignal|undefined;
 const session=createTencentSession(approval,async(_request,options)=>{transportSignal=options.signal;return new Promise(()=>{});});
 const pending=session.send(request(),{signal:controller.signal});await Promise.resolve();controller.abort();
 await assert.rejects(()=>pending,{name:'AbortError'});assert(transportSignal?.aborted);assert.equal(session.remainingCalls(),0,'cancelled calls keep their reservation');
}
for(const response of [{status:403,body:{error:{code:403005,message:'SECRET private-IP business text'}}},{status:200,body:{Response:{Error:{Code:'AuthFailure.SignatureFailure',Message:'SECRET'}}}},{status:429,body:{error:{code:'unknown',message:'SECRET'}}}]){
 const session=createTencentSession(approval,async()=>response);
 await assert.rejects(()=>session.send(request(),{signal:signal()}),error=>error instanceof Error&&!error.message.includes('SECRET')&&!error.message.includes('private-IP'));
 assert.equal(session.remainingCalls(),0);
}
for(const code of ['constructor','toString','__proto__']){
 const session=createTencentSession(approval,async()=>({status:500,body:{error:{code,message:'SECRET'}}}));
 await assert.rejects(()=>session.send(request(),{signal:signal()}),error=>error instanceof Error&&error.message==='腾讯识别服务暂不可用，请手动重试');
}
{
 mock.timers.enable({apis:['setTimeout']});let transportSignal:AbortSignal|undefined,attempts=0;
 try{
  const session=createTencentSession(approval,async(_request,options)=>{attempts++;transportSignal=options.signal;return new Promise(()=>{});});
  const pending=session.send(request(),{signal:signal()});await Promise.resolve();mock.timers.tick(15001);
  await assert.rejects(()=>pending,/超时/);assert(transportSignal?.aborted);assert.equal(attempts,1);assert.equal(session.remainingCalls(),0);
 }finally{mock.timers.reset();}
}
{
 const session=createTencentSession(approval,async()=>{throw Error('SECRET provider URL and audio');});
 await assert.rejects(()=>session.send(request(),{signal:signal()}),error=>error instanceof Error&&!error.message.includes('SECRET'));
 assert.equal(session.remainingCalls(),0);
}
{
 const session=createTencentSession(approval,async()=>{throw new TapRecognitionError('invalid_output','SECRET malicious adapter error');});
 await assert.rejects(()=>session.send(request(),{signal:signal()}),error=>error instanceof Error&&!error.message.includes('SECRET'));
}
{
 let received:TencentRequest|undefined;
 const session=createTencentSession(approval,async value=>{received=value;return {status:200,body:{}};});
 const value=request(),pending=session.send(value,{signal:signal()});
 value.url='https://untrusted.invalid/';value.headers.Authorization='Bearer changed';value.headers['X-Private']='SECRET';value.body='changed';
 await pending;assert.equal(received!.url,request().url);assert.equal(received!.headers.Authorization,'Bearer isolated-test-only');assert(!Object.hasOwn(received!.headers,'X-Private'));assert.equal(received!.body,'{}');
 const accessor=request();Object.defineProperty(accessor,'url',{get(){throw Error('SECRET getter');},enumerable:true});
 await assert.rejects(()=>createTencentSession(approval,ok).send(accessor,{signal:signal()}),error=>error instanceof Error&&!error.message.includes('SECRET'));
}
console.log('PASS: Tencent sessions are disabled by default, require injected transport and bounded synthetic allowance, reserve concurrent calls atomically, cancel without retries, restrict targets/headers, and redact provider failures. No real provider call was made.');
