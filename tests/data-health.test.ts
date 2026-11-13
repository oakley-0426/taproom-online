import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {ObjectId} from 'mongodb';
import {analyzeDataHealth,formatDataHealth,healthCollections,type HealthInput,type HealthDocument} from '../lib/data-health';
import {assertHealthConfiguration} from '../lib/data-health-db';

function fixture():HealthInput{
 const collections=Object.fromEntries(healthCollections.map(name=>[name,[]])) as HealthInput['collections'];
 Object.assign(collections,{
  store_meta:[{_id:'main',owner:'owner',revision:2,nextKeg:2}],
  users:[{_id:'owner',role:'staff'},{_id:'handler',role:'staff',disabled:true}],
  beers:[{_id:'beer-a',id:'beer-a',name:'Sample',brewery:'Brewery',style:'金色艾尔',origin:'中国',abv:'5'}],
  kegs:[{_id:'K-000001',id:'K-000001',beerId:'beer-a',slot:'A1',status:'active'}],
  tap_sessions:[{_id:'binding-a',id:'binding-a',kegId:'K-000001',beerId:'beer-a',sessionBeerId:'beer-a',slot:'A1',tap:1,end:null,active:true}],
  keg_events:[{_id:'event-a',id:'event-a',kegId:'K-000001'}],
  idempotency_requests:[{_id:'owner:request-a',key:'owner:request-a',hash:'synthetic-fingerprint'}],
  auth_sessions:[{userId:'owner'}],
  suppliers:[{_id:'supplier-a',beerIds:['beer-a'],status:'inactive'}],
  catalog_cups:[{_id:'cup-a',id:'cup-a'}],
  catalog_research:[{_id:'old-row',beerId:'beer-a',supplierId:'supplier-a',cupId:'cup-a',values:[]}],
  employee_feedback:[{_id:'feedback-a',reporterId:'owner',handlerUserIds:['handler'],hasScreenshot:true}],
  employee_feedback_replies:[{_id:'reply-a',feedbackId:'feedback-a',actorId:null,kind:'automatic'}],
  employee_feedback_attachments:[{_id:'feedback-a',feedbackId:'feedback-a'}],
  employee_feedback_notifications:[{_id:'notification-a',feedbackId:'feedback-a',recipientId:'handler'}],
 });
 const indexes:HealthInput['indexes']={
  tap_sessions:{status:'read',indexes:['tap','kegId','slot','beerId'].map(field=>({key:{[field]:1},unique:true,partialFilterExpression:field==='slot'?{active:true,slot:{$gt:''}}:{active:true}}))},
  daily_reports:{status:'read',indexes:[{key:{day:1,version:1},unique:true}]},
  users:{status:'read',indexes:[{key:{username:1},unique:true}]},
  employee_feedback_attachments:{status:'read',indexes:[{key:{feedbackId:1},unique:true}]},
 };return {collections,indexes};
}
const has=(input:HealthInput,code:string,collection?:string)=>analyzeDataHealth(input).findings.some(finding=>finding.code===code&&(!collection||finding.collection===collection));

await test('partial purchase receipts are valid physical links; full or excessive receipts require a consistent completed state',()=>{
 const input=fixture();
 input.collections.purchases=[{_id:'purchase-a',id:'purchase-a',beerId:'beer-a',supplierId:'supplier-a',paymentStatus:'unpaid',logistics:'transit',count:3,receiptIds:['K-000001']}];
 input.collections.kegs![0].purchaseId='purchase-a';
 const before=structuredClone(input);
 assert.equal(has(input,'purchase.invalidState'),false);
 assert.equal(has(input,'purchase.receiptMismatch'),false);
 assert.equal(has(input,'purchase.orphanReceipt'),false);
 assert.deepEqual(input,before,'health inspection must never complete or repair a partial receipt');
 for(const [logistics,count] of [['arrived',3],['transit',1],['reserved',1],['transit',0]] as const){
  const invalid=structuredClone(input);Object.assign(invalid.collections.purchases![0],{logistics,count});
  assert(has(invalid,'purchase.invalidState'),`${logistics}/${count}`);
 }
 const complete=structuredClone(input);Object.assign(complete.collections.purchases![0],{logistics:'arrived',count:1});
 assert.equal(has(complete,'purchase.invalidState'),false);
});

await test('valid legacy owner/template/history/reference states produce no structural errors and do not mutate input',()=>{
 const input=fixture(),before=structuredClone(input),report=analyzeDataHealth(input);
 assert.equal(report.status,'noStructuralIssues');assert.equal(report.complete,true);assert.equal(report.summary.errors,0);assert.deepEqual(input,before);
 assert.equal(report.indexMetadata.snapshotConsistent,false);assert.match(formatDataHealth(report),/只读/);
});
await test('stable identity errors are distinct from descriptive-name questions',()=>{
 const input=fixture();input.collections.beers!.push({...input.collections.beers![0],_id:'another-document'});
 assert(has(input,'identity.businessIdMismatch','beers'));assert(has(input,'identity.duplicateBusinessId','beers'));
 assert.equal(analyzeDataHealth(input).beerNameReviews.length,0,'same stable ID is a confirmed identity fault, not a name-only duplicate claim');
});
await test('core references, active binding semantics, sequence and stocktake defects are diagnosed with exact record/field',()=>{
 const cases:[(input:HealthInput)=>void,string,string][]=[
  [input=>{input.collections.kegs![0].beerId='missing';},'reference.missing','kegs'],
  [input=>{input.collections.tap_sessions![0].active=false;},'binding.invalidDerivedState','tap_sessions'],
  [input=>{input.collections.tap_sessions!.push({...input.collections.tap_sessions![0],_id:'binding-b',id:'binding-b'});},'binding.duplicateActive','tap_sessions'],
  [input=>{input.collections.store_meta![0].nextKeg=1;},'keg.sequenceWouldReuseId','store_meta'],
  [input=>{input.collections.keg_events![0].actorId='missing';},'reference.missing','keg_events'],
  [input=>{input.collections.stocktakes=[{_id:'count-a',id:'count-a',expected:[null,{id:'missing',tap:21}],seen:[]}];},'stocktake.invalidEntry','stocktakes'],
 ];for(const [damage,code,collection] of cases){const input=fixture();damage(input);assert(has(input,code,collection),code);}
 const input=fixture();input.collections.kegs![0].beerId='missing';const finding=analyzeDataHealth(input).findings.find(item=>item.collection==='kegs'&&item.code==='reference.missing')!;
 assert.equal(finding.record,'K-000001');assert.equal(finding.field,'beerId');assert.equal(finding.target,'missing');
});
await test('cross-module references cover worksheet, supplier, hidden master, employees and historical feedback participants',()=>{
 const cases:[(input:HealthInput)=>void,string,string][]=[
  [input=>{input.collections.catalog_research![0].supplierId='missing';},'reference.missing','catalog_research'],
  [input=>{input.collections.catalog_research=[{_id:'beer:beer-a',beerId:'another'}];},'catalog.projectedIdentityMismatch','catalog_research'],
  [input=>{input.collections.suppliers![0].beerIds=['missing'];},'reference.missing','suppliers'],
  [input=>{input.collections.catalog_hidden_beers=[{_id:'missing'}];},'reference.missing','catalog_hidden_beers'],
  [input=>{input.collections.users![1].templateId='missing-custom-template';},'reference.missing','users'],
  [input=>{input.collections.auth_sessions![0].userId='missing';},'reference.missing','auth_sessions'],
  [input=>{input.collections.employee_feedback![0].handlerUserIds=['missing'];},'reference.missing','employee_feedback'],
  [input=>{input.collections.employee_feedback_replies![0].actorId='unrelated';input.collections.employee_feedback_replies![0].kind='human';},'reference.missing','employee_feedback_replies'],
  [input=>{input.collections.employee_feedback_notifications![0].recipientId='unrelated';},'reference.missing','employee_feedback_notifications'],
 ];for(const [damage,code,collection] of cases){const input=fixture();damage(input);assert(has(input,code,collection),code+' '+collection);}
 const input=fixture();input.collections.users![1].templateId='readonly';assert.equal(analyzeDataHealth(input).summary.errors,0,'built-in templates may be absent from MongoDB');
});
await test('same names lack authoritative version identity; known attributes and explicit worksheet specifications stay separate from duplication',()=>{
 const input=fixture(),second:HealthDocument={...input.collections.beers![0],_id:'beer-b',id:'beer-b'};input.collections.beers!.push(second);
 let review=analyzeDataHealth(input).beerNameReviews[0];assert.equal(review.classification,'needsReview');assert.match(review.message,/不能.*判定重复/);
 second.abv='7';review=analyzeDataHealth(input).beerNameReviews[0];assert.equal(review.classification,'recordedDifferences');assert(review.differingFields.includes('abv'));
 second.abv='5';const firstValues:string[]=[];firstValues[14]='20L keg';const secondValues:string[]=[];secondValues[14]='330ml cans';
 input.collections.catalog_research=[{_id:'row-a',beerId:'beer-a',values:firstValues},{_id:'row-b',beerId:'beer-b',values:secondValues}];
 review=analyzeDataHealth(input).beerNameReviews[0];assert.equal(review.classification,'recordedDifferences');assert.deepEqual(review.differingFields,['orderingSpecifications']);
});
await test('multiple ordering specifications for one beer and different keg capacities never create duplicate-master findings',()=>{
 const input=fixture();input.collections.catalog_research=[{_id:'row-a',beerId:'beer-a',values:{14:'20L keg'}},{_id:'row-b',beerId:'beer-a',values:{14:'30L keg'}}];
 input.collections.kegs![0].liters=20;input.collections.kegs!.push({_id:'K-000002',id:'K-000002',beerId:'beer-a',slot:'',status:'ready',liters:30});input.collections.store_meta![0].nextKeg=3;
 const report=analyzeDataHealth(input);assert.equal(report.beerNameReviews.length,0);assert.equal(report.summary.errors,0);
});
await test('brewery text variants are human-review candidates, not invented brewery-master IDs',()=>{
 const input=fixture();input.collections.beers!.push({...input.collections.beers![0],_id:'beer-b',id:'beer-b',name:'Another',brewery:'BREWERY'});
 const review=analyzeDataHealth(input).breweryNameReviews[0];assert.equal(review.classification,'needsReview');assert.match(review.message,/没有独立酒厂主档/);
});
await test('truncation and inaccessible indexes are incomplete and cannot confirm absent references or healthy state',()=>{
 const input=fixture();input.collections.kegs=[];input.truncated=['kegs'];const report=analyzeDataHealth(input);
 assert.equal(report.complete,false);assert.equal(report.status,'incomplete');assert(!report.findings.some(item=>item.code==='reference.missing'&&item.field==='kegId'));
 const inaccessible=fixture();inaccessible.indexes!.users={status:'unavailable',indexes:[]};assert.equal(analyzeDataHealth(inaccessible).status,'incomplete');
});
await test('unique index requirements compare actual key/partial/sparse semantics, not index names',()=>{
 const input=fixture();input.indexes!.tap_sessions!.indexes[0].partialFilterExpression={active:true,paused:false};assert(has(input,'index.missingUniqueConstraint','tap_sessions'));
 const sparse=fixture();sparse.indexes!.users!.indexes[0].sparse=true;assert(has(sparse,'index.missingUniqueConstraint','users'));
});
await test('GridFS BSON file IDs remain valid while metadata-only checks disclose byte verification limits',()=>{
 const input=fixture(),id=new ObjectId();input.collections.beer_images=[{_id:'image-a',fileId:id}];input.collections['beer_image_files.files']=[{_id:id}];
 const report=analyzeDataHealth(input);assert.equal(report.summary.errors,0);assert(report.limitations.some(value=>value.includes('不验证附件字节')));
});
await test('plain-text findings escape terminal control characters in damaged IDs and labels',()=>{
 const input=fixture();input.collections.catalog_hidden_beers=[{_id:'bad\nrecord\u001b[31m'}];const text=formatDataHealth(analyzeDataHealth(input));
 assert(!text.includes('\u001b'));assert(text.includes('bad\\u000arecord\\u001b[31m'));
});
await test('CLI requires both explicit settings, rejects repair/unknown args and never echoes configuration or attempts default database selection',()=>{
 assert.throws(()=>assertHealthConfiguration({MONGODB_URI:'mongodb://localhost:27038'}),/必须显式/);
 assert.throws(()=>assertHealthConfiguration({MONGODB_DB:'explicit'}),/必须显式/);
 assertHealthConfiguration({MONGODB_URI:'mongodb://localhost:27038',MONGODB_DB:'explicit'});
 const env:NodeJS.ProcessEnv={PATH:process.env.PATH||'',NODE_ENV:'test'},run=(args:string[],extra:Record<string,string>={})=>spawnSync(process.execPath,['--import','tsx','scripts/data-health.mts',...args],{cwd:process.cwd(),env:{...env,...extra},encoding:'utf8'});
 assert.equal(run(['--help']).status,0);
 const noConfig=run(['--json']);assert.equal(noConfig.status,2);assert.equal(noConfig.stdout,'');
 for(const args of [['--repair'],['--uri=secret-sentinel'],['--json','--json'],['--max-records=0']]){const result=run(args);assert.equal(result.status,2);assert(!result.stderr.includes('secret-sentinel'));}
 const bad=run(['--json'],{MONGODB_URI:'secret-uri-sentinel',MONGODB_DB:'secret-db-sentinel'});assert.equal(bad.status,2);assert(!bad.stderr.includes('secret-uri-sentinel'));assert(!bad.stderr.includes('secret-db-sentinel'));
});

await test('supplier feedback reporters and replies retain the independent member realm without granting employee identity',()=>{
 const input=fixture(),reporterId='supplier:supplier-a:member-a';input.collections.supplier_accounts=[{_id:'member-a',supplierId:'supplier-a',realm:'supplier'}];input.collections.employee_feedback![0]={...input.collections.employee_feedback![0],reporterId,source:{realm:'supplier',supplierId:'supplier-a',memberId:'member-a'}};input.collections.employee_feedback_replies!.push({_id:'supplier-reply',feedbackId:'feedback-a',kind:'human',actorId:reporterId});const before=structuredClone(input);assert.equal(analyzeDataHealth(input).summary.errors,0);assert.deepEqual(input,before);const invalid=structuredClone(input);invalid.collections.supplier_accounts![0].supplierId='foreign';assert(has(invalid,'feedback.invalidSupplierReporter','employee_feedback'));const unrelated=structuredClone(input);unrelated.collections.employee_feedback_replies![1].actorId='supplier:supplier-a:another-member';assert(has(unrelated,'reference.missing','employee_feedback_replies'));
});

await test('unassigned historical developer authors and notification recipients remain valid after classification revocation',()=>{
 const input=fixture();input.collections.users!.push({_id:'former-developer',role:'staff',accountType:'internal',disabled:true});
 input.collections.employee_feedback![0].handlerUserIds=[];input.collections.employee_feedback_replies!.push({_id:'developer-reply',feedbackId:'feedback-a',kind:'human',actorId:'former-developer'});input.collections.employee_feedback_notifications!.push({_id:'developer-notice',feedbackId:'feedback-a',recipientId:'former-developer'});
 assert.equal(analyzeDataHealth(input).summary.errors,0,'assignment and current classification cannot erase legitimate historical references');
 input.collections.employee_feedback_replies![1].actorId='unknown';assert(has(input,'reference.missing','employee_feedback_replies'));
});
