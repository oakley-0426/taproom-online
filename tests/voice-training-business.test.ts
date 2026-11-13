import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initial,command} from '../lib/domain';
import {allPermissions} from '../lib/permissions';
import {parseAssistantIntent,resolveAssistantIntent,type AssistantContext} from '../lib/system-assistant-tools';

const now='2026-10-19T08:00:00.000Z',owner={id:'voice-training-owner',name:'合成所有者',permissions:allPermissions};
function fixture():AssistantContext{return {state:initial(owner.id,now),permissions:allPermissions,now:Date.parse(now)};}
function plan(turns:string[],operations:Record<string,unknown>[],context=fixture()){
 const before=structuredClone(context.state),result=resolveAssistantIntent(parseAssistantIntent({tool:'plan_operations',args:{operations}}),{...context,turns});
 assert.deepEqual(context.state,before,'a preview must never change business state');return result;
}
const receive=(extra:Record<string,unknown>={})=>({action:'receive',beer:'跳东湖',count:5,liters:20,source:'direct',...extra});
const actual='跳东湖实际到了5桶，每桶20升';

test('latest explicit receipt denial withdraws quantity through neutral replies',()=>{
 for(const denial of ['跳东湖没有收到5桶','跳东湖并没有收到5桶','跳东湖未收到5桶'])for(const tail of [[],['继续核对']]){
  const result=plan([actual,denial,...tail],[receive()]);assert.equal(result.status,'needs_clarification',denial);
  assert.equal(plan([`${actual}，${denial}`,...tail],[receive()]).status,'needs_clarification','later same-turn denials also withdraw the fact');
 }
});
test('fractional barrel statements cannot authorize their integer suffix',()=>{
 for(const quantity of ['2.5','2点5','二点五','12.5']){
  const result=plan([`跳东湖实际到了${quantity}桶，每桶20升`],[receive()]);assert.equal(result.status,'needs_clarification',quantity);
 }
});
test('valid integer quantities and decimal capacities remain available',()=>{
 assert.equal(plan(['跳东湖实际到了5桶，每桶29.3升'],[receive({liters:29.3})]).status,'ready');
 assert.equal(plan(['跳东湖实际到了五桶，每桶二十升'],[receive()]).status,'ready');
});
test('latest quantity correction supersedes the old count without borrowing another beer fact',()=>{
 assert.equal(plan([actual,'更正本次实收3桶','继续核对'],[receive({count:3})]).status,'ready');
 assert.equal(plan([actual,'更正本次实收3桶','继续核对'],[receive()]).status,'needs_clarification');
 assert.equal(plan([actual,'正常人没有收到5桶'],[receive()]).status,'ready');
});
test('latest labeled cost correction withdraws old evidence and accepts the replacement',()=>{
 const turns=[actual+'，进货价650元','进货价更正为700元','继续核对'];
 assert.equal(plan(turns,[receive({purchasePrice:'650'})]).status,'needs_clarification');
 assert.equal(plan(turns,[receive({purchasePrice:'700'})]).status,'ready');
});
test('clearing a labeled optional field cannot revive its old value',()=>{
 const turns=[actual+'，批次VOICE-A','批次清空','继续核对'];
 assert.equal(plan(turns,[receive({batch:'VOICE-A'})]).status,'needs_clarification');
 assert.equal(plan(turns,[receive({batch:''})]).status,'ready');
});
test('known purchase metadata remains usable until the user corrects or withdraws it',()=>{
 const context=fixture();context.state=command(context.state,'purchaseCreate',{beerId:'fixed-east',supplierId:'synthetic',supplierName:'合成供方',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:5,liters:20,logistics:'transit',expires:'2099-01-01',purchasePrice:'650'},owner,now).state;
 const purchase=context.state.purchases[0].id,operation={action:'receive',purchase,count:5,expires:'2099-01-01'};
 assert.equal(plan([actual],[operation],context).status,'ready');
 const corrected=[actual,'到期日期更正为2099-02-01','继续核对'];
 assert.equal(plan(corrected,[operation],context).status,'needs_clarification');
 assert.equal(plan(corrected,[{action:'receive',purchase,count:5}],context).status,'needs_clarification','omitting a corrected field must not silently inherit its stale order value');
 assert.equal(plan(corrected,[{...operation,expires:'2099-02-01'}],context).status,'ready');
 for(const purchasePrice of ['700','650',undefined])assert.equal(plan([actual,'进货价更正为700元'],[{...operation,...(purchasePrice===undefined?{}:{purchasePrice})}],context).status,'needs_clarification','receipt must neither overwrite nor silently disregard a corrected order cost');
});
test('per-beer optional field corrections remain scoped across multiple receipt actions',()=>{
 const turns=['跳东湖实际到了5桶，每桶20升，进货价650元，正常人实际到了3桶，每桶30升，进货价500元','正常人进货价更正为700元'];
 const rows=[receive({purchasePrice:'650'}),receive({beer:'正常人',count:3,liters:30,purchasePrice:'700'})];
 assert.equal(plan(turns,rows).status,'ready');
 assert.equal(plan(turns,[rows[0],{...rows[1],purchasePrice:'500'}]).status,'needs_clarification');
 assert.equal(plan(turns,[{...rows[0],purchasePrice:'700'},rows[1]]).status,'needs_clarification');
});
test('optional facts are retained over neutral replies and cannot borrow order totals',()=>{
 assert.equal(plan([actual+'，进货价650元','继续核对'],[receive({purchasePrice:'650'})]).status,'ready');
 assert.equal(plan(['跳东湖订单订了5桶，每桶20升'],[receive()]).status,'needs_clarification');
});
test('signed or malformed latest measures withdraw old facts rather than becoming positive suffixes',()=>{
 for(const text of ['跳东湖实际到了-5桶','跳东湖实际到了负五桶','跳东湖实际到了2.5.5桶','跳东湖实际到了二五桶','跳东湖实际没到5桶'])assert.equal(plan([actual,text],[receive()]).status,'needs_clarification',text);
 assert.equal(plan([actual,'每桶-20升'],[receive()]).status,'needs_clarification');
});
test('questions and hypothetical new facts cannot authorize quantities or costs',()=>{
 for(const text of ['跳东湖到了5桶吗','要是跳东湖到了5桶','假设跳东湖到了5桶'])assert.equal(plan([actual,text],[receive()]).status,'needs_clarification',text);
 for(const text of ['进货价更正为700元吗','进货价改成700元么'])assert.equal(plan([actual+'，进货价650元',text],[receive({purchasePrice:'700'})]).status,'needs_clarification',text);
});
