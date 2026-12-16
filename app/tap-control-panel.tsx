'use client';
import {observe,observationFetch,observationId,type ObservationRequest} from './operations-observation-client';
import SupplierLogisticsReview from './supplier-logistics-review';

import {publishStoreRefresh} from '@/lib/store-refresh';
import {assistantTapFallback} from '@/lib/assistant-tap-fallback';
import {type ReactNode, useCallback, useEffect, useRef, useState} from 'react';
import {ArrowRight, Check, CheckCircle2, ChevronRight, CircleHelp, ImagePlus, Keyboard, LoaderCircle, Mic, RefreshCw, ShieldCheck, X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {can, type Permission} from '@/lib/permissions';
import {BrandLogo} from './brand';
import LoginPanel from './login-panel';
import TapVoiceInput from './tap-voice-input';
import AssistantPosterReview,{type AssistantPosterPreparation,type AssistantPosterPatch,type AssistantPosterExecution} from './assistant-poster-review';
import AssistantOrderControls,{type AssistantOrder,type AssistantLineDraft} from './assistant-order-controls';
import {confirmDiscardChanges,useUnsavedChanges} from './use-unsaved-changes';
import {systemNavigation,canNavigateTo} from '@/lib/system-navigation';
import {assistantConflictsWithUnknown} from '@/lib/assistant-workflow';
import {isSystemAssistantModelReason} from '@/lib/system-assistant-reasons';
import {assistantOrderTaskText} from '@/lib/assistant-order-suggestions';
import {assistantConfirmationBlockers,physicalConnectionIssues} from '@/lib/assistant-confirmation-state';
import {receiptConversationUsable,receiptDraftRecoveryText,type ReceiptDraftMemory} from '@/lib/assistant-receipt-draft';
import {canRegisterPurchaseDocumentRow,canReviewPurchaseDocument,isPendingPurchaseDocumentRow,type PurchaseDocumentDraft} from '@/lib/purchase-document';
import PurchaseDocumentReview,{createPurchaseDocumentReview,preparePurchaseDocumentPreview,type PurchaseDocumentOptions,type PurchaseDocumentReviewState,type PurchaseDocumentPreviewInput} from './purchase-document-review';
import './tap-control/tap-control.css';
import './tap-control/receipt-flow.css';
import './tap-control/business-actions.css';
import './tap-control/lifecycle-voice.css';
import './tap-control/workbench.css';

type Me = {id:string; name:string; role:string; permissions:Permission[]; mustChangePassword?:boolean; permissionVersion?:number; passwordVersion?:number; templateId?:string;authSessionId?:string};
type Mode = 'text'|'audio'|'image';
type Busy = 'load'|'recognize'|'transcribe'|'image'|'execute'|null;
const endpoint = '/api/tap-control';
const permissionKey = (me:Me) => JSON.stringify([[...me.permissions].sort(), !!me.mustChangePassword, me.permissionVersion, me.passwordVersion, me.templateId,me.authSessionId]);

async function mediaBase64(blob:Blob,signal:AbortSignal) {
  const bytes=new Uint8Array(await blob.arrayBuffer());if(signal.aborted)throw new DOMException('已取消','AbortError');
  let binary='';for(let offset=0;offset<bytes.length;offset+=8192)binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));return btoa(binary);
}

/** Selecting or clearing a photo never submits it. */
function LocalImage({onChange,onRecognize,busy,available,disabled,general=false}:{onChange:(hasMedia?:boolean)=>void;onRecognize:(file:File)=>void;busy:boolean;available:boolean;disabled:boolean;general?:boolean}) {
  const [url,setUrl] = useState(''), [name,setName] = useState(''), [error,setError] = useState(''), [file,setFile]=useState<File|null>(null);
  const resource=useRef(''),input=useRef<HTMLInputElement>(null);
  const release=useCallback(()=>{if(resource.current)URL.revokeObjectURL(resource.current);resource.current='';},[]);
  useEffect(()=>{const hidden=()=>{if(document.hidden){release();setUrl('');setName('');setError('');setFile(null);if(input.current)input.current.value='';}};document.addEventListener('visibilitychange',hidden);return()=>{document.removeEventListener('visibilitychange',hidden);release();};},[release]);
  const clear=()=>{release();setUrl('');setName('');setError('');setFile(null);if(input.current)input.current.value='';onChange();};
  return <section className="tc-media" aria-label="图片录入" aria-busy={busy}>
    <div className="tc-media-heading"><span className="tc-media-icon"><ImagePlus size={22}/></span><div><h3>{general?'选择现场或业务图片':'拍下桶号或酒头'}</h3><p>先核对图片整理的文字，再预览操作。</p></div></div>
    <label className="tc-file-label"><ImagePlus size={17}/><span>{general?'选择业务图片':'选择酒桶或酒头图片'}</span><input ref={input} type="file" disabled={busy||disabled} accept="image/jpeg,image/png,image/webp" onChange={event=>{
      const next=event.target.files?.[0];clear();if(!next)return;
      if(!['image/jpeg','image/png','image/webp'].includes(next.type)||next.size>5*1024*1024){setError('请选择不超过 5 MiB 的 JPG、PNG 或 WebP 图片。');return;}
      resource.current=URL.createObjectURL(next);setUrl(resource.current);setName(next.name);setFile(next);onChange(true);
    }}/></label>
    {url&&<div className="tc-media-preview"><img src={url} alt="本地待识别图片"/><div className="tc-media-preview-foot"><small>{name}</small><div className="tc-media-actions"><Button type="button" variant="outline" disabled={disabled} onClick={clear}>取消并清除图片</Button><Button type="button" disabled={busy||disabled||!available} onClick={()=>file&&onRecognize(file)}>{busy?<LoaderCircle className="tc-spin" size={16}/>:<ArrowRight size={16}/>}识别图片</Button></div></div></div>}
    {!available&&<p className="tc-service-note" role="status">图片识别暂不可用，可在下方输入文字。</p>}
    {busy&&<p className="tc-service-note" role="status">正在识别图片…结果只供核对。</p>}
    {error&&<p role="alert" className="tc-inline-error">{error}</p>}
  </section>;
}

type AssistantTool={type:'function';function:{name:string;description:string}};
type AssistantContext={me:Me;revision:number;capabilities:{text:boolean;audio:boolean;image:boolean};tools:AssistantTool[];orders?:AssistantOrder[];orderGroups?:AssistantOrder[];workOrders?:AssistantWorkOrder[];purchaseOptions?:PurchaseDocumentOptions};
type AssistantWorkOrder={purchaseId:string;beerId:string;beerName:string;planId?:string;stage?:string;storePrice?:string;cupName?:string;receivedCount?:number;orderedCount?:number};
type AssistantReceipt={source?:'purchase'|'direct';purchaseId?:string;supplierName?:string;beerName?:string;liters?:number;actualCount?:number;orderedCount?:number;receivedCount?:number;remainingCount?:number;afterReceivedCount?:number;afterRemainingCount?:number;missingFields?:('count'|'liters')[]};
type AssistantAction={id:string;index:number;tool:string;summary:string;impact:string[];target?:unknown;receiptReview?:AssistantReceipt&{actualCount:number;liters:number};confirmation?:{kind:'physical_connection';kegId:string}|{kind:'receipt'}|{kind:'purchase_payment_fact'}};
type AssistantConnection={actionId:string;kind:'physical_connection';kegId:string;automaticTap?:boolean};
type AssistantProposal=Omit<AssistantAction,'index'>&{token:string;revision:number;expiresAt:number;tapRule?:boolean;actions?:AssistantAction[];confirmations?:AssistantConnection[];lifecycle?:{planId?:string;purchaseId:string;beerId:string;action:string};posterPreparation?:AssistantPosterPreparation;command?:{type:string;payload:Record<string,unknown>}};
/** Called only after an authorized server execution or a completed receipt. */
function broadcastAssistantMutation(proposal:AssistantProposal|null|undefined,revision:unknown){
 const type=proposal?.command?.type||'';
 publishStoreRefresh({scope:proposal?.lifecycle||type.startsWith('lifecycle')?'lifecycle':type.startsWith('beer')?'beer':type.startsWith('purchase')?'purchase':'inventory',...(Number.isSafeInteger(revision)&&Number(revision)>=0?{revision:Number(revision)}:{})});
}
type AssistantNavigation={href:string;label:string};
type AssistantConversation={token:string;summary:string;questions:string[];choices?:{id?:string;label:string;text:string}[];receipt?:AssistantReceipt;expiresAt:number};
type ReceiptContinuation={choiceId?:string;fields?:{count?:number;liters?:number}};
type ReceiptResult={message:string;ids:string[];receipt:AssistantReceipt};
type AssistantActionResult={id:string;index:number;tool:string;summary:string;message:string;ids?:string[];kegId?:string;beerName?:string;tap?:number;target?:unknown;before?:unknown;after?:unknown};
type AssistantLineReview={index:number;purchaseId?:string;beerId?:string;action:string;status:'ready'|'needs_clarification'|'completed'|'skipped';summary:string;questions:string[];proposal?:AssistantProposal};
type UnknownExecution={proposal:AssistantProposal;text:string;purchaseId:string|null;message:string};
type AssistantExecutionResult={message:string;actions:AssistantActionResult[];navigations:AssistantNavigation[]};
type ConnectionChecks=Record<string,{connectionConfirmed:boolean}>;
const assistantEndpoint='/api/system-assistant';
const fieldNames:Record<string,string>={summary:'说明',message:'说明',items:'结果',rows:'结果',beers:'酒款',kegs:'酒桶',purchases:'采购',suppliers:'供应商',reports:'日报',employees:'员工',users:'员工',sessions:'上枪记录',slots:'销售位',stock:'库存',inventory:'库存',result:'查询结果',id:'编号',kegId:'酒桶编号',beerId:'酒款编号',supplierId:'供应商编号',name:'名称',beerName:'酒款',supplierName:'供应商',displayName:'姓名',username:'账号',status:'状态',count:'数量',total:'合计',available:'可用',active:'在售',ready:'备用',paused:'暂停',empty:'空桶',abnormal:'异常',stockCount:'库存数量',tap:'酒头',slot:'销售位',liters:'容量（L）',produced:'生产日期',arrived:'到货日期',expires:'到期日期',businessDay:'营业日',date:'日期',paymentStatus:'付款状态',logisticsStatus:'物流状态',settlement:'结算方式',price:'价格',cost:'实付价',quantity:'数量',orderedCount:'订购数量',receivedCount:'收货数量',unpaid:'未付',paid:'已付',inTransit:'在途',ordered:'已预定',received:'已收货',role:'岗位',permissions:'权限',missing:'缺备用',notes:'备注',note:'备注',reason:'原因',payment:'付款',logistics:'物流',totalKegs:'酒桶合计',availableKegs:'可用备用',activeKegs:'在售酒桶',purchaseOrders:'采购记录',totalOrders:'采购总数',revision:'版本',label:'项目',value:'内容',truncated:'更多记录',previewOnly:'仅预览',brewery:'酒厂',style:'风格',origin:'产地',abv:'酒精度',tags:'标签',statusLabel:'状态',keg:'酒桶',purchasePrice:'实付价',settlementTerms:'结算方式',futures:'期货',receiptIds:'收货桶号',beerIds:'关联酒款',contact:'联系人',phone:'电话',wechat:'微信',day:'营业日',version:'版本',text:'内容',at:'时间',start:'开始时间',end:'结束时间',expectedCount:'预期桶数',seenCount:'实见桶数'};
const valueNames:Record<string,string>={ready:'未开桶',active:'上枪中',partial:'余酒待用',hold:'异常待处理',discarded:'已报废',returned:'已退货',paused:'暂停',empty:'已售罄',abnormal:'异常',paid:'已付',unpaid:'未付',ordered:'预定',in_transit:'在途',received:'已收货',cash:'现付',monthly:'月付',reserved:'预定',transit:'在途',arrived:'已收货',admin:'管理员',staff:'店员'};
Object.assign(fieldNames,{before:'执行前',after:'执行后',currentStatus:'当前状态',nextStatus:'执行后状态',unit:'单位',units:'单位',action:'操作',actionId:'操作编号',binding:'酒头绑定',inventoryCount:'库存桶数',readyCount:'备用桶数',activeCount:'上枪桶数',source:'收货来源',actualCount:'本次实收',afterReceivedCount:'确认后累计已收',afterRemainingCount:'确认后未收',ids:'本次新增桶号',purchaseId:'采购明细号'});
Object.assign(fieldNames,{selectedCupId:'定价杯型',catalogCup:'资料杯型',catalogCupName:'资料杯型',storePrice:'每杯测算价',planId:'准备方案',stage:'当前进度',orderGroups:'订购单',lines:'逐款明细',purchaseCost:'本款实付价',templateId:'海报模板',priceText:'杯型与价格文字'});
Object.assign(valueNames,{save_pricing_plan:'保存本款定价与杯型',confirm_plan_beer:'核对同ID酒款资料',prepare_poster:'预览本款海报',archive_poster:'备存本款海报',pricing_from_purchase:'按本款成本测价',update_purchase_cost:'核对本款实付价',receive_purchase:'登记本款实收',mount_keg:'核对并上枪',tap_finish:'确认售罄下枪'});
function displayValue(value:unknown):string {if(value===null||value===undefined)return '未填写';if(typeof value==='boolean')return value?'是':'否';if(typeof value==='string')return valueNames[value]||value;if(typeof value==='number'&&Number.isFinite(value))return String(value);return '';}
function humanFieldValue(record:Record<string,unknown>,key:string):unknown {
  if(key==='status'&&typeof record.statusLabel==='string')return record.statusLabel;
  if(key==='status'&&Object.hasOwn(record,'beerIds'))return record.status==='active'?'合作中':record.status==='paused'?'暂停合作':record.status;
  return record[key];
}
/** Render only the route's read-only projection, as text and compact tables. */
function AssistantResult({value,depth=0}:{value:unknown;depth?:number}) {
  if(value===null||typeof value!=='object')return <p className="assistant-result-text">{displayValue(value)}</p>;
  if(depth>3)return <p className="assistant-result-text">更多明细请前往对应页面查看。</p>;
  if(!Array.isArray(value)&&(value as Record<string,unknown>).previewOnly===true) {
    const preview=(value as {preview?:Record<string,unknown>}).preview;
    if(preview&&typeof preview==='object') {
      const cups:Record<string,string>={C330:'世涛杯 · C330',C355:'直筒高脚杯 · C355',C375:'特酷杯 · C375',C400:'标准杯 · C400',C440:'参考杯 · C440',CAN:'罐装 CAN'};
      const prices:Array<[string,unknown]>=preview.prices&&typeof preview.prices==='object'?Object.entries(preview.prices):[['价1',preview.price1],['价2',preview.price2]];
      return <div className="assistant-pricing-result"><p className="assistant-result-text">{preview.pricingMode==='special'?'特殊酒款':'标准桶装'} · 实付价 ¥{displayValue(preview.effectivePurchaseCost)}{preview.requestedContainerId?` · ${displayValue(preview.requestedContainerId)}`:''}</p><div className="assistant-price-grid">{prices.filter(([,price])=>price!==null&&price!==undefined).map(([key,price])=><div key={key}><span>{cups[key]||key}</span><strong>¥{displayValue(price)}</strong></div>)}</div><p className="assistant-result-text">仅计算预览，未保存酒款或发布价格。</p></div>;
    }
  }

  if(Array.isArray(value)&&value.length&&value.every(item=>item&&typeof item==='object'&&typeof item.tap==='number'&&Object.hasOwn(item,'keg'))) {
    return <div className="assistant-tap-grid">{value.slice(0,20).map((item,index)=>{const keg=item.keg&&typeof item.keg==='object'?item.keg:null;return <article key={index}><div><strong>{String(item.tap).padStart(2,'0')}<small>号酒头</small></strong><span>{!keg?'未接桶':keg.paused?'暂停':displayValue(keg.statusLabel||keg.status)}</span></div><h3>{keg?displayValue(keg.beerName):'暂无酒桶'}</h3>{keg&&<p>{displayValue(keg.id)} · {displayValue(keg.liters)}L<br/>销售位 {displayValue(keg.slot||'待安排')}</p>}</article>;})}</div>;
  }
  if(Array.isArray(value)) {
    if(!value.length)return <p className="assistant-result-text">暂无匹配记录。</p>;
    if(value.every(item=>item&&typeof item==='object'&&!Array.isArray(item)&&Object.values(item).every(cell=>cell===null||['string','number','boolean'].includes(typeof cell)))) {
      const keys=[...new Set(value.flatMap(item=>Object.keys(item)))].filter(key=>!key.startsWith('_')).slice(0,12);
      return <div className="assistant-table-scroll" tabIndex={0} role="region" aria-label="查询结果明细"><table><thead><tr>{keys.map(key=><th key={key}>{fieldNames[key]||key}</th>)}</tr></thead><tbody>{value.slice(0,50).map((row,index)=><tr key={index}>{keys.map(key=><td key={key}>{displayValue(humanFieldValue(row,key))}</td>)}</tr>)}</tbody></table>{value.length>50&&<p>本次显示前 50 项，可前往对应页面查看完整记录。</p>}</div>;
    }
    return <div className="assistant-result-list">{value.slice(0,50).map((item,index)=><AssistantResult key={index} value={item} depth={depth+1}/>)}</div>;
  }
  return <dl className="assistant-result-fields">{Object.entries(value).filter(([key])=>!key.startsWith('_')).slice(0,30).map(([key,item])=><div key={key}><dt>{fieldNames[key]||key}</dt><dd><AssistantResult value={humanFieldValue(value as Record<string,unknown>,key)} depth={depth+1}/></dd></div>)}</dl>;
}

function ReceiptDetails({receipt,preview=false,completed=false}:{receipt:AssistantReceipt;preview?:boolean;completed?:boolean}) {
  return <div className="assistant-receipt-details">
    <div className="assistant-receipt-object"><strong>{receipt.beerName||'所选酒款'}</strong><span>{receipt.source==='purchase'?'关联订购单收货':receipt.source==='direct'?'直接入库':'请先选择收货来源'}</span></div>
    {receipt.purchaseId&&<p className="assistant-receipt-order">采购明细号 <span>{receipt.purchaseId}</span>{receipt.supplierName&&<> · {receipt.supplierName}</>}</p>}
    {receipt.purchaseId&&<SupplierLogisticsReview purchaseId={receipt.purchaseId}/>}
    <dl className="assistant-receipt-facts">
      {receipt.liters!==undefined&&<div><dt>{receipt.source==='purchase'?'订货规格':'每桶容量'}</dt><dd>{receipt.liters} L / 桶</dd></div>}
      {receipt.orderedCount!==undefined&&<div><dt>订购数量</dt><dd>{receipt.orderedCount} 桶</dd></div>}
      {receipt.receivedCount!==undefined&&<div><dt>{completed?'累计已收':'此前已收'}</dt><dd>{receipt.receivedCount} 桶</dd></div>}
      {receipt.remainingCount!==undefined&&<div><dt>{completed?'尚未收到':'此前未收'}</dt><dd>{receipt.remainingCount} 桶</dd></div>}
      {preview&&receipt.actualCount!==undefined&&<div className="is-actual"><dt>本次实收</dt><dd>{receipt.actualCount} 桶</dd></div>}
      {preview&&receipt.afterReceivedCount!==undefined&&<div><dt>确认后累计已收</dt><dd>{receipt.afterReceivedCount} 桶</dd></div>}
      {preview&&receipt.afterRemainingCount!==undefined&&<div><dt>确认后未收</dt><dd>{receipt.afterRemainingCount} 桶</dd></div>}
    </dl>
  </div>;
}

function AssistantActionReview({action,number}:{action:AssistantAction;number:number}) {
  const purchase=action.tool==='create_purchase'&&action.target!==null&&typeof action.target==='object'&&'beerName' in action.target;
  const facts=purchase?Object.fromEntries(Object.entries(action.target as Record<string,unknown>).filter(([key])=>key!=='beerName')):action.target;
  return <li className={'assistant-business-action'+(purchase?' assistant-purchase-action':'')} aria-label={`第 ${number} 项操作`}>
    <div className="assistant-action-heading"><span>{number}</span><h3>{purchase?displayValue((action.target as Record<string,unknown>).beerName):action.summary}</h3></div>
    {action.receiptReview&&<ReceiptDetails receipt={action.receiptReview} preview/>}
    {action.target!==undefined&&<div className="assistant-action-target" aria-label={`第 ${number} 项对象与变化`}><AssistantResult value={facts}/></div>}
    {!!action.impact?.length&&<ul className="assistant-action-impact">{action.impact.map((item,index)=><li key={index}><Check size={15}/><span>{item}</span></li>)}</ul>}
  </li>;
}

/** The model prepares a signed review; only explicit human confirmation executes it. */
type FeishuAttachment = {sourceId:string;versionId:string;fileId:string};
type TapControlPanelProps = {
  shortcuts?:ReactNode;
  embedded?:boolean;
  active?:boolean;
  activation?:{id:number;mode:'text'|'audio';purchaseId?:string};
  onPendingCountChange?:(count:number)=>void;
  attachment?:FeishuAttachment;
  attachmentUserId?:string;
  onAttachmentSaved?:()=>void;
  onAttachmentStateChange?:(state:{dirty:boolean;locked:boolean})=>void;
};

export default function TapControlPanel({shortcuts,embedded=false,active:visible=true,activation,onPendingCountChange,attachment,attachmentUserId,onAttachmentSaved,onAttachmentStateChange}:TapControlPanelProps) {
  const [context,setContext]=useState<AssistantContext|null>(null),[status,setStatus]=useState<'loading'|'ready'|'loggedout'|'failed'>('loading');
  const [mode,setMode]=useState<Mode>('text'),[text,setText]=useState(''),[reviewSource,setReviewSource]=useState<'audio'|'image'|null>(null),[mediaEpoch,setMediaEpoch]=useState(0),[mediaDirty,setMediaDirty]=useState(false),[imageDirty,setImageDirty]=useState(false),[voiceActive,setVoiceActive]=useState(false);
  const [proposal,setProposal]=useState<AssistantProposal|null>(null),[query,setQuery]=useState<unknown>(undefined),[navigation,setNavigation]=useState<AssistantNavigation|null>(null),[questions,setQuestions]=useState<string[]>([]),[resultSummary,setResultSummary]=useState('');
  const [conversation,setConversation]=useState<AssistantConversation|null>(null);
  const observationTask=useRef(''),voiceObservation=useRef<{original:string;submitted?:string}|null>(null),proposalObservationTasks=useRef(new Map<string,string>());
  if(!observationTask.current)observationTask.current=observationId();
  const observationContext=(action:string,taskId=observationTask.current):ObservationRequest=>({taskId,module:'assistant',action,...(selectedPurchaseId?{entity:{type:'purchase',id:selectedPurchaseId}}:{})});
  const [purchaseDocument,setPurchaseDocument]=useState<PurchaseDocumentReviewState|null>(null);
  const purchaseDocumentRef=useRef(purchaseDocument);purchaseDocumentRef.current=purchaseDocument;
  const [documentPreview,setDocumentPreview]=useState<{token:string;documentKey:string;rowIds:string[]}|null>(null);
  const documentPreviewRef=useRef(documentPreview);documentPreviewRef.current=documentPreview;
  const purchaseOptions=(session:AssistantContext):PurchaseDocumentOptions=>({...session.purchaseOptions??{beers:[],suppliers:[]},canCreateBeer:session.purchaseOptions?.canCreateBeer??can(session.me,'beer.edit'),canCreateSupplier:session.purchaseOptions?.canCreateSupplier??can(session.me,'supplier.edit'),canCorrect:can(session.me,'history.write')});
  const [feishuImage,setFeishuImage]=useState<FeishuAttachment|null>(null);
  const feishuImageConsumed=useRef(false);
  useEffect(()=>{if(attachment||feishuImageConsumed.current)return;feishuImageConsumed.current=true;const url=new URL(window.location.href),sourceId=url.searchParams.get('feishuSource'),versionId=url.searchParams.get('feishuVersion'),fileId=url.searchParams.get('feishuFile');if(sourceId===null&&versionId===null&&fileId===null)return;for(const key of ['feishuSource','feishuVersion','feishuFile'])url.searchParams.delete(key);window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash);if([sourceId,versionId,fileId].every(value=>typeof value==='string'&&value.trim()&&value.length<=150&&!/[\u0000-\u001f\u007f]/.test(value))){setFeishuImage({sourceId:sourceId!,versionId:versionId!,fileId:fileId!});setMode('image');}},[attachment]);
  const [unknownExecutions,setUnknownExecutions]=useState<UnknownExecution[]>([]),[lineReviews,setLineReviews]=useState<AssistantLineReview[]>([]),[preparingPosterFile,setPreparingPosterFile]=useState(false),[reviewNeedsPreview,setReviewNeedsPreview]=useState(false);
  const [focusedOrderId,setFocusedOrderId]=useState<string|null>(null),[pendingOrderId,setPendingOrderId]=useState<string|null>(null),[selectedPurchaseId,setSelectedPurchaseId]=useState<string|null>(null),[lineDrafts,setLineDrafts]=useState<Record<string,AssistantLineDraft>>({});
  const [purchaseLink,setPurchaseLink]=useState<{id:string;identity:string}|null>(null);
  const incomingPurchase=useRef<string|null>(null),purchaseLinkConsumed=useRef(false);
  useEffect(()=>{if(attachment||purchaseLinkConsumed.current)return;purchaseLinkConsumed.current=true;const url=new URL(window.location.href),id=url.searchParams.get('purchase');if(id===null)return;url.searchParams.delete('purchase');window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash);if(id.trim()&&id.length<=120&&!/[\u0000-\u001f\u007f]/.test(id))incomingPurchase.current=id;},[attachment]);
  const [receiptCount,setReceiptCount]=useState(''),[receiptLiters,setReceiptLiters]=useState(''),[receiptDirty,setReceiptDirty]=useState(false),[receiptFeedback,setReceiptFeedback]=useState(''),[receiptResult,setReceiptResult]=useState<ReceiptResult|null>(null);
  const [automaticPreviewText,setAutomaticPreviewText]=useState<string|null>(null);
  const [mobileCompact,setMobileCompact]=useState(false),[mobileInputOpen,setMobileInputOpen]=useState(true);
  const mobileInputRef=useRef<HTMLDetailsElement|null>(null),hadReceiptCard=useRef(false),voiceReceiptBaseline=useRef<string|null|undefined>(undefined);
  const closeMobileGroup=useCallback((node:HTMLDetailsElement|null,change:(open:boolean)=>void)=>{if(node?.contains(document.activeElement))node.querySelector('summary')?.focus();change(false);},[]);
  const [connectionChecks,setConnectionChecks]=useState<ConnectionChecks>({}),[executionResult,setExecutionResult]=useState<AssistantExecutionResult|null>(null);
  const [busy,setBusy]=useState<Busy>('load'),[error,setError]=useState(''),[notice,setNotice]=useState(''),[connectionConfirmed,setConnectionConfirmed]=useState(false),[actualFactConfirmed,setActualFactConfirmed]=useState(false);
  const [formFocus,setFormFocus]=useState<'demand'|'receipt'|null>(null);
  const focusForm=(target:'demand'|'receipt'='demand')=>{setMobileInputOpen(true);setFormFocus(target);};
  useEffect(()=>{
    if(!formFocus||busy||!visible)return;
    const frame=requestAnimationFrame(()=>{const target=document.getElementById(formFocus==='receipt'?'assistant-receipt-count':'assistant-demand');if(!target)return;target.closest('details')?.setAttribute('open','');target.scrollIntoView({block:'center',behavior:'auto'});target.focus({preventScroll:true});setFormFocus(null);});
    return ()=>cancelAnimationFrame(frame);
  },[formFocus,busy,visible,conversation,proposal,mobileInputOpen]);
  const contextRef=useRef<AssistantContext|null>(null),proposalRef=useRef<AssistantProposal|null>(null),conversationRef=useRef<AssistantConversation|null>(null),busyRef=useRef<Busy>('load'),voiceActiveRef=useRef(false),active=useRef<AbortController|null>(null),generation=useRef(0),alive=useRef(true),executionUnknown=useRef(false);
  const receiptAutoKey=useRef(''),receiptEdited=useRef({count:false,liters:false});
  const unknownExecutionsRef=useRef(unknownExecutions);unknownExecutionsRef.current=unknownExecutions;
  const lineReceiptDrafts=useRef<Record<string,ReceiptDraftMemory<AssistantConversation>>>({});
  const receiptInputs=useRef({text, count:receiptCount,liters:receiptLiters});receiptInputs.current={text,count:receiptCount,liters:receiptLiters};
  const reviewNeedsPreviewRef=useRef(false),pendingReview=useRef<{kind:'recognize'|'poster_patch'|'refresh_proposal';candidate:AssistantProposal;patch?:AssistantPosterPatch}|null>(null);
  const requirePreview=useCallback((value:boolean)=>{reviewNeedsPreviewRef.current=value;setReviewNeedsPreview(value);},[]);
  const clearReview=useCallback(()=>{documentPreviewRef.current=null;setDocumentPreview(null);pendingReview.current=null;requirePreview(false);proposalRef.current=null;setProposal(null);setQuery(undefined);setNavigation(null);setQuestions([]);setResultSummary('');setConnectionConfirmed(false);setConnectionChecks({});setActualFactConfirmed(false);},[requirePreview]);
  const receiptDraft=useCallback(()=>{const candidate=proposalRef.current,prior=conversationRef.current,conversation=prior??(candidate?.receiptReview?{token:'',expiresAt:0,summary:candidate.summary,questions:[],receipt:candidate.receiptReview}:null);return conversation?.receipt?{conversation,text:receiptInputs.current.text,count:prior?receiptInputs.current.count:String(conversation.receipt.actualCount??''),liters:prior?receiptInputs.current.liters:String(conversation.receipt.liters??'')}:undefined;},[]);
  const keepReceiptDraft=useCallback(()=>{const saved=receiptDraft();if(saved){observe({...observationContext('receipt_draft'),type:'draft_saved'});conversationRef.current=saved.conversation;setConversation(saved.conversation);setReceiptCount(saved.count);setReceiptLiters(saved.liters);}return saved;},[receiptDraft]);
  const clearInput=useCallback(()=>{observationTask.current=observationId();voiceObservation.current=null;clearReview();setPurchaseDocument(null);setFeishuImage(null);voiceReceiptBaseline.current=undefined;executionUnknown.current=false;incomingPurchase.current=null;setPurchaseLink(null);conversationRef.current=null;setConversation(null);setReceiptCount('');setReceiptLiters('');setReceiptDirty(false);setReceiptFeedback('');setReceiptResult(null);setExecutionResult(null);receiptAutoKey.current='';receiptEdited.current={count:false,liters:false};setAutomaticPreviewText(null);setText('');setReviewSource(null);setMediaDirty(false);voiceActiveRef.current=false;setVoiceActive(false);setMediaEpoch(value=>value+1);},[clearReview]);
  const stopPending=useCallback(()=>{generation.current++;active.current?.abort();busyRef.current=null;setBusy(null);},[]);
  const begin=useCallback((kind:Busy)=>{active.current?.abort();const controller=new AbortController();active.current=controller;const ticket=++generation.current;busyRef.current=kind;setBusy(kind);return {controller,ticket};},[]);
  const current=useCallback((ticket:number)=>alive.current&&generation.current===ticket,[]);
  const updateVoiceActive=useCallback((value:boolean)=>{voiceActiveRef.current=value;setVoiceActive(value);},[]);
  const expireAccount=useCallback((message:string,loggedout=false)=>{const uncertain=executionUnknown.current;clearInput();lineReceiptDrafts.current={};setUnknownExecutions([]);setLineReviews([]);setLineDrafts({});setSelectedPurchaseId(null);setContext(null);contextRef.current=null;setStatus(loggedout?'loggedout':'failed');setError(uncertain?`${message} 原确认已清除，先前执行结果仍需到订单或库存页核对。`:message);if(embedded)window.dispatchEvent(new Event('taproom:identity-refresh'));},[clearInput,embedded]);
  const load=useCallback(async()=>{
    if(busyRef.current&&busyRef.current!=='load')return;
    const before=contextRef.current,{controller,ticket}=begin('load');let timedOut=false;
    const timeout=setTimeout(()=>{timedOut=true;controller.abort();},15000);
    try {
      const expectedUserId=attachment?attachmentUserId:before?.me.id;
      if(attachment&&!expectedUserId){expireAccount('无法核对当前审批账号，请重新打开附件。');return;}
      const response=await fetch(assistantEndpoint,{cache:'no-store',signal:controller.signal,headers:expectedUserId?{'X-System-Assistant-User-Id':expectedUserId}:{}}),data=await response.json();if(!current(ticket))return;
      if(response.status===401){expireAccount('请先登录，再使用语音助手。',true);return;}
      if(response.status===403){expireAccount(data.message||'账号权限已变化，请重新核对需求。');return;}
      if(attachment&&(response.status===409||(response.ok&&data.me?.id!==expectedUserId))){expireAccount('当前登录账号已变化，请使用当前账号重新打开审批附件。');return;}
      if(!response.ok)throw Error(data.message||'暂时无法读取助手状态。');
      if(!data.me?.id||!Array.isArray(data.me.permissions)||!Number.isInteger(data.revision)||typeof data.capabilities?.text!=='boolean')throw Error('助手状态无效，请刷新重试。');
      if(before&&(before.me.id!==data.me.id||permissionKey(before.me)!==permissionKey(data.me))){const uncertain=executionUnknown.current;clearInput();lineReceiptDrafts.current={};setUnknownExecutions([]);setLineReviews([]);setLineDrafts({});setSelectedPurchaseId(null);setNotice(uncertain?'账号或权限已变化，原确认不能重试；先前执行结果仍需到订单或库存页核对。':'账号或权限已更新，请重新核对需求。');}
      else if(before&&before.revision!==data.revision){if(executionUnknown.current&&proposalRef.current){setNotice('业务状态已更新；先前执行结果仍待确认，请沿用本次确认重试或核对原业务记录。');}else{keepReceiptDraft();if(!reviewNeedsPreviewRef.current||!proposalRef.current)clearReview();setNotice(reviewNeedsPreviewRef.current?'业务状态已更新，原候选与修改基线保留；必须重新预览后才能确认。':purchaseDocumentRef.current?'业务状态已更新，订购图片草稿已保留；请重新核对订购明细。':'业务状态已更新，已填收货草稿和所选明细保留；请重新核对后确认。');}}
      contextRef.current=data;setContext(data);setStatus('ready');
    } catch(cause){if(current(ticket)&&(!controller.signal.aborted||timedOut)){const message=timedOut?'读取助手状态超时，请重试。':(cause as Error).message;keepReceiptDraft();if(!executionUnknown.current&&(!reviewNeedsPreviewRef.current||!proposalRef.current))clearReview();setStatus('failed');setContext(null);setError(`${message} 当前输入、收货草稿与逐款进度仍在本页保留；恢复连接后请刷新状态并重新核对。${executionUnknown.current||unknownExecutionsRef.current.length?' 待核实执行的原签名继续保留，请勿重复新建操作。':''}`);}}
    finally{clearTimeout(timeout);if(current(ticket)){busyRef.current=null;setBusy(null);}}
  },[attachment,attachmentUserId,begin,clearInput,clearReview,current,expireAccount,keepReceiptDraft]);
  useEffect(()=>{
    alive.current=true;void load();
    const refresh=()=>{if(visible&&!document.hidden&&!busyRef.current&&!voiceActiveRef.current)void load();};
    const hidden=()=>{observe({...observationContext('assistant_visibility'),type:document.hidden?'background':'resume'});if(!document.hidden){refresh();return;}const uncertain=busyRef.current==='execute'||executionUnknown.current&&!!proposalRef.current;stopPending();if(uncertain){executionUnknown.current=true;setReceiptDirty(false);setMediaDirty(false);setMediaEpoch(value=>value+1);}else{keepReceiptDraft();if(!reviewNeedsPreviewRef.current||!proposalRef.current)clearReview();setMediaDirty(false);voiceActiveRef.current=false;setVoiceActive(false);setMediaEpoch(value=>value+1);}setContext(null);setStatus('loading');setNotice(uncertain?'':'请重新核对。输入与收货草稿已保留，先前的操作确认已失效。');setError(uncertain?'页面已隐藏，执行结果尚未确认。返回后可重试本次相同确认，请勿重新创建同一批操作。':'');};
    const updated=(event:Event)=>{const update=(event as CustomEvent<{userId:string;revision:number;permissions:string[]}>).detail,before=contextRef.current;if(!before||!update)return;const identityChanged=before.me.id!==update.userId||JSON.stringify([...before.me.permissions].sort())!==JSON.stringify([...update.permissions].sort());if(identityChanged||before.revision!==update.revision){if(busyRef.current!=='execute'){stopPending();if(identityChanged&&executionUnknown.current)setError('账号或权限已变化，原确认已清除；先前执行结果仍需到订单或库存页核对。');if(identityChanged){clearInput();lineReceiptDrafts.current={};setUnknownExecutions([]);setLineReviews([]);setLineDrafts({});setSelectedPurchaseId(null);}else if(!executionUnknown.current){keepReceiptDraft();if(!reviewNeedsPreviewRef.current||!proposalRef.current)clearReview();}void load();}}};
    const timer=setInterval(refresh,12000);window.addEventListener('focus',refresh);window.addEventListener('taproom:refresh',refresh);window.addEventListener('taproom:store-updated',updated);document.addEventListener('visibilitychange',hidden);
    return()=>{alive.current=false;generation.current++;active.current?.abort();clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('taproom:refresh',refresh);window.removeEventListener('taproom:store-updated',updated);document.removeEventListener('visibilitychange',hidden);};
  },[clearInput,clearReview,load,stopPending,visible,keepReceiptDraft]);
  useEffect(()=>{if(!proposal)return;const timer=setTimeout(()=>{if(proposalRef.current?.token===proposal.token&&busyRef.current!=='execute'){if(executionUnknown.current)setError('本次执行结果仍未知，确认凭据已过期，请勿重新创建同一批操作；请先到订单或库存页核对实际结果。');else{keepReceiptDraft();clearReview();setError('本次预览已过期，已填草稿仍保留，请重新核对后确认。');}}},Math.max(0,proposal.expiresAt-Date.now()));return()=>clearTimeout(timer);},[clearReview,keepReceiptDraft,proposal]);
  useEffect(()=>{if(!conversation||!conversation.token)return;const timer=setTimeout(()=>{if(conversationRef.current?.token===conversation.token&&busyRef.current!=='execute'){if(executionUnknown.current){setError('本次执行结果仍未知，需求草稿已过期；请先核对订单或库存，请勿重新创建同一批操作。');}else{stopPending();clearReview();setError(conversation.receipt?'对话凭据已过期，收货草稿仍保留。请点击“重新核对草稿”，重新确认酒款、来源和本次实收。':'需求草稿已过期，文字仍保留，请重新描述本次需求。');}}},Math.max(0,conversation.expiresAt-Date.now()));return()=>clearTimeout(timer);},[clearReview,conversation,stopPending]);
  useEffect(()=>{const id=incomingPurchase.current;if(status!=='ready'||!context||!id)return;incomingPurchase.current=null;if(['purchase.view','purchase.receive','inventory.receive'].every(permission=>can(context.me,permission as Permission))){setPurchaseLink({id,identity:JSON.stringify([context.me.id,permissionKey(context.me)])});setSelectedPurchaseId(id);}else setNotice('当前账号没有采购关联收货权限，请在有权限的账号下办理。');},[status,context]);
  useEffect(()=>{if(purchaseLink&&context&&purchaseLink.identity!==JSON.stringify([context.me.id,permissionKey(context.me)]))setPurchaseLink(null);},[purchaseLink,context]);
  useUnsavedChanges(visible&&!executionUnknown.current&&(!!text.trim()||!!conversation||!!proposal||mediaDirty||imageDirty||!!purchaseDocument?.rows.some(isPendingPurchaseDocumentRow)),busy==='execute'||voiceActive||preparingPosterFile||!!attachment&&executionUnknown.current,'助手需求与待确认操作');
  useEffect(()=>{const count=unknownExecutions.length+(executionUnknown.current&&proposal?1:0);onPendingCountChange?.(count);const warn=(event:BeforeUnloadEvent)=>{if(count){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[unknownExecutions,proposal,busy,onPendingCountChange]);
  useEffect(()=>{setImageDirty(false);},[mediaEpoch]);
  const edit=(value:string)=>{if(executionUnknown.current)return;setAutomaticPreviewText(null);setReceiptDirty(false);stopPending();if(!proposalRef.current?.posterPreparation)clearReview();else if(value.trim())requirePreview(true);setReceiptResult(null);setExecutionResult(null);setReceiptFeedback('');setText(value);setError('');setNotice('');};
  const acceptVoiceText=(value:string)=>{voiceObservation.current={original:value};voiceReceiptBaseline.current=conversationRef.current?.token??null;edit(value);setReviewSource('audio');setMediaDirty(false);setAutomaticPreviewText(value);};
  const preserveCurrentLine=()=>{if(selectedPurchaseId){const saved=!executionUnknown.current?receiptDraft():undefined;if(saved)lineReceiptDrafts.current[selectedPurchaseId]=saved;else delete lineReceiptDrafts.current[selectedPurchaseId];setLineDrafts(before=>({...before,[selectedPurchaseId]:{...before[selectedPurchaseId],text,message:proposal?.summary||conversation?.summary||before[selectedPurchaseId]?.message}}));}if(executionUnknown.current&&proposalRef.current){const pending={proposal:proposalRef.current,text,purchaseId:selectedPurchaseId,message:'执行结果待核实；保留原签名，不会重建同一对象的操作。'};setUnknownExecutions(before=>before.some(item=>item.proposal.id===pending.proposal.id)?before:[...before,pending]);}};
  const selectPurchase=(id:string|null)=>{if(busyRef.current==='execute'||voiceActiveRef.current||executionUnknown.current&&!!purchaseDocumentRef.current)return;preserveCurrentLine();const saved=id?lineReceiptDrafts.current[id]:undefined;stopPending();clearInput();setSelectedPurchaseId(id);if(saved){observe({...observationContext('receipt_draft'),type:'restore',entity:{type:'purchase',id:id!}});conversationRef.current=saved.conversation;setConversation(saved.conversation);setReceiptCount(saved.count);setReceiptLiters(saved.liters);setText(saved.text);setReceiptFeedback('已恢复本地收货草稿，尚未执行；请重新核对取得新预览。');}else if(id&&lineDrafts[id]?.text)setText(lineDrafts[id].text);if(id)setLineDrafts(before=>({...before,[id]:{...before[id],text:before[id]?.text||'',skipped:false}}));setError('');setNotice(saved?'已恢复此款来源、酒款与实收草稿，原执行签名未恢复；重新核对后才能确认。':id?'已切换订购单明细，原已保存进度保留；本款须重新预览和确认。':'当前不限工单，原未执行草稿与待核实回执保留，可说出其他任务。');};
  const startNew=()=>{if(busyRef.current==='execute'||voiceActiveRef.current||executionUnknown.current&&!!purchaseDocumentRef.current)return;observe({...observationContext('new_task'),type:'start'});selectPurchase(null);setFocusedOrderId(null);};
  const skipLine=(id:string)=>{if(busyRef.current==='execute'||voiceActiveRef.current)return;observe({...observationContext('skip_line'),type:'cancel',entity:{type:'purchase',id}});if(selectedPurchaseId===id)selectPurchase(null);setLineDrafts(before=>({...before,[id]:{...before[id],text:selectedPurchaseId===id?text:before[id]?.text||'',skipped:true,message:'本次暂跳过，不改变采购、库存或已保存准备进度。'}}));};
  useEffect(()=>{if(!activation||status!=='ready'||busyRef.current==='execute')return;if(activation.purchaseId&&activation.purchaseId!==selectedPurchaseId)selectPurchase(activation.purchaseId);setMode(activation.mode);},[activation?.id,status]);
  useEffect(()=>{const selectOrder=(event:Event)=>{const id=(event as CustomEvent<{orderId:string}>).detail?.orderId;if(typeof id==='string')setPendingOrderId(id);};window.addEventListener('taproom:assistant-order',selectOrder);return()=>window.removeEventListener('taproom:assistant-order',selectOrder);},[]);
  useEffect(()=>{if(!pendingOrderId||status!=='ready'||busyRef.current==='execute')return;const order=(context?.orderGroups??context?.orders??[]).find(item=>item.id===pendingOrderId);if(!order)return;selectPurchase(null);setFocusedOrderId(order.id);setMode('audio');setText(`逐款列出订购单 ${order.number} 的全部 ${order.lines.length} 款酒待办。`);setNotice('已展开整张订购单，请逐款说出动作和参数；没有默认选择第一款，也没有执行。');setPendingOrderId(null);},[pendingOrderId,context,status]);
  const switchMode=(next:Mode)=>{if(busyRef.current==='execute'||executionUnknown.current)return;edit(text);setMode(next);setReviewSource(null);setMediaDirty(false);voiceActiveRef.current=false;setVoiceActive(false);};
  const receiptFields=(checkRemaining=true)=>{const count=receiptCount.trim()?Number(receiptCount):undefined,liters=receiptLiters.trim()?Number(receiptLiters):undefined,remaining=checkRemaining?conversationRef.current?.receipt?.remainingCount:undefined;const invalid=count!==undefined&&(!Number.isInteger(count)||count<1||count>100||remaining!==undefined&&count>remaining)||liters!==undefined&&(!Number.isFinite(liters)||liters<=0||liters>1000);return {invalid,complete:count!==undefined&&liters!==undefined&&!invalid,fields:{...(count!==undefined?{count}:{}),...(liters!==undefined?{liters}:{})}};};
  const updateReceiptField=(field:'count'|'liters',value:string)=>{if(busyRef.current==='execute'||executionUnknown.current)return;setAutomaticPreviewText(null);stopPending();clearReview();receiptEdited.current[field]=true;setReceiptResult(null);setReceiptDirty(true);setReceiptFeedback('已更新本次实收信息；补齐后会自动生成预览。');setError('');field==='count'?setReceiptCount(value):setReceiptLiters(value);};
  const continueReceipt=(choice?:{id?:string;label:string;text:string},allowMissing=false)=>{if(executionUnknown.current)return;const values=receiptFields(!choice);if(values.invalid){observe({...observationContext('receipt_fields'),type:'validation',errorCode:'input_error',changes:[{field:'receiptCount',reason:'unknown'},{field:'receiptLiters',reason:'unknown'}]});setError('请核对实收桶数和每桶容量；实收不能超过订单未收数量。');return;}if(!choice&&!values.complete&&!allowMissing){setError('请补齐本次实际到店桶数和每桶容量。');return;}if(!receiptConversationUsable(conversationRef.current)){const saved=conversationRef.current?.receipt;if(!saved)return;const next=receiptDraftRecoveryText(saved,receiptCount,receiptLiters)+(choice?`，${choice.text}`:'');setText(next);setReceiptFeedback('正在根据保留的收货事实重新核对；没有续用过期凭据或执行操作。');void request('recognize',undefined,undefined,undefined,undefined,undefined,next);return;}const fields={...(values.fields.count!==undefined&&(!choice||receiptEdited.current.count)?{count:values.fields.count}:{}),...(values.fields.liters!==undefined&&(receiptEdited.current.liters||!choice&&conversationRef.current?.receipt?.source==='direct')?{liters:values.fields.liters}:{})};setReceiptFeedback(choice?`已选择「${choice.label}」，正在继续…`:'正在生成本次收货预览…');void request('continue',{...(choice?.id?{choiceId:choice.id}:{}),...(Object.keys(fields).length?{fields}:{})});};
  const verifyResponse=(response:Response,data:any,session:AssistantContext)=>{
    if(response.status===401){expireAccount('登录已失效，请重新登录。',true);throw Error('登录已失效。');}
    if(response.status===403){expireAccount(data.message||'账号权限已变化，请刷新后重试。');throw Error('账号权限已变化。');}
    if(!response.ok)throw Error((data.message||'请求未完成，请重试。')+(isSystemAssistantModelReason(data.reasonCode)?`（诊断代码：${data.reasonCode}）`:''));
    if(!data.me?.id||data.me.id!==session.me.id||permissionKey(data.me)!==permissionKey(session.me)){expireAccount('账号或权限已变化，请重新核对需求。');throw Error('账号或权限已变化。');}
  };
  const consumePurchaseDocument=(data:{purchaseDocument?:PurchaseDocumentDraft},session:AssistantContext)=>{
    const document=data.purchaseDocument;if(!document)return false;
    if(!['purchase','line-items','not-purchase','uncertain'].includes(document.classification)||!Array.isArray(document.rows)||document.rows.length>20)throw Error('订购图片结果无效，请重新选择图片。');
    clearReview();conversationRef.current=null;setConversation(null);setAutomaticPreviewText(null);setText('');setReviewSource('image');setSelectedPurchaseId(null);setReceiptResult(null);setExecutionResult(null);
    setPurchaseDocument(createPurchaseDocumentReview(document,purchaseOptions(session)));setMediaDirty(document.rows.some(canRegisterPurchaseDocumentRow));setNotice(canReviewPurchaseDocument(document)?document.classification==='line-items'?`已识别 ${document.rows.length} 行商品候选，单据性质待人工确认，请逐行核对后生成预览。`:'已整理订购明细，请逐款核对后生成预览。':'已完成图片分类，请更换清晰的桶装酒订购明细图片。');return true;
  };
  async function recognizeFeishuImage(file=feishuImage){
    const session=contextRef.current;if(!session||!file||busyRef.current||executionUnknown.current)return;
    if(!session.capabilities.image){setError('图片识别暂不可用，请稍后重试。');return;}
    clearReview();setError('');setNotice('');const {controller,ticket}=begin('image');let timedOut=false;const timer=setTimeout(()=>{timedOut=true;controller.abort();},45000);
    try{const response=await observationFetch('/api/procurement/imports/feishu/recognize',{method:'POST',headers:{'Content-Type':'application/json','X-System-Assistant-User-Id':session.me.id,'X-System-Assistant-Request-Id':crypto.randomUUID()},body:JSON.stringify(file),signal:controller.signal},observationContext('image')),data=await response.json();if(!current(ticket))return;verifyResponse(response,data,session);if(!consumePurchaseDocument(data,session))throw Error('未取得订购图片明细，请重新选择附件。');}
    catch(cause){if(current(ticket)&&(!controller.signal.aborted||timedOut))setError(timedOut?'识别超时，请重试。':(cause as Error).message);}
    finally{clearTimeout(timer);if(current(ticket)){busyRef.current=null;setBusy(null);}}
  }
  // The orders page keys this panel by attachment and identity. Refreshing the
  // assistant context must never submit the same image a second time.
  const startedAttachment=useRef(false);
  useEffect(()=>{
    if(!attachment||startedAttachment.current||status!=='ready'||!context?.capabilities.image||busyRef.current)return;
    startedAttachment.current=true;
    void recognizeFeishuImage(attachment);
  });
  const attachmentDirty=!!purchaseDocument?.rows.some(isPendingPurchaseDocumentRow)||!!proposal;
  const attachmentLocked=busy==='execute'||executionUnknown.current;
  const reportAttachmentState=useRef(onAttachmentStateChange);
  reportAttachmentState.current=onAttachmentStateChange;
  useEffect(()=>{
    reportAttachmentState.current?.({dirty:attachmentDirty,locked:attachmentLocked});
  },[attachmentDirty,attachmentLocked]);

  async function requestMedia(kind:'transcribe'|'image',blob:Blob,externalSignal?:AbortSignal,durationMs?:number):Promise<string>{
    const session=contextRef.current;if(!session||busyRef.current||externalSignal?.aborted||executionUnknown.current)throw Error('请等待当前操作结束并核对结果后重试。');
    if(!session.capabilities[kind==='transcribe'?'audio':'image'])throw Error(kind==='transcribe'?'语音暂不可用，请使用文字输入。':'图片识别暂不可用，请使用文字输入。');
    if(!proposalRef.current?.posterPreparation)clearReview();setError('');setNotice('');const {controller,ticket}=begin(kind);let timedOut=false,refreshAfter=false;
    const abort=()=>controller.abort();externalSignal?.addEventListener('abort',abort,{once:true});if(externalSignal?.aborted)controller.abort();const timer=setTimeout(()=>{timedOut=true;controller.abort();},kind==='image'?45000:15000);
    try {
      const encoded=await mediaBase64(blob,controller.signal);if(!current(ticket)||controller.signal.aborted)throw new DOMException('已取消','AbortError');
      const body=kind==='transcribe'?{mode:kind,audio:{data:encoded,mimeType:blob.type,durationMs}}:{mode:kind,image:{data:encoded,mimeType:blob.type}};
      const response=await observationFetch(assistantEndpoint,{method:'POST',headers:{'Content-Type':'application/json','X-System-Assistant-User-Id':session.me.id,'X-System-Assistant-Media':kind==='transcribe'?'audio':'image','X-System-Assistant-Request-Id':crypto.randomUUID()},body:JSON.stringify(body),signal:controller.signal},{...observationContext(kind),module:kind==='transcribe'?'voice':'assistant'}),data=await response.json();
      if(!current(ticket)||controller.signal.aborted)throw new DOMException('已取消','AbortError');
      if(response.status===409){keepReceiptDraft();clearReview();setError(data.message||'账号、权限或业务状态已变化，草稿保留，请刷新后重新核对需求。');refreshAfter=true;}verifyResponse(response,data,session);
      const valid=typeof data.text==='string'&&data.text.trim()&&data.text.length<=2000&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(data.text);
      if(kind==='transcribe'){if(!valid)throw Error('未取得有效文字，请重试或使用文字。');observe({...observationContext('transcription'),module:'voice',type:'suggestion',text:{original:data.text.trim()}});return data.text.trim();}
      if(kind==='image'&&consumePurchaseDocument(data,session))return '';
      setQuestions(Array.isArray(data.questions)?data.questions.filter((item:unknown)=>typeof item==='string'):[]);
      if(valid&&data.reviewSource==='structured_candidate'){setText(data.text.trim());setReviewSource('image');setNotice('图片候选已整理，请先核对文字。');return data.text.trim();}
      if(!Array.isArray(data.questions)||!data.questions.length)throw Error('未取得可核对的图片文字，请手动补充需求。');return '';
    } catch(cause){const message=timedOut?'识别超时，请重试或使用文字。':(cause as Error).message;if(current(ticket)&&kind==='image'&&(!controller.signal.aborted||timedOut))setError(message);if(controller.signal.aborted&&!timedOut)throw new DOMException('已取消','AbortError');throw Error(message);}
    finally{clearTimeout(timer);externalSignal?.removeEventListener('abort',abort);if(current(ticket)){busyRef.current=null;setBusy(null);if(refreshAfter)void load();}}
  }
  async function request(kind:'recognize'|'continue'|'execute'|'purchase_receipt'|'poster_patch'|'refresh_proposal'|'purchase_document_preview',continuation?:ReceiptContinuation,purchaseId?:string,posterConfirmation?:AssistantPosterExecution,posterPatch?:AssistantPosterPatch,refreshCandidate?:AssistantProposal,recoveredText?:string,documentRowId?:string) {
    const priorConversation=conversationRef.current,usableConversation=receiptConversationUsable(priorConversation),requestText=recoveredText??(!usableConversation&&priorConversation?.receipt?`${receiptDraftRecoveryText(priorConversation.receipt,receiptCount,receiptLiters)}${text.trim()?`，补充：${text}`:''}`:text);
    const session=contextRef.current,candidate=refreshCandidate??proposalRef.current;if(!session||busyRef.current||voiceActiveRef.current||kind==='recognize'&&!requestText.trim()||kind==='continue'&&!priorConversation||(kind==='execute'||kind==='poster_patch'||kind==='refresh_proposal')&&!candidate||kind!=='execute'&&executionUnknown.current)return;
    const tapFallback=kind==='execute'?candidate?.tapRule===true:kind==='recognize'&&!session.capabilities.text&&!usableConversation&&!selectedPurchaseId&&!candidate?.posterPreparation&&can(session.me,'inventory.view')&&(['tap.mount','tap.finish','tap.temporary','tap.abnormal'] as Permission[]).some(permission=>can(session.me,permission));
    let documentInput:PurchaseDocumentPreviewInput|undefined;if(kind==='purchase_document_preview'){try{if(!purchaseDocument)throw Error('请先识别订购图片。');documentInput=preparePurchaseDocumentPreview(purchaseDocument,purchaseOptions(session),documentRowId);}catch(cause){setError((cause as Error).message);return;}}
    if(kind==='continue'&&!usableConversation){setError('对话凭据已过期，草稿仍保留，请重新核对草稿。');return;}
    if(kind==='execute'&&reviewNeedsPreviewRef.current&&!executionUnknown.current){setError('修改或刷新尚未取得新预览，请先重新预览；没有执行旧候选。');return;}
    if(kind==='execute'&&candidate&&!executionUnknown.current&&assistantConflictsWithUnknown(candidate,unknownExecutions.map(item=>item.proposal))){setError('同一对象的这项操作仍有待核实回执，请先核对原签名结果；没有新建第二次执行。');return;}
    if(kind==='execute'&&candidate!.expiresAt<=Date.now()){if(!executionUnknown.current)clearReview();setError(executionUnknown.current?'执行结果仍未知，原确认已过期；请先核对订单或库存，不要重新创建收货。':'本次预览已过期，请重新核对文字。');return;}
    const observationTaskId=candidate?proposalObservationTasks.current.get(candidate.id)??observationTask.current:observationTask.current;
    const observation={...observationContext(kind,observationTaskId),attemptId:observationId()};
    if(kind==='recognize'&&voiceObservation.current&&voiceObservation.current.submitted!==requestText){const original=voiceObservation.current.original;observe({...observation,type:original===requestText?'stage':'correction',action:'transcript_review',changes:[{field:'transcript',reason:original===requestText?'unknown':'candidate_corrected'}],text:{original,corrected:requestText}});voiceObservation.current.submitted=requestText;}
    if(kind==='execute')observe({...observation,type:executionUnknown.current?'retry':'confirm'});
    if(kind==='continue'&&continuation?.fields)observe({...observation,type:'correction',changes:[...(continuation.fields.count!==undefined?[{field:'receiptCount' as const,after:String(continuation.fields.count),reason:'candidate_corrected' as const}]:[]),...(continuation.fields.liters!==undefined?[{field:'receiptLiters' as const,after:String(continuation.fields.liters),reason:'candidate_corrected' as const}]:[])]});
    const confirmingDocument=kind==='execute'&&documentPreviewRef.current?.token===candidate?.token?documentPreviewRef.current:null;
    const retainCandidate=!!candidate&&(kind==='poster_patch'||kind==='refresh_proposal'||kind==='recognize'&&!!candidate.posterPreparation);
    if(kind!=='execute'){if(retainCandidate){pendingReview.current={kind:kind as 'recognize'|'poster_patch'|'refresh_proposal',candidate:candidate!,...(posterPatch?{patch:posterPatch}:{})};proposalRef.current=candidate!;setProposal(candidate!);requirePreview(true);}else clearReview();setReceiptResult(null);setExecutionResult(null);}const {controller,ticket}=begin(kind==='execute'?'execute':'recognize');setError('');setNotice('');let timedOut=false,refreshAfter=false;
    const timer=setTimeout(()=>{timedOut=true;controller.abort();},posterConfirmation?.blob?60000:15000);
    try {
      const body=kind==='purchase_document_preview'?{mode:kind,...documentInput}:kind==='refresh_proposal'?{mode:kind,token:candidate!.token}:kind==='poster_patch'?{mode:kind,proposalToken:candidate!.token,patch:posterPatch}:kind==='purchase_receipt'?{mode:kind,...(purchaseId?{purchaseId}:{})}:kind==='recognize'?{mode:kind,text:requestText,...(selectedPurchaseId?{purchaseId:selectedPurchaseId}:{}),...(candidate?.posterPreparation?{proposalToken:candidate.token}:{}),...(usableConversation&&!recoveredText?{conversationToken:priorConversation!.token}:{})}:kind==='continue'?{mode:kind,conversationToken:priorConversation!.token,...continuation}:{mode:kind,token:candidate!.token,confirmed:true,...(candidate!.confirmation?.kind==='purchase_payment_fact'?{actualFactConfirmed}:{}),...(candidate!.posterPreparation?{templateConfirmed:posterConfirmation?.templateConfirmed===true}:{}),...(candidate!.confirmation?.kind==='physical_connection'?{connectionConfirmed}:{}),...(candidate!.confirmations?{confirmations:candidate!.confirmations.map(check=>({actionId:check.actionId,connectionConfirmed:connectionChecks[check.actionId]?.connectionConfirmed===true}))}:{})};
      let form:FormData|undefined;if(posterConfirmation?.format&&posterConfirmation.blob){form=new FormData();form.set('payload',JSON.stringify(body));form.set(posterConfirmation.format,posterConfirmation.blob,`assistant-poster.${posterConfirmation.format}`);}
      const response=await observationFetch(tapFallback?endpoint:form?assistantEndpoint+'/poster':assistantEndpoint,{method:'POST',headers:{...(!form?{'Content-Type':'application/json'}:{}),[tapFallback?'X-Tap-Control-User-Id':'X-System-Assistant-User-Id']:session.me.id,[tapFallback?'X-Tap-Control-Request-Id':'X-System-Assistant-Request-Id']:crypto.randomUUID()},body:form??JSON.stringify(tapFallback&&kind==='recognize'?{mode:'recognize',text:requestText}:body),signal:controller.signal},observation),data=await response.json();if(!current(ticket))return;
      if(tapFallback&&response.ok&&data.proposal)data.proposal=assistantTapFallback(data.proposal);
      if(tapFallback&&response.ok)setNotice(data.provider==='local-rules-v1'?'已用文字规则核对上下枪指令，请继续核对预览并最终确认。':'上下枪服务已返回本次结果，请核对。');
      if(response.status===409){if(data.reasonCode==='CONVERSATION_ACTOR_CHANGED'){expireAccount(data.message||'账号、会话或权限已变化，请重新核对需求。');return;}const uncertain=executionUnknown.current||typeof data.message==='string'&&/操作已完成|签名已经执行/.test(data.message);if(uncertain&&candidate){executionUnknown.current=true;proposalRef.current=candidate;setProposal(candidate);setNotice('原签名可能已完成，已保留原对象与凭据；请核对原执行回执，不会创建第二次执行。');}else{keepReceiptDraft();if(!retainCandidate)clearReview();if(['CONVERSATION_EXPIRED','CONVERSATION_INVALID'].includes(data.reasonCode)&&conversationRef.current){conversationRef.current={...conversationRef.current,token:'',expiresAt:0};setConversation(conversationRef.current);}setNotice('收货草稿仍保留，请按最新状态重新核对，原确认不会执行。');}refreshAfter=!retainCandidate;}verifyResponse(response,data,session);
      if(kind!=='execute'){
        let nextConversation:AssistantConversation|null=null;
        if(data.conversation){
          const draft=data.conversation;
          if(typeof draft.token!=='string'||!draft.token||typeof draft.summary!=='string'||!Array.isArray(draft.questions)||!draft.questions.every((question:unknown)=>typeof question==='string')||!Number.isFinite(draft.expiresAt)||draft.expiresAt<=Date.now())throw Error('需求草稿无效或已过期，请开始新需求。');
          nextConversation={token:draft.token,summary:draft.summary,questions:draft.questions,expiresAt:draft.expiresAt,choices:Array.isArray(draft.choices)?draft.choices.filter((choice:any)=>typeof choice?.label==='string'&&choice.label.trim()&&typeof choice.text==='string'&&choice.text.trim()&&choice.text.length<=2000):[],...(draft.receipt&&typeof draft.receipt==='object'?{receipt:draft.receipt}:{})};
        }
        conversationRef.current=nextConversation;setConversation(nextConversation);
        setReceiptCount(nextConversation?.receipt?.actualCount===undefined?'':String(nextConversation.receipt.actualCount));setReceiptLiters(nextConversation?.receipt?.liters===undefined?'':String(nextConversation.receipt.liters));setReceiptDirty(false);receiptEdited.current={count:false,liters:false};
        setReceiptFeedback(nextConversation?.receipt?(data.proposal?'信息已齐全，请核对本卡后确认收货；尚未入库。':'已更新收货资料，请补充卡片内尚未确认的信息。'):'');
        if(nextConversation&&!data.proposal){setText('');setReviewSource(null);setMediaDirty(false);}
        setResultSummary(typeof data.summary==='string'?data.summary:'');
        setQuestions(Array.isArray(data.questions)?data.questions.filter((item:unknown)=>typeof item==='string'):[]);
        const recognizedRevision=data.proposal?.revision??data.revision;if(Number.isInteger(recognizedRevision)&&recognizedRevision>=0){contextRef.current={...session,revision:recognizedRevision};setContext(contextRef.current);}
        if(data.proposal){if(proposalObservationTasks.current.size>=128)proposalObservationTasks.current.delete(proposalObservationTasks.current.keys().next().value!);proposalObservationTasks.current.set(data.proposal.id,observationTaskId);observe({...observation,type:'suggestion',text:{suggestion:data.proposal.summary}});pendingReview.current=null;requirePreview(false);setConnectionConfirmed(false);setConnectionChecks({});setActualFactConfirmed(false);const targetPurchase=data.proposal.lifecycle?.purchaseId??data.proposal.receiptReview?.purchaseId;if(targetPurchase&&targetPurchase!==selectedPurchaseId){if(selectedPurchaseId)setLineDrafts(before=>({...before,[selectedPurchaseId]:{...before[selectedPurchaseId],text,message:before[selectedPurchaseId]?.message||'已按新指令切换，原未执行草稿保留。'}}));setSelectedPurchaseId(null);setNotice('已根据描述匹配订购明细，可选择是否按此单继续办理；原未执行内容保留。');}proposalRef.current=data.proposal;setProposal(data.proposal);if(kind==='purchase_document_preview'&&documentInput){const pending={token:data.proposal.token,documentKey:documentInput.documentKey,rowIds:documentInput.lines.map(line=>line.id)};documentPreviewRef.current=pending;setDocumentPreview(pending);}if(candidate)setLineReviews(before=>before.map(line=>line.proposal?.id===candidate.id?{...line,proposal:data.proposal,status:'ready',questions:[]}:line));if(data.proposal.posterPreparation)setText('');}
        else if(data.query!==undefined){if(Array.isArray(data.query.result)&&data.query.result.length===0)observe({...observation,type:'search_empty'});if(retainCandidate)clearReview();if(data.query.result?.kind==='lifecycle-line-reviews'&&Array.isArray(data.query.result.lines??data.query.result.reviews)){setLineReviews(data.query.result.lines??data.query.result.reviews);setQuery(undefined);}else setQuery(data.query.result);}
        else if(data.navigation&&typeof data.navigation.href==='string'&&typeof data.navigation.label==='string'&&systemNavigation.some(item=>item.href===data.navigation.href&&canNavigateTo(session.me,item.id))){if(retainCandidate)clearReview();setNavigation(data.navigation);}
      } else {
        observe({...observation,type:'feedback_received',action:'execute_receipt'});
        const receipt=candidate?.confirmation?.kind==='receipt'?candidate.receiptReview:undefined,result=data.result;
        if(receipt&&(!Array.isArray(result?.ids)||!result.ids.length||result.ids.some((id:unknown)=>typeof id!=='string')||new Set(result.ids).size!==result.ids.length||result.actualCount!==undefined&&(!Number.isInteger(result.actualCount)||result.actualCount!==result.ids.length)))throw Error('收货响应缺少可核对的本次桶号或数量，请重试同一次确认核实结果');
        if(candidate?.actions&&(!Array.isArray(result?.actions)||result.actions.length!==candidate.actions.length||result.actions.some((item:any,index:number)=>item?.id!==candidate.actions![index].id||typeof item.message!=='string')))throw Error('本次执行响应缺少逐项结果，请重试同一次确认核实结果');
        if(confirmingDocument&&(!Array.isArray(result?.purchaseIds)||result.purchaseIds.length!==confirmingDocument.rowIds.length||result.purchaseIds.some((id:unknown)=>typeof id!=='string')||typeof result.orderId!=='string'))throw Error('订购响应缺少可核对的本款明细，请重试同一次确认核实结果');
        if(!Number.isInteger(data.revision)||data.revision<0)throw Error('未取得可核对的业务版本，请重试同一次确认核实结果');
        const allowedLinks=(links:unknown):AssistantNavigation[]=>Array.isArray(links)?links.filter((link:any)=>typeof link?.href==='string'&&typeof link.label==='string'&&systemNavigation.some(item=>item.href===link.href&&canNavigateTo(session.me,item.id))):[];
        const fallbackPages=(candidate?.actions||[candidate!]).some(action=>['mount','finish','replace','mount_keg'].includes(action.tool)||action.tool.startsWith('tap_'))?['taps','stock']:['stock'];
        const resultLinks=allowedLinks(result?.navigations);if(!resultLinks.length)resultLinks.push(...systemNavigation.filter(item=>fallbackPages.includes(item.id)&&canNavigateTo(session.me,item.id)).map(({href,label})=>({href,label})));
        const actionResults:AssistantActionResult[]=candidate?.actions?result.actions:[{id:candidate!.id,index:0,tool:candidate!.tool,summary:candidate!.summary,message:typeof result?.message==='string'?result.message:'本次操作已完成。',...(Array.isArray(result?.ids)?{ids:result.ids}:{}),...(result?.kegId?{kegId:result.kegId}:{})}];
        executionUnknown.current=false;setLineReviews(before=>before.map(line=>line.proposal?.id===candidate?.id?{...line,status:'completed',proposal:undefined}:line));if(selectedPurchaseId){delete lineReceiptDrafts.current[selectedPurchaseId];setLineDrafts(before=>({...before,[selectedPurchaseId]:{text:'',message:typeof result?.message==='string'?result.message:'本款操作已取得服务端回执。'}}));}const reviewedDocument=purchaseDocumentRef.current;clearInput();
        if(confirmingDocument&&reviewedDocument?.documentKey===confirmingDocument.documentKey){const saved={...reviewedDocument,rows:reviewedDocument.rows.map(row=>confirmingDocument.rowIds.includes(row.source.id)?{...row,saved:true}:row)};purchaseDocumentRef.current=saved;setPurchaseDocument(saved);setMode('image');setMediaDirty(saved.rows.some(isPendingPurchaseDocumentRow));refreshAfter=true;onAttachmentSaved?.();}
        if(receipt&&result){const ids=Array.isArray(result.ids)?result.ids.filter((id:unknown)=>typeof id==='string'):[];setReceiptResult({message:typeof result.message==='string'?result.message:'收货结果已返回，请核对本次桶号和订单进度。',ids,receipt:{...receipt,actualCount:Number.isInteger(result.actualCount)?result.actualCount:ids.length,purchaseId:typeof result.purchaseId==='string'?result.purchaseId:receipt.purchaseId,receivedCount:Number.isInteger(result.receivedCount)?result.receivedCount:undefined,remainingCount:Number.isInteger(result.remainingCount)?result.remainingCount:undefined,afterReceivedCount:undefined,afterRemainingCount:undefined}});}
        else setNotice(data.result?.message||'本次操作已完成。');
        setExecutionResult({message:typeof result?.message==='string'?result.message:'本次操作已完成。',actions:actionResults,navigations:resultLinks});
        contextRef.current={...session,revision:data.revision};setContext(contextRef.current);broadcastAssistantMutation(candidate,data.revision);window.dispatchEvent(new CustomEvent('taproom:store-updated',{detail:{userId:session.me.id,revision:data.revision,permissions:session.me.permissions}}));window.dispatchEvent(new Event('taproom:refresh'));
      }
    } catch(cause){if(current(ticket)&&(!controller.signal.aborted||timedOut)){const message=timedOut?'请求超时':(cause as Error).message;if(kind==='execute'&&proposalRef.current){observe({...observation,type:'unknown',errorCode:timedOut?'timeout':'response_unknown'});executionUnknown.current=true;setReceiptDirty(false);setError(proposalRef.current.expiresAt<=Date.now()?`${message}。执行结果仍未知，原确认已过期；请先核对订单或库存，请勿重新创建同一批操作。`:`${message}。执行结果尚未确认，可重试本次相同确认；系统会防止重复执行，请勿重新创建同一批操作。`);}else{setReceiptFeedback('');setError(message);}}}
    finally{clearTimeout(timer);if(current(ticket)){busyRef.current=null;setBusy(null);if(refreshAfter)void load();}}
  }
  const retryReview=()=>{const retry=pendingReview.current,candidate=retry?.candidate??proposalRef.current;if(!candidate||busyRef.current||executionUnknown.current)return;if(candidate.tapRule){void request('recognize');return;}if(retry?.kind==='poster_patch')void request('poster_patch',undefined,undefined,undefined,retry.patch,candidate);else if(retry?.kind==='recognize'&&text.trim())void request('recognize',undefined,undefined,undefined,undefined,candidate);else void request('refresh_proposal',undefined,undefined,undefined,undefined,candidate);};
  async function checkExecution(entry:UnknownExecution){
    const session=contextRef.current;if(!session||busyRef.current)return;const {controller,ticket}=begin('load');let timedOut=false;const timer=setTimeout(()=>{timedOut=true;controller.abort();},15000);
    setError('');
    try{const response=await observationFetch(entry.proposal.tapRule?endpoint:assistantEndpoint,{method:'POST',headers:{'Content-Type':'application/json',[entry.proposal.tapRule?'X-Tap-Control-User-Id':'X-System-Assistant-User-Id']:session.me.id},body:JSON.stringify({mode:'execution_status',token:entry.proposal.token}),signal:controller.signal},observationContext('execution_status',proposalObservationTasks.current.get(entry.proposal.id)??observationTask.current)),data=await response.json();if(!current(ticket))return;verifyResponse(response,data,session);if(data.status==='completed'){observe({...observationContext('execution_recovered',proposalObservationTasks.current.get(entry.proposal.id)??observationTask.current),type:'restore'});setError('');if(proposalRef.current?.id===entry.proposal.id){const pending=documentPreviewRef.current,reviewed=purchaseDocumentRef.current;if(pending?.token===entry.proposal.token&&reviewed?.documentKey===pending.documentKey){if(!Array.isArray(data.result?.purchaseIds)||data.result.purchaseIds.length!==pending.rowIds.length||data.result.purchaseIds.some((id:unknown)=>typeof id!=='string')||typeof data.result.orderId!=='string')throw Error('原回执缺少本款订购明细，请继续核对');const saved={...reviewed,rows:reviewed.rows.map(row=>pending.rowIds.includes(row.source.id)?{...row,saved:true}:row)};executionUnknown.current=false;clearInput();purchaseDocumentRef.current=saved;setPurchaseDocument(saved);setMode('image');setMediaDirty(saved.rows.some(isPendingPurchaseDocumentRow));onAttachmentSaved?.();}else{executionUnknown.current=false;clearInput();}}setUnknownExecutions(before=>before.filter(item=>item.proposal.id!==entry.proposal.id));setNotice(data.result?.message||'已找到原执行的服务端回执，本次核对没有重复执行。');setQuery(data.result);if(Number.isInteger(data.revision)){contextRef.current={...session,revision:data.revision};setContext(contextRef.current);}broadcastAssistantMutation(entry.proposal,data.revision);window.dispatchEvent(new Event('taproom:refresh'));}else{const message='尚未查到可确认的已提交回执，不能据此认定没有执行。原签名继续保留，可稍后再核对。';setUnknownExecutions(before=>before.map(item=>item.proposal.id===entry.proposal.id?{...item,message}:item));setNotice(message);}}
    catch(cause){if(current(ticket))setError((timedOut?'核对回执超时':(cause as Error).message)+'；原签名与对象继续保留。');}finally{clearTimeout(timer);if(current(ticket)){busyRef.current=null;setBusy(null);}}
  }
  const canLinkPurchase=!!context&&['purchase.view','purchase.receive','inventory.receive'].every(permission=>can(context.me,permission as Permission));
  const associatePurchase=()=>{if(!canLinkPurchase||busyRef.current||voiceActiveRef.current||executionUnknown.current)return;if((text.trim()||conversation||proposal||mediaDirty)&&!confirmDiscardChanges('当前助手需求'))return;const id=purchaseLink&&context&&purchaseLink.identity===JSON.stringify([context.me.id,permissionKey(context.me)])?purchaseLink.id:undefined;stopPending();clearInput();setMode('text');focusForm('receipt');void request('purchase_receipt',undefined,id);};
  const localAllowed=!!context&&can(context.me,'inventory.view')&&(['tap.mount','tap.finish','tap.temporary','tap.abnormal'] as Permission[]).some(permission=>can(context.me,permission));
  const receiptPreview=proposal?.confirmation?.kind==='receipt'?proposal.receiptReview:undefined;
  const switchToDirectReceipt=()=>{
    if(busyRef.current||voiceActiveRef.current||executionUnknown.current||!contextRef.current?.capabilities.text)return;
    const receipt=proposalRef.current?.receiptReview??conversationRef.current?.receipt,values=receiptFields(false);
    if(!receipt||receipt.source!=='purchase')return;
    if(values.invalid){setError('请先核对当前实收桶数和容量，再切换收货来源。');return;}
    const line=(contextRef.current.orderGroups??contextRef.current.orders??[]).flatMap(order=>order.lines).find(item=>item.purchaseId===receipt.purchaseId),beer=line?.beerId??receipt.beerName;
    const next=['新需求，切换到直接入库',...(beer?[`确认酒款 ${beer}`]:[]),...(values.fields.count!==undefined?[`本次实际收到${values.fields.count}桶`]:[]),...(values.fields.liters!==undefined?[`每桶容量${values.fields.liters}升`]:[])].join('，');
    preserveCurrentLine();stopPending();clearInput();setSelectedPurchaseId(null);setMode('text');setText(next);setAutomaticPreviewText(next);
  };
  const batchActions=proposal?.actions||[];
  const singleConnectionIssues=proposal?.confirmation?.kind==='physical_connection'?physicalConnectionIssues(proposal.confirmation.kegId,'',connectionConfirmed,undefined,proposal.command?.payload.automaticTap===true):[];
  const batchConnectionIssues=(proposal?.confirmations||[]).flatMap(check=>physicalConnectionIssues(check.kegId,'',connectionChecks[check.actionId]?.connectionConfirmed===true,batchActions.findIndex(action=>action.id===check.actionId)+1,check.automaticTap===true));
  const confirmationBlockers=proposal?assistantConfirmationBlockers({busy,requiresPreview:reviewNeedsPreview,expiresAt:proposal.expiresAt,conflictingUnknown:assistantConflictsWithUnknown(proposal,unknownExecutions.map(item=>item.proposal)),hasPendingText:false,connectionIssues:[...singleConnectionIssues,...batchConnectionIssues],paymentRequired:proposal.confirmation?.kind==='purchase_payment_fact',paymentConfirmed:actualFactConfirmed,receiptInvalid:proposal.confirmation?.kind==='receipt'&&(!receiptPreview||!Number.isInteger(receiptPreview.actualCount)||receiptPreview.actualCount<=0)}):[];
  const canExecute=!!proposal&&!confirmationBlockers.length;
  const receiptValues=receiptFields();
  useEffect(()=>{if(!conversation?.receipt?.source||!receiptDirty||!receiptValues.complete||busy||voiceActive||executionUnknown.current)return;const key=JSON.stringify([conversation.token,receiptCount,receiptLiters]);if(receiptAutoKey.current===key)return;const timer=setTimeout(()=>{receiptAutoKey.current=key;continueReceipt();},500);return()=>clearTimeout(timer);},[conversation,receiptCount,receiptLiters,receiptDirty,receiptValues.complete,busy,voiceActive]);
  useEffect(()=>{if(automaticPreviewText===null||busy||voiceActive)return;setAutomaticPreviewText(null);if(automaticPreviewText!==text||executionUnknown.current)return;if(context?.capabilities.text||localAllowed){setNotice('正在将当前信息带入核对卡；最终确认前不会执行。');void request('recognize');}else setNotice('语音文字已保留。模型服务当前不可用；可在此编辑精确上下枪指令并核对。');},[automaticPreviewText,busy,voiceActive,text,context?.capabilities.text,localAllowed]);
  const hasReceiptCard=!!conversation?.receipt||!!receiptPreview;
  useEffect(()=>{const screen=window.matchMedia('(max-width:700px)'),update=()=>{setMobileCompact(screen.matches);if(!screen.matches)setMobileInputOpen(true);};update();screen.addEventListener('change',update);return()=>screen.removeEventListener('change',update);},[closeMobileGroup]);
  useEffect(()=>{
    if(!mobileCompact){hadReceiptCard.current=false;return;}
    if(!hasReceiptCard){hadReceiptCard.current=false;setMobileInputOpen(true);return;}
    if(voiceActive||busy==='transcribe'||busy==='recognize')return;
    const freshVoiceReceipt=voiceReceiptBaseline.current!==undefined&&!!conversation?.receipt&&conversation.token!==voiceReceiptBaseline.current;
    if(!hadReceiptCard.current||freshVoiceReceipt){closeMobileGroup(mobileInputRef.current,setMobileInputOpen);hadReceiptCard.current=true;if(freshVoiceReceipt)voiceReceiptBaseline.current=undefined;}
  },[mobileCompact,hasReceiptCard,conversation?.token,busy,voiceActive,closeMobileGroup]);
  const availableTools=Array.isArray(context?.tools)?context.tools:[];
  const Content=embedded?'div':'main';
  const pendingDocumentRows=documentPreview?.token===proposal?.token?documentPreview?.rowIds??[]:[];
  const pendingDocumentNumber=pendingDocumentRows.length===1?(purchaseDocument?.document.rows.findIndex(row=>row.id===pendingDocumentRows[0])??-1)+1:0;
  const documentReview=context&&purchaseDocument&&<PurchaseDocumentReview review={purchaseDocument} options={purchaseOptions(context)} disabled={!!busy||voiceActive||executionUnknown.current} onChange={value=>{stopPending();clearReview();setPurchaseDocument(value);setMediaDirty(value.rows.some(isPendingPurchaseDocumentRow));setError('');setNotice('明细已修改，请重新核对订购明细；原预览不能执行。');}} onPreview={rowId=>void request('purchase_document_preview',undefined,undefined,undefined,undefined,undefined,undefined,rowId)} pendingRowIds={pendingDocumentRows} onConfirm={canExecute?()=>void request('execute'):undefined} onRefresh={()=>void load()} onDismiss={attachment?undefined:()=>{stopPending();clearInput();setMode('image');setError('');setNotice('已清除图片识别结果，请选择另一张图片。');}}/>;
  const proposalReview=proposal&&!proposal.posterPreparation&&<section className={`tc-proposal${receiptPreview?' assistant-receipt-final':''}`} aria-labelledby={receiptPreview?undefined:"assistant-review-title"} aria-label={receiptPreview?"最终收货确认":undefined}>{!receiptPreview&&<><div className="tc-review-head"><span className="tc-section-index">02</span><div><h2 id="assistant-review-title">{receiptPreview?'核对本次收货':'核对本次操作'}</h2><p>{batchActions.length?`共 ${batchActions.length} 项，按下列顺序执行；确认前不会写入。`:'这里只预览；点击确认后才会修改。'}</p></div></div><div className="assistant-summary"><h3>{proposal.summary}</h3>{Array.isArray(proposal.impact)&&<ul>{proposal.impact.map((item,index)=><li key={index}><Check size={15}/>{item}</li>)}</ul>}</div>
            {batchActions.length>0?<ol className="assistant-business-actions" aria-label="待确认操作顺序">{batchActions.map((action,index)=><AssistantActionReview key={action.id} action={action} number={index+1}/>)}</ol>:proposal.target!==undefined&&<div className="assistant-single-target"><AssistantResult value={proposal.target}/></div>}
            </>}<p className="tc-confirm-note">{new Date(proposal.expiresAt).toLocaleTimeString('zh-CN',{hour12:false})} 前有效。对象或业务状态变化后需重新预览。</p><details className="tc-confirm-metadata"><summary>预览详情</summary><small>数据版本 {proposal.revision}</small></details>
            {proposal.confirmation?.kind==='purchase_payment_fact'&&<div className="tc-mount-check"><p>此操作只登记本单实际支付事实，不发起银行付款；审批通过不能作为实际已付的证据。</p><label className="checkline"><input type="checkbox" checked={actualFactConfirmed} disabled={busy==='execute'||executionUnknown.current} onChange={event=>setActualFactConfirmed(event.target.checked)}/>已核对本单实际支付事实，审批通过不代表已付款</label></div>}
            {proposal.confirmation?.kind==='physical_connection'&&<div className="tc-mount-check"><p><strong>现场核对酒桶 {proposal.confirmation.kegId}</strong> · 酒板安排见上方预览。</p><label className="checkline"><input type="checkbox" checked={connectionConfirmed} disabled={busy==='execute'||executionUnknown.current} onChange={event=>setConnectionConfirmed(event.target.checked)}/> {proposal.command?.payload.automaticTap===true?'已核对酒桶与酒板，确认上枪':'已核对酒桶与酒头，完成实际接桶及必要的管路处理'}</label>{singleConnectionIssues.map(issue=><span className="assistant-confirmation-issue" key={issue}>{issue}</span>)}</div>}
            {!!proposal.confirmations?.length&&<fieldset className="assistant-connection-checks" disabled={busy==='execute'||executionUnknown.current}><legend>逐项现场核对</legend>{proposal.confirmations.map(check=>{const number=batchActions.findIndex(action=>action.id===check.actionId)+1,values=connectionChecks[check.actionId]||{connectionConfirmed:false};return <div className="tc-mount-check" key={check.actionId}><p><strong>第 {number} 项 · 酒桶 {check.kegId}</strong> · 酒板安排见对应动作。</p><label className="checkline"><input type="checkbox" checked={values.connectionConfirmed} onChange={event=>setConnectionChecks(before=>({...before,[check.actionId]:{connectionConfirmed:event.target.checked}}))}/>第 {number} 项：{check.automaticTap?'已核对酒桶与酒板，确认上枪':'已核对酒桶与酒头，完成实际接桶及必要的管路处理'}</label>{physicalConnectionIssues(check.kegId,'',values.connectionConfirmed,number,check.automaticTap===true).map(issue=><span className="assistant-confirmation-issue" key={issue}>{issue}</span>)}</div>;})}</fieldset>}
            {receiptPreview&&<p className="assistant-receipt-confirm-note">确认后将 {receiptPreview.actualCount} 桶计入店内库存。请确保已经核对到店实物。</p>}
            {executionUnknown.current&&<p className="assistant-receipt-unknown" role="status">执行结果尚未确认。重试下方同一次确认会复用原凭据，防止重复执行；凭据过期时请先核对业务记录。{!attachment&&<a href={systemNavigation.find(item=>item.id==='stock')?.href||'/'}>打开业务记录核对</a>}</p>}
            {confirmationBlockers.length>0&&<div className="assistant-confirmation-feedback" role="status" aria-label="确认前尚需完成"><strong>{busy==='execute'?'正在执行':'暂不能提交'}</strong><ul>{confirmationBlockers.map(issue=><li key={issue}>{issue}</li>)}</ul></div>}{error&&<p className="assistant-confirmation-issue" role="status">{error}</p>}<div className="tc-confirm-actions"><Button type="button" variant="outline" disabled={busy==='execute'||executionUnknown.current} onClick={()=>{observe({...observationContext('preview'),type:'cancel'});stopPending();if(documentPreviewRef.current&&purchaseDocumentRef.current){clearReview();setNotice('已取消本次订购预览，未登记明细仍在本页保留。');}else{clearInput();setNotice('已取消预览并清除需求草稿，没有执行操作。');}}}>取消预览</Button><Button type="button" disabled={!!busy||!canExecute} onClick={()=>void request('execute')}>{busy==='execute'?<LoaderCircle className="tc-spin" size={16}/>:<ShieldCheck size={16}/>} {receiptPreview?`确认收货 ${receiptPreview.actualCount} 桶`:pendingDocumentNumber?`确认登记第${pendingDocumentNumber}款`:batchActions.length?`确认执行全部 ${batchActions.length} 项`:'确认执行'}</Button></div>
          </section>;
  if(attachment)return <section className="feishu-attachment-workflow" aria-label="附件酒款识别与订购">
    {status==='loading'&&<p role="status">正在读取订购权限…</p>}
    {error&&<div role="alert" className="error-box">{error}</div>}
    {notice&&<p role="status" className="notice">{notice}</p>}
    {(status==='failed'||status==='loggedout')&&<Button type="button" variant="outline" disabled={!!busy} onClick={()=>{setError('');void load();}}>重新读取账号与订购权限</Button>}
    {status==='ready'&&context&&<>
      {busy==='image'&&<p role="status"><LoaderCircle className="tc-spin" size={16}/> 正在识别此附件中的酒款…</p>}
      {!purchaseDocument&&busy!=='image'&&(!context.capabilities.image
        ?<p role="status">图片识别尚未启用或当前账号没有调用权限。</p>
        :<Button type="button" variant="outline" disabled={!!busy} onClick={()=>void recognizeFeishuImage(attachment)}>重新识别此附件</Button>)}
      {documentReview}
      {questions.length>0&&<ul aria-label="待补充的订购信息">{questions.map((question,index)=><li key={index}>{question}</li>)}</ul>}
      {proposalReview}
      {executionUnknown.current&&proposal&&<Button type="button" variant="outline" disabled={!!busy} onClick={()=>void checkExecution({proposal,text,purchaseId:null,message:'订购回执待核对'})}>核对原执行回执</Button>}
    </>}
  </section>;
  const hasModelAccess=!!context&&can(context.me,'model.call');
  const showModes=hasModelAccess||mode!=='text';
  const canPreview=!!context?.capabilities.text||localAllowed;
  const showOrders=!!context&&(!!context.workOrders?.length||!!context.orderGroups?.length||!!context.orders?.length||!!selectedPurchaseId);
  const purchaseEntry = canLinkPurchase&&<section className="info-box" aria-label="采购关联收货入口">
    <h3>订购单收货</h3>
    <p>{purchaseLink?'已带入订购单，请核对本次实收。':'选择待收货的订购单，核对后再入库。'}</p>
    <div className="tc-media-actions">
      <Button type="button" variant="outline" disabled={!!busy||voiceActive||executionUnknown.current} onClick={associatePurchase}>核对到货明细<ArrowRight size={15}/></Button>
      {purchaseLink&&<Button type="button" variant="ghost" disabled={!!busy||voiceActive||executionUnknown.current} onClick={()=>setPurchaseLink(null)}>改选订购单</Button>}
    </div>
  </section>;
  const serviceStatus = hasModelAccess&&context&&<details className="assistant-coverage"><summary>输入方式与服务状态</summary>
    <p>文字理解{context.capabilities.text?'已配置':'未启用'} · 语音转写{context.capabilities.audio?'已配置':'未启用'} · 图片识别{context.capabilities.image?'已配置':'未启用'}</p>
  </details>;
  const reviewFirst=mobileCompact&&(hasReceiptCard||!!proposal||query!==undefined||!!navigation||questions.length>0);
  const workbenchTools=shortcuts&&<aside className="voice-workbench-tools" aria-label="快捷办理">
    {shortcuts}
    {purchaseEntry}
    {serviceStatus}
  </aside>;
  if(status==='loggedout')return <><div className="tc-login-back"><a href="/tap-control">返回门店工作台</a><p>{error}</p></div><LoginPanel onSuccess={()=>{setError('');setStatus('loading');void load();}}/></>;
  return <div className={embedded?'tc-page tc-embedded assistant-page':'tc-page assistant-page'}>
    {!embedded&&<header className="tc-header"><a href="/tap-control" aria-label="返回门店工作台"><BrandLogo/></a><div className="tc-header-tag">语音助手</div><div className="tc-header-actions"><a href="/tap-control">酒馆管理</a><a href="/account">我的账号</a></div></header>}
    <Content className={shortcuts?"tc-main voice-workbench":"tc-main"}>
      {!embedded&&<div className="tc-heading"><div><h1>语音工作台</h1><p>从订购到下枪，说出或输入需求，核对后继续办理。</p></div></div>}
      {!shortcuts&&<span className="tc-safety-tag"><ShieldCheck size={16}/>每次修改都需确认</span>}
      {status==='ready'&&(canPreview||hasModelAccess||canLinkPurchase)&&<ol className="tc-steps" aria-label="操作步骤">{['输入需求','核对预览','确认办理'].map((label,index)=><li key={label} className={(busy==='execute'||receiptResult?index===2:proposal||query!==undefined||navigation||conversation?index===1:index===0)?'is-current':''}><span>{index+1}</span>{label}{index<2&&<ChevronRight size={16}/>}</li>)}</ol>}
      {error&&<div role="alert" className="error-box tc-alert">{error}</div>}{notice&&<div role="status" className="notice tc-alert"><CheckCircle2 size={18}/>{notice}</div>}
      {shortcuts&&status!=='ready'&&shortcuts}
      {status==='loading'&&<div className="tc-gate" role="status"><LoaderCircle className="tc-spin"/>正在加载工作台…</div>}
      {status==='failed'&&<section className="tc-gate"><ShieldCheck size={32}/><h2>工作台暂时不可用</h2><Button type="button" variant="outline" onClick={()=>{setError('');void load();}}>重新加载</Button></section>}
      {status==='ready'&&context&&<>
        {!shortcuts&&serviceStatus}
        {(unknownExecutions.length>0||executionUnknown.current&&proposal)&&<section className="assistant-pending-executions" aria-label="待核实执行回执"><h2>待核实执行回执</h2><p>以下操作可能已提交，请先核对结果。其他明细可以继续办理。</p>{[...unknownExecutions,...(executionUnknown.current&&proposal?[{proposal,text,purchaseId:selectedPurchaseId,message:'当前执行回执未知'}]:[])].map(item=><article key={item.proposal.id}><h3>{item.proposal.summary}</h3><p>{item.purchaseId?`采购明细 ${item.purchaseId} · `:''}{item.message}</p><Button variant="outline" disabled={!!busy} onClick={()=>void checkExecution(item)}>核对原执行回执</Button></article>)}</section>}
        {lineReviews.length>0&&<section className="assistant-line-reviews" aria-label="逐款待确认清单"><header><h2>逐款待确认清单</h2><p>每款单独核对和确认。暂跳过不会修改业务；完成一款后，下一款会按最新状态重新预览。</p></header>{lineReviews.map(line=><article key={line.index+':'+line.purchaseId} aria-label={`酒款控制 ${line.index+1}`}><h3>{line.index+1}. {line.summary}</h3><p>明细 {line.purchaseId||'待确定'} · 酒款 {line.beerId||'待确定'} · 动作 {valueNames[line.action]||line.action} · {line.status==='completed'?'已取得回执':line.status==='skipped'?'已暂跳过':line.status==='ready'?'参数已齐，待核对确认':'尚有缺项'}</p>{line.proposal?.target!==undefined&&<AssistantResult value={line.proposal.target}/>}<ul>{line.questions?.map((question,index)=><li key={index}>{question}</li>)}</ul><div><Button variant="outline" disabled={!!busy||voiceActive||line.status==='completed'} onClick={()=>{if(line.purchaseId)selectPurchase(line.purchaseId);if(line.proposal)void request('refresh_proposal',undefined,undefined,undefined,undefined,line.proposal);else setText(`继续办理明细 ${line.purchaseId||''} 的${line.action}：${line.questions.join('；')}`);}}>核对此款</Button><Button variant="ghost" disabled={!!busy||line.status==='completed'} onClick={()=>setLineReviews(before=>before.map(item=>item.index===line.index?{...item,status:'skipped'}:item))}>跳过此款</Button></div></article>)}</section>}
        <section className="tc-workspace" aria-label="助手工作区">
          <div className="tc-input-head">
            {!shortcuts&&<span className="tc-section-index">01</span>}
            <h2>这次需要做什么</h2>
            <span className="tc-local-tag"><ShieldCheck size={14}/>{shortcuts?'每次修改都需确认':'人工确认'}</span>
          </div>

          {receiptResult&&<section className="assistant-receipt-result" aria-label="本次收货结果"><div className="assistant-receipt-result-title"><CheckCircle2 size={24}/><div><h2>本次收货已完成</h2><p>{receiptResult.message}</p></div></div><ReceiptDetails receipt={receiptResult.receipt} preview completed/><div className="assistant-receipt-ids"><h3>本次新增桶号</h3>{receiptResult.ids.length?<ul>{receiptResult.ids.map(id=><li key={id}>{id}</li>)}</ul>:<p>未返回新增桶号，请核对订单与库存实际记录。</p>}</div><p className="assistant-receipt-note">本次实收已入库，付款状态不变。</p></section>}
          {executionResult&&<section className="assistant-business-result" aria-label="本次操作结果" role="region">
            {!receiptResult&&<><div className="assistant-business-result-heading"><CheckCircle2 size={23}/><div><h2>本次操作已完成</h2><p>{executionResult.message}</p></div></div><ol className="assistant-business-results">{executionResult.actions.map((action,index)=><li key={action.id}><div className="assistant-action-heading"><span>{index+1}</span><h3>{action.summary}</h3></div><p>{action.message}</p>{action.beerName&&<p>酒款：{action.beerName}</p>}{action.tap!==undefined&&<p>酒头：{action.tap} 号{action.kegId?` · ${action.kegId}`:''}</p>}{action.kegId&&action.tap===undefined&&<p>酒桶：{action.kegId}</p>}{!!action.ids?.length&&<div className="assistant-receipt-ids"><h3>本次新增桶号</h3><ul>{action.ids.map(id=><li key={id}>{id}</li>)}</ul></div>}{action.target!==undefined?<div className="assistant-action-change"><AssistantResult value={action.target}/></div>:(action.before!==undefined||action.after!==undefined)&&<div className="assistant-action-change"><AssistantResult value={{...(action.before!==undefined?{before:action.before}:{}),...(action.after!==undefined?{after:action.after}:{})}}/></div>}</li>)}</ol></>}
            {!!executionResult.navigations.length&&<nav className="assistant-result-navigation" aria-label="查看本次操作相关页面">{executionResult.navigations.map(link=><a key={link.href} href={link.href}>{link.label.startsWith('查看')?link.label:`查看${link.label}`}<ArrowRight size={15}/></a>)}</nav>}
            <p className="assistant-receipt-note">已保存，可打开相关页面核对。</p>
          </section>}
          {!conversation?.receipt&&conversation&&<section className="tc-questions" aria-label="当前需求草稿"><CircleHelp size={20}/><div className="min-w-0 break-words"><h3>当前需求草稿</h3><p>{conversation.summary}</p>{conversation.questions.length>0&&<ul>{conversation.questions.map((question,index)=><li key={index}>{question}</li>)}</ul>}{!!conversation.choices?.length&&<div className="tc-media-actions" aria-label="补充候选">{conversation.choices.map((choice,index)=><Button key={index} type="button" variant="outline" className="h-auto whitespace-normal break-words text-left" disabled={!!busy||voiceActive||executionUnknown.current} onClick={()=>choice.id?continueReceipt(choice):edit(choice.text)}>{choice.label}</Button>)}</div>}<Button type="button" variant="outline" disabled={!!busy||voiceActive||executionUnknown.current} onClick={()=>focusForm('demand')}>补充所需信息<ArrowRight size={15}/></Button></div></section>}
          <div className={shortcuts?"voice-input-layout":undefined}>
          <details ref={mobileInputRef} className="assistant-mobile-disclosure assistant-mobile-input" data-collapsible={hasReceiptCard} open={!mobileCompact||!hasReceiptCard||mobileInputOpen||voiceActive||busy==='transcribe'}>
            <summary aria-disabled={voiceActive||busy==='transcribe'} onClick={event=>{event.preventDefault();if(mobileCompact&&hasReceiptCard&&!voiceActive&&busy!=='transcribe')setMobileInputOpen(value=>!value);}}>修改识别文字／重新说话<span>{voiceActive||busy==='transcribe'?'语音处理中，保持展开':text.trim()?'已保留识别文字与当前任务':'补充当前任务'}</span></summary>
          {feishuImage&&<section className="info-box" aria-label="待识别审批图片"><h3>从审批附件带入的图片</h3><p>点击后将此附件发送给已启用的图片模型。来源只作录入参考；保存订购不会自动关联审批。</p><p><a href={`/api/procurement/imports/feishu/${encodeURIComponent(feishuImage.sourceId)}/files/${encodeURIComponent(feishuImage.fileId)}?version=${encodeURIComponent(feishuImage.versionId)}`} target="_blank" rel="noopener noreferrer">查看审批原图（新页）</a></p><Button type="button" disabled={!!busy||voiceActive||executionUnknown.current||!context.capabilities.image} onClick={()=>void recognizeFeishuImage()}>识别此审批图片</Button></section>}
          {!shortcuts&&purchaseEntry}
          {showModes&&<div className="tc-tabs" role="tablist" aria-label="助手输入方式">{([{id:'text',label:'文字输入',Icon:Keyboard},{id:'audio',label:'语音录入',Icon:Mic},{id:'image',label:'图片录入',Icon:ImagePlus}] as const).map(({id,label,Icon})=><button key={id} id={`assistant-tab-${id}`} type="button" role="tab" aria-selected={mode===id} aria-controls="assistant-input-panel" disabled={busy==='execute'||executionUnknown.current} onClick={()=>switchMode(id)}><Icon size={17}/>{label}</button>)}</div>}
          {mode==='text'&&!canPreview&&<p className="assistant-unavailable" role="status">{hasModelAccess?'文字理解暂未启用。':'当前账号仅可查看已授权的业务。'}{canLinkPurchase?'可在「订购单收货」中核对到货明细。':'可从门店导航进入相应页面。'}</p>}
          <div id="assistant-input-panel" role={showModes?'tabpanel':undefined} aria-labelledby={showModes?`assistant-tab-${mode}`:undefined}>
            {mode==='audio'&&<TapVoiceInput observationTaskId={observationTask.current} key={`assistant-audio-${mediaEpoch}`} purpose="说出要办理的操作，最长 60 秒。转写后可修改文字。" available={context.capabilities.audio} disabled={busy==='recognize'||busy==='execute'||executionUnknown.current} onTranscribe={(clip,signal)=>requestMedia('transcribe',clip.blob,signal,clip.durationMs)} onText={acceptVoiceText} onTextFallback={()=>switchMode('text')} onActiveChange={updateVoiceActive} onChange={value=>{setMediaDirty(value);if(value){if(!proposalRef.current?.posterPreparation)clearReview();setError('');}}}/>}
            <div hidden={mode!=='image'}><LocalImage key={`assistant-image-${mediaEpoch}`} general available={context.capabilities.image} busy={busy==='image'} disabled={busy==='recognize'||busy==='execute'||executionUnknown.current} onRecognize={file=>{void requestMedia('image',file).catch(()=>{});}} onChange={value=>{const pending=busyRef.current==='image';edit(text);setPurchaseDocument(null);if(value)setFeishuImage(null);setReviewSource(null);setMediaDirty(!!value);setImageDirty(!!value);if(pending&&!value)setNotice('已取消识别。已发送的图片请求无法撤回，未执行操作。');}}/></div>
            {mode==='image'&&documentReview}
            {(mode!=='image'||!purchaseDocument)&&(mode!=='text'||canPreview||!!text||!!conversation||!!proposal)&&<form className={`tc-text-form tc-text-form-${mode}`} onSubmit={event=>{event.preventDefault();void request('recognize');}}>
              <label htmlFor="assistant-demand">{conversation?'补充信息':mode==='image'?'图片识别结果':mode==='audio'?'转写内容':'操作需求'}<textarea id="assistant-demand" value={text} maxLength={2000} disabled={busy==='execute'||voiceActive||busy==='image'||executionUnknown.current} aria-describedby={reviewSource==='image'?'assistant-image-source':undefined} placeholder={conversation?'补充上方所需的信息':mode==='audio'?'录音结束后可在这里修改文字':mode==='image'?'识别后可在这里修改文字':can(context.me,'tap.temporary')?'例如，8号酒头临时下枪，原因：清洗管路':can(context.me,'tap.mount')?'例如，将 K-000001 上枪':can(context.me,'purchase.view')?'例如，列出本单各款待办':'输入要查询或办理的内容'} onChange={event=>edit(event.target.value)}/></label>
              {reviewSource==='image'&&<p id="assistant-image-source" className="tc-review-source"><ImagePlus size={14}/>请对照原图核对识别结果。</p>}
              <div className="tc-text-foot"><span id="assistant-preview-hint">{busy==='recognize'?'正在核对…':!context.capabilities.text&&localAllowed?'可输入上下枪指令。':reviewSource==='audio'?'修改文字后请更新预览。':conversation?'补充后请重新核对。':''}</span><span>{text.length} / 2000</span></div>
              <div className="tc-recognize-row"><Button type="submit" aria-describedby="assistant-preview-hint" disabled={!!busy||voiceActive||!text.trim()||!context.capabilities.text&&!localAllowed||executionUnknown.current}>{busy==='recognize'?<LoaderCircle className="tc-spin" size={16}/>:<ArrowRight size={16}/>}{mode==='audio'?'更新预览':'核对并预览'}</Button></div>
              {(conversation||text.trim()||proposal)&&<div className="tc-media-actions"><Button type="button" variant="outline" disabled={busy==='execute'||executionUnknown.current} onClick={startNew}>开始新需求</Button></div>}
            </form>}
          </div>
          </details>
          {!reviewFirst&&workbenchTools}
          </div>
          {!purchaseDocument&&showOrders&&<AssistantOrderControls orders={context.orderGroups??context.orders??[]} workOrders={context.workOrders??[]} selectedPurchaseId={selectedPurchaseId} focusedOrderId={focusedOrderId} drafts={lineDrafts} requestText={proposal?.receiptReview?.source==='direct'||conversation?.receipt?.source==='direct'?'':text} suggestedPurchaseId={proposal?.receiptReview?.source==='direct'||conversation?.receipt?.source==='direct'?null:proposal?.lifecycle?.purchaseId??proposal?.receiptReview?.purchaseId??conversation?.receipt?.purchaseId} busy={!!busy||voiceActive||preparingPosterFile} onSelect={id=>{selectPurchase(id);setFocusedOrderId((context.orderGroups??context.orders??[]).find(order=>order.lines.some(line=>line.purchaseId===id))?.id??null);focusForm('demand');}} onSkip={skipLine} onTask={startNew} onContinue={()=>focusForm(conversation?.receipt||receiptPreview?'receipt':'demand')} onAcceptOrder={(order,id)=>{const currentText=text,currentSource=reviewSource,receiptId=proposal?.receiptReview?.purchaseId??conversation?.receipt?.purchaseId;if(id&&receiptId===id){setSelectedPurchaseId(id);}else{selectPurchase(id??null);setText(currentText);setReviewSource(currentSource);}setFocusedOrderId(order.id);setNotice('已选择订购单 '+order.number+'，需求文字保留；请继续核对后确认。');}} onOrder={order=>{const currentText=text,currentSource=reviewSource;selectPurchase(null);setFocusedOrderId(order.id);setText(assistantOrderTaskText(currentText,order));setReviewSource(currentSource);setNotice('已打开订购单 '+order.number+'，请在当前输入中继续办理。');focusForm('demand');}}/>}
          {!conversation&&questions.length>0&&<div className="tc-questions" role="status"><CircleHelp size={20}/><div><h3>{purchaseDocument?'请补充订购明细':'还需要确认这些信息'}</h3><ul>{questions.map((item,index)=><li key={index}>{item}</li>)}</ul><p>{purchaseDocument?'请在对应明细内修改，再核对。':'补充信息后重新预览。'}</p>{!purchaseDocument&&<Button type="button" variant="outline" disabled={!!busy||voiceActive||executionUnknown.current} onClick={()=>focusForm('demand')}>补充信息<ArrowRight size={15}/></Button>}</div></div>}
          {query!==undefined&&<section className="assistant-query" aria-label="查询结果"><div className="assistant-result-heading"><span className="tc-section-index">02</span><div><h2>查询结果</h2><p>{resultSummary||'只读查询，没有修改业务数据。'}</p></div></div><AssistantResult value={query}/></section>}
          {navigation&&<section className="assistant-navigation" aria-label="页面建议"><div className="assistant-result-heading"><span className="tc-section-index">02</span><div><h2>前往对应页面</h2><p>此操作需要在原页面核对，由你点击进入。</p></div></div><a className="assistant-navigation-link" href={navigation.href}>{navigation.label}<ArrowRight size={16}/></a></section>}
          {reviewNeedsPreview&&proposal&&!executionUnknown.current&&<div className="tc-questions" role="status"><CircleHelp size={20}/><div><h3>修改仍待重新预览</h3><p>修改已保留，请重新预览后确认；也可切换其他任务。</p><Button variant="outline" disabled={!!busy||voiceActive} onClick={retryReview}>重试本次预览</Button></div></div>}
          {proposal?.posterPreparation&&<AssistantPosterReview preparation={proposal.posterPreparation} token={proposal.token} busy={!!busy||!!text.trim()} unknown={executionUnknown.current} requiresPreview={reviewNeedsPreview} onPreparingFile={setPreparingPosterFile} onPatch={patch=>void request('poster_patch',undefined,undefined,undefined,patch)} onExecute={confirmation=>void request('execute',undefined,undefined,confirmation)}/>}
          {(conversation?.receipt||receiptPreview)&&<section className="assistant-receipt-flow" aria-label="收货核对卡">
            <div className="assistant-receipt-heading"><span className="tc-section-index"><Check size={17}/></span><div><h3>核对本次收货</h3><p>请按到店实物核对酒款、桶数和容量。</p></div></div>
            <ReceiptDetails receipt={receiptPreview??conversation!.receipt!} preview={!!receiptPreview}/>
            {conversation?.receipt&&<>
              {!!conversation.questions.length&&!receiptPreview&&<ul className="assistant-receipt-questions">{conversation.questions.map((question,index)=><li key={index}>{question}</li>)}</ul>}
              {!!conversation.choices?.length&&<div className="assistant-receipt-choices" aria-label="补充候选">{conversation.choices.map((choice,index)=><Button key={choice.id||index} type="button" variant="outline" disabled={!!busy||voiceActive||executionUnknown.current} onClick={()=>choice.id?continueReceipt(choice):edit(choice.text)}>{choice.label}<ArrowRight size={16}/></Button>)}</div>}
              <form aria-label="收货办理" onSubmit={event=>{event.preventDefault();continueReceipt();}}>
                <div className="assistant-receipt-fields"><label htmlFor="assistant-receipt-count">实际到店桶数<Input id="assistant-receipt-count" type="number" inputMode="numeric" min={1} max={conversation.receipt.remainingCount??100} value={receiptCount} disabled={busy==='execute'||voiceActive||executionUnknown.current} placeholder="填写本次实收，不沿用订购数量" onChange={event=>updateReceiptField('count',event.target.value)}/></label>
                <label htmlFor="assistant-receipt-liters">每桶容量（升）<Input id="assistant-receipt-liters" type="number" inputMode="decimal" min="0.01" max="1000" step="any" value={receiptLiters} disabled={busy==='execute'||voiceActive||executionUnknown.current} placeholder="请按实际规格填写" onChange={event=>updateReceiptField('liters',event.target.value)}/></label></div>
                <p className="assistant-receipt-note">{conversation.receipt.source==='purchase'?'本次收货不改变订购数量或付款状态。':''}修改桶数或容量后会重新预览。</p>
                {receiptValues.invalid&&<p className="assistant-receipt-field-error" role="alert">请核对实收桶数及容量；本次实收不能超过订单未收数量。</p>}
                {error&&!executionUnknown.current&&<Button type="submit" variant="outline" disabled={!!busy||!receiptValues.complete}>重新生成收货预览</Button>}
                {!receiptPreview&&!executionUnknown.current&&<Button type="button" variant="outline" disabled={!!busy||voiceActive||receiptValues.invalid} onClick={()=>continueReceipt(undefined,true)}>重新核对草稿</Button>}
                {!receiptConversationUsable(conversation)&&<p className="assistant-receipt-note" role="status">原对话凭据已失效，来源、酒款、桶数与容量仍保留。重新核对会读取最新业务状态；其他未显示的日期和备注可能需要再次补充。</p>}
              </form>
              {conversation.receipt.source==='purchase'&&['inventory.view','inventory.receive','beer.view'].every(permission=>can(context.me,permission as Permission))&&<div className="assistant-receipt-source-switch"><Button type="button" variant="outline" disabled={!!busy||voiceActive||executionUnknown.current||!context.capabilities.text} onClick={switchToDirectReceipt}>切换为直接入库</Button><p className="assistant-receipt-note">将开始新的直接入库核对，保留卡内本次实收与已知容量，解除采购关联；订购数量不会作为实收。</p></div>}
              <details className="assistant-receipt-corrections"><summary>更改酒款或订购单</summary><label htmlFor="assistant-receipt-correction">填写需要修正的酒款或订购单号<textarea id="assistant-receipt-correction" value={text} maxLength={2000} disabled={busy==='execute'||voiceActive||executionUnknown.current} onChange={event=>edit(event.target.value)} placeholder="例如：更正酒厂和酒款；或改收订购单 P-…。改为直接入库请用上方切换按钮。"/></label><Button type="button" variant="outline" disabled={!!busy||voiceActive||!text.trim()||!context.capabilities.text&&!localAllowed||executionUnknown.current} onClick={()=>void request('recognize')}>更新核对卡</Button></details>
            </>}
            {receiptFeedback&&<p className="assistant-receipt-progress" role="status" aria-label="收货进度">{busy==='recognize'&&<LoaderCircle size={16} className="tc-spin"/>}{receiptFeedback}</p>}
            {receiptPreview?proposalReview:<p className="assistant-receipt-progress" role="status">{busy==='recognize'?'正在核对最新内容，尚未入库。':'补齐当前缺项后，将在此处显示最终收货按钮。'}</p>}
          </section>}
          {!receiptPreview&&proposalReview}
          {reviewFirst&&workbenchTools}
        </section>
        {hasModelAccess&&availableTools.length>0&&<details className="assistant-coverage"><summary>可办理的操作</summary><ul>{availableTools.map(tool=><li key={tool.function.name}>{tool.function.description}</li>)}</ul></details>}
      </>}

    </Content>
  </div>;
}
