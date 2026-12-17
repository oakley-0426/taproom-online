"use client";
import {BEER_BOARDS,beerBoard,type BeerBoardId} from '@/lib/beer-board';
import SuccessionBeerSummary,{useSuccessionSummary} from './use-succession-summary';
import {can,allPermissions,type Permission} from '@/lib/permissions';
import {publishStoreRefresh,subscribeStoreRefresh} from '@/lib/store-refresh';
import CatalogLifecycleContext from './catalog-lifecycle-context';
import type {CatalogLifecycleSource,CatalogResearchDecision} from '@/lib/catalog-lifecycle';
import {catalogPageImages} from '@/lib/catalog-source-policy';
import {catalogImageCandidates,imageConfirmationChoice} from '@/lib/catalog-image-confirmation';
import './catalog.css';
import {useCatalogDrafts} from './use-catalog-drafts';
import {decodeCatalogDraft,draftFieldLabel,editCatalogRow,applyCatalogNameEvidence,restoreSavedCatalogResearch,mergeCatalogDrafts,resolveDraftConflict,type EditableCatalogRow} from '@/lib/catalog-drafts';
import CatalogMaterialPanel,{type MaterialApply} from './catalog-material-panel';
import CatalogFilesPanel from './catalog-files-panel';
import CatalogResearchReview from './catalog-research-review';
import CatalogSearchServiceStatus from './catalog-search-service-status';
import {catalogSearchState} from '@/lib/catalog-search-state';
import type {NameEvidence} from '@/lib/catalog-identity';
import type {SearchOutcome} from '@/lib/catalog-search';
import type {AdoptionSelection} from '@/lib/catalog-adoption';
import CatalogImageCell from './catalog-image-cell';
import CatalogMediaCandidates from './catalog-media-candidates';
import CatalogImageViewer,{type CatalogPreviewImage} from './catalog-image-viewer';
import CatalogDropdown from './catalog-dropdown';
import useCatalogAutoSearch from './use-catalog-auto-search';
import {textConfirmationChoice} from '@/lib/catalog-confirmation';
import {clearDraftResearch,focusedDraftSearchAttempt,mergeDraftResearch} from '@/lib/catalog-search-draft';
import {readSearchResponse} from '@/lib/catalog-search-stream';
import CatalogRowEditor,{classificationChoices,classificationPatch} from './catalog-row-editor';
import {Dialog,DialogContent,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {classificationAdoption,classificationValue,origins,type ClassificationKind,type ClassificationOption} from '@/lib/catalog-classifications';
import {matchesCatalogFilters,type ColumnFilters,type ColumnFilter} from '@/lib/catalog-filter';
import {catalogLabelFields,type CatalogOptions} from '@/lib/catalog-options';
import {referenceOptionPatch} from '@/lib/catalog-reference-options';
import {useEffect,useState,useRef,type CSSProperties,type PointerEvent} from 'react';
import {Search,Plus,Download,RefreshCw,Filter,X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {statusNames,type Keg,type Store} from '@/lib/domain';
import {isPhysicalStock} from '@/lib/inventory-display';
import {beerAbvIssue,beerIbuIssue} from '@/lib/beer-information';
import {catalogDisplayFields as fields,catalogMainIndices,catalogInventoryIndices,catalogAllDisplayIndices,catalogDisplayValue,catalogDisplayValues,catalogExportRows,catalogTasteTags} from '@/lib/catalog-display';
import {catalogFields as legacyFields,catalogValues,operationalFields,linkCatalogPurchasePrice,catalogPurchasePriceState,type CatalogRow,type Cup} from '@/lib/catalog';
const groups=[{name:'全部字段',indices:catalogAllDisplayIndices},{name:'酒款资料',indices:[0,1,2,3,4,5,6,7,8,30,31,32,33,34,38]},{name:'订购与物流',indices:[0,9,14,15,18,27]},{name:'销售与展示',indices:[0,10,11,12,13,17,19,20,26]},{name:'到货与库存',indices:[0,18,21,22,28,29,...catalogInventoryIndices]}];
type Editable=EditableCatalogRow;
function CatalogKegs({kegs,onOpen}:{kegs:Keg[];onOpen:(id:string)=>void}) {
 const current=kegs.filter(isPhysicalStock),history=kegs.filter(k=>!isPhysicalStock(k));
 const item=(k:Keg)=><Button type="button" variant="outline" key={k.id} onClick={()=>onOpen(k.id)}>
  {k.id} · {statusNames[k.status]} · {k.liters} L · {k.expires?'到期 '+k.expires:'未填效期'}
 </Button>;
 return <>
  <p>在店实物 {current.length} 桶</p>{current.map(item)}
  {history.length>0&&<details><summary>已离库历史 {history.length} 桶</summary>{history.map(item)}</details>}
 </>;
}
type Supplier={id:string;name:string;status:string};
const longFields=[2,26,27];
const columnClass=(i:number)=>i===0?'catalog-name':longFields.includes(i)?'catalog-long':i===1||[3,11,12,15,25,28,29].includes(i)?'catalog-number':[5,6,7,8,9,14].includes(i)?'catalog-wide':'';
const columnWidth=(i:number)=>i===0?240:i===2?380:longFields.includes(i)?300:[1,3,11,12,15,25,28,29].includes(i)?110:[5,6,7,8,9,14].includes(i)?200:160;
const letter=(i:number)=>i<26?String.fromCharCode(65+i):`A${String.fromCharCode(65+i-26)}`;
export default function CatalogPanel({s,admin,userId,onReload,onBusiness,permissions,focusedBeerId,onActivityChange,preparationDraft,preparationRestoreKey,onPreparationDraftChange}:{permissions?:Permission[];s:Store;admin:boolean;userId:string;onReload:()=>Promise<void>;onBusiness:(type:string,p?:any)=>void;focusedBeerId?:string;onActivityChange?:(state:{busy:boolean;dirty:boolean})=>void;preparationDraft?:string;preparationRestoreKey?:string|number;onPreparationDraftChange?:(json:string)=>void}){
 const allowed=(p:Permission)=>can({permissions:permissions||(admin?allPermissions:[])},p);const searchAllowed=allowed('search.web')&&allowed('model.call')&&allowed('files.read');
 const succession=useSuccessionSummary(userId,allowed('inventory.view')&&allowed('beer.view'));
 const [catalogReady,setCatalogReady]=useState(false),[reading,setReading]=useState(false),[lastReadAt,setLastReadAt]=useState(''),[readError,setReadError]=useState(''),[lifecycleSources,setLifecycleSources]=useState<CatalogLifecycleSource[]>([]),[matchDecisions,setMatchDecisions]=useState<CatalogResearchDecision[]>([]);
 const serverSnapshot=useRef<{rows:CatalogRow[];revision:number}>({rows:[],revision:0}),loadSequence=useRef(0),revisionFloor=useRef(0),context=useRef({active:true,userId});context.current.userId=userId;
 useEffect(()=>{
  if(!catalogReady||focusedBeerId!==undefined)return;
  const id=new URLSearchParams(window.location.search).get('catalogRow');
  if(!id)return;
  const element=document.getElementById('catalog-row-'+id);
  if(element){element.focus({preventScroll:true});element.scrollIntoView({block:'center',inline:'nearest'});}
 },[catalogReady,focusedBeerId]);
 const masterHeading=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  if(focusedBeerId&&catalogReady&&window.location.hash==='#beer-master'){
   masterHeading.current?.focus({preventScroll:true});
   masterHeading.current?.scrollIntoView({block:'start'});
  }
 },[focusedBeerId,catalogReady]);
 const activeContext=()=>context.current.active&&context.current.userId===userId;
 function recordRevision(value:number){if(!Number.isInteger(value)||value<0)throw Error('工作表版本格式错误');revisionFloor.current=Math.max(revisionFloor.current,value);setRevision(revisionFloor.current);}
 const [rows,setRows]=useState<Editable[]>([]),[query,setQuery]=useState(''),[group,setGroup]=useState(0),[revision,setRevision]=useState(0),[suppliers,setSuppliers]=useState<Supplier[]>([]),[cups,setCups]=useState<Cup[]>([]),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[editor,setEditor]=useState<string|null>(null),[business,setBusiness]=useState<Editable|null>(null);
 const [filters,setFilters]=useState<ColumnFilters>({}),[filterField,setFilterField]=useState<number|null>(null);
 const setFilter=(field:number,filter:ColumnFilter)=>setFilters(old=>{const next={...old};if(filter.mode==="contains"&&!filter.value.trim())delete next[field];else next[field]=filter;return next;});
 const clearFilter=(field:number)=>setFilters(old=>{const next={...old};delete next[field];return next;});
 const [options,setOptions]=useState<CatalogOptions>({}),[newOption,setNewOption]=useState<{rowId:string;field?:number;kind?:ClassificationKind}|null>(null),[optionText,setOptionText]=useState('');
 const [classifications,setClassifications]=useState<ClassificationOption[]>([]),[optionError,setOptionError]=useState(''),[rowError,setRowError]=useState<{id:string;message:string}|null>(null);
 const [filesOpen,setFilesOpen]=useState(false);
 const [deleting,setDeleting]=useState<Editable|null>(null);
 const deletePending=useRef<{body:string;key:string}|null>(null);
 const [previewImage,setPreviewImage]=useState<CatalogPreviewImage|null>(null);
 const [exporting,setExporting]=useState(false),exportRunning=useRef(false);
 const focusedSearch=useRef<AbortController|null>(null),focusedSearchPending=useRef<{rowId:string;body:string;key:string}|null>(null),focusedContext=useRef(focusedBeerId);focusedContext.current=focusedBeerId;
 const [conflictRow,setConflictRow]=useState<string|null>(null),[draftChoice,setDraftChoice]=useState(0);
 const focused=focusedBeerId!==undefined,scopedRows=focused?rows.filter(row=>row.beerId===focusedBeerId):rows;
 const mediaRows=scopedRows.filter(row=>catalogImageCandidates(row).length);
 const drafts=useCatalogDrafts(userId,admin,catalogReady,rows,revision),draftCandidates=focused?drafts.candidates.filter(candidate=>candidate.draft.rows.some(row=>row.beerId===focusedBeerId)):drafts.candidates,draftPending=draftCandidates.length>0;
 const activityCallback=useRef(onActivityChange),preparationCallback=useRef(onPreparationDraftChange),restoredPreparation=useRef(''),emittedPreparation=useRef(''),preparationRestorePending=useRef(false),preparationRestoreFailed=useRef('');activityCallback.current=onActivityChange;preparationCallback.current=onPreparationDraftChange;
 const preparationEpoch=useRef({identity:JSON.stringify([userId,focusedBeerId]),value:preparationRestoreKey}),explicitRestoreFailed=useRef('');
 const editingBlocked=busy||!drafts.ready||draftPending;
 const blockedRow=(row:Editable)=>editingBlocked||!!row.serverMissing||!!row.draftConflicts?.length;
 const [materialOpen,setMaterialOpen]=useState(false);
 const [widths,setWidths]=useState<Record<number,number>>({}),[rowHeight,setRowHeight]=useState(112),[rowHeights,setRowHeights]=useState<Record<string,number>>({}),[layoutReady,setLayoutReady]=useState(false);
 const width=(i:number)=>widths[i]??columnWidth(i);
 useEffect(()=>{try{const saved=JSON.parse(localStorage.getItem('taproom:catalog-layout:v1')||'null');if(saved&&typeof saved==='object'){if(Number.isFinite(saved.rowHeight))setRowHeight(Math.max(64,Math.min(300,saved.rowHeight)));const safe:Record<number,number>={};for(const [key,value] of Object.entries(saved.widths||{})){const i=Number(key);if(Number.isInteger(i)&&i>=0&&i<fields.length&&typeof value==='number'&&Number.isFinite(value))safe[i]=Math.max(80,Math.min(900,value));}setWidths(safe);const heights:Record<string,number>={};for(const [id,value] of Object.entries(saved.rowHeights||{})){if(typeof value==='number'&&Number.isFinite(value))heights[id]=Math.max(64,Math.min(600,value));}setRowHeights(heights);}}catch{}setLayoutReady(true);},[]);
 useEffect(()=>{if(layoutReady)try{localStorage.setItem('taproom:catalog-layout:v1',JSON.stringify({widths,rowHeight,rowHeights}));}catch{}},[widths,rowHeight,rowHeights,layoutReady]);
 function resizeColumn(event:PointerEvent<HTMLButtonElement>,i:number){event.preventDefault();const handle=event.currentTarget,startX=event.clientX,startWidth=width(i);handle.setPointerCapture(event.pointerId);const move=(e:globalThis.PointerEvent)=>setWidths(old=>({...old,[i]:Math.max(80,Math.min(900,startWidth+e.clientX-startX))}));const stop=()=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',stop);handle.removeEventListener('pointercancel',stop);handle.removeEventListener('lostpointercapture',stop);};handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',stop);handle.addEventListener('pointercancel',stop);handle.addEventListener('lostpointercapture',stop);}

 function resizeRow(event:PointerEvent<HTMLButtonElement>,id:string){
  event.preventDefault();const handle=event.currentTarget,startY=event.clientY,startHeight=rowHeights[id]??rowHeight;
  handle.setPointerCapture(event.pointerId);
  const move=(e:globalThis.PointerEvent)=>setRowHeights(old=>({...old,[id]:Math.max(64,Math.min(600,startHeight+e.clientY-startY))}));
  const stop=()=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',stop);handle.removeEventListener('pointercancel',stop);handle.removeEventListener('lostpointercapture',stop);};
  handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',stop);handle.addEventListener('pointercancel',stop);handle.addEventListener('lostpointercapture',stop);
 }
 function resetRowHeight(id:string){setRowHeights(old=>{const next={...old};delete next[id];return next;});}

 function applyMaterial(patch:MaterialApply){setRows(previous=>{const old=previous.find(r=>r.id===patch.target);const row:Editable=old?editCatalogRow(old,{values:[...old.values]}):{id:crypto.randomUUID(),version:0,values:Array(30).fill(''),fresh:true,draftBase:null,origin:'未知',style:'待分类'};for(const i of patch.fields){if(i>=30){if(i===30)row.brewery=patch.record.brewery||'';if(i===31)row.breweryEnglishName=patch.record.breweryEnglishName||'';if(i===32)Object.assign(row,classificationAdoption('style',patch.record.style||'',classifications));if(i===33)row.tags=[...(patch.record.tags||[])];if(i===34)row.ibu=patch.record.ibu??'';if(i===38&&patch.record.board!==undefined)row.board=patch.record.board;continue;}if(i===4&&(row.beerId||row.createBeer)){const tag=classificationAdoption('origin',patch.record.values[i],classifications);Object.assign(row,tag);row.values[i]=tag.origin||'未知';continue;}row.values[i]=patch.record.values[i];if(i===4)row.origin=row.values[i];}const priceFields=patch.fields.filter(index=>index===15||index===25);if(priceFields.length===1)row.values=linkCatalogPurchasePrice(row.values,priceFields[0],row.values[priceFields[0]]);if(patch.quantity&&patch.record.quantity!==undefined)row.quantity=patch.record.quantity;row.values[27]=[row.values[27],`资料来源：${patch.source}`,patch.record.warnings.length?'待核对：'+patch.record.warnings.join('；'):''].filter(Boolean).join('\n').slice(0,4000);row.dirty=true;return old?previous.map(r=>r.id===old.id?row:r):[...previous,row];});setNotice('材料已补充到草稿，请核对后保存本行。');}
 const searchScope=JSON.stringify([userId,permissions||(admin?allPermissions:[])]);
 function addResearchOptions(items:ClassificationOption[]){setClassifications(old=>[...old,...items.filter(item=>!old.some(option=>option.kind===item.kind&&option.name===item.name))]);}
 const draftSearch=useCatalogAutoSearch(scopedRows,setRows,!admin||!searchAllowed||!catalogReady||editingBlocked,searchScope,addResearchOptions);
 const searchBusyRef=useRef(false);searchBusyRef.current=draftSearch.running||!!focusedSearch.current;
 useEffect(()=>()=>{focusedSearch.current?.abort();},[]);
 useEffect(()=>{if(focusedSearch.current)focusedSearch.current.abort();focusedSearchPending.current=null;if(focused){setEditor(null);setBusiness(null);setDeleting(null);setNewOption(null);setPreviewImage(null);}},[focusedBeerId,userId,searchScope]);
 const pending=useRef<{body:string;key:string}|null>(null),dirtyRef=useRef(false);dirtyRef.current=rows.some(r=>r.dirty);
 function mergeLatest(latest:CatalogRow[],local:Editable[]){return mergeCatalogDrafts(latest,local).map(row=>{
  const persisted=latest.find(saved=>saved.id===row.id);
  if(!row.dirty||row.beerId===persisted?.beerId)return row;
  const projected=catalogValues(row,s,[],[]);
  return {...row,values:row.values.map((value,i)=>operationalFields.includes(i)?projected[i]:value)};
 });}
 async function load(preserve=true){const sequence=++loadSequence.current;setReading(true);try{const r=await fetch('/api/catalog',{cache:'no-store'}),d=await r.json();if(!activeContext()||sequence!==loadSequence.current)return;if(!r.ok)throw Error(d.message);if(d.revision<revisionFloor.current)return;if(!Array.isArray(d.rows))throw Error('工作表资料格式错误');recordRevision(d.revision);const latest=d.rows.map((r:CatalogRow)=>({...r,linkedBeerId:r.beerId}));serverSnapshot.current={rows:latest,revision:d.revision};setRows(old=>preserve?mergeLatest(latest,old):latest);setSuppliers(d.suppliers);setCups(d.cups);setOptions(d.options||{});setClassifications(d.classifications||[]);setLifecycleSources(Array.isArray(d.lifecycleSources)?d.lifecycleSources:[]);setMatchDecisions(Array.isArray(d.matchDecisions)?d.matchDecisions:[]);setLastReadAt(typeof d.readAt==='string'?d.readAt:new Date().toISOString());setCatalogReady(true);setReadError('');return latest as CatalogRow[];}catch(e){if(activeContext()&&sequence===loadSequence.current)setReadError((e as Error).message);return undefined;}finally{if(activeContext()&&sequence===loadSequence.current)setReading(false);}}
 useEffect(()=>{context.current.active=true;void load();const t=setInterval(()=>{if(!document.hidden)void load();},12000);const unsubscribe=subscribeStoreRefresh(()=>{void load();});const focus=()=>{if(!document.hidden)void load();};window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus);const warn=(e:BeforeUnloadEvent)=>{if(preparationCallback.current)return;if(dirtyRef.current||searchBusyRef.current)e.preventDefault();};const navigate=(e:Event)=>{if(preparationCallback.current)return;if(searchBusyRef.current){e.preventDefault();return;}if(dirtyRef.current&&!window.confirm('未保存内容会保留为本机草稿，是否离开？'))e.preventDefault();};window.addEventListener('taproom:navigate',navigate);window.addEventListener('beforeunload',warn);return()=>{context.current.active=false;loadSequence.current++;clearInterval(t);unsubscribe();window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus);window.removeEventListener('taproom:navigate',navigate);window.removeEventListener('beforeunload',warn);};},[]);
 useEffect(()=>{void load();},[s]);
 const edit=(id:string,patch:Partial<Editable>)=>{setRowError(null);setRows(rs=>rs.map(r=>{
  if(r.id!==id)return r;
  const changed=patch.values?patch.values.flatMap((v,i)=>v!==r.values[i]?[i]:[]):[];
  const reset=changed.includes(0)&&!r.nameAdoptions||patch.beerId!==undefined&&(patch.beerId||'')!==(r.beerId||'');
  const base=reset?clearDraftResearch(r):r,searchFilled={...base.searchFilled};for(const i of changed)delete searchFilled[i];
  const values=patch.values?base.values.map((v,i)=>changed.includes(i)?patch.values![i]:v):base.values;
  return editCatalogRow(r,{...base,...patch,values,searchFilled,...(changed.includes(0)&&base.nameAdoptions?{searchDraftKey:undefined}:{}),...(patch.brewery!==undefined?{searchBrewery:undefined}:{}),autoSearch:patch.autoSearch??(base.nameAdoptions?false:base.autoSearch||!base.beerId&&(changed.includes(0)||!!base.fresh)),dirty:true});
 }));};
 const cell=(r:Editable,i:number,value:string)=>edit(r.id,{values:linkCatalogPurchasePrice(r.values,i,value),...(i===4?{origin:value,originLabel:''}:{})});
 function adoptName(row:Editable,choice:NameEvidence,acknowledged:boolean){if(!admin||blockedRow(row)||pending.current||adoptionPending.current)return;draftSearch.cancelSearch(row.id);focusedSearch.current?.abort();setRowError(null);setRows(previous=>previous.map(current=>current.id===row.id?applyCatalogNameEvidence(current,choice,acknowledged)||current:current));setNotice('已替换对应名称编辑字段，其他输入保留；采用来源和后续纠正会随本行保存。');}
 function loadSavedResearch(row:Editable,outcome:SearchOutcome,draftId:string){
  if(!admin||!allowed('files.read')||blockedRow(row)||pending.current||adoptionPending.current)return;
  draftSearch.cancelSearch(row.id);focusedSearch.current?.abort();setRowError(null);
  setRows(previous=>previous.map(current=>current.id===row.id&&current.beerId===row.beerId&&current.version===row.version?restoreSavedCatalogResearch(current,outcome,draftId)||current:current));
  setNotice('已读取保存的搜索结果，原有输入保留。逐项核对名称来源后保存本行；没有发起新的联网检索。');
 }
 function beginCollect(excludeId?:string){
  if(focused)return;const unfinished=rows.find(row=>row.dirty&&row.id!==excludeId);
  if(unfinished){setEditor(unfinished.id);setNotice('先完成这一款，再继续收集下一款。');return;}
  const id=crypto.randomUUID();setRows(old=>[...old,{id,version:0,values:Array(30).fill(''),fresh:true,draftBase:null,dirty:true,autoSearch:true,createBeer:true,origin:'未知',style:'待分类'}]);setEditor(id);setNotice('');
 }
 function beginFocusedCollect(){
  if(!focused||!admin||!allowed('beer.edit')||editingBlocked||scopedRows.length)return;
  const beer=s.beers.find(beer=>beer.id===focusedBeerId);if(!beer){setError('本款酒已不存在，请重新载入后核对。');return;}
  // Reuse the API's reserved virtual-row identity, so this can never create or
  // rebind a master beer, even if another page saves the same row first.
  const id='beer:'+beer.id,row:Editable={id,version:0,beerId:beer.id,linkedBeerId:beer.id,values:catalogValues({id,version:0,beerId:beer.id,values:Array(30).fill('')},s,suppliers.map(supplier=>({_id:supplier.id,name:supplier.name})),cups),brewery:beer.brewery,breweryEnglishName:beer.breweryEnglishName||'',tags:[...beer.tags],ibu:beer.ibu??'',board:beerBoard(beer,s)||'',style:beer.style,origin:beer.origin,styleLabel:beer.styleLabel||'',originLabel:beer.originLabel||'',cupId:cups.find(cup=>cup.name===beer.catalog?.['10'])?.id||'',fresh:true,draftBase:null,dirty:true,createBeer:false,autoSearch:false,status:'已关联酒款'};
  setRows(old=>old.some(saved=>saved.beerId===beer.id)?old:[...old,row]);setEditor(id);setError('');setNotice('已开始收集本款资料，原酒款ID保持不变；尚未写入工作表，也未增加库存。');
 }
 async function deleteRow(row:Editable){
  if(row.fresh){setRows(old=>old.filter(r=>r.id!==row.id));if(editor===row.id)setEditor(null);setDeleting(null);setNotice('未保存的资料行已移除。');return;}
  setBusy(true);setError('');
  const body=JSON.stringify({action:'delete',id:row.id,version:row.version,revision});
  if(deletePending.current?.body!==body)deletePending.current={body,key:crypto.randomUUID()};
  try{const response=await fetch('/api/catalog',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':deletePending.current.key},body}),data=await response.json();if(!activeContext())return;if(!response.ok){if(response.status<500&&!data.outcomeUnknown)deletePending.current=null;throw Error(data.message);}deletePending.current=null;publishStoreRefresh({scope:'catalog',beerId:row.beerId,revision:data.revision});loadSequence.current++;recordRevision(data.revision);setRows(old=>old.filter(r=>r.id!==row.id));if(editor===row.id)setEditor(null);setDeleting(null);const refreshed=await load();if(!activeContext())return;let storeRefreshed=true;try{await onReload();}catch{storeRefreshed=false;}if(!activeContext())return;setNotice('本行资料已删除，酒款主档和实物库存保留。'+(!refreshed||!storeRefreshed?'相关视图待刷新，请重新读取。':''));}catch(error){if(!activeContext())return;setError(error instanceof Error?error.message:'删除失败，请重试');}finally{if(activeContext())setBusy(false);}
 }
 async function save(row:Editable,next=false){if(blockedRow(row))return;const searchState=draftSearch.stateFor(row);if(searchState?.phase==='waiting'||searchState?.phase==='searching'){setRowError({id:row.id,message:'正在按酒名搜集资料，完成后即可核对并保存。'});return;}const issue=!row.values[0].trim()?'请填写酒名。':row.status==='choosing-existing'&&!row.beerId?'请选择已有酒款，或切换到新建酒款。':(row.beerId||row.createBeer)&&!row.brewery?.trim()?'请选择酒厂，列表中没有时可点击新增。':beerAbvIssue(row.values[1],{required:!!row.beerId||!!row.createBeer})||beerIbuIssue(row.ibu);if(issue){setNotice('');setError('');setRowError({id:row.id,message:issue});return;}setRowError(null);setBusy(true);setError('');setNotice('');const body=JSON.stringify({id:row.id,version:row.version,revision,values:row.values,referenceLabels:row.referenceLabels||{},beerId:row.beerId||'',supplierId:row.supplierId||'',cupId:row.cupId||'',quantity:row.quantity??'',createBeer:!!row.createBeer,searchDraftKey:row.searchDraftKey,nameAdoptions:row.nameAdoptions,details:{...(row.board!==undefined?{board:row.board}:{}),brewery:row.brewery||'',breweryEnglishName:row.breweryEnglishName||'',style:row.style||'待分类',origin:row.origin||'未知',styleLabel:row.styleLabel||'',originLabel:row.originLabel||'',...(row.tags!==undefined?{tags:row.tags}:{}),...(row.ibu!==undefined?{ibu:row.ibu}:{})},reason:row.reason||''});if(pending.current?.body!==body)pending.current={body,key:crypto.randomUUID()};try{const r=await fetch('/api/catalog',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':pending.current.key},body});const d=await r.json();if(!activeContext())return;if(!r.ok){if(r.status<500&&!d.outcomeUnknown)pending.current=null;if(r.status===409)await load();throw Error(d.message);}pending.current=null;if(!next)setEditor(null);publishStoreRefresh({scope:'catalog',beerId:d.beerId||row.beerId,revision:d.revision});loadSequence.current++;recordRevision(d.revision);setRows(rs=>rs.map(x=>x.id===row.id?{...x,version:Math.max(x.version,d.version),beerId:d.beerId,dirty:false,fresh:false,draftBase:undefined,draftConflicts:undefined,serverMissing:false,autoSearch:false,nameAdoptions:undefined}:x));const refreshed=await load();if(!activeContext())return;let storeRefreshed=true;try{await onReload();}catch{storeRefreshed=false;}if(!activeContext())return;setNotice(!refreshed||!storeRefreshed?'共享资料已保存，相关视图待刷新；请重新读取，勿重复新增。':row.createBeer?'共享酒款主档已新建，工作表已读取最新资料；尚未增加库存。':row.beerId?'共享酒款主档与本资料行已保存，工作表已重新读取。':'资料行已保存，可继续补充并关联酒款。');setRowError(null);if(next&&!focused)beginCollect(row.id);}catch(e){if(!activeContext())return;const message=(e as Error).message+'；输入已保留。';setError(message);setRowError({id:row.id,message});}finally{if(activeContext())setBusy(false);}}
 async function confirmField(row:Editable,key:string){
  if(blockedRow(row))return;
  const choice=key.startsWith('image:')?imageConfirmationChoice(row,key):textConfirmationChoice(row,key,!!row.beerId||!!row.createBeer);
  if(!choice||choice.blocked&&!choice.manualReview){setRowError({id:row.id,message:choice?.blocked||'请等待搜索完成'});return;}
  if((row.beerId||row.createBeer)&&!row.brewery?.trim()){setRowError({id:row.id,message:'请先填写酒厂，即可确认并建立酒款。'});return;}
  if(row.status==='choosing-existing'&&!row.beerId){setRowError({id:row.id,message:'请选择对应酒款。'});return;}
  const values=row.values.map((v,i)=>row.searchFilled?.[i]===v?'':v);values[choice.field]=choice.value;
  const abvIssue=beerAbvIssue(values[1],{required:!!row.beerId||!!row.createBeer});if(abvIssue){setRowError({id:row.id,message:abvIssue+'；请先填写或采用酒精度，再确认其他资料。候选与输入已保留。'});setEditor(row.id);return;}
  const origin=choice.field===4?choice.value:row.origin||'未知';if(row.beerId||row.createBeer)values[4]=origin;
  const body=JSON.stringify({id:row.id,version:row.version,revision,values,referenceLabels:row.referenceLabels||{},beerId:row.beerId||'',supplierId:row.supplierId||'',cupId:row.cupId||'',quantity:row.quantity??'',createBeer:!!row.createBeer,searchDraftKey:row.searchDraftKey,nameAdoptions:row.nameAdoptions,confirmResearchKey:key,details:{...(row.board!==undefined?{board:row.board}:{}),brewery:row.brewery||'',breweryEnglishName:row.breweryEnglishName||'',style:row.style||'待分类',origin,styleLabel:row.styleLabel||'',originLabel:choice.field===4?'':row.originLabel||''},reason:row.reason||'逐项人工确认搜索资料'});
  if(pending.current?.body!==body)pending.current={body,key:crypto.randomUUID()};
  setBusy(true);setError('');setRowError(null);
  try{
   const response=await fetch('/api/catalog',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':pending.current.key},body}),data=await response.json();if(!activeContext())return;if(!response.ok){if(response.status<500&&!data.outcomeUnknown)pending.current=null;throw Error(data.message);}
   pending.current=null;publishStoreRefresh({scope:'catalog',beerId:data.beerId||row.beerId,revision:data.revision});loadSequence.current++;recordRevision(data.revision);
   setRows(old=>old.map(r=>r.id===row.id?{...r,version:Math.max(r.version,data.version),beerId:data.beerId,dirty:false,fresh:false,draftBase:undefined,draftConflicts:undefined,serverMissing:false,autoSearch:false,nameAdoptions:undefined}:r));
   const refreshed=await load();if(!activeContext())return;let storeRefreshed=true;try{await onReload();}catch{storeRefreshed=false;}if(!activeContext())return;setNotice(`${fields[choice.field]}已确认并保存${data.beerId?'至共享酒款主档':'至资料行'}。${!refreshed||!storeRefreshed?'相关视图待刷新，请重新读取。':'工作表已读取最新资料。'}`);
  }catch(e){if(activeContext())setRowError({id:row.id,message:(e as Error).message+'；候选与输入已保留。'});}finally{if(activeContext())setBusy(false);}
 }
 const adoptionPending=useRef<{body:string;key:string}|null>(null);
 const unknownFrozen=!!(pending.current||deletePending.current||adoptionPending.current||focusedSearchPending.current)&&!busy,activityBusy=busy||draftSearch.running||unknownFrozen,activityDirty=scopedRows.some(row=>row.dirty)||draftPending;
 useEffect(()=>{activityCallback.current?.({busy:activityBusy,dirty:activityDirty});},[activityBusy,activityDirty]);
 useEffect(()=>()=>{activityCallback.current?.({busy:false,dirty:false});},[]);
 useEffect(()=>{
  if(!focused||!catalogReady||!drafts.ready)return;
  const identity=JSON.stringify([userId,focusedBeerId]);
  if(preparationEpoch.current.identity!==identity)preparationEpoch.current={identity,value:preparationRestoreKey};
  const explicit=preparationRestoreKey!==undefined&&!Object.is(preparationEpoch.current.value,preparationRestoreKey);
  if(explicit&&activityBusy)return;
  if(!explicit&&(draftPending||restoredPreparation.current===identity))return;
  if(preparationDraft===undefined)return;
  if(preparationDraft||explicit){
   try{
    const input=preparationDraft?JSON.parse(preparationDraft):{rows:[]};if(!input||!Array.isArray(input.rows))throw Error('草稿格式无效');
    const decoded=decodeCatalogDraft(JSON.stringify({format:'taproom-catalog-draft-v1',userId,savedAt:new Date().toISOString(),revision:serverSnapshot.current.revision,rows:input.rows}),userId);
    if(!decoded||decoded.rows.some(row=>row.beerId!==focusedBeerId))throw Error('草稿不是本款已关联酒款的资料');
    if(!explicit&&scopedRows.some(row=>row.dirty)){setNotice('已保留当前本机草稿；页面保存的草稿未覆盖当前未完成编辑。');}
    else if(explicit||decoded.rows.length){
     preparationRestorePending.current=true;emittedPreparation.current='';preparationRestoreFailed.current='';explicitRestoreFailed.current='';
     setRows(old=>{
      const others=new Map(old.filter(row=>row.beerId!==focusedBeerId&&row.dirty).map(row=>[row.id,row]));
      // A chosen server replacement concerns this beer only. Keep unrelated
      // local candidates before resuming the shared browser draft writer.
      if(explicit)for(const candidate of drafts.candidates)for(const row of candidate.draft.rows)if(row.beerId!==focusedBeerId&&!others.has(row.id))others.set(row.id,row);
      const merged=mergeLatest(serverSnapshot.current.rows,[...others.values(),...decoded.rows]);
      // Restoring a chosen draft is not a new edit. Suppress the normalized
      // first echo, and report only later user changes to the parent.
      emittedPreparation.current=identity+JSON.stringify({rows:merged.filter(row=>row.beerId===focusedBeerId&&row.dirty)});
      return merged;
     });
     if(explicit){if(drafts.candidates.length)drafts.accept(drafts.candidates[0]);setEditor(null);setBusiness(null);setDeleting(null);setNewOption(null);setPreviewImage(null);setConflictRow(null);setRowError(null);setNotice('已按你的选择载入服务器草稿，本款资料仍会核对服务器最新版本。');}
    }
   }catch{preparationRestoreFailed.current=identity;if(explicit)explicitRestoreFailed.current=identity;setError('已保存的搜集资料草稿无法恢复，原内容未被覆盖，请核对后重新保存。');}
  }
  if(explicit)preparationEpoch.current={identity,value:preparationRestoreKey};
  restoredPreparation.current=identity;
 },[focused,focusedBeerId,userId,catalogReady,drafts.ready,draftPending,preparationDraft,preparationRestoreKey,activityBusy,scopedRows]);
 useEffect(()=>{
  const identity=JSON.stringify([userId,focusedBeerId]);
  if(!focused||!catalogReady||!drafts.ready||draftPending||restoredPreparation.current!==identity)return;
  if(preparationRestoreKey!==undefined&&preparationEpoch.current.identity===identity&&!Object.is(preparationEpoch.current.value,preparationRestoreKey))return;
  if(explicitRestoreFailed.current===identity)return;
  if(preparationRestorePending.current){preparationRestorePending.current=false;return;}
  if(preparationRestoreFailed.current===JSON.stringify([userId,focusedBeerId])&&!scopedRows.some(row=>row.dirty))return;
  const encoded=JSON.stringify({rows:scopedRows.filter(row=>row.dirty)}),signature=JSON.stringify([userId,focusedBeerId])+encoded;if(signature===emittedPreparation.current)return;
  emittedPreparation.current=signature;if(encoded.length>120000)setError('搜集资料草稿超过保存上限，请先分项确认资料后再保存；内容未截断。');preparationCallback.current?.(encoded);
 },[focused,focusedBeerId,userId,catalogReady,drafts.ready,draftPending,preparationRestoreKey,scopedRows]);
 async function collectFocused(requestedRowId?:string){
  if(!focused||!admin||!searchAllowed||editingBlocked||focusedSearch.current)return;
  const row=scopedRows.find(row=>row.id===focusedSearchPending.current?.rowId)||scopedRows.find(row=>row.id===requestedRowId)||scopedRows.find(row=>row.id===editor)||scopedRows[0];if(!row||blockedRow(row)||!row.values[0].trim())return;
  const selectedBeerId=focusedBeerId,controller=new AbortController();focusedSearch.current=controller;
  const current=()=>activeContext()&&focusedContext.current===selectedBeerId&&!controller.signal.aborted;
  const attempt=focusedDraftSearchAttempt(row,focusedSearchPending.current);focusedSearchPending.current=attempt;
  setBusy(true);setError('');setNotice('正在搜集当前酒款资料，完成后由你逐项核对。');
  try{
   const response=await fetch('/api/catalog/search',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/x-ndjson','Idempotency-Key':attempt.key},body:attempt.body,signal:controller.signal});
   const result=await readSearchResponse(response,progress=>{if(current())setNotice(progress.message);});if(!current())return;
   if(result.status<200||result.status>=300){focusedSearchPending.current=null;throw Error(result.data.message||'本次搜集未完成，当前资料已保留。');}
   const {outcome,draftKey}=result.data;if(!outcome||typeof draftKey!=='string'||!draftKey)throw Error('尚未取得完整搜集回执，请重试读取结果。');
   focusedSearchPending.current=null;
   if(outcome.classifications?.length)addResearchOptions(outcome.classifications);
   setRows(old=>!current()?old:old.map(item=>item.id===attempt.rowId&&item.beerId===selectedBeerId?{...editCatalogRow(item,mergeDraftResearch(item,outcome,draftKey)),beerId:item.beerId,autoSearch:false,createBeer:false}:item));
   const resultState=catalogSearchState(outcome);
   setEditor(row.id);setNotice(`${resultState.label}。${resultState.message} 请逐项核对候选后确认保存。`);
  }catch(error){if(current())setError(error instanceof Error?error.message:'搜集结果暂不可确认，请保留当前资料并重试读取。');}
  finally{if(focusedSearch.current===controller)focusedSearch.current=null;if(activeContext())setBusy(false);}
 }
 async function commitResearch(selections:AdoptionSelection[]){
  if(scopedRows.some(row=>row.dirty))throw Error('请先保存表格中未保存的编辑');
  const body=JSON.stringify({revision,rows:selections});if(adoptionPending.current?.body!==body)adoptionPending.current={body,key:crypto.randomUUID()};
  setBusy(true);setError('');setNotice('');
  try{const response=await fetch('/api/catalog/review',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':adoptionPending.current.key},body}),data=await response.json();if(!activeContext())return;if(!response.ok){if(response.status<500&&!data.outcomeUnknown)adoptionPending.current=null;throw Error(data.message);}adoptionPending.current=null;publishStoreRefresh({scope:'catalog',revision:data.revision});loadSequence.current++;recordRevision(data.revision);const refreshed=await load(false);if(!activeContext())return;let storeRefreshed=true;try{await onReload();}catch{storeRefreshed=false;}if(!activeContext())return;setNotice(`已保存 ${data.rowCount} 款酒、${data.fieldCount} 项资料。${!refreshed||!storeRefreshed?'相关视图待刷新，请重新读取。':'工作表已读取最新资料。'}`);}
  finally{if(activeContext())setBusy(false);}
 }
 function closeNewOption(){if(!busy&&(!optionText.trim()||window.confirm('新增选项尚未保存，确定放弃填写的名称吗？')))setNewOption(null);}
 function openOption(rowId:string,field:number){if(field===9&&!allowed('supplier.edit'))return;setNewOption({rowId,field});setOptionText('');setOptionError('');}
 function openClassification(row:Editable,kind:ClassificationKind){setNewOption({rowId:row.id,kind});setOptionText('');setOptionError('');}
 function chooseClassification(row:Editable,kind:'style'|'origin',value:string){const patch=classificationPatch(kind,value,classifications);edit(row.id,{...patch,...(kind==='origin'?{values:row.values.map((v,i)=>i===4?patch.origin!:v)}:{})});}
 function chooseBeer(row:Editable,value:string){if(value==='__existing'){edit(row.id,{createBeer:false,beerId:'',status:'choosing-existing',values:row.values.map((v,i)=>operationalFields.includes(i)?'':v)});return;}const beer=s.beers.find(b=>b.id===value);if(beer){edit(row.id,{beerId:beer.id,createBeer:false,status:'已关联酒款',brewery:beer.brewery,breweryEnglishName:beer.breweryEnglishName||'',tags:[...beer.tags],ibu:beer.ibu??'',board:beerBoard(beer,s)||'',style:beer.style,origin:beer.origin,styleLabel:beer.styleLabel||'',originLabel:beer.originLabel||'',values:catalogValues({...row,beerId:beer.id},s,suppliers.map(x=>({...x,_id:x.id})),cups)});}else{const origin=origins.includes(row.origin||'')?row.origin!:'未知';edit(row.id,{beerId:'',createBeer:value==='__new',status:'待关联酒款',origin,values:row.values.map((v,i)=>operationalFields.includes(i)?'':i===4&&value==='__new'?origin:v)});}}

 function chooseOption(row:Editable,field:number,value:string,responseName?:string){if(field===9){const supplier=suppliers.find(s=>s.id===value);edit(row.id,referenceOptionPatch(row,9,value,responseName??supplier?.name??''));}else if(field===10){const cup=cups.find(c=>c.id===value);edit(row.id,referenceOptionPatch(row,10,value,responseName??cup?.name??''));}else if([19,20].includes(field)){edit(row.id,{referenceLabels:{...row.referenceLabels,[field]:value}});}else cell(row,field,value);}
 function dropdown(row:Editable,field:number){const value=field===9?row.supplierId||'':field===10?row.cupId||'':[19,20].includes(field)?row.referenceLabels?.[field]||'':row.values[field];const choices=field===9?suppliers.map(s=>({value:s.id,label:s.name+(s.status==='active'?'':'（停用）'),disabled:s.status!=='active'})):field===10?cups.map(c=>({value:c.id,label:c.name})):(options[field]||[]).map(name=>({value:name,label:name}));return <CatalogDropdown label={[19,20].includes(field)?fields[field]+'资料标签':fields[field]} value={value} options={choices} disabled={editingBlocked} onChange={value=>chooseOption(row,field,value)} onAdd={()=>openOption(row.id,field)}/>;}
 async function addOption(){if(!newOption)return;setBusy(true);setOptionError('');try{const {field,kind}=newOption,payload=kind?{action:'classification',kind,name:optionText}:{action:field===9?'supplier':field===10?'cup':'option',field,name:optionText},response=await fetch('/api/catalog',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),data=await response.json();if(!activeContext())return;if(!response.ok)throw Error(data.message);
  const row=rows.find(r=>r.id===newOption.rowId);
  if(kind){const option={kind:data.kind,name:data.name,base:data.base} as ClassificationOption;setClassifications(old=>old.some(o=>o.kind===option.kind&&o.name===option.name)?old:[...old,option]);if(row){if(kind==='brewery')edit(row.id,{brewery:data.name});else edit(row.id,{...classificationPatch(kind,data.name,[option]),...(kind==='origin'?{values:row.values.map((v,i)=>i===4?data.base:v)}:{})});}}
  else{if(field===9)setSuppliers(old=>old.some(s=>s.id===data.id)?old:[...old,{id:data.id,name:data.name,status:'active'}]);else if(field===10)setCups(old=>old.some(c=>c.id===data.id)?old:[...old,{id:data.id,name:data.name}]);else if(field!==undefined)setOptions(old=>({...old,[field]:[...new Set([...(old[field]||[]),data.name])]}));if(row&&field!==undefined)chooseOption(row,field,field===9||field===10?data.id:data.name,data.name);}
  publishStoreRefresh({scope:field===9?'supplier':'catalog'});setNewOption(null);setOptionText('');setNotice('选项已添加并选中；保存本行后，酒款资料才会更新。');
 }catch(e){if(activeContext())setOptionError((e as Error).message);}finally{if(activeContext())setBusy(false);}}


 function rowSaveError(id:string){return rowError?.id===id?<p role={error||editor===id?undefined:"alert"} className="catalog-row-error">{rowError.message}</p>:null;}
 function renderCell(r:Editable,i:number,n:number){
  const text=catalogDisplayValue(r,i),label=`第${n+1}行 ${fields[i]}`;
  if(i===17)return <SuccessionBeerSummary rows={succession.rows} beerId={r.beerId} legacyText={r.values[17]} ready={succession.ready} error={succession.error}/>;
  if(i===18)return <div className="catalog-business-fields"><span>{text}</span><details><summary>物流明细与历史标签</summary><p>旧仓储：{r.values[16]||'未填'}；旧物流：{r.values[18]||'未填'}。旧标签保留，不作为发收事实。</p>{r.catalogInventory?.lines.map(line=><p key={line.purchaseId}><a href={'/orders?purchaseId='+encodeURIComponent(line.purchaseId)}>查看订购明细 ↗</a> · 订购{line.ordered} / 已发{line.shipped??'待核对'} / 实收{line.received} / 取消{line.canceled}{line.needsReview?' · 数量分配待核对':''}</p>)}{!r.catalogInventory&&<p>尚无可见的权威明细，请核对关联与权限。</p>}</details></div>;
  if(i>=35&&i<=37)return <div className="catalog-business-fields"><button type="button" className="catalog-business-cell" disabled={!r.catalogInventory||!r.beerId} onClick={()=>setBusiness(r)}>{text||'待核对'} ↗</button><small>{r.catalogInventory?.asOfDay?'按上海日期 '+r.catalogInventory.asOfDay:'尚未取得统计'}</small>{i!==35&&r.catalogInventory?.lines.map(line=><a key={line.purchaseId} href={'/orders?purchaseId='+encodeURIComponent(line.purchaseId)}>追溯订购明细 ↗</a>)}</div>;
  if(i===38){if(!admin)return <span>{text}</span>;return <select aria-label={label} disabled={editingBlocked} value={r.board||''} onChange={event=>edit(r.id,{board:event.target.value as BeerBoardId|''})}><option value="">待补所属酒板</option>{BEER_BOARDS.map(board=><option key={board.id} value={board.id}>{board.name}</option>)}</select>;}
  if(i>=30){if(!admin)return <span>{text||'—'}</span>;
   if(i===30)return <CatalogDropdown label={label} value={r.brewery||''} options={[...new Set([...s.beers.map(beer=>beer.brewery),...classifications.filter(option=>option.kind==='brewery').map(option=>option.name)].filter(Boolean))].map(value=>({value,label:value}))} disabled={editingBlocked} onChange={brewery=>edit(r.id,{brewery})} onAdd={()=>openClassification(r,'brewery')}/>;
   if(i===32)return <CatalogDropdown label={label} value={classificationValue('style',r.style,r.styleLabel)} options={classificationChoices('style',classifications)} disabled={editingBlocked} onChange={value=>chooseClassification(r,'style',value)} onAdd={()=>openClassification(r,'style')}/>;
   if(i===33)return <fieldset aria-label={label}>{catalogTasteTags.map(tag=><label key={tag}><input type="checkbox" checked={(r.tags||[]).includes(tag)} disabled={editingBlocked} onChange={event=>edit(r.id,{tags:event.target.checked?[...new Set([...(r.tags||[]),tag])]:(r.tags||[]).filter(value=>value!==tag)})}/>{tag}</label>)}</fieldset>;
   return <input aria-label={label} disabled={editingBlocked} value={text} maxLength={i===34?80:500} inputMode={i===34?'decimal':undefined} aria-invalid={i===34?!!beerIbuIssue(r.ibu):undefined} placeholder={i===34?'未知可留空':'待补充'} onChange={event=>edit(r.id,i===34?{ibu:event.target.value}:{breweryEnglishName:event.target.value})}/>;
  }
  if([6,7,8].includes(i))return <CatalogImageCell value={r.values[i]} label={`${r.values[0]} ${fields[i]}`} editable={admin} disabled={editingBlocked} onChange={value=>cell(r,i,value)} onPreview={setPreviewImage}/>;
  if(!admin)return <span title={text}>{text||'—'}</span>;
  if(operationalFields.includes(i))return <div className="catalog-business-fields"><div className="catalog-current-state">{[19,20].includes(i)&&<small className="catalog-reference-label">当前{fields[i]}</small>}<button className="catalog-business-cell" disabled={editingBlocked} onClick={()=>r.beerId?setBusiness(r):setEditor(r.id)} title="通过实物酒桶操作修改">{text||'—'} ↗</button></div>{[19,20].includes(i)&&<div className="catalog-reference-group"><small className="catalog-reference-label">资料标签</small>{dropdown(r,i)}<small className="catalog-reference-help">不改变实际{fields[i]}</small></div>}</div>;
  if(i===4&&(r.beerId||r.createBeer))return <CatalogDropdown label={label} disabled={editingBlocked} value={classificationValue('origin',r.origin,r.originLabel)} options={classificationChoices('origin',classifications)} onChange={value=>chooseClassification(r,'origin',value)} onAdd={()=>openClassification(r,'origin')}/>;
  if(i===15&&catalogPurchasePriceState(r.values).conflict)return <div><p>{text}</p><input aria-label={label} disabled={editingBlocked} value="" placeholder="先核对两个历史价格" onChange={event=>cell(r,15,event.target.value)}/><small>在保存区明确选用采购价格或旧进店价；其他资料可先保存。</small></div>;
  if(i===9||i===10||catalogLabelFields.includes(i as any))return dropdown(r,i);
  if(i===17)return <div><input aria-label={label} disabled={editingBlocked} value={r.values[i]} placeholder="未设置／待完善" onChange={event=>cell(r,i,event.target.value)}/><small>历史文字保留；销售位接续计划待完善，本轮不自动更新。</small></div>;
  return longFields.includes(i)||i===0?<textarea aria-label={label} disabled={editingBlocked} maxLength={4000} rows={i===0?2:4} value={r.values[i]} placeholder={i===2?'填写酒款介绍、风味与口感…':'待补充'} onChange={event=>cell(r,i,event.target.value)}/>:<input aria-label={label} disabled={editingBlocked} title={r.values[i]} value={r.values[i]} placeholder="待补充" onChange={event=>cell(r,i,event.target.value)}/>;
 }
 async function exportCsv(){
  if(exportRunning.current)return;exportRunning.current=true;setExporting(true);setError('');
  try{const response=await fetch('/api/catalog',{cache:'no-store'});if(!response.ok)throw Error([401,403].includes(response.status)?'导出权限已变化，请重新登录或核对权限。':'资料暂时无法导出，请重试。');const latest=await response.json();if(!Array.isArray(latest.rows))throw Error('导出资料格式错误，请重新读取后重试。');const escape=(v:string)=>`"${(/^[=+@\-\t\r\n]/.test(v)?"'":'')+v.replaceAll('"','""')}"`;const exportSource=latest.rows.filter((r:CatalogRow)=>!focused||r.beerId===focusedBeerId),exportRows=catalogExportRows(exportSource),nextColumn=exportRows[0].indexOf(fields[17]);let successionRows=succession.rows;if(allowed('inventory.view')&&allowed('beer.view')){const response=await fetch('/api/succession',{cache:'no-store'}),summary=await response.json();if(!response.ok||summary.userId!==userId||!Array.isArray(summary.rows))throw Error('接续安排暂不能核对，未导出旧文字冒充下一款。请重新读取后重试。');if(summary.revision!==latest.revision)throw Error('导出期间业务版本已变化，请重新导出以核对同一版本。');successionRows=summary.rows;}else successionRows=[];if(nextColumn>=0)exportSource.forEach((row:CatalogRow,index:number)=>{const related=successionRows.filter(item=>item.current?.beer?.id===row.beerId||item.nextBeer?.id===row.beerId);exportRows[index+1][nextColumn]=[related.length?related.map(item=>item.slot.id+'：'+(item.current?.beer?.name||'空位')+' → '+(item.nextBeer?.name||'下一款待安排')+' · '+item.status).join('；'):allowed('inventory.view')&&allowed('beer.view')?'暂无关联接续安排':'接续安排权限受限',row.values[17]?'历史备用文字（待核对）：'+row.values[17]:''].filter(Boolean).join('；');});const csv='\uFEFF'+exportRows.map(row=>row.map(escape).join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='订购资料工作表.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice('已导出服务器中已保存的资料；未保存的草稿请另行保存。');}
  catch(error){setError(error instanceof Error?error.message:'导出失败，请重试。');}
  finally{exportRunning.current=false;setExporting(false);}
 }
 const newOptionLabel=newOption?.kind?{brewery:'酒厂',style:'酒型',origin:'产地'}[newOption.kind]:newOption?.field!==undefined?fields[newOption.field]:'';
 const recovery=scopedRows.find(r=>r.id===conflictRow);
 const unsavedRows=scopedRows.filter(row=>row.dirty);
 const activeFilters=Object.fromEntries(Object.entries(filters).filter(([,f])=>f.mode==='empty'||f.mode==='filled'||f.value.trim())) as ColumnFilters;
 const focusedBeer=focusedBeerId?s.beers.find(beer=>beer.id===focusedBeerId):undefined;
 const visible=scopedRows.filter(r=>catalogDisplayValues(r).some(v=>v.toLowerCase().includes(query.trim().toLowerCase()))&&matchesCatalogFilters({...r,values:catalogDisplayValues(r)},activeFilters)),indices=groups[group].indices,selected=scopedRows.find(r=>r.id===editor);
 return <section className="catalog-sheet">
  <div className="catalog-intro"><div><h2>酒款资料工作表</h2><p>核对后保存酒款资料，实际到货后再登记酒桶。</p></div><div className="catalog-actions">{focused&&<Button variant="outline" disabled={!admin||!searchAllowed||editingBlocked||!scopedRows.length||!!(pending.current||deletePending.current||adoptionPending.current)} onClick={()=>void collectFocused()}><Search size={16}/>{busy&&focusedSearch.current?'正在搜集当前酒款资料…':focusedSearchPending.current?'重试读取搜集结果':'搜集当前酒款资料'}</Button>}{allowed('files.read')&&<Button variant="outline" onClick={()=>setFilesOpen(v=>!v)}>资料文件库</Button>}{admin&&!focused&&<Button variant="outline" disabled={!catalogReady||editingBlocked} onClick={()=>setMaterialOpen(v=>!v)}>导入订购材料</Button>}<Button variant="outline" disabled={editingBlocked} onClick={()=>{if(!dirtyRef.current||window.confirm('重新载入会丢弃未保存的修改，是否继续？'))void load(false);}}><RefreshCw size={16}/>重新载入</Button><Button type="button" variant="outline" disabled={exporting} onClick={()=>void exportCsv()}><Download size={16}/>{exporting?'正在导出…':'导出'}</Button>{admin&&!focused&&<Button disabled={!catalogReady||editingBlocked} onClick={()=>beginCollect()}><Plus size={16}/>收集一款酒</Button>}</div></div>
  <p className="catalog-note">Untappd 评分须核对对应酒款、酒厂、版本与来源；已有评分保留，未见来源证明时仍待核对。酒精度在保存共享酒款资料时必填，未完成信息可保留在草稿或未关联资料行。</p>
  <CatalogSearchServiceStatus enabled={searchAllowed} scopeKey={searchScope} disabled={editingBlocked}/>
  {allowed('purchase.view')&&allowed('supplier.view')&&allowed('beer.view')&&<CatalogLifecycleContext decisions={matchDecisions} sources={lifecycleSources} beers={s.beers} focusedBeerId={focusedBeerId}/>}
  {focused&&catalogReady&&!scopedRows.length&&<div className="catalog-draft-banner" role="status"><p>本款尚无关联的资料行，可在当前页面开始收集。</p><Button disabled={!admin||!allowed('beer.edit')||editingBlocked||activityBusy||!s.beers.some(beer=>beer.id===focusedBeerId)} onClick={beginFocusedCollect}>开始收集本款资料</Button></div>}
  {draftPending&&<div className="catalog-draft-banner" role="status"><strong>找到本浏览器中尚未提交的草稿</strong><p>请选择一份恢复。恢复时会核对最新资料，内容仍需按行保存。</p><select aria-label="选择恢复草稿" value={Math.min(draftChoice,draftCandidates.length-1)} onChange={e=>setDraftChoice(Number(e.target.value))}>{draftCandidates.map((candidate,i)=><option key={candidate.key} value={i}>{new Date(candidate.draft.savedAt).toLocaleString('zh-CN')} · {candidate.draft.rows.filter(row=>!focused||row.beerId===focusedBeerId).length} 行未保存</option>)}</select><div className="catalog-actions"><Button onClick={()=>{const candidate=draftCandidates[Math.min(draftChoice,draftCandidates.length-1)];setRows(mergeLatest(serverSnapshot.current.rows,candidate.draft.rows));recordRevision(serverSnapshot.current.revision);drafts.accept(candidate);setNotice('已恢复草稿；有字段变化的行请先核对，再保存。');}}>恢复这份草稿</Button>{!focused&&<Button variant="outline" onClick={()=>{if(window.confirm('丢弃本账号在本浏览器中列出的未保存草稿？服务器资料不会改变。'))drafts.discard();}}>丢弃这些草稿</Button>}</div></div>}
  {drafts.error&&<div className="error-box" role="alert">{drafts.error}</div>}
  {scopedRows.some(row=>catalogPurchasePriceState(row.values).conflict)&&<div className="catalog-draft-banner" role="status"><strong>部分采购价格与进店价尚未统一</strong><p>主表只填每桶实付价。两条历史记录不一致时，请选用一个原值或填写实付价。其他资料可以先保存。</p></div>}
  {scopedRows.some(r=>r.serverMissing||r.draftConflicts?.length)&&<div className="catalog-draft-banner"><strong>部分草稿需要核对最新资料</strong>{scopedRows.filter(r=>r.serverMissing||r.draftConflicts?.length).map(r=><div key={r.id} className="catalog-actions"><span>{r.values[0]||'未命名'} · {r.serverMissing?'原记录已不存在，暂不能保存':`${r.draftConflicts!.length} 个字段两边都改过`}</span>{!r.serverMissing&&<Button variant="outline" onClick={()=>setConflictRow(r.id)}>核对恢复差异</Button>}<Button variant="outline" onClick={()=>{if(window.confirm('丢弃这一行的本机草稿，使用服务器最新资料？')){const latest=serverSnapshot.current.rows.find(x=>x.id===r.id);setRows(old=>old.flatMap(x=>x.id!==r.id?[x]:latest?[latest]:[]));setConflictRow(null);}}}>丢弃本行草稿</Button></div>)}</div>}
  {recovery?.draftConflicts?.length&&<div className="catalog-draft-banner"><h3>{recovery.values[0]} · 恢复差异</h3><p>逐项选择要保留的内容，全部核对后才能保存这一行。</p>{recovery.draftConflicts.map(conflict=><div key={conflict.field} className="catalog-draft-conflict"><b>{draftFieldLabel(conflict.field)}</b><p>我的草稿：{String(conflict.local)||'（空白）'}</p><p>服务器最新：{String(conflict.server)||'（空白）'}</p><div className="catalog-actions"><Button variant="outline" disabled={conflict.field==='beerId'&&!!conflict.server} onClick={()=>setRows(old=>old.map(r=>r.id===recovery.id?resolveDraftConflict(r,conflict.field,'local'):r))}>保留草稿值</Button><Button variant="outline" onClick={()=>setRows(old=>old.map(r=>r.id===recovery.id?resolveDraftConflict(r,conflict.field,'server'):r))}>使用最新值</Button></div></div>)}</div>}
  {!catalogReady&&!error&&!readError&&<p role="status" className="catalog-note">正在加载酒款资料…</p>}
  {deleting&&<Dialog open onOpenChange={open=>{if(!open&&!busy)setDeleting(null);}}><DialogContent><DialogTitle>删除这一行资料？</DialogTitle><DialogDescription>将从工作表移除“{deleting.values[0]||'未命名酒款'}”。本行未保存的修改会一并丢弃。关联酒款主档、酒桶、酒头绑定及图库原文件保留。</DialogDescription><div className="catalog-actions"><Button variant="outline" disabled={editingBlocked} onClick={()=>setDeleting(null)}>取消</Button><Button disabled={editingBlocked} onClick={()=>void deleteRow(deleting)}>{busy?'正在删除…':'确认删除本行'}</Button></div></DialogContent></Dialog>}
  {filesOpen&&<CatalogFilesPanel admin={allowed('files.write')} onClose={()=>setFilesOpen(false)}/>}
  <CatalogResearchReview key={focused?JSON.stringify([userId,focusedBeerId,preparationEpoch.current.value]):undefined} rows={scopedRows} admin={admin} busy={editingBlocked} draft={scopedRows.some(row=>!!row.dirty)} onPreview={setPreviewImage} onCommit={commitResearch} onRetry={searchAllowed?id=>{if(focused)void collectFocused(id);else draftSearch.searchNow(id);}:undefined}/>
  {previewImage&&<CatalogImageViewer key={previewImage.url} image={previewImage} onClose={()=>setPreviewImage(null)}/>}
  {materialOpen&&admin&&!focused&&<fieldset disabled={editingBlocked}><CatalogMaterialPanel rows={rows} onApply={applyMaterial} onClose={()=>setMaterialOpen(false)}/></fieldset>}
  {readError&&<div role="alert" className="error-box">资料刷新失败：{readError}。已显示的资料与本机草稿保留，可重新读取。</div>}{error&&<div role="alert" className="error-box">{error}</div>}{notice&&<div role="status" className="notice">{notice}</div>}
  {newOption&&<Dialog open onOpenChange={open=>{if(!open)closeNewOption();}}><DialogContent className="catalog-option-dialog" showCloseButton={false} onEscapeKeyDown={e=>{if(busy)e.preventDefault();}} onPointerDownOutside={e=>{if(busy||optionText.trim())e.preventDefault();}}><div className="catalog-option-dialog-heading"><div><DialogTitle>新增{newOptionLabel}</DialogTitle><DialogDescription>添加后自动选中，也可在其他酒款中使用。</DialogDescription></div><Button type="button" variant="ghost" aria-label="关闭新增选项" disabled={editingBlocked} onClick={closeNewOption}><X size={18}/></Button></div><form onSubmit={e=>{e.preventDefault();void addOption();}}><label htmlFor="catalog-option-name">{newOptionLabel}名称<input id="catalog-option-name" autoFocus required maxLength={100} disabled={editingBlocked} value={optionText} onChange={e=>{setOptionText(e.target.value);setOptionError('');}} placeholder={`填写新的${newOptionLabel}名称`}/></label>{optionError&&<p role="alert" className="catalog-row-error">{optionError}</p>}<div className="catalog-option-dialog-actions"><Button type="button" variant="outline" disabled={editingBlocked} onClick={closeNewOption}>取消</Button><Button type="submit" disabled={busy||!optionText.trim()}>{busy?'正在添加…':'添加并选用'}</Button></div></form></DialogContent></Dialog>}
  {selected&&<CatalogRowEditor searchAllowed={searchAllowed} key={selected.id} row={selected} onPreview={setPreviewImage} onConfirmImage={key=>void confirmField(selected,key)} beers={s.beers} options={classifications} busy={blockedRow(selected)} onConfirmField={key=>void confirmField(selected,key)} search={draftSearch.stateFor(selected)} onCancelSearch={()=>{if(focused){focusedSearch.current?.abort();setNotice('本次资料检索已取消，当前输入保留。');}else draftSearch.cancelSearch(selected.id);}} onSearch={()=>{if(focused){void collectFocused();return;}if(!searchAllowed)return;draftSearch.searchNow(selected.id);}} error={rowError?.id===selected.id?rowError.message:''} onEdit={patch=>edit(selected.id,patch)} onAdoptName={(choice,acknowledged)=>adoptName(selected,choice,acknowledged)} canReadSavedResearch={allowed('catalog.view')&&allowed('files.read')} savedSearchScope={searchScope} onLoadSavedResearch={(outcome,id)=>loadSavedResearch(selected,outcome,id)} onName={name=>cell(selected,0,name)} onClassification={(kind,value)=>chooseClassification(selected,kind,value)} onBeer={value=>chooseBeer(selected,value)} onAdd={kind=>openClassification(selected,kind)} onSave={()=>void save(selected)} onSaveNext={()=>void save(selected,!focused)} onClose={()=>setEditor(null)}/>}
  {business&&(!focused||business.beerId===focusedBeerId)&&<div className="catalog-editor"><strong>{business.values[0]} · 实物酒桶操作</strong><p>在店实物按桶号核对。已售罄、退货、报废和更正出库的酒桶收在历史记录里。</p>{business.catalogInventory?.lines.map(line=><p key={line.purchaseId}><a href={'/orders?purchaseId='+encodeURIComponent(line.purchaseId)}>追溯订购明细 ↗</a> · 预定{line.reservedOutside??'待核对'} / 在途待收{line.transitOutstanding??'待核对'} / 实收{line.received}</p>)}<details><summary>旧填写人／父记录</summary><p>填写人：{business.values[23]||'未填'}；父记录：{business.values[24]||'未填'}</p></details>{allowed('inventory.view')&&<CatalogKegs kegs={s.kegs.filter(k=>k.beerId===business.beerId)} onOpen={id=>onBusiness('detail',{id})}/>}{allowed('inventory.receive')&&business.beerId&&<Button type="button" onClick={()=>onBusiness('receive',{beerId:business.beerId})}>到货入库</Button>}<Button variant="outline" onClick={()=>setBusiness(null)}>收起</Button></div>}
  {focusedBeer&&<div id="beer-master" className="catalog-master-heading" ref={masterHeading} tabIndex={-1}>
   <h2>{focusedBeer.name}</h2><p>{[focusedBeer.brewery,focusedBeer.styleLabel||focusedBeer.style,focusedBeer.originLabel||focusedBeer.origin].filter(Boolean).join(' · ')}</p>
  </div>}
  <div className="catalog-toolbar"><div className="catalog-tabs" role="group" aria-label="字段视图">{groups.map((g,i)=><button key={g.name} aria-pressed={group===i} className={group===i?'active':''} onClick={()=>setGroup(i)}>{g.name}</button>)}</div><label className="catalog-search"><Search size={16}/><input aria-label="搜索工作表" placeholder="搜索酒名或任意内容" value={query} onChange={e=>setQuery(e.target.value)}/></label></div>

  {Object.keys(activeFilters).length>0&&<div className="catalog-filter-summary"><span>已筛选 {Object.keys(activeFilters).length} 列 · {visible.length} / {scopedRows.length} 条</span><button onClick={()=>{setFilters({});setFilterField(null);}}>清除全部筛选</button></div>}
  {filterField!==null&&<div className="catalog-filter-panel" role="region" aria-label={`${fields[filterField]}筛选`}><strong>{fields[filterField]}筛选</strong><select aria-label="筛选条件" value={filters[filterField]?.mode||"contains"} onChange={e=>setFilter(filterField,{mode:e.target.value as ColumnFilter["mode"],value:""})}>{[6,7,8].includes(filterField)&&<option value="contains">全部</option>}{![6,7,8].includes(filterField)&&<><option value="contains">包含文字</option><option value="equals">等于选定值</option></>}<option value="empty">未填写</option><option value="filled">已填写</option></select>{![6,7,8].includes(filterField)&&(!filters[filterField]||filters[filterField].mode==="contains")&&<input autoFocus aria-label={`${fields[filterField]}筛选文字`} placeholder="输入筛选内容" value={filters[filterField]?.value||""} onChange={e=>e.target.value?setFilter(filterField,{mode:"contains",value:e.target.value}):clearFilter(filterField)}/>} {filters[filterField]?.mode==="equals"&&<select aria-label={`${fields[filterField]}筛选值`} value={filters[filterField].value} onChange={e=>setFilter(filterField,{mode:"equals",value:e.target.value})}><option value="">全部值</option>{[...new Set(scopedRows.flatMap(r=>[catalogDisplayValue(r,filterField),r.referenceLabels?.[filterField]||""]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"zh-CN")).map(v=><option key={v} value={v}>{v.length>100?v.slice(0,100)+"…":v}</option>)}</select>}<button onClick={()=>clearFilter(filterField)}>清除此列</button><button aria-label="收起筛选" onClick={()=>setFilterField(null)}><X size={16}/></button></div>}
  {admin&&unsavedRows.length>0&&<section className="catalog-mobile-pending" aria-label="待保存修改"><h3>待保存修改（{unsavedRows.length}）</h3>{unsavedRows.map(row=><div key={row.id}><b>{row.values[0]||'未命名酒款'}</b><div><Button disabled={blockedRow(row)||['waiting','searching'].includes(draftSearch.stateFor(row)?.phase||'')} aria-label={`保存${row.values[0]||'未命名酒款'}这一行`} onClick={()=>void save(row)}>保存本行</Button><Button variant="outline" disabled={editingBlocked} onClick={()=>setEditor(row.id)}>编辑酒款</Button></div>{rowSaveError(row.id)}</div>)}</section>}
  <div className="catalog-scroll" style={{'--catalog-leading-width':`${44+width(0)}px`} as CSSProperties} tabIndex={0} role="region" aria-label="酒款资料工作表"><table className="catalog-table" style={{width:254+indices.reduce((sum,i)=>sum+width(i),0),'--catalog-row-height':`${rowHeight}px`} as CSSProperties}><colgroup><col style={{width:44}}/>{indices.map(i=><col key={i} style={{width:width(i)}}/>)}<col style={{width:210}}/></colgroup><thead><tr><th>#</th>{indices.map(i=><th key={i} className={columnClass(i)}><small>{letter(i)}</small><span title={i===9?'资料行供应商选项；本次订购供应商见上方来源':i===10?'共享主档杯型；本单已保存杯型见上方来源':i===8?'共享资料海报；本单归档见上方来源':i===6?'每款酒自己的酒标':fields[i]}>{fields[i]}{[8,9,10,11].includes(i)&&<small>{i===9?'资料行选项':'共享主档'} · 本单准备见上方来源</small>}</span><button className={`catalog-column-filter ${activeFilters[i]?"active":""}`} aria-label={`筛选${fields[i]}`} aria-expanded={filterField===i} title={`筛选${fields[i]}`} onClick={()=>{setFilterField(filterField===i?null:i);}}><Filter size={14}/></button><button className="catalog-column-resizer" aria-label={`调整${fields[i]}列宽`} title="拖动调整宽度；方向键每次调整10px，双击恢复默认" onPointerDown={e=>resizeColumn(e,i)} onDoubleClick={()=>setWidths(old=>({...old,[i]:columnWidth(i)}))} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();setWidths(old=>({...old,[i]:Math.max(80,Math.min(900,width(i)+(e.key==='ArrowRight'?10:-10)))}));}}}/></th>)}<th className="catalog-save-column">保存与关联</th></tr></thead><tbody>{visible.map((r,n)=><tr key={r.id} id={'catalog-row-'+r.id} tabIndex={-1} style={{'--catalog-row-height':`${rowHeights[r.id]??rowHeight}px`} as CSSProperties} className={r.dirty?'catalog-dirty-row':''}><th scope="row">{n+1}<button type="button" className="catalog-row-resizer" aria-label={`调整第${n+1}行高度`} title="拖动调整行高；上下方向键每次调整10px，双击恢复默认" onPointerDown={e=>resizeRow(e,r.id)} onDoubleClick={()=>resetRowHeight(r.id)} onKeyDown={e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();setRowHeights(old=>({...old,[r.id]:Math.max(64,Math.min(600,(old[r.id]??rowHeight)+(e.key==='ArrowDown'?10:-10)))}));}}}/></th>{indices.map(i=><td key={i} className={columnClass(i)}>{renderCell(r,i,n)}</td>)}<td className="catalog-save-column"><div className="catalog-actions catalog-row-actions">{admin&&<><div className="catalog-row-main-actions"><Button disabled={blockedRow(r)||!r.dirty||['waiting','searching'].includes(draftSearch.stateFor(r)?.phase||'')} onClick={()=>void save(r)}>{r.dirty?'保存本行':'已保存'}</Button><Button variant="outline" disabled={editingBlocked} onClick={()=>setEditor(r.id)}>编辑酒款</Button></div>{rowSaveError(r.id)}<div className="catalog-row-delete"><Button variant="ghost" className="catalog-delete-row" disabled={editingBlocked||['waiting','searching'].includes(draftSearch.stateFor(r)?.phase||'')} onClick={()=>r.fresh?void deleteRow(r):setDeleting(r)}>删除本行</Button></div></>}{catalogPurchasePriceState(r.values).conflict&&<><small role="status">采购价格 {r.values[15]||'未填'} / 旧进店价 {r.values[25]||'未填'}，尚未选择统一价格</small>{admin&&<><button disabled={editingBlocked} onClick={()=>cell(r,15,r.values[15])}>统一采用采购价格</button><button disabled={editingBlocked} onClick={()=>cell(r,25,r.values[25])}>统一采用进店价</button></>}</>}<small>{r.beerId?'已关联酒款':r.createBeer?'待新建酒款':'已收集资料'}</small></div></td></tr>)}{!visible.length&&<tr><td colSpan={indices.length+2} className="catalog-empty">{focused&&!scopedRows.length?'本款尚无关联的资料行，请点击上方“开始收集本款资料”。':query||Object.keys(activeFilters).length?'没有匹配的记录':'暂无资料，点击“收集一款酒”开始。'}</td></tr>}</tbody></table></div>
  <div className="catalog-footer"><span>{visible.length} 条记录 · {indices.length} 个展示字段 · 主表31项＋库存3项 · {scopedRows.filter(r=>r.dirty).length} 行未保存</span><span>{drafts.savedAt&&!drafts.error?`本机草稿已暂存 ${new Date(drafts.savedAt).toLocaleTimeString('zh-CN')} · 尚未提交`:reading?'正在读取最新资料…':lastReadAt?`最近成功读取 ${new Date(lastReadAt).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai'})} · 门店版本 ${revision}${readError?' · 刷新失败，显示上次结果':''}`:'尚未完成读取'}</span></div>
  <p className="catalog-note">已关联酒款的共享资料以酒款主档为准，保存后相关入口重新读取。供应商为本资料行选项，共享杯型及海报与上方本单准备、归档分别保存；本单已选不代表共享字段待补。未关联资料需先关联或新建酒款，才能用于入库。上枪、销售位、桶数和批次日期需通过酒桶操作修改。</p>
  {mediaRows.length>0&&<details className="catalog-note"><summary>图片候选 · 核对后采用</summary>{mediaRows.map(r=><div key={r.id}><b>{r.values[0]}</b><CatalogMediaCandidates row={r} busy={editingBlocked} onPreview={setPreviewImage} onConfirm={admin?key=>void confirmField(r,key):undefined}/></div>)}</details>}
  {scopedRows.some(r=>r.sources?.length)&&<details className="catalog-note"><summary>检索来源与核对记录</summary>{scopedRows.filter(r=>r.sources?.length).map(r=><div key={r.id}><b>{r.values[0]}</b><p>{r.values[27]}</p>{r.sources?.map(source=><a key={source.url} href={source.url} target="_blank" rel="noreferrer" style={{marginRight:16,textDecoration:'underline'}}>{source.label} ↗</a>)}{r.searchPro&&<div><small>SearchPro · {r.searchPro.version} · 请求编号：{r.searchPro.requestId||'未提供'}</small>{r.searchPro.pages.map(page=>{const images=catalogPageImages(page,r.review?.mediaSearch?.finalized);return <details key={page.url}><summary>{page.label} · 来源摘要{images.length?'与原图线索':''}</summary><p style={{whiteSpace:'pre-wrap'}}>{page.snippet}</p>{images.length>0&&<><p>以下为搜索返回的原图链接；尚未判定为本款酒标，也未验证分辨率。</p><ul>{images.map((pic,i)=><li key={pic.url}><button onClick={()=>setPreviewImage({url:pic.url,label:r.values[0]+' · '+(pic.caption||`原图线索 ${i+1}`)})}>{pic.caption||`原图线索 ${i+1}`} · 页面内预览</button></li>)}</ul></>}</details>})}</div>}</div>)}</details>}
 </section>;
}
