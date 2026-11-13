import {renderSupplierPayments} from './payment.js';
import {supplierOrderQuoteTotal} from './order-summary.js';
import {installPortalFeatures} from './features.js';
import {installSupplierDemands} from './demands.js';
import {createOrderLibraryPicker} from './order-library-picker.js';
import {createSupplierWorksheet} from './worksheet.js';
import {normalizeSupplierFields,validateSupplierFields,SUPPLIER_FIELD_DEFINITIONS} from './contracts/integration-contract.mjs';

export function installManagement({api,node,tell,checkIdentity,getIdentity,getState,locked,saveDraft,afterEdit,selectLibrary,openNew}){
  const $=s=>document.querySelector(s),panel=$('#management-panel');let view='home',viewRead=0,statementRead=0,library=[],media={avatar:null,logo:null},historyFingerprint='',historyReading=false,historyRequest=0;
  const button=(label,action,kind='secondary-button')=>{const b=node('button',kind,label);b.type='button';b.addEventListener('click',()=>void action());return b;};
  const input=(label,value='',type='text')=>{const l=node('label','field',label),i=node('input');i.type=type;i.value=value;l.append(i);return [l,i];};
  async function call(path,options){await checkIdentity();const scope=getIdentity().scopeId;const result=await api(path,options);await checkIdentity();if(scope!==getIdentity().scopeId)throw Error('账号已变化，请重新进入');return result;}
  function error(e){tell(e.message||'操作未完成，请保留内容后重试');}
  function updateIdentity(identity){$('#supplier-brand-name').textContent=identity.name+' · 管理系统';$('#members-nav').hidden=identity.role!=='admin';}
  function title(text,description){panel.replaceChildren(node('h2','',text));if(description)panel.append(node('p','management-description',description));}
  let worksheet=null,paymentViews=[];
  const features=installPortalFeatures({call,node,tell,input,button,panel,getIdentity,checkIdentity,show,getView:()=>view,getGeneration:()=>viewRead});
  const demands=installSupplierDemands({call,node,tell,input,button,panel,getIdentity,getView:()=>view,getGeneration:()=>viewRead,show});
  async function show(next){
    if(next==='feedback'){features.feedbackHere();return;}
    if(locked()&&next!=='create'){tell('请先完成当前操作或核对待提交请求');return;}
    if(paymentViews.some(view=>view.safeToLeave?.()===false))return;for(const view of paymentViews)view.dispose();paymentViews=[];
    if(!demands.safeToLeave()||!await features.safeToLeave(next)||worksheet&&!worksheet.safeToLeave())return;worksheet=null;features.setLastPage(next);
    document.querySelector('#portal-navigation')?.classList.remove('menu-open');document.querySelector('#portal-menu-toggle')?.setAttribute('aria-expanded','false');
    panel.classList.toggle('management-worksheet-panel',['library','import'].includes(next));
    const generation=++viewRead;view=next;history.replaceState(null,'','/supplier?view='+encodeURIComponent(next));$('#create-navigation').hidden=next!=='home';$('#workspace').hidden=next!=='create';panel.hidden=['home','create'].includes(next);
    document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-current',String(b.dataset.view===({create:'home',import:'library'}[next]||next))));
    orderOverview.hidden=next!=='home';if(next==='home')void refreshOrderState();
    if(next==='create'){document.querySelector('#order-library-picker')?.remove();const picker=createOrderLibraryPicker({node,button,call,getState,selectLibrary,tell,locked});picker.id='order-library-picker';$('#workspace').prepend(picker);return;}if(next==='home')return;
    panel.replaceChildren(node('p','','正在读取…'));
    try{if(next==='demands')await demands.render();if(next==='library')await renderLibrary();if(next==='statement')await renderStatement();if(next==='members')await renderMembers();if(next==='profile')await renderProfile();if(next==='history')await renderHistory();if(next==='import')await features.renderImport();if(next==='feedback')await features.renderFeedback();if(next==='logo')await renderProfile('logo');}catch(e){if(generation!==viewRead)return;if(view===next){title('暂时无法读取',e.message);panel.append(button('重试',()=>show(next)));}error(e);}
  }
  async function renderLibrary(){
    const generation=viewRead,result=await call('/api/supplier/library');if(view!=='library'||generation!==viewRead)return;library=result.items||[];
    panel.replaceChildren();panel.classList.add('management-worksheet-panel');
    worksheet=createSupplierWorksheet({node,button,call,tell,getIdentity,onImport:()=>show('import'),onReload:()=>show('library'),onOrder:item=>selectLibrary(item),onDetails:item=>selectLibrary(item,true)});
    panel.append(worksheet.root);worksheet.setRows(library);
  }
  async function saveLibrary(beer){
    const state=getState(),pending=state.pendingLibrarySave;
    if(locked()&&!pending)return;
    if(pending){beer=state.beers.find(item=>item.id===pending.beerId);if(!beer)return tell('请保留本机草稿并核对原酒款库保存');}
    const fields=normalizeSupplierFields(beer.fields),issues=validateSupplierFields(fields,{partial:true}).errors;if(!pending&&issues.length)return tell(issues[0].message);
    if(!pending)state.pendingLibrarySave={beerId:beer.id,key:'library-'+crypto.randomUUID(),body:{...(beer.libraryId?{id:beer.libraryId,version:beer.libraryVersion}:{}),fields}};
    const request=state.pendingLibrarySave,b=$('#save-library-beer');b.disabled=true;afterEdit();b.disabled=true;
    try{if(!await saveDraft()){state.pendingLibrarySave=null;throw Error('保存标识未写入本机，尚未发送资料库保存；请检查存储后重试');}const result=await call('/api/supplier/library',{method:'POST',headers:{'Idempotency-Key':request.key},body:request.body});beer.libraryId=result.item.id;beer.libraryVersion=result.item.version;state.pendingLibrarySave=null;await saveDraft();tell('酒款资料库已保存；主软件资料仍须门店准备核对后更新');}
    catch(e){if(e.status>=400&&e.status<500&&![408,429].includes(e.status))state.pendingLibrarySave=null;error(e);}
    finally{b.disabled=false;afterEdit();}
  }
  async function renderStatement(month=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'}).slice(0,7)){
    const generation=viewRead,ticket=++statementRead;title('月供酒账单','按门店实际收货日期及实收桶数统计；关联订单累计付款单独列出。');
    const [label,choice]=input('收货月份',month,'month');panel.append(label);choice.addEventListener('change',async()=>{if(!await features.safeToLeave('statement')){choice.value=month;return;}features.setLastPage('statement');void renderStatement(choice.value).catch(error);});
    const result=await call('/api/supplier/statement?month='+encodeURIComponent(month));if(view!=='statement'||generation!==viewRead||ticket!==statementRead)return;
    if(getIdentity().role==='admin'){const exportLink=node('a','secondary-button','下载本供应商 A4 PDF');exportLink.href='/api/supplier/statement/pdf?month='+encodeURIComponent(month);exportLink.target='_blank';exportLink.rel='noopener noreferrer';panel.append(exportLink);}features.chart(result);
    panel.append(node('p','statement-total',`本月实收 ${result.totalCount} 桶${result.monthlySupplyAmount!==undefined?' · 本月供酒金额 ¥ '+result.monthlySupplyAmount:''}`));
    if(result.unresolvedReceiptCount)panel.append(node('p','management-warning',result.unresolvedMessage));
    if(result.unknownPriceCount)panel.append(node('p','',`${result.unknownPriceCount} 笔实收价格待门店核对，未猜算金额。`));
    const list=node('div','management-list');panel.append(list);if(!result.receipts?.length)list.append(node('p','','本月暂无实收供酒记录。'));
    for(const row of result.receipts||[]){const card=node('article','management-card');card.append(node('h3','',row.beerName),node('p','',`${row.receivedDate} · ${row.count} 桶 · ${row.liters} L / 桶`),node('small','',`订单 ${row.orderNumber||row.orderId||row.purchaseId}`));if('unitPrice'in row)card.append(node('p','',`最终确认单价 ¥ ${row.unitPrice??'待核对'} · 本笔金额 ¥ ${row.amount??'待核对'}`));list.append(card);}
    if(result.orderPayments){panel.append(node('h3','','原采购累计付款（不含结算更正）'),node('p','','以下为原采购商品金额与累计付款，不含结算更正，不能视为本月付款；更正后的应付和余额见下方付款对账。'));for(const row of result.orderPayments){const card=node('article','management-card');card.append(node('strong','',row.orderNumber||row.orderId),node('p','',`订单总额 ¥ ${row.orderTotal??'待核对'} · 累计已付 ¥ ${row.cumulativePaid??'待核对'} · 累计未付 ¥ ${row.cumulativeUnpaid??'待核对'}`));panel.append(card);}}
    await features.renderPaymentStatements(month,()=>ticket===statementRead&&generation===viewRead);
  }
  const notificationRegion=node('section','supplier-system-notifications');notificationRegion.setAttribute('aria-label','系统内订单提醒');notificationRegion.hidden=true;document.querySelector('.portal-workspace-heading')?.after(notificationRegion);
  const paymentLabel=payment=>({unpaid:'未付款',partial:'部分付款',paid:'已付款',unknown:'金额待核对'})[payment?.status]||'付款状态待核对';
  const cny=value=>(Number(value||0)/100).toFixed(2);
  function showNotifications(result){
    const notifications=result.notifications||result.submissions?.flatMap(row=>row.notifications||[])||[],seen=new Set(),unique=notifications.filter(item=>item.id&&!seen.has(item.id)&&seen.add(item.id));
    notificationRegion.hidden=!unique.length;notificationRegion.replaceChildren();if(!unique.length)return;
    notificationRegion.append(node('strong','','系统内提醒 · 门店已确认订购'));
    const latest=unique[0],message=node('span','',latest.message||'已有酒款确认订购，可核对后登记实际发货');notificationRegion.append(message,button('查看对应订单',async()=>{openOrders.add(latest.submissionId);await show('history');const card=[...panel.querySelectorAll('[data-submission-id]')].find(card=>card.dataset.submissionId===latest.submissionId);card?.scrollIntoView({block:'center',behavior:'smooth'});card?.focus();}));
  }
  const orderOverview=node('section','management-panel supplier-order-overview');orderOverview.setAttribute('aria-label','历史订单总览');$('#create-navigation').after(orderOverview);
  let historyQuery='',historyFilter='all',historyPage=1;const openOrders=new Set();
  function orderDate(row){const date=new Date(row.createdAt);return Number.isFinite(date.getTime())?date.toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'}):'日期待核对';}
  function orderSummary(row){const count=(row.items||[]).reduce((sum,item)=>sum+(Number(item.fields?.orderedCount)||0),0),amount=getIdentity().role==='admin'?supplierOrderQuoteTotal(row.items):null;return `${orderDate(row)} · ${row.documentNumber||row.receiptId} · ${amount===null||amount===undefined?'金额按权限核对':'¥ '+cny(amount)} · ${row.items?.length||0} 款 / ${count} 桶`;}
  function drawOverview(result){orderOverview.hidden=view!=='home';orderOverview.replaceChildren(node('h2','','历史订单总览'),button('查看全部订单',()=>show('history')));if(!result.submissions?.length)orderOverview.append(node('p','','暂无订单，创建后可在这里跟进。'));for(const row of (result.submissions||[]).slice(0,4)){const card=button('',async()=>{openOrders.add(row.receiptId);await show('history');const item=[...panel.querySelectorAll('[data-submission-id]')].find(item=>item.dataset.submissionId===row.receiptId);item?.scrollIntoView({block:'center'});item?.focus();},'supplier-order-overview-card');card.append(node('strong','',orderSummary(row)),node('span','supplier-order-status',row.completion?.label||'状态待核对'),node('small','',(row.items||[]).map(item=>`${item.fields?.beerName||'酒款待核对'} ${item.fields?.liters||'?'}L × ${item.fields?.orderedCount||'?'}桶`).join('；')));orderOverview.append(card);}}
  function drawHistory(result){
    const scroll=window.scrollY;for(const view of paymentViews)view.dispose();paymentViews=[];
    title('全部订单','按整单查看确认、发货、实收、实际付款及收款反馈。');
    const sync=node('p','history-sync');sync.setAttribute('role','status');sync.textContent='状态自动更新';panel.append(sync);
    const controls=node('div','supplier-history-controls'),[queryLabel,queryInput]=input('搜索订单或酒款',historyQuery),filterLabel=node('label','field','订单状态'),filter=node('select');for(const [value,text] of [['all','全部状态'],['pending','待办理'],['completed','已办结'],['returned','退回补充']]){const option=node('option','',text);option.value=value;filter.append(option);}filter.value=historyFilter;filterLabel.append(filter);const apply=()=>{historyQuery=queryInput.value;historyFilter=filter.value;historyPage=1;drawHistory(result);};queryInput.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();apply();}});controls.append(queryLabel,filterLabel,button('搜索 / 筛选',apply));panel.append(controls);
    const query=historyQuery.normalize('NFKC').trim().toLocaleLowerCase(),rows=(result.submissions||[]).filter(row=>(!query||[row.documentNumber,row.receiptId,...(row.items||[]).flatMap(item=>[item.fields?.beerName,item.fields?.brewery])].join(' ').normalize('NFKC').toLocaleLowerCase().includes(query))&&(historyFilter==='all'||historyFilter==='completed'&&row.completion?.status==='completed'||historyFilter==='pending'&&row.completion?.status!=='completed'||historyFilter==='returned'&&row.status==='changes_requested'));
    const pages=Math.max(1,Math.ceil(rows.length/20));historyPage=Math.min(historyPage,pages);panel.append(node('p','',`${rows.length} 张订单 · 第 ${historyPage} / ${pages} 页`));if(!rows.length)panel.append(node('p','','暂无符合条件的订单。'));
    for(const row of rows.slice((historyPage-1)*20,historyPage*20)){
      const card=node('article','management-card supplier-order-card');card.dataset.submissionId=row.receiptId;card.tabIndex=-1;
      const header=node('div','supplier-order-header'),summary=node('div'),actions=node('div','supplier-order-header-actions'),logistics=row.logistics;
      summary.append(node('h3','',orderSummary(row)),node('p','supplier-order-status',row.completion?.label||({pending_review:'待门店确认',accepted:'门店已确认订购',changes_requested:'退回补充',rejected:'已拒绝',partially_confirmed:'部分确认订购'})[row.status]||row.status));if(row.message)summary.append(node('small','management-warning',row.message));
      const eligible=logistics?.items?.some(item=>item.canShip&&item.remainingToShip>0);actions.append(button(eligible?'登记已发货':'查看物流 / 登记发货',()=>features.renderShipments(row.receiptId),eligible?'primary-button':'secondary-button'));header.append(summary,actions);card.append(header);
      const lines=node('div','supplier-order-lines supplier-order-lines-compact');for(const item of row.items||[]){const progress=logistics?.items?.find(candidate=>candidate.id===item.id);lines.append(node('p','',`${item.fields?.beerName||item.id} · ${item.fields?.liters||'?'} L / ${item.fields?.packageSpec||'规格待补'} · ${item.fields?.orderedCount||'?'} 桶${progress?` · 已发 ${progress.shipped} / 实收 ${progress.received}`:''}`));}card.append(lines);
      const details=node('details','supplier-order-detail'),toggle=node('summary','','查看订单详情'),body=node('div','supplier-order-detail-body');details.append(toggle,body);details.open=openOrders.has(row.receiptId);
      body.append(node('p','',`单号：${row.documentNumber||row.receiptId} · 来源：${row.source==='store'?'门店订购':'供应商提交'}`));if(row.payment)body.append(node('p','supplier-payment-status',`${paymentLabel(row.payment)}${row.payment.status!=='unknown'?` · 已付 ¥ ${cny(row.payment.paidCents)} · 未付 ¥ ${cny(row.payment.outstandingCents)}`:''}`));
      for(const item of row.items||[]){const source=node('details'),label=node('summary','',item.fields?.beerName||item.id);source.append(label);for(const def of SUPPLIER_FIELD_DEFINITIONS){const key=def.key||def.name;if(key&&key!=='attachments'&&item.fields?.[key])source.append(node('p','',`${def.label||key}：${item.fields[key]}`));}for(const file of item.fields?.attachments||[]){const link=node('a','secondary-button','查看来源图片：'+file.name);link.href='/api/supplier/uploads/'+encodeURIComponent(file.id);link.target='_blank';link.rel='noopener noreferrer';source.append(link);}body.append(source);}
      if(['changes_requested','partially_confirmed'].includes(row.status)&&row.items?.some(item=>item.status!=='confirmed'))body.append(button('补充退回的明细',()=>{tell('按门店说明补齐待办资料；已确认项将保留');const state=getState();state.returnedSubmissionId=row.receiptId;state.returnedSubmissionVersion=row.version;state.sourceDocumentIds=row.documentIds||[];state.documentNumber=row.documentNumber||'';state.beers=row.items.filter(item=>item.status!=='confirmed').map(item=>({id:item.id,sourceItemId:item.id,libraryId:item.libraryId,libraryVersion:item.libraryVersion,fields:normalizeSupplierFields(item.fields),remoteAttachments:item.fields.attachments||[],files:[],materialConsent:false,furthestStep:0}));state.orderMaterialPermission=null;state.submissionConsent=false;if(state.beers.length){state.activeId=state.beers[0].id;openNew({resume:true});show('create');}}));
      let paymentStarted=false;const loadPayment=()=>{if(paymentStarted||!details.open||getIdentity().role!=='admin')return;paymentStarted=true;const generation=viewRead;void renderSupplierPayments({call,node,tell,input,button,container:body,getIdentity,current:()=>view==='history'&&viewRead===generation&&card.isConnected,...(row.source==='store'?{purchaseIds:row.items.map(item=>item.id)}:{submissionId:row.receiptId})}).then(result=>{if(result)paymentViews.push(result);}).catch(error);};details.addEventListener('toggle',()=>{if(details.open){openOrders.add(row.receiptId);loadPayment();}else openOrders.delete(row.receiptId);});card.append(details);panel.append(card);loadPayment();
    }
    const pagesRow=node('div','supplier-history-controls'),previous=button('上一页',()=>{historyPage--;drawHistory(result);}),next=button('下一页',()=>{historyPage++;drawHistory(result);});previous.disabled=historyPage<=1;next.disabled=historyPage>=pages;pagesRow.append(previous,next);panel.append(pagesRow);window.scrollTo({top:scroll});
  }
  async function renderHistory(){const generation=viewRead,ticket=++historyRequest,result=await call('/api/supplier/intake');if(ticket!==historyRequest||view!=='history'||generation!==viewRead||features.currentShipment())return;showNotifications(result);historyFingerprint=JSON.stringify(result);drawHistory(result);}
  async function refreshOrderState(){
    if(document.hidden||historyReading||locked()||paymentViews.some(view=>view.canRefresh?.()===false)||!features.canRefresh()||worksheet&&!worksheet.canRefresh()||features.currentShipment())return;historyReading=true;const generation=viewRead,ticket=++historyRequest;
    try{if(view==='library'&&worksheet?.canRefresh()){const result=await call('/api/supplier/library');if(view==='library'&&generation===viewRead&&worksheet?.canRefresh()){const next=JSON.stringify(result.items||[]);if(next!==JSON.stringify(library)){library=result.items||[];worksheet.setRows(library);}}}if(view==='demands')await demands.refresh();const result=await call('/api/supplier/intake');if(generation!==viewRead||ticket!==historyRequest)return;showNotifications(result);drawOverview(result);if(view==='history'){const fingerprint=JSON.stringify(result);if(fingerprint!==historyFingerprint){historyFingerprint=fingerprint;drawHistory(result);}else{const sync=panel.querySelector('.history-sync');if(sync)sync.textContent='状态自动更新';}}}
    catch(e){if(generation===viewRead&&ticket===historyRequest&&view==='history'){const sync=panel.querySelector('.history-sync');if(sync)sync.textContent='状态更新暂未完成，可重新进入订单记录重试';}}
    finally{historyReading=false;}
  }
  setInterval(()=>void refreshOrderState(),12000);for(const event of ['focus','pageshow','taproom:supplier-order-refresh'])window.addEventListener(event,()=>void refreshOrderState());document.addEventListener('visibilitychange',()=>void refreshOrderState());
  async function renderMembers(){
    if(getIdentity().role!=='admin')throw Error('仅供应商管理员可管理成员');const generation=viewRead,data=await call('/api/supplier/members');if(view!=='members'||generation!==viewRead)return;title('本供应商成员','每位成员使用独立登录账号。角色或密码变化会撤销旧会话；至少保留一名启用的管理员。');
    panel.append(button('新增成员',()=>editMember()));
    for(const member of data.members||[]){const card=node('article','management-card');card.append(node('h3','',member.displayName||member.loginName),node('p','',`${member.loginName} · ${member.role==='admin'?'管理员':'运营'} · ${member.enabled?'已启用':'已停用'}`));card.append(button('调整角色',()=>editMember(member)),button('重置密码',()=>editMember(member,true)),button(member.enabled?'停用':'启用',async()=>{if(!confirm(`确认${member.enabled?'停用':'启用'}此成员？旧会话将失效。`))return;try{await call('/api/supplier/members',{method:'POST',headers:{'Idempotency-Key':crypto.randomUUID()},body:{action:'disable',memberId:member.id,accountVersion:member.version,disabled:member.enabled}});await show('members');}catch(e){error(e);}}));panel.append(card);}
  }
  function editMember(member=null,reset=false){
    const dialog=node('dialog','management-dialog'),f=node('form');f.method='dialog';const heading=reset?'重置成员密码':member?'调整成员角色':'新增成员';f.append(node('h2','',heading));
    const [ln,login]=input('登录账号',member?.loginName||'');login.maxLength=200;login.disabled=!!member;
    const [dn,display]=input('成员姓名',member?.displayName||'');display.maxLength=80;
    const roleLabel=node('label','field','成员角色'),role=node('select');for(const [value,text]of [['operator','运营'],['admin','管理员']]){const option=node('option','',text);option.value=value;role.append(option);}role.value=member?.role||'operator';role.setAttribute('aria-label','成员角色');roleLabel.append(role);
    if(!reset)f.append(ln,dn,roleLabel);
    const [pl,password]=input('初始密码','','password'),[cl,confirmPassword]=input('再次输入密码','','password');password.autocomplete='new-password';confirmPassword.autocomplete='new-password';password.maxLength=confirmPassword.maxLength=128;
    if(reset||!member)f.append(pl,cl,node('p','','密码须为12—128位，同时包含字母和数字；首次登录需改密。'));
    const issue=node('p','auth-error');issue.role='alert';f.append(issue);let sending=false,request=null,uncertain=false;const key=crypto.randomUUID();
    const save=button('保存',async()=>{if(sending)return;issue.textContent='';for(const i of [password,confirmPassword,login])i.removeAttribute('aria-invalid');if(!request&&(reset||!member)){if(password.value.length<12||password.value.length>128||!/[A-Za-z]/.test(password.value)||!/[0-9]/.test(password.value)){password.setAttribute('aria-invalid','true');issue.textContent='密码须为12—128位，并同时包含字母和数字';return;}if(password.value!==confirmPassword.value){confirmPassword.setAttribute('aria-invalid','true');issue.textContent='两次输入的密码不一致';return;}}
      sending=true;save.disabled=true;try{if(!request)request={action:reset?'reset':member?'update':'create',...(member?{memberId:member.id,accountVersion:member.version}:{}),...(!reset?{...(!member?{loginName:login.value}:{}),displayName:display.value,role:role.value}:{}),...(reset||!member?{password:password.value}:{})};for(const i of [login,display,role,password,confirmPassword])i.disabled=true;await call('/api/supplier/members',{method:'POST',headers:{'Idempotency-Key':key},body:request});uncertain=false;dialog.close();await show('members');tell('成员账号已保存');}catch(e){uncertain=!e.status||e.status>=500;issue.textContent=e.message+(uncertain?'。结果待核对，请重试同一保存；输入已锁定。':'');if(!uncertain){request=null;for(const i of [display,role,password,confirmPassword])i.disabled=false;login.disabled=!!member;}save.textContent=uncertain?'重试并核对原保存':'保存';}finally{sending=false;save.disabled=false;}});
    f.append(button('取消',()=>{if(!sending&&!uncertain)dialog.close();else issue.textContent='请先重试核对本次保存结果';}),save);dialog.append(f);document.body.append(dialog);dialog.addEventListener('cancel',e=>{if(sending||uncertain)e.preventDefault();});dialog.addEventListener('close',()=>dialog.remove());dialog.showModal();
  }
  async function renderProfile(selected='avatar'){const generation=viewRead,result=await call('/api/supplier/media');if(!['profile','logo'].includes(view)||generation!==viewRead)return;media=result;title(selected==='logo'?'企业头像':'我的个人头像',selected==='logo'?'企业头像按供应商保存，只有本企业管理员可以维护。':'个人头像仅属于当前登录成员。');for(const kind of [selected]){const card=node('article','management-card');card.append(node('h3','',kind==='avatar'?'我的个人头像':'本供应商企业 Logo'));const img=node('img','profile-image');img.alt=kind==='avatar'?'个人头像':'企业 Logo';img.src=media[kind]?.url||'/supplier-portal/assets/brand-logo.png';card.append(img);if(kind==='avatar'||getIdentity().role==='admin'){const [label,file]=input(kind==='avatar'?'上传或更换头像':'上传或更换企业 Logo','','file');file.accept='image/jpeg,image/png,image/webp';card.append(label);file.addEventListener('change',async()=>{const selected=file.files[0];file.value='';if(!selected)return;file.disabled=true;try{if(selected.size>2*1024*1024||!selected.size)throw Error('图片需大于0且不超过2MB');const dataBase64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(selected);});await call('/api/supplier/media/'+kind,{method:'PUT',body:{type:selected.type,dataBase64,version:media[kind]?.version||0}});tell('图片已更新');if(generation===viewRead&&view===(kind==='logo'?'logo':'profile'))await show(kind==='logo'?'logo':'profile');if(kind==='logo')$('#enterprise-logo').src='/api/supplier/media/logo?v='+Date.now();}catch(e){error(e);}finally{file.disabled=false;}});}else card.append(node('p','','仅管理员可更换企业 Logo'));panel.append(card);}}
  document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>void show(b.dataset.view)));
  $('#new-order-entry').addEventListener('click',()=>{openNew();void show('create');});$('#library-order-entry').addEventListener('click',()=>void show('create'));$('#resume-order-entry').addEventListener('click',()=>void show('create'));
  $('#supplier-feedback-entry')?.addEventListener('click',()=>void features.feedbackHere());
  $('#enterprise-profile-entry')?.addEventListener('click',()=>void show('logo'));
  $('#portal-menu-toggle')?.addEventListener('click',()=>{const nav=$('#portal-navigation'),open=nav.classList.toggle('menu-open');$('#portal-menu-toggle').setAttribute('aria-expanded',String(open));});
  updateIdentity(getIdentity());
  void refreshOrderState();
  void call('/api/supplier/media').then(result=>{media=result;if(result.logo?.url)$('#enterprise-logo').src=result.logo.url;}).catch(()=>{});
  addEventListener('beforeunload',event=>{if(worksheet&&(worksheet.hasDirty()||worksheet.isPending())){event.preventDefault();event.returnValue='';}});
  return {show,updateIdentity,saveLibrary,canLeave:async()=>demands.safeToLeave()&&await features.safeToLeave('leave')&&(!worksheet||worksheet.safeToLeave())};
}
