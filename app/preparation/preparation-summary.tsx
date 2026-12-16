'use client';
import {paidUnitPrice} from '@/lib/paid-unit-price';
import {beerBoard,beerBoardName} from '@/lib/beer-board';
import type {Beer,Store} from '@/lib/domain';
import type {LifecyclePlan} from '@/lib/lifecycle-types';
import ArchivedPosterViewer from '../archived-poster-viewer';
import {catalogFields,masterFields} from '@/lib/catalog';
import './preparation.css';

const mediaUrl=(value:string|undefined)=>value&&(/^https:\/\//.test(value)||/^\/api\/(?:beer-images|lifecycle)\//.test(value))?value:'';
const knownCatalogFields=[...new Set([...masterFields,7])].filter(index=>index!==2);
function beerComparison(beer:Beer){return JSON.stringify([beer.id,beerBoard(beer),beer.name,beer.brewery,beer.style,beer.styleLabel||'',beer.origin,beer.originLabel||'',beer.abv,beer.tags,beer.imageUrl||'',Object.entries(beer.catalog||{}).sort(([a],[b])=>a.localeCompare(b))]);}
function currentDifferences(prepared:Beer,current:Beer){
 const values:[string,string,string][]=[['所属酒板',beerBoardName(beerBoard(prepared)),beerBoardName(beerBoard(current))],['酒名',prepared.name,current.name],['酒厂',prepared.brewery,current.brewery],['酒型',prepared.styleLabel||prepared.style,current.styleLabel||current.style],['产地',prepared.originLabel||prepared.origin,current.originLabel||current.origin],['酒精度',prepared.abv,current.abv],['标签',prepared.tags.join('、'),current.tags.join('、')]];
 const differences=values.filter(([,before,after])=>before!==after).map(([label,before,after])=>({label,before:before||'未填写',after:after||'未填写'}));
 if(prepared.imageUrl!==current.imageUrl)differences.push({label:'酒款图片',before:'原准备图片',after:current.imageUrl?'主档图片已更新':'主档图片已移除'});
 for(const index of [...new Set([2,...knownCatalogFields])]){const before=prepared.catalog?.[String(index)]||'',after=current.catalog?.[String(index)]||'';if(before!==after)differences.push({label:catalogFields[index],before:[6,7,8].includes(index)?(before?'原准备图片':'未填写'):before||'未填写',after:[6,7,8].includes(index)?(after?'主档图片已更新':'主档图片已移除'):after||'未填写'});}
 return differences;
}

export default function PreparationSummary({beer,plan,purchase,valid,canReadAssets=false}:{beer:Beer;plan?:LifecyclePlan;purchase:Store['purchases'][number];valid:boolean;canReadAssets?:boolean}){
 const confirmed=plan?.beerConfirmation?.snapshot,prepared=confirmed||beer,changed=!!confirmed&&beerComparison(confirmed)!==beerComparison(beer),differences=changed?currentDifferences(prepared,beer):[],image=mediaUrl(prepared.imageUrl)||mediaUrl(prepared.catalog?.['7'])||mediaUrl(prepared.catalog?.['6']);
 const collected=knownCatalogFields.flatMap(index=>{
  const value=prepared.catalog?.[String(index)]?.trim();if(!value)return [];
  if([6,7].includes(index)&&value===image)return [];
  if(index===8&&value===plan?.poster?.assets.png?.url)return [];
  if(index===10&&value===plan?.cup.catalogCupName)return [];
  if(index===11&&/^\d+(?:\.\d+)?$/.test(value)&&plan?.pricing.storePrice&&Number(value)===Number(plan.pricing.storePrice))return [];
  return [{index,value,label:[10,11,12,13].includes(index)?'资料参考 · '+catalogFields[index]:index===8?'资料中的海报':catalogFields[index]}];
 });
 return <div className="prep-summary" aria-label="此前完成的准备信息">
  {changed&&<div className="prep-alert" role="status"><strong>当前主档已变化，需要重新核对。</strong><p>以下保留当时已确认的准备资料；最新主档不会自动替换原准备快照。</p>{differences.length>0&&<details><summary>查看当前主档的变化</summary><dl className="prep-order-facts">{differences.map(({label,before,after})=><div key={label}><dt>{label}</dt><dd>准备时：{before}<br/>当前主档：{after}</dd></div>)}</dl></details>}</div>}
  <div className="prep-summary-main">{image&&<img src={image} alt={prepared.name}/>}<div><h4>{prepared.name}</h4><p>{prepared.brewery} · {prepared.styleLabel||prepared.style} · {prepared.abv?prepared.abv+'% ABV':'酒精度待补'}</p><p>所属酒板：{beerBoardName(beerBoard(prepared))}</p><p>产地：{prepared.originLabel||prepared.origin||'待补充'}{prepared.tags.length?' · 标签：'+prepared.tags.join('、'):''}</p><p>{prepared.catalog?.['2']||'酒款介绍待补充'}</p>{!confirmed&&<small>尚未确认酒款准备快照，当前显示主档待核对资料。</small>}</div></div>
  <dl className="prep-order-facts"><div><dt>订单规格</dt><dd>{purchase.liters} L × {purchase.count} 桶</dd></div><div><dt>本单实付价</dt><dd>{paidUnitPrice(purchase)?'¥ '+paidUnitPrice(purchase):'待补充'}</dd></div><div><dt>已确认杯型</dt><dd>{plan?.cup.catalogCupName||'待确认'}{plan?.pricing.ruleSnapshot?.cups?.[plan.cup.pricingCupId]?.nominalMl?' · '+plan.pricing.ruleSnapshot.cups[plan.cup.pricingCupId].nominalMl+' mL':''}</dd></div><div><dt>每杯测算价</dt><dd>{plan?.pricing.storePrice?'¥ '+plan.pricing.storePrice:'待确认'}</dd></div><div><dt>海报</dt><dd>{plan?.poster?'已备存 v'+plan.poster.exportVersion:'待制作'}</dd></div><div><dt>准备状态</dt><dd>{valid&&!!confirmed&&!changed?'已完成':'待补充 / 重新核对'}</dd></div></dl>
  <details><summary>完整酒款资料</summary><p className="prep-help">{confirmed?'本次已确认的酒款资料快照':'当前主档中的待核对资料'}；资料中的参考价格不替代本单实付价和已确认杯价。</p>{collected.length?<dl className="prep-order-facts">{collected.map(({index,label,value})=><div key={index}><dt>{label}</dt><dd>{[6,7,8].includes(index)&&mediaUrl(value)?<a href={value} target="_blank" rel="noreferrer"><img className="prep-beer-thumbnail" src={value} alt={prepared.name+' '+catalogFields[index]}/><span>查看{catalogFields[index]}原图</span></a>:value}</dd></div>)}</dl>:<p className="prep-help">暂无其他已收集资料。</p>}</details>
  {plan?.poster&&<ArchivedPosterViewer poster={plan.poster} canReadAssets={canReadAssets}/>} {plan?.poster?.assets.psd&&canReadAssets&&<a href={plan.poster.assets.psd.url} download={plan.poster.assets.psd.filename}>下载已备存 PSD v{plan.poster.exportVersion}</a>}</div>;
}
