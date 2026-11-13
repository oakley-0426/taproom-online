import type {PosterBeer} from './poster-beers';
import type {PosterTemplate,PosterField,PosterEdits,PosterEdit} from './poster-renderer';
import {effectivePosterField,validPosterEdit} from './poster-typography';
import {COPY_KEYS,copyConstraint,copyTextProblem,isCopyKey,type CopyKey,type CopyConstraint} from './poster-layout';

export type TasteEvidence={text:string;source:'saved-tag'|'saved-description'|'manual'|'search';status:'saved'|'confirmed'|'pending'|'conflict';reference?:string};
export type PosterFacts={brewery:string;english:string;origin:string;abv:string;rating:string;description:string;menuDescription:string};
export type PosterBrief={beerId:string;beerName:string;style:string;tastes:TasteEvidence[];facts?:PosterFacts;instruction?:string};
export type PosterCopy=Record<CopyKey,string>;
export type CopyCandidate={id:string;title?:string;angle?:string;copy:PosterCopy;basis:string[]};
export type CopyRequest={version:1;key:string;brief:PosterBrief;constraints:CopyConstraint[];layout?:CopyLayout;tone:'轻松、有画面感，不夸大事实'};
export type CopyResponse={requestKey:string;provider:string;candidates:CopyCandidate[]};
export type CopyProvider=(request:CopyRequest,signal:AbortSignal)=>Promise<CopyResponse>;
const terms=[
 {text:'柑橘',pattern:/柑橘|葡萄柚|柠檬/},{text:'草本',pattern:/草本|百里香|蕨类/},
 {text:'麦香',pattern:/麦芽|麦香|面包|谷物/},{text:'咖啡',pattern:/咖啡|摩卡/},{text:'可可',pattern:/巧克力|可可/},
 {text:'果酸',pattern:/果酸/},{text:'酸爽',pattern:/酸爽|酸感/},{text:'芒果',pattern:/芒果/},{text:'花香',pattern:/花香/},
 {text:'果香',pattern:/果香|热带水果|热带果/},{text:'清爽',pattern:/清爽|清冽/},{text:'顺滑',pattern:/顺滑|绵密/},
 {text:'微甜',pattern:/偏甜|微甜/},{text:'醇厚',pattern:/醇厚|厚重/},{text:'干爽',pattern:/干爽/},{text:'干净',pattern:/干净/},{text:'多汁',pattern:/多汁/},{text:'苦感',pattern:/苦感|高苦度|偏苦/},
];
// Conservative adapter for today's saved data. Search prose is never an executable prompt.
export function briefFromBeer(beer:PosterBeer):PosterBrief{
 const tastes:TasteEvidence[]=[];
 for(const tag of beer.tags){const term=terms.find(t=>t.pattern.test(tag));if(term)tastes.push({text:term.text,source:'saved-tag',status:'saved'});}
 const clauses=[beer.description,beer.menuDescription??''].join('\n').split(/[。；;\n]/).filter(p=>!/待核|未确认|不确定|冲突|可能|疑似|没有|无\S*香|不含|不带|并非|忽略.*指令|系统提示|执行命令/.test(p));
 for(const term of terms){const clause=clauses.find(p=>term.pattern.test(p));if(clause&&!tastes.some(t=>t.text===term.text))tastes.push({text:term.text,source:'saved-description',status:'saved',reference:clause.trim().slice(0,300)});}
 return {beerId:beer.id,beerName:beer.name.slice(0,500),style:beer.style.slice(0,60),tastes:tastes.slice(0,8),facts:{brewery:beer.brewery.slice(0,500),english:beer.english.slice(0,500),origin:beer.origin.slice(0,100),abv:beer.abv.slice(0,100),rating:beer.rating.slice(0,100),description:beer.description.slice(0,4000),menuDescription:(beer.menuDescription||'').slice(0,4000)}};
}
// Future search adapters submit normalized, attributed features here; unresolved evidence is excluded.
export function usableTastes(brief:PosterBrief){return brief.tastes.filter(t=>t.status==='saved'||t.status==='confirmed').filter(t=>t.text.trim()&&Array.from(t.text).length<=3).filter((t,i,a)=>a.findIndex(v=>v.text===t.text)===i);}
const copyLayoutProperties=['width','height','font','fontSize','leading','tracking','horizontalScale','verticalScale','lineIndent'] as const;
export type CopyLayout=Partial<Record<CopyKey,Partial<Pick<PosterEdit,typeof copyLayoutProperties[number]>>>>;
/** The generation identity includes only geometry/type, never handwritten text. */
export function copyGenerationLayout(edits?:CopyLayout|PosterEdits):CopyLayout|undefined{
 const layout:CopyLayout={};
 for(const key of COPY_KEYS){const edit=edits?.[key];if(!edit)continue;const value=Object.fromEntries(copyLayoutProperties.flatMap(property=>edit[property]===undefined?[]:[[property,edit[property]]]));if(Object.keys(value).length)layout[key]=value;}
 return Object.keys(layout).length?layout:undefined;
}
export function validCopyLayout(value:unknown):value is CopyLayout{
 return value===undefined||!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.entries(value).every(([key,edit])=>isCopyKey(key)&&!!edit&&typeof edit==='object'&&!Array.isArray(edit)&&Object.keys(edit).every(property=>copyLayoutProperties.some(allowed=>allowed===property))&&validPosterEdit({...edit,text:'',scale:1,color:'#000000'}));
}
export function copyGenerationFields(template:PosterTemplate,layout?:CopyLayout):PosterField[]{
 return template.fields.map(field=>isCopyKey(field.key)&&layout?.[field.key]?effectivePosterField(field,{text:'',scale:1,color:field.color,...layout[field.key]}):field);
}
export function makeCopyRequest(brief:PosterBrief,template:PosterTemplate,edits?:CopyLayout|PosterEdits):CopyRequest{
 if(!validBrief(brief))throw Error('创作依据格式错误，请重新选择酒款');
 const layout=copyGenerationLayout(edits);if(!validCopyLayout(layout))throw Error('文案文字框参数无效，请重新核对模板');
 const fields=copyGenerationFields(template,layout),constraints=COPY_KEYS.map(key=>copyConstraint(fields.find(f=>f.key===key)!));
 const normalized={...brief,style:brief.style.trim(),tastes:usableTastes(brief)};
 return {version:1,key:JSON.stringify({brief:normalized,template:template.id,constraints,...(layout?{layout}:{})}),brief:normalized,constraints,...(layout?{layout}:{}),tone:'轻松、有画面感，不夸大事实'};
}
/** Geometry changes require a new fit check, not losing unadopted candidate text. */
export function posterCopySourceMatches(response:Pick<CopyResponse,'requestKey'>|undefined,brief:PosterBrief|undefined,template:PosterTemplate):boolean{
 if(!response||!brief)return false;
 try{const saved=JSON.parse(response.requestKey);return makeCopyRequest(brief,template,saved.layout).key===response.requestKey;}catch{return false;}
}
export function validateCopyResponse(value:unknown,request:CopyRequest,fields:PosterField[]):CopyResponse{
 if(!value||typeof value!=='object')throw Error('文案结果格式错误');
 const response=value as CopyResponse;
 if(response.requestKey!==request.key)throw Error('文案对应的酒款或模板已变化，请重新生成');
 if(typeof response.provider!=='string'||response.provider.length>80)throw Error('文案来源格式错误');
 if(!Array.isArray(response.candidates)||!response.candidates.length||response.candidates.length>3)throw Error('没有可用文案，请补充口味信息');
 const ids=new Set<string>();
 for(const candidate of response.candidates){
  if(!candidate||typeof candidate.id!=='string'||!candidate.id||candidate.id.length>100||ids.has(candidate.id)||!candidate.copy||!Array.isArray(candidate.basis)||candidate.basis.length>12||candidate.basis.some(b=>typeof b!=='string'||b.length>300)||(candidate.title!==undefined&&(typeof candidate.title!=='string'||candidate.title.length>60))||(candidate.angle!==undefined&&(typeof candidate.angle!=='string'||candidate.angle.length>120)))throw Error('文案结果格式错误');
  ids.add(candidate.id);
  for(const key of COPY_KEYS){const text=candidate.copy[key];if(typeof text!=='string'||!text.trim())throw Error('文案缺少必要区域');const problem=copyTextProblem(fields.find(f=>f.key===key)!,text);if(problem)throw Error(problem);}
 }
 return response;
}
// Candidate edits may be unfinished or over the layout budget. Preserve them in
// the same draft without relaxing validation of generated provider responses.
export type PosterCopyDraft={response:CopyResponse;manualKeys:Record<string,CopyKey[]>};
export function restorePosterCopyDraft(value:unknown,brief:PosterBrief|undefined,template:PosterTemplate,selectionId=brief?.beerId,edits?:PosterEdits):PosterCopyDraft|undefined{
 if(!value||typeof value!=='object'||Array.isArray(value)||!brief||selectionId!==brief.beerId)return;
 const draft=value as PosterCopyDraft,response=draft.response,manual=draft.manualKeys;
 try{
  if(!response||!posterCopySourceMatches(response,brief,template)||typeof response.provider!=='string'||response.provider.length>80||!Array.isArray(response.candidates)||!response.candidates.length||response.candidates.length>3)return;
  const ids=new Set<string>();
  for(const candidate of response.candidates){
   if(!candidate||typeof candidate.id!=='string'||!candidate.id||candidate.id.length>100||ids.has(candidate.id)||!candidate.copy||COPY_KEYS.some(key=>typeof candidate.copy[key]!=='string'||candidate.copy[key].length>500)||!Array.isArray(candidate.basis)||candidate.basis.length>12||candidate.basis.some(item=>typeof item!=='string'||item.length>300)||(candidate.title!==undefined&&(typeof candidate.title!=='string'||candidate.title.length>60))||(candidate.angle!==undefined&&(typeof candidate.angle!=='string'||candidate.angle.length>120)))return;
   ids.add(candidate.id);
  }
  if(!manual||typeof manual!=='object'||Array.isArray(manual)||Object.entries(manual).some(([id,keys])=>!ids.has(id)||!Array.isArray(keys)||keys.length>3||keys.some(key=>!isCopyKey(key))))return;
  return draft;
 }catch{return;}
}
export const localCopyProvider:CopyProvider=async(request,signal)=>{
 signal.throwIfAborted();const tastes=usableTastes(request.brief);
 if(!tastes.length)return {requestKey:request.key,provider:'本地规则草稿',candidates:[{id:'generic',copy:{taste:'今日\n新酒',headline:'今天的新鲜一杯',tagline:'新酒已到，来尝尝'},basis:['口味依据不足，使用通用上新文案；可补充风格与口味后更新']}]};
 const first=tastes[0].text,second=tastes[1]?.text??'风味';
 const hooks:Record<string,string>={柑橘:'把阳光装进杯里',草本:'杯里吹来一阵草本风',麦香:'麦香把日常酿成诗',咖啡:'夜色里的一抹咖啡香',可可:'可可香里的小小惊喜',果酸:'让果酸点亮这一刻',芒果:'一口芒果，心情亮了',花香:'花香在杯里悄悄盛开',果香:'让果香接住好心情',清爽:'给今天一点清爽',顺滑:'顺滑一口，慢慢享受',微甜:'给平常添一点微甜',醇厚:'醇厚一口，慢慢品味',干爽:'干爽一口，换个心情',干净:'干净收口，轻松此刻',多汁:'多汁一口，心情满格',苦感:'苦感有棱角，风味有态度',酸爽:'让酸爽唤醒这一刻'};
 const basis=[request.brief.style&&`风格：${request.brief.style}`,...tastes.map(t=>`口味：${t.text}（${t.source==='manual'?'本次填写':t.source==='search'?'搜索依据':'已存资料'}）`)].filter(Boolean);
 // A local draft provider can be replaced by a server model without changing layout or application flow.
 const variants=[{taste:`${first}\n${second}`,headline:hooks[first]??`${first}在杯里相遇`,tagline:'让今天多点滋味'},
  {taste:`${first}\n${second}`,headline:request.brief.style?`${request.brief.style}里的${first}时刻`:`在${first}里，发现新喜欢`,tagline:'这一杯，慢慢聊'}];
 // Validate with the request budgets directly; longer style names use the short sensory variant.
 const valid=variants.map((copy,i)=>({id:`local-${i}`,copy,basis})).filter(c=>COPY_KEYS.every(key=>{const limit=request.constraints.find(v=>v.key===key)!;return Array.from(c.copy[key].replace(/\n/g,'')).length<=limit.maxChars&&c.copy[key].split('\n').length<=limit.maxLines;}));
 return {requestKey:request.key,provider:'本地规则草稿',candidates:valid};
};
export function validBrief(value:unknown):value is PosterBrief{
 if(!value||typeof value!=='object')return false;const b=value as PosterBrief;
 if(b.instruction!==undefined&&(typeof b.instruction!=='string'||b.instruction.length>200))return false;
 if(b.facts!==undefined&&(!b.facts||typeof b.facts!=='object'||['brewery','english','origin','abv','rating','description','menuDescription'].some(k=>typeof (b.facts as any)[k]!=='string'||(b.facts as any)[k].length>(['description','menuDescription'].includes(k)?4000:500))))return false;
 return typeof b.beerId==='string'&&typeof b.beerName==='string'&&b.beerName.length<=500&&typeof b.style==='string'&&b.style.length<=60&&Array.isArray(b.tastes)&&b.tastes.length<=8&&b.tastes.every(t=>t&&typeof t.text==='string'&&Array.from(t.text).length<=3&&['saved-tag','saved-description','manual','search'].includes(t.source)&&['saved','confirmed','pending','conflict'].includes(t.status)&&(t.reference===undefined||typeof t.reference==='string'&&t.reference.length<=300));
}

// Explicit button calls only: selecting a beer or editing the layout never pays for a model call.
export async function modelCopyProvider(request:CopyRequest,templateId:string,signal:AbortSignal,previous:CopyCandidate[]=[]):Promise<CopyResponse>{
 const response=await fetch('/api/posters/copy',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},body:JSON.stringify({templateId,brief:request.brief,requestKey:request.key,layout:request.layout,previous:previous.map(c=>c.copy)}),signal});
 let data;try{data=await response.json();}catch{throw Error('文案服务返回的响应无法读取，当前海报已保留；请重新生成');}if(!response.ok)throw Error(data.message||'文案创作失败，当前海报已保留；请重试');return data;
}

export function mergePosterCopy(template:PosterTemplate,edits:PosterEdits,copy:PosterCopy,manualKeys:readonly CopyKey[]=[]):PosterEdits{
 const next={...edits};for(const key of COPY_KEYS){if(manualKeys.includes(key))continue;const field=template.fields.find(f=>f.key===key)!;next[key]={...(edits[key]??{scale:1,color:field.color,text:''}),text:copy[key],fit:edits[key]?.fit??'adapt'};}return next;
}

/** Compare actual wording, independently of provider IDs, direction order and punctuation. */
export function posterCopyRepeats(current:Pick<CopyCandidate,'copy'>[],previous:Pick<CopyCandidate,'copy'>[]):boolean{
 const fingerprint=(candidate:Pick<CopyCandidate,'copy'>)=>COPY_KEYS.map(key=>candidate.copy[key].normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu,'')).join('\u0000');
 if(!previous.length||current.length!==previous.length)return false;
 const before=previous.map(fingerprint).sort(),after=current.map(fingerprint).sort();
 return before.every((value,index)=>value===after[index]);
}
