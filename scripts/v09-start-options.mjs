// These records contain only explicit references to already-approved service
// sources. Credentials remain in those protected sources and are never copied.
import path from 'node:path';
import {supportedModelNames,supportedImageModelNames} from './local-trial-config.mjs';
export function savedOperationsArguments(record){
 if(!record||record.schema!=='taproom-v09-start-options-v1'||Object.keys(record).some(key=>!['schema','arguments'].includes(key))||!Array.isArray(record.arguments))throw Error('0.9服务来源记录无效，请重新核对受控启动参数。');
 const allowed=new Set(['--approved-model-config','--approved-voice-config','--approved-asr-config','--approved-search-config','--approved-search-environment','--model','--image-model','--research-model']);
 const args=record.arguments,seen=new Set();
 for(let index=0;index<args.length;index++){
  const flag=args[index];if(seen.has(flag))throw Error('0.9服务来源记录不能重复指定服务参数。');seen.add(flag);if(flag==='--enable-model')continue;
  if(!allowed.has(flag)||typeof args[index+1]!=='string'||!args[index+1]||args[index+1].startsWith('--'))throw Error('0.9服务来源记录只能包含原受控服务参数。');
  const value=args[index+1];
  if(flag==='--model'||flag==='--image-model'||flag==='--research-model'){
   if(!(flag==='--image-model'?supportedImageModelNames:supportedModelNames).includes(value))throw Error('0.9服务来源记录须明确保留已支持的模型型号。');
  }else if(!path.isAbsolute(value)||path.resolve(value)!==value||/[\u0000-\u001f\u007f]/.test(value))throw Error('0.9服务来源记录须使用受控来源的绝对路径。');
  index++;
 }
 if(seen.has('--approved-model-config')&&seen.has('--approved-voice-config')||seen.has('--approved-search-config')&&seen.has('--approved-search-environment'))throw Error('0.9服务来源记录存在冲突来源。');
 return ['start',...args];
}
