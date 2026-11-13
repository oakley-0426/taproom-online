import type {Evidence} from './catalog-research';
import type {SearchOutcome} from './catalog-search';
export type SearchProgress={stage:string;message:string;sources?:{url:string;label:string;snippet?:string}[];evidence?:Evidence[];warning?:string;mediaCandidates?:SearchOutcome['mediaCandidates']};
export type SearchProgressHandler=(progress:SearchProgress)=>void;
export type SearchReply={status:number;data:{message?:string;outcome?:SearchOutcome;draftKey?:string;reused?:boolean}};
export async function readSearchResponse(response:Response,onProgress:SearchProgressHandler):Promise<SearchReply>{
 if(!response.headers.get('Content-Type')?.includes('application/x-ndjson'))return {status:response.status,data:await response.json()};
 if(!response.body)throw Error('搜索响应为空，请重试');
 const reader=response.body.getReader(),decoder=new TextDecoder();let pending='',size=0,result:SearchReply|undefined;
 const line=(raw:string)=>{if(!raw.trim())return;const event=JSON.parse(raw);if(result)throw Error('搜索响应顺序错误');if(event.type==='progress')onProgress(event.progress);else if(event.type==='result')result={status:event.status,data:event.data};else throw Error('搜索响应格式错误');};
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>3000000)throw Error('搜索响应过大');pending+=decoder.decode(value,{stream:true});let end;while((end=pending.indexOf('\n'))>=0){line(pending.slice(0,end));pending=pending.slice(end+1);}}pending+=decoder.decode();if(pending.trim())line(pending);if(!result)throw Error('搜索连接中断，填写内容已保留，请重试');return result;}
 finally{await reader.cancel();}
}
