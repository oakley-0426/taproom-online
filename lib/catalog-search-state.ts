/** Safe to share with client components. These states describe a result, never a Key check. */
export type CatalogSearchExecution={kind:'local'|'pending'|'online'|'failed';checkedAt:string;message:string};
export type CatalogSearchState={kind:CatalogSearchExecution['kind']|'unknown';label:string;message:string;date:string;timeLabel:string};
type SearchRecord={execution?:CatalogSearchExecution;mode?:string;status?:string;message?:string;searchPro?:{requestId?:string;pages?:unknown[];runs?:unknown[]};review?:{search?:CatalogSearchExecution;testedAt?:string}};
export function researchDate(value:unknown){
 if(typeof value!=='string'||!value.trim())return '';
 const time=new Date(value);return Number.isFinite(time.getTime())?time.toLocaleString('zh-CN'):'';
}
export function catalogSearchState(record:SearchRecord):CatalogSearchState{
 const stored=record.execution||record.review?.search;
 // Historical records may contain a placeholder review with testedAt:"". A review
 // or a source link alone does not prove that the provider was called successfully.
 const kind=stored?.kind||(record.mode==='local'||/^本地参考/.test(record.status||'')?'local':record.mode==='unconfigured'||/^待联网/.test(record.status||'')?'pending':record.searchPro?'online':'unknown');
 const label={local:'本地参考 · 待联网核实',pending:'待联网检索',online:'联网检索已完成 · 待人工核对',failed:'联网检索失败 · 当前资料已保留',unknown:'历史资料 · 联网状态未记录'}[kind];
 const message=stored?.message||(kind==='local'?'本次只查到已有档案或本地资料，尚未完成联网核验。':kind==='pending'?'联网搜索尚未启用，填写内容已保留；启用后可重新搜索。':kind==='online'?'已收到联网搜索回执；酒款身份、版本和每项资料仍需核对。':kind==='failed'?'本次联网未完成，请检查服务后重试。':'旧记录没有完整的检索状态，不能据此认定已经联网或核实身份。');
 const date=researchDate(stored?.checkedAt||record.review?.testedAt);
 return {kind,label,message,date,timeLabel:date?`${kind==='online'?'检索时间':kind==='local'?'本地查询时间':kind==='failed'?'尝试时间':'记录时间'}：${date}`:'检索时间未记录'};
}
export function catalogSearchCounts(records:SearchRecord[]){
 const counts=new Map<string,number>();for(const record of records){const kind=catalogSearchState(record).kind;counts.set(kind,(counts.get(kind)||0)+1);}
 return [['online','联网完成'],['local','本地参考，待联网'],['pending','待联网'],['failed','联网失败'],['unknown','历史状态待核对']].flatMap(([kind,label])=>counts.get(kind)?[`${counts.get(kind)} 款${label}`]:[]).join(' · ');
}
