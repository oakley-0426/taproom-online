// The real supplier page in Chromium; all HTTP replies are in-memory fixtures.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import path from 'node:path';
import sharp from 'sharp';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),errors=[],external=[],posts=[],uploads=[];
const png=await sharp({create:{width:80,height:80,channels:3,background:'#d4ae48'}}).png().toBuffer();
const file={name:'synthetic.png',mimeType:'image/png',buffer:png},receiptId='supplier-submission-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
let releaseRecognition,recognitionStarted=false,receiptStatus='pending_review',receiptMessage='',productUploads=0;
const server=createServer(async(request,response)=>{
 try{
  const pathname=new URL(request.url,'http://localhost').pathname;
  if(pathname.startsWith('/api/')){
   response.setHeader('Content-Type','application/json');const chunks=[];for await(const chunk of request)chunks.push(chunk);const body=chunks.length?JSON.parse(Buffer.concat(chunks)):null;
   const reply=(value,status=200)=>{response.statusCode=status;response.end(JSON.stringify(value));};
   if(pathname==='/api/supplier/auth')return reply({authenticated:true,supplier:{scopeId:'a'.repeat(64),name:'合成供应商',mustChangePassword:false}});
   if(pathname==='/api/supplier/uploads'){uploads.push(body);if(body.kind==='product-image'&&++productUploads===1)return reply({message:'Synthetic upload temporarily unavailable'},503);return reply({ok:true,file:{id:'supplier-file-'+(body.kind==='purchase-order'?'b':'c').repeat(64),name:body.name,type:body.type,size:png.length}});}
   if(pathname==='/api/supplier/recognize'){recognitionStarted=true;await new Promise(resolve=>releaseRecognition=resolve);return reply({message:'Synthetic recognizer unavailable'},503);}
   if(pathname==='/api/supplier/intake'){
    if(request.method==='GET')return reply({submissions:[{receiptId,status:receiptStatus,message:receiptMessage}]});
    posts.push({key:request.headers['idempotency-key'],body});
    if(posts.length===1)return reply({message:'Synthetic receipt temporarily unavailable'},503);
    return reply({ok:true,receipt:{receiptId,status:receiptStatus,createdAt:'2026-10-27T00:00:00Z',submissions:body.items}});
   }
   throw Error('Unexpected API '+pathname);
  }
  const relative=pathname==='/supplier'?'supplier-web/intake.html':'public'+pathname;
  assert(relative.startsWith('supplier-web/')||relative.startsWith('public/supplier-portal/'));
  response.setHeader('Content-Type',pathname.endsWith('.js')||pathname.endsWith('.mjs')?'text/javascript':pathname.endsWith('.css')?'text/css':pathname.endsWith('.png')?'image/png':pathname.endsWith('.svg')?'image/svg+xml':'text/html');
  response.end(await readFile(path.join(root,relative)));
 }catch(error){errors.push(error.message);response.statusCode=500;response.end('Synthetic fixture rejected request');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
let browser,page;
try{
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 page=await browser.newPage();page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>{if(!route.request().url().startsWith(base+'/')){external.push(route.request().url());return route.abort('blockedbyclient');}return route.continue();});
 await page.goto(base+'/supplier');await page.locator('#account-label').filter({hasText:'合成供应商'}).waitFor();
 await page.locator('[name=beerName]').fill('保留的合成酒名');await page.locator('[name=brewery]').fill('合成酒厂');
 await page.locator('#order-input').setInputFiles(file);await page.getByRole('button',{name:'识别订购明细',exact:true}).waitFor();
 await page.getByRole('button',{name:'识别订购明细',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#order-input').disabled);
 assert(recognitionStarted);
 for(const selector of ['#image-input','#order-input','#add-beer','#next-step','[name=beerName]','.step'])assert(await page.locator(selector).first().isDisabled(),selector+' must be visibly locked during recognition');
 releaseRecognition();await page.getByRole('alert').filter({hasText:'Synthetic recognizer unavailable'}).waitFor();
 assert.equal(await page.locator('[name=beerName]').inputValue(),'保留的合成酒名');
 for(const selector of ['#image-input','#order-input','#add-beer','#next-step','[name=beerName]','.step'])assert(await page.locator(selector).first().isEnabled(),selector+' must recover after recognition failure');
 await page.locator('[data-step="2"]').click();await page.locator('#image-input').setInputFiles(file);await page.getByRole('alert').filter({hasText:'Synthetic upload temporarily unavailable'}).waitFor();
 await page.waitForFunction(()=>!document.querySelector('#image-input').disabled);
 assert(await page.locator('#image-input').isEnabled());assert.equal(await page.locator('.attachment-item').count(),1);
 await page.getByRole('button',{name:'重试上传',exact:true}).click();await page.locator('.attachment-details').filter({hasText:'已上传'}).waitFor();
 assert.equal(await page.locator('#image-input').inputValue(),'');
 // The same file can be chosen again; deduplication must not create another attachment.
 const reuploaded=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/supplier/uploads'&&response.request().postDataJSON().kind==='product-image');
 await page.locator('#image-input').setInputFiles(file);await reuploaded;await page.waitForFunction(()=>document.querySelectorAll('.attachment-item').length===1&&document.querySelector('#image-input').value===''&&!document.querySelector('#image-input').disabled);
 await page.locator('#material-consent').check();await page.locator('[data-step="1"]').click();await page.locator('[name=contactName]').fill('合成联系人');await page.locator('[name=contactPhone]').fill('13800000000');
 await page.locator('[data-step="3"]').click();await page.locator('#submission-consent').check();await page.getByRole('button',{name:'确认提交资料',exact:false}).click();
 await page.locator('#pending-submission').waitFor({state:'visible'});await page.getByRole('alert').filter({hasText:'Synthetic receipt temporarily unavailable'}).waitFor();
 assert.equal(posts.length,1);assert(await page.locator('#intake-form').evaluate(element=>element.inert));
 await page.getByRole('button',{name:'重试并核对原提交',exact:true}).click();await page.locator('#success-panel').waitFor({state:'visible'});assert.equal(posts.length,2);assert.deepEqual(posts[0],posts[1]);
 receiptStatus='accepted';receiptMessage='合成审核已通过';await page.reload();await page.getByText('门店已接受本次资料。',{exact:true}).waitFor();await page.getByText(receiptMessage,{exact:true}).waitFor();
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(uploads.length,4);
 console.log('PASS supplier portal buttons: recognition locks and recovers controls without losing the draft; failed upload retries and same-file selections deduplicate; uncertain submit retries the original key/body; accepted review returns after reload. No real database or provider requests.');
}catch(error){console.error(JSON.stringify({errors,external,visibleText:await page?.locator('body').innerText().catch(()=>'<unavailable>')}));throw error;}
finally{releaseRecognition?.();await browser?.close();await new Promise(resolve=>server.close(resolve));}
