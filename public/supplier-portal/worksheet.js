import {SUPPLIER_FIELD_DEFINITIONS,normalizeSupplierFields,validateSupplierFields,missingSupplierBeerFields} from './contracts/integration-contract.mjs';

// This view uses the same catalog-sheet CSS as the staff worksheet. Only the
// supplier contract can enter its save payload; store operation fields stay out.
const omitted=new Set(['orderedCount','quoteValidUntil','leadDays','expectedArrivalDate']);
const labels={beerName:'中文酒名',englishName:'英文酒名',abv:'酒精度 ABV（%）',style:'酒型',attachments:'酒标图',quotedPrice:'单桶价格（元／桶）',quoteCurrency:'报价币种',quoteBasis:'计价依据',quoteSource:'报价来源',packageSpec:'订购规格',untappdRating:'Untappd 评分',untappdRatingCount:'评分人数',untappdSource:'评分来源／待核对',packagedDate:'包装／罐装日期',bestBefore:'保质／到期说明',availability:'原件供货状态',labelVolume:'酒标包装容量'};
const order=['attachments','beerName','abv','description','untappdRating','origin','englishName','brewery','style','ibu','productVersion','ingredients','liters','packageSpec','quotedPrice','quoteCurrency','quoteBasis','quoteSource','labelVolume','packagedDate','bestBefore','availability','storageAdvice','untappdRatingCount','untappdSource','notes','supplierName','contactName','contactPhone','wechat'];
export const worksheetColumns=Object.freeze(order.map(key=>{const def=SUPPLIER_FIELD_DEFINITIONS.find(d=>d.key===key)||{key,maxLength:1000};return {...def,label:labels[key]||def.label,width:key==='description'?480:['ingredients','notes','storageAdvice'].includes(key)?300:['abv','ibu','liters','untappdRating'].includes(key)?130:240};}));
const groups=[['全部字段',order],['酒款资料',order.filter(k=>!['supplierName','contactName','contactPhone','wechat'].includes(k))],['订购与物流',['beerName','liters','packageSpec','quotedPrice','quoteCurrency','quoteBasis','quoteSource','supplierName','contactName','contactPhone','wechat','notes']],['销售与展示',['beerName','englishName','description','attachments','notes']],['到货与库存',['beerName','liters','packageSpec','packagedDate','bestBefore','availability','storageAdvice','notes']]];
const long=new Set(['beerName','englishName','description','ingredients','storageAdvice','notes']);
const cleanFields=value=>{const fields=normalizeSupplierFields(value);for(const key of omitted)fields[key]='';return fields;};
const clone=value=>structuredClone(value);
export function matchesWorksheetRow(fields,query='',filters={}){
 const values=worksheetColumns.map(def=>def.key==='attachments'?(fields.attachments||[]).map(a=>a.name).join(' '):String(fields[def.key]||''));
 if(query.trim()&&!values.some(value=>value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())))return false;
 return Object.entries(filters).every(([key,filter])=>{const value=key==='attachments'?(fields.attachments||[]).map(a=>a.name).join(' '):String(fields[key]||'');return filter.mode==='empty'?!value:filter.mode==='filled'?!!value:value.toLocaleLowerCase().includes(String(filter.value||'').trim().toLocaleLowerCase());});
}
export function mergeWorksheetDraft(saved,latest){
 if(!saved.id)return {...saved,conflicts:[]};
 const current=latest.find(row=>row.id===saved.id);if(!current)return {...saved,missing:true,conflicts:[]};
 const fields=cleanFields(current.fields),conflicts=[];
 for(const def of worksheetColumns){const key=def.key,mine=saved.fields[key],base=saved.baseFields?.[key],server=fields[key];if(JSON.stringify(mine)===JSON.stringify(base))continue;if(JSON.stringify(server)!==JSON.stringify(base)&&JSON.stringify(server)!==JSON.stringify(mine))conflicts.push({key,label:def.label,local:mine,server});fields[key]=mine;}
 return {...saved,fields,version:current.version,baseFields:cleanFields(current.fields),conflicts,reviewed:false};
}
export function supplierWorksheetSpec(fields){
 return [fields.liters?String(fields.liters)+'L':'容量待补',fields.packageSpec||'规格待补',fields.productVersion&&'产品版本 '+fields.productVersion].filter(Boolean).join(' · ');
}
const rowReviewName=fields=>(fields.beerName||'未命名酒款')+' · '+supplierWorksheetSpec(fields)+' 已核对本款';
const rowSelectionName=fields=>'选择'+(fields.beerName||'未命名酒款')+' · '+supplierWorksheetSpec(fields);
export function formatWorksheetEvidence(evidence){
 if(typeof evidence==='string')return evidence;
 if(!evidence||typeof evidence!=='object')return '来源记录待核对';
 const percent=value=>String(value).trim().replace(/%$/,'')+'%';
 if(evidence.kind==='cell'){
  const def=worksheetColumns.find(def=>def.key===evidence.field),value=evidence.value===undefined||evidence.value===null||evidence.value===''?'未提供':evidence.field==='abv'?percent(evidence.value):String(evidence.value);
  return [evidence.sheet||'原表',evidence.row?'第'+evidence.row+'行':'',evidence.cell?'单元格 '+evidence.cell:'',(def?.label||'原件字段')+'：'+value].filter(Boolean).join(' · ');
 }
 if(evidence.kind==='image'){
  const facts=[evidence.text&&'可见文字：'+evidence.text,evidence.labelVolume&&'瓶罐容量：'+evidence.labelVolume,evidence.abv&&'酒精度：'+percent(evidence.abv)].filter(Boolean);
  return '关联酒标／产品图：'+(facts.length?facts.join('；'):'暂无可辨认的酒款文字，待核对');
 }
 return '来源记录待核对';
}
export async function worksheetSourceDigest(value){const bytes=new TextEncoder().encode(value);return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(byte=>byte.toString(16).padStart(2,'0')).join('');}
export function createSupplierWorksheet({node,button,call,tell,getIdentity,onActivity=()=>{},onOrder,onDetails,onImport,onReload,mode='library'}){
 const root=node('section','catalog-sheet supplier-catalog-sheet');root.setAttribute('aria-label','供应商完整酒款资料工作表');
 const scope=getIdentity().scopeId,storageKey='taproom:supplier-worksheet:v1:'+scope+':'+mode;
 let seenCandidateKeys=new Set();try{const saved=JSON.parse(localStorage.getItem(storageKey)||'null');if(saved?.scope===scope&&Array.isArray(saved.seen))seenCandidateKeys=new Set(saved.seen.filter(value=>typeof value==='string'));}catch{}
 let rows=[],importImages=[],query='',group=0,filters={},batchBusy=false,busy=false,externalBusy=false,storageFailed=false,uncertain=null,restore=null,widths={},rowHeight=160;
 const current=()=>scope===getIdentity().scopeId&&root.isConnected;
 try{const layout=JSON.parse(localStorage.getItem('taproom:supplier-sheet-layout')||'null');if(layout){widths=layout.widths||{};rowHeight=Math.max(112,Math.min(480,Number(layout.rowHeight)||160));}}catch{}
 const heading=node('div','catalog-intro'),copy=node('div'),actions=node('div','catalog-actions');copy.append(node('h2','','酒款资料工作表 · 全局数据总表'),node('p','',mode==='import'?'分析结果已逐批自动保存；未完成项可重试，编辑后可保存本行。资料维护不增加酒桶库存。':'填写酒名，核对资料后保存；资料维护不增加酒桶库存。'));heading.append(copy,actions);root.append(heading);
 const notice=node('p','catalog-note');notice.setAttribute('role','status');notice.textContent='酒精度按百分数填写，例如 11.4 表示 11.4%。单桶价格是供应商资料报价；本次订购数量和成交价在订单中填写。供货状态不等于门店库存。';root.append(notice);
 const recovery=node('div','catalog-draft-banner');recovery.hidden=true;root.append(recovery);
 const bulk=node('div','catalog-toolbar supplier-sheet-bulk'),selectVisible=button('选择当前筛选结果',()=>selectRows(true)),unselect=button('取消选择',()=>{rows.forEach(row=>row.selected=false);persist();draw();}),saveSelected=button(mode==='import'?'重试未完成的保存':'保存已核对的所选资料',()=>void saveMany(mode==='import'),'primary-button'),status=node('span','supplier-sheet-status');status.role='status';bulk.append(selectVisible,unselect,saveSelected,status);root.append(bulk);
 const toolbar=node('div','catalog-toolbar'),tabs=node('div','catalog-tabs'),searchLabel=node('label','catalog-search'),search=node('input');search.type='search';search.placeholder='搜索酒名或任意内容';search.setAttribute('aria-label','搜索酒名或任意内容');searchLabel.append(search);toolbar.append(tabs,searchLabel);root.append(toolbar);
 groups.forEach(([name],index)=>{const tab=button(name,()=>{group=index;draw();});tab.setAttribute('aria-pressed',String(index===0));tabs.append(tab);});
 const scroll=node('div','catalog-scroll');scroll.tabIndex=0;scroll.setAttribute('role','region');scroll.setAttribute('aria-label','完整酒款表格，可横向滚动');const table=node('table','catalog-table');table.setAttribute('aria-label','本供应商酒款资料');scroll.append(table);root.append(scroll);
 const imagePool=node('section','supplier-import-image-pool');imagePool.setAttribute('aria-label','原件图片与酒款关联');imagePool.hidden=true;root.insertBefore(imagePool,scroll);
 const footer=node('div','catalog-footer'),count=node('span'),draftState=node('span');draftState.role='status';footer.append(count,draftState);root.append(footer);
 const issue=node('p','management-warning');issue.role='alert';issue.hidden=true;root.append(issue);
 const fail=message=>{issue.textContent=message;issue.hidden=false;};
 const changed=()=>rows.some(row=>row.dirty&&!row.saved);
 function activity(){onActivity({dirty:changed(),pending:batchBusy||busy||!!uncertain});}
 function persist(){activity();try{storageFailed=false;const drafts=rows.filter(row=>row.dirty&&!row.saved);if(drafts.length||mode==='import'&&(seenCandidateKeys.size||importImages.length))localStorage.setItem(storageKey,JSON.stringify({v:1,scope,at:new Date().toISOString(),rows:drafts,images:[],pending:uncertain,seen:[...seenCandidateKeys]}));else localStorage.removeItem(storageKey);draftState.classList.remove('draft-failed');draftState.textContent=drafts.length?'本账号草稿已保存在此浏览器 · '+drafts.length+' 行待保存':'已保存的资料以服务器为准';}catch{storageFailed=true;draftState.textContent='本机草稿保存失败，请保留此页面并及时保存资料。';draftState.classList.add('draft-failed');}}
 function layout(){try{localStorage.setItem('taproom:supplier-sheet-layout',JSON.stringify({widths,rowHeight}));}catch{}}
 function visible(){return rows.filter(row=>matchesWorksheetRow(row.fields,query,filters));}
 function canEdit(row){return !busy&&!externalBusy&&!uncertain&&!restore&&!row.missing&&!row.conflicts?.length;}
 function applyChange(row,key,value){row.fields[key]=value;row.dirty=true;row.saved=false;row.reviewed=false;row.error='';persist();const tr=table.querySelector('[data-row-key="'+row.key+'"]');tr?.classList.add('catalog-dirty-row');const review=tr?.querySelector('[data-review]');if(review){review.checked=false;review.setAttribute('aria-label',rowReviewName(row.fields));}const selection=tr?.querySelector('[data-row-select]');if(selection)selection.setAttribute('aria-label',rowSelectionName(row.fields));const spec=tr?.querySelector('.supplier-row-spec');if(spec)spec.textContent=supplierWorksheetSpec(row.fields);const save=tr?.querySelector('[data-save]');if(save){save.textContent=mode==='import'?'重试本款保存':'保存本行';save.disabled=busy||externalBusy||!!uncertain||!!restore||!!row.missing||!!row.conflicts?.length;}updateSummary();}
 function selectable(row){return !row.missing&&!row.conflicts?.length;}
 function selectRows(value){for(const row of visible())if(selectable(row))row.selected=value;persist();draw();}
 function updateSummary(){
  const list=visible(),selected=rows.filter(row=>row.selected),eligible=list.filter(selectable),checked=eligible.filter(row=>row.selected).length,selectAll=table.querySelector('[data-select-all]');
  count.textContent=`共 ${rows.length} 款 · 当前筛选 ${list.length} 款（全部，无分页） · ${rows.filter(r=>r.dirty&&!r.saved).length} 行待保存`;
  status.textContent=`已选 ${selected.length} 款 · 当前筛选中 ${checked} / ${eligible.length} 款`;
  saveSelected.disabled=batchBusy||busy||externalBusy||!!restore||(mode==='import'?!rows.some(row=>row.dirty&&!row.saved):!!uncertain||!selected.some(row=>row.dirty));
  selectVisible.disabled=unselect.disabled=busy||externalBusy||!!uncertain||!!restore;
  if(selectAll){selectAll.checked=eligible.length>0&&checked===eligible.length;selectAll.indeterminate=checked>0&&checked<eligible.length;selectAll.disabled=busy||externalBusy||!!uncertain||!!restore||!eligible.length;}
 }
 const showError=row=>{if(row.error){const message=node('p','supplier-row-error',row.error);message.role='alert';return message;}return null;};
 async function saveRow(row,{automatic=false}={}){
  if(busy||externalBusy&&!automatic||restore)return false;
  if(uncertain&&uncertain.rowKey!==row.key){row.error='另一款保存结果尚待核对；重试原请求后会继续。';return false;}
  if(!uncertain){
   if(row.importAmbiguous){
    try{
     const source=await call('/api/supplier/library?sourceHash='+encodeURIComponent(row.sourceHash)+'&rowId='+encodeURIComponent(row.sourceRows?.[0]?.id||''));
     const found=source.items?.[0];
     if(found){row.id=found.id;row.version=found.version;row.missing=false;row.importAmbiguous=false;}
     else{row.error='存在多个同名同规格资料，未自动合并或覆盖。请核对原记录，或明确保留为独立来源资料。';draw();return false;}
    }catch(error){row.error='来源记录读取失败：'+error.message+'。资料保留，可重试。';draw();return false;}
   }
   if(!row.fields.beerName.trim()){row.error='未识别到中文酒名，请补充后重试。';draw();return false;}
   if(mode!=='import'&&!row.reviewed){row.error='请核对本行资料，并勾选“已核对本款”。';draw();return false;}
   if(row.missing||row.conflicts?.length){row.error='请先处理资料差异，其他成功项已保留。';draw();return false;}
   const checked=validateSupplierFields(row.fields,{partial:true});if(!checked.ok){row.error=checked.errors[0].message;draw();return false;}
   const body={...(row.id?{id:row.id,version:row.version}:{}),fields:cleanFields({...row.fields,supplierName:getIdentity().name})};
   if(mode==='import'&&row.sourceHash&&!row.importSaved)body.importSource={sourceHash:row.sourceHash,rowIds:(row.sourceRows||[]).map(ref=>ref.id).filter(Boolean).sort()};
   const key=body.importSource?'worksheet-import-'+await worksheetSourceDigest(row.sourceKey):'worksheet-'+crypto.randomUUID();
   uncertain={rowKey:row.key,key,imagesReady:false,body};
  }
  busy=true;persist();draw();
  try{
   if(!uncertain.imagesReady){
    for(const image of row.pendingImages||[]){
     if(image.save===false)continue;
     if(!image.uploaded){
      try{
       const match=/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(image.dataUrl||'');
       if(!match)throw Error('图片内容已失效，请重新上传酒标');
       const result=await call('/api/supplier/uploads',{method:'POST',body:{kind:'product-image',name:(image.name||'酒标').replace(/[\\/]/g,'_'),type:match[1],dataBase64:match[2]}});
       if(!current())return false;
       image.uploaded=result.file;image.error='';persist();
      }catch(error){image.error=error.message||'图片上传失败';continue;}
     }
     if(!uncertain.body.fields.attachments.some(file=>file.id===image.uploaded.id)){
      if(uncertain.body.fields.attachments.length>=2){image.error='本款已有2张资料图，请在资料库调整后补传';continue;}
      uncertain.body.fields.attachments.push(Object.fromEntries(['id','name','type','size'].map(key=>[key,image.uploaded[key]])));
     }
     image.error='';
    }
    if(row.sourceHash&&/^[a-f0-9]{64}$/.test(row.sourceHash)){
     const attached=new Set(uncertain.body.fields.attachments.map(file=>file.id));
     const sources=(row.pendingImages||[]).filter(image=>image.save!==false&&image.uploaded&&attached.has(image.uploaded.id)&&image.sheet&&Number.isInteger(image.row)).map(image=>({attachmentId:image.uploaded.id,sourceImageId:image.id,sourceHash:row.sourceHash,sheet:image.sheet,row:image.row}));
     if(sources.length)uncertain.body.sourceImages=sources;
    }
    uncertain.imagesReady=true;persist();
   }
   const result=await call('/api/supplier/library',{method:'POST',headers:{'Idempotency-Key':uncertain.key},body:uncertain.body});
   if(!current())return false;
   if(!result.item?.id||!Number.isSafeInteger(result.item.version))throw Error('服务器保存回执不完整');
   // Only a separate owned server read can turn a mutation receipt into success.
   const reread=await call('/api/supplier/library?id='+encodeURIComponent(result.item.id));
   if(!current())return false;
   const item=reread.items?.find(item=>item.id===result.item.id);
   if(!item||item.version<result.item.version)throw Error('保存回执已收到，重新读取尚未确认，请重试原请求');
   const concurrent=item.version!==result.item.version||JSON.stringify(cleanFields(item.fields))!==JSON.stringify(cleanFields(result.item.fields));
   row.id=item.id;row.version=item.version;row.fields=cleanFields(item.fields);row.sourceImages=item.sourceImages||[];row.baseFields=clone(row.fields);row.importSaved=mode==='import';
   const storedImages=new Set(row.fields.attachments.map(file=>file.id)),remaining=(row.pendingImages||[]).filter(image=>image.error||!image.uploaded||!storedImages.has(image.uploaded.id));
   row.importReused=result.importReused===true;
   if(row.importReused){
    // Exact source replay preserves subsequent edits, including deliberate image removal.
    // A missing original image is an optional supplement, never a failed new save.
    row.replayedImages=remaining;row.pendingImages=[];
    if(remaining.length)row.warnings=[...(row.warnings||[]),'来源已存在，本次保留资料库最新图片；原件酒标未自动补回，可按需补充。'];
   }else row.pendingImages=remaining;
   row.dirty=!!row.pendingImages.length;row.saved=mode==='import'&&!row.dirty;row.reviewed=false;row.selected=false;
   row.error=row.dirty?'文字和已上传图片已保存并重新读取；'+row.pendingImages.length+' 张图片未完成，请重试或重新上传。':'';
   if(concurrent)row.warnings=[...(row.warnings||[]),'保存后资料又有更新，当前显示服务器最新版本，后续编辑请以此版本为准。'];
   uncertain=null;notice.textContent=row.dirty?row.error:'本行已保存并从服务器重新读取；门店采用仍需核对，未生成订单或库存。';return !row.dirty;
  }catch(error){
   if(!current())return false;
   const unknown=!error.status||error.status>=500||[408,429].includes(error.status);
   row.error=error.message+(unknown?'。结果未知，原请求仍保留；点击重试核对同一保存。':'。输入已保留，可修正后重试。');
   if(!unknown)uncertain=null;if(error.status===409)row.versionConflict=true;return false;
  }finally{busy=false;persist();draw();}
 }
 async function saveMany(all=false,{automatic=false}={}){
  if(batchBusy||busy||externalBusy&&!automatic||restore)return;
  batchBusy=true;issue.hidden=true;let saved=0;
  const selected=rows.filter(row=>(all?row.dirty:row.selected&&row.dirty)&&!row.saved);
  if(uncertain)selected.sort((a,b)=>(a.key===uncertain.rowKey?-1:b.key===uncertain.rowKey?1:0));
  try{for(const row of selected){if(!current())break;if(await saveRow(row,{automatic}))saved++;if(uncertain)break;}}
  finally{batchBusy=false;persist();draw();notice.textContent=`本批 ${selected.length} 款：已保存并重新读取 ${saved} 款，未完成 ${selected.length-saved} 款。`+(saved<selected.length?'成功项已保留，失败项可按行重试。':'资料库已更新，未生成订单或库存。');}
 }
 function previewSheetImage(src,name){const dialog=node('dialog','supplier-sheet-image-dialog'),close=button('关闭预览',()=>dialog.close()),image=node('img');image.src=src;image.alt=name;dialog.append(close,image,node('p','',name));dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.addEventListener('click',event=>{if(event.target===dialog){const rect=dialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)dialog.close();}});root.append(dialog);dialog.showModal();}
 async function uploadRowImage(row,file){
  if(!file||!canEdit(row))return;
  if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size>12*1024*1024||file.size===0){row.error='请选择不超过12MB的 JPG、PNG 或 WebP 图片';draw();return;}
  if((row.fields.attachments||[]).length+(row.pendingImages||[]).length>=2){row.error='每款最多2张酒标图，请先移除需要替换的图片';draw();return;}
  try{const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('图片读取失败，请重新选择'));reader.readAsDataURL(file);});row.pendingImages=[...(row.pendingImages||[]),{id:'manual-'+crypto.randomUUID(),name:file.name,dataUrl,save:true}];row.dirty=true;row.saved=false;row.reviewed=false;persist();draw();if(mode==='import')await saveMany(true,{automatic:true});}
  catch(error){row.error=error.message;draw();}
 }
 function filterColumn(def){const dialog=node('dialog','management-dialog');dialog.setAttribute('aria-label',def.label+'筛选');dialog.append(node('h2','',def.label+'筛选'));const label=node('label','field','筛选方式'),modeSelect=node('select');modeSelect.setAttribute('aria-label','筛选方式');for(const [value,text] of [['contains','包含文字'],['empty','未填写'],['filled','已填写']]){const option=node('option','',text);option.value=value;modeSelect.append(option);}modeSelect.value=filters[def.key]?.mode||'contains';label.append(modeSelect);const textLabel=node('label','field','包含内容'),text=node('input');text.value=filters[def.key]?.value||'';textLabel.append(text);const sync=()=>textLabel.hidden=modeSelect.value!=='contains';modeSelect.addEventListener('change',sync);sync();dialog.append(label,textLabel,button('应用筛选',()=>{filters[def.key]={mode:modeSelect.value,value:text.value};dialog.close();draw();}),button('清除此列筛选',()=>{delete filters[def.key];dialog.close();draw();}),button('取消',()=>dialog.close()));dialog.addEventListener('close',()=>dialog.remove());document.body.append(dialog);dialog.showModal();}
 function resolveConflicts(row){const dialog=node('dialog','management-dialog supplier-conflict-dialog');dialog.setAttribute('aria-label','核对草稿差异');dialog.append(node('h2','','核对草稿与服务器差异'));for(const conflict of row.conflicts||[]){const part=node('section','supplier-draft-conflict');part.append(node('strong','',conflict.label),node('p','','我的草稿：'+String(conflict.local||'空白')),node('p','','服务器：'+String(conflict.server||'空白')));const pick=value=>{row.fields[conflict.key]=clone(value);row.conflicts=row.conflicts.filter(item=>item.key!==conflict.key);row.reviewed=false;part.replaceChildren(node('p','',conflict.label+' 已选择'));persist();};part.append(button('保留草稿值',()=>pick(conflict.local)),button('使用服务器值',()=>pick(conflict.server)));dialog.append(part);}dialog.append(button('完成核对',()=>{dialog.close();draw();}));dialog.addEventListener('close',()=>dialog.remove());document.body.append(dialog);dialog.showModal();}
 function drawImagePool(){
  // Unmatched images remain source evidence, never a second association workflow.
  imagePool.hidden=true;imagePool.replaceChildren();
 }
 function draw(){
  drawImagePool();
  [...tabs.children].forEach((tab,index)=>{tab.classList.toggle('active',index===group);tab.setAttribute('aria-pressed',String(index===group));});
  table.replaceChildren();const columns=worksheetColumns.filter(def=>groups[group][1].includes(def.key)),colgroup=node('colgroup'),first=node('col');first.style.width='var(--supplier-index-width,64px)';colgroup.append(first);for(const def of columns){const col=node('col');col.style.width=def.key==='beerName'?'var(--supplier-name-width,'+(widths[def.key]||def.width)+'px)':(widths[def.key]||def.width)+'px';colgroup.append(col);}const last=node('col');last.style.width='var(--supplier-action-width,260px)';colgroup.append(last);table.append(colgroup);
  const head=node('thead'),headers=node('tr');const selectionHead=node('th'),allLabel=node('label','supplier-select-all'),all=node('input');all.type='checkbox';all.dataset.selectAll='true';all.setAttribute('aria-label','全选当前筛选结果（全部记录，无分页）');all.addEventListener('change',()=>selectRows(all.checked));allLabel.append(node('span','','全选'),all);selectionHead.append(allLabel);headers.append(selectionHead);for(const def of columns){const th=node('th',def.key==='beerName'?'catalog-name':''),caption=node('span','supplier-column-caption'),filter=button('▽',()=>filterColumn(def),'supplier-column-filter');th.append(node('small','',String.fromCharCode(65+worksheetColumns.indexOf(def))));filter.setAttribute('aria-label',def.label+'筛选');filter.setAttribute('aria-pressed',String(!!filters[def.key]));caption.append(node('b','',def.label),filter);th.append(caption);const resize=button('↔',()=>{},'supplier-column-resize');resize.setAttribute('aria-label','调整'+def.label+'列宽');resize.title='拖动调整列宽；左右方向键调整，双击恢复默认';const setWidth=value=>{widths[def.key]=Math.max(100,Math.min(900,value));colgroup.children[columns.indexOf(def)+1].style.width=def.key==='beerName'?'var(--supplier-name-width,'+widths[def.key]+'px)':widths[def.key]+'px';layout();};resize.addEventListener('keydown',event=>{if(['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();setWidth((widths[def.key]||def.width)+(event.key==='ArrowRight'?20:-20));}});resize.addEventListener('dblclick',()=>setWidth(def.width));resize.addEventListener('pointerdown',event=>{event.preventDefault();const x=event.clientX,w=widths[def.key]||def.width;resize.setPointerCapture(event.pointerId);const move=e=>setWidth(w+e.clientX-x),stop=()=>{resize.removeEventListener('pointermove',move);resize.removeEventListener('pointerup',stop);resize.removeEventListener('pointercancel',stop);};resize.addEventListener('pointermove',move);resize.addEventListener('pointerup',stop);resize.addEventListener('pointercancel',stop);});th.append(resize);headers.append(th);}headers.append(node('th','catalog-save-column',mode==='import'?'保存状态':'保存与订单'));head.append(headers);table.append(head);
  const body=node('tbody');for(const row of visible()){const tr=node('tr',row.dirty&&!row.saved?'catalog-dirty-row':'');tr.dataset.rowKey=row.key;tr.dataset.worksheetRow=row.id||row.key;const index=node('th'),select=node('input');select.type='checkbox';select.dataset.rowSelect='true';select.checked=!!row.selected;select.disabled=busy||externalBusy||!!uncertain||!!restore||!selectable(row);select.setAttribute('aria-label',rowSelectionName(row.fields));select.addEventListener('change',()=>{row.selected=select.checked;persist();updateSummary();});index.append(node('span','',String(rows.indexOf(row)+1)),select);tr.append(index);
   for(const def of columns){const td=node('td',def.key==='beerName'?'catalog-name':long.has(def.key)?'catalog-long':'');if(def.key==='attachments'){
    const images=node('div','supplier-sheet-images');images.style.setProperty('--supplier-image-height',rowHeight+'px');
    for(const attachment of row.fields.attachments||[]){const wrap=node('div','supplier-saved-image'),link=node('a');link.href='/api/supplier/uploads/'+encodeURIComponent(attachment.id);link.target='_blank';link.rel='noopener noreferrer';link.setAttribute('aria-label','查看'+attachment.name);link.addEventListener('click',event=>{event.preventDefault();previewSheetImage(link.href,attachment.name);});const image=node('img');image.src=link.href;image.alt=attachment.name;image.loading='lazy';link.append(image);wrap.append(link);const remove=button('移除图片',()=>{row.fields.attachments=row.fields.attachments.filter(file=>file.id!==attachment.id);row.dirty=true;row.saved=false;row.reviewed=false;persist();draw();});remove.disabled=!canEdit(row);wrap.append(remove);images.append(wrap);}
    for(const pending of row.pendingImages||[]){const label=node('div','supplier-pending-image'),image=node('img');image.src=pending.dataUrl;image.alt=pending.name||'待保存酒标';const preview=node('a');preview.href=pending.dataUrl;preview.target='_blank';preview.rel='noopener noreferrer';preview.setAttribute('aria-label','查看'+(pending.name||'待保存酒标'));preview.addEventListener('click',event=>{event.preventDefault();previewSheetImage(pending.dataUrl,pending.name||'待保存酒标');});preview.append(image);label.append(preview,node('span','',pending.error||'等待自动保存'));const unlink=button('移除未完成图片',()=>{row.pendingImages=row.pendingImages.filter(value=>value.id!==pending.id);row.dirty=true;row.saved=false;persist();draw();});unlink.disabled=!canEdit(row);label.append(unlink);images.append(label);}
    const upload=node('input');upload.type='file';upload.accept='image/jpeg,image/png,image/webp';upload.hidden=true;upload.setAttribute('aria-label',(row.fields.beerName||'本款')+' 上传酒标图');upload.addEventListener('change',()=>void uploadRowImage(row,upload.files?.[0]));const uploadButton=button((row.fields.attachments||[]).length||(row.pendingImages||[]).length?'添加图片':'上传图片',()=>upload.click());uploadButton.disabled=!canEdit(row);images.append(upload,uploadButton);td.append(images);
   }else{const value=node(long.has(def.key)?'textarea':'input');value.dataset.field=def.key;value.value=row.fields[def.key]||'';value.maxLength=def.maxLength||4000;value.setAttribute('aria-label',`${row.fields.beerName||'未命名酒款'} · ${def.label}`);value.disabled=!canEdit(row)||def.key==='supplierName';if(long.has(def.key)){value.rows=4;value.style.height=rowHeight+'px';}if(['abv','ibu','liters','quotedPrice'].includes(def.key))value.inputMode='decimal';value.addEventListener('input',()=>applyChange(row,def.key,value.value));td.append(value);}tr.append(td);}
   const cell=node('td','catalog-save-column'),controls=node('div','catalog-actions catalog-row-actions'),reviewLabel=node('label','supplier-row-review'),review=node('input');review.type='checkbox';review.dataset.review='true';review.checked=!!row.reviewed;review.disabled=!canEdit(row);review.setAttribute('aria-label',rowReviewName(row.fields));review.addEventListener('change',()=>{row.reviewed=review.checked;persist();updateSummary();});reviewLabel.append(review,node('span','','已核对本款'));controls.append(node('strong','supplier-row-spec',supplierWorksheetSpec(row.fields)));if(mode!=='import')controls.append(reviewLabel);
   const save=button(uncertain?.rowKey===row.key?'重试并核对原保存':row.saved?(row.importReused?'来源已存在':'已自动保存'):row.dirty?(mode==='import'?'重试本款保存':'保存本行'):'已保存',()=>void saveRow(row),'primary-button');save.dataset.save='true';save.disabled=busy||externalBusy||!!restore||row.saved||(!row.dirty&&!uncertain)||!!row.missing||!!row.conflicts?.length||(!!uncertain&&uncertain.rowKey!==row.key);controls.append(save);
   if(row.replayedImages?.length){const supplement=button('补充本次原件酒标',()=>{row.pendingImages=row.replayedImages.map(image=>({...image,error:''}));row.replayedImages=[];row.dirty=true;row.saved=false;row.reviewed=false;persist();draw();void saveRow(row);});supplement.disabled=busy||externalBusy||!!uncertain||!!restore;controls.append(supplement,node('small','','资料库最新图片保持原样；仅在需要补回原件酒标时使用此操作。'));}
   if(onOrder&&row.id){const orderButton=button('选酒创建订单',()=>onOrder({id:row.id,version:row.version,fields:row.fields}));orderButton.disabled=busy||!!uncertain||row.dirty;controls.append(orderButton);}if(onDetails&&row.id){const details=button('图片与完整资料',()=>onDetails({id:row.id,version:row.version,fields:row.fields}));details.disabled=busy||!!uncertain||row.dirty;controls.append(details);}
   if(row.conflicts?.length)controls.append(button('核对恢复差异（'+row.conflicts.length+'项）',()=>resolveConflicts(row)));if(row.importAmbiguous){controls.append(node('small','','多个同名同规格记录待区分，自动来源核对未完成。'));const separate=button('保留为独立来源资料',()=>{row.importAmbiguous=false;row.missing=false;delete row.id;delete row.version;row.error='';persist();draw();void saveMany(true);});separate.disabled=busy||externalBusy||!!uncertain;controls.append(separate);}else if(row.missing)controls.append(node('small','','原记录已不存在，草稿保留；请重新读取并核对。'));
   if(row.versionConflict)controls.append(button('读取最新版本并核对',async()=>{try{const latest=await call('/api/supplier/library');const merged=mergeWorksheetDraft(row,latest.items||[]);Object.assign(row,merged,{versionConflict:false});persist();draw();}catch(error){fail(error.message);}}));
   if(row.dirty&&!uncertain){const discard=button('丢弃本行草稿',()=>{if(!confirm('丢弃本行尚未保存的修改？服务器资料保留。'))return;if(row.id&&row.baseFields){row.fields=clone(row.baseFields);row.dirty=false;row.conflicts=[];row.missing=false;row.reviewed=false;row.error='';}else rows=rows.filter(item=>item!==row);persist();draw();});discard.disabled=busy;controls.append(discard);}
   const missing=missingSupplierBeerFields(row.fields);controls.append(node('small','',row.saved?'已保存并从服务器重新读取':missing.length?'基础资料待补 '+missing.length+' 项，可先保存资料草稿':'基础资料完整'));
   if(row.sharedMaster){const latest=node('details','supplier-shared-master');latest.append(node('summary','','门店共享资料 · 最新保存'),node('p','',row.sharedMaster.name+' · '+(row.sharedMaster.brewery||'')),node('p','',row.sharedMaster.description||'介绍未提供'),node('small','','供应商原资料及历史订单保留；门店共享资料按最新保存显示。'));controls.append(latest);}if(row.sourceRows?.length)controls.append(node('small','supplier-row-source',row.sourceRows.map(ref=>ref.sheet+' · 第'+ref.row+'行').join('；')));if(row.repeated)controls.append(node('small','supplier-row-warning','文件中存在同名同规格，保存前核对是否重复。'));
   if(row.differences?.length){const details=node('details','supplier-row-evidence');details.append(node('summary','',row.differences.length+' 项与原资料不同'));for(const diff of row.differences)details.append(node('p','',`${diff.label}：原「${diff.existing||'空'}」 → 新「${diff.incoming||'空'}」`));controls.append(details);}for(const warning of row.warnings||[])controls.append(node('small','supplier-row-warning',typeof warning==='string'?warning:warning.message||'有来源差异待核对'));if(row.evidence?.length){const details=node('details','supplier-row-evidence');details.append(node('summary','','查看识别来源'));for(const evidence of row.evidence)details.append(node('p','',formatWorksheetEvidence(evidence)));controls.append(details);}const error=showError(row);if(error)controls.append(error);cell.append(controls);tr.append(cell);body.append(tr);
  }if(!body.children.length){const empty=node('td','catalog-empty',query||Object.keys(filters).length?'没有匹配的记录，请调整搜索或清除筛选。':mode==='import'?'识别后的酒款会逐批出现在这里。':'暂无资料，点击“收集一款酒”或导入文件开始。');empty.colSpan=columns.length+2;const tr=node('tr');tr.append(empty);body.append(tr);}table.append(body);updateSummary();activity();
 }
 function exportCsv(){const escaped=value=>'"'+(/^[=+@\-\t\r\n]/.test(value)?"'":'')+value.replaceAll('"','""')+'"',data=[worksheetColumns.map(d=>d.label),...visible().map(row=>worksheetColumns.map(d=>d.key==='attachments'?(row.fields.attachments||[]).map(a=>a.name).join('；'):String(row.fields[d.key]||'')))],url=URL.createObjectURL(new Blob(['\uFEFF'+data.map(line=>line.map(escaped).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'})),link=node('a');link.href=url;link.download='供应商酒款资料工作表.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);notice.textContent='已导出当前筛选结果，包含本页未保存的编辑值；导出不代表已保存至服务器。';}
 actions.append(button('导出当前工作表',exportCsv));if(onImport)actions.append(button('导入酒款资料',onImport));if(onReload)actions.append(button('重新载入',onReload));if(mode==='library')actions.append(button('收集一款酒',()=>{const row={key:crypto.randomUUID(),fields:cleanFields({supplierName:getIdentity().name}),dirty:true,selected:false,reviewed:false};rows.unshift(row);query='';search.value='';filters={};group=0;persist();draw();scroll.scrollTop=scroll.scrollLeft=0;table.querySelector('textarea')?.focus();},'primary-button'));
 const heightLabel=node('label','supplier-row-height','行高'),height=node('select');height.setAttribute('aria-label','工作表行高');for(const n of [112,160,240,360,480]){const option=node('option','',n+' px');option.value=n;height.append(option);}height.value=rowHeight;height.addEventListener('change',()=>{rowHeight=Number(height.value);layout();draw();});heightLabel.append(height);actions.append(heightLabel,button('清除全部筛选',()=>{filters={};query='';search.value='';draw();}));
 search.addEventListener('input',()=>{query=search.value;draw();});scroll.addEventListener('focusin',event=>{if(!event.target.closest('td'))return;event.target.scrollIntoView({block:'nearest',inline:'nearest'});});
 function setRows(items){
  rows=items.map(item=>({...item,key:crypto.randomUUID(),fields:cleanFields(item.fields),baseFields:cleanFields(item.fields),dirty:mode==='import',selected:false,reviewed:false,saved:false,...(item.matches?.length===1?{id:item.matches[0].id,version:item.matches[0].version}:{})}));
  try{
   const saved=JSON.parse(localStorage.getItem(storageKey)||'null');
   if(saved?.v===1&&saved.scope===scope&&Array.isArray(saved.rows)&&saved.rows.length){
    restore=saved;recovery.hidden=false;
    const recover=button('恢复草稿并核对最新资料',async()=>{
     recover.disabled=true;
     try{
      const latest=mode==='import'?(await call('/api/supplier/library')).items||[]:items;
      if(!current())return;
      const pending=restore.pending||null;importImages=Array.isArray(restore.images)?restore.images:[];
      const restored=restore.rows.map(row=>{
       const draft={...row,key:row.key||crypto.randomUUID(),fields:cleanFields(row.fields),reviewed:false};
       // A result-unknown mutation must retry its original key and payload before
       // any version merge; the server's idempotency record owns that outcome.
       return pending?.rowKey===draft.key?{...draft,conflicts:[],missing:false}:mergeWorksheetDraft(draft,latest);
      });
      const ids=new Set(restored.map(row=>row.id).filter(Boolean));
      rows=[...restored,...rows.filter(row=>!ids.has(row.id))];
      uncertain=pending;restore=null;recovery.hidden=true;persist();draw();if(mode==='import')await saveMany(true,{automatic:true});
     }catch(error){fail('草稿仍保留，最新资料读取失败：'+error.message);recover.disabled=false;}
    });
    recovery.replaceChildren(node('strong','','找到本账号尚未保存的工作表草稿'),node('p','',saved.rows.length+' 行 · '+new Date(saved.at).toLocaleString('zh-CN')),recover,button('丢弃这份本机草稿',()=>{if(saved.pending)return fail('有结果未知的原保存，请先恢复草稿并重试核对原请求。');if(!confirm('丢弃本账号这份未保存草稿？服务器资料保留。'))return;restore=null;localStorage.removeItem(storageKey);recovery.hidden=true;draw();}));
   }
  }catch{fail('本机草稿暂时无法读取，请保留页面并检查浏览器存储。');}
  draw();
 }
 async function appendCandidates(items,sourceHash=''){
  if(restore)throw Error('请先恢复或丢弃原有识别草稿，再重新开始识别。');
  for(const item of items){
   const sourceKey=JSON.stringify([sourceHash,(item.sourceRows||[]).map(ref=>[ref.id||'',ref.sheet,ref.row]).sort()]);
   if(rows.some(row=>row.sourceKey===sourceKey))continue;
   seenCandidateKeys.add(sourceKey);const fields=cleanFields(item.fields),match=item.matches?.length===1?item.matches[0]:null;
   const pendingImages=(item.pendingImages||[]).map(image=>({...image,save:true}));
   rows.push({...item,sourceKey,sourceHash,key:crypto.randomUUID(),fields,pendingImages,baseFields:cleanFields(item.baseFields||{}),dirty:true,selected:false,reviewed:false,...(match?{id:match.id,version:match.version}:{}),...(item.matches?.length>1?{importAmbiguous:true,missing:true,warnings:[...(item.warnings||[]),'存在多个资料匹配，将先按本文件原表来源核对；未确定前不合并或覆盖。']}:{})});
  }
  persist();draw();await saveMany(true,{automatic:true});
  return importSummary();
 }
 function importSummary(){return {total:rows.length,saved:rows.filter(row=>row.saved).length,pending:rows.filter(row=>row.dirty&&!row.saved).length,unknown:!!uncertain,storageFailed};}
 function safeToLeave(){if(batchBusy||busy||uncertain){tell('请先重试核对结果未知的原保存。');return false;}if(changed()&&!confirm(storageFailed?'有未完成资料且本机草稿未能保存。离开后请重新导入同一原件恢复，确认离开？':'工作表有未保存资料，草稿已尝试保存在本浏览器，确认离开？'))return false;return true;}
 return {root,setRows,appendCandidates,importSummary,setImportImages(items){importImages=items.filter(image=>image&&typeof image.id==='string'&&typeof image.dataUrl==='string').map(image=>({...image,save:true}));persist();draw();},resetImport(){rows=[];importImages=[];query='';search.value='';filters={};group=0;seenCandidateKeys.clear();try{localStorage.removeItem(storageKey+':seen');}catch{}persist();draw();},setExternalBusy:value=>{externalBusy=value;draw();},safeToLeave,hasDraft:()=>!!restore,hasDirty:changed,isPending:()=>batchBusy||busy||!!uncertain,canRefresh:()=>!restore&&!batchBusy&&!busy&&!uncertain&&!changed(),setNotice:message=>{notice.textContent=message;},getRows:()=>rows};
}
