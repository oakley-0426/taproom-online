import assert from 'node:assert/strict';
import {ObservationQueue,observationFetch,observationQueue,type ClientObservation,type ObservationStatus} from '../app/operations-observation-client';

const status:ObservationStatus={enabled:true,textDetails:false,identityKey:'identity-a',modules:{assistant:true,voice:true,catalog:true,inventory:true}};
const event=(index=0):ClientObservation=>({eventId:'event-'+index,taskId:'task-a',module:'assistant',type:'request',action:'recognize'});
const timers={schedule:()=>0 as unknown as ReturnType<typeof setTimeout>,cancel:()=>{}};
const batches:ClientObservation[][]=[];
const queue=new ObservationQueue({...timers,send:async values=>{batches.push(values);return 200;}});
queue.enqueue(event());await queue.flush();assert.equal(batches.length,0,'disabled collection sends nothing');
queue.configure(status);
queue.enqueue({...event(),text:{original:'private transcript'},changes:[{field:'transcript',before:'original',after:'corrected',reason:'candidate_corrected'}]});
await queue.flush();assert.equal(batches[0][0].text,undefined);assert.deepEqual(batches[0][0].changes,[{field:'transcript',reason:'candidate_corrected'}]);
queue.configure({...status,textDetails:true});queue.enqueue({...event(1),text:{original:'Bearer confidential-secret',corrected:'联系 test@example.com 13800138000'}});await queue.flush();
assert.equal(batches[1][0].text?.original,'[敏感内容已过滤]');assert(!JSON.stringify(batches[1]).includes('test@example.com'));assert(!JSON.stringify(batches[1]).includes('13800138000'));
queue.configure({...status,textDetails:true});queue.enqueue({...event(2),text:{original:'pending private text'},changes:[{field:'beerName',after:'private beer'}]});queue.configure(status);await queue.flush();assert.equal(batches[2][0].text,undefined);assert.deepEqual(batches[2][0].changes,[{field:'beerName'}],'turning details off also scrubs already queued values');

queue.reset();queue.configure(status);for(let i=0;i<200;i++)queue.enqueue(event(i));assert.equal(queue.pending,128);assert.equal(queue.metrics.dropped,72);
await queue.flush();assert.equal(batches.at(-1)?.length,20,'a batch is bounded');assert.equal(queue.pending,108);queue.reset();
const important:ClientObservation[][]=[];const priorityQueue=new ObservationQueue({...timers,send:async events=>{important.push(events);return 200;}});priorityQueue.configure({...status,modules:{assistant:true,navigation:true}});
for(let i=0;i<150;i++)priorityQueue.enqueue(event(i));priorityQueue.enqueue({...event(900),type:'correction',changes:[{field:'transcript',reason:'candidate_corrected'}]});
while(priorityQueue.pending)await priorityQueue.flush();assert(important.flat().some(item=>item.type==='correction'),'correction survives overload by discarding a lower priority event');assert.equal(important.flat().filter(item=>item.errorCode==='queue_dropped').reduce((sum,item)=>sum+(item.lostEvents??0),0),23,'reported loss is explicit and not an accuracy percentage');priorityQueue.reset();
queue.configure(status);queue.enqueue({...event(99),action:'invalid action',entity:{type:'purchase',id:'invalid id'}});await queue.flush();assert.equal(batches.at(-1)?.[0].entity,undefined);assert.equal(batches.at(-1)?.[0].action,undefined,'invalid optional identifiers cannot poison the entire batch');queue.reset();
const largeBatches:ClientObservation[][]=[];const largeQueue=new ObservationQueue({...timers,send:async events=>{largeBatches.push(events);return 200;}});largeQueue.configure({...status,textDetails:true});
for(let i=0;i<20;i++)largeQueue.enqueue({...event(i),text:{original:'酒'.repeat(500),corrected:'款'.repeat(500),suggestion:'桶'.repeat(500)}});await largeQueue.flush();assert(new TextEncoder().encode(JSON.stringify({events:largeBatches[0]})).byteLength<65536,'a Chinese-text batch stays inside server byte limit');largeQueue.reset();

let sends=0;const failures=new ObservationQueue({...timers,send:async()=>{sends++;throw Error('offline');}});failures.configure(status);failures.enqueue(event());for(let i=0;i<5;i++)await failures.flush();assert.equal(sends,3,'only two retries after initial send');assert.equal(failures.pending,0);assert.equal(failures.metrics.dropped,1);
let now=0;const stale=new ObservationQueue({...timers,now:()=>now,online:()=>false,send:async()=>{throw Error('must not send offline');}});stale.configure(status);stale.enqueue(event());await stale.flush();assert.equal(stale.pending,1);now=121000;await stale.flush();assert.equal(stale.pending,0);assert.equal(stale.metrics.dropped,1,'offline queue expires after two minutes');

let resolveOld!:(value:number)=>void;const identities:string[]=[];const race=new ObservationQueue({...timers,send:async(_events,_signal,key)=>{identities.push(key);return new Promise(resolve=>{resolveOld=resolve;});}});race.configure(status);race.enqueue(event());const oldFlush=race.flush();race.configure({...status,identityKey:'identity-b'});race.enqueue(event(5));resolveOld(500);await oldFlush;assert.equal(race.pending,1,'late response from old identity cannot requeue old events');assert.deepEqual(identities,['identity-a']);race.reset();
const rejected=new ObservationQueue({...timers,send:async()=>409});rejected.configure(status);rejected.enqueue(event());await rejected.flush();assert.equal(rejected.pending,0);assert.equal(rejected.enabled('assistant'),false,'identity mismatch disables stale collection');

const originalFetch=globalThis.fetch;const expected=new Response('{"executionStatus":"unknown"}',{status:503});let requested:RequestInit|undefined;let collectionCalls=0;
try{
 observationQueue.configure(status);
 globalThis.fetch=async(input,init)=>{if(String(input).startsWith('/api/operations-observation')){collectionCalls++;throw Error('collection unavailable');}requested=init;return expected;};
 const body=JSON.stringify({type:'receive',payload:{count:2},revision:7});const response=await observationFetch('/api/store',{method:'POST',headers:{'Idempotency-Key':'original-key'},body},{taskId:'task-business',attemptId:'attempt-business',module:'inventory',action:'receive'});
 assert.equal(response,expected,'observation leaves the original Response intact');assert.equal(requested?.body,body);assert.equal(new Headers(requested?.headers).get('Idempotency-Key'),'original-key');assert.equal(new Headers(requested?.headers).get('X-Observation-Task-Id'),'task-business');assert.equal(collectionCalls,0,'business fetch never waits for collection');
 await observationQueue.flush();assert.equal(collectionCalls,1);assert.equal(await response.json().then(value=>value.executionStatus),'unknown','caller can still read the original body after collection fails');
 const failure=Error('transport failed');globalThis.fetch=async()=>{throw failure;};await assert.rejects(observationFetch('/api/store',{method:'POST'},{taskId:'task-business',module:'inventory',action:'receive'}),error=>error===failure,'original transport error is preserved');
}finally{observationQueue.reset();globalThis.fetch=originalFetch;}
console.log('operations observation client: queue bounds, retries, offline expiry, identity races, privacy and business isolation passed');
