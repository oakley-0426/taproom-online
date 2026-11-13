'use client';
import {useLifecycle} from './lifecycle-client';
import PreparationSummary from './preparation/preparation-summary';
import type {Store} from '@/lib/domain';
import {can,type Permission} from '@/lib/permissions';
export default function ArrivalPreparationInfo({state,purchaseId,revision,me}:{state:Store;purchaseId:string;revision:number;me:{id:string;permissions:Permission[]}}){
 const allowed=(['purchase.view','beer.view','catalog.view','supplier.view'] as const).every(permission=>can(me,permission));
 return allowed?<ArrivalPreparationDetails state={state} purchaseId={purchaseId} revision={revision} me={me}/>:<section className="prep-arrival-information" aria-label="到货前准备信息"><h3>此前完成的准备信息</h3><p>当前账号未获完整准备资料的查看权限。仍可按已授权范围如实核对收货；不会自动上枪。</p></section>;
}
function ArrivalPreparationDetails({state,purchaseId,revision,me}:{state:Store;purchaseId:string;revision:number;me:{id:string;permissions:Permission[]}}){
 const purchase=state.purchases.find(item=>item.id===purchaseId),beer=state.beers.find(item=>item.id===purchase?.beerId),query=new URLSearchParams({purchaseId,...(purchase?{beerId:purchase.beerId}:{})}).toString(),{data,error,loading,reload}=useLifecycle(query,JSON.stringify([me.id,[...me.permissions].sort()]),revision),plan=data?.plans.find(item=>item.purchaseId===purchaseId&&item.beerId===beer?.id),valid=!!plan?.poster&&plan.validity?.purchaseCurrent===true&&plan.validity?.beerCurrent===true&&plan.validity?.cupCurrent===true;
 return <section className="prep-arrival-information" aria-label="到货前准备信息"><h3>此前完成的准备信息</h3><p>先查看已准备的资料、杯型与海报，再核对本次实收。到货后留作库存备用，上枪另行确认。</p>{loading?<p role="status">正在读取本款此前的准备信息…</p>:error?<p role="alert">{error} <button type="button" onClick={reload}>重试读取</button></p>:beer&&purchase?<><PreparationSummary beer={beer} purchase={purchase} plan={plan} valid={valid} canReadAssets={can(me,'files.read')}/>{!valid&&<p role="status">{!plan?'这款酒尚未完成前期准备。':'部分准备未完成或来源已变化，请重新核对。'}可以继续如实登记到货。</p>}<a href={'/preparation?purchaseId='+encodeURIComponent(purchaseId)}>查看或继续本款准备</a></>:<p>未取得权限内对应酒款，不能以其他酒款的资料替代。</p>}</section>;
}
