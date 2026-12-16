import {catalogProviderQuery,excludedCatalogUrl} from './catalog-source-policy';
// SearchPro service API Key protocol; all credentials stay on the server.
export type SearchProPage={url:string;label:string;snippet:string;date:string;site:string;images:{caption:string;url:string}[]};
export type SearchProResult={query:string;requestId:string;version:string;pages:SearchProPage[];runs?:{purpose:string;provider?:'searchpro'|'serpapi';query:string;requestId:string;pages:number;reused?:boolean}[]};
const string=(value:unknown,max:number)=>typeof value==='string'?value.slice(0,max):'';
export function searchProKey(){return process.env.TENCENT_SEARCHPRO_API_KEY||process.env.TENCENTCLOUD_WSA_APIKEY||'';}
function publicUrl(value:unknown){
 try{const u=new URL(string(value,2000));return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!/^(localhost|0\.|127\.|10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(u.hostname)&&!u.hostname.endsWith('.localhost')?u.href:'';}catch{return '';}
}
function failure(code:string){
 const messages:Record<string,string>={UnauthorizedOperation:'服务密钥无效或没有访问权限',ResourceNotFound:'服务尚未开通，请在腾讯云控制台开通',ResourceUnavailable:'服务不可用，请检查账号余额和服务状态',RequestLimitExceeded:'请求频率或额度受限，请稍后重试',InvalidParameter:'请求参数未被接受，请检查服务版本',InternalError:'腾讯服务暂不可用'};
 return Error('腾讯SearchPro：'+(messages[code.split('.')[0]]||'连接失败、超时或响应无效')+'；未新增资料');
}
export function normalizeSearchPro(raw:unknown,query:string):SearchProResult{
 const response=(raw as any)?.Response;
 if(response?.Error)throw failure(typeof response.Error.Code==='string'?response.Error.Code:'');
 if(!Array.isArray(response?.Pages))throw failure('');
 const pages:SearchProPage[]=[];let excluded=false;
 for(const entry of response.Pages.slice(0,10)){
  let p:any;try{p=typeof entry==='string'?JSON.parse(entry):entry;}catch{continue;}
  const url=publicUrl(p?.url);if(!url||pages.some(x=>x.url===url))continue;
  if(excludedCatalogUrl(url)){excluded=true;continue;}
  const snippet=[string(p?.passage,6000),string(p?.content,6000)].filter((x,i,a)=>x&&a.indexOf(x)===i).join('\n').slice(0,6000);
  if(!snippet)continue;
  // favicon, score and authority_level are site/search metadata, never beer images or ratings.
  const favicon=publicUrl(p.favicon);
  const images=(Array.isArray(p.pics)?p.pics:[]).slice(0,10).flatMap((pic:any)=>{
   const imageUrl=publicUrl(pic?.origin_url);return imageUrl&&!excludedCatalogUrl(imageUrl)&&imageUrl!==favicon?[{caption:string(pic?.caption,300),url:imageUrl}]:[];
  }).filter((pic:{url:string},i:number,a:{url:string}[])=>a.findIndex(x=>x.url===pic.url)===i);
  pages.push({url,label:string(p.title,200)||url,snippet,date:string(p.date,100),site:string(p.site,200),images});
 }
 if(response.Pages.length&&!pages.length&&!excluded)throw failure('');
 return {query,requestId:string(response.RequestId,100),version:string(response.Version,30)||'unknown',pages};
}
async function boundedJson(response:Response){
 const reader=response.body?.getReader();if(!reader)throw failure('');
 const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2000000)throw failure('');chunks.push(value);}}finally{await reader.cancel();}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export async function searchPro(name:string):Promise<SearchProResult>{
 return searchProQuery(`${name} 啤酒 beer brewery ABV Untappd rating country label 酒标`);
}
export async function searchProQuery(query:string,signal?:AbortSignal):Promise<SearchProResult>{
 signal?.throwIfAborted();
 const key=searchProKey();if(!key)throw Error('腾讯SearchPro：尚未配置服务API Key；未新增资料');
 // Each planned query is sent once; provider failures are never retried automatically.
 if(!query.trim()||query.length>500)throw Error('腾讯SearchPro：查询内容无效');
 try{
  const searchQuery=catalogProviderQuery(query);
  const response=await fetch('https://api.wsa.cloud.tencent.com/SearchPro',{method:'POST',headers:{'Content-Type':'application/json; charset=UTF-8',Authorization:`Bearer ${key}`},body:JSON.stringify({Query:searchQuery}),cache:'no-store',redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000)});
  if(!response.ok)throw failure(response.status===401||response.status===403?'UnauthorizedOperation':response.status===429?'RequestLimitExceeded':'InternalError');
  return normalizeSearchPro(await boundedJson(response),searchQuery);
 }catch(error){signal?.throwIfAborted();if(error instanceof Error&&error.message.startsWith('腾讯SearchPro：'))throw error;throw failure('');}
}
