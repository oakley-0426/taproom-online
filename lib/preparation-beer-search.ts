import {classificationKey,classificationPatch} from './catalog-classifications';
import {untappdRatingEvidence} from './catalog-rating';
import {catalogFields,type CatalogRow} from './catalog';
import type {SearchOutcome} from './catalog-search';
import {textConfirmationChoice} from './catalog-confirmation';
import {catalogTextEvidence} from './catalog-adoption';
import {catalogSourceUrl} from './catalog-source-url';
import type {PreparationForms,BeerInfoAdoption} from './preparation-types';
import {approximateResearchCandidates,researchCandidateOutcome,type ResearchMatchCandidate} from './catalog-match';
import {styles} from './domain';
import {catalogSearchState} from './catalog-search-state';
import {catalogImageCandidates,imageCandidates} from './catalog-image-confirmation';
import {imageNameMatches,type MediaCandidate} from './catalog-media';
import {imageFilenameText,conflictingImageEdition} from './catalog-image-identity';
import type {ImageSearchReport} from './catalog-search';
import {beerIbuIssue} from './beer-information';

export type BeerInfoField='beerName'|'beerEnglishName'|'brewery'|'breweryEnglishName'|'rating'|'style'|'origin'|'abv'|'ibu'|'description';
export type BeerInfoChoice={key:string;field:BeerInfoField;label:string;value:string;patch:PreparationForms;ratingCount?:number;references?:{url:string;label:string;quote?:string}[];sourceUrl?:string;sourceLabel:string;quote?:string;manualReview?:boolean;warning?:string};
export type BeerInfoResult={matchCandidate?:ResearchMatchCandidate;id:string;version?:number;name:string;brewery:string;label:string;choices:BeerInfoChoice[];searchDraftKey?:string;savedDraftId?:string;searchName?:string;sourceRowId?:string;mediaCandidates?:MediaCandidate[];mediaSearch?:ImageSearchReport;sources?:{url:string;label:string}[];warning?:string;message?:string;diagnostics?:string;unavailable?:{label:string;reason:string}[]};
export type BeerInfoLookup={results:BeerInfoResult[];passages:{url:string;label:string;snippet:string}[];libraryAvailable:boolean};
const key=(value:string)=>value.toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
const known=(value:string|undefined)=>!!value?.trim()&&!['未知','待分类','待核实','不详','N/A'].includes(value.trim());
const sourceUrl=(value:string)=>{const safe=catalogSourceUrl(value);if(!safe||safe.length>2000)return '';if(safe.startsWith('https:')){const parsed=new URL(safe);if(parsed.username||parsed.password)return '';}return safe;};
const fields:{field:BeerInfoField;label:string;read:(row:CatalogRow)=>string|undefined}[]=[
 {field:'beerName',label:'酒名',read:row=>row.values[0]},
 {field:'beerEnglishName',label:'英文酒名',read:row=>row.values[5]},
 {field:'brewery',label:'酒厂 / 品牌',read:row=>row.brewery},
 {field:'breweryEnglishName',label:'英文酒厂 / 品牌',read:row=>row.breweryEnglishName},
 {field:'rating',label:'Untappd 评分',read:row=>row.values[3]},
 {field:'style',label:'酒型',read:row=>row.style},
 {field:'origin',label:'产地',read:row=>row.origin||row.values[4]},
 {field:'abv',label:'酒精度',read:row=>row.values[1]},
 {field:'ibu',label:'苦度 IBU',read:row=>row.ibu},
 {field:'description',label:'酒款介绍',read:row=>row.values[2]},
];
/** Only send dossier hints when the query still identifies the beer being edited. */
export function preparationSearchHints(query:string,beerName:string,forms:PreparationForms){
 const normalize=(value:string)=>value.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
 const target=normalize(query);
 if(!target||![beerName,forms.beerEnglishName,forms.originalBeerDescription].some(value=>value&&normalize(value)===target))return {};
 return {
  english:forms.beerEnglishName?.slice(0,500),
  breweryEnglish:forms.breweryEnglishName?.slice(0,500),
  originalDescription:(forms.originalBeerDescription||beerName).slice(0,500),
  brewery:forms.brewery?.slice(0,500),
  style:(forms.styleLabel||forms.style)?.slice(0,500),
  origin:(forms.originLabel||forms.origin)?.slice(0,500),
  abv:forms.abv?.slice(0,500),
 };
}

/** Return shared beer information only. Orders, prices, cups and stock never enter the editor. */
export function localBeerInfoResults(rows:CatalogRow[],query:string):BeerInfoResult[]{
 const needle=key(query);if(!needle)return [];
 return rows.filter(row=>key(row.values[0]||'').includes(needle)||key(row.values[5]||'').includes(needle)||key(row.brewery||'').includes(needle)||key(row.breweryEnglishName||'').includes(needle)).sort((a,b)=>Number(key(b.values[0]||'')===needle)-Number(key(a.values[0]||'')===needle)).slice(0,8).map(row=>({
  id:row.id,sourceRowId:row.id,version:row.version,name:row.values[0],brewery:row.brewery||'',label:row.beerId?'现有酒款档案':'现有资料工作表',mediaCandidates:imageCandidates(row.mediaCandidates||row.review?.images,row.values[0]),mediaSearch:row.review?.mediaSearch,
  choices:fields.flatMap(({field,label,read})=>{let value=read(row)?.trim();if(!known(value)||value!.length>(field==='description'?4000:field==='abv'?80:500))return [];if(field==='abv'&&(!Number.isFinite(Number(value))||Number(value)<0||Number(value)>100))return [];
   if(field==='rating'&&(!Number.isFinite(Number(value))||Number(value)<0||Number(value)>5))return [];
   if(field==='ibu'&&beerIbuIssue(value))return [];
   if(field==='style'&&!styles.includes(value!))return [];
   if(field==='origin'&&!['中国','日本','欧洲','美洲','其他','未知'].includes(value!)){const converted=textConfirmationChoice({...row,review:{testedAt:'',identity:'matched',warning:'',evidence:[{field:4,value:value!,url:'',quote:'',state:'needs_review'}]}},'field:0',true);if(!converted||converted.blocked&&!converted.manualReview)return [];value=converted.value;}
   const patch:PreparationForms={[field]:value};if(field==='style')patch.styleLabel=row.styleLabel||'';if(field==='origin')patch.originLabel=row.originLabel||'';
   const ratingProof=field==='rating'?row.review?.evidence?.find(item=>verifiedUntappdEvidence(item)&&Number(item.value)===Number(value)):undefined;
   return [{key:row.id+':'+field,field,label,value:value!,patch,sourceLabel:row.beerId?'现有酒款档案':'现有资料工作表',sourceUrl:field==='rating'?(ratingProof?sourceUrl(ratingProof.url):undefined):row.sources?.map(source=>sourceUrl(source.url)).find(Boolean)||undefined,...(ratingProof?{ratingCount:ratingProof.ratingCount,quote:ratingProof.quote,sourceLabel:'Untappd 已保存来源'}:{}),...(field==='rating'?{manualReview:true,warning:'现有评分尚未由本次 Untappd 来源核实，请先核对平台和酒款版本'}:{})}];
  }),
 }));
}
/** Use the catalog review rules, including canonical origin mapping and invalid-value rejection. */
export function researchedBeerInfoResult(outcome:SearchOutcome):BeerInfoResult{
 // Older/local responses may contain valid saved fields or top-level evidence
 // without a review. Keep those reviewable and require an explicit human check;
 // a missing verifier must never turn returned information into an empty card.
 const review=outcome.review||{testedAt:'',identity:'missing',warning:'当前结果尚未完成酒款身份核验，请核对来源和版本。',evidence:outcome.evidence||[]};
 const row:CatalogRow={id:'preview',version:0,values:outcome.values,review,sources:outcome.sources};
 const labels:Record<number,{field:BeerInfoField;label:string}>={3:{field:'rating',label:'Untappd 评分'},5:{field:'beerEnglishName',label:'英文酒名'},1:{field:'abv',label:'酒精度'},2:{field:'description',label:'酒款介绍'},4:{field:'origin',label:'产地'}};
 const unavailable:{label:string;reason:string}[]=[];
 const choices:BeerInfoChoice[]=catalogTextEvidence(row).flatMap<BeerInfoChoice>((evidence,index)=>{const choice=textConfirmationChoice(row,'field:'+index,true),info=choice&&labels[choice.field];if(!choice)return [];if(!info){unavailable.push({label:catalogFields[choice.field]||'其他资料',reason:'本步骤不写入此字段，可在酒款数据库的批量资料维护中继续核对。'});return [];}if(choice.blocked&&!choice.manualReview||!known(choice.value)){unavailable.push({label:info.label,reason:choice.blocked||'来源未提供明确资料'});return [];}
  const source=sourceUrl(choice.sourceUrl)||undefined;
  if(info.field==='rating'&&!verifiedUntappdEvidence(evidence)){unavailable.push({label:'Untappd 评分',reason:'来源未证明这是当前酒款的 Untappd 评分；原值保留。'});return [];}
  const origin=info.field==='origin'&&outcome.classifications?.find(option=>option.kind==='origin'&&classificationKey('origin',option.name)===classificationKey('origin',evidence.value));
  if(origin)return [{key:choice.key,...info,value:origin.name,patch:classificationPatch('origin',origin.name,[origin]),sourceUrl:source,sourceLabel:outcome.sources.find(item=>item.url===source)?.label||'联网检索资料',quote:choice.quote}];
  return [{key:choice.key,...info,value:choice.value,patch:{[info.field]:choice.value,...(info.field==='origin'?{originLabel:''}:{})},...(info.field==='rating'?{ratingCount:evidence.ratingCount}:{}),sourceUrl:source,sourceLabel:outcome.sources.find(item=>item.url===source)?.label||'联网检索资料',quote:choice.quote,manualReview:choice.manualReview,warning:choice.blocked||undefined}];
 });
 for(const [index,proof] of (outcome.ibuEvidence||outcome.review?.ibuEvidence||[]).entries()){
  if(!proof.sourceValidated||proof.state==='rejected'||!known(proof.value)||!sourceUrl(proof.url)||!proof.quote.trim()||beerIbuIssue(proof.value))continue;
  const manualReview=review.identity!=='matched'||proof.state==='conflict';
  choices.push({key:'ibu:'+index,field:'ibu',label:'苦度 IBU',value:proof.value,patch:{ibu:proof.value},sourceUrl:sourceUrl(proof.url),sourceLabel:outcome.sources.find(item=>item.url===proof.url)?.label||'苦度资料来源',quote:proof.quote,manualReview,warning:proof.state==='conflict'?'来源中的苦度存在差异，请核对酒款与批次后采用':manualReview?'请先核对本项苦度属于当前酒款与版本':undefined});
 }
 if(!choices.some(choice=>choice.field==='ibu'))unavailable.push({label:'苦度 IBU',reason:'本次未取得有明确来源的可填苦度；原值保留，可选填。'});
 if(!choices.some(choice=>choice.field==='rating')&&!unavailable.some(item=>item.label==='Untappd 评分'))unavailable.push({label:'Untappd 评分',reason:'本次来源未取得同时含评分与人数、可核对酒厂和版本的 Untappd 酒款评分；原值保留。'});
 choices.push(...researchedIdentityChoices(outcome));
 const sources=outcome.sources.flatMap(item=>{const url=sourceUrl(item.url);return url?[{url,label:item.label||'检索来源'}]:[];}).filter((item,index,all)=>all.findIndex(other=>other.url===item.url)===index);
 const available=imageCandidates(outcome.mediaCandidates||review.images,outcome.values[0]);
 const state=catalogSearchState(outcome),message=choices.length?'核对后逐项填入，保存资料后更新主档。':available.length?'已取得图片候选，请核对酒款、版本和用途。':sources.length?'已找到来源，暂无有效可填资料。可调整查询或手动编辑。':'暂无有效匹配。请补充酒厂、版本或调整酒名。';
 return {id:'online',searchName:outcome.values[0],name:outcome.identity?.name||outcome.values[0],brewery:outcome.identity?.brewery||'',label:state.label,choices:deduplicateBeerInfoChoices(choices),sources,mediaCandidates:available,mediaSearch:review.mediaSearch,warning:review.warning|| (review.identity!=='matched'?'酒款身份尚未确认，请核对同名酒款、酒厂与版本。':''),message,diagnostics:[state.message,outcome.message].filter(Boolean).filter((item,index,all)=>all.indexOf(item)===index).join(' '),unavailable};
}

/** Adapt search media to the existing review UI without exposing order/stock fields. */
export function beerInfoMediaRow(result:BeerInfoResult,forms:PreparationForms={}):CatalogRow{
 const values=Array(30).fill('');values[0]=result.name;values[6]=forms.labelUrl||'';values[7]=forms.imageUrl||'';
 return {id:result.id,version:result.version||0,values,mediaCandidates:imageCandidates(result.mediaCandidates,result.name),review:{testedAt:'',identity:result.matchCandidate?'ambiguous':'missing',warning:'',evidence:[],mediaSearch:result.mediaSearch}};
}
/** The destination is a human choice; imports always identify the original source category. */
export function beerInfoImageSelection(result:BeerInfoResult,selection:string){
 const match=selection.match(/^image:(\d{1,3}):(6|7)$/);if(!match)return undefined;
 const candidate=catalogImageCandidates(beerInfoMediaRow(result))[Number(match[1])];if(!candidate)return undefined;
 const target=Number(match[2])===6?'labelUrl' as const:'imageUrl' as const;
 const reference=result.savedDraftId?{savedDraftId:result.savedDraftId}:result.searchDraftKey?{searchDraftKey:result.searchDraftKey}:{};
 return {candidate,target,body:{rowId:result.sourceRowId||result.id,field:candidate.field,url:candidate.url,name:result.searchName||result.name,...reference}};
}

/** Keep each approximate interpretation separate; none becomes a master by appearing here. */
export function researchedBeerInfoResults(outcome:SearchOutcome):BeerInfoResult[]{
 const candidates=approximateResearchCandidates(outcome);
 if(!candidates.length)return [researchedBeerInfoResult(outcome)];
 // A confirmed product with source-specific wording/packaging alternatives still
 // owns its verified main evidence (including the exact Untappd score). Show
 // field differences for review, rather than replacing all main fields with two
 // partial interpretations. Actual differences remain reviewable per field;
 // no saved version-match decision is required to edit or adopt a field.
 const identity=outcome.identity||outcome.candidateIdentity;
 const packaging=(value:string)=>/^(?:易拉罐|罐装|瓶装|桶装|can|bottle|keg)$/i.test(value.trim());
 if(outcome.review?.identity==='matched'&&identity?.name&&identity.brewery&&candidates.every(candidate=>key(candidate.name)===key(identity.name)&&key(candidate.brewery)===key(identity.brewery)&&(!candidate.version||packaging(candidate.version))&&!candidate.specification))return [researchedBeerInfoResult(outcome)];

 const alternatives=candidates.map(candidate=>({...researchedBeerInfoResult(researchCandidateOutcome(outcome,candidate)),id:'online:'+candidate.key,name:candidate.chineseName,label:'来源资料 '+(candidates.indexOf(candidate)+1),matchCandidate:candidate}));
 // A version-specific reference retains its own confirmation controls alongside the main evidence.
 const product=researchedBeerInfoResult(outcome);
 if(outcome.review?.identity==='matched'&&outcome.identity&&(product.choices.length||product.mediaCandidates?.length))return [product,...alternatives];
 // The photo source may be independent of all text sources. Keep it attached
 // to the submitted search, without assigning it to another beer or batch.
 const separate=product.mediaCandidates?.filter(image=>!alternatives.some(a=>a.mediaCandidates?.some(m=>m.url===image.url)));
 if(separate?.length){
  // An older saved result can have one named product but several image
  // publishers. Keep its manual text checks visible beside its own photos.
  // Do not transfer photos to another interpretation, edition or vintage.
  const only=candidates[0],stored=outcome.identity;
  if(candidates.length===1&&stored?.name&&stored.brewery&&only.decision!=='different'&&!only.version&&!only.specification&&
    key(only.name)===key(stored.name)&&key(only.brewery)===key(stored.brewery)&&
    separate.every(m=>{
     const hint=[m.label,imageFilenameText(m.url),imageFilenameText(m.sourceUrl),m.vision?.name,m.vision?.year].join(' ');
     return m.productScoped&&outcome.sources.some(s=>s.url===m.sourceUrl)&&imageNameMatches(m.label,stored.name)&&
      !conflictingImageEdition(hint,stored.name)&&!conflictingImageEdition(stored.name,hint)&&
      (hint.match(/\b(?:19|20)\d{2}\b/g)||[]).every(year=>stored.name.includes(year));
    })){
   return [{...alternatives[0],sources:product.sources,mediaCandidates:product.mediaCandidates,mediaSearch:product.mediaSearch}];
  }
  const images={...product,id:'online:images',name:outcome.values[0],brewery:'',label:'本次检索的图片',choices:[],mediaCandidates:separate,message:'请按原检索酒名核对图片，可在参考资料中切换查看其他来源。'};
  return [images,...alternatives];
 }
 if(product.mediaSearch&&!product.mediaCandidates?.length)alternatives[0].mediaSearch=product.mediaSearch;
 return alternatives;
}

/** Only a product page, explicit platform and a rating count establish Untappd semantics. */
export const verifiedUntappdEvidence=untappdRatingEvidence;

/** Names are split by the research model against page evidence, never by spaces in an order line. */
export function researchedIdentityChoices(outcome:SearchOutcome):BeerInfoChoice[]{
 const identity=outcome.identity||outcome.candidateIdentity;if(!identity&&!outcome.nameEvidence?.length)return [];
 const evidence=outcome.review?.evidence||outcome.evidence||[],choices:BeerInfoChoice[]=(outcome.nameEvidence||[]).flatMap(proof=>sourceUrl(proof.url)&&proof.value.trim()?[{key:'identity:'+proof.field,field:proof.field,label:proof.field==='beerEnglishName'?'英文酒名':proof.field==='beerName'?'酒名':proof.field==='breweryEnglishName'?'英文酒厂 / 品牌':'酒厂 / 品牌',value:proof.value,patch:{[proof.field]:proof.value},sourceUrl:sourceUrl(proof.url),sourceLabel:outcome.sources.find(item=>item.url===proof.url)?.label||'名称拆分来源',quote:proof.quote,manualReview:outcome.review?.identity!=='matched',warning:outcome.review?.identity!=='matched'?'名称与酒厂须核对同名版本后采用':undefined}]:[]);
 for(const [kind,value] of [['name',identity?.name],['brewery',identity?.brewery]] as const){
  if(!value?.trim()||value.length>500)continue;
  const proof=evidence.find(item=>item.quote?.toLocaleLowerCase().includes(value.toLocaleLowerCase())&&sourceUrl(item.url)&&item.state!=='rejected');
  if(!proof)continue;
  const latin=/[A-Za-z]/.test(value)&&!/[\u4e00-\u9fff]/.test(value),field:BeerInfoField=kind==='name'?(latin?'beerEnglishName':'beerName'):(latin?'breweryEnglishName':'brewery');
  choices.push({key:'identity:'+field,field,label:field==='beerEnglishName'?'英文酒名':field==='beerName'?'酒名':field==='breweryEnglishName'?'英文酒厂 / 品牌':'酒厂 / 品牌',value,patch:{[field]:value},sourceUrl:sourceUrl(proof.url),sourceLabel:outcome.sources.find(item=>item.url===proof.url)?.label||'名称拆分来源',quote:proof.quote,manualReview:outcome.review?.identity!=='matched',warning:outcome.review?.identity!=='matched'?'名称与酒厂须核对同名版本后采用':undefined});
 }
 return choices.filter((choice,index,all)=>all.findIndex(item=>item.field===choice.field&&item.value===choice.value)===index);
}

/** Bind a rating reference to the identity visible when it was explicitly adopted.
 * This is personal draft provenance, never a server-approved identity assertion. */
export function preparationRatingIdentity(forms:PreparationForms){
 return (['beerName','beerEnglishName','brewery','breweryEnglishName'] as const).map(field=>{const value=(forms[field]||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase();return value.length+':'+value;}).join('|');
}
/** Recover only a reference for this score and identity; historical sources stay in the draft. */
export function preparationRatingReference(forms:PreparationForms):BeerInfoAdoption&{ratingCount:number}|undefined{
 try{const records=JSON.parse(forms.beerInfoAdoptions||'[]');if(!Array.isArray(records))return undefined;return records.slice().reverse().find(item=>item?.field==='rating'&&item.value===forms.rating&&item.ratingIdentity===preparationRatingIdentity(forms)&&Number.isSafeInteger(item.ratingCount)&&item.ratingCount>0&&sourceUrl(item.sourceUrl||'')&&item.sourceUrl.startsWith('https://')&&untappdRatingEvidence({field:3,value:item.value,url:item.sourceUrl,quote:item.quote||'',platform:'Untappd',ratingCount:item.ratingCount,state:'needs_review'}));}catch{return undefined;}
}

/** Identical values share one field choice while every supporting reference remains available. */
export function deduplicateBeerInfoChoices(choices:BeerInfoChoice[]):BeerInfoChoice[]{
 const merged:BeerInfoChoice[]=[];
 for(const choice of choices){const existing=merged.find(item=>item.field===choice.field&&item.value===choice.value&&item.ratingCount===choice.ratingCount&&JSON.stringify(item.patch)===JSON.stringify(choice.patch)&&!!item.manualReview===!!choice.manualReview);
  if(!existing){merged.push({...choice,references:[...(choice.references||[])]});continue;}
  if(choice.sourceUrl&&choice.sourceUrl!==existing.sourceUrl)existing.references=[...(existing.references||[]),{url:choice.sourceUrl,label:choice.sourceLabel,quote:choice.quote},...(choice.references||[])].filter((item,index,all)=>all.findIndex(other=>other.url===item.url&&other.quote===item.quote)===index);
 }
 return merged;
}

/** Remove only the redundant identity sentence; review requirements stay unchanged. */
export function beerInfoChoiceWarning(warning=''){return warning.replace(/(?:酒款身份尚未确认，可人工确认|名称与酒厂须核对同名版本后采用)[。.]?/g,'').trim();}
