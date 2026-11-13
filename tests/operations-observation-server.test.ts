import test from 'node:test';
import assert from 'node:assert/strict';
import {observeRequestHandler,observationModule} from '../lib/operations-observation-server';
import {observationRequestContext,registerObservationActor} from '../lib/operations-observation-context';
import type {AuthorizedActor} from '../lib/authorization';

test('enabled request observation does not perform another authentication lookup or consume a body',async()=>{
 const previous=process.env.APP_OPERATIONS_OBSERVATION_ENABLED,uri=process.env.MONGODB_URI;
 process.env.APP_OPERATIONS_OBSERVATION_ENABLED='true';delete process.env.MONGODB_URI;
 const response=new Response('original outcome',{status:409,headers:{'X-Business-Result':'unchanged'}});
 let calls=0;
 try{
  const handler=observeRequestHandler('inventory','receipt.request',async request=>{calls++;assert.equal(await request.text(),'original input');return response;});
  assert.equal(await handler(new Request('http://localhost/api/store',{method:'POST',body:'original input'})),response);
  assert.equal(calls,1);assert.equal(response.headers.get('X-Business-Result'),'unchanged');
 }finally{if(previous===undefined)delete process.env.APP_OPERATIONS_OBSERVATION_ENABLED;else process.env.APP_OPERATIONS_OBSERVATION_ENABLED=previous;if(uri!==undefined)process.env.MONGODB_URI=uri;}
});
test('overlapping business requests retain their own original actor and task context',async()=>{
 const results=await Promise.all(['first','second'].map(id=>observationRequestContext.run({request:new Request('http://localhost/',{headers:{'X-Observation-Task-Id':id}})},async()=>{
  registerObservationActor({id} as AuthorizedActor);await new Promise(resolve=>setTimeout(resolve,id==='first'?4:1));
  const context=observationRequestContext.getStore();return [context?.user?.id,context?.request.headers.get('X-Observation-Task-Id')];
 })));
 assert.deepEqual(results,[['first','first'],['second','second']]);
 assert.equal(observationRequestContext.getStore(),undefined);
});
test('physical tap operations use the same module as their client confirmation',()=>{
 for(const action of ['mount','finish','pause','resume','temporary','abnormal','replace'])assert.equal(observationModule(action),'taps');
 assert.equal(observationModule('purchasePaymentRecord'),'payment');
});
