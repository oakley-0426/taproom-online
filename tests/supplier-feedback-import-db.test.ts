import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {stat} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
process.env.MONGODB_DB='taproom_supplier_feedback_'+randomUUID().replaceAll('-','');
process.env.APP_SESSION_COOKIE_NAME='supplier_feedback_test_internal';process.env.FEEDBACK_HANDLER_USER_IDS='owner';
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const auth=await import('../lib/supplier-auth');const employee=await import('../lib/auth');
const feedback=await import('../lib/supplier-feedback');const internal=await import('../lib/feedback-db');
const {createSupplierLibraryImportHandler,SUPPLIER_LIBRARY_FILE_BYTES,SUPPLIER_LIBRARY_REQUEST_BYTES}=await import('../lib/supplier-library-import');const {initial}=await import('../lib/domain');
const db=await getDb(),client=await getClient(),base='http://localhost:3000',pass='Synthetic-Password123';
const req=(path:string,method='GET',body?:unknown,cookie='',key=randomUUID())=>new Request(base+path,{method,headers:{Origin:base,Host:'localhost:3000','Content-Type':'application/json','Idempotency-Key':key,Cookie:cookie},...(body===undefined?{}:{body:JSON.stringify(body)})});
try{
 const state=initial('owner');await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});await db.collection('beers').insertMany(state.beers.map(beer=>({...beer,_id:beer.id as any})));await db.collection('users').insertOne({_id:'owner' as any,username:'boss',role:'admin',accountType:'developer',passwordHash:employee.passwordHash(pass)});
 const cookies:any={};for(const supplierId of ['alpha','beta']){await db.collection('suppliers').insertOne({_id:supplierId as any,name:supplierId+'公司',status:'active',version:1,beerIds:[]});await db.collection('supplier_accounts').insertOne({_id:supplierId as any,supplierId,realm:'supplier',passwordHash:auth.hashSupplierPassword(pass),passwordVersion:1,version:1,disabled:false,mustChangePassword:false,createdAt:new Date(),createdBy:'owner'});cookies[supplierId]=auth.supplierCookieName+'='+await auth.createSupplierSession(db,supplierId,1);}
 await createIndexes(db);const employeeCookie=employee.cookieName+'='+await employee.createSession('owner'),who=await employee.actor(req('/api/feedback','GET',undefined,employeeCookie));assert(who);
 const body={what:'打开月账单',actual:'表格没有显示',page:'/supplier?view=statement',screenshot:{type:'image/png',dataBase64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}},key=randomUUID();const first=await feedback.writeSupplierFeedback(req('/api/supplier/feedback','POST',body,cookies.alpha,key));assert.equal(first.status,200,await first.clone().text());const row=(await first.json()).feedback;
 assert.equal((await feedback.writeSupplierFeedback(req('/api/supplier/feedback','POST',body,cookies.alpha,key))).status,200);assert.equal(await db.collection('employee_feedback').countDocuments(),1);assert.equal((await feedback.writeSupplierFeedback(req('/api/supplier/feedback','POST',{...body,actual:'更改内容'},cookies.alpha,key))).status,409);
 assert.equal((await feedback.readSupplierFeedback(req('/api/supplier/feedback','GET',undefined,cookies.beta))).status,200);assert.equal((await (await feedback.readSupplierFeedback(req('/api/supplier/feedback','GET',undefined,cookies.beta))).json()).feedbacks.length,0);
 assert.equal((await feedback.supplierFeedbackScreenshot(req('/api/supplier/feedback/'+row.id+'/screenshot','GET',undefined,cookies.alpha),row.id)).status,200);assert.equal((await feedback.supplierFeedbackScreenshot(req('/api/supplier/feedback/'+row.id+'/screenshot','GET',undefined,cookies.beta),row.id)).status,404);
 const main=await internal.listFeedback(who);assert.equal(main.feedbacks.length,1);assert.match(main.feedbacks[0].reporterName,/alpha公司/);assert.equal(main.feedbacks[0].source?.realm,'supplier');
 await internal.changeFeedback(who,row.id,{action:'reply',text:'请复测账单',status:'retest',version:1},randomUUID());
 assert.equal((await feedback.writeSupplierFeedback(req('/api/supplier/feedback','POST',{action:'retest',id:row.id,version:2,text:'',resolved:true},cookies.beta))).status,403);
 const tested=await feedback.writeSupplierFeedback(req('/api/supplier/feedback','POST',{action:'retest',id:row.id,version:2,text:'已正常',resolved:true},cookies.alpha));assert.equal(tested.status,403,await tested.clone().text());await internal.changeFeedback(who,row.id,{action:'status',status:'resolved',version:2},randomUUID());assert.equal(await db.collection('employee_feedback_notifications').countDocuments({recipientId:/^supplier:/}),0);
 // Re-notifying a supplier feedback must not restore a former configured handler after transfer.
 await db.collection('users').insertMany([{_id:'support-lead' as any,username:'support-lead',role:'staff',templateId:'readonly',accountType:'developer',feedbackSupportLead:true,passwordHash:employee.passwordHash(pass)},{_id:'second-handler' as any,username:'second-handler',role:'staff',templateId:'readonly',accountType:'developer',allow:['feedback.handle'],passwordHash:employee.passwordHash(pass)}]);
 process.env.FEEDBACK_HANDLER_USER_IDS='owner,second-handler';
 const extraResponse=await feedback.writeSupplierFeedback(req('/api/supplier/feedback','POST',{what:'另一条软件问题',actual:'用于验证转派后重新通知',page:'/supplier?view=statement'},cookies.alpha));assert.equal(extraResponse.status,200,await extraResponse.clone().text());const extra=(await extraResponse.json()).feedback;
 const leadCookie=employee.cookieName+'='+await employee.createSession('support-lead'),lead=await employee.actor(req('/api/feedback','GET',undefined,leadCookie));assert(lead);
 await internal.changeFeedback(lead,extra.id,{action:'assign',handlerUserId:'second-handler',version:1},randomUUID());
 const redispatch=await feedback.writeSupplierFeedback(req('/api/supplier/feedback','POST',{action:'dispatch',id:extra.id,version:2,text:''},cookies.alpha));assert.equal(redispatch.status,403,await redispatch.clone().text());
 assert.deepEqual((await db.collection('employee_feedback').findOne({_id:extra.id as any}))?.handlerUserIds,['second-handler']);assert.equal((await internal.getFeedback(who,extra.id)).feedback.canHandle,true,'all developers retain cross-assignment access');
 const sheet=createSupplierLibraryImportHandler({analyzeProducts:async(rows)=>({candidates:rows.map(row=>({fields:{beerName:'合成IPA',brewery:'酒厂',liters:'20',packageSpec:'一次性桶'},sourceRows:[{id:row.id,sheet:row.sheet,row:row.row}],warnings:[],evidence:[],requiresReview:true})),ignored:[],model:'deepseek/deepseek-flash',rulesVersion:'synthetic'})});const input={name:'任意表头.csv',dataBase64:Buffer.from('产品名,容量\n合成IPA,20L').toString('base64'),consent:true};const result=await sheet(req('/api/supplier/library/import','POST',input,cookies.alpha));assert.equal(result.status,200,await result.clone().text());assert.equal((await result.json()).candidates[0].fields.supplierName,'alpha公司');assert.equal(await db.collection('supplier_library').countDocuments(),0);assert.equal(await db.collection('kegs').countDocuments(),0);
 assert.equal((await sheet(req('/api/supplier/library/import','POST',{...input,consent:false},cookies.alpha))).status,400);assert.equal((await sheet(req('/api/supplier/library/import','POST',input,employeeCookie))).status,401);
 const forbidden=req('/api/supplier/feedback','POST',body,cookies.alpha);assert.equal((await feedback.writeSupplierFeedback(new Request(forbidden,{headers:{...Object.fromEntries(forbidden.headers),Origin:'https://untrusted.invalid'}}))).status,403);
 assert.equal((await feedback.writeSupplierFeedback(req('/api/supplier/feedback','POST',{...body,what:'密码: SyntheticBad123'},cookies.alpha))).status,400);
 assert.equal((await sheet(req('/api/supplier/library/import','POST',{...input,supplierId:'beta'},cookies.alpha))).status,400);
 const xlsx=execFileSync('python3',['-c',`import io,zipfile,sys
b=io.BytesIO()
with zipfile.ZipFile(b,'w') as z:
 z.writestr('xl/workbook.xml','<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="合成表" sheetId="1" r:id="r1"/></sheets></workbook>')
 z.writestr('xl/_rels/workbook.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>')
 z.writestr('xl/worksheets/sheet1.xml','<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>酒款名称</t></is></c><c r="B1" t="inlineStr"><is><t>规格升数</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>合成IPA</t></is></c><c r="B2"><v>20</v></c></row></sheetData></worksheet>')
sys.stdout.buffer.write(b.getvalue())`],{env:{PATH:process.env.PATH,NODE_ENV:'test'}});
 const actualExcel=await sheet(req('/api/supplier/library/import','POST',{...input,name:'synthetic.xlsx',dataBase64:xlsx.toString('base64')},cookies.alpha));assert.equal(actualExcel.status,200,await actualExcel.clone().text());
 // Synthetic large XLSX stays within existing parser limits and reaches the real candidate-only handler.
 const largeXlsx=execFileSync('python3',['-c',`import io,zipfile,sys
b=io.BytesIO()
with zipfile.ZipFile(b,'w',zipfile.ZIP_STORED) as z:
 z.writestr('xl/workbook.xml','<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Large" sheetId="1" r:id="r1"/></sheets></workbook>')
 z.writestr('xl/_rels/workbook.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>')
 z.writestr('xl/worksheets/sheet1.xml','<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><!--'+' '*6_000_000+'--><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>产品名</t></is></c><c r="B1" t="inlineStr"><is><t>容量</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Large Sheet IPA</t></is></c><c r="B2"><v>20</v></c></row></sheetData></worksheet>')
sys.stdout.buffer.write(b.getvalue())`],{maxBuffer:8*1024*1024,env:{PATH:process.env.PATH,NODE_ENV:'test'}});
 assert(largeXlsx.length>5*1024*1024);
 const largeResult=await sheet(req('/api/supplier/library/import','POST',{...input,name:'large.xlsx',dataBase64:largeXlsx.toString('base64')},cookies.alpha));assert.equal(largeResult.status,200,await largeResult.clone().text());
 let invalidAnalyzed=false;
 const validationOnly=createSupplierLibraryImportHandler({extractWorkbook:async()=>{throw Error('oversize must fail before extraction');},analyzeProducts:async()=>{invalidAnalyzed=true;throw Error('oversize reached model');}});
 const oversize=await validationOnly(req('/api/supplier/library/import','POST',{...input,name:'large.xlsx',dataBase64:Buffer.alloc(SUPPLIER_LIBRARY_FILE_BYTES+1).toString('base64')},cookies.alpha));assert.equal(oversize.status,413);assert.match((await oversize.json()).message,/50MB/);assert.equal(invalidAnalyzed,false);
 const declared=req('/api/supplier/library/import','POST',input,cookies.alpha);declared.headers.set('Content-Length',String(SUPPLIER_LIBRARY_REQUEST_BYTES+1));const declaredResult=await sheet(declared);assert.equal(declaredResult.status,413);
 const tooMuchText=createSupplierLibraryImportHandler({analyzeProducts:async()=>{throw Error('text limit must fail before model');}});
 const textResult=await tooMuchText(req('/api/supplier/library/import','POST',{...input,dataBase64:Buffer.from('a'.repeat(120001)).toString('base64')},cookies.alpha));assert.equal(textResult.status,400);assert.match((await textResult.json()).message,/120,000/);
 assert.equal(await db.collection('supplier_library').countDocuments(),0);assert.equal(await db.collection('purchases').countDocuments(),0);assert.equal(await db.collection('kegs').countDocuments(),0);
 // A role change after the first compatibility batch stops later paid work.
 let compatibilityCalls=0;
 const compatibility=createSupplierLibraryImportHandler({analyzeProducts:async rows=>{compatibilityCalls++;await db.collection('supplier_accounts').updateOne({_id:'beta' as any},{$inc:{version:1},$set:{supplierRole:'operator'}});return {candidates:rows.map(row=>({fields:{beerName:row.fields.beerName,liters:'20'},sourceRows:[{id:row.id,sheet:row.sheet,row:row.row}],warnings:[],evidence:[],requiresReview:true})),ignored:[],model:'deepseek/deepseek-flash',rulesVersion:'synthetic'};}});
 const manyRows='酒款名称,容量\n'+Array.from({length:13},(_,i)=>'合成分批酒'+i+',20').join('\n');
 const compatibilityResult=await compatibility(req('/api/supplier/library/import','POST',{name:'batch.csv',dataBase64:Buffer.from(manyRows).toString('base64'),consent:true},cookies.beta));assert.equal(compatibilityResult.status,401,await compatibilityResult.clone().text());assert.equal(compatibilityCalls,1,'role revocation stops the second model batch');
 let analyzedAfterRevoke=false,extractionFile='';const duringExtract=createSupplierLibraryImportHandler({extractWorkbook:async(file)=>{extractionFile=file;await db.collection('supplier_accounts').updateOne({_id:'alpha' as any},{$inc:{version:1},$set:{supplierRole:'operator'}});return {sheets:[],images:[]};},analyzeProducts:async()=>{analyzedAfterRevoke=true;return {candidates:[],ignored:[],model:'deepseek/deepseek-flash',rulesVersion:'synthetic'};}});

 const revoked=await duringExtract(req('/api/supplier/library/import','POST',{...input,name:'synthetic.xlsx',dataBase64:xlsx.toString('base64')},cookies.alpha));assert.equal(revoked.status,401,await revoked.clone().text());assert.equal(analyzedAfterRevoke,false,'revoked role cannot spend a later model request');assert.equal(await stat(extractionFile).then(()=>true,()=>false),false,'temporary source removed after denial');
 assert.equal((await feedback.readSupplierFeedback(req('/api/supplier/feedback','GET',undefined,cookies.alpha))).status,401);
 console.log('PASS random DB: supplier feedback same internal queue, role isolation, replies/retest/idempotency, no supplier employee notification, Excel candidate only, authenticated identity and no inventory');
}finally{await db.dropDatabase();await client.close();}
