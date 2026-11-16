'use client';
import {useEffect,useState} from 'react';
import {catalogUrl,read,send,statusLabels,type Product} from './client';
import Dialog from './dialog';

export default function ProductEditor({original,groups,onClose,onSaved}:{original:Product|null;groups:string[];onClose:()=>void;onSaved:(name:string)=>void}) {
  const [id]=useState(()=>original?.id||crypto.randomUUID()),[name,setName]=useState(original?.name||''),[group,setGroup]=useState(original?.groups.join('、')||'');
  const [status,setStatus]=useState<Product['status']>(original?.status||'active');
  const newRow=()=>({id:crypto.randomUUID(),name:'',price:'',available:true});
  const [rows,setRows]=useState(()=>original?original.variants.map(v=>({...v,price:(v.priceCents/100).toFixed(2)})):[{...newRow(),name:'默认规格'}]);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [beers,setBeers]=useState<{id:string;name:string;brewery:string}[]>([]),[beerId,setBeerId]=useState(original?.beerId||'');
  const [beerSearch,setBeerSearch]=useState(''),[linkError,setLinkError]=useState(''),[retry,setRetry]=useState(0);
  useEffect(()=>{
    if(original?.source!=='youzan')return;
    const controller=new AbortController();
    read<{beers:typeof beers}>(catalogUrl+'?linkChoices=1',{signal:controller.signal}).then(data=>{
      if(!controller.signal.aborted){setBeers(data.beers);setLinkError('');}
    }).catch((cause:Error)=>{if(!controller.signal.aborted)setLinkError(cause.message);});
    return ()=>controller.abort();
  },[original?.source,retry]);
  async function save() {
    setBusy(true);setError('');
    try{
      await send(catalogUrl,{id,...(original?.source==='youzan'&&beerId!==(original.beerId||'')?{beerId:beerId||null}:{}),version:original?.version||0,name:name.trim(),groups:group.split('、').map(x=>x.trim()).filter(Boolean),status,variants:rows.map(v=>({id:v.id,name:v.name.trim(),priceCents:Math.round(Number(v.price)*100),available:v.available}))});
      onSaved(name);
    } catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  const change=(i:number,patch:Partial<typeof rows[number]>)=>setRows(current=>current.map((v,j)=>j===i?{...v,...patch}:v));
  const close=()=>{if(!busy&&window.confirm('放弃本次商品编辑？'))onClose();};
  return <Dialog title={original?'编辑商品':'新增商品'} onClose={close} busy={busy}><form onSubmit={e=>{e.preventDefault();void save();}}>
    <fieldset disabled={busy}><label>商品名称<input required value={name} maxLength={180} onChange={e=>setName(e.target.value)}/></label>
    <label>商品分组<input required value={group} list="co-group-options" placeholder="可用顿号分隔多个分组" onChange={e=>setGroup(e.target.value)}/><datalist id="co-group-options">{groups.map(g=><option key={g} value={g}/>)}</datalist></label>
    <label>销售状态<select value={status} onChange={e=>setStatus(e.target.value as Product['status'])}>{Object.entries(statusLabels).map(([s,label])=><option key={s} value={s}>{label}</option>)}</select></label>
    {original?.source==='youzan'&&<fieldset><legend>关联共享酒款</legend>
      <input type="search" aria-label="搜索共享酒款" placeholder="搜索酒款或酒厂" value={beerSearch} onChange={e=>setBeerSearch(e.target.value)}/>
      <select aria-label="关联已有酒款" value={beerId} onChange={e=>setBeerId(e.target.value)}><option value="">未关联</option>
        {beerId&&!beers.some(b=>b.id===beerId)&&<option value={beerId}>当前关联 · {beerId}</option>}
        {beers.filter(b=>b.id===beerId||(b.name+' '+(b.brewery||'')).toLowerCase().includes(beerSearch.trim().toLowerCase())).map(b=><option key={b.id} value={b.id}>{b.name}{b.brewery?' · '+b.brewery:''} · {b.id}</option>)}
      </select>
      {linkError&&<p role="alert">{linkError} <button type="button" onClick={()=>setRetry(n=>n+1)}>重试读取酒款</button></p>}
    </fieldset>}
    {rows.map((v,i)=><div className="co-variant" key={v.id}><label>规格名称<input required value={v.name} onChange={e=>change(i,{name:e.target.value})}/></label>
      <label>单价（元）<input required type="number" min="0" step="0.01" value={v.price} onChange={e=>change(i,{price:e.target.value})}/></label>
      <label className="co-check"><input type="checkbox" checked={v.available} onChange={e=>change(i,{available:e.target.checked})}/>规格可售</label>
      {!original?.variants.some(x=>x.id===v.id)&&rows.length>1&&<button type="button" onClick={()=>setRows(rows.filter((_,j)=>j!==i))}>移除规格</button>}
    </div>)}
    <button type="button" onClick={()=>setRows([...rows,newRow()])}>添加规格</button></fieldset>
    {error&&<p role="alert">{error}</p>}<button className="co-primary" disabled={busy}>{busy?'保存中…':'保存商品'}</button>
  </form></Dialog>;
}
