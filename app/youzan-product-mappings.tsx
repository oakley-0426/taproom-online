'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import SearchableMasterSelect from './searchable-master-select';
import type { MappingPeriod } from '@/lib/youzan-sales-mappings';

export type ReviewEditState = 'idle' | 'editing' | 'saving';
type EditStateHandler = (state: ReviewEditState) => void;
type Product = {
  key: string; title: string; sku: string; productId: string; skuId: string | null;
  quantity: number; sourceMl?:number|null; version: number; mapping: MappingPeriod | null;
  matchedBeerId: string | null; automatic: Pick<MappingPeriod,'kind'|'beerId'|'cupMl'> | null;
};
type Choices = { day: string; canEdit: boolean; products: Product[]; beers: { id: string; name: string }[] };
const kinds = { beer: '杯装酒', packaged: '非杯装商品', nonBeer: '非酒商品' };
const cupNames = { 270: '收腰拉格杯', 440: '会员杯', 330: '世涛杯（大肚杯）', 355: '直筒高脚杯（高脚杯）', 375: '特酷杯', 400: '标准杯（直杯）' };

function MappingEditor({day, product, beers, saved, cancel, refresh, onEditState}: {
  day: string; product: Product; beers: Choices['beers']; saved: () => void; cancel: () => void; refresh: () => void; onEditState?: EditStateHandler;
}) {
  const original = product.mapping ?? product.automatic;
  const [kind, setKind] = useState<MappingPeriod['kind'] | ''>(original?.kind ?? '');
  const [beer, setBeer] = useState(original ? original.beerId ?? '' : product.matchedBeerId ?? '');
  const priorMl = product.sourceMl??original?.cupMl;
  const custom = priorMl != null && !(priorMl in cupNames);
  const [cup, setCup] = useState(custom ? 'custom' : priorMl?.toString() ?? '');
  const [customMl, setCustomMl] = useState(custom ? String(priorMl) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const beerId = kind === 'nonBeer' ? null : beer || null;
  const cupMl = kind === 'beer' && cup ? Number(cup === 'custom' ? customMl : cup) : null;
  const invalidCup = cupMl != null && (!Number.isSafeInteger(cupMl) || cupMl < 1 || cupMl > 5000);
  const dirty = kind !== (original?.kind ?? '') || beerId !== (original?.beerId ?? null) || cupMl !== (original?.cupMl ?? null);
  async function submit() {
    if (!kind || (kind === 'beer' && !beer) || invalidCup || busy || !dirty || conflict) return;
    setBusy(true); setError(''); onEditState?.('saving');
    try {
      const response = await fetch('/api/reports/youzan/mappings?day=' + encodeURIComponent(day), {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({day, key:product.key, version:product.version, kind, beerId, cupMl}),
      });
      const body = await response.json().catch(()=>null);
      if (!response.ok) {
        setConflict(response.status === 409);
        throw new Error(body?.error || '商品对应保存失败，可重试。');
      }
      saved();
    } catch (cause) {
      onEditState?.('editing');
      setError(cause instanceof Error ? cause.message : '网络连接中断，请重试。');
    } finally { setBusy(false); }
  }
  return <div className="yz-map-editor">
    <label>商品类型<select value={kind} disabled={busy} onChange={e=>setKind(e.target.value as typeof kind)}>
      <option value="">请选择</option>{Object.entries(kinds).map(([k,label])=><option key={k} value={k}>{label}</option>)}
    </select></label>
    {(kind === 'beer' || kind === 'packaged') && <div><span>关联酒款{kind === 'packaged' ? '（选填）' : ''}</span>
      <SearchableMasterSelect label="关联酒款" value={beer} placeholder="搜索并选择已有酒款" disabled={busy}
        options={[...(kind === 'packaged' ? [{id:'',label:'不关联酒款'}] : []),...beers.map(b=>({id:b.id,label:b.name+' · '+b.id}))]}
        onSelect={setBeer} showCreate={false} canCreate={false} createLabel="" onCreate={()=>{}}/>
    </div>}
    {kind === 'beer' && <label>售卖杯型<select value={cup} disabled={busy||!!product.sourceMl} onChange={e=>setCup(e.target.value)}>
      <option value="">采用售卖时已确认的杯型</option>{Object.entries(cupNames).map(([ml,name])=><option key={ml} value={ml}>{name} · {ml} mL</option>)}
      <option value="custom">其他已核实容量</option>
    </select></label>}
    {kind === 'beer' && cup === 'custom' && <label>每杯容量（mL）
      <Input type="number" inputMode="numeric" min={1} max={5000} step={1}
        value={customMl} disabled={busy||!!product.sourceMl} onChange={e=>setCustomMl(e.target.value)}
        aria-invalid={!!customMl && invalidCup} placeholder="填写已核实的毫升数"/>
      {customMl && invalidCup && <small>请输入 1 至 5000 之间的整数。</small>}
    </label>}
    {kind === 'beer' && <p className="muted">{product.sourceMl?'原单已明确每杯 '+product.sourceMl+' mL，关联酒款后按此容量计算。':'请按实际售卖容量填写，留空时仅使用有历史依据的准备杯型。'}</p>}
    <p className="muted">本次对应自 {day} 营业日起生效，直到下一条已确认的对应生效。</p>
    <div className="yz-map-actions">
      <Button type="button" disabled={busy || conflict || invalidCup || !dirty || !kind || (kind === 'beer' && !beer)} onClick={()=>void submit()}>{busy ? '正在保存…' : '保存商品对应'}</Button>
      <Button type="button" variant="outline" disabled={busy} onClick={cancel}>取消</Button>
    </div>
    {error && <div role="alert" className="youzan-hint youzan-error">{error}{conflict && <Button type="button" variant="outline" onClick={refresh}>读取最新对应</Button>}</div>}
  </div>;
}

export default function YouzanProductMappings({day, onSaved, embedded = false, initialQuery = '', initialProductKey, onEditState}: {
  day: string; onSaved: () => void; embedded?: boolean; initialQuery?: string; initialProductKey?: string;
  onEditState?: EditStateHandler;
}) {
  const [open, setOpen] = useState(embedded);
  const [productKey, setProductKey] = useState(initialProductKey);
  const [data, setData] = useState<Choices | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState('');
  const [search, setSearch] = useState(initialProductKey ? '' : initialQuery);
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(20);
  useEffect(()=>{
    if (!open) return;
    const controller = new AbortController();
    async function read() {
      setError(''); setData(null);
      try {
        const response = await fetch('/api/reports/youzan/mappings?day='+encodeURIComponent(day), {cache:'no-store', signal:controller.signal});
        const body = await response.json().catch(()=>null);
        if (!response.ok || !body?.canEdit || body.day !== day) throw new Error(body?.error || '暂时无法读取商品对应。');
        if (!controller.signal.aborted) setData(body);
      } catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '读取商品对应失败。'); }
    }
    void read();
    return ()=>controller.abort();
  }, [day,open,reload]);
  const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLocaleLowerCase('zh-CN');
  const needle = normalize(search);
  const beerNames = new Map(data?.beers.map(beer => [beer.id, beer.name]));
  const products = data?.products || [];
  const target = productKey && products.find(product => product.key === productKey);
  const matched = products.filter(product => (!productKey || product.key === productKey) &&
    (filter === 'all' || (!product.mapping && !product.automatic)) && [product.title, product.sku, product.productId, product.skuId,
      product.mapping?.beerId ?? product.automatic?.beerId, beerNames.get(product.mapping?.beerId ?? product.automatic?.beerId ?? '')].some(value => value && normalize(value).includes(needle)));
  function edit(key: string) {
    setEditing(key);
    onEditState?.(key ? 'editing' : 'idle');
  }
  function refresh() { edit(''); setReload(n=>n+1); }
  function saved() { setNotice('商品对应已保存。'); refresh(); onSaved(); }
  const content = <>
      <p className="muted">酒名唯一匹配且规格明确杯型时自动识别为杯装酒。</p>
      {notice && <p role="status">{notice}</p>}
      {error ? <div role="alert" className="youzan-hint youzan-error">{error}<Button type="button" variant="outline" onClick={refresh}>重新读取商品</Button></div>
      : !data ? <p role="status">正在读取商品…</p>
      : !data.products.length ? <p>该营业日暂无可对应的有赞商品。</p> : <>
        {productKey ? <div className="yz-map-actions"><p>{target
          ? '已定位商品规格：'+[target.title, target.sku].filter(Boolean).join(' · ')
          : '该商品规格已不在可维护列表中。'}</p>
          <Button type="button" variant="outline" disabled={!!editing} onClick={()=>setProductKey(undefined)}>查看全部商品</Button>
        </div> : <div className="yz-map-filters">
          <label>查找商品<Input type="search" value={search} disabled={!!editing} placeholder="商品、酒款、规格或编号" onChange={e=>{setSearch(e.target.value);setLimit(20);}}/></label>
          <label>对应状态<select value={filter} disabled={!!editing} onChange={e=>{setFilter(e.target.value);setLimit(20);}}><option value="all">全部商品</option><option value="pending">待对应</option></select></label>
        </div>}
        <p className="muted">共 {matched.length} 个商品规格</p>
        <ul className="yz-map-list">{matched.slice(0,limit).map(p=>{
          const effective=p.mapping ?? p.automatic;
          return <li key={p.key}>
          <div className="yz-map-item"><div><strong>{p.title || '商品名称待核对'}</strong>{p.sku && <span> · {p.sku}</span>}
            <small>商品 {p.productId}{p.skuId && ' · 规格 '+p.skuId} · 数量 {p.quantity}</small>
            <p>{effective ? [p.automatic && '自动识别',kinds[effective.kind],beerNames.get(effective.beerId ?? '') || effective.beerId,effective.kind==='beer' && (p.sourceMl??effective.cupMl) && ((p.sourceMl??effective.cupMl)+' mL'),p.mapping && p.mapping.fromDay+' 起'].filter(Boolean).join(' · ') : '待对应'}</p>
          </div>{editing!==p.key && <Button type="button" variant="outline" disabled={!!editing} onClick={()=>{setNotice('');edit(p.key);}}>{effective?'更正对应':'设置对应'}</Button>}</div>
          {editing===p.key && <MappingEditor day={day} product={p} beers={data.beers} saved={saved} cancel={()=>edit('')} refresh={refresh} onEditState={onEditState}/>}
        </li>;})}</ul>
        {!matched.length && <p>未找到符合筛选条件的商品。</p>}
        {matched.length>limit && <Button type="button" variant="outline" onClick={()=>setLimit(n=>n+20)}>查看更多商品</Button>}
      </>}
  </>;
  return embedded ? <div className="yz-mappings">{content}</div> :
    <details className="yz-mappings" onToggle={event=>{if(event.currentTarget.open) setOpen(true);}}>
      <summary>有赞商品与酒款对应</summary>{open && content}
    </details>;
}
