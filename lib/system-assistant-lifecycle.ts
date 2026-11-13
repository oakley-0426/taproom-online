import type {AssistantContext,AssistantIntent,AssistantTool,AssistantToolResolution} from './system-assistant-tools';
import {availablePhysicalTaps,command,current,statusNames,type Keg} from './domain';
import {beerAbvIssue} from './beer-information';
import type {LifecyclePlan} from './lifecycle-types';
import type {Purchase} from './procurement';
import type {PosterEdits,PosterTemplate} from './poster-renderer';
import {posterBeerOptions,posterBeerContent} from './poster-beers';
import {briefFromBeer,validBrief} from './poster-copy';
import {isCopyKey} from './poster-layout';
import {lifecyclePosterPriceText,lifecyclePosterTemplateMatches} from './lifecycle-poster';
import {lifecycleCup,lifecyclePricing,lifecyclePurchaseVersion,lifecycleSupplierVersion,lifecycleValidity,lifecycleBeerVersion,lifecycleManualPrices} from './lifecycle';
import {previewStandardPrices,pricingConfiguration,priceIds} from './pricing';
import type {Permission} from './permissions';
import {currentPosterTemplates,posterTemplateById} from './poster-template-versions';
import {purchaseOrders,type PurchaseOrderImport} from './purchase-orders';
import {resolveAssistantIntent} from './system-assistant-tools';
import {pricingCupTemplateGroup,posterTemplateFitsCup} from './cup-template-link';

const templates=currentPosterTemplates;
export const assistantLifecycleReadPermissions:Permission[]=['purchase.view','beer.view','catalog.view','supplier.view'];
export type AssistantPosterPreparation={plan:LifecyclePlan;template:PosterTemplate;draft:Record<string,unknown>;originalRefs:string[]};
export type AssistantLifecycleData={plans:LifecyclePlan[];cups:{id:string;name:string}[];imports?:PurchaseOrderImport[];selectedPurchaseId?:string;posterBaseline?:AssistantPosterPreparation};
export type AssistantLifecycleReview={action:'save-pricing'|'confirm-beer'|'archive-poster'|'batch';planId?:string;purchaseId:string;beerId:string};
export type AssistantKegOperation={id:string;status:Keg['status'];statusLabel:string;slot:string;tap?:number;paused?:boolean;canMount:boolean;mountBlocker?:string;availableTaps:number[]};
export type AssistantWorkOrder={kegs?:AssistantKegOperation[];paymentStatus?:Purchase['paymentStatus'];purchaseId:string;beerId:string;beerName:string;planId?:string;stage:string;storePrice?:string;cupName?:string;receivedCount:number;orderedCount:number};
export type AssistantLifecycleModelFacts={selectedPurchaseId?:string;orderGroups:{id:string;number:string;lines:{lineId:string;purchaseId:string;beerId:string;beerName:string;cost:string;liters:number}[]}[];workOrders:AssistantWorkOrder[];cups:{id:string;name:string}[];templates:{id:string;name:string;fields:string[]}[];posterDraft?:{planId:string;templateId:string;textEdits:Record<string,string>}};
export function assistantLifecycleModelFacts(context:AssistantContext):AssistantLifecycleModelFacts|undefined{
 if(!assistantLifecycleReadPermissions.every(permission=>context.permissions.includes(permission)))return;
 const baseline=context.lifecycle?.posterBaseline;
 // Model evidence has an explicit projection, independent of future UI-only
 // work-order properties. Keep every authorized current keg operation field.
 const workOrders=assistantWorkOrders(context).slice(0,60).map(order=>({purchaseId:order.purchaseId,beerId:order.beerId,beerName:order.beerName,stage:order.stage,receivedCount:order.receivedCount,orderedCount:order.orderedCount,...(order.paymentStatus!==undefined?{paymentStatus:order.paymentStatus}:{}),...(order.planId?{planId:order.planId}:{}),...(order.storePrice?{storePrice:order.storePrice}:{}),...(order.cupName?{cupName:order.cupName}:{}),...(order.kegs!==undefined?{kegs:order.kegs.map(keg=>({id:keg.id,status:keg.status,statusLabel:keg.statusLabel,slot:keg.slot,...(keg.tap!==undefined?{tap:keg.tap}:{}),...(keg.paused!==undefined?{paused:keg.paused}:{}),canMount:keg.canMount,...(keg.mountBlocker?{mountBlocker:keg.mountBlocker}:{}),availableTaps:[...keg.availableTaps]}))}:{})}));
 return {...(context.lifecycle?.selectedPurchaseId?{selectedPurchaseId:context.lifecycle.selectedPurchaseId}:{}),orderGroups:purchaseOrders(context.state,{imports:context.lifecycle?.imports}).slice(0,20).map(group=>({id:group.id,number:group.number,lines:group.lines.slice(0,8).map(line=>({lineId:line.lineId,purchaseId:line.purchaseId,beerId:line.beerId,beerName:line.beerName,cost:line.purchaseCost,liters:line.liters}))})),workOrders,cups:(context.lifecycle?.cups||[]).slice(0,100).map(cup=>({id:cup.id,name:cup.name})),templates:templates.map(item=>({id:item.id,name:item.name,fields:item.fields.map(field=>field.key)})),...(baseline?{posterDraft:{planId:baseline.plan.id,templateId:baseline.template.id,textEdits:Object.fromEntries(Object.entries(baseline.draft.edits as PosterEdits).map(([key,edit])=>[key,edit.text]))}}:{})};
}
const str=(max=150)=>({type:'string' as const,minLength:1,maxLength:max});
export const assistantManualPricesSchema={type:'object' as const,properties:Object.fromEntries(priceIds.map(id=>[id,str(2000)])),additionalProperties:false as const};
const targets={order:str(200),purchase:str(),plan:str(),beer:str()};
const textProperties=Object.fromEntries([...new Set(templates.flatMap(template=>template.fields.map(field=>field.key)))].map(key=>[key,{type:'string' as const,maxLength:500}]));
export const assistantPosterPatchSchema={type:'object' as const,properties:{templateId:str(100),textEdits:{type:'object' as const,properties:textProperties,additionalProperties:false as const}},additionalProperties:false as const};
const define=(name:string,label:string,risk:'read'|'write',extra:Permission[],properties:Record<string,any>,description:string):AssistantTool=>({name,label,risk,permissions:[...assistantLifecycleReadPermissions,...extra],description,schema:{type:'object',properties,additionalProperties:false},...(risk==='write'?{commandType:'lifecycle'}:{})});
export const assistantLifecycleTools:AssistantTool[]=[
 define('plan_lifecycle_lines','逐酒款列出生命周期动作和缺项','read',[],{order:str(200),lines:{type:'array',minItems:1,maxItems:8,items:{type:'object',properties:{action:{type:'string',enum:['save-pricing','confirm-beer','prepare-poster','archive-poster','pricing-preview','skip']},...targets,selectedCupId:{type:'string',enum:['C330','C355','C375','C400']},catalogCup:str(),costAdjustment:{type:'string',enum:['none','85-percent']},manualPrices:assistantManualPricesSchema,template:str(100),textEdits:{type:'object',properties:textProperties,additionalProperties:false}},required:['action'],additionalProperties:false}}},'整单或多款分别列1至8行。order可为准确订购单头ID或单号，仅指定order时展开所有款缺项，不默认处理首款；每行明确自己的purchase/plan/beer及动作参数，未列出的同单款也保留待补行。不可将任一款杯型、成本、人工价格或文案传播到其它行。manualPrices仅记录用户明确要求的低价人工价；空对象明确恢复本款默认45元。skip只跳过该行。先展开逐行签名预览，人可逐款确认；安全合批的定价/资料确认另给整批预览。'),
 define('query_lifecycle','查询或切换生命周期工单','read',[],targets,'查询全部或指定采购/酒款/准备工单的最新阶段、杯型字典和模板；同名多单必须核对ID。指定另一单即可切换，不把上一需求当作执行限制。'),
 define('pricing_from_purchase','按具体采购成本和容量测算杯价','read',[],{...targets,costAdjustment:{type:'string',enum:['none','85-percent']},manualPrices:assistantManualPricesSchema},'从所指定采购读取当前成本与容量，比较所有杯价，不猜20L，不从另一单取成本；只读，尚未保存杯型。manualPrices仅预览用户明确提出的低价人工价，公式区不允许覆盖。缺成本先update_purchase_cost。'),
 define('save_pricing_plan','保存本采购的定价和人工杯型映射','write',['purchase.edit'],{...targets,selectedCupId:{type:'string',enum:['C330','C355','C375','C400']},catalogCup:str(),costAdjustment:{type:'string',enum:['none','85-percent']},manualPrices:assistantManualPricesSchema},'保存版本化工单准备方案：必须明确选择C330/C355/C375/C400及现有资料杯型ID或唯一名称。服务器按该单真实成本容量重算；20L有效成本≤630元、30L及29.3L≤945元时六价默认45元，允许manualPrices记录用户明确人工改价；其它成本公式价只读。只改杯型时保留同一来源和成本口径已有人工价，manualPrices空对象明确恢复六价默认45元。会清空该方案旧资料确认和海报当前状态但保留历史，不发布售价。'),
 define('confirm_plan_beer','确认工单同ID酒款资料','write',['beer.edit'],targets,'确认当前准备工单关联的同ID酒款主档快照，人审后保存；不另建酒款，基本资料要先edit_beer。'),
 ...['prepare_poster','archive_poster'].map(name=>define(name,name==='prepare_poster'?'准备并预览本工单海报':'归档本工单海报','write',['catalog.edit','files.write'],{...targets,template:str(100),textEdits:{type:'object',properties:textProperties,additionalProperties:false}},'从已确认工单的同ID酒款、杯型、杯价生成可恢复海报候选，允许明确指定模板ID/唯一名称和逐文字区textEdits。只是签名候选，必须显示成图供人核对模板杯型并确认才实际归档；PNG/PSD由受控前端桥接渲染上传。杯型、容量、价格写入独立price区域；attributes始终是产地/ABV/IBU，不得用杯价覆盖。旧模板数字编号匹配同源新版，原归档保持原样。杯价文字区保留真实杯型和价格；更改价格须返回save_pricing_plan，不接受图片dataURL或任意原件地址。')),
];
export const isAssistantLifecycleTool=(tool:string)=>assistantLifecycleTools.some(item=>item.name===tool);
export function assistantLifecycleCommandPermissions(payload:Record<string,unknown>):Permission[]{const action=payload.action;return [...assistantLifecycleReadPermissions,...(action==='save-pricing'?['purchase.edit' as const]:action==='confirm-beer'?['beer.edit' as const]:action==='archive-poster'?['catalog.edit' as const,'files.write' as const]:[])];}
class Clarification extends Error{}
const normalize=(value:string)=>value.normalize('NFKC').trim().toLocaleLowerCase();
function one<T>(items:T[],label:string,display:(item:T)=>string){if(items.length!==1)throw new Clarification(items.length?`${label}匹配多项，请明确编号：${items.slice(0,8).map(display).join('；')}`:`未找到${label}，请提供准确编号。`);return items[0];}
function supplierVersion(context:AssistantContext,supplierId:string){return lifecycleSupplierVersion(context.suppliers?.find(item=>(item.id||item._id)===supplierId));}
function orderFor(context:AssistantContext,ref:unknown){return one(purchaseOrders(context.state,{imports:context.lifecycle?.imports}).filter(group=>group.id===ref||normalize(group.number)===normalize(String(ref))),'订购单头',group=>`${group.number}（${group.id}，${group.lines.length}款）`);}
/** This is a read-only rehearsal of the original command, including account,
 * expiry, allocation, same-beer and paused-binding constraints. It never persists. */
export function assistantKegOperation(context:AssistantContext,keg:Keg):AssistantKegOperation{
 const binding=current(context.state,keg.id),free=availablePhysicalTaps(context.state);
 const result:AssistantKegOperation={id:keg.id,status:keg.status,statusLabel:statusNames[keg.status],slot:keg.slot,...(binding?{tap:binding.tap,paused:binding.paused}:{}),canMount:false,availableTaps:[]};
 if(binding)return {...result,mountBlocker:binding.paused?'当前绑定已暂停，仍占用酒头与销售位；请按原绑定恢复或下枪':'当前已在枪上，请办理暂停或下枪'};
 if(!free.length)return {...result,mountBlocker:'20个物理酒头均已占用，暂停仍占绑定'};
 try{
  command(context.state,'mount',{kegId:keg.id,tap:free[0],connectionConfirmed:true,reason:''},{id:'eligibility-read',name:'只读资格核对',permissions:[...context.permissions] as Permission[],mustChangePassword:context.mustChangePassword},new Date(context.now??Date.now()).toISOString());
  return {...result,canMount:true,availableTaps:free};
 }catch(error){return {...result,mountBlocker:error instanceof Error?error.message:'当前资格暂不可确认，请查看实物酒桶'};}
}
export function assistantWorkOrders(context:AssistantContext):AssistantWorkOrder[]{
 if(!assistantLifecycleReadPermissions.every(permission=>context.permissions.includes(permission)))return [];
 return context.state.purchases.map(purchase=>{
  const beer=context.state.beers.find(item=>item.id===purchase.beerId),plan=context.lifecycle?.plans.find(item=>item.purchaseId===purchase.id&&item.beerId===purchase.beerId),validity=plan?lifecycleValidity(plan,purchase,beer,context.lifecycle?.cups||[],supplierVersion(context,purchase.supplierId)):null;
  const pricingCurrent=!!validity?.purchaseCurrent&&validity.cupCurrent,beerCurrent=pricingCurrent&&validity?.beerCurrent;
  const kegs=context.permissions.includes('inventory.view')?context.state.kegs.filter(keg=>keg.beerId===purchase.beerId&&(keg.purchaseId?keg.purchaseId===purchase.id:purchase.receiptIds.includes(keg.id))).map(keg=>assistantKegOperation(context,keg)):undefined;
  return {purchaseId:purchase.id,beerId:purchase.beerId,beerName:beer?.name||'',paymentStatus:purchase.paymentStatus,...(kegs?{kegs}:{}),...(plan?{planId:plan.id,storePrice:plan.pricing.storePrice||undefined,cupName:plan.cup.catalogCupName}:{}),stage:!plan?'待测价':!pricingCurrent?'准备来源待重核':!beerCurrent?'待确认同ID资料':!plan.poster?'待备存海报':purchase.receiptIds.length<purchase.count?'海报已备存，等待剩余实收':'已实收，查看酒桶',receivedCount:purchase.receiptIds.length,orderedCount:purchase.count};
 });
}
function target(context:AssistantContext,args:Record<string,unknown>){
 const lifecycle=context.lifecycle;if(!lifecycle)throw new Clarification('工单资料尚未载入，请重新读取助手');
 let plan=args.plan?one(lifecycle.plans.filter(item=>item.id===args.plan),'准备工单',item=>item.id):undefined;
 let candidates=context.state.purchases;
 if(args.order){const group=orderFor(context,args.order);candidates=candidates.filter(item=>group.purchaseIds.includes(item.id));}
 if(args.purchase)candidates=candidates.filter(item=>item.id===args.purchase);
 else if(plan)candidates=candidates.filter(item=>item.id===plan!.purchaseId);
 else if(args.beer){const beer=one(context.state.beers.filter(item=>item.id===args.beer||normalize(item.name)===normalize(String(args.beer))||normalize(item.brewery+' · '+item.name)===normalize(String(args.beer))),'酒款',item=>`${item.name}（${item.id}）`);candidates=candidates.filter(item=>item.beerId===beer.id);}
 else if(lifecycle.selectedPurchaseId&&!args.order)candidates=candidates.filter(item=>item.id===lifecycle.selectedPurchaseId);
 else if(args.order){} // A header with several lines must remain ambiguous here.
 else throw new Clarification('请明确采购单、准备工单或酒款；也可先查询工单并选择。');
 const purchase=one(candidates,'采购单',item=>`${item.id} · ${item.liters}L · ${item.purchasePrice||'缺成本'}元`),beer=context.state.beers.find(item=>item.id===purchase.beerId);if(!beer)throw new Clarification('采购关联酒款主档已不存在');
 if(args.beer&&args.beer!==beer.id&&normalize(String(args.beer))!==normalize(beer.name)&&normalize(String(args.beer))!==normalize(beer.brewery+' · '+beer.name))throw new Clarification('指定酒款与采购不是同ID，请核对');
 if(plan&&plan.purchaseId!==purchase.id)throw new Clarification('指定的采购与准备工单不对应');
 plan??=lifecycle.plans.find(item=>item.purchaseId===purchase.id&&item.beerId===beer.id);
 return {purchase,beer,plan,lifecycle};
}
export function resolveAssistantLifecycle(intent:AssistantIntent,context:AssistantContext):AssistantToolResolution{
 const definition=assistantLifecycleTools.find(item=>item.name===intent.tool)!,common={intent,tool:intent.tool,label:definition.label,risk:definition.risk},ready=(summary:string,extra:Record<string,unknown>={}):AssistantToolResolution=>({...common,status:'ready',summary,impact:[],requiredPermissions:[...definition.permissions],...extra});
 try{
  if(intent.tool==='plan_lifecycle_lines'){
   const names:Record<string,string>={'save-pricing':'save_pricing_plan','confirm-beer':'confirm_plan_beer','prepare-poster':'prepare_poster','archive-poster':'archive_poster','pricing-preview':'pricing_from_purchase'};
   const group=intent.args.order?orderFor(context,intent.args.order):undefined;if(group&&group.lines.length>8)throw new Clarification('此订购单超过8款，请明确分批或逐款办理，不会截取首款代替整单');
   const requested=(intent.args.lines as Record<string,unknown>[]|undefined)||[],rows=[...requested];
   if(group)for(const line of group.lines)if(!requested.some(row=>{if(row.purchase)return row.purchase===line.purchaseId;if(row.plan)return context.lifecycle?.plans.some(plan=>plan.id===row.plan&&plan.purchaseId===line.purchaseId);const matching=group.lines.filter(candidate=>row.beer===candidate.beerId||normalize(String(row.beer||''))===normalize(candidate.beerName));return matching.length===1&&matching[0].purchaseId===line.purchaseId;}))rows.push({purchase:line.purchaseId});
   if(!rows.length)throw new Clarification('请明确订购单头，或逐款列出采购明细和动作');
   const lines=rows.map((row,index)=>{
    if(!row.action)return {index,purchaseId:row.purchase,action:'待明确',status:'needs_clarification',summary:'此款保留待补，尚未套用其它款参数',questions:['请为此款明确动作、杯型等必要参数；也可明确跳过。']};
    if(row.action==='skip')return {index,purchaseId:row.purchase,action:row.action,status:'skipped',summary:'此款已明确跳过',questions:[]};
    if(!row.purchase&&!row.plan&&!row.beer)return {index,action:row.action,status:'needs_clarification',summary:'此款对象尚未明确',questions:['请为此款明确采购明细ID、准备ID或酒款；不会沿用其它款或当前默认工单。']};
    const {action,...args}=row,child={tool:names[String(action)],args:{...args,...(group?{order:group.id}:{})}},resolution=resolveAssistantIntent(child,{...context,lifecycle:{...context.lifecycle!,selectedPurchaseId:undefined,posterBaseline:undefined}});
    return {index,purchaseId:resolution.status==='ready'?resolution.lifecycle?.purchaseId:row.purchase,beerId:resolution.status==='ready'?resolution.lifecycle?.beerId:undefined,action,status:resolution.status,summary:resolution.summary,questions:resolution.status==='needs_clarification'?resolution.questions:[],intent:child,resolution};
   });return ready(`已逐款展开${lines.length}项，未执行任何修改`,{query:{result:{kind:'lifecycle-line-reviews',lines}}});
  }
  if(intent.tool==='query_lifecycle'){
   let orders=assistantWorkOrders(context);if(intent.args.order){const group=orderFor(context,intent.args.order);orders=orders.filter(item=>group.purchaseIds.includes(item.purchaseId));}if(intent.args.purchase||intent.args.plan||intent.args.beer){const selected=target(context,intent.args);orders=orders.filter(item=>item.purchaseId===selected.purchase.id);}
   return ready(`查询到${orders.length}笔生命周期工单；可独立切换处理步骤`,{query:{result:{kind:'lifecycle-work-orders',workOrders:orders,orderGroups:purchaseOrders(context.state,{imports:context.lifecycle?.imports||[]}).filter(group=>group.purchaseIds.some(id=>orders.some(order=>order.purchaseId===id))),cups:context.lifecycle?.cups||[],templates:templates.map(item=>({id:item.id,name:item.name,group:item.group}))}}});
  }
  const {purchase,beer,plan,lifecycle}=target(context,intent.args),version=supplierVersion(context,purchase.supplierId);
  if(version<0)throw new Clarification('供应商资料缺失，请核对原采购');
  if(intent.tool==='pricing_from_purchase'){const preview=previewStandardPrices({pricingMode:'standard',ruleSetVersion:pricingConfiguration().version,purchaseCost:purchase.purchasePrice,containerId:String(purchase.liters)+'L',costAdjustment:(intent.args.costAdjustment||'none') as 'none'|'85-percent',manualPrices:lifecycleManualPrices(intent.args.manualPrices)});return ready(`${beer.name} · 采购${purchase.id}杯价测算，尚未保存杯型`,{query:{result:{previewOnly:true,purchaseId:purchase.id,beerId:beer.id,preview,cups:lifecycle.cups}}});}
  const base={purchaseVersion:lifecyclePurchaseVersion(purchase),supplierVersion:version,expectedVersion:plan?.version||0},review:AssistantLifecycleReview={action:intent.tool==='save_pricing_plan'?'save-pricing':intent.tool==='confirm_plan_beer'?'confirm-beer':'archive-poster',purchaseId:purchase.id,beerId:beer.id,...(plan?{planId:plan.id}:{})};
  let payload:Record<string,unknown>,posterPreparation:AssistantPosterPreparation|undefined;
  if(intent.tool==='save_pricing_plan'){
   if(!intent.args.selectedCupId)throw new Clarification('请人工明确选C330、C355、C375或C400杯型');if(!intent.args.catalogCup)throw new Clarification('请明确资料杯型ID或唯一名称，不能按定价杯名猜映射');
   const costAdjustment=intent.args.costAdjustment??plan?.pricing.inputSnapshot.costAdjustment??'none';
   const retained=plan?.purchaseVersion===lifecyclePurchaseVersion(purchase)&&plan.pricing.inputSnapshot.costAdjustment===costAdjustment?plan.pricing.inputSnapshot.manualPrices:null;
   const requested=intent.args.manualPrices as Record<string,string>|undefined;
   const manualPrices=requested===undefined?retained:!Object.keys(requested).length?{}:{...retained,...requested};
   const cup=one(lifecycle.cups.filter(item=>item.id===intent.args.catalogCup||normalize(item.name)===normalize(String(intent.args.catalogCup))),'资料杯型',item=>`${item.name}（${item.id}）`);const preview=lifecyclePricing(purchase,intent.args.selectedCupId,costAdjustment,manualPrices);lifecycleCup(intent.args.selectedCupId,cup.id,lifecycle.cups);
   payload={action:'save-pricing',purchaseId:purchase.id,beerId:beer.id,...base,selectedCupId:intent.args.selectedCupId,catalogCupId:cup.id,costAdjustment,manualPrices:preview.inputSnapshot.manualPrices??null};
   return ready(`保存${beer.name} · 采购${purchase.id}的${intent.args.selectedCupId}杯价${preview.storePrice}元与${cup.name}映射`,{command:{type:'lifecycle',payload},lifecycle:review,impact:[`本单成本${purchase.purchasePrice}元，每桶${purchase.liters}L；按当前规则重算。`,...(preview.standardPriceSource==='low-cost'?[`本单低价六价：${priceIds.map(id=>`${id} ${preview.prices![id]}元`).join('；')}。`]:[]),'保存后原资料确认和当前海报需重核，历史版本保留；不发布或覆盖已有售价。']});
  }
  if(!plan)throw new Clarification('此采购尚无准备工单，请先保存定价和杯型映射');
  const validity=lifecycleValidity(plan,purchase,beer,lifecycle.cups,version);if(!validity.purchaseCurrent||!validity.cupCurrent)throw new Clarification('此工单的采购成本、容量或杯型资料已更新，请重新保存本单定价方案');
  if(intent.tool==='confirm_plan_beer'){const abvIssue=beerAbvIssue(beer.abv,{required:true});if(abvIssue)throw new Clarification(abvIssue+'；请先补全并保存同一酒款资料，再确认本单。');payload={action:'confirm-beer',planId:plan.id,...base,expectedBeerVersion:lifecycleBeerVersion(beer)};}
  else{
   if(!validity.beerCurrent||!plan.beerConfirmation)throw new Clarification('请先确认本工单当前同ID酒款资料，再制作海报');
   const baseline=lifecycle.posterBaseline?.plan.id===plan.id&&lifecycle.posterBaseline.plan.version===plan.version?lifecycle.posterBaseline:undefined;
   const archivedTemplate=plan.poster?posterTemplateById(plan.poster.templateId):undefined,legacyArchive=!baseline&&plan.poster&&archivedTemplate&&!archivedTemplate.layoutVersion&&lifecyclePosterTemplateMatches(plan.poster,archivedTemplate)?{template:archivedTemplate,draft:plan.poster.draft}:undefined,prior=baseline??legacyArchive;
   if(prior&&!prior.template.layoutVersion&&(!intent.args.template||intent.args.template===prior.template.id))throw new Clarification('当前活动海报为历史原版，编辑与归档已保留。请明确选择对应独立杯价新版模板后再续编，不能在旧模板身份下改变布局。');
   const remembered=prior?.template??templates.find(item=>item.id===plan.poster?.templateId),specialRemembered=!!baseline&&baseline.draft.specialTemplateSelected===true;
   const rememberedFits=remembered&&posterTemplateFitsCup(plan.cup,remembered,specialRemembered),defaultTemplate=templates.find(item=>item.group===pricingCupTemplateGroup(plan.cup.pricingCupId));
   const templateRef=intent.args.template||(rememberedFits?remembered.id:defaultTemplate?.id),template=one(templates.filter(item=>item.id===templateRef||item.sourceTemplateId===templateRef||normalize(item.name)===normalize(String(templateRef))||normalize(item.name.replace(' · 独立杯价版',''))===normalize(String(templateRef))),'海报模板',item=>`${item.name}（${item.id}）`);
   // A special theme is never a default. It needs an explicit requested template
   // or an already signed manual selection from this exact preparation version.
   const specialTemplateSelected=template.group==='合酿'&&(typeof intent.args.template==='string'||baseline?.template.id===template.id&&specialRemembered);
   if(!posterTemplateFitsCup(plan.cup,template,specialTemplateSelected))throw new Clarification(`所选海报模板与本方案杯型不对应，请选择${pricingCupTemplateGroup(plan.cup.pricingCupId)||'已明确关联杯型的'}模板；合酿须单独指定并人工核对`);
   const existing=prior?.draft??(plan.poster&&lifecyclePosterTemplateMatches(plan.poster,template)?plan.poster.draft:undefined),posterBeer=posterBeerOptions([plan.beerConfirmation.snapshot],[])[0],content=posterBeerContent(posterBeer,template);
   const existingTemplate=existing?posterTemplateById(String(existing.templateId)):undefined,explicitUpgrade=!!prior&&!prior.template.layoutVersion&&typeof intent.args.template==='string'&&template.sourceTemplateId===prior.template.id;
   const edits:PosterEdits=existing?.templateId===template.id||explicitUpgrade?structuredClone(existing!.edits as PosterEdits):content.edits;
   if(explicitUpgrade){const previousPriceField=String(existing!.priceField||'attributes');if(edits[previousPriceField]?.text===existing!.priceText&&content.edits[previousPriceField])edits[previousPriceField]={...edits[previousPriceField],text:content.edits[previousPriceField].text};}
   for(const [key,text] of Object.entries(intent.args.textEdits||{})){const field=template.fields.find(item=>item.key===key);if(!field)throw new Clarification(`模板${template.id}没有文字区${key}，请选择现有文字区`);edits[key]={...(edits[key]||{scale:1,color:field.color}),text:text as string};}
   const priceField='price',field=template.fields.find(item=>item.key===priceField);if(!field)throw new Clarification('当前模板没有明确的价格文字区，请选择其它模板');const priceText=lifecyclePosterPriceText(plan);
   if(Object.hasOwn(intent.args.textEdits||{},priceField)&&edits[priceField].text!==priceText)throw new Clarification('杯型价格文字必须沿用本工单快照；更改价格请先重新保存定价方案');
   edits[priceField]={text:priceText,scale:1,color:field.color,hidden:false,opacity:1,fit:'adapt'};
   const artwork=typeof existing?.artwork==='string'?existing.artwork:content.artwork,existingLayers=(existing?.layers||{}) as Record<string,unknown>,layers=explicitUpgrade?{...existingLayers,[template.id]:existingLayers[existingTemplate!.id]||{}}:existingLayers,manualKeys=[...new Set([...(Array.isArray(existing?.manualKeys)?existing.manualKeys:[]),...Object.keys(intent.args.textEdits||{}).filter(isCopyKey)])],draft={templateId:template.id,edits,artwork,beer:{id:posterBeer.id,masterId:beer.id,name:beer.name,status:'工单已确认同ID资料'},brief:existing?.templateId===template.id&&validBrief(existing.brief)?existing.brief:briefFromBeer(posterBeer),manualKeys,layers,templateConfirmed:true,...(specialTemplateSelected?{specialTemplateSelected:true}:{}),priceField,priceText};
   const originalRefs=[artwork,template.background,template.layerManifest,template.sourceAudit].filter((item):item is string=>!!item);posterPreparation={plan:{...plan,poster:null,posterArchives:undefined,validity},template,draft,originalRefs};payload={action:'archive-poster',planId:plan.id,...base,templateId:template.id,draft,originalRefs};
  }
  return ready(intent.tool==='confirm_plan_beer'?`确认${beer.name}（${beer.id}）当前资料快照`:`预览并归档${beer.name} · 模板${posterPreparation!.template.name}`,{command:{type:'lifecycle',payload},lifecycle:review,...(posterPreparation?{posterPreparation}:{}),impact:intent.tool==='confirm_plan_beer'?[`酒款主档：${beer.name} / ${beer.brewery} / ${beer.abv||'未填ABV'}。`,'仅确认同ID资料；原海报需重新核对。']:['必须显示预览并人工核对模板与实物杯型，确认后才归档。','保留模板、编辑内容、原件引用和版本；PNG/PSD经同签名受控上传；不改变库存或已发布售价。']});
 }catch(error){return {...common,status:'needs_clarification',summary:'尚未形成可执行工单动作',questions:[error instanceof Error?error.message:'请补充准确工单和必要字段']};}
}
