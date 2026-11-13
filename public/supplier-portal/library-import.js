import {createSupplierWorksheet,worksheetColumns} from './worksheet.js';

export async function readImportEvents(response,onEvent,signal){
 if(!response.ok){let data;try{data=await response.json();}catch{}const error=Error(data?.message||'资料整理暂时无法完成，请保留原件重试');error.status=response.status;throw error;}
 if(!response.headers.get('content-type')?.includes('ndjson')||!response.body)throw Error('识别回执格式无法核对，未自动保存任何资料');
 const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',complete=false;
 async function line(text){if(!text.trim())return;let event;try{event=JSON.parse(text);}catch{throw Error('部分识别回执无法读取，已收到的资料保留，请核对后重试');}if(!event||typeof event!=='object'||!['start','progress','candidates','complete','error'].includes(event.type))throw Error('识别回执类型无效');if(event.type==='error'){await onEvent(event);const error=Error(event.message||'部分资料识别失败，已收到的内容保留');error.resumeAvailable=event.resumeAvailable===true;throw error;}if(event.type==='complete')complete=true;await onEvent(event);}
 try{while(true){signal?.throwIfAborted();const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});if(buffer.length>2*1024*1024)throw Error('识别回执过大，请保留原件并拆分重试');let next;while((next=buffer.indexOf('\n'))>=0){await line(buffer.slice(0,next));buffer=buffer.slice(next+1);}}buffer+=decoder.decode();if(buffer.trim())await line(buffer);if(!complete)throw Error('连接结束前未收到完整回执，已收到的部分资料保留，不能视为全表识别完成。');}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

export function createLibraryImporter({call,node,tell,input,button,panel,getIdentity,checkIdentity,onActivity=()=>{},onBack}){
 let active=null,prepared=null,approved=new Set(),associations=new Map(),sheet=null,phase='idle',attempt=0,cancelPromise=null;
 const scope=getIdentity().scopeId;
 const preparedKey='taproom:supplier-import-prepared:v1:'+scope;
 try{const saved=JSON.parse(localStorage.getItem(preparedKey)||'null');if(saved?.importId&&saved.scope===scope){prepared={...saved,recoverOnly:true};approved=new Set(saved.approvedImageIds||[]);associations=new Map((saved.imageAssignments||[]).map(item=>[item.imageId,item.rowId]));}}catch{}
 panel.replaceChildren(node('h2','','导入酒款资料 · 分析后自动保存'),node('p','management-description','先读取 Excel、CSV 或 TSV 并查看分析范围；开始分析后，文字、单桶价格与明确归属的酒标图会自动保存到本供应商资料库。'));
 const [fileLabel,file]=input('选择供应商酒款资料','','file');file.accept='.xlsx,.csv,.tsv';panel.append(fileLabel,node('p','management-description','支持不超过 256 MB 的文件。隐藏工作表不自动导入；联系方式与订单数量不发送模型。报价须有明确的币种和单桶计价依据，不明确时保留来源待核对。'));
 const actions=node('div','management-toolbar'),prepareButton=button('读取原件并准备核对',()=>void prepare(),'primary-button'),cancel=button('取消本次处理',()=>{if(active)active.abort();else void cancelPrepared();});cancel.hidden=true;const resume=button('继续未完成批次（沿用已批准范围）',()=>void recognize({checked:true}),'primary-button');resume.hidden=true;actions.append(prepareButton,cancel,resume);if(onBack)actions.append(button('返回完整资料工作表',onBack));panel.append(actions);
 const status=node('p','recognition-status');status.role='status';const issue=node('p','management-warning');issue.role='alert';issue.hidden=true;const preview=node('section','supplier-import-preview');preview.setAttribute('aria-label','模型发送范围与图片核对');preview.hidden=true;const ignoredRegion=node('section','supplier-import-ignored');ignoredRegion.setAttribute('aria-label','未生成酒款候选的原表行');ignoredRegion.hidden=true;panel.append(status,issue,preview,ignoredRegion);
 const holder=node('div');panel.append(holder);sheet=createSupplierWorksheet({node,button,call,tell,getIdentity,mode:'import',onActivity:activity=>{onActivity(activity);queueMicrotask(()=>{if(sheet)state();});}});holder.append(sheet.root);sheet.setRows([]);
 const current=()=>scope===getIdentity().scopeId&&panel.isConnected&&getIdentity().scopeId===scope;
 const state=()=>{prepareButton.disabled=!!active||!!cancelPromise||sheet.hasDraft();file.disabled=!!active||!!cancelPromise;cancel.hidden=!active&&!prepared;cancel.disabled=!!cancelPromise;resume.hidden=!prepared?.started||phase==='complete'&&!sheet.hasDirty();resume.disabled=!!active||!!cancelPromise;cancel.textContent=active?'取消本次处理':'取消已准备文件';onActivity({pending:!!active||sheet.isPending(),dirty:sheet.hasDirty()});};
 function persistPrepared(){try{if(prepared)localStorage.setItem(preparedKey,JSON.stringify({scope,importId:prepared.importId,sourceName:prepared.sourceName,expiresAt:prepared.expiresAt,started:prepared.started===true,sourceHash:prepared.sourceHash,images:prepared.images,fieldPreview:prepared.fieldPreview,summary:prepared.summary,approvedImageIds:[...approved],imageAssignments:[...associations].map(([imageId,rowId])=>({imageId,rowId}))}));else localStorage.removeItem(preparedKey);}catch{issue.textContent='本机恢复记录保存失败，分析和服务器保存仍可继续。请保留此页；离开后可重新导入同一原件核对已保存结果。';issue.hidden=false;}}
 async function authorizedFetch(options){await checkIdentity(options.signal);if(!current())throw Error('账号已变化，请重新进入');const response=await fetch('/api/supplier/library/import',{cache:'no-store',credentials:'same-origin',...options});if(response.status===401){await checkIdentity(options.signal);throw Error('登录已失效，请重新登录');}await checkIdentity(options.signal);if(!current())throw Error('登录或权限已变化，请重新进入');return response;}
 async function prepare(){
  if(active)return;if(sheet.hasDraft())return tell('请先恢复或丢弃原有识别草稿');const selected=file.files?.[0];if(!selected)return tell('请选择原文件');if(!selected.size||selected.size>256*1024*1024)return tell('文件须大于0且不超过256MB');if(!/\.(xlsx|csv|tsv)$/i.test(selected.name))return tell('请选择 .xlsx、CSV 或 TSV 文件');
  if(sheet.hasDirty())return tell('请先重试未完成的保存，或保留原件后处理剩余问题，再导入另一份文件');
  if(prepared&&!await cancelPrepared())return;
  const ticket=++attempt;active=new AbortController();phase='preparing';ignoredRegion.replaceChildren();ignoredRegion.hidden=true;approved.clear();associations.clear();preview.replaceChildren();preview.hidden=true;issue.hidden=true;status.textContent='正在本软件读取表格、单位和图片位置，尚未发送给模型…';state();
  try{const response=await authorizedFetch({method:'POST',signal:active.signal,headers:{'Content-Type':'application/octet-stream','X-Supplier-File-Name':encodeURIComponent(selected.name),'X-Supplier-Model-Consent':'false'},body:selected});let data;try{data=await response.json();}catch{throw Error('准备结果无法读取，请重新选择原件');}if(!response.ok){const error=Error(data.message||'原件读取失败');error.status=response.status;throw error;}if(!data.prepared||typeof data.importId!=='string'||!Array.isArray(data.images))throw Error('准备结果不完整，请保留原件重试');if(!current()||ticket!==attempt)return;prepared=data;sheet.resetImport();for(const image of prepared.images){const source=(prepared.fieldPreview||[]).find(row=>image.rowId?row.id===image.rowId:row.sheet===image.sheet&&row.row===image.row);associations.set(image.id,source?.id||image.rowId||'');if(source?.id||image.rowId)approved.add(image.id);}sheet.setImportImages(prepared.images);persistPrepared();drawPreview();phase='prepared';status.textContent='原件已读取；请查看下方分析范围，开始后将自动保存，无需逐款确认。';}
  catch(error){if(!current())return;issue.textContent=error.name==='AbortError'?'已取消读取，尚未调用模型或保存资料。':error.message;issue.hidden=false;status.textContent='准备未完成';}
  finally{if(ticket===attempt){active=null;state();}}
 }
 function drawPreview(){
  preview.replaceChildren(node('h3','','查看分析范围'));preview.hidden=false;
  const summary=prepared.summary||{},fieldPreview=prepared.fieldPreview||prepared.textPreview||prepared.preview||summary.sanitizedRowsPreview;
  const summaryLabels={productRows:'酒款记录',rowCount:'酒款记录',imageCount:'酒标图',unmatchedImages:'归属待核对图片',skippedImages:'未纳入图片（可补传）',totalBatches:'分批数',excludedColumnCount:'已排除联系方式等列'};
  const summaryText=[];for(const [key,label]of Object.entries(summaryLabels))if(summary[key]!==undefined)summaryText.push(label+'：'+summary[key]);
  if(summaryText.length)preview.append(node('p','management-description',summaryText.join(' · ')));
  if(summary.skippedHiddenSheets?.length)preview.append(node('p','management-warning','未导入隐藏工作表：'+summary.skippedHiddenSheets.join('、')));
  for(const warning of summary.warnings||[])preview.append(node('p','management-warning',typeof warning==='string'?warning:warning.message||'部分原件内容待核对'));
  if(Array.isArray(fieldPreview)){
   const region=node('div','supplier-import-field-preview');region.tabIndex=0;region.setAttribute('role','region');region.setAttribute('aria-label','将分析并自动保存的酒款字段与酒标图');
   const table=node('table');table.setAttribute('aria-label','待分析酒款资料');
   const hidden=new Set(['supplierName','contactName','contactPhone','wechat','attachments']);
   const columns=worksheetColumns.filter(def=>!hidden.has(def.key)&&fieldPreview.some(row=>Object.hasOwn(row.fields||{},def.key)));
   const head=node('thead'),header=node('tr');header.append(node('th','','酒标图'));for(const def of columns)header.append(node('th','',def.label));head.append(header);table.append(head);
   const body=node('tbody');
   for(const row of fieldPreview){
    const line=node('tr'),source=node('th');source.dataset.sourceRowId=row.id;source.title=(row.sheet||'原表')+' · 第'+row.row+'行';
    const pictures=node('div','supplier-preview-images');
    for(const image of prepared.images.filter(image=>associations.get(image.id)===row.id)){
     const card=node('div','supplier-import-image-card'),picture=node('img');picture.alt=row.fields?.beerName||'酒标图';picture.loading='lazy';if(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image.dataUrl||''))picture.src=image.dataUrl;card.append(picture);pictures.append(card);
    }
    const upload=node('input');upload.type='file';upload.accept='image/jpeg,image/png,image/webp';upload.hidden=true;upload.setAttribute('aria-label',(row.fields?.beerName||'第'+row.row+'行')+' 上传酒标图');
    upload.addEventListener('change',()=>void addPreviewImage(row,upload.files?.[0]));source.append(pictures,upload,button('上传图片',()=>upload.click()));
    line.append(source);for(const def of columns){const value=row.fields?.[def.key];line.append(node('td','',value===undefined||value===null||value===''?'未提供':String(value)));}body.append(line);
   }
   table.append(body);region.append(table);preview.append(node('p','management-description','全部 '+fieldPreview.length+' 条。酒标图按原表行自动归属；补传图片会随对应酒款保存。横向滚动查看单桶价格等字段，原表位置保留在来源详情。'),region);
  }else preview.append(node('p','management-warning','分析字段预览无法读取，请重新准备原件。'));
  const unmatched=(prepared.images||[]).filter(image=>!associations.get(image.id));
  if(unmatched.length)preview.append(node('p','management-warning',unmatched.length+' 张图片没有可靠原表归属，保留在原件中，未发送模型或混入其他酒款。可在对应行上传正确酒标。'));
  const consentLabel=node('label','consent'),consent=node('input');consent.type='checkbox';
  consentLabel.append(consent,node('span','','同意将以上酒款字段、明确报价及原表已关联酒标图发送至腾讯云 TokenHub / DeepSeek Flash 分析，并自动保存到本供应商资料库。补传图片仅保存，不另发模型；门店正式采用仍需原流程核对。'));
  const send=button('开始分析并自动保存',()=>void recognize(consent),'primary-button');send.disabled=!Array.isArray(fieldPreview)||!fieldPreview.length;preview.append(consentLabel,send);
 }
 async function addPreviewImage(row,file){
  if(!file||active)return;
  if(!/^image\/(jpeg|png|webp)$/.test(file.type)||!file.size||file.size>12*1024*1024)return tell('请选择不超过12MB的 JPG、PNG 或 WebP 图片');
  try{
   const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('图片读取失败，请重新选择'));reader.readAsDataURL(file);});
   const sameRow=prepared.images.filter(image=>associations.get(image.id)===row.id);
   if(sameRow.length>=2){const replaced=sameRow.at(-1);prepared.images=prepared.images.filter(image=>image.id!==replaced.id);associations.delete(replaced.id);approved.delete(replaced.id);}
   const image={id:'manual-'+crypto.randomUUID(),name:file.name,dataUrl,sheet:row.sheet,row:row.row,rowId:row.id,manual:true};
   prepared.images.push(image);associations.set(image.id,row.id);sheet.setImportImages(prepared.images);persistPrepared();drawPreview();
  }catch(error){tell(error.message);}
 }
 async function recognize(consent){
  if(active||!prepared)return;if(!consent.checked)return tell('请确认资料范围和模型调用');if(sheet.hasDraft())return tell('请先恢复或丢弃旧识别草稿');
  const ticket=++attempt,controller=new AbortController();prepared.started=true;persistPrepared();active=controller;phase='recognizing';issue.hidden=true;preview.querySelectorAll('input,button,select').forEach(control=>control.disabled=true);status.textContent='正在调用 DeepSeek Flash；已分析资料将逐批自动保存。取消会保留成功项和未完成项。';sheet.setExternalBusy(true);state();let received=0;
  try{const response=await authorizedFetch({method:'POST',signal:controller.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({importId:prepared.importId,consent:true,approvedImageIds:[...approved],imageAssignments:[...associations].filter(([id])=>!prepared.images?.find(image=>image.id===id)?.manual).map(([imageId,rowId])=>({imageId,rowId}))})});await readImportEvents(response,async event=>{if(!current()||ticket!==attempt)throw Error('账号或页面已变化，已停止接收资料');if(event.type==='start'&&event.sourceHash){prepared.sourceHash=event.sourceHash;persistPrepared();}if(event.type==='error'){prepared.started=true;persistPrepared();}if(event.type==='progress'||event.type==='start')status.textContent=event.message||'正在识别第 '+(event.batch||0)+' / '+(event.totalBatches||'?')+' 批…';if(event.type==='candidates'){await checkIdentity(controller.signal);if(!current())throw Error('账号已变化');if(!Array.isArray(event.candidates))throw Error('候选回执无法核对');received+=event.candidates.length;await sheet.appendCandidates(event.candidates.map(candidate=>({...candidate,pendingImages:(prepared.images||[]).filter(image=>(candidate.sourceRows||[]).some(ref=>associations.get(image.id)?ref.id===associations.get(image.id):!image.rowId&&ref.sheet===image.sheet&&ref.row===image.row)).map(image=>({...image,save:true}))})),event.sourceHash||prepared.sourceHash||prepared.importId);const summary=sheet.importSummary();status.textContent='已分析 '+received+' 款 · 已保存并重新读取 '+summary.saved+' 款 · 未完成 '+summary.pending+' 款，正在继续…';}if(event.type==='complete'){phase='complete';const ignored=Array.isArray(event.summary?.ignoredRows)?event.summary.ignoredRows:[],candidateCount=Number.isSafeInteger(event.summary?.candidateCount)?event.summary.candidateCount:received;const saved=sheet.importSummary();status.textContent='分析已结束：'+candidateCount+' 款 · 已保存并重新读取 '+saved.saved+' 款 · 未完成 '+saved.pending+' 款 · 未生成资料 '+ignored.length+' 行。'+(saved.pending?'成功项已进入资料库，未完成项保留，可在下方重试。':'可直接返回资料库查看和编辑。');ignoredRegion.replaceChildren();ignoredRegion.hidden=!ignored.length;if(ignored.length){const list=node('ol');for(const row of ignored)list.append(node('li','',(row.sheet||'原表')+' · 第'+(row.row||'?')+'行：'+(typeof row.reason==='string'&&row.reason.trim()?row.reason:'未提供明确原因，请对照原件核对')));ignoredRegion.append(node('h3','','未生成候选的原表行 · '+ignored.length+' 条'),node('p','management-description','以下原表行未生成酒款候选，未保存到资料库；请按原因对照原件核对。'),list);}if(event.summary?.skippedHiddenSheets?.length)status.textContent+=' 隐藏页未导入：'+event.summary.skippedHiddenSheets.join('、');sheet.setNotice(status.textContent);}},controller.signal);if(phase==='complete'&&!sheet.hasDirty())await cancelPrepared(true);}
  catch(error){if(!current())return;phase='partial';const summary=sheet.importSummary();issue.textContent=(error.name==='AbortError'?'已取消后续分析。':error.message+'。')+'已分析 '+received+' 款，已保存并重新读取 '+summary.saved+' 款，未完成 '+summary.pending+' 款；成功项保留，未完成项可重试，不能视为全表完成。';issue.hidden=false;status.textContent='部分完成 · 可恢复';}
  finally{controller.abort();if(ticket===attempt){active=null;sheet.setExternalBusy(false);if(phase==='complete'||received){preview.hidden=true;}else{preview.hidden=true;status.textContent+='，请取消已准备文件或重新读取原件后重试。';}state();}}
 }
 async function cancelPrepared(preserveStatus=false){if(!prepared)return true;if(sheet.hasDirty()){issue.textContent='还有未完成资料，原件与识别缓存保留。请先重试保存，或明确丢弃对应未保存行，再取消准备文件；已保存项仍在资料库。';issue.hidden=false;return false;}if(cancelPromise)return cancelPromise;const original=prepared;cancelPromise=(async()=>{try{await call('/api/supplier/library/import',{method:'POST',body:{importId:original.importId,cancel:true,approvedImageIds:[]}});prepared=null;approved.clear();preview.hidden=true;persistPrepared();if(!preserveStatus)status.textContent='已取消准备并移除临时原件与识别缓存；下方候选和已保存资料保留。';return true;}catch(error){if([404,410].includes(error.status)){prepared=null;persistPrepared();preview.hidden=true;status.textContent='原准备会话已失效，可重新读取原件。';return true;}issue.textContent='未能确认临时文件已取消：'+error.message+'。准备标识仍保留，请重试取消。';issue.hidden=false;return false;}finally{cancelPromise=null;state();}})();state();return cancelPromise;}
 if(prepared?.recoverOnly)status.textContent='找到尚未结束的准备文件「'+(prepared.sourceName||'原件')+'」。可恢复本机候选后继续未完成批次，或取消后重新读取；不会自动向模型发送。';
 state();return {async safeToLeave(){if(active){tell('请先取消本次读取或识别，再离开页面。');return false;}if(!sheet.safeToLeave())return false;if(prepared&&!prepared.started)return await cancelPrepared();return true;},canRefresh:()=>!active&&!cancelPromise&&sheet.canRefresh(),isPending:()=>!!active||!!cancelPromise||sheet.isPending(),hasDirty:()=>sheet.hasDirty()};
}
