import {catalogSourceUrl as sourceUrl} from '@/lib/catalog-source-url';
type Citation={url:string;quote:string;quoteZh?:string};
type Source={url:string;label:string};


export default function CatalogResearchSources({url,quote,quoteZh,citations,sources,showEvidence=true}:{url:string;quote:string;quoteZh?:string;citations?:Citation[];sources?:Source[];showEvidence?:boolean}){
 const references=[{url,quote,quoteZh},...(citations||[])];
 const links=[...new Set(references.map(item=>sourceUrl(item.url)).filter(Boolean))];
 return <div className="catalog-research-sources">
  <div className="catalog-research-source-links"><b>信息来源：</b>{links.length?links.map(link=>{const known=sources?.find(item=>item.url===link),local=link.startsWith('/api/catalog/files/');return <span key={link}><a href={link} target="_blank" rel="noreferrer">{known?.label||(local?'本地资料文件':new URL(link).hostname)}{!local&&known?.label?' · '+new URL(link).hostname:''} ↗</a>{sources&&!known&&<small>本次搜索未取得该来源，请自行核对链接</small>}</span>;}):<span>未提供可追溯来源</span>}</div>
  {!sourceUrl(url)&&links.length>0&&<small>该项未提供主引用来源，以上为补充引用。</small>}
  {showEvidence&&(references.some(item=>item.quote||item.quoteZh)?<details><summary>查看引用依据</summary>{references.filter(item=>item.quote||item.quoteZh).map((item,index)=><div key={index}>{item.quoteZh&&<p>{item.quoteZh}</p>}{item.quote&&<p>{item.quote}</p>}{sourceUrl(item.url)&&<a href={item.url} target="_blank" rel="noreferrer">引用来源 ↗</a>}</div>)}</details>:<small>未提供引用原文，请自行核对后确认。</small>)}
 </div>;
}
