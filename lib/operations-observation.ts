import type {ObservationInsights} from './operations-observation-insights';
/** Shared, dependency-free observation contract. Observation is evidence about a workflow,
 * never an instruction or an alternative source of transaction/authorization truth. */
export const OBSERVATION_MODULES=['inventory','procurement','preparation','taps','assistant','voice','catalog','poster','payment','supplier','navigation'] as const;
export type ObservationModule=typeof OBSERVATION_MODULES[number];
export const OBSERVATION_MODULE_LABELS:Record<ObservationModule,string>={inventory:'库存',procurement:'采购与收货',preparation:'准备',taps:'酒头',assistant:'助手',voice:'语音',catalog:'资料与搜索',poster:'海报',payment:'付款',supplier:'供应商',navigation:'操作与恢复'};
export const OBSERVATION_TYPES=['start','suggestion','correction','confirm','cancel','request','rejected','committed','unknown','retry','restore','stage','search_empty','validation','draft_saved','exit','background','resume','provider_result','feedback_received'] as const;
export type ObservationType=typeof OBSERVATION_TYPES[number];
export const OBSERVATION_TYPE_LABELS:Record<ObservationType,string>={start:'开始',suggestion:'系统建议',correction:'用户修改',confirm:'确认',cancel:'主动取消',request:'请求发起',rejected:'服务端拒绝',committed:'事务已提交',unknown:'结果待核实',retry:'重试',restore:'恢复',stage:'阶段变化',search_empty:'搜索无结果',validation:'校验未通过',draft_saved:'草稿保存',exit:'观察到离开',background:'转入后台',resume:'继续办理',provider_result:'提供方结果',feedback_received:'客户端收到反馈'};
export const OBSERVATION_RETENTION_DAYS=90 as const;
export const OBSERVATION_BATCH_LIMIT=20;
export const OBSERVATION_BODY_LIMIT=65536;
export const OBSERVATION_FIELDS=['beerName','brand','supplier','supplierId','beerId','quantity','count','receiptCount','receiptLiters','liters','capacity','specification','unit','price','unitPrice','cost','costAdjustment','manualPrices','selectedCupId','cup','productionDate','expiryDate','deliveryDate','receivedAt','paymentStatus','logistics','posterText','transcript','draftRows','status','slot','tap','reason'] as const;
export type ObservationField=typeof OBSERVATION_FIELDS[number];
export type ObservationChange={field:ObservationField;before?:string;after?:string;reason?:'candidate_corrected'|'business_changed'|'master_updated'|'unknown'};
export type ObservationUsage={inputTokens?:number;outputTokens?:number;audioSeconds?:number;calls?:number};
export type ObservationInput={
 eventId?:string;taskId?:string;attemptId?:string;module:ObservationModule;type:ObservationType;
 clientAt?:string;action?:string;entity?:{type:'order'|'purchase'|'beer'|'keg'|'supplier'|'plan'|'tap'|'slot';id:string};
 durationMs?:number;errorCode?:string;stageFrom?:string;stageTo?:string;changes?:ObservationChange[];
 text?:{original?:string;corrected?:string;suggestion?:string};
 device?:'mobile'|'tablet'|'desktop'|'unknown';browser?:'safari'|'chrome'|'firefox'|'edge'|'other'|'unknown';lostEvents?:number;
 /** Server-only fields. Client ingestion rejects them. */
 provider?:string;model?:string;usage?:ObservationUsage;businessKey?:string;occurredAt?:string;
};
export type ObservationSettings={version:number;enabled:boolean;modules:Record<ObservationModule,boolean>;textDetails:boolean;enabledAt:string|null;updatedAt:string|null};
export type ObservationStatus={available:boolean;enabled:boolean;textDetails:boolean;modules:Record<ObservationModule,boolean>;identityKey:string;enabledAt:string|null;retentionDays:90};
export type ObservationEventView=Omit<ObservationInput,'businessKey'|'clientAt'> & {eventId:string;taskId:string;source:'client'|'server';timestamp:string;clientAt?:string;actorKey:string;environment:'real'|'synthetic';version:string;build:string;sourceCommit:string;trusted:boolean};
export type ObservationRuntime={queued:number;dropped:number;failed:number;written:number;processStartedAt:string};
export type ObservationSummary={insights?:ObservationInsights;totalEvents:number;clientEvents:number;serverEvents:number;committedTasks:number;unknownEvents:number;rejectedEvents:number;correctedEvents:number;cancelledEvents:number;p95Ms:number|null;durationSamples:number;usageUnknownEvents:number;byModule:Record<string,number>;byType:Record<string,number>;coverage:{from:string;to:string;timeZone:'Asia/Shanghai';sampledEvents:number;truncated:boolean;enabledAt:string|null;historyBeforeEnable:'unavailable';missing:'unknown';reportedClientDropped:number};runtime:ObservationRuntime};
export type ObservationDashboard={status:ObservationStatus;settings:ObservationSettings;canManage:boolean;viewMode:'business'|'technical';events:ObservationEventView[];nextCursor:string|null;summary:ObservationSummary};
export function defaultObservationSettings():ObservationSettings{return {version:0,enabled:false,modules:Object.fromEntries(OBSERVATION_MODULES.map(module=>[module,false])) as Record<ObservationModule,boolean>,textDetails:false,enabledAt:null,updatedAt:null};}
export const observationId=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(value);
export const observationCode=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/.test(value)&&!/(?:password|passwd|secret|cookie|authorization|bearer|token|api.?key)/i.test(value);
/** Free text lives only in a separately enabled business view. Secrets are discarded,
 * contacts redacted, and lengths bounded before persistence. No raw objects are accepted. */
export function observationText(value:unknown,limit=500):string{
 if(typeof value!=='string')return '';
 if(/(?:password|passwd|密码|token|api[_ -]?key|secret|cookie|session|authorization)\s*[=:：]\s*\S+|Bearer\s+\S+|\bsk-[A-Za-z0-9_-]{8,}|mongodb(?:\+srv)?:\/\/|https?:\/\/[^\s/]+:[^\s@]+@/i.test(value))return '[敏感内容已过滤]';
 return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'').replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[邮箱已隐去]').replace(/(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g,'[电话已隐去]').slice(0,limit);
}
export function observationPercentile(values:number[],percentile=.95):number|null{if(!values.length)return null;const ordered=[...values].sort((a,b)=>a-b);return ordered[Math.max(0,Math.ceil(ordered.length*percentile)-1)];}
