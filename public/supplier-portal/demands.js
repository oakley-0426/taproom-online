// Supplier identity and business ownership are enforced by the API. This module
// only renders this supplier's response and keeps an uncertain request stable.
export function installSupplierDemands({call,node,tell,input,button,panel,getIdentity,getView,getGeneration,show}){
 let requestTicket=0,sending=false,reading=false,currentPage=1,lastFingerprint='';const pendingIds=new Set(),dirtyIds=new Set();
 const keyFor=id=>'taproom:supplier-demand-reply:'+getIdentity().scopeId+':'+id;
 const validDate=value=>!value||/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
 const sameView=generation=>getView()==='demands'&&generation===getGeneration();
 function safeToLeave(){if(sending||pendingIds.size){tell('采购需求回复尚待取得回执，请先重试核对原回复。');return false;}dirtyIds.clear();return true;}
 addEventListener('beforeunload',event=>{if(sending||pendingIds.size||dirtyIds.size){event.preventDefault();event.returnValue='';}});
 const canRefresh=()=>!sending&&!pendingIds.size&&!dirtyIds.size;
 async function render(page=1,background=false){
  const generation=getGeneration(),ticket=++requestTicket,result=await call('/api/supplier/demands?page='+page+'&pageSize=10');if(ticket!==requestTicket||!sameView(generation)||background&&!canRefresh())return;const fingerprint=JSON.stringify(result);if(background&&fingerprint===lastFingerprint){const sync=panel.querySelector('.supplier-demand-sync');if(sync)sync.textContent='状态自动更新';return;}lastFingerprint=fingerprint;currentPage=page;
  panel.replaceChildren(node('h2','','门店采购需求'),node('p','management-description','门店从本供应商酒品库选品后，需求会显示在这里。回复可供数量、价格及到货时间后，继续由门店核对确认。'));
  const toolbar=node('div','management-toolbar'),refresh=button('刷新采购需求',()=>render(page).catch(error=>tell(error.message)));refresh.disabled=sending||pendingIds.size>0;toolbar.append(refresh);panel.append(toolbar);const sync=node('p','supplier-demand-sync','状态自动更新');sync.role='status';panel.append(sync);
  if(!result.items?.length)panel.append(node('p','','暂无采购需求。'));
  for(const demand of result.items||[])draw(demand,generation,page);
  const pagination=result.pagination||{page:1,pages:1,total:0},pages=node('div','management-toolbar'),before=button('上一页',()=>render(pagination.page-1).catch(error=>tell(error.message))),after=button('下一页',()=>render(pagination.page+1).catch(error=>tell(error.message)));before.disabled=pagination.page<=1||sending||pendingIds.size>0;after.disabled=pagination.page>=pagination.pages||sending||pendingIds.size>0;pages.append(before,node('span','',`第 ${pagination.page} / ${pagination.pages} 页 · ${pagination.total} 单`),after);panel.append(pages);
 }
 function draw(demand,generation,page){
  const card=node('article','management-card supplier-demand-card');card.dataset.demandId=demand.id;
  card.append(node('h3','',demand.number||demand.id),node('p','',demand.status==='replied'?'已回复门店':'待回复采购需求'),node('small','',new Date(demand.createdAt).toLocaleString('zh-CN',{hour12:false})));
  if(demand.expectedArrivalDate)card.append(node('p','',`门店期望到货：${demand.expectedArrivalDate}`));if(demand.notes)card.append(node('p','supplier-demand-note',`门店备注：${demand.notes}`));
  if(demand.status==='replied'){
   for(const line of demand.items){const reply=demand.reply?.items.find(item=>item.id===line.id);card.append(node('strong','',line.fields.beerName),node('p','',`需求 ${line.count} 桶 · 可供 ${reply?.availableCount??'待核对'} 桶${reply?.availableCount>0?' · ¥ '+reply.quotedPrice+' / 桶':''}${reply?.expectedArrivalDate?' · 预计到货 '+reply.expectedArrivalDate:''}`));}
   if(demand.reply?.notes)card.append(node('p','supplier-demand-note',`回复备注：${demand.reply.notes}`));
   if(demand.submissionId)card.append(node('p','',({pending_review:'供货回复已进入订单记录，待门店确认。',accepted:'门店已确认订购。',partially_confirmed:'门店已部分确认订购，其余明细继续待办。',changes_requested:'门店要求补充资料，请在订单记录继续办理。',rejected:'门店已拒绝本次资料，请在订单记录核对说明。'})[demand.orderStatus]||'供货回复已进入订单记录，可继续查看办理进度。'),button('查看订单记录',()=>show('history')));else card.append(node('p','','本次未提交可供酒品，已将回复发送给门店。'));
   try{sessionStorage.removeItem(keyFor(demand.id));}catch{}pendingIds.delete(demand.id);dirtyIds.delete(demand.id);panel.append(card);return;
  }
  const storageKey=keyFor(demand.id),scope=getIdentity().scopeId;let draft={items:[],notes:''},pending=null,working=false;
  try{const raw=sessionStorage.getItem(storageKey);if(raw){const stored=JSON.parse(raw);if(Array.isArray(stored.items))draft=stored;if(stored.pending?.body?.id===demand.id&&typeof stored.pending.key==='string'){pending=stored.pending;pendingIds.add(demand.id);}}}catch{card.append(node('p','management-warning','本机回复草稿无法读取。如曾发送，请先核对采购需求最新状态。'));}
  const controls=[],entries=[];
  const saveDraft=()=>{const value={items:entries.map(entry=>({id:entry.id,availableCount:entry.count.value,quotedPrice:entry.price.value,expectedArrivalDate:entry.arrival.value})),notes:notes.value,pending};sessionStorage.setItem(storageKey,JSON.stringify(value));};
  const changed=()=>{dirtyIds.add(demand.id);try{saveDraft();state.textContent='回复草稿已保存在当前账号的本机会话中。';}catch{state.textContent='回复草稿未能保存，请保留页面；提交前会再次检查。';}};
  const state=node('p','supplier-demand-response-state');state.role='status';
  const form=node('div','supplier-demand-reply-lines');
  for(const line of demand.items){
   const existing=draft.items.find(item=>item.id===line.id),row=node('section','supplier-demand-reply-line');row.append(node('h4','',line.fields.beerName),node('small','',`${line.fields.brewery||'品牌待补'} · ${line.fields.liters||'?'} L · ${line.fields.packageSpec||'规格待补'}${line.fields.productVersion?' · '+line.fields.productVersion:''} · 门店需求 ${line.count} 桶`));
   const [countLabel,count]=input('可供数量（桶）',existing?.availableCount??String(line.count),'number'),[priceLabel,price]=input('本次报价（元／桶）',existing?.quotedPrice||'','number'),[arrivalLabel,arrival]=input('预计到货日期（选填）',existing?.expectedArrivalDate||demand.expectedArrivalDate||'','date');count.min='0';count.max=String(line.count);count.step='1';price.min='0.01';price.max='999999999.99';price.step='0.01';
   count.setAttribute('aria-label',line.fields.beerName+' 可供数量');price.setAttribute('aria-label',line.fields.beerName+' 本次报价');arrival.setAttribute('aria-label',line.fields.beerName+' 预计到货日期');
   for(const control of [count,price,arrival]){controls.push(control);control.disabled=!!pending;control.addEventListener('input',changed);}entries.push({id:line.id,limit:line.count,count,price,arrival});row.append(countLabel,priceLabel,arrivalLabel);form.append(row);
  }
  const notesLabel=node('label','field','回复备注（选填）'),notes=node('textarea');notes.setAttribute('aria-label','回复备注（选填）');notes.rows=2;notes.maxLength=2000;notes.value=draft.notes||'';notes.disabled=!!pending;notes.addEventListener('input',changed);notesLabel.append(notes);controls.push(notes);
  const consentLabel=node('label','consent'),consent=node('input');consent.type='checkbox';consent.disabled=!!pending;consent.checked=!!pending;consent.addEventListener('change',changed);consentLabel.append(consent,node('span','','已核对本次供货数量、价格及到货信息，发送给门店确认。'));controls.push(consent);
  const issue=node('p','management-warning');issue.role='alert';issue.hidden=true;
  if(pending)state.textContent='已恢复待核对的回复，请重试并取得原回执。';
  const reply=button(pending?'重试并核对原回复':'发送供货回复',async()=>{
   if(working||sending||pendingIds.size&&!pendingIds.has(demand.id))return;
   issue.hidden=true;
   if(!pending){
    if(!consent.checked){issue.textContent='请先勾选已核对本次供货信息';issue.hidden=false;return;}
    if(entries.some(entry=>!/^\d+$/.test(entry.count.value)||Number(entry.count.value)<0||Number(entry.count.value)>entry.limit||!validDate(entry.arrival.value))){issue.textContent='请逐款填写0至需求数量的整数，并核对到货日期';issue.hidden=false;return;}
    if(entries.some(entry=>Number(entry.count.value)>0&&!/^\d{1,9}(?:\.\d{1,2})?$/.test(entry.price.value)||Number(entry.count.value)>0&&Number(entry.price.value)<=0)){issue.textContent='可供数量大于0时，请填写大于0、最多两位小数的本次报价';issue.hidden=false;return;}
    pending={key:'demand-reply-'+crypto.randomUUID(),body:{action:'reply',id:demand.id,version:demand.version,items:entries.map(entry=>({id:entry.id,availableCount:Number(entry.count.value),quotedPrice:Number(entry.count.value)>0?entry.price.value:'',expectedArrivalDate:entry.arrival.value})),notes:notes.value.trim()}};
    try{saveDraft();}catch{pending=null;issue.textContent='本机无法保存回复标识，本次尚未发送。请检查存储后重试。';issue.hidden=false;return;}
   }
   working=sending=true;pendingIds.add(demand.id);controls.forEach(control=>control.disabled=true);reply.disabled=true;issue.hidden=true;state.textContent='正在发送供货回复…';
   try{
    const result=await call('/api/supplier/demands',{method:'POST',headers:{'Idempotency-Key':pending.key},body:pending.body});if(result.ok!==true)throw Error('尚未取得明确的回复成功回执');
    pendingIds.delete(demand.id);dirtyIds.delete(demand.id);pending=null;try{sessionStorage.removeItem(storageKey);}catch{}if(getIdentity().scopeId!==scope)return;tell('供货回复已发送，等待门店核对确认。');if(sameView(generation))void render(page).catch(error=>tell('回复已发送，最新状态暂时无法读取：'+error.message));
   }catch(error){
    if(getIdentity().scopeId!==scope)return;
    const definitive=error.definitiveRejection===true&&error.status>=400&&error.status<500&&![401,403].includes(error.status),uncertain=!definitive;
    if(!uncertain){pending=null;pendingIds.delete(demand.id);controls.forEach(control=>control.disabled=false);try{saveDraft();}catch{}}
    if(sameView(generation)){issue.textContent=error.message+(uncertain?'。回复结果待核对，请重试原回复。':'。请保留当前输入，补齐酒款资料后重试；名称或规格变化需门店重新选品。');issue.hidden=false;reply.textContent=uncertain?'重试并核对原回复':'核对后重新回复';state.textContent='';}
   }finally{working=sending=false;if(sameView(generation))reply.disabled=false;}
  },'primary-button');
  card.append(form,node('p','management-description','填写0表示本次无法供货。可供酒品需先在本供应商资料库补齐基础资料和联系方式。'),notesLabel,consentLabel,reply,button('维护酒款资料',()=>show('library')),issue,state);panel.append(card);
 }
 async function refresh(){if(reading||!canRefresh()||getView()!=='demands'||document.hidden)return;reading=true;const generation=getGeneration();try{await render(currentPage,true);}catch{if(sameView(generation)){const sync=panel.querySelector('.supplier-demand-sync');if(sync)sync.textContent='状态更新暂未完成，可刷新采购需求重试。';}}finally{reading=false;}}
 return {render,refresh,safeToLeave,canRefresh};
}
