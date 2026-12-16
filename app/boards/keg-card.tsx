'use client';
import {useEffect,useState} from 'react';
import {CirclePause, CirclePlay, Snowflake, CircleCheck, TriangleAlert, Printer, Pencil} from 'lucide-react';
import BoardArtwork from './board-artwork';
import {Button} from '@/components/ui/button';
import {dayOf,type Store,type Keg,type Session,type Beer} from '@/lib/domain';
import {kegPurchase,purchaseFigures} from '@/lib/keg-purchase-view';
import {beerMasterHref} from '@/lib/beer-master-link';
import type {Permission} from '@/lib/permissions';
import type {BoardLiveRow} from '@/lib/board-overview';
import {expiryNotice} from '@/lib/board-expiry';
import {isPhysicalStock} from '@/lib/inventory-display';

type Allowed=(p:Permission)=>boolean;
type Props={s:Store;k:Keg;beer:Beer;session:Session;allowed:Allowed;show:(type:string)=>void;print:()=>void;row?:BoardLiveRow;onPick?:()=>void;onCancelPick?:()=>void};
const stamp=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function duration(t:number){
 const minutes=Math.floor(t/60000);
 if(minutes<0||!Number.isFinite(minutes))return '待核对';
 if(minutes===0)return '不足1分钟';
 const d=Math.floor(minutes/1440),h=Math.floor(minutes%1440/60);
 return (d?d+'天':'')+(h?h+'小时':'')+(minutes%60||!h&&!d?minutes%60+'分钟':'');
}
export function MountHistory({k,session,now}:{k:Keg;session:Session;now:number}){
 const first=Date.parse(k.firstAt||''),start=Date.parse(session.start);
 const hasFirst=Number.isFinite(first),hasStart=Number.isFinite(start);
 const same=first===start;
 return <div className="jb-times">
  {hasStart&&<span>{same?'首次及本次上枪':'本次上枪'} {stamp.format(start)} · 本次在枪 <b>{duration(now-start)}</b></span>}
  {hasFirst&&!same&&<span>首次上枪 {stamp.format(first)} · 距首次上枪 <b>{duration(now-first)}</b></span>}
  {(!hasFirst||!hasStart)&&<span className="jb-attention">{hasFirst?'本次':hasStart?'首次':''}上枪时间待核对</span>}
 </div>;
}
export function KegPurchaseInfo({s,k,allowed}:{s:Store;k:Keg;allowed:Allowed}){
 if(!allowed('purchase.view'))return null;
 const p=kegPurchase(s,k),money=p&&purchaseFigures(p);
 return <details className="jb-data"><summary>采购信息</summary>
 {p&&money?<><dl className="jb-fields">
 {allowed('supplier.view')&&<div><dt>供应商</dt><dd>{p.supplierName||'未记录'}</dd></div>}
 <div><dt>关联订购单</dt><dd>{p.orderRef?.number||'独立采购'}</dd></div>
 <div><dt>订购单价（元/桶）</dt><dd>{money.order}</dd></div>
 <div><dt>实付单价（元/桶）</dt><dd>{money.actual}</dd></div>
 <div><dt>付款状态</dt><dd>{money.status}</dd></div></dl>
 <a target="_blank" rel="noopener noreferrer" href={'/orders?'+new URLSearchParams({purchaseId:p.id,beerId:k.beerId})}>查看关联订购单 ↗</a></>:<p>{k.purchaseId?'订购单关联待核对':'手动入库 · 采购单价 '+(k.purchasePrice?'¥'+k.purchasePrice+'/桶':'未记录')}</p>}</details>;
}
export function NextKeg({row,onPick,onCancelPick}:Pick<Props,'row'|'onPick'|'onCancelPick'>){
 const r=row?.reserve;
 return <section className="jb-next" aria-label="下一款安排">
  <div className="jb-line"><h3>下一款安排</h3><div className="jb-links">
   {onPick&&<button type="button" onClick={onPick}>{r||row?.plan?.selectedAt?'更换备款':'选择备款'}</button>}
   {onCancelPick&&<button type="button" onClick={onCancelPick}>取消安排</button>}
  </div></div>
  {r?<><strong>{r.beer.name}</strong> <small>{row?.plan?.selectedAt&&row.plan.nextBeerId===r.beer.id?'已安排':'自动推荐'}</small><p>备桶 {r.kegId} · {r.liters} L · 同款在库 {r.beer.stockCount} 桶 · <span>{r.expires?'到期 '+r.expires:'到期日未填写'}</span></p></>:<p>{row?.plan?.nextBeerName?row.plan.nextBeerName+' · 暂无可用备桶':'尚未安排备款'}</p>}
  {row?.pickBlocked&&<p>此安排已关联供给或交期，请在接续安排中调整。</p>}
 </section>;
}
export function KegCard({s,k,beer,session,allowed,show,print,row,onPick,onCancelPick}:Props){
 const [now,setNow]=useState(()=>Date.now());
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),30000);return()=>clearInterval(timer)},[]);
 const today=dayOf(new Date(now).toISOString());
 const warning=expiryNotice(k.expires,today);
 const stock=s.kegs.filter(x=>x.beerId===k.beerId&&isPhysicalStock(x)&&!s.sessions.some(t=>!t.end&&t.kegId===x.id)).length;
 const actions=[
  {id:session.paused?'resume':'pause',permission:'tap.pause',label:session.paused?'恢复供应':'暂停供应',hint:session.paused?'继续使用当前酒桶':'保留绑定，可恢复',Icon:session.paused?CirclePlay:CirclePause},
  {id:'temporary',permission:'tap.temporary',label:'临时下枪',hint:'余酒回库，可再次上枪',Icon:Snowflake},
  {id:'finish',permission:'tap.finish',label:'售罄下枪',hint:'已卖完，可接替新桶',Icon:CircleCheck},
  {id:'abnormal',permission:'tap.abnormal',label:'异常下枪',hint:'停止销售，等待处理',Icon:TriangleAlert}
 ] as const;
 const events=s.events.filter(e=>e.kegId===k.id).reverse();
 return <div className="jb-card">
  {warning&&<p className={warning==='已过期'?'jb-expired':'jb-attention'} role="status">{warning} · {k.expires}</p>}
  <section className="jb-facts">
   <span className="jb-art"><BoardArtwork beer={{...beer,imageUrl:beer.catalog?.['7']||beer.imageUrl,stockCount:stock}}/></span>
   <div><strong>{k.id} · {k.liters} L</strong>　同款在库 {stock} 桶
    <p>酒厂 {beer.brewery||'待核实'} · {beer.styleLabel||beer.style} · {beer.originLabel||beer.origin}</p>
    {allowed('beer.view')&&<a target="_blank" rel="noopener noreferrer" href={beerMasterHref(beer.id,allowed('catalog.view'))}>查看酒款主档 ↗</a>}
   </div>
  </section>
  <MountHistory k={k} session={session} now={now}/>
  <div className="jb-actions" role="group" aria-label="酒桶操作">{actions.map(({id,permission,label,hint,Icon})=>
   <button key={id} type="button" aria-label={label} disabled={!allowed(permission)} onClick={()=>show(id)} data-action={id}>
    <Icon size={19} aria-hidden/><span>{label}<small>{allowed(permission)?hint:'无此操作权限'}</small></span>
   </button>)}</div>
  <NextKeg row={row} onPick={onPick} onCancelPick={onCancelPick}/>
  <details className="jb-data"><summary>酒桶批次资料</summary>
   <dl className="jb-fields">{[['酒桶编号',k.id],['规格',k.liters+' L'],['生产日期',k.produced],['保质期',k.shelfLifeDays?k.shelfLifeDays+' 天':''],['到期日期',k.expires],['到货日期',k.arrived],['物理酒头',session.tapSource==='specified'?session.tap+' 号':'未设置']].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value||'未填写'}</dd></div>)}</dl>
   <div className="jb-links">{allowed('inventory.dates')&&<Button variant="outline" onClick={()=>show('kegEdit')}><Pencil/>编辑批次资料</Button>}
    {allowed('inventory.print')&&<Button variant="outline" onClick={print}><Printer/>打印桶码标签</Button>}</div>
  </details>
  <KegPurchaseInfo k={k} s={s} allowed={allowed}/>
  <details className="jb-data"><summary>操作记录 · {events.length}</summary>
   {events.length?events.map(e=><div className="jb-event" key={e.id}><strong>{e.summary}</strong><p>{stamp.format(new Date(e.occurredAt))} · {e.actor}{e.reason?' · '+e.reason:''}</p></div>):<p>暂无操作记录</p>}
  </details>
 </div>;
}
