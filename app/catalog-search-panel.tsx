'use client';
import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {parseNames} from '@/lib/catalog-name-input';
import {observe,observationFetch,observationId} from './operations-observation-client';
type Job={name:string;quantity?:number;key:string;state:'waiting'|'running'|'done'|'error';message?:string};
export default function CatalogSearchPanel({onUpdated,onRunning,disabled=false}:{onUpdated:()=>Promise<void>;onRunning:(busy:boolean)=>void;disabled?:boolean}){
 const [text,setText]=useState(''),[configured,setConfigured]=useState<boolean|null>(null),[provider,setProvider]=useState(''),[modelConfigured,setModelConfigured]=useState(false),[jobs,setJobs]=useState<Job[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const jobRef=useRef<Job[]>([]),runningRef=useRef(false);
 useEffect(()=>{fetch('/api/catalog/search',{cache:'no-store'}).then(async r=>{if(r.ok){const data=await r.json();setConfigured(data.configured);setProvider(data.provider);setModelConfigured(data.modelConfigured);}}).catch(()=>{});},[]);
 function update(next:Job[]){jobRef.current=next;setJobs([...next]);}
 async function start(retry=false){if(runningRef.current||disabled)return;let list:Job[];
  try{list=retry?jobRef.current:parseNames(text).map(q=>({...q,key:crypto.randomUUID(),state:'waiting' as const}));}catch(e){observe({taskId:observationId(),module:'catalog',type:'validation',action:'catalog_name_input',errorCode:'input_error'});setError((e as Error).message);return;}
  update(list);runningRef.current=true;setBusy(true);onRunning(true);setError('');
  try{for(let i=0;i<list.length;i++){if(list[i].state==='done')continue;list[i]={...list[i],state:'running'};update(list);
    try{const r=await observationFetch('/api/catalog/search',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':list[i].key},body:JSON.stringify({name:list[i].name,quantity:list[i].quantity})},{taskId:list[i].key,module:'catalog',action:'catalog_name_search',retry});const data=await r.json();if(!r.ok)throw Error(data.message);list[i]={...list[i],state:'done',message:data.message};await onUpdated();}catch(e){list[i]={...list[i],state:'error',message:(e as Error).message};}update(list);
  }}finally{setBusy(false);runningRef.current=false;onRunning(false);}
 }
 return <section className="catalog-name-search"><h3>只填酒名，搜索并新增资料</h3><p>每行一款，可保留“×1”数量。提交后逐款处理并自动保存新资料记录；不覆盖已有行或生成库存。</p>
 {configured===false&&<p className="notice">{provider==='腾讯SearchPro'?'SearchPro服务密钥尚未配置，请按接入说明配置并重启服务。':'联网检索尚未配置。当前会查找本地同名资料，并新增明确标记的待联网核实记录。'}</p>}
 {configured&&provider==='腾讯混元'&&<p className="notice">腾讯联网搜索后进行模型证据校验。有依据的字段补入待核对资料，核对来源后再关联主档。</p>}
 {configured&&provider==='腾讯SearchPro'&&<p className="notice">{modelConfigured?'分开检索酒款版本、Untappd 评分、产地与产品原图，再由已配置模型提取和校验资料。':'当前收集来源与原图线索，酒款参数需人工核对填写。'} 每款最多 7 次 SearchPro 查询，图片集中核对一次；新候选、证据和图片见“本轮搜索结果”。</p>}
 <label>酒名清单<textarea disabled={busy} maxLength={10000} value={text} onChange={e=>{setText(e.target.value);update([]);}} placeholder={'香港啤酒公司 龙脊 淡色艾尔*1\n艾尔复兴 无序：咕咕嘎啾 甜点酸艾尔*1\n三重生 日式拉格*1\n梦想大师 皮尔森*1'}/></label>
 <div className="catalog-actions"><Button disabled={disabled||busy||(provider==='腾讯SearchPro'&&!configured)||!text.trim()||jobs.some(j=>j.state==='done')} onClick={()=>void start()}>{busy?'正在处理…':'搜索并自动新增'}</Button><Button variant="outline" disabled={disabled||busy||!text.trim()||!configured||jobs.some(j=>j.state==='done')} onClick={()=>void start()}>搜索 Untappd 评分</Button>{jobs.some(j=>j.state==='error')&&<Button variant="outline" disabled={disabled||busy} onClick={()=>void start(true)}>重试失败项目</Button>}{jobs.length>0&&!busy&&<Button variant="outline" onClick={()=>{setText('');update([]);}}>开始下一批</Button>}<span>每批最多20款</span></div>
 {disabled&&!busy&&<p>请先保存工作表中未保存的修改，再开始检索。</p>}
 {error&&<p role="alert">{error}</p>}<div aria-live="polite">{jobs.map((job,i)=><p key={job.key}><b>{i+1}. {job.name}</b> · {{waiting:'等待中',running:'检索中',done:'已新增',error:'失败，未新增'}[job.state]}{job.message&&<span> — {job.message}</span>}</p>)}</div>
 </section>;
}
