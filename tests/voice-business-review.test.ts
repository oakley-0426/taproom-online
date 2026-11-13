import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initial,command,type Store} from '../lib/domain';
import {allPermissions} from '../lib/permissions';
import {parseAssistantIntent,resolveAssistantIntent} from '../lib/system-assistant-tools';
import {systemAssistantBusinessContext} from '../lib/system-assistant-business';
import {recognizeSystemAssistantIntent,type SystemAssistantBusinessContext} from '../lib/system-assistant-tencent';

const now='2026-10-19T10:00:00.000Z',actor={id:'review-synthetic-owner',name:'合成复核管理员',permissions:allPermissions};
function fixture(){
 let state=initial(actor.id,now);
 for(const [beerId,count]of [['fixed-normal',3],['fixed-chat',4]] as const)state=command(state,'purchaseCreate',{beerId,supplierId:'review-synthetic-supplier',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',logistics:'transit',count,liters:20,purchasePrice:'',expires:'2099-01-01'},actor,now).state;
 return state;
}
function plan(state:Store,operations:Record<string,unknown>[],turns:string[]){return resolveAssistantIntent(parseAssistantIntent({tool:'plan_operations',args:{operations}}),{state,permissions:allPermissions,turns,now:Date.parse(now)});}

test('whole-order arrival evidence stays attached to its own beer and order',()=>{
 const state=fixture(),before=structuredClone(state);
 const resolution=plan(state,[{action:'receive',beer:'fixed-normal',purchase:state.purchases[0].id,wholeOrder:true},{action:'receive',beer:'fixed-chat',purchase:state.purchases[1].id,wholeOrder:true}],['正常人这单全部到齐，聊天记录只到1桶']);
 assert.equal(resolution.status,'needs_clarification','the first order arriving in full must not establish full receipt of the second order');
 assert.deepEqual(state,before);
});

test('later explicit actual receipt correction supersedes the earlier count',()=>{
 const state=fixture();
 const resolution=plan(state,[{action:'receive',beer:'fixed-normal',count:3,liters:20,source:'direct'}],['正常人到了3桶','说错了，正常人实收2桶']);
 assert.equal(resolution.status,'needs_clarification','a superseded earlier count must not establish actual receipt');
});

test('an explicit replacement keg identifies its beer without a redundant beer question',()=>{
 let state=initial(actor.id,now);
 for(const [beerId,slot]of [['fixed-normal','A1'],['fixed-chat','A2']] as const)state=command(state,'receive',{beerId,slot,count:1,liters:20,expires:'2099-01-01'},actor,now).state;
 state=command(state,'mount',{kegId:'K-000001',tap:1,scannedCode:'K-000001',connectionConfirmed:true},actor,now).state;
 const resolution=plan(state,[{action:'replace',tap:1,target:'K-000002'}],['1号下枪，换成K-000002']);
 assert.equal(resolution.status,'ready','an exact replacement keg already identifies the new beer');
 if(resolution.status==='ready')assert.equal(resolution.actions![0].target.beerId,'fixed-chat');
});

test('the production context builder produces only the provider whitelist',async()=>{
 const state=fixture();
 const context=systemAssistantBusinessContext(state,12,allPermissions,'正常人') satisfies SystemAssistantBusinessContext;
 let calls=0;
 const result=await recognizeSystemAssistantIntent({text:'查看正常人库存',tools:(await import('../lib/system-assistant-tools')).assistantToolDefinitions(allPermissions),businessContext:context},{env:{SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'dedicated',SYSTEM_ASSISTANT_MODEL:'hy3',SYSTEM_ASSISTANT_TOKENHUB_API_KEY:'SYNTHETIC_REVIEW_KEY'},transport:async request=>{
  calls++;const evidence=JSON.parse(JSON.parse(request.body).messages[1].content);
  assert.deepEqual(evidence.serverBusinessContext,context);
  assert(!JSON.stringify(evidence.serverBusinessContext).includes('purchasePrice'));assert(!JSON.stringify(evidence.serverBusinessContext).includes('supplierVersion'));
  return {status:200,body:{choices:[{index:0,finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:'synthetic-review-call',index:0,type:'function',function:{name:'query_inventory',arguments:'{}'}}]}}]}};
 }});
 assert.equal(result.intent.tool,'query_inventory');assert.equal(calls,1);
});
