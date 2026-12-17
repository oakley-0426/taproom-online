import {ArrowRight,Package} from 'lucide-react';
import {can,type Permission} from '@/lib/permissions';
import type {Purchase} from '@/lib/procurement';
import {preparationArrival,type PreparationArrivalProjection} from '@/lib/preparation-arrival';

export default function PreparationArrival({purchase,permissions,projection}:{purchase:Purchase;permissions:Permission[];projection?:PreparationArrivalProjection}){
 const arrival=preparationArrival(purchase,projection),actor={permissions};
 return <>
  <div className="prep-arrival-reminder" role="status"><Package size={21}/><div><strong>{arrival.title}</strong><p>本单已收 {arrival.received} 桶 · 已取消 {arrival.canceled} 桶 · 待收 {arrival.remaining} 桶 · 订购 {arrival.ordered} 桶。</p><p>{arrival.remaining===0&&arrival.canceled>0?'取消数量已保留独立记录，资料、定价、杯型和海报继续保留。':arrival.received?'实收记录已保存，资料、定价、杯型和海报继续保留。备用可用性与上枪状态请在库存页核对。':'到货时核对实收数量、批次和已知日期；日期未知可留空。'}入库后另行确认上枪，付款状态独立保留。</p>{arrival.needsReview&&<p role="alert">{arrival.reason}</p>}</div></div>
  {can(actor,'purchase.receive')&&!arrival.needsReview&&arrival.remaining>0&&<a className="prep-arrival-link" href={'/orders?receivePurchaseId='+encodeURIComponent(purchase.id)}>{arrival.received?'继续核对剩余实收':'实际到货时，前往核对实收'}<ArrowRight size={16}/></a>}
  {arrival.received>0&&can(actor,'inventory.view')&&<a className="prep-arrival-link" href={'/?view=stock'+(purchase.beerId?'&beerId='+encodeURIComponent(purchase.beerId):'')}>查看实物库存与备用状态<ArrowRight size={16}/></a>}
 </>;
}
