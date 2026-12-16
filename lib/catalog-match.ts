import type {Evidence} from './catalog-research';
import type {SearchOutcome} from './catalog-search';
import {conflictingImageEdition,imageFilenameText} from './catalog-image-identity';
import {catalogSourceUrl} from './catalog-source-url';

export type ResearchMatchDecision='pending'|'matched'|'different';
export type ResearchMatchCandidate={nameEvidence?:import('./catalog-identity').NameEvidence[];key:string;chineseName:string;name:string;brewery:string;version:string;specification:string;evidence:Evidence[];sources:{url:string;label:string}[];differences:string[];decision:ResearchMatchDecision;decisionVersion:number;reusedDecision?:boolean};
const clean=(value:unknown,max=500)=>typeof value==='string'?value.trim().slice(0,max):'';
export function researchSourceUrl(url:string){const safe=catalogSourceUrl(url);if(!safe||safe.length>2000)return '';if(safe.startsWith('https:')){const parsed=new URL(safe);if(parsed.username||parsed.password)return '';}return safe;}
const source=researchSourceUrl;
const meaningful=(value:string)=>value||'未知，须核对';
/** A candidate is a source-specific interpretation, never a confirmed master or a translation invented by this helper. */
export function approximateResearchCandidates(outcome:SearchOutcome):ResearchMatchCandidate[]{
 if(outcome.review?.approximateCandidates?.length)return candidateDifferences(outcome.review.approximateCandidates);
 const evidence=outcome.review?.evidence||outcome.evidence||[];
 if(outcome.review?.identity==='matched'&&!evidence.some(item=>item.state==='conflict'))return [];
 const urls=[...new Set(evidence.map(item=>source(item.url)).filter(Boolean))];
 const groups=urls.map(url=>evidence.filter(item=>source(item.url)===url));
 if(!groups.length&&evidence.length)groups.push(evidence);
 const name=outcome.candidateIdentity?.name||outcome.identity?.name||evidence.find(item=>item.field===5)?.value||'';
 const brewery=outcome.candidateIdentity?.brewery||outcome.identity?.brewery||'';
 const candidates=groups.map((items,index)=>({key:'candidate:'+index,chineseName:clean(outcome.values[0])+' · 来源候选'+(index+1),name:clean(name),brewery:clean(brewery),version:'',specification:'',nameEvidence:outcome.nameEvidence?.filter(item=>items.some(proof=>proof.url===item.url)),evidence:items,sources:outcome.sources.filter(item=>items.some(e=>e.url===item.url)&&source(item.url)).map(item=>({...item,url:source(item.url)})),differences:[],decision:'pending' as const,decisionVersion:0}));
 return candidateDifferences(candidates);
}
export function candidateDifferences(candidates:ResearchMatchCandidate[]):ResearchMatchCandidate[]{
 const normalized=(value:string)=>value.normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
 const evidenceValue=(value:string)=>value.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase();
 const sameSharedFields=(left:{field:number|string;value:string}[],right:{field:number|string;value:string}[])=>{
  for(const field of new Set([...left,...right].map(item=>item.field))){
   const l=new Set(left.filter(item=>item.field===field).map(item=>evidenceValue(item.value))),r=new Set(right.filter(item=>item.field===field).map(item=>evidenceValue(item.value)));
   if(l.size&&r.size&&(l.size!==r.size||[...l].some(value=>!r.has(value))))return false;
  }return true;
 };
 const compatible=(left:ResearchMatchCandidate,right:ResearchMatchCandidate)=>{
  if(!left.name&&!left.brewery||!right.name&&!right.brewery)return false;
  if((['name','brewery','version','specification'] as const).some(field=>normalized(left[field])!==normalized(right[field])))return false;
  if(!sameSharedFields(left.evidence,right.evidence)||!sameSharedFields(left.nameEvidence||[],right.nameEvidence||[]))return false;
  return left.decision===right.decision;
 };
 const merged:ResearchMatchCandidate[]=[];
 for(const candidate of candidates){
  const existing=merged.find(item=>compatible(item,candidate));
  if(!existing){merged.push({...candidate,evidence:[...candidate.evidence],sources:[...candidate.sources],nameEvidence:[...(candidate.nameEvidence||[])]});continue;}
  existing.evidence=[...existing.evidence,...candidate.evidence].filter((item,index,all)=>all.findIndex(other=>JSON.stringify(other)===JSON.stringify(item))===index);
  existing.differences=[...new Set([...existing.differences,...candidate.differences])];
  existing.sources=[...existing.sources,...candidate.sources].filter((item,index,all)=>all.findIndex(other=>other.url===item.url)===index);
  existing.nameEvidence=[...(existing.nameEvidence||[]),...(candidate.nameEvidence||[])].filter((item,index,all)=>all.findIndex(other=>JSON.stringify(other)===JSON.stringify(item))===index);
 }
 candidates=merged.slice(0,2);
 return candidates.map((candidate,index)=>{
  const other=candidates[1-index],differences:string[]=[];
  for(const [label,field] of [['原文名称','name'],['酒厂','brewery'],['版本','version'],['规格','specification']] as const){
   if(!candidate[field])differences.push(label+'未知，须核对');else if(other&&candidate[field]!==other[field])differences.push(label+'：'+candidate[field]+'；另一候选：'+meaningful(other[field]));
  }
  for(const [field,label] of [[1,'酒精度'],[2,'中文介绍'],[4,'产地']] as const){const own=candidate.evidence.filter(e=>e.field===field).map(e=>e.value).join(' / '),alternative=other?.evidence.filter(e=>e.field===field).map(e=>e.value).join(' / ');if(other&&own!==alternative)differences.push(label+'资料不同，请对照下方来源原文');}
  if(other&&candidate.sources.map(s=>s.url).join()!==other.sources.map(s=>s.url).join())differences.push('来源不同，可能只是译名或资料版本差异，尚不能认定为同一实物');
  return {...candidate,key:'candidate:'+index,differences:[...new Set([...candidate.differences,...differences])]};
 });
}
export function withApproximateCandidates(outcome:SearchOutcome):SearchOutcome{
 const candidates=approximateResearchCandidates(outcome);if(!candidates.length)return outcome;
 return {...outcome,review:{...(outcome.review||{testedAt:'',identity:'missing',warning:'',evidence:outcome.evidence||[]}),approximateCandidates:candidates}};
}
export function researchCandidateOutcome(outcome:SearchOutcome,candidate:ResearchMatchCandidate):SearchOutcome{
 const urls=new Set(candidate.sources.map(item=>item.url)),ibuEvidence=(outcome.ibuEvidence||outcome.review?.ibuEvidence||[]).filter(item=>urls.has(item.url));
 // Source-specific alternatives cannot inherit another version's photos.
 const requested=[candidate.name,candidate.version].filter(Boolean).join(' ');
 const mediaCandidates=(outcome.mediaCandidates||outcome.review?.images||[]).filter(image=>urls.has(image.sourceUrl)&&
  !conflictingImageEdition([image.label,imageFilenameText(image.url),image.vision?.name,image.vision?.year].join(' '),requested));
 const searchPro=outcome.searchPro?{...outcome.searchPro,pages:outcome.searchPro.pages.filter(page=>urls.has(page.url))}:undefined;
 return {...outcome,mediaCandidates,searchPro,ibuEvidence,nameEvidence:candidate.nameEvidence,identity:{name:candidate.name||candidate.chineseName,brewery:candidate.brewery},evidence:candidate.evidence,sources:candidate.sources,review:{...(outcome.review||{testedAt:'',warning:''}),images:mediaCandidates,mediaSearch:mediaCandidates.length?outcome.review?.mediaSearch:undefined,identity:'ambiguous',warning:'近似资料须由你判定匹配；采用时仍逐项核对原文、版本和规格。',ibuEvidence,evidence:candidate.evidence,approximateCandidates:undefined}};
}
