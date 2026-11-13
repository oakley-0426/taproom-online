import type {SearchProResult} from './tencent-searchpro';
import {mediaUrl} from './catalog-media';
export async function serpApiQuery(query:string,signal?:AbortSignal):Promise<SearchProResult>{
 const started=Date.now();let phase='connect';
 const key=process.env.SERPAPI_API_KEY?.trim();if(!key)throw Error('SerpApi：尚未配置服务密钥');
 const images=/beer (?:label logo artwork image|can bottle product photo)$/.test(query);
 // Image discovery starts with the complete beer/brewery identity, not packaging terms.
 const term=images?query.replace(/ beer (?:label logo artwork image|can bottle product photo)$/,''):query;
 const url=new URL('https://serpapi.com/search.json');
 for(const [k,v] of Object.entries({engine:images?'google_images':'google',q:term,hl:'en',gl:'us',api_key:key}))url.searchParams.set(k,v);
 try{
  signal?.throwIfAborted();const response=await fetch(url,{cache:'no-store',redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(90000)]):AbortSignal.timeout(90000)});
  if(!response.ok)throw Error(response.status===429?'SerpApi：请求频率或额度受限':'SerpApi：服务暂不可用，请检查密钥与账户');
  phase='read';const reader=response.body?.getReader();if(!reader)throw Error('SerpApi：服务返回了空响应');const chunks:Uint8Array[]=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>2000000)throw Error('SerpApi：搜索响应超过读取大小限制');chunks.push(value);}}finally{await reader.cancel();}
  phase='parse';let data;try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('SerpApi：服务返回的内容不是有效JSON');}
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('SerpApi：搜索响应结构无效');
  if(data.error&&!/hasn.t returned any results/i.test(String(data.error)))throw Error('SerpApi：搜索未完成，请检查账户额度与服务状态');
  const pages:SearchProResult['pages']=[];
  for(const item of (images?data.images_results:data.organic_results)||[]){
   const source=mediaUrl(typeof item.link==='string'?item.link:'');if(!source)continue;
   const title=typeof item.title==='string'?item.title.slice(0,300):'',snippet=typeof item.snippet==='string'?item.snippet.slice(0,6000):title;
   const image=images&&typeof item.original==='string'?mediaUrl(item.original):'';
   const existing=pages.find(p=>p.url===source);
   if(existing){if(image&&!existing.images.some(m=>m.url===image))existing.images.push({url:image,caption:title});continue;}
   if(pages.length>=20)continue;
   pages.push({url:source,label:title||source,snippet:snippet||title,date:'',site:typeof item.source==='string'?item.source:'',images:image?[{url:image,caption:title}]:[]});
  }
  return {query:term,requestId:String(data.search_metadata?.id||'').slice(0,100),version:'serpapi-google',pages};
 }catch(error){
  signal?.throwIfAborted();
  const failure=error as {name?:string;cause?:{code?:string}};
  const code=['UND_ERR_CONNECT_TIMEOUT','ENOTFOUND','EAI_AGAIN','ECONNRESET','ECONNREFUSED'].includes(failure?.cause?.code||'')?failure.cause!.code:undefined;
  console.warn('SerpApi request failed',{phase,elapsedMs:Date.now()-started,timeout:failure?.name==='TimeoutError',code});
  if(error instanceof Error&&error.message.startsWith('SerpApi：'))throw error;
  if(failure?.name==='TimeoutError')throw Error('SerpApi：搜索等待超过90秒，请稍后重新搜索');
  if(code==='UND_ERR_CONNECT_TIMEOUT')throw Error('SerpApi：建立网络连接超时，请稍后重新搜索');
  if(code==='ENOTFOUND'||code==='EAI_AGAIN')throw Error('SerpApi：域名解析失败，请检查服务器网络');
  throw Error('SerpApi：网络连接失败或响应中断，请稍后重新搜索');
 }
}
