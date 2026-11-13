import assert from 'node:assert/strict';
import {test} from 'node:test';
import {defaultObservationSettings,observationText,observationPercentile} from '../lib/operations-observation';
import {ObservationQueue,createObservationDocument,observationEventView,observationStatus,observationMayRecord,sanitizeObservationInput,validObservationDocument} from '../lib/operations-observation-db';
import type {AuthorizedActor} from '../lib/authorization';
const user={id:'synthetic-worker',name:'合成员工',username:'synthetic-worker',role:'staff',templateId:'staff',permissions:['inventory.view','model.call'],permissionVersion:1,passwordVersion:1,mustChangePassword:false,isOwner:false} as AuthorizedActor;
const input={eventId:'event-1',taskId:'task-1',module:'voice',type:'correction'} as const;
test('default off; module/instance gates and identity change are independent',()=>{
 const previous=process.env.APP_OPERATIONS_OBSERVATION_ENABLED;try{
  delete process.env.APP_OPERATIONS_OBSERVATION_ENABLED;const settings=defaultObservationSettings();settings.enabled=true;settings.modules.voice=true;
  assert.equal(observationStatus(user,settings).enabled,false);process.env.APP_OPERATIONS_OBSERVATION_ENABLED='true';assert.equal(observationStatus(user,settings).enabled,true);
  assert.notEqual(observationStatus(user,settings).identityKey,observationStatus({...user,permissionVersion:2},settings).identityKey);
  assert.equal(observationStatus({...user,mustChangePassword:true},settings).enabled,false);
 }finally{if(previous===undefined)delete process.env.APP_OPERATIONS_OBSERVATION_ENABLED;else process.env.APP_OPERATIONS_OBSERVATION_ENABLED=previous;}
});
test('client cannot forge a committed result, provider usage, server identity or raw payload',()=>{
 for(const extra of [{type:'committed'},{type:'rejected'},{type:'provider_result'},{provider:'forged'},{usage:{calls:999}},{actorId:'admin'},{password:'hidden'},{businessKey:'secret'}])assert.throws(()=>sanitizeObservationInput({...input,...extra},'client'),/观察|客户端/);
 assert.throws(()=>sanitizeObservationInput({...input,durationMs:Infinity},'client'),/耗时/);
 assert.throws(()=>sanitizeObservationInput({...input,changes:[{field:'password',before:'x',after:'y'}]},'client'),/字段/);
});
test('detailed text is opt-in, bounded, contact-redacted and secret-free',()=>{
 const value={...input,text:{original:'password=synthetic',corrected:'邮箱 a@example.test 电话 13800138000'},changes:[{field:'transcript',before:'x',after:'y'}]};
 const off=sanitizeObservationInput(value,'client',false);assert.equal(off.text,undefined);assert.deepEqual(off.changes,[{field:'transcript',reason:'unknown'}]);
 const on=sanitizeObservationInput(value,'client',true);assert.equal(on.text?.original,'[敏感内容已过滤]');assert(!on.text?.corrected?.includes('13800138000'));assert(!on.text?.corrected?.includes('a@example.test'));assert.equal(observationText('x'.repeat(800)).length,500);
});
test('business keys are hashes; technical projections exclude business text and stable entity identifiers',()=>{
 const event=sanitizeObservationInput({...input,type:'committed',businessKey:'operation-synthetic-key',entity:{type:'beer',id:'stable-beer'},text:{original:'合成酒'},changes:[{field:'quantity',before:'2',after:'3'}]},'server',true);
 const doc=createObservationDocument(user,event,'server',new Request('http://localhost/',{headers:{'X-Observation-Attempt-Id':'attempt-1'}}));assert(validObservationDocument(doc));
 assert.equal((doc as any).businessKey,undefined);assert.match(doc.businessKeyHash!,/^[a-f0-9]{64}$/);assert(!JSON.stringify(doc).includes('operation-synthetic-key'));
 const technical=observationEventView(doc,false);assert.notEqual(technical.taskId,'task-1');assert.equal(technical.entity,undefined);assert.equal(technical.text,undefined);assert.deepEqual(technical.changes,[{field:'quantity',reason:'unknown'}]);assert.equal((technical as any).actorId,undefined);
 assert.equal(doc.expiresAt.getTime()-doc.receivedAt.getTime(),90*86400000);assert(!validObservationDocument({...doc,source:'client'}));
 assert(!validObservationDocument({...doc,text:{original:'token=synthetic-secret'}}),'backup validation must reject unsanitized secret text');
});
test('supplier observation identity has a separate realm and cannot collect employee modules',()=>{
 const subject={realm:'supplier-observation' as const,id:'supplier:subject:member',mustChangePassword:false};
 assert.equal(observationMayRecord(subject,'supplier'),true);assert.equal(observationMayRecord(subject,'payment'),true);assert.equal(observationMayRecord(subject,'inventory'),false);assert.equal(observationMayRecord({...subject,mustChangePassword:true},'supplier'),false);
});
test('bounded queue never makes enqueue wait for IO; rejection is contained and counted',async()=>{
 let release!:()=>void;const wait=new Promise<void>(resolve=>{release=resolve;});let calls=0;
 const queue=new ObservationQueue<number>(async()=>{calls++;await wait;if(calls===1)throw Error('synthetic unavailable');},2);
 assert.equal(queue.enqueue(1),true);assert.equal(queue.enqueue(2),true);assert.equal(queue.enqueue(3),false);assert.equal(calls,0);
 await Promise.resolve();assert.equal(calls,1);release();await queue.flush();assert.equal(queue.stats().failed,1);assert.equal(queue.stats().written,1);assert.equal(queue.stats().dropped,1);assert.equal(queue.stats().queued,0);
});
test('small/empty percentile samples remain explicit',()=>{assert.equal(observationPercentile([]),null);assert.equal(observationPercentile([8,1,100,3]),100);});
