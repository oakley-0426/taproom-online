'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {useUnsavedChanges} from './use-unsaved-changes';
import './daily-report-notifications.css';

type Settings={enabled:boolean;chatId?:string;version?:number;admin:boolean};
type Chat={id:string;name:string};
type Delivery={reportId:string;day:string;version:number;status:string;detail:string;canRetry:boolean};
const labels:Record<string,string>={pending:'等待发送',sending:'发送中',sent:'已发送',failed:'未发送',uncertain:'请核对群内消息'};
const endpoint='/api/daily-report-notifications';
async function read<T>(url:string,options?:RequestInit):Promise<T>{
  const response=await fetch(url,{cache:'no-store',...options});
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result)throw Error(result?.message||'网络暂不可用，请重试');
  return result;
}
function message(error:unknown){return error instanceof Error?error.message:'请求失败，请重试';}

export default function DailyReportNotifications({userId,revision}:{userId:string;revision:number}){
  const [saved,setSaved]=useState<Settings|null>(null);
  const [editing,setEditing]=useState(false),[enabled,setEnabled]=useState(false),[chatId,setChatId]=useState('');
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('');
  const [chats,setChats]=useState<Chat[]|null>(null),[next,setNext]=useState('');
  const [deliveries,setDeliveries]=useState<Delivery[]>([]),[deliveryError,setDeliveryError]=useState('');
  const generation=useRef(0);
  const dirty=editing&&(enabled!==saved?.enabled||chatId.trim()!==(saved?.chatId||''));
  useUnsavedChanges(dirty,busy,'日报飞书通知设置');
  const loadSettings=useCallback(async()=>{
    try{setSaved(await read<Settings>(endpoint));setError('');}
    catch(e){setError(message(e));}
  },[]);
  useEffect(()=>{void loadSettings();},[loadSettings]);
  const refresh=useCallback(async()=>{
    const current=++generation.current;
    try{const result=await read<{deliveries:Delivery[]}>(endpoint+'?view=deliveries');
      if(current===generation.current){setDeliveries(result.deliveries);setDeliveryError('');}}
    catch(e){if(current===generation.current)setDeliveryError(message(e));}
  },[]);
  useEffect(()=>{void refresh();return ()=>{generation.current++;};},[refresh,revision]);
  const pending=deliveries.some(item=>item.status==='sending'||item.status==='pending');
  useEffect(()=>{if(!pending)return;const timer=setInterval(()=>{if(!document.hidden)void refresh();},5000);return ()=>clearInterval(timer);},[pending,refresh]);
  function edit(){
    if(!saved)return;
    setChatId(saved.chatId||'');setEnabled(saved.enabled);setEditing(true);setError('');setNotice('');setChats(null);setNext('');
  }
  function post<T>(body:Record<string,unknown>){
    return read<T>(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,userId})});
  }
  async function save(){
    setBusy(true);setError('');setNotice('');
    try{setSaved(await post<Settings>({action:'save',enabled,chatId:chatId.trim(),version:saved?.version}));setEditing(false);setNotice('群通知设置已保存');await refresh();}
    catch(e){setError(message(e));}
    finally{setBusy(false);}
  }
  async function loadChats(more=false){
    setBusy(true);setError('');
    try{const page=await read<{chats:Chat[];nextPageToken:string}>(endpoint+'?view=chats'+(more?'&pageToken='+encodeURIComponent(next):''));
      setChats(previous=>Array.from(new Map([...(more?previous||[]:[]),...page.chats].map(item=>[item.id,item])).values()));setNext(page.nextPageToken);}
    catch(e){setError(message(e));}finally{setBusy(false);}
  }
  async function retry(reportId:string){
    setBusy(true);setError('');setNotice('');
    try{const result=await post<{message:string}>({action:'retry',reportId});setNotice(result.message);await refresh();}
    catch(e){setError(message(e));}finally{setBusy(false);}
  }
  return <section className="report-notify report-item" aria-labelledby="report-notify-heading">
    <div className="report-notify-heading"><div><h3 id="report-notify-heading">飞书群通知</h3>
      <p className="muted">{!saved?(error?'设置读取失败':'正在读取设置…'):saved.enabled?'已开启 · 结束营业后自动发送当版酒板截图':'未开启 · 结束营业后仅在此保存日报'}</p></div>
      {saved?.admin&&!editing&&<Button variant="outline" onClick={edit}>设置接收群</Button>}
    </div>
    {editing&&<form className="form-stack" onSubmit={event=>{event.preventDefault();void save();}}>
      <label className="report-notify-toggle"><input type="checkbox" checked={enabled} disabled={busy} onChange={event=>setEnabled(event.target.checked)}/>结束营业后发送酒板截图到飞书群</label>
      <label>接收群 ID<Input value={chatId} required={enabled} maxLength={123} pattern="oc_[A-Za-z0-9_\-]+" placeholder="oc_…" disabled={busy} onChange={event=>setChatId(event.target.value)} /></label>
      <p className="muted">请先将门店飞书应用机器人加入接收群，并允许机器人在群内发言。</p>
      <div><Button type="button" variant="outline" disabled={busy} onClick={()=>void loadChats()}>从机器人已加入的群中选择</Button></div>
      {chats&&<><label>机器人所在群<select disabled={busy} value={chats.some(item=>item.id===chatId)?chatId:''} onChange={event=>setChatId(event.target.value)}>
        <option value="">{chats.length?'请选择接收群':'未找到群，请手动填写群 ID'}</option>
        {chats.map(item=><option value={item.id} key={item.id}>{item.name} · {item.id}</option>)}</select></label>
        {next&&<Button type="button" variant="outline" disabled={busy} onClick={()=>void loadChats(true)}>加载更多群</Button>}</>}
      <div className="report-notify-buttons"><Button type="submit" disabled={busy||!dirty}>{busy?'处理中…':'保存设置'}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={()=>{setEditing(false);setError('');void loadSettings();}}>取消</Button></div>
    </form>}
    {error&&<p className="error-box" role="alert">{error} {!editing&&<button type="button" onClick={()=>void loadSettings()}>重新读取设置</button>}</p>}
    {notice&&<p role="status">{notice}</p>}
    {deliveries.length>0&&<details open={pending||undefined}><summary>最近发送记录（{deliveries.length}）</summary>
      <ul>{deliveries.map(item=><li key={item.reportId}><strong>{item.day} · 第{item.version}版</strong> {labels[item.status]||item.status}
        {item.detail&&<span className="muted"> {item.detail}</span>}
        {item.canRetry&&saved?.admin&&<Button variant="outline" disabled={busy} onClick={()=>void retry(item.reportId)}>重试发送</Button>}</li>)}</ul></details>}
    {deliveryError&&<p role="alert">{deliveryError} <button type="button" onClick={()=>void refresh()}>重新读取发送记录</button></p>}
  </section>;
}
