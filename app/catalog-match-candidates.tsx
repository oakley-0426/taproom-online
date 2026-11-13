import type {ResearchMatchCandidate} from '@/lib/catalog-match';
import {researchSourceUrl} from '@/lib/catalog-match';

/** Source differences are reference material, never an adoption prerequisite. */
export default function CatalogMatchCandidates({candidates}:{candidates:ResearchMatchCandidate[]}){
 const sources=candidates.flatMap(candidate=>candidate.sources).filter((item,index,all)=>all.findIndex(other=>other.url===item.url)===index);
 const details=candidates.flatMap(candidate=>[candidate.name,candidate.brewery,candidate.version,candidate.specification].filter(Boolean).join(' · ')).filter((item,index,all)=>all.indexOf(item)===index);
 if(!sources.length&&!details.length)return null;
 return <details className="catalog-research-references"><summary>来源资料与已知规格</summary>{details.map(detail=><p key={detail}>{detail}</p>)}{sources.map(source=>{const url=researchSourceUrl(source.url);return url?<p key={url}><a href={url} target="_blank" rel="noreferrer">{source.label||'资料来源'} ↗</a></p>:null;})}<small>核对来源后可逐项填入；未提供的版本或规格保持未知。</small></details>;
}
