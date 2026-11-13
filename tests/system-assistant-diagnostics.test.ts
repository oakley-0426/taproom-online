import assert from 'node:assert/strict';
import {test} from 'node:test';
import {SYSTEM_ASSISTANT_MODEL_REASONS,isSystemAssistantModelReason} from '../lib/system-assistant-reasons';
import {summarizeSystemAssistantResponse,sanitizeSystemAssistantDiagnostic,type SystemAssistantModelReason} from '../lib/system-assistant-diagnostics';
import {recognizeSystemAssistantIntent,SystemAssistantModelError} from '../lib/system-assistant-tencent';
import {assistantToolDefinitions} from '../lib/system-assistant-tools';
import {createTencentHttpTransport} from '../lib/tap-control-tencent-runtime';
import type {TencentTransport} from '../lib/tap-control-tencent-transport';

const secret='SYNTHETIC_PRIVATE_PAYLOAD_MUST_NOT_SURVIVE';
const env={SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'dedicated',SYSTEM_ASSISTANT_TOKENHUB_REGION:'ap-guangzhou',SYSTEM_ASSISTANT_MODEL:'deepseek/deepseek-v4-flash-vision-exp',SYSTEM_ASSISTANT_TOKENHUB_API_KEY:'SYNTHETIC_DIAGNOSTIC_KEY'};
const tools=assistantToolDefinitions();
const response=()=>({choices:[{index:0,finish_reason:'tool_calls',message:{role:'assistant',content:null as unknown,tool_calls:[{id:'synthetic-id',type:'function',function:{name:'query_inventory',arguments:'{}' as unknown}}]}}]});
const plain=(content:unknown)=>({choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content}}]});
const originalFetch=globalThis.fetch;let realCalls=0;
globalThis.fetch=async()=>{realCalls++;throw Error('External network is forbidden in diagnostic tests');};
const recognize=(raw:unknown,status=200)=>recognizeSystemAssistantIntent({text:'合成库存查询',tools},{env,transport:async()=>({status,body:raw})});
async function failure(raw:unknown,reason:SystemAssistantModelReason,status=200){
 let captured:SystemAssistantModelError|undefined;
 await assert.rejects(()=>recognize(raw,status),error=>{assert(error instanceof SystemAssistantModelError);captured=error;assert.equal(error.reasonCode,reason);assert.equal(error.diagnostic.httpStatus,status);assert(sanitizeSystemAssistantDiagnostic(error.diagnostic));assert(!JSON.stringify(error).includes(secret));return true;});
 return captured!;
}

try{
 await test('reason guard accepts exactly the fixed 17 lowercase categories without coercion',()=>{
  assert.equal(SYSTEM_ASSISTANT_MODEL_REASONS.length,17);assert.equal(new Set(SYSTEM_ASSISTANT_MODEL_REASONS).size,17);assert(Object.isFrozen(SYSTEM_ASSISTANT_MODEL_REASONS));
  for(const reason of SYSTEM_ASSISTANT_MODEL_REASONS)assert(isSystemAssistantModelReason(reason));
  let hooks=0;const hostile={toString(){hooks++;throw Error('must not run');},toJSON(){hooks++;throw Error('must not run');}};
  for(const value of [null,undefined,0,{},hostile,'INVALID_RESPONSE','provider_failed '+secret,secret,'constructor'])assert.equal(isSystemAssistantModelReason(value),false);
  assert.equal(hooks,0);
 });
 await test('summary is fixed-schema primitive metadata and never serializes content arguments reasoning or unknown strings',()=>{
  const raw:any=response();raw.httpStatus=418;raw[secret]=secret;raw.error={message:secret};
  raw.choices[0].finish_reason=secret;const message=raw.choices[0].message;message.content=secret;message.reasoning_content=secret;message.reasoning={text:secret};message.refusal=secret;message.function_call=null;
  const call=message.tool_calls[0];call.id=secret;call.type=secret;call.function.name=secret;call.function.arguments=JSON.stringify({key:secret});
  const summary=summarizeSystemAssistantResponse(raw,201),serialized=JSON.stringify(summary);
  assert.equal(summary.httpStatus,201);assert.equal(summary.validationCheck,'none');assert.equal(summary.callIndex,'absent');assert.equal(summary.callExtraFieldsCount,0);assert.equal(summary.functionExtraFieldsCount,0);assert.equal(summary.finishReason,'unknown');assert.equal(summary.callKind,'unknown');assert.equal(summary.contentType,'string');assert.equal(summary.reasoningContentType,'string');assert.equal(summary.reasoningType,'object');assert.equal(summary.legacyFunctionCallType,'null');
  assert(!serialized.includes(secret));assert(!serialized.includes('418'));assert.equal(Object.getPrototypeOf(summary),null);assert(Object.isFrozen(summary));
  const rebuilt=sanitizeSystemAssistantDiagnostic(summary)!;assert(rebuilt);assert.notEqual(rebuilt,summary);assert.deepEqual(rebuilt,summary);assert(Object.isFrozen(rebuilt));
  for(const value of [undefined,null,'200',NaN,Infinity,-1,0,99,600])assert.equal(summarizeSystemAssistantResponse({},value).httpStatus,null);
  for(const value of [100,201,299,401,429,500,599])assert.equal(summarizeSystemAssistantResponse({},value).httpStatus,value);
 });
 await test('sanitizer rejects unknown fields, incomplete schemas, poisoned values and hooks while rebuilding valid null-prototype data',()=>{
  const good=summarizeSystemAssistantResponse(response(),200);
  const corruptions=[{...good,extra:secret},{...good,version:2},{...good,httpStatus:secret},{...good,httpStatus:600},{...good,choicesCount:3},{...good,toolCallsCount:-1},{...good,finishReason:secret},{...good,contentType:secret},{...good,choiceIndex:secret},{...good,callKind:secret},{...good,validationCheck:secret},{...good,callIndex:secret},{...good,callExtraFieldsCount:3},{...good,functionExtraFieldsCount:-1}];
  const missing:any={...good};delete missing.idType;corruptions.push(missing);
  let hooks=0;const accessor:any={...good};Object.defineProperty(accessor,'contentType',{get(){hooks++;return 'string';}});corruptions.push(accessor);
  const jsonHook={...good,toJSON(){hooks++;return {secret};}};corruptions.push(jsonHook);
  const custom=Object.assign(Object.create({toJSON(){hooks++;return secret;}}),good);corruptions.push(custom);
  for(const value of corruptions)assert.equal(sanitizeSystemAssistantDiagnostic(value),undefined);
  assert.equal(hooks,0);assert(sanitizeSystemAssistantDiagnostic(Object.assign(Object.create(null),good)));
 });
 await test('descriptor inspection never executes getters coercion hooks or Proxy traps at any response level',()=>{
  let hooks=0;
  const getter=(target:object,key:string)=>Object.defineProperty(target,key,{enumerable:true,configurable:true,get(){hooks++;throw Error('getter must not run');}});
  const cases:unknown[]=[getter({},'choices'),Object.create({choices:[secret]}),{toJSON(){hooks++;return secret;}},JSON.parse('{"__proto__":{"polluted":true}}'),JSON.parse('{"constructor":"private"}')];
  for(const position of ['choice','message','calls','call','function','arguments','content']){
   const raw:any=response(),choice=raw.choices[0],message=choice.message,call=message.tool_calls[0];
   if(position==='choice')getter(raw.choices,'0');if(position==='message')getter(choice,'message');if(position==='calls')getter(message,'tool_calls');if(position==='call')getter(message.tool_calls,'0');if(position==='function')getter(call,'function');if(position==='arguments')getter(call.function,'arguments');if(position==='content')getter(message,'content');cases.push(raw);
  }
  const traps={get(){hooks++;throw Error('get');},ownKeys(){hooks++;throw Error('ownKeys');},getPrototypeOf(){hooks++;throw Error('prototype');},getOwnPropertyDescriptor(){hooks++;throw Error('descriptor');}};
  cases.push(new Proxy({},traps));const revoked=Proxy.revocable({},traps);revoked.revoke();cases.push(revoked.proxy);
  for(const position of ['choices','choice','message','calls','call','function']){
   const raw:any=response(),choice=raw.choices[0],message=choice.message,call=message.tool_calls[0];
   if(position==='choices')raw.choices=new Proxy(raw.choices,traps);if(position==='choice')raw.choices[0]=new Proxy(choice,traps);if(position==='message')choice.message=new Proxy(message,traps);if(position==='calls')message.tool_calls=new Proxy(message.tool_calls,traps);if(position==='call')message.tool_calls[0]=new Proxy(call,traps);if(position==='function')call.function=new Proxy(call.function,traps);cases.push(raw);
  }
  const primitiveHook:any={};Object.defineProperty(primitiveHook,Symbol.toPrimitive,{get(){hooks++;throw Error('coercion');}});cases.push(primitiveHook);
  for(const value of cases){const summary=summarizeSystemAssistantResponse(value,200);assert(sanitizeSystemAssistantDiagnostic(summary));assert(!JSON.stringify(summary).includes(secret));}
  assert.equal(sanitizeSystemAssistantDiagnostic(new Proxy({},traps)),undefined);assert.equal(sanitizeSystemAssistantDiagnostic(revoked.proxy),undefined);
  assert.equal(hooks,0);assert.equal(({} as any).polluted,undefined);
 });
 await test('counts saturate without traversing sparse or huge arrays and absent/null/string distinctions are retained',()=>{
  for(const length of [0,1,2,3,0xffffffff]){const raw={choices:new Array(length)};const summary=summarizeSystemAssistantResponse(raw);assert.equal(summary.choicesCount,Math.min(length,2));assert.equal(summary.choiceType,'absent');}
  const raw:any=response();raw.choices[0].message.tool_calls=new Array(0xffffffff);assert.equal(summarizeSystemAssistantResponse(raw).toolCallsCount,2);
  const noContent:any=plain(null);delete noContent.choices[0].message.content;assert.equal(summarizeSystemAssistantResponse(noContent).contentType,'absent');
  assert.equal(summarizeSystemAssistantResponse(plain(null)).contentType,'null');assert.equal(summarizeSystemAssistantResponse(plain('')).contentType,'string');
  assert.equal(summarizeSystemAssistantResponse(plain(undefined)).contentType,'undefined');
 });
 await test('all 17 existing model failure categories remain distinct without relaxing parsing or adding calls',async()=>{
  const reasons=new Set<SystemAssistantModelReason>();
  const check=async(raw:unknown,reason:SystemAssistantModelReason,status=200)=>{await failure(raw,reason,status);reasons.add(reason);};
  await check(null,'invalid_response');await check({choices:[]},'invalid_choices');
  const stop=response();stop.choices[0].finish_reason='stop';await check(stop,'invalid_finish_reason');
  const truncated=response();truncated.choices[0].finish_reason='length';await check(truncated,'truncated');
  const refusal:any=response();refusal.choices[0].message.refusal=secret;await check(refusal,'refusal');
  const multiple=response();multiple.choices[0].message.tool_calls.push(multiple.choices[0].message.tool_calls[0]);await check(multiple,'multiple_actions');
  await check(plain(null),'missing_tool');
  const legacy:any=response();legacy.choices[0].message.function_call=null;await check(legacy,'invalid_tool_call');
  const unknown=response();unknown.choices[0].message.tool_calls[0].function.name=secret;await check(unknown,'unknown_tool');
  const badJson=response();badJson.choices[0].message.tool_calls[0].function.arguments=secret;await check(badJson,'invalid_arguments_json');
  const schema=response();schema.choices[0].message.tool_calls[0].function.arguments=JSON.stringify({execute:true});await check(schema,'invalid_arguments_schema');
  await check(plain(secret),'unsafe_clarification');await check({error:{message:secret}},'provider_failed',429);
  let calls=0;const transport:TencentTransport=async()=>{calls++;return {status:200,body:response()};};
  const early=async(input:any,selected:any,reason:SystemAssistantModelReason)=>{await assert.rejects(()=>recognizeSystemAssistantIntent(input,{env:selected,transport}),error=>{assert(error instanceof SystemAssistantModelError);assert.equal(error.reasonCode,reason);assert.equal(error.diagnostic.httpStatus,null);reasons.add(reason);return true;});};
  await early({text:'合成',tools},{},'disabled');await early({text:'',tools},env,'invalid_input');await early({text:'合成',tools:[]},env,'invalid_tools');await early({text:'合成',tools,conversation:{turns:Array(7).fill('合成')}},env,'invalid_conversation');
  assert.equal(calls,0);assert.deepEqual([...reasons].sort(),[...SYSTEM_ASSISTANT_MODEL_REASONS].sort());
 });
 await test('successful tools and safe clarification expose only structure; status is captured from transport and headers are untouched',async()=>{
  const raw:any=response();raw.httpStatus=secret;raw.choices[0].message.content=secret;raw.choices[0].message.reasoning_content=secret;
  let calls=0,headerReads=0;const result=await recognizeSystemAssistantIntent({text:'合成查询',tools},{env,transport:async request=>{calls++;const payload=JSON.parse(request.body);assert.equal(payload.max_tokens,tools.some(tool=>tool.function.name==='create_purchase_order')?6144:tools.some(tool=>tool.function.name==='plan_operations')?2048:512);assert.equal(payload.tool_choice,'auto');return {status:201,body:raw,get headers(){headerReads++;throw Error('headers must not be read');}};}});
  assert.deepEqual(result.intent,{tool:'query_inventory',args:{}});assert.equal(result.diagnostic.httpStatus,201);assert.equal(result.diagnostic.toolCallsCount,1);assert.equal(result.diagnostic.finishReason,'tool_calls');assert(!JSON.stringify(result).includes(secret));assert.equal(calls,1);assert.equal(headerReads,0);
  const clarified=await recognize(plain('请问需要核对哪项库存？'));assert.equal(clarified.intent.tool,'request_clarification');assert.equal(clarified.diagnostic.finishReason,'stop');assert.equal(clarified.diagnostic.toolCallsType,'absent');assert.equal(clarified.diagnostic.toolCallsCount,null);
  const stopped=response();stopped.choices[0].finish_reason='stop';const stoppedError=await failure(stopped,'invalid_finish_reason');assert.equal(stoppedError.diagnostic.toolCallsCount,1);
  const many=response();many.choices[0].message.tool_calls.push(many.choices[0].message.tool_calls[0]);const multipleError=await failure(many,'multiple_actions');assert.equal(multipleError.diagnostic.toolCallsCount,2);
  for(const status of [401,429,500])await failure({error:{message:secret}},'provider_failed',status);
 });
 await test('every invalid-tool-call subcondition has a fixed check with unchanged bounds and rejection precedence',async()=>{
  const cases:[string,(raw:any)=>void][]=[
   ['role',raw=>{raw.choices[0].message.role=secret;}],
   ['legacy_function_call',raw=>{raw.choices[0].message.function_call=null;}],
   ['tool_calls_type',raw=>{raw.choices[0].message.tool_calls={};}],
   ['content_bounds',raw=>{raw.choices[0].message.content={};}],
   ['content_bounds',raw=>{raw.choices[0].message.content='x'.repeat(8001);}],
   ['call_fields',raw=>{raw.choices[0].message.tool_calls[0][secret]=secret;}],
   ['function_fields',raw=>{raw.choices[0].message.tool_calls[0].function[secret]=secret;}],
   ['call_index',raw=>{raw.choices[0].message.tool_calls[0].index='0';}],
   ['call_type',raw=>{raw.choices[0].message.tool_calls[0].type=secret;}],
   ['call_id',raw=>{raw.choices[0].message.tool_calls[0].id=0;}],
   ['call_id',raw=>{raw.choices[0].message.tool_calls[0].id='';}],
   ['call_id',raw=>{raw.choices[0].message.tool_calls[0].id='x'.repeat(201);}],
   ['function_name',raw=>{raw.choices[0].message.tool_calls[0].function.name=0;}],
   ['function_arguments',raw=>{raw.choices[0].message.tool_calls[0].function.arguments={};}],
   ['function_arguments',raw=>{raw.choices[0].message.tool_calls[0].function.arguments='x'.repeat(8001);}],
  ];
  const seen=new Set<string>();
  for(const [check,mutate] of cases){const raw=response();mutate(raw);assert.equal(summarizeSystemAssistantResponse(raw,200).validationCheck,'none');const error=await failure(raw,'invalid_tool_call');assert.equal(error.diagnostic.validationCheck,check);assert(sanitizeSystemAssistantDiagnostic(error.diagnostic));assert(!JSON.stringify(error.diagnostic).includes(secret));seen.add(check);}
  assert.equal(seen.size,11);
  const boundary=response();boundary.choices[0].message.content='x'.repeat(8000);boundary.choices[0].message.tool_calls[0].id='x'.repeat(200);boundary.choices[0].message.tool_calls[0].function.arguments='{}'+' '.repeat(7998);const accepted=await recognize(boundary);assert.equal(accepted.intent.tool,'query_inventory');assert.equal(accepted.diagnostic.validationCheck,'none');
  const precedence:any=response();precedence.choices[0].message.role='user';precedence.choices[0].message.function_call=null;assert.equal((await failure(precedence,'invalid_tool_call')).diagnostic.validationCheck,'role');
  const fields:any=response();fields.choices[0].message.tool_calls[0][secret]=true;fields.choices[0].message.tool_calls[0].function[secret]=true;assert.equal((await failure(fields,'invalid_tool_call')).diagnostic.validationCheck,'call_fields');
  const wrongFinish=response();wrongFinish.choices[0].finish_reason='stop';assert.equal((await failure(wrongFinish,'invalid_finish_reason')).diagnostic.validationCheck,'none');
 });
 await test('an optional numeric zero call index is discarded while wire diagnostics retain its presence',async()=>{
  const unindexed=await recognize(response());assert.deepEqual(unindexed.intent,{tool:'query_inventory',args:{}});assert.equal(unindexed.diagnostic.callIndex,'absent');assert.equal(unindexed.diagnostic.callExtraFieldsCount,0);
  const indexed:any=response();indexed.choices[0].message.tool_calls[0].index=0;
  const accepted=await recognize(indexed);assert.deepEqual(accepted.intent,unindexed.intent);assert.equal(accepted.diagnostic.validationCheck,'none');assert.equal(accepted.diagnostic.callIndex,'zero');assert.equal(accepted.diagnostic.callExtraFieldsCount,1);assert.equal(accepted.diagnostic.functionExtraFieldsCount,0);assert.equal(indexed.choices[0].message.tool_calls[0].index,0,'the original provider fixture remains unchanged');
  for(const [value,expected] of [[1,'other'],[secret,'invalid'],[null,'invalid']] as const){indexed.choices[0].message.tool_calls[0].index=value;assert.equal(summarizeSystemAssistantResponse(indexed).callIndex,expected);}
  const hidden:any=response();Object.defineProperty(hidden.choices[0].message.tool_calls[0],'index',{value:0,enumerable:false});assert.equal((await recognize(hidden)).diagnostic.callExtraFieldsCount,1);
  indexed.choices[0].message.tool_calls[0][secret]=secret;indexed.choices[0].message.tool_calls[0].function[secret]=secret;indexed.choices[0].message.tool_calls[0].function.extra=secret;
  const summary=summarizeSystemAssistantResponse(indexed,200);assert.equal(summary.callExtraFieldsCount,2);assert.equal(summary.functionExtraFieldsCount,2);assert(!JSON.stringify(summary).includes(secret));assert(sanitizeSystemAssistantDiagnostic(summary));
  const absent=summarizeSystemAssistantResponse({});assert.equal(absent.callExtraFieldsCount,null);assert.equal(absent.functionExtraFieldsCount,null);assert.equal(absent.callIndex,'absent');
 });
 await test('call index rejects every explicit nonzero or nonnumber without coercion and does not relax other tool checks',async()=>{
  for(const index of ['0',null,undefined,true,false,1,-1,0.5,NaN,Infinity,-Infinity,-0,{},[],secret]){
   const raw:any=response();raw.choices[0].message.tool_calls[0].index=index;const error=await failure(raw,'invalid_tool_call');assert.equal(error.diagnostic.validationCheck,'call_index');assert(sanitizeSystemAssistantDiagnostic(error.diagnostic));
  }
  const indexed=()=>{const raw:any=response();raw.choices[0].message.tool_calls[0].index=0;return raw;};
  const multiple=indexed();multiple.choices[0].message.tool_calls.push(structuredClone(multiple.choices[0].message.tool_calls[0]));await failure(multiple,'multiple_actions');
  const extra=indexed();extra.choices[0].message.tool_calls[0][secret]=true;assert.equal((await failure(extra,'invalid_tool_call')).diagnostic.validationCheck,'call_fields');
  const functionExtra=indexed();functionExtra.choices[0].message.tool_calls[0].function.index=0;assert.equal((await failure(functionExtra,'invalid_tool_call')).diagnostic.validationCheck,'function_fields');
  const unknown=indexed();unknown.choices[0].message.tool_calls[0].function.name=secret;await failure(unknown,'unknown_tool');
  const invalidJson=indexed();invalidJson.choices[0].message.tool_calls[0].function.arguments=secret;await failure(invalidJson,'invalid_arguments_json');
  const invalidSchema=indexed();invalidSchema.choices[0].message.tool_calls[0].function.arguments=JSON.stringify({index:0});await failure(invalidSchema,'invalid_arguments_schema');
  const companion=indexed();companion.choices[0].message.content=secret;companion.choices[0].message.reasoning_content=secret;const result=await recognize(companion);assert.deepEqual(result.intent,{tool:'query_inventory',args:{}});assert(!JSON.stringify(result).includes(secret));
  const receipt=indexed();receipt.choices[0].message.tool_calls[0].function={name:'receive_stock',arguments:JSON.stringify({beer:'合成酒款',count:5})};const draft=await recognize(receipt);assert.deepEqual(draft.intent,{tool:'prepare_receipt',args:{beer:'合成酒款',count:5}});assert.equal(Object.hasOwn(draft.intent.args,'index'),false);assert.equal(Object.hasOwn(draft.intent.args,'liters'),false);assert.equal(Object.hasOwn(draft.intent.args,'source'),false);
 });
 await test('transport failures before a response never invent an HTTP status or retry and cancellation stays cancellation',async()=>{
  let calls=0;await assert.rejects(()=>recognizeSystemAssistantIntent({text:'合成',tools},{env,transport:async()=>{calls++;throw Error(secret);}}),error=>{assert(error instanceof SystemAssistantModelError);assert.equal(error.reasonCode,'provider_failed');assert.equal(error.diagnostic.httpStatus,null);assert(!JSON.stringify(error).includes(secret));return true;});assert.equal(calls,1);
  const invalidJson=createTencentHttpTransport(async()=>new Response('{not-json',{status:200,headers:{'Content-Type':'application/json'}}));
  await assert.rejects(()=>recognizeSystemAssistantIntent({text:'合成',tools},{env,transport:invalidJson}),error=>error instanceof SystemAssistantModelError&&error.reasonCode==='provider_failed'&&error.diagnostic.httpStatus===null);
  const aborted=new AbortController();aborted.abort();await assert.rejects(()=>recognizeSystemAssistantIntent({text:'合成',tools,signal:aborted.signal},{env,transport:async()=>{throw Error('must not run');}}),{name:'AbortError'});
 });
 assert.equal(realCalls,0);console.log('PASS: fixed 17 reasons, descriptor-only sanitized structure, malicious-object redaction, unchanged parser branches and status capture; zero real network calls.');
}finally{globalThis.fetch=originalFetch;}
