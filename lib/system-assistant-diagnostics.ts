import {types} from 'node:util';
export {isSystemAssistantModelReason} from './system-assistant-reasons';
export type {SystemAssistantModelReason} from './system-assistant-reasons';

const valueTypes=['absent','null','undefined','object','array','string','number','boolean','invalid'] as const;
type ValueType=typeof valueTypes[number];
const finishReasons=['absent','null','stop','tool_calls','length','content_filter','function_call','unknown','invalid'] as const;
type FinishReason=typeof finishReasons[number];
const indices=['absent','zero','other','invalid'] as const;
type ChoiceIndex=typeof indices[number];
const callKinds=['absent','function','unknown','invalid'] as const;
type CallKind=typeof callKinds[number];
const validationChecks=['none','role','legacy_function_call','tool_calls_type','content_bounds','call_fields','function_fields','call_index','call_type','call_id','function_name','function_arguments'] as const;
export type SystemAssistantValidationCheck=typeof validationChecks[number];
type Count=0|1|2|null;
const typeFields=['responseType','errorType','choicesType','choiceType','messageType','contentType','reasoningContentType','reasoningType','refusalType','legacyFunctionCallType','toolCallsType','callType','functionType','functionNameType','idType','argumentsType'] as const;
type TypeField=typeof typeFields[number];
/** Counts saturate at two: two means two or more. No submitted/provider text survives. */
export type SystemAssistantDiagnostic=Readonly<{
 version:1;httpStatus:number|null;choicesCount:Count;toolCallsCount:Count;callExtraFieldsCount:Count;functionExtraFieldsCount:Count;
 choiceIndex:ChoiceIndex;callIndex:ChoiceIndex;finishReason:FinishReason;callKind:CallKind;validationCheck:SystemAssistantValidationCheck;
}&Record<TypeField,ValueType>>;
const keys=['version','httpStatus',...typeFields,'choicesCount','toolCallsCount','callExtraFieldsCount','functionExtraFieldsCount','choiceIndex','callIndex','finishReason','callKind','validationCheck'] as const;
const absent=Symbol('absent');
type Descriptors=Record<string,PropertyDescriptor>;

/** Do not run accessors, Proxy traps, inherited hooks or toJSON while inspecting data. */
function data(value:unknown,array=false):Descriptors|undefined {
 if(!value||typeof value!=='object'||types.isProxy(value))return;
 if(Array.isArray(value)!==array)return;
 const prototype=Object.getPrototypeOf(value);
 if(array?prototype!==Array.prototype:prototype!==Object.prototype&&prototype!==null)return;
 const descriptors=Object.getOwnPropertyDescriptors(value);
 for(const key of Reflect.ownKeys(descriptors)){
  if(typeof key!=='string'||['__proto__','prototype','constructor','toJSON'].includes(key))return;
  const descriptor=descriptors[key];
  if(!Object.hasOwn(descriptor,'value'))return;
  if(array&&key!=='length'&&!/^(?:0|[1-9][0-9]*)$/.test(key))return;
 }
 return descriptors;
}
function own(descriptors:Descriptors|undefined,key:string):unknown {
 return descriptors&&Object.hasOwn(descriptors,key)?descriptors[key].value:absent;
}
function kind(value:unknown):ValueType {
 if(value===absent)return 'absent';
 if(value===null)return 'null';
 if(value===undefined)return 'undefined';
 if(typeof value==='string'||typeof value==='number'||typeof value==='boolean')return typeof value as 'string'|'number'|'boolean';
 if(typeof value!=='object'||types.isProxy(value))return 'invalid';
 if(Array.isArray(value))return data(value,true)?'array':'invalid';
 return data(value)?'object':'invalid';
}
function count(value:unknown):Count {
 const descriptors=data(value,true);if(!descriptors)return null;
 const length=own(descriptors,'length');
 return typeof length==='number'&&Number.isSafeInteger(length)&&length>=0?Math.min(length,2) as 0|1|2:null;
}
function finish(value:unknown):FinishReason {
 if(value===absent)return 'absent';if(value===null)return 'null';
 if(typeof value!=='string')return 'invalid';
 return (finishReasons as readonly string[]).includes(value)&&!['absent','null','unknown','invalid'].includes(value)?value as FinishReason:'unknown';
}
function extraFields(value:unknown,allowed:readonly string[]):Count {
 const descriptors=data(value);if(!descriptors)return null;
 return Math.min(Object.keys(descriptors).filter(key=>!allowed.includes(key)).length,2) as 0|1|2;
}
function index(value:unknown):ChoiceIndex {
 return value===absent?'absent':typeof value==='number'&&Number.isSafeInteger(value)?value===0?'zero':'other':'invalid';
}
function callKind(value:unknown):CallKind {
 return value===absent?'absent':typeof value!=='string'?'invalid':value==='function'?'function':'unknown';
}
function status(value:unknown):number|null {
 return typeof value==='number'&&Number.isInteger(value)&&value>=100&&value<=599?value:null;
}
function immutable(fields:Record<string,unknown>):SystemAssistantDiagnostic {
 return Object.freeze(Object.assign(Object.create(null),fields)) as SystemAssistantDiagnostic;
}
export function summarizeSystemAssistantResponse(raw:unknown,httpStatus:unknown=null):SystemAssistantDiagnostic {
 const response=data(raw),choices=own(response,'choices'),choice=own(data(choices,true),'0');
 const choiceData=data(choice),message=own(choiceData,'message'),messageData=data(message);
 const calls=own(messageData,'tool_calls'),call=own(data(calls,true),'0'),callData=data(call);
 const fn=own(callData,'function'),functionData=data(fn);
 return immutable({
  version:1,httpStatus:status(httpStatus),validationCheck:'none',responseType:kind(raw),errorType:kind(own(response,'error')),
  choicesType:kind(choices),choicesCount:count(choices),choiceType:kind(choice),choiceIndex:index(own(choiceData,'index')),
  messageType:kind(message),finishReason:finish(own(choiceData,'finish_reason')),
  contentType:kind(own(messageData,'content')),reasoningContentType:kind(own(messageData,'reasoning_content')),
  reasoningType:kind(own(messageData,'reasoning')),refusalType:kind(own(messageData,'refusal')),
  legacyFunctionCallType:kind(own(messageData,'function_call')),toolCallsType:kind(calls),toolCallsCount:count(calls),
  callType:kind(call),callKind:callKind(own(callData,'type')),callIndex:index(own(callData,'index')),functionType:kind(fn),
  callExtraFieldsCount:extraFields(call,['id','type','function']),functionExtraFieldsCount:extraFields(fn,['name','arguments']),
  functionNameType:kind(own(functionData,'name')),idType:kind(own(callData,'id')),argumentsType:kind(own(functionData,'arguments')),
 });
}
/** Rebuild the complete fixed schema; never trust a diagnostic object or its JSON hooks. */
export function sanitizeSystemAssistantDiagnostic(value:unknown):SystemAssistantDiagnostic|undefined {
 const source=data(value);if(!source)return;
 const actual=Object.keys(source);
 if(actual.length!==keys.length||actual.some(key=>!(keys as readonly string[]).includes(key)))return;
 if(own(source,'version')!==1)return;
 const httpStatus=own(source,'httpStatus');if(httpStatus!==null&&status(httpStatus)!==httpStatus)return;
 for(const field of typeFields){const item=own(source,field);if(typeof item!=='string'||!(valueTypes as readonly string[]).includes(item))return;}
 for(const field of ['choicesCount','toolCallsCount','callExtraFieldsCount','functionExtraFieldsCount']){const item=own(source,field);if(item!==null&&item!==0&&item!==1&&item!==2)return;}
 for(const [field,allowed] of [['choiceIndex',indices],['callIndex',indices],['finishReason',finishReasons],['callKind',callKinds],['validationCheck',validationChecks]] as const){const item=own(source,field);if(typeof item!=='string'||!(allowed as readonly string[]).includes(item))return;}
 const result:Record<string,unknown>=Object.create(null);
 for(const key of keys)result[key]=own(source,key);
 return immutable(result);
}
