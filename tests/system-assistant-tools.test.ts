import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initial,command,type Store} from '../lib/domain';
import {allPermissions} from '../lib/permissions';
import {ASSISTANT_TOOLS,ASSISTANT_STORE_COMMANDS,assistantToolDefinitions,parseAssistantIntent,resolveAssistantIntent,AssistantToolError,type AssistantContext,type AssistantIntent} from '../lib/system-assistant-tools';
const now='2026-10-18T10:00:00.000Z',owner={id:'owner',name:'合成所有者',permissions:allPermissions};
const supplier={id:'supplier-1',name:'合成月结供货方',status:'active',version:3,settlementTerms:'monthly',beerIds:['fixed-normal'],contact:'SECRET_CONTACT',phone:'SECRET_PHONE',wechat:'SECRET_WECHAT'};
function fixture(){let state=initial('owner',now);state.beers[0].abv='5.5';state.beers[0].catalog={'11':'79','12':'66','13':'ORIGINAL_MEMBERSHIP','27':'SECRET_FILE_TEXT'};for(const [beerId,count,slot] of [['fixed-normal',2,'A1'],['fixed-chat',1,'A2']] as const)state=command(state,'receive',{beerId,count,slot,liters:20,produced:'2026-09-01',expires:'2099-01-01',arrived:'2026-10-18'},owner,now).state;state=command(state,'mount',{kegId:'K-000001',tap:1,scannedCode:'K-000001',connectionConfirmed:true},owner,now).state;state=command(state,'purchaseCreate',{beerId:'fixed-normal',supplierId:supplier.id,supplierName:supplier.name,supplierVersion:3,defaultSettlementTerms:'monthly',settlementTerms:'monthly',logistics:'reserved',count:2,liters:20,purchasePrice:''},owner,now).state;state=command(state,'countStart',{},owner,now).state;state.processed.push({key:'SECRET_KEY',hash:'SECRET_HASH',result:'SECRET_RESULT'});return {state,permissions:allPermissions,suppliers:[supplier]} satisfies AssistantContext;}
const resolve=(tool:string,args:Record<string,unknown>,context:AssistantContext=fixture())=>resolveAssistantIntent({tool,args},context);
test('registry schemas are closed, permission filtered, immutable, and exclude high-risk writes',()=>{
 assert.equal(ASSISTANT_TOOLS.length,42);assert.equal(ASSISTANT_STORE_COMMANDS.length,19);
 for(const item of ASSISTANT_TOOLS){assert.equal(item.schema.additionalProperties,false);if(item.risk==='write')assert(item.commandType&&(ASSISTANT_STORE_COMMANDS.includes(item.commandType)||['lifecycle','purchaseOrder'].includes(item.commandType)));}
 for(const forbidden of ['dispose','delete','close','open','demo','employee','reset','grant','bankTransfer','bankPayment'])assert(!ASSISTANT_STORE_COMMANDS.includes(forbidden));
 const payment=ASSISTANT_TOOLS.find(tool=>tool.name==='record_purchase_payment')!;assert.deepEqual(payment.permissions,['purchase.view','purchase.pay']);assert.equal(payment.commandType,'purchasePayment');assert.equal(Object.hasOwn(payment.schema.properties!,'actualFactConfirmed'),false);assert.throws(()=>parseAssistantIntent({tool:'record_purchase_payment',args:{purchase:'x',paymentStatus:'paid',actualFactConfirmed:true}}));
 const readonly=assistantToolDefinitions(['beer.view']).map(item=>item.function.name);assert(readonly.includes('query_beers'));assert(readonly.includes('pricing_compare_standard'));assert(!readonly.includes('edit_beer'));assert(!readonly.includes('query_inventory'));
 const schema=assistantToolDefinitions([]).find(item=>item.function.name==='navigate')!.function.parameters;assert.deepEqual(schema.properties!.page.enum,['feedback','account']);
 const all=assistantToolDefinitions();all[0].function.description='tampered';assert.notEqual(assistantToolDefinitions()[0].function.description,'tampered');assert(Object.isFrozen(ASSISTANT_TOOLS));
});
test('one-action parser rejects unknown fields, nested authority, getters, prototype tricks and invalid numbers',()=>{
 const invalid:unknown[]=[[],[{tool:'query_inventory',args:{}}],{tool:'query_inventory',args:{},actions:[]},{tool:'purchasePayment',args:{}},{tool:'receive_stock',args:{beer:'fixed-normal',count:1,liters:20,confirmed:true}},{tool:'mount_keg',args:{target:'K-000001',tap:1,scannedCode:'K-000001'}},{tool:'edit_beer',args:{beer:'fixed-normal',catalog:{'11':'1'}}},{tool:'create_purchase',args:{beer:'fixed-normal',supplier:supplier.id,count:1,liters:20,logistics:'reserved',paymentStatus:'paid'}},{tool:'receive_purchase',args:{purchase:'x',supplierName:'forged'}},{tool:'query_taps',args:{tap:NaN}},{tool:'query_taps',args:{tap:1.5}},{tool:'query_taps',args:{tap:21}},{tool:'query_taps',args:Object.create({tap:1})},JSON.parse('{"tool":"query_inventory","args":{"__proto__":{}}}')];
 for(const input of invalid)assert.throws(()=>parseAssistantIntent(input),AssistantToolError);
 let evaluated=false;const accessor={tool:'query_inventory',get args(){evaluated=true;return {};}};assert.throws(()=>parseAssistantIntent(accessor));assert.equal(evaluated,false);
 const tags:any[]=[];Object.defineProperty(tags,'0',{get(){evaluated=true;return '酸';},enumerable:true});assert.throws(()=>parseAssistantIntent({tool:'edit_beer',args:{beer:'fixed-normal',tags}}));assert.equal(evaluated,false);
 const withSymbol={...{tool:'query_inventory',args:{}},[Symbol('unsafe')]:1};assert.throws(()=>parseAssistantIntent(withSymbol));
});
test('queries expose only their authorized projections and never return private store or supplier metadata',()=>{
 const full=fixture(),before=structuredClone(full.state);for(const [tool,args] of [['query_inventory',{}],['query_taps',{}],['query_beers',{}],['query_purchases',{}],['query_counts',{}]] as const){const result=resolve(tool,args,full);assert.equal(result.status,'ready');assert(!JSON.stringify(result).includes('SECRET_'));assert.equal('command' in result,false);}
 const limited={...full,permissions:['supplier.view']};const supplierResult=resolve('query_suppliers',{},limited);assert(!JSON.stringify(supplierResult).includes('SECRET_'));const contacts=resolve('query_suppliers',{}, {...limited,permissions:['supplier.view','supplier.contacts']});assert(JSON.stringify(contacts).includes('SECRET_CONTACT'));
 const purchases=resolve('query_purchases',{}, {...full,permissions:['purchase.view']});assert(!JSON.stringify(purchases).includes(supplier.name));assert(!JSON.stringify(purchases).includes('正常人'));assert.throws(()=>resolve('query_purchases',{beer:'正常人'}, {...full,permissions:['purchase.view']}),/权限/);assert.deepEqual(full.state,before);
});
test('explicit IDs resolve exactly; ambiguous beer names, kegs and purchases ask without a command',()=>{
 const context=fixture();assert.equal(resolve('hold_keg',{target:'正常人',reason:'合成检查'},context).status,'needs_clarification');
 context.state.beers.push({...context.state.beers[0],id:'same-name-other-brewery',brewery:'另一酒厂'});const ambiguous=resolve('edit_beer',{beer:'正常人',abv:'5.5'},context);assert.equal(ambiguous.status,'needs_clarification');assert.equal('command' in ambiguous,false);
 const exact=resolve('edit_beer',{beer:'fixed-normal',abv:'5.5'},context);assert.equal(exact.status,'ready');if(exact.status==='ready')assert.equal(exact.command!.payload.id,'fixed-normal');
 context.state.purchases.push({...context.state.purchases[0],id:'second-purchase'});const purchases=resolve('receive_purchase',{purchase:'fixed-normal'},context);assert.equal(purchases.status,'needs_clarification');assert.equal('command' in purchases,false);
 const missing=resolve('tap_resume',{},context);assert.equal(missing.status,'needs_clarification');assert.equal('command' in missing,false);
});
test('all supported write intents map to original commands and pass production domain validation on cloned synthetic state',()=>{
 const context=fixture(),purchase=context.state.purchases[0].id,count=context.state.counts[0].id;
 const samples:[string,Record<string,unknown>][]=[['receive_stock',{beer:'fixed-normal',count:1,liters:20}],['assign_keg',{target:'K-000003',slot:'A2'}],['edit_keg_dates',{target:'K-000003',expires:'2099-01-02',reason:'合成日期核对'}],['hold_keg',{target:'K-000003',reason:'合成异常核对'}],['mount_keg',{target:'K-000003',tap:2}],['tap_finish',{tap:1,reason:'合成已售完'}],['tap_temporary',{tap:1,reason:'合成活动调整',remaining:'5'}],['tap_abnormal',{tap:1,reason:'合成桶异常'}],['tap_pause',{tap:1,reason:'合成管路检查'}],['tap_resume',{tap:1}],['create_purchase',{beer:'fixed-normal',supplier:supplier.id,count:1,liters:20,logistics:'transit'}],['update_purchase_logistics',{purchase,logistics:'transit'}],['receive_purchase',{purchase,count:2}],['create_beer',{name:'新合成酒款',brewery:'合成酒厂',abv:'5.5'}],['edit_beer',{beer:'fixed-normal',abv:'5.5'}],['start_count',{}],['scan_count',{countId:count,target:'K-000002',observedTap:0}],['end_count',{countId:count}]];
 samples.push(['record_purchase_payment',{purchase,paymentStatus:'paid'}]);
 const commands=new Set<string>();for(const [tool,args] of samples){const local={...context,state:structuredClone(context.state)};if(tool==='start_count')local.state.counts=[];if(tool==='tap_resume')local.state.sessions[0].paused=true;const before=structuredClone(local.state),result=resolve(tool,args,local);assert.equal(result.status,'ready',tool);if(result.status!=='ready'||!result.command)throw Error(tool+' did not resolve');const mapped=result.command;commands.add(mapped.type);const payload=structuredClone(mapped.payload);if(result.confirmation?.kind==='receipt')payload.confirmed=true;if(result.confirmation?.kind==='physical_connection'){payload.scannedCode=result.confirmation.kegId;payload.connectionConfirmed=true;}command(local.state,mapped.type,payload,owner,now);assert.deepEqual(local.state,before,'pure resolver/domain validation must not mutate original');assert.equal(Object.hasOwn(mapped.payload,'confirmed'),false);assert.equal(Object.hasOwn(mapped.payload,'scannedCode'),false);}
 assert.deepEqual([...commands].sort(),ASSISTANT_STORE_COMMANDS.filter(type=>type!=='assistantBatch').sort());
});
test('procurement previews use server supplier defaults, preserve payment and ask for default overrides',()=>{
 const context=fixture(),original=structuredClone(context.state),created=resolve('create_purchase',{beer:'fixed-normal',supplier:supplier.id,count:2,liters:29.3,logistics:'transit',futures:true},context);assert.equal(created.status,'ready');if(created.status==='ready'){assert.equal(created.command!.payload.paymentStatus,'unpaid');assert.equal(created.command!.payload.supplierName,supplier.name);assert.equal(created.command!.payload.defaultSettlementTerms,'monthly');assert.equal(created.command!.payload.supplierVersion,3);}
 const override=resolve('create_purchase',{beer:'fixed-normal',supplier:supplier.id,count:2,liters:20,logistics:'reserved',settlementTerms:'cash'},context);assert.equal(override.status,'needs_clarification');assert.equal('command' in override,false);
 context.state.purchases[0].paymentStatus='paid';const updated=resolve('update_purchase_logistics',{purchase:context.state.purchases[0].id,logistics:'transit'},context);if(updated.status!=='ready')throw Error('expected preview');const next=command(context.state,updated.command!.type,updated.command!.payload,owner,now).state;assert.equal(next.purchases[0].paymentStatus,'paid');assert.equal(next.kegs.length,original.kegs.length);assert.equal(supplier.settlementTerms,'monthly');const inactive=resolve('update_purchase_logistics',{purchase:context.state.purchases[0].id,logistics:'transit'},{...context,suppliers:[{...supplier,status:'inactive'}]});assert.equal(inactive.status,'needs_clarification');assert.equal('command' in inactive,false);
});
test('read-only pricing is calculation only; basic master saving never includes price or inventory writes',()=>{
 const context=fixture(),before=structuredClone(context.state),comparison=resolve('pricing_compare_standard',{purchaseCost:'629',containerId:'20L'},context);assert.equal(comparison.status,'ready');assert.equal('command' in comparison,false);if(comparison.status==='ready'){const result:any=comparison.query!.result;assert.equal(result.previewOnly,true);assert.equal(result.preview.selectedCupId,null);assert.equal(result.preview.storePrice,null);}
 const edit=resolve('edit_beer',{beer:'fixed-normal',name:'正常人更新合成名'},context);if(edit.status!=='ready')throw Error('expected write preview');assert.equal(edit.command!.type,'beerSave');assert.equal(Object.hasOwn(edit.command!.payload,'catalog'),false);assert.equal(Object.hasOwn(edit.command!.payload,'purchasePrice'),false);const next=command(context.state,edit.command!.type,edit.command!.payload,owner,now).state;assert.equal(next.kegs.length,before.kegs.length);assert.deepEqual(next.beers[0].catalog,before.beers[0].catalog);assert.deepEqual(context.state,before);
});
test('low-cost assistant comparisons and selected previews accept only the closed six-price override dictionary without writing',()=>{
 const context=fixture(),before=structuredClone(context.state);
 for(const [containerId,purchaseCost] of [['20L','629.123'],['30L','945'],['29.3L','945']]){
  const args={purchaseCost,containerId,manualPrices:{C330:'46.50',C375:'47.25',C440:'48.125',CAN:'49'}};
  const comparison=resolve('pricing_compare_standard',args,context),selected=resolve('pricing_preview_standard',{...args,selectedCupId:'C330'},context);
  assert.equal(comparison.status,'ready');assert.equal(selected.status,'ready');assert.equal('command' in comparison,false);assert.equal('command' in selected,false);
  if(comparison.status==='ready'&&selected.status==='ready'){
   const compared=(comparison.query!.result as any).preview,preview=(selected.query!.result as any).preview;
   assert.equal(compared.standardPriceSource,'low-cost');assert.equal(compared.selectedCupId,null);assert.equal(compared.storePrice,null);assert.deepEqual(compared.prices,preview.prices);
   assert.equal(preview.storePrice,'46.5');assert.equal(preview.expiredMemberPrice,'47.25');assert.equal(preview.canPrice,'49');assert.equal(preview.prices.C355,'45');
  }
 }
 for(const manualPrices of [{UNKNOWN:'45'},{C330:45},{C330:'0'},{CAN:'NaN'}])assert.throws(()=>resolve('pricing_compare_standard',{purchaseCost:'630',containerId:'20L',manualPrices},context));
 assert.throws(()=>resolve('pricing_preview_standard',{purchaseCost:'1000',containerId:'20L',selectedCupId:'C330',manualPrices:{C330:'45'}},context));
 assert.throws(()=>parseAssistantIntent({tool:'pricing_preview_special',args:{purchaseCost:'630',specialDivisor:'75',salesSpecification:'合成规格',manualPrices:{C330:'45'}}}));
 assert.deepEqual(context.state,before);
});
test('permissions and physical confirmations cannot be delegated to model parameters',()=>{
 const full=fixture();assert.throws(()=>resolve('edit_beer',{beer:'fixed-normal',abv:'6'}, {...full,permissions:['beer.view']}),(error:unknown)=>error instanceof AssistantToolError&&error.code==='FORBIDDEN');
 const finish=resolve('tap_finish',{tap:1},full);if(finish.status!=='ready'||!finish.command)throw Error('finish needs no invented reason requirement');assert.equal(finish.command.payload.reason,'');command(full.state,finish.command.type,finish.command.payload,owner,now);for(const tool of ['tap_temporary','tap_abnormal','tap_pause'])assert.throws(()=>parseAssistantIntent({tool,args:{tap:1}}),/缺少reason/);
 const mount=resolve('mount_keg',{target:'K-000003',tap:2},full);assert.equal(mount.status,'ready');if(mount.status==='ready'){assert.deepEqual(mount.confirmation,{kind:'physical_connection',kegId:'K-000003'});assert.equal(Object.hasOwn(mount.command!.payload,'connectionConfirmed'),false);}
 const absentActual=resolve('receive_purchase',{purchase:full.state.purchases[0].id},full);assert.equal(absentActual.status,'needs_clarification');assert.equal('command' in absentActual,false);const received=resolve('receive_purchase',{purchase:full.state.purchases[0].id,count:1},full);if(received.status!=='ready')throw Error('expected receipt preview');assert.deepEqual(received.confirmation,{kind:'receipt'});assert.equal(Object.hasOwn(received.command!.payload,'confirmed'),false);
 assert.throws(()=>parseAssistantIntent({tool:'receive_stock',args:{beer:'fixed-normal',count:1,liters:20,occurredAt:'2020-01-01'}}));assert.throws(()=>resolve('navigate',{page:'team'}, {...full,permissions:[]}));const navigation=resolve('navigate',{page:'account'}, {...full,permissions:[]});assert.equal(navigation.status,'ready');assert.equal('command' in navigation,false);
});
test('clarification tools never read records or write, and cannot ask for credentials',()=>{
 const result=resolve('request_clarification',{questions:['请提供完整桶号。']}, {...fixture(),permissions:[]});assert.equal(result.status,'needs_clarification');assert.equal('query' in result,false);assert.equal('command' in result,false);for(const question of ['请提供腾讯SecretKey密钥。','Please provide your password.','Share the API Key.','Enter your credential token.'])assert.throws(()=>resolve('request_clarification',{questions:[question]}, {...fixture(),permissions:[]}),/敏感凭据/);assert.throws(()=>parseAssistantIntent({tool:'request_clarification',args:{questions:[]}}));
});

test('beer information asks for missing ABV and preserves legal zero without issuing an incomplete write',()=>{for(const abv of [undefined,'']){const result=resolve('create_beer',{name:'合成必填',brewery:'合成酒厂',...(abv===undefined?{}:{abv})});assert.equal(result.status,'needs_clarification');assert(!('command' in result));}const zero=resolve('create_beer',{name:'合成零度',brewery:'合成酒厂',abv:'0'});assert.equal(zero.status,'ready');if(zero.status==='ready')assert.equal(zero.command!.payload.abv,'0');const legacy=fixture();legacy.state.beers[0].abv='';assert.equal(resolve('edit_beer',{beer:'fixed-normal',name:'修正名称'},legacy).status,'needs_clarification');});


test('composite tool actions expose only granted capabilities and never mutate shared registry schemas',()=>{
 const actions=(permissions?:readonly string[])=>assistantToolDefinitions(permissions).find(item=>item.function.name==='plan_operations')?.function.parameters.properties!.operations.items!.properties!.action.enum;
 assert.deepEqual(actions(),['mount','finish','replace','receive']);
 assert.equal(actions(['inventory.view','beer.view','purchase.view','model.call']),undefined);
 assert.equal(actions(['tap.mount','tap.finish','inventory.receive']),undefined,'inventory visibility is still mandatory');
 for(const [permissions,expected] of [
  [['tap.mount'],['mount']],
  [['tap.finish'],['finish']],
  [['inventory.receive'],['receive']],
  [['tap.mount','tap.finish'],['mount','finish','replace']],
  [['tap.finish','inventory.receive'],['finish','receive']],
  [['tap.mount','tap.finish','inventory.receive'],['mount','finish','replace','receive']],
 ] as const)assert.deepEqual(actions(['inventory.view',...permissions]),expected);
 const filtered=actions(['inventory.view','tap.mount']) as string[];filtered.push('receive');assert.deepEqual(actions(['inventory.view','tap.mount']),['mount']);assert.deepEqual(actions(),['mount','finish','replace','receive']);
 assert(assistantToolDefinitions(['inventory.view']).some(item=>item.function.name==='request_clarification'));
});
test('composite backend permissions remain enforced for stale or forged model operations',()=>{
 const full=fixture(),before=structuredClone(full.state),context={...full,permissions:['inventory.view','beer.view','purchase.view','model.call']};
 assert.throws(()=>resolve('plan_operations',{operations:[{action:'receive',count:1,source:'purchase',purchase:full.state.purchases[0].id}]},context),(error:unknown)=>error instanceof AssistantToolError&&error.code==='FORBIDDEN'&&/inventory.receive/.test(error.message));
 assert.throws(()=>resolve('plan_operations',{operations:[{action:'replace',tap:1}]},{...context,permissions:['inventory.view','tap.finish']}),(error:unknown)=>error instanceof AssistantToolError&&error.code==='FORBIDDEN'&&/tap.mount/.test(error.message));
 assert.deepEqual(full.state,before);
});
test('unknown errors with forged permission names or codes cannot become authorization failures',()=>{
 for(const thrown of [{name:'AssistantToolError',code:'FORBIDDEN'},Object.assign(new Error('synthetic failure'),{name:'AssistantToolError',code:'FORBIDDEN'})]){
  const context=fixture();context.state.reports={filter(){throw thrown;}} as any;
  assert.throws(()=>resolve('query_reports',{},context),(error:unknown)=>error instanceof AssistantToolError&&error.code==='INVALID_INPUT');
 }
});


test('read-only actors receive explicit receipt-permission guidance without a full permission dump',()=>{
 const description=(permissions?:readonly string[])=>assistantToolDefinitions(permissions).find(tool=>tool.function.name==='request_clarification')!.function.description;
 const restricted=description(['inventory.view','beer.view','purchase.view','model.call']);assert.match(restricted,/没有收货入库权限/);assert.match(restricted,/有权限的账号/);assert.match(restricted,/不继续追问订单/);
 assert.doesNotMatch(description(allPermissions),/没有收货入库权限/);assert.doesNotMatch(description(),/没有收货入库权限/);assert.doesNotMatch(description(['inventory.view','inventory.receive']),/没有收货入库权限/);
 assert.equal(description(),ASSISTANT_TOOLS.find(tool=>tool.name==='request_clarification')!.description,'Permission hints never alter the shared registry');
});

test('single mount tool resolves an omitted tap into the reviewed command',()=>{
 const context=fixture(),preview=resolve('mount_keg',{target:'K-000003'},context);
 assert.equal(preview.status,'ready');
 if(preview.status==='ready'){
  assert.equal(preview.command!.payload.tap,2);
  assert.match(preview.summary,/K-000003.*上枪/);assert.doesNotMatch(preview.summary,/号.*酒头/);assert.equal(preview.command!.payload.automaticTap,true);
 }
 const explicit=resolve('mount_keg',{target:'K-000003',tap:5},context);
 assert.equal(explicit.status,'ready');
 if(explicit.status==='ready')assert.equal(explicit.command!.payload.tap,5);
});
