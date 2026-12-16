'use client';
import {useEffect,useState} from 'react';
import {catalogUrl,money,statusLabels,useQuery,type Product,type BasketItem} from './client';
import Dialog from './dialog';
import ProductEditor from './product-editor';

type CatalogPage={products:Product[];groups:string[];page:number;pageSize:number;total:number};
export default function Menu({manage=false,onAdd}:{manage?:boolean;onAdd?:(item:BasketItem)=>void}) {
  const [input,setInput]=useState(''),[q,setQuery]=useState(''),[group,setGroup]=useState(''),[page,setPage]=useState(1),[generation,refresh]=useState(0);
  const [selected,select]=useState<Product|null>(null),[creating,setCreating]=useState(false),[notice,setNotice]=useState('');
  const [groupOptions,setGroupOptions]=useState<string[]>([]);
  useEffect(()=>{const timer=setTimeout(()=>{setQuery(input.trim());setPage(1);},200);return ()=>clearTimeout(timer);},[input]);
  const query=new URLSearchParams({q,group,page:String(page),manage:manage?'1':'0'});
  const {data,error}=useQuery<CatalogPage>(catalogUrl+'?'+query,generation);
  useEffect(()=>{if(data)setGroupOptions(data.groups);},[data]);
  return <section className="co-card co-menu">
    <div className="co-heading"><h2>{manage?'商品管理':'点单菜单'}</h2>{manage&&<button className="co-primary" onClick={()=>{setNotice('');setCreating(true);}}>新增商品</button>}</div>
    <div className="co-filters"><input type="search" aria-label="搜索商品" placeholder="搜索商品名称或条码" value={input} onChange={e=>setInput(e.target.value)}/><select aria-label="商品分组" value={group} onChange={e=>{setGroup(e.target.value);setPage(1);}}><option value="">全部分组</option>{groupOptions.map(g=><option key={g}>{g}</option>)}</select></div>
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error} <button onClick={()=>refresh(x=>x+1)}>重试</button></p>}
    {!error&&!data&&<p role="status">正在读取菜单…</p>}
    {data&&<><div className="co-list-info">共 {data.total} 件商品</div><div className="co-products">
      {data.products.map(product=>{
        const variants=product.variants.filter(v=>manage||v.available);
        const min=Math.min(...variants.map(v=>v.priceCents));
        return <button className="co-product" key={product.id} disabled={!manage&&!variants.length} onClick={()=>{setNotice('');select(product);}}>
          {product.imageUrl&&<img alt="" src={product.imageUrl} width={48} height={48} loading="lazy" referrerPolicy="no-referrer" onError={e=>{e.currentTarget.hidden=true;}}/>}<strong>{product.name}</strong><small>{product.groups.join(' · ')||'未分组'}{manage?' · '+statusLabels[product.status]:''}</small>
          <span>{Number.isFinite(min)?money(min)+(variants.some(v=>v.priceCents>min)?' 起':''):'暂无可售规格'}</span>
        </button>;
      })}
    </div>{!data.total&&<p>没有匹配的商品。</p>}
    {data.total>data.pageSize&&<div className="co-row co-pagination"><button disabled={page===1} onClick={()=>setPage(page-1)}>上一页</button><span>{page} / {Math.ceil(data.total/data.pageSize)}</span><button disabled={page*data.pageSize>=data.total} onClick={()=>setPage(page+1)}>下一页</button></div>}</>}
    {manage&&(creating||selected)&&<ProductEditor original={selected} groups={groupOptions} onClose={()=>{setCreating(false);select(null);}} onSaved={name=>{setCreating(false);select(null);refresh(x=>x+1);setNotice(name+' 已保存');}}/>}
    {!manage&&selected&&onAdd&&<ChooseSpec product={selected} onClose={()=>select(null)} onAdd={item=>{onAdd(item);select(null);setNotice('已加入待提交明细');}}/>}
  </section>;
}
function ChooseSpec({product,onClose,onAdd}:{product:Product;onClose:()=>void;onAdd:(item:BasketItem)=>void}) {
  const variants=product.variants.filter(v=>v.available);
  const [spec,setSpec]=useState(variants[0]?.id),[qty,setQty]=useState('1');
  const variant=variants.find(x=>x.id===spec);
  return <Dialog title={product.name} onClose={onClose}><form onSubmit={e=>{e.preventDefault();if(!variant)return;onAdd({productId:product.id,skuId:variant.id,name:product.name,spec:variant.name,unitPriceCents:variant.priceCents,quantity:Number(qty)});}}>
    <fieldset><legend>选择规格</legend>{variants.map(v=><label className="co-option" key={v.id}><input type="radio" checked={v.id===spec} name="spec" onChange={()=>setSpec(v.id)}/><span>{v.name}</span><b>{money(v.priceCents)}</b></label>)}</fieldset>
    <label>数量<input required type="number" min="1" max="99" step="1" value={qty} onChange={e=>setQty(e.target.value)}/></label>
    <div className="co-heading"><span>小计 <b>{money((variant?.priceCents||0)*Number(qty))}</b></span><button disabled={!variant} className="co-primary">加入本桌</button></div>
  </form></Dialog>;
}
