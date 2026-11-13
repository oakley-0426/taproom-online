import {
  SUPPLIER_FIELD_DEFINITIONS,
  normalizeSupplierFields,
  validateSupplierOrderFields,
  duplicateSupplierItems,
  supplierOrderReviewFields,
  supplierOrderMaterialScope,
} from './contracts/integration-contract.mjs';
import {installManagement} from './management.js';

// Supplier-only UI. Every protected action is authorized again by the server.
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const id = prefix => `${prefix}-${crypto.randomUUID()}`;
const clone = value => structuredClone(value);
const CONTACT_FIELDS = ['supplierName', 'contactName', 'contactPhone', 'wechat'];
const MAX_BEERS = 20;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const NEXT_LABELS = ['核对本次订单', '核对本次订单', '核对本次订单', '确认提交订单'];
const form = $('#intake-form');
const controls = $$('[name]', form);
const inputByName = new Map(controls.map(input => [input.name, input]));
const fieldSteps = new Map(controls.map(input => [input.name, Number(input.closest('[data-panel]').dataset.panel)]));
const fieldDefinitions = new Map(SUPPLIER_FIELD_DEFINITIONS.map(field => [field.key, field]));
const attachmentUrls = [];
const reviewUrls = [];
let database;
let state;
let revision = 0;
let savedRevision = -1;
let saveTimer;
let toastTimer;
let saveChain = Promise.resolve(true);
let submitting = false;
let uploading = false;
let supplierIdentity;
let sessionValid = false;
let databaseName;
let recognizing = false;
let recognizingDocument = null;
let management;
let adopting = false;
let checkingFiles = false;
const documentUrls = [];

function operationLocked() {
  return submitting || uploading || recognizing || adopting || checkingFiles || !!state?.pendingSubmission || !!state?.pendingLibrarySave;
}

function renderOperationControls() {
  const locked = operationLocked();
  controls.forEach(input => { input.disabled = locked; });
  for (const selector of ['#image-input', '#order-input', '#document-number', '#submission-consent', '#previous-step', '#next-step', '#update-library-info']) $(selector).disabled = locked;
  $$('.step, .beer-select, .beer-remove, .attachment-remove, .image-retry, .order-document-actions button, .order-adopt').forEach(button => { button.disabled = locked; });
  $$('.order-candidate input').forEach(input => { input.disabled = locked || input.closest('.order-candidate').classList.contains('excluded'); });
  $('#add-beer').disabled = locked || state.beers.length >= MAX_BEERS;
}

function makeBeer(contact = {}) {
  return { id: id('beer'), fields: normalizeSupplierFields({...contact,supplierName:supplierIdentity?.name || ''}), files: [], materialConsent: false, furthestStep: 0 };
}

function freshState() {
  const beer = makeBeer();
  return { orderMode: null, version: 2, materialOrderId:id('material-order'), orderMaterialPermission:null, beers: [beer], activeId: beer.id, step: 0, submissionConsent: false, lastReceipt: null, receiptFingerprint: '', orderDocuments:[],documentNumber:'',requestFingerprint:'',requestKey:'',pendingSubmission:null,unresolvedSubmissions:[],savedAt: null, showSuccess: false };
}

function currentBeer() {
  return state.beers.find(beer => beer.id === state.activeId) || state.beers[0];
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function tell(message) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 4200);
}

function setSaveStatus(message, failed = false) {
  const status = $('#draft-status');
  status.textContent = message;
  status.classList.toggle('draft-failed', failed);
}

function clearError() {
  $('#form-error').hidden = true;
  $('#form-error').textContent = '';
  $$('[aria-invalid="true"]', form).forEach(input => input.removeAttribute('aria-invalid'));
}

function showError(message, field) {
  $('#form-error').textContent = message;
  $('#form-error').hidden = false;
  const input = inputByName.get(field) || (field === 'attachments' ? $('#image-input') : null);
  if (input) {
    input.setAttribute('aria-invalid', 'true');
    input.focus({ preventScroll: true });
    input.closest('.field, .drop-zone')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  } else $('#form-error').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function materialScopeFingerprint() {
  return JSON.stringify({order:state.returnedSubmissionId||state.materialOrderId,documentNumber:state.documentNumber||'',materials:state.beers.flatMap((beer,itemIndex)=>{const files=[...(beer.remoteAttachments||[]),...beer.files];return files.length?[{itemIndex,beerId:beer.id,identity:['beerName','brewery','liters','packageSpec','productVersion'].map(key=>beer.fields[key]||''),files:files.map(file=>[file.id||file.localId,file.name,file.type,file.size]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))}]:[];})});
}
function hasOrderImages(){return state.beers.some(beer=>beer.files.length||beer.remoteAttachments?.length);}
function materialConsentCurrent(){return !!state.orderMaterialPermission?.confirmed&&state.orderMaterialPermission.scope===materialScopeFingerprint();}
function renderMaterialConsent(){
  const hasImages=hasOrderImages(),input=$('#submission-consent');
  if(state.orderMaterialPermission?.confirmed&&!materialConsentCurrent()){state.orderMaterialPermission=null;state.materialConsentChanged=true;state.submissionConsent=false;}
  input.checked=!!state.submissionConsent&&(!hasImages||materialConsentCurrent());
  const status=$('#material-consent-status');status.hidden=!hasImages;status.textContent=input.checked?'已确认本单当前全部图片素材。':state.materialConsentChanged?'本单素材或酒款已变更，请在此重新确认。':'仅需在这里确认一次，覆盖本单当前全部酒款图片。';
}
function orderMaterialPermission(){return {confirmed:materialConsentCurrent(),materials:supplierOrderMaterialScope(state.beers.map(beer=>({fields:normalizeSupplierFields(beer.fields)})))};}
function previewOrderImage(image,name){$('#order-image-preview').src=image.src;$('#order-image-preview').alt=name;$('#order-image-caption').textContent=name;$('#order-image-dialog').showModal();}
function imagePreviewButton(image,name){const button=node('button','attachment-preview');button.type='button';button.setAttribute('aria-label','查看大图 '+name);button.append(image);button.addEventListener('click',()=>previewOrderImage(image,name));return button;}

function changed({ consent = false } = {}) {
  revision += 1;
  renderMaterialConsent();
  state.showSuccess = false;
  if (!consent) {
    state.submissionConsent = false;
    $('#submission-consent').checked = false;
  }
  setSaveStatus('草稿有修改，正在等待保存');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { void saveDraft(); }, 450);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('preview');
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error || Error('IndexedDB unavailable'));
    request.onblocked = () => reject(Error('请关闭其他预览页面后重试'));
  });
}

function databaseRequest(mode, action) {
  return new Promise((resolve, reject) => {
    if (!database) return reject(Error('浏览器本机存储不可用'));
    const transaction = database.transaction('preview', mode);
    const request = action(transaction.objectStore('preview'));
    let result;
    if (request) request.onsuccess = () => { result = request.result; };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error || Error('本机保存被中断'));
    transaction.onerror = () => reject(transaction.error || Error('本机存储不可用或空间不足'));
  });
}

function saveDraft(explicit = false) {
  clearTimeout(saveTimer);
  const snapshot = clone(state);
  const savingRevision = revision;
  snapshot.savedAt = new Date().toISOString();
  setSaveStatus('正在保存到本机…');
  saveChain = saveChain.catch(() => false).then(async () => {
    try {
      await databaseRequest('readwrite', store => store.put(snapshot, 'active-draft'));
      savedRevision = savingRevision;
      state.savedAt = snapshot.savedAt;
      if (savingRevision === revision) setSaveStatus(`已保存到本机 · ${new Date(snapshot.savedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`);
      if (explicit) tell('当前供应商的草稿和图片副本已保存在本机');
      return true;
    } catch (error) {
      setSaveStatus('本机保存失败，请保留当前页面', true);
      if (explicit) tell('保存失败：浏览器存储不可用或空间不足，请保留当前页面');
      return false;
    }
  });
  return saveChain;
}

function fillForm() {
  clearError();
  const beer = currentBeer();
  controls.forEach(input => { input.value = beer.fields[input.name] || ''; });
  renderMaterialConsent();
  $('#submission-consent').checked = state.submissionConsent;
  $('#description-count').textContent = `${(beer.fields.description || '').length} / 4000`;
  $('#account-label').textContent = supplierIdentity.name;
  $('#document-number').value=state.documentNumber || '';
  state.beers.forEach(item=>{item.fields.supplierName=supplierIdentity.name;});
  inputByName.get('supplierName').value=supplierIdentity.name;
  renderOrderDocuments();
  renderSidebar();
  renderImages();
  renderStep();
  renderLibraryFields();
  renderOperationControls();
  $('#save-library-beer').textContent=state.pendingLibrarySave?'重试并核对酒款库保存':'保存酒款资料库';
}

function renderLibraryFields(){
  const beer=currentBeer(),expanded=!!beer.updateInformation;
  $('#library-context').hidden=false;
  $('#update-library-info').checked=expanded;
  $('#library-context-label').textContent=beer.libraryId?`${beer.fields.beerName} · 资料版本 ${beer.libraryVersion} · 本次仅核对采购信息${beer.libraryQuoteHint?' · '+beer.libraryQuoteHint:''}`:'新酒款 · 先填写本次订单，完整资料可稍后补充';
  const orderFields=['beerName','packageSpec','liters','orderedCount','quotedPrice','expectedArrivalDate','notes'];
  controls.forEach(input=>{const field=input.closest('.field');if(field)field.hidden=!expanded&&!orderFields.includes(input.name);});
  form.classList.toggle('library-compact',!expanded);
  $('#save-library-beer').hidden=!expanded&&!state.pendingLibrarySave;
  renderMaterialConsent();
  renderOrderAmount();
}
function renderOrderAmount(){
  const amount=$('#order-amount');if(!amount)return;
  const fields=currentBeer().fields,quantity=Number(fields.orderedCount),price=Number(fields.quotedPrice);
  amount.textContent=quantity>0&&price>0?'本款金额 ¥ '+(Math.round(price*100)*quantity/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}):'填写数量与单桶价格后计算金额';
}

function renderSidebar() {
  const list = $('#beer-list');
  list.replaceChildren();
  state.beers.forEach((beer, index) => {
    const item = node('div', `beer-item beer-list-item${beer.id === state.activeId ? ' active selected' : ''}`);
    const select = node('button', 'beer-select');
    select.type = 'button';
    select.textContent = beer.fields.beerName || `待填写酒款 ${index + 1}`;
    select.setAttribute('aria-pressed', String(beer.id === state.activeId));
    select.addEventListener('click', () => {
      if (submitting || uploading || recognizing || state.pendingSubmission) return tell('请等待当前操作完成');
      state.activeId = beer.id;
      state.showSuccess = false;
      clearError();
      revision += 1;
      fillForm();
      void saveDraft();
    });
    item.append(node('span', 'beer-index', String(index + 1).padStart(2, '0')), select);
    if (state.beers.length > 1) {
      const remove = node('button', 'beer-remove', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', `删除${beer.fields.beerName || `第${index + 1}款酒`}`);
      remove.addEventListener('click', () => {
        if (submitting || uploading || recognizing || state.pendingSubmission) return;
        if (!confirm(`删除“${beer.fields.beerName || `第${index + 1}款酒`}”及其本机图片？`)) return;
        state.beers = state.beers.filter(item => item.id !== beer.id);
        if (state.activeId === beer.id) state.activeId = state.beers[0].id;
        changed();
        fillForm();
        void saveDraft();
      });
      item.append(remove);
    }
    list.append(item);
  });
  $('#beer-count').textContent = `${state.beers.length} 款`;
  renderOperationControls();
  $('#active-beer-label').textContent = `正在填写 · 第 ${state.beers.indexOf(currentBeer()) + 1} 款`;
}

function renderStep({ focus = false } = {}) {
  const beer = currentBeer();
  beer.furthestStep = Math.max(beer.furthestStep || 0, state.step);
  $$('.step').forEach(button => {
    const step = Number(button.dataset.step);
    button.classList.toggle('active', state.step === step);
    button.classList.toggle('completed', step < beer.furthestStep);
    if (state.step === step) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
    button.disabled = submitting || !!state.pendingSubmission;
  });
  const editing=state.step!==3;
  $$('.form-panel').forEach(panel => { panel.hidden = editing?Number(panel.dataset.panel)===3:Number(panel.dataset.panel)!==3; });
  $('.steps').hidden=true;
  $('#progress-count').textContent=editing?'填写订单':'核对提交';
  $('#previous-step').hidden=editing;
  $('#next-label').textContent=editing?'核对本次订单':'确认提交订单';
  $('#next-step').disabled = submitting || uploading || recognizing || !!state.pendingSubmission;
  form.hidden = state.showSuccess;
  $('#success-panel').hidden = !state.showSuccess;
  if (state.step === 3) renderReview();
  if (state.showSuccess && state.lastReceipt) renderSuccess();
  renderPendingSubmission();
  if (focus && !state.showSuccess) {
    const heading = $(`#step-title-${state.step}`);
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
}

function navigate(step, focus = true) {
  if (submitting || uploading || recognizing || state.pendingSubmission) return tell('请等待当前操作完成');
  clearError();
  state.step = Math.max(0, Math.min(3, step));
  state.showSuccess = false;
  revision += 1;
  renderStep({ focus });
  void saveDraft();
}

function validAtStep(beer, step) {
  const result = validateSupplierOrderFields(beer.fields);
  const errors = result.errors.filter(error => {
    if (error.field.startsWith('attachments')) return step === 2;
    return fieldSteps.get(error.field) === step;
  });
  if(step===2&&beer.files.some(file=>!file.uploaded))errors.push({field:'attachments',message:'请先重试上传未完成的产品图片，或移除后继续'});
  return errors;
}

function displayValidation(beer, error) {
  state.activeId = beer.id;
  const field = error.field.startsWith('attachments') ? 'attachments' : error.field;
  if(inputByName.has(field)&&!['beerName','packageSpec','liters','orderedCount','quotedPrice','expectedArrivalDate','notes'].includes(field))beer.updateInformation=true;
  state.step = field === 'materialConsent'?3:field === 'attachments'?2:fieldSteps.get(field) ?? 0;
  fillForm();
  showError(`第 ${state.beers.indexOf(beer) + 1} 款：${error.message}`, field);
  if (field === 'materialConsent') {$('#submission-consent').focus();$('#submission-consent').scrollIntoView({block:'center'});}
}

function renderImages() {
  attachmentUrls.splice(0).forEach(url => URL.revokeObjectURL(url));
  const list = $('#attachment-list');
  list.replaceChildren();
  const beer = currentBeer();
  const hasImages=!!(beer.files.length||beer.remoteAttachments?.length);$('#drop-zone').classList.toggle('has-images',hasImages);$('#image-picker-label').textContent=hasImages?'继续添加图片':'选择图片';
  for(const remote of beer.remoteAttachments||[]){
    const item=node('article','attachment-item attachment-card'),image=node('img','attachment-image');image.alt=remote.name;image.src='/api/supplier/uploads/'+encodeURIComponent(remote.id);
    image.addEventListener('error',()=>{if(!item.querySelector('.attachment-reference-status'))item.append(node('p','attachment-reference-status','酒标预览暂不可用；提交前将核对附件。可以解除本次关联后重新上传。'));});
    const remove=node('button','attachment-remove','×');remove.type='button';remove.setAttribute('aria-label','解除本次酒标关联 '+remote.name);remove.disabled=operationLocked();remove.addEventListener('click',()=>{if(operationLocked())return;beer.remoteAttachments=beer.remoteAttachments.filter(file=>file.id!==remote.id);syncAttachments(beer);changed();clearError();renderImages();renderLibraryFields();void saveDraft();});
    item.append(imagePreviewButton(image,remote.name),node('span','attachment-name',remote.name),remove);if(remote.error)item.append(node('p','image-error',remote.error));list.append(item);
  }
  beer.files.forEach(file => {
    const item = node('article', 'attachment-item attachment-card');
    const image = node('img', 'attachment-image');
    image.alt = file.name;
    const url = URL.createObjectURL(file.blob);
    attachmentUrls.push(url);
    image.src = url;
    const detail = node('div', 'attachment-name attachment-details', `${file.name} · ${file.uploaded?'已上传':'待上传'} · ${(file.size / 1024 / 1024).toFixed(2)} MB`);
    detail.title = `${file.name} · 保存在本机`;
    const remove = node('button', 'attachment-remove', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `移除图片 ${file.name}`);
    remove.disabled = uploading;
    remove.addEventListener('click', () => {
      if (uploading || submitting) return;
      beer.files = beer.files.filter(item => item.localId !== file.localId);
      syncAttachments(beer);
      changed();
      renderImages();
      if (state.step === 3) renderReview();
    });
    item.append(imagePreviewButton(image,file.name), detail, remove);
    if(!file.uploaded){const retry=node('button','image-retry','重试上传');retry.type='button';retry.disabled=uploading||recognizing;retry.addEventListener('click',()=>void retryProductFile(beer,file));item.append(retry);}
    if(file.referenceIssue){const reupload=node('button','image-retry','重新上传本机图片');reupload.type='button';reupload.disabled=operationLocked();reupload.addEventListener('click',()=>{file.uploaded=false;file.uploadKey=id('supplier-upload');void retryProductFile(beer,file);});item.append(reupload);}
    if(file.error)item.append(node('p','image-error',file.error));
    list.append(item);
  });
}

function syncAttachments(beer) {
  beer.fields.attachments = [...(beer.remoteAttachments||[]),...beer.files.filter(file=>file.uploaded)].map(({id,name,type,size})=>({id,name,type,size}));
}

// Validate the private references again before the irreversible request is built.
// Local draft persistence is deliberately a separate status from uploaded files.
async function checkFileReferences(){
  checkingFiles=true;renderOperationControls();
  let failed=null;
  const checks=[...state.orderDocuments.map(file=>({file,kind:'purchase-order'})),...(state.sourceDocumentIds||[]).map(id=>({file:{id,name:'历史原单 '+id.slice(-8)},kind:'purchase-order',inherited:true})),...state.beers.flatMap(beer=>[...(beer.remoteAttachments||[]).map(file=>({file,beer,kind:'product-image',remote:true})),...beer.files.map(file=>({file,beer,kind:'product-image'}))])];
  try{
    for(const check of checks){
      try{
        const {file}=await api('/api/supplier/uploads/'+encodeURIComponent(check.file.id)+'?metadata=1&kind='+check.kind,{signal:AbortSignal.timeout(15000)});
        if(!file||file.kind!==check.kind||file.id!==check.file.id)throw Error('附件类型与当前用途不符，请重新上传');
        if(check.kind==='product-image'&&(file.type!==check.file.type||file.size!==check.file.size||file.name!==check.file.name))throw Error('附件资料已变化，请重新上传或解除关联');
        check.file.referenceIssue=false;check.file.error='';
      }catch(error){
        const label=check.kind==='purchase-order'?'订购原单':'酒标 / 产品图';
        check.file.referenceIssue=true;check.file.error=label+'「'+check.file.name+'」无法核对：'+error.message;
        if(check.inherited)state.sourceFileIssues={...(state.sourceFileIssues||{}),[check.file.id]:check.file.error};
        failed=check;break;
      }
    }
  }finally{checkingFiles=false;renderOperationControls();}
  if(failed){
    if(failed.beer)state.activeId=failed.beer.id;
    state.step=0;changed();fillForm();
    $('.order-source-box').open=true;
    showError(failed.file.error+(failed.inherited?'。原订单历史原单保持关联，请上传原件并联系门店核对；已填写内容保留。':'。可在附件卡片重传本机副本或解除本次关联，已填写订单保留。'));
    await saveDraft();return false;
  }
  return true;
}

function imageKind(bytes) {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

async function decodeImage(blob) {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    const valid = bitmap.width > 0 && bitmap.height > 0 && bitmap.width * bitmap.height <= 60000000;
    bitmap.close();
    if (!valid) throw Error('图片尺寸过大或内容无效，请压缩后上传');
    return;
  }
  await new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(blob);
    image.onload = () => {
      URL.revokeObjectURL(url);
      if (image.naturalWidth * image.naturalHeight > 60000000) reject(Error('图片尺寸过大，请压缩后上传'));
      else resolve();
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(Error('图片无法解码，请换一张清晰图片')); };
    image.src = url;
  });
}

async function addImages(fileList) {
  if(operationLocked())return tell('请等待当前操作完成，再选择图片');
  const sources=[...fileList];if(!sources.length)return;
  const beer=currentBeer();if(beer.files.length+(beer.remoteAttachments?.length||0)+sources.length>6)return showError('每款最多上传6张图片，请减少所选图片','attachments');
  busyUploads(true);clearError();
  try{
    for(const source of sources){
      const file=await checkedLocalImage(source,MAX_FILE_BYTES);beer.files.push(file);changed();renderImages();await saveDraft();
      try{await sendUpload(file,'product-image');if(beer.files.some(other=>other!==file&&other.uploaded&&other.id===file.id))beer.files=beer.files.filter(other=>other!==file);syncAttachments(beer);changed();await saveDraft();}
      catch(error){file.error=error.message;await saveDraft();throw error;}
    }
    changed();await saveDraft();tell('图片已私有上传，请核对素材提供权限');
  }catch(error){if(sessionValid)showError(error.message||'图片上传失败，已保留本机内容','attachments');}
  finally{busyUploads(false);$('#image-input').value='';if(sessionValid){renderSidebar();renderImages();renderStep();}}
}

function appendReviewRows(container, fields, keys) {
  keys.forEach(key => {
    const value = fields[key];
    if (!value) return;
    container.append(node('dt', '', fieldDefinitions.get(key)?.label || key));
    const displayed = key === 'abv' ? `${value}% vol` : key === 'liters' ? `${value} L / 桶` : key === 'quotedPrice' ? `¥ ${value} / 桶` : key === 'leadDays' ? `${value} 天` : key === 'orderedCount' ? `${value} 桶（待门店核对）` : value;
    container.append(node('dd', '', displayed));
  });
}

function renderReview() {
  reviewUrls.splice(0).forEach(url => URL.revokeObjectURL(url));
  const container = $('#review-content');
  container.replaceChildren();
  if(state.orderDocuments.length){const summary=node('article','review-beer');summary.append(node('h3','',`关联订购原单 · ${state.orderDocuments.length} 张`));const details=node('dl');details.append(node('dt','','原单号'),node('dd','',state.documentNumber||'未填写'),node('dt','','原始图片'),node('dd','',state.orderDocuments.map(file=>file.name).join('、')));summary.append(details);const images=node('div','review-images');state.orderDocuments.forEach(file=>{const image=node('img');image.alt=file.name;image.src=URL.createObjectURL(file.blob);reviewUrls.push(image.src);images.append(image);});summary.append(images,node('p','review-source-caption','原单与识别候选将一并交由门店核对；不会自动创建订购或库存。'));container.append(summary);}
  state.beers.forEach((beer, index) => {
    const card = node('article', 'review-beer review-card');
    const heading = node('h3', 'review-heading', `${String(index + 1).padStart(2, '0')} · ${beer.fields.beerName || '酒款名称待填写'}`);
    const edit = node('button', 'text-button review-edit', '返回修改 ↗');
    edit.type = 'button';
    edit.setAttribute('aria-label', `修改第 ${index + 1} 款资料`);
    edit.addEventListener('click', () => { state.activeId = beer.id; fillForm(); navigate(0); });
    const rows = node('dl', 'review-grid');
    appendReviewRows(rows, beer.fields, ['englishName', 'brewery', 'style', 'origin', 'abv', 'ibu', 'productVersion', 'description', 'ingredients', 'storageAdvice', 'liters', 'orderedCount', 'packageSpec', 'quotedPrice', 'expectedArrivalDate', 'supplierName', 'contactName', 'contactPhone', 'wechat', 'notes']);
    card.append(heading, rows);
    if (beer.files.length||beer.remoteAttachments?.length) {
      const images = node('div', 'review-images');
      for(const file of beer.remoteAttachments||[]){const image=node('img');image.alt=file.name;image.src='/api/supplier/uploads/'+encodeURIComponent(file.id);images.append(imagePreviewButton(image,file.name));}
      beer.files.forEach(file => {
        const image = node('img');
        image.alt = file.name;
        image.src = URL.createObjectURL(file.blob);
        reviewUrls.push(image.src);
        images.append(imagePreviewButton(image,file.name));
      });
      card.append(images);
    }
    const errors = validateSupplierOrderFields(beer.fields).errors;
    if (errors.length) card.append(node('p', 'review-missing', `还需完善：${errors.map(error => error.message).join('；')}`));
    card.append(edit);
    container.append(card);
  });
}

function receiptFingerprint() {
  return JSON.stringify({items:state.beers.map(beer => ({ id: beer.id, fields: normalizeSupplierFields(beer.fields), materialConsent:materialConsentCurrent() })),documentIds:[...new Set([...(state.sourceDocumentIds||[]),...state.orderDocuments.map(doc=>doc.id)])],documentNumber:state.documentNumber||''});
}

function renderSuccess() {
  const receipt = state.lastReceipt;
  if (!receipt) return;
  const copy=({pending_review:['资料已提交，感谢你的分享。','门店已收到本次填写内容和关联素材，会在核对后采纳适用的资料。'],accepted:['门店已确认本次订购。','所选明细已成为正式订购，资料继续待准备核对；实际收货及付款分别办理。'],partially_confirmed:['本次订单已部分确认。','已确认明细保持正式关联，其余明细请继续按门店说明补充。'],rejected:['门店已拒绝本次资料。','请先联系门店核对原因，再决定是否调整资料重新提交。'],changes_requested:['请补充本次资料。','门店要求进一步补充，请先核对缺项后再继续填写。']})[receipt.status]||['请核对本次提交状态。','请保留回执，并联系门店确认当前处理结果。'];
  $('#success-title').textContent=copy[0];
  $('#success-panel > p').textContent=copy[1];
  const details = $('#receipt-details');
  details.replaceChildren();
  [['提交回执', receipt.receiptId], ['酒款数量', `${receipt.submissions?.length ?? state.beers.length} 款`], ['提交时间', new Date(receipt.createdAt).toLocaleString('zh-CN', { hour12: false })], ['回执状态', ({pending_review:'待门店核对',partially_confirmed:'部分确认，余项待办',accepted:'门店已接受',rejected:'门店已拒绝',changes_requested:'门店要求补充资料'})[receipt.status]||'状态待核对']].forEach(([label, value]) => {
    const row = node('div', 'receipt-row');
    row.append(node('span', '', label), node('strong', '', value));
    details.append(row);
  });
  const checked=node('div','receipt-row');
  checked.append(node('span','','状态记录时间'),node('strong','',receipt.statusCheckedAt?new Date(receipt.statusCheckedAt).toLocaleString('zh-CN',{hour12:false}):'提交时回执'));
  details.append(checked);
  if(receipt.reviewMessage){const row=node('div','receipt-row');row.append(node('span','','门店审核说明'),node('strong','',receipt.reviewMessage));details.append(row);}
}

let receiptStatusLoading=false;
async function refreshReceiptStatus(){
  const receipt=state?.lastReceipt;
  if(!receipt||receiptStatusLoading||state.pendingSubmission||!/^supplier-submission-[a-f0-9-]{36}$/.test(receipt.receiptId))return;
  const id=receipt.receiptId,scope=supplierIdentity.scopeId;receiptStatusLoading=true;
  try{
    const data=await api('/api/supplier/intake'),latest=Array.isArray(data.submissions)?data.submissions.find(item=>item.receiptId===id):null;
    if(!sessionValid||supplierIdentity.scopeId!==scope||state.lastReceipt?.receiptId!==id||!latest||!['pending_review','partially_confirmed','accepted','rejected','changes_requested'].includes(latest.status))return;
    state.lastReceipt={...state.lastReceipt,status:latest.status,reviewMessage:typeof latest.message==='string'?latest.message:'',statusCheckedAt:new Date().toISOString()};
    revision+=1;if(state.showSuccess)renderSuccess();await saveDraft();
  }finally{receiptStatusLoading=false;}
}

function renderPendingSubmission(){
  const box=$('#pending-submission'),pending=!!state.pendingSubmission;
  box.hidden=!pending;form.inert=pending;
  $('#retry-pending-submission').disabled=submitting;
  $('#download-pending-submission').disabled=submitting;
  $('#cancel-pending-submission').disabled=submitting;
  $$('.step').forEach(button=>{button.disabled=submitting||pending;});
  renderOperationControls();
}
function downloadPendingSubmission(){
  const operation=state.pendingSubmission;if(!operation)return;
  const blob=new Blob([JSON.stringify({purpose:'supplier-submission-status-check',...operation},null,2)],{type:'application/json;charset=utf-8'}),url=URL.createObjectURL(blob),link=node('a');link.href=url;link.download='supplier-pending-request.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function cancelPendingSubmission(){
  if(submitting||!state.pendingSubmission)return;
  if(!confirm('原请求可能已经提交，请先与门店核对回执。解除本机锁定不会撤回门店已收到的资料，再次提交可能形成另一份来源。确认你已核对，并继续编辑？'))return;
  state.unresolvedSubmissions=[...(state.unresolvedSubmissions||[]),{...state.pendingSubmission,acknowledgedAt:new Date().toISOString()}];
  state.pendingSubmission=null;state.requestKey='';state.requestFingerprint='';changed();clearError();renderPendingSubmission();renderSidebar();renderStep();void saveDraft();tell('已解除本机锁定；原请求标识仍保留在本机核对记录中');
}
async function submit(resumeOperation=null) {
  if(!resumeOperation&&state.pendingSubmission)return submit(state.pendingSubmission);
  clearError();
  if(!resumeOperation){
    const duplicates=duplicateSupplierItems(state.beers);if(duplicates.length){const row=duplicates[0];return displayValidation(state.beers[row.index],{field:'beerName',message:`与第 ${row.firstIndex+1} 款酒款、容量、桶型及版本重复；请移除重复项，数量或价格不同不能重复添加`});}
    for(const beer of state.beers){const result=validateSupplierOrderFields(beer.fields);if(!result.ok)return displayValidation(beer,result.errors[0]);}
    if(hasOrderImages()&&!materialConsentCurrent())return displayValidation(currentBeer(),{field:'materialConsent',message:'请在整单末尾确认当前图片素材授权'});
    if(state.orderDocuments.some(file=>!file.uploaded)){navigate(0);showError('原单尚未上传完成，请先重试上传或移除本次关联');return;}
    for(const beer of state.beers)if(beer.files.some(file=>!file.uploaded))return displayValidation(beer,{field:'attachments',message:'请先完成产品图片上传'});
    if(!state.submissionConsent){showError('请先勾选确认资料真实及本次联系授权');$('#submission-consent').focus();return;}
  }
  if(submitting||uploading||recognizing||checkingFiles)return;
  if(!resumeOperation&&!await checkFileReferences())return;
  submitting=true;$('#next-step').disabled=true;$('#next-label').textContent=resumeOperation?'正在核对原提交…':'正在提交资料…';
  let transportStarted=false;
  try{
    await checkIdentity();
    if(!resumeOperation){
      if(!state.submissionConsent)throw Error('账号资料已更新，请重新核对并确认本次提交');
      const fingerprint=receiptFingerprint();
      if(state.requestFingerprint!==fingerprint){state.requestFingerprint=fingerprint;state.requestKey=id('supplier-request');}
      state.pendingSubmission={key:state.requestKey,fingerprint,createdAt:new Date().toISOString(),body:{submissionConfirmed:true,...(hasOrderImages()?{materialPermission:orderMaterialPermission()}:{}),...(state.returnedSubmissionId?{submissionId:state.returnedSubmissionId,version:state.returnedSubmissionVersion}:{}),items:state.beers.map(beer=>({fields:normalizeSupplierFields(beer.fields),materialPermissionConfirmed:materialConsentCurrent()&&beer.fields.attachments.length>0,...(beer.sourceItemId?{id:beer.sourceItemId}:{}),...(beer.libraryId?{libraryId:beer.libraryId,libraryVersion:beer.libraryVersion}:{})})),documentIds:[...new Set([...(state.sourceDocumentIds||[]),...state.orderDocuments.map(doc=>doc.id)])],documentNumber:state.documentNumber||''}};
      revision+=1;renderPendingSubmission();renderSidebar();
      if(!await saveDraft())throw Error('提交标识尚未保存到本机，请检查浏览器存储后重试；尚未发送本次资料。');
    }
    const operation=state.pendingSubmission;if(!operation)throw Error('原提交内容尚未恢复，请保留页面后重新载入');
    transportStarted=true;
    const data=await api('/api/supplier/intake',{method:'POST',headers:{'Idempotency-Key':operation.key},body:operation.body});
    if(!data.ok||!data.receipt?.receiptId)throw Error('服务器未返回有效回执，请保留页面并核对原提交。');
    state.lastReceipt=data.receipt;state.receiptFingerprint=operation.fingerprint;state.pendingSubmission=null;state.showSuccess=true;revision+=1;
    const saved=await saveDraft();renderPendingSubmission();renderSuccess();form.hidden=true;$('#success-panel').hidden=false;
    const title=$('#success-title');title.tabIndex=-1;title.focus({preventScroll:true});title.scrollIntoView({block:'center',behavior:'smooth'});
    if(!saved)tell('门店已收到资料，但本机回执保存失败，请下载本次回执留存');
  }catch(error){
    const rejected=!resumeOperation&&Number.isInteger(error.status)&&error.status>=400&&error.status<500&&![408,429].includes(error.status);
    if(!resumeOperation&&(!transportStarted||rejected)){state.pendingSubmission=null;revision+=1;void saveDraft();}
    else if(state.pendingSubmission){state.pendingSubmission.uncertain=true;revision+=1;void saveDraft();}
    if(sessionValid){
      let message=error.message||'提交回执尚未确认，请先重试并核对原提交';
      if(error.fileId&&!state.pendingSubmission){
        const document=state.orderDocuments.find(file=>file.id===error.fileId),beer=state.beers.find(beer=>[...(beer.files||[]),...(beer.remoteAttachments||[])].some(file=>file.id===error.fileId)),file=document||[...(beer?.files||[]),...(beer?.remoteAttachments||[])].find(file=>file.id===error.fileId);
        if(file){file.referenceIssue=true;file.error=(document?'订购原单':'酒标 / 产品图')+'「'+file.name+'」：'+message;message=file.error;}
        if(beer)state.activeId=beer.id;state.step=0;fillForm();$('.order-source-box').open=true;
        message+='。可重新上传或解除本次附件关联，订单内容已保留。';
      }
      showError(message);
    }
  }finally{
    submitting=false;
    if(sessionValid){renderPendingSubmission();renderSidebar();$('#next-step').disabled=!sessionValid||!!state.pendingSubmission;$('#next-label').textContent=NEXT_LABELS[state.step];}
  }
}

function bindEvents() {
  controls.forEach(input => {
    const definition = fieldDefinitions.get(input.name);
    if (definition?.maxLength) input.maxLength = definition.maxLength;
    input.addEventListener('input', () => {
      const beer = currentBeer();
      if(input.name==='supplierName'){input.value=supplierIdentity.name;return;}
      beer.fields[input.name] = input.value;
      if (CONTACT_FIELDS.includes(input.name)) state.beers.forEach(item => { item.fields[input.name] = input.value; });
      changed();
      clearError();
      if (input.name === 'beerName') renderSidebar();
      if (['orderedCount','quotedPrice'].includes(input.name)) renderOrderAmount();
      if (input.name === 'description') $('#description-count').textContent = `${input.value.length} / 4000`;
    });
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (state.step === 3) { void submit(); return; }
    const result=validateSupplierOrderFields(currentBeer().fields);
    if(!result.ok)return displayValidation(currentBeer(),result.errors[0]);
    const imageErrors=validAtStep(currentBeer(),2).filter(error=>['attachments','materialConsent'].includes(error.field));
    if(imageErrors.length)return displayValidation(currentBeer(),imageErrors[0]);
    navigate(3);
  });
  $$('.step').forEach(button => button.addEventListener('click', () => navigate(Number(button.dataset.step))));
  $('#previous-step').addEventListener('click', () => navigate(0));
  $('#update-library-info').addEventListener('change',event=>{currentBeer().updateInformation=event.target.checked;changed();renderLibraryFields();renderStep();});
  $('#save-library-beer').addEventListener('click',()=>void management.saveLibrary(currentBeer()));
  $('#save-draft').addEventListener('click', () => { void saveDraft(true); });
  $('#submission-consent').addEventListener('change', event => { const confirmed=event.target.checked;state.submissionConsent=confirmed;state.orderMaterialPermission=confirmed?{confirmed:true,scope:materialScopeFingerprint()}:null;state.materialConsentChanged=false;state.beers.forEach(beer=>{beer.materialConsent=confirmed&&!!(beer.files.length||beer.remoteAttachments?.length);});changed({consent:true}); });
  $('#add-beer').addEventListener('click', () => {
    if (state.beers.length >= MAX_BEERS || submitting || uploading || recognizing || state.pendingSubmission) return;
    const contact = Object.fromEntries(CONTACT_FIELDS.map(key => [key, currentBeer().fields[key]]));
    const beer = makeBeer(contact);
    state.beers.push(beer);
    state.activeId = beer.id;
    state.step = 0;
    changed();
    clearError();
    fillForm();
    inputByName.get('beerName').focus({ preventScroll: true });
    tell('已添加一款空白酒款，联系方式已复用');
  });
  $('#image-input').addEventListener('change', event => { const files=[...event.target.files];event.target.value='';void addImages(files); });
  const drop = $('#drop-zone');
  ['dragenter', 'dragover'].forEach(type => drop.addEventListener(type, event => { event.preventDefault(); drop.classList.add('drag-active'); }));
  ['dragleave', 'drop'].forEach(type => drop.addEventListener(type, event => { event.preventDefault(); drop.classList.remove('drag-active'); }));
  drop.addEventListener('drop', event => { void addImages(event.dataTransfer.files); });
  $('#help-button').addEventListener('click', () => $('#help-dialog').showModal());
  $('#logout-button').addEventListener('click',()=>void logout());
  $('#retry-pending-submission').addEventListener('click',()=>void submit(state.pendingSubmission));
  $('#download-pending-submission').addEventListener('click',downloadPendingSubmission);
  $('#cancel-pending-submission').addEventListener('click',cancelPendingSubmission);
  $('#order-input').addEventListener('change',event=>{const files=[...event.target.files];event.target.value='';void addOrderDocuments(files);});
  $('#document-number').addEventListener('input',event=>{state.documentNumber=event.target.value;changed();});
  $$('dialog').forEach(dialog => {
    dialog.addEventListener('click', event => { if (event.target === dialog) { const rect = dialog.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close(); } });
  });
  $('#reset-draft').addEventListener('click', async () => {
    if (submitting || uploading || recognizing || state.pendingSubmission) return;
    if (!confirm('清除本浏览器的当前账号的全部本机草稿、图片和回执副本？此操作不能撤销。')) return;
    clearTimeout(saveTimer);
    await saveChain;
    try {
      await databaseRequest('readwrite', store => store.delete('active-draft'));
      state = freshState();
      revision += 1;
      savedRevision = revision;
      clearError();
      fillForm();
      setSaveStatus('本机草稿已清除');
      tell('已清除当前账号的本机草稿；服务器已提交资料不受影响');
    } catch {
      tell('清除失败，本机原有资料仍保留，请重试');
    }
  });
  $('#edit-again').addEventListener('click', () => { state.showSuccess = false; navigate(3); });
  $('#download-receipt').addEventListener('click', () => {
    if (!state.lastReceipt) return;
    const blob = new Blob([JSON.stringify(state.lastReceipt, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = node('a');
    link.href = url;
    link.download = `supplier-receipt-${state.lastReceipt.createdAt.slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    tell('已下载服务器回执；原单和图片原件由门店私有保存');
  });

  window.addEventListener('beforeunload', event => {
    if (sessionValid && (revision !== savedRevision || uploading)) { event.preventDefault(); event.returnValue = ''; }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && revision !== savedRevision && !submitting) void saveDraft(); });
}


function lockAndNavigate(path) {
  sessionValid=false;form.inert=true;
  $('#workspace').hidden=true;$('#management-panel').hidden=true;$('#create-navigation').hidden=true;
  $('#account-label').textContent='请重新登录';
  clearTimeout(saveTimer);
  attachmentUrls.splice(0).forEach(url=>URL.revokeObjectURL(url));
  reviewUrls.splice(0).forEach(url=>URL.revokeObjectURL(url));
  documentUrls.splice(0).forEach(url=>URL.revokeObjectURL(url));
  database?.close();
  location.replace(path);
}
async function checkIdentity(signal) {
  let response;
  try{response=await fetch('/api/supplier/auth',{credentials:'same-origin',cache:'no-store',...(signal?{signal}:{})});}catch{throw Error('暂时无法核对登录状态，请检查网络后重试');}
  if(response.status===401){lockAndNavigate('/supplier/login');throw Error('登录已失效');}
  if(!response.ok)throw Error('暂时无法核对登录状态，请稍后重试');
  const data=await response.json(),identity=data.supplier;
  if(!data.authenticated||!identity||typeof identity.scopeId!=='string'||!/^[a-f0-9]{64}$/.test(identity.scopeId)){lockAndNavigate('/supplier/login');throw Error('请重新登录');}
  if(identity.mustChangePassword){lockAndNavigate('/supplier/account');throw Error('请先修改初始密码');}
  if(supplierIdentity&&identity.scopeId!==supplierIdentity.scopeId){lockAndNavigate('/supplier/login');throw Error('登录账号已变化，请重新进入填写页面');}
  if(supplierIdentity&&supplierIdentity.role!==identity.role){lockAndNavigate('/supplier');throw Error('成员角色已变化，请重新进入工作区');}
  supplierIdentity=identity;sessionValid=true;
  if(management)management.updateIdentity(identity);
  if(state&&state.beers.some(beer=>beer.fields.supplierName!==identity.name)){
    state.beers.forEach(beer=>{beer.fields.supplierName=identity.name;});
    $('#account-label').textContent=identity.name;
    inputByName.get('supplierName').value=identity.name;
    changed();
  }
  return identity;
}
async function api(path,{method='GET',body,headers={},signal}={}) {
  let response;
  await checkIdentity(signal);
  const requestScope=supplierIdentity.scopeId;
  try{response=await fetch(path,{method,credentials:'same-origin',cache:'no-store',...(signal?{signal}:{}),headers:{'Content-Type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});}catch{throw Error('连接中断，请保留页面并重试；未收到服务器回执不能视为已完成');}
  let data;try{data=await response.json();}catch{throw Error('服务器回执暂时无法读取，请保留页面并重试');}
  if(response.status===401){lockAndNavigate('/supplier/login');throw Error('登录已失效，请重新登录');}
  await checkIdentity(signal);
  if(requestScope!==supplierIdentity.scopeId)throw Error('登录账号已变化，请重新进入');
  if(!response.ok){const error=Error(data.message||'操作暂时无法完成，请稍后重试');error.status=response.status;error.definitiveRejection=data.definitiveRejection===true;error.fileId=data.fileId;error.fileKind=data.fileKind;error.code=data.code;throw error;}
  return data;
}
async function logout(){
  if(management&&!await management.canLeave())return;
  const button=$('#logout-button');button.disabled=true;
  try{await saveDraft();await api('/api/supplier/auth',{method:'POST',body:{action:'logout'}});lockAndNavigate('/supplier/login');}
  catch(error){if(sessionValid){tell(error.message);button.disabled=false;}}
}
async function base64For(blob){
  return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('文件读取失败，请重新选择'));reader.readAsDataURL(blob);});
}
async function sendUpload(file,kind){
  const data=await api('/api/supplier/uploads',{method:'POST',headers:{'Idempotency-Key':file.uploadKey},body:{kind,name:file.name,type:file.type,dataBase64:await base64For(file.blob)}});
  const remote=data.file;
  if(!remote||typeof remote.id!=='string'||remote.size!==file.size||remote.type!==file.type)throw Error('文件回执不完整，请保留原文件后重试');
  file.id=remote.id;file.name=remote.name;file.uploaded=true;file.error='';file.referenceIssue=false;
  return file;
}
function busyUploads(value){
  uploading=value;renderOperationControls();
}
async function checkedLocalImage(file,maxBytes){
  if(file.size<=0||file.size>maxBytes)throw Error(`“${file.name}”需大于0且不超过${maxBytes/1024/1024} MB`);
  if(file.name.length>240||/[\u0000-\u001f\u007f/\\]/.test(file.name))throw Error('图片文件名无效或过长，请重命名后上传');
  const type=imageKind(new Uint8Array(await file.slice(0,16).arrayBuffer()));
  if(!type||(file.type&&file.type!==type))throw Error(`“${file.name}”不是有效的 JPG、PNG 或 WebP 图片`);
  const blob=file.slice(0,file.size,type);await decodeImage(blob);
  return {id:'',localId:id('local-image'),name:file.name,type,size:blob.size,blob,uploadKey:id('supplier-upload'),uploaded:false,error:''};
}
async function retryProductFile(beer,file){
  if(operationLocked())return;
  busyUploads(true);
  try{await sendUpload(file,'product-image');if(beer.files.some(other=>other!==file&&other.uploaded&&other.id===file.id))beer.files=beer.files.filter(other=>other!==file);syncAttachments(beer);changed();clearError();await saveDraft();tell('图片已私有上传');}
  catch(error){file.error=error.message;if(sessionValid)tell(error.message);}
  finally{busyUploads(false);if(sessionValid){renderImages();renderSidebar();void saveDraft();}}
}
async function addOrderDocuments(list){
  const files=[...list];if(!files.length)return;if(operationLocked())return tell('请等待当前操作完成，再选择原单');
  $('.order-source-box').open=true;
  if(state.orderDocuments.length+files.length>6)return showError('本次最多关联6张原单图片，请减少所选文件');
  busyUploads(true);clearError();
  try{
    for(const source of files){
      const file=await checkedLocalImage(source,5*1024*1024);file.recognition=null;file.reviewRows=[];
      state.orderDocuments.push(file);changed();renderOrderDocuments();await saveDraft();
      try{await sendUpload(file,'purchase-order');if(state.orderDocuments.some(other=>other!==file&&other.uploaded&&other.id===file.id))state.orderDocuments=state.orderDocuments.filter(other=>other!==file);changed();await saveDraft();}
      catch(error){file.error=error.message;await saveDraft();throw error;}
    }
    tell('订购单原图已私有保存，可继续识别待核对明细');
  }catch(error){if(sessionValid)showError(error.message||'原单上传失败，已保留本机内容');}
  finally{busyUploads(false);$('#order-input').value='';if(sessionValid){renderOrderDocuments();renderSidebar();renderStep();}}
}
async function retryOrderFile(file){
  if(operationLocked())return;busyUploads(true);
  try{await sendUpload(file,'purchase-order');if(state.orderDocuments.some(other=>other!==file&&other.uploaded&&other.id===file.id))state.orderDocuments=state.orderDocuments.filter(other=>other!==file);changed();clearError();await saveDraft();tell('订购单原图已保存');}
  catch(error){file.error=error.message;if(sessionValid)tell(error.message);}
  finally{busyUploads(false);if(sessionValid){renderOrderDocuments();void saveDraft();}}
}
function reviewRowsFor(document){
  return document.rows.map(supplierOrderReviewFields);
}
async function recognizeOrder(file){
  if(operationLocked()||!file.uploaded)return;
  recognizing=true;recognizingDocument=file.localId;file.error='';clearError();renderOrderDocuments();renderOperationControls();
  try{
    const data=await api('/api/supplier/recognize',{method:'POST',body:{fileId:file.id},signal:AbortSignal.timeout(180000)});
    const recognition=data.recognition,document=recognition?.purchaseDocument;
    if(!document||!Array.isArray(document.rows))throw Error('未返回可核对的结构化明细，可保留原图并手动填写');
    file.recognition=recognition;file.collapsed=false;file.reviewRows=reviewRowsFor(document);file.error='';
    if(!state.documentNumber&&document.orderNumber)state.documentNumber=document.orderNumber;
    changed();await saveDraft();$('#document-number').value=state.documentNumber||'';
    tell(document.rows.length?'已整理候选，请逐款核对后选择采用':'未识别到可采用的桶装明细，原图仍保留，可手动填写');
  }catch(error){file.error='原单「'+file.name+'」识别未完成：'+error.message; if(error.status===404||error.code==='supplier_file_kind')file.referenceIssue=true;if(sessionValid)showError(file.error+'。可重传原图或移除本次关联；已填写订单保留。');}
  finally{recognizing=false;recognizingDocument=null;if(sessionValid){renderOrderDocuments();renderSidebar();renderImages();renderStep();}}
}
async function adoptOrderRows(file){
  if(operationLocked())return;
  const rows=file.reviewRows.filter(row=>row.selected&&!row.excluded);
  if(!rows.length)return tell('请先选中要带入的桶装候选；包装未知项需要你明确选中');
  const untouched=state.beers.length===1&&!state.beers[0].files.length&&!Object.entries(state.beers[0].fields).some(([key,value])=>!CONTACT_FIELDS.includes(key)&&key!=='attachments'&&value);
  const contact=Object.fromEntries(CONTACT_FIELDS.map(key=>[key,currentBeer().fields[key]]));
  const existing=untouched?[]:[...state.beers];let skipped=0;
  for(const row of rows){const beer=makeBeer(contact);beer.fields=normalizeSupplierFields({...contact,supplierName:supplierIdentity.name,beerName:row.beerName,brewery:row.brewery,productVersion:row.productVersion,liters:row.liters,orderedCount:row.orderedCount,quotedPrice:row.quotedPrice,packageSpec:row.packageSpec,notes:`来自本次订购单候选；${row.packaging==='unknown'?'包装未确认；':''}订购状态、数量和价格仍待门店核对。${row.sourceName&&row.sourceName!==row.beerName?'原单酒名：'+row.sourceName+'。':''}${(row.warnings||[]).join(' ')}`.slice(0,2000)});
    if(duplicateSupplierItems([...existing,beer]).some(item=>item.index===existing.length)){skipped++;continue;}existing.push(beer);}
  if(existing.length>MAX_BEERS)return showError('本次最多填写20款，请先减少候选或整理已有酒款');
  state.beers=existing;state.activeId=existing[0].id;state.step=0;changed();clearError();fillForm();adopting=true;renderOperationControls();
  try{if(!await saveDraft())throw Error('保存失败：已保留候选和编辑内容，请检查浏览器存储后重试');file.collapsed=true;revision++;if(!await saveDraft()){file.collapsed=false;throw Error('保存失败：请保留页面后重试');}tell(`保存成功：本次资料已采用${skipped?`；${skipped}项已添加，未重复新增`:''}。尚未正式提交订单`);}
  catch(error){showError(error.message);}
  finally{adopting=false;renderOrderDocuments();renderOperationControls();}
}
function renderOrderDocuments(){
  documentUrls.splice(0).forEach(url=>URL.revokeObjectURL(url));
  const list=$('#order-list');list.replaceChildren();
  for(const fileId of state.sourceDocumentIds||[]){
    const card=node('article','order-document');card.append(node('strong','','已提交订单的原单关联 · '+fileId.slice(-8)));
    if(state.sourceFileIssues?.[fileId])card.append(node('p','order-error',state.sourceFileIssues[fileId]));
    card.append(node('p','order-source-caption','已提交的原单保留历史关联。如无法读取，请重新上传原件，并联系门店核对原订单的附件。'));list.append(card);
  }
  state.orderDocuments.forEach((file,index)=>{
    const card=node('article','order-document'),isRecognizing=recognizingDocument===file.localId;card.setAttribute('aria-busy',String(isRecognizing));
    const top=node('div','order-document-top'),image=node('img');
    image.alt=`订购单原图${index+1}：${file.name}`;image.src=URL.createObjectURL(file.blob);documentUrls.push(image.src);
    const link=node('a');link.href=image.src;link.target='_blank';link.rel='noopener';link.title='查看本机原图';link.append(image);
    const info=node('div','order-document-info');info.append(node('strong','',file.name),node('span','',file.uploaded?'原单已私有保存':'原单待上传，尚未交给门店'));
    const actions=node('div','order-document-actions');
    const recognize=node('button','secondary-button',file.uploaded?(file.recognition?'重新识别明细':'识别订购明细'):'重试上传');recognize.type='button';recognize.disabled=uploading||recognizing||submitting;
    recognize.addEventListener('click',()=>void(file.uploaded?recognizeOrder(file):retryOrderFile(file)));
    if(isRecognizing){recognize.textContent='正在识别…';const spinner=node('span','recognition-spinner');spinner.setAttribute('aria-hidden','true');recognize.prepend(spinner);const status=node('span','recognition-status','正在识别…');status.setAttribute('role','status');info.append(status);}
    const remove=node('button','text-button','移除本次关联');remove.type='button';remove.disabled=uploading||recognizing||submitting;remove.addEventListener('click',()=>{state.orderDocuments=state.orderDocuments.filter(item=>item.localId!==file.localId);changed();clearError();renderOrderDocuments();void saveDraft();});actions.append(recognize,remove);top.append(link,info,actions);card.append(top);
    if(file.error)card.append(node('p','order-error',file.error));
    if(file.referenceIssue){const reupload=node('button','secondary-button','重新上传本机原单');reupload.type='button';reupload.disabled=operationLocked();reupload.addEventListener('click',()=>{file.uploaded=false;file.uploadKey=id('supplier-upload');void retryOrderFile(file);});card.append(reupload);}
    if(file.recognition&&!file.collapsed){
      const document=file.recognition.purchaseDocument;
      const note=document.classification==='purchase'?'已识别订购类单据，仍待逐款核对。':document.classification==='line-items'?'已识别商品表；是否已订购仍待核对。':'单据性质尚未确认，请保留原图并手动补充。';
      card.append(node('p','order-candidate-notice',note+' 仅识别原单可见明细，不搜索补齐酒款。同名行分别保留，空数量不会默认一桶。'));
      if(document.hasUnallocatedDiscount)card.append(node('p','order-candidate-notice','原单存在尚未分摊的折扣，每桶报价请另行核对。'));
      file.reviewRows.forEach((row,rowIndex)=>{
        const entry=node('div',`order-candidate${row.excluded?' excluded':''}`),heading=node('label','order-candidate-select');
        const check=node('input');check.type='checkbox';check.checked=row.selected;check.disabled=row.excluded||recognizing||uploading;check.addEventListener('change',()=>{row.selected=check.checked;changed();});heading.append(check,node('strong','',`${rowIndex+1}. ${row.beerName||'酒名待补'}`),node('span','',row.excluded?'非桶装，默认排除':row.packaging==='unknown'?'包装未知，请核对后选中':'桶装候选'));
        entry.append(heading);
        if(row.sourceName&&row.sourceName!==row.beerName)entry.append(node('p','order-candidate-notice','原单酒名：'+row.sourceName+'；容量与包装单列核对，信息矛盾时请按下方提示填写。'));
        for(const warning of row.warnings||[])entry.append(node('p','order-candidate-notice',warning));
        const fields=node('div','order-candidate-fields');
        for(const [key,label] of [['beerName','酒款名称'],['brewery','酒厂 / 品牌'],['productVersion','产品版本 / 年份'],['packageSpec','包装 / 订货规格'],['liters','容量 L / 桶'],['orderedCount','订购桶数'],['quotedPrice','报价 元 / 桶']]){
          const field=node('label','field',label),input=node('input');input.value=row[key]||'';input.disabled=row.excluded||recognizing||uploading;input.maxLength=key==='beerName'?240:key==='brewery'?120:['productVersion','packageSpec'].includes(key)?200:30;input.placeholder='待核对';if(['liters','orderedCount','quotedPrice'].includes(key)){input.inputMode='decimal';}
          input.addEventListener('input',()=>{row[key]=input.value;changed();});field.append(input);fields.append(field);
        }
        entry.append(fields);card.append(entry);
      });
      if(file.reviewRows.length){const adopt=node('button','primary-button order-adopt','采用选中的待核对明细 ↗');adopt.type='button';adopt.disabled=recognizing||uploading||submitting;adopt.addEventListener('click',()=>adoptOrderRows(file));card.append(adopt);}
      if(file.recognition.text){const details=node('details','order-recognition-text');details.append(node('summary','','查看识别文字'),node('p','',file.recognition.text));card.append(details);}
    }
    list.append(card);
  });
}

async function start() {
  form.inert = true;
  await checkIdentity();
  databaseName='naughty-monkey-supplier-'+supplierIdentity.scopeId;
  state = freshState();
  $('#add-beer').disabled = true;
  let restored = false;
  try {
    database = await openDatabase();
    let stored = await databaseRequest('readonly', store => store.get('active-draft'));
    if(!stored&&supplierIdentity.legacyScopeId&&typeof indexedDB.databases==='function'){
      const legacyName='naughty-monkey-supplier-'+supplierIdentity.legacyScopeId;
      if((await indexedDB.databases()).some(item=>item.name===legacyName)){
        const legacy=await new Promise((resolve,reject)=>{const req=indexedDB.open(legacyName);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
        try{if(legacy.objectStoreNames.contains('preview'))stored=await new Promise((resolve,reject)=>{const tx=legacy.transaction('preview','readonly'),req=tx.objectStore('preview').get('active-draft');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}finally{legacy.close();}
        if(stored)await databaseRequest('readwrite',store=>store.put(stored,'active-draft'));
      }
    }
    if (stored?.version === 2 && Array.isArray(stored.beers) && stored.beers.length > 0 && stored.beers.length <= MAX_BEERS) {
      stored.beers.forEach(beer => {
        beer.fields = normalizeSupplierFields(beer.fields);
        beer.files = Array.isArray(beer.files) ? beer.files.filter(file => file.blob instanceof Blob && file.localId && file.size > 0 && file.size <= MAX_FILE_BYTES).slice(0, 6) : [];
        syncAttachments(beer);
      });
      state = stored;state.materialOrderId=state.materialOrderId||id('material-order');state.orderMode=state.orderMode||'new';
      state.orderDocuments=Array.isArray(state.orderDocuments)?state.orderDocuments.filter(doc=>doc.localId&&doc.blob instanceof Blob).slice(0,6):[];
      state.beers.forEach(beer=>{beer.fields.supplierName=supplierIdentity.name;});
      state.step = Number.isInteger(state.step) ? Math.max(0, Math.min(3, state.step)) : 0;
      if (!state.beers.some(beer => beer.id === state.activeId)) state.activeId = state.beers[0].id;
      if (!state.lastReceipt) state.showSuccess = false;
      restored = true;
    }
    savedRevision = revision;
  } catch {
    setSaveStatus('本机存储不可用，刷新后资料会丢失', true);
    tell('当前浏览器无法保存草稿，可继续预览；请勿刷新或关闭页面');
  }
  await checkIdentity();
  bindEvents();
  management=installManagement({api,node,tell,checkIdentity,getIdentity:()=>supplierIdentity,getState:()=>state,locked:operationLocked,saveDraft,afterEdit:fillForm,selectLibrary,openNew:({resume=false}={})=>{clearError();if(!resume&&currentBeer().libraryId&&state.beers.length<MAX_BEERS){let beer=state.beers.find(item=>!item.libraryId&&!item.fields.beerName);if(!beer){beer=makeBeer(Object.fromEntries(CONTACT_FIELDS.map(key=>[key,currentBeer().fields[key]])));state.beers.push(beer);}state.activeId=beer.id;}state.orderMaterialPermission=null;state.materialConsentChanged=true;state.materialOrderId=id('material-order');state.orderMode='new';state.step=0;changed();fillForm();}});
  fillForm();
  const requestedView=new URL(location.href).searchParams.get('view');
  management.show(['home','create','library','import','demands','history','statement','members','profile','feedback','logo'].includes(requestedView)?requestedView:restored?'create':'home');
  form.inert = !!state.pendingSubmission;
  renderPendingSubmission();
  document.querySelectorAll('[data-portal-loading]').forEach(button=>{button.disabled=false;button.removeAttribute('data-portal-loading');});
  $('#portal-navigation').setAttribute('aria-busy','false');
  $('#portal-loading-status').hidden=true;
  if (database) setSaveStatus(restored ? '已恢复本机草稿与图片' : '草稿自动保存到本机');
  if (restored) tell('已恢复当前账号在此浏览器填写的资料');
  const refresh=()=>{if(!document.hidden)void checkIdentity().then(()=>refreshReceiptStatus()).catch(()=>{});};
  void refreshReceiptStatus().catch(()=>{});
  setInterval(refresh,60000);
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('pageshow',refresh);
  window.addEventListener('focus',refresh);
}

function selectLibrary(item,maintenance=false,stay=false){
  if(operationLocked())return tell('请等待当前操作完成');
  clearError();
  const existing=state.beers.find(beer=>beer.libraryId===item.id);if(existing){state.activeId=existing.id;if(maintenance)existing.updateInformation=true;state.step=0;changed();fillForm();void saveDraft();if(!stay)management.show('create');tell('已回到本单已有酒款，原数量和单桶价格保留');return true;}
  const contact=Object.fromEntries(CONTACT_FIELDS.map(key=>[key,currentBeer().fields[key]]));
  const quoteCurrency=String(item.fields.quoteCurrency||'CNY').toUpperCase(),useQuote=['CNY','RMB','人民币','元'].includes(quoteCurrency);
  const beer=makeBeer(contact);if(!useQuote)beer.libraryQuoteHint='原报价币种 '+quoteCurrency+'，请填写本次人民币单桶价格';beer.fields=normalizeSupplierFields({...item.fields,...Object.fromEntries(Object.entries(contact).filter(([,value])=>String(value||'').trim())),supplierName:supplierIdentity.name,orderedCount:'',quotedPrice:useQuote?(item.fields.quotedPrice||''):''});beer.remoteAttachments=clone(item.fields.attachments||[]);beer.libraryId=item.id;beer.libraryVersion=item.version;beer.updateInformation=maintenance;beer.materialConsent=false;
  const untouched=state.beers.length===1&&!state.beers[0].fields.beerName&&!state.beers[0].files.length;
  const next=[...(untouched?[]:state.beers),beer];if(duplicateSupplierItems(next).some(row=>row.index===next.length-1))return tell('本次已添加该酒款及规格，请在已有项填写数量和价格');
  if(next.length>MAX_BEERS)return tell('本次最多填写20款');
  state.beers=next;state.activeId=beer.id;state.step=0;state.orderMode='library';changed();fillForm();void saveDraft();if(!stay)management.show('create');return true;
}

void start().catch(() => {
  form.inert = true;
  $('#portal-loading-status').hidden=false;
  $('#portal-loading-status').textContent='工作区暂时无法载入，请刷新重试。';
  showError('连接暂时不可用，请刷新后重试；尚未发送任何资料');
});
