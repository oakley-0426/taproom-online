import {untappdRatingEvidence} from './catalog-rating';
import {beerIbuIssue} from './beer-information';
import type {Beer} from './domain';
import type {CatalogRow} from './catalog';
import type {PosterEdits,PosterTemplate} from './poster-renderer';

export type PosterBeer={id:string;masterId?:string;name:string;brewery:string;style:string;origin:string;abv:string;ibu?:string;english:string;description:string;menuDescription?:string;rating:string;ratingVerified?:boolean;artwork:string;tags:string[];status:string};
const clean=(value:string|undefined)=>value?.trim()??'';
const verifiedRating=(rows:CatalogRow[],rating:string)=>rows.some(row=>row.review?.applied?.some(item=>item.field===3&&item.value===rating&&row.review?.evidence?.some(evidence=>evidence.value===rating&&evidence.url===item.sourceUrl&&untappdRatingEvidence(evidence))));
const known=(value:string|undefined)=>['未知','待分类','待核实'].includes(clean(value))?'':clean(value);
export const posterLabelUrl=(value:string|undefined)=>/^\/api\/beer-images\/[a-f0-9-]{36}$/i.test(value??'')?value!:'';

// Use saved worksheet values, never research candidates or images of the beer body.
export function posterBeerOptions(beers:Beer[],rows:CatalogRow[]):PosterBeer[]{
 const linkedIds=new Set<string>();
 const options:PosterBeer[]=rows.filter(row=>clean(row.values[0])).flatMap(row=>{
  const beer=beers.find(b=>b.id===row.beerId);
  if(beer&&linkedIds.has(beer.id))return [];
  if(beer)linkedIds.add(beer.id);
  const linked=beer?rows.filter(r=>r.beerId===beer.id&&clean(r.values[0])).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0):[];
  // Projected linked rows normally agree on shared fields. Older saved rows may
  // contain a fallback where the master is blank: use one deterministic source
  // so the picker and server fact check agree regardless of query order.
  const source=linked[0]??row,v=source.values;
  return [{id:beer?`beer:${beer.id}`:`row:${row.id}`,masterId:beer?.id,name:clean(v[0]),brewery:known(source.brewery||beer?.brewery),style:known(source.styleLabel||beer?.styleLabel||source.style||beer?.style),origin:known(source.originLabel||beer?.originLabel||v[4]),abv:clean(v[1]),...(beer?.ibu!==undefined?{ibu:clean(beer.ibu)}:{}),english:clean(v[5]),description:clean(v[2]),menuDescription:clean(v[26]),rating:clean(v[3]),ratingVerified:verifiedRating(beer?linked:[source],clean(v[3])),artwork:posterLabelUrl(v[6]??beer?.imageUrl),tags:beer?.tags??[],status:beer?`共享酒款资料 · 关联工作表 ${linked.length} 行`:row.beerId?'工作表资料 · 酒款关联已失效':row.status||'工作表资料'}];
 });
 for(const beer of beers){
  if(rows.some(row=>row.beerId===beer.id&&clean(row.values[0])))continue;
  options.push({id:`beer:${beer.id}`,masterId:beer.id,name:beer.name,brewery:known(beer.brewery),style:known(beer.styleLabel||beer.style),origin:known(beer.originLabel||beer.origin),abv:clean(beer.abv),...(beer.ibu!==undefined?{ibu:clean(beer.ibu)}:{}),english:clean(beer.catalog?.['5']),description:clean(beer.catalog?.['2']),menuDescription:clean(beer.catalog?.['26']),rating:clean(beer.catalog?.['3']),artwork:posterLabelUrl(beer.catalog?.['6']??beer.imageUrl),tags:beer.tags,status:'酒款资料库'});
 }
 return options;
}
export function posterSelectionKey(selection:{id:string;masterId?:string}|undefined,rows:CatalogRow[]){
 if(!selection)return '';
 const masterId=selection.masterId||(selection.id.startsWith('row:')?rows.find(row=>row.id===selection.id.slice(4))?.beerId:undefined);
 return masterId?'beer:'+masterId:selection.id;
}
function ibuFromDescription(description:string){
 if(/待核对|未确认|不确定|版本冲突/.test(description))return '';
 const values=[...description.matchAll(/\bIBU\s*[:：]?\s*(\d+(?:\.\d+)?)(?![\d.])/gi)].map(match=>match[1]);
 return values.length&&new Set(values).size===1?values[0]:'';
}
export function posterBeerContent(beer:PosterBeer,template:PosterTemplate){
 const rating=/^[0-5](?:\.\d{1,3})?$/.test(beer.rating)&&Number(beer.rating)<=5?beer.rating:'N/A';
 const abv=beer.abv.replace(/%$/,'').trim(),validAbv=abv!==''&&Number.isFinite(Number(abv))&&Number(abv)>=0&&Number(abv)<=100;
 const ibu=beer.ibu!==undefined&&!beerIbuIssue(beer.ibu)?clean(beer.ibu):ibuFromDescription(beer.description);
 const text:Record<string,string>={
  title:[beer.name,beer.style].filter(Boolean).join('\n'),brewery:beer.brewery,brewery1:'',brewery2:'',collaboration:'',english:beer.english,rating,...(template.layoutVersion?{ratingLabel:'UNTAPPD'}:{}),
  attributes:[beer.origin,`ABV: ${validAbv?abv+'%':'—'}`,`IBU: ${ibu||'N/A'}`].filter(Boolean).join('  '),
  headline:'',taste:'',tagline:'',
 };
 const edits:PosterEdits={};const shortened:string[]=[];
 for(const [key,value] of Object.entries(text)){
  const field=template.fields.find(f=>f.key===key);
  if(value.length>500)shortened.push(field?.label??key);
  edits[key]={text:value.length>500?value.slice(0,499)+'…':value,scale:1,color:field?.color??'#000000',fit:'adapt'};
 }
 const missing=[!beer.brewery&&'酒厂',!beer.english&&'英文名',!beer.description&&'酒款介绍',!validAbv&&'酒精度',rating==='N/A'&&'Untappd 评分',!beer.artwork&&'系统酒标'].filter((v):v is string=>!!v);
 return {edits,artwork:beer.artwork,missing,shortened};
}
