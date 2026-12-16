import type {ImageSearchReport} from '@/lib/catalog-search';
import type {CatalogRow} from '@/lib/catalog';
import {catalogImageCandidates,imageSearchSummary} from '@/lib/catalog-image-confirmation';
import {catalogSourceUrl as citationUrl} from '@/lib/catalog-source-url';
import {excludedCatalogUrl} from '@/lib/catalog-source-policy';
const catalogSourceUrl=(value:string)=>excludedCatalogUrl(value)?'':citationUrl(value);

export default function CatalogImageSearchStatus({row}:{row:CatalogRow}){
 const report:ImageSearchReport|undefined=row.review?.mediaSearch;
 if(!report)return null;
 const details=report.details;
 const rejectionGroups=Object.entries((details?.rejectedHints||[]).reduce<Record<string,number>>((counts,item)=>({...counts,[item.reason]:(counts[item.reason]||0)+1}),{}));
 const candidates=catalogImageCandidates(row),empty=!candidates.length;
 // Recompute after filtering: older searches may still count excluded images.
 const message=imageSearchSummary(candidates);
 return <div className="catalog-image-search-status"><p>{message}</p>{empty&&!details&&report.failures.length===0&&<p>这份结果没有记录详细搜集原因，可重新搜索取得新结果和说明。</p>}{(details||report.failures.length>0)&&<details><summary>查看图片搜集情况</summary>
  {details&&<><p>{details.queries.map(q=>`${q.field===6?'酒标':'酒体图'}：${q.failed?'搜索服务失败':`返回 ${q.pages} 个来源`}${(q.attempts||0)>1?`（已换词 ${q.attempts!-1} 次）`:''}${!q.failed&&!q.pages&&candidates.some(m=>m.field===q.field)?'，已合并其他查询的图片候选':''}`).join('；')}。</p>
   <p>合计 {details.sourcePages} 个来源、{details.imageHints} 条搜索图片线索；{details.filteredHints} 条线索未满足本款酒的来源匹配规则。</p>
   {!!details.rejectedHints?.length&&<details><summary>已记录的图片线索过滤原因（{details.rejectedHints.length} 条）</summary><p>同一图片在不同来源的诊断分别保留；来源网页读取失败见下方说明。</p>{rejectionGroups.map(([reason,count])=><p key={reason}>{reason}：{count} 条</p>)}{details.rejectedHints.map((item,index)=><p key={index}>{item.reason}{catalogSourceUrl(item.sourceUrl)&&<> · <a href={catalogSourceUrl(item.sourceUrl)} target="_blank" rel="noreferrer">核对该来源 ↗</a></>}{catalogSourceUrl(item.url)&&<> · <a href={catalogSourceUrl(item.url)} target="_blank" rel="noreferrer">查看图片线索 ↗</a></>}</p>)}</details>}
   {details.filteredHints>0&&!details.rejectedHints&&<p>这份历史结果未记录逐条过滤原因，仅保留总数及网页读取情况。</p>}
   {details.unsupportedSources.length>0&&<details><summary>{details.unsupportedSources.length} 个来源未满足酒款页面采集条件</summary>{details.unsupportedSources.filter(catalogSourceUrl).slice(0,10).map(url=><p key={url}><a href={url} target="_blank" rel="noreferrer">打开来源核对 ↗</a></p>)}</details>}
  </>}
  {report.failures.map((f,i)=><p key={i}>{f.message}{catalogSourceUrl(f.url)&&<> · <a href={f.url} target="_blank" rel="noreferrer">查看来源 ↗</a></>}</p>)}
  <p>零候选表示本次未取得可展示素材，不代表网上没有图片。可补充英文名或酒厂，也可点击重新搜索获取新结果。</p>
 </details>}</div>;
}
