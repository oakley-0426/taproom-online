// Real supplier UI bundle; isolated HTTP facts and local browser drafts only.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import sharp from 'sharp';
import {parsePurchaseDocumentDraft} from '../lib/purchase-document.ts';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),root=path.resolve(import.meta.dirname,'..');
const scope='d'.repeat(64),fileId='supplier-file-'+'e'.repeat(64),errors=[],external=[],writes=[];
const image=await sharp({create:{width:100,height:100,channels:3,background:'#d8b364'}}).png().toBuffer();
const row=(id,name,change={})=>({id,name,brewery:'合成酒厂',milliliters:'20000',count:'2',purchasePrice:'680',priceBasis:'per-keg',packaging:'keg',...change});
const rawDocument={classification:'line-items',documentType:'item-table',supplierName:'合成供应商',orderNumber:'SYNTHETIC-FIELDS',hasUnallocatedDiscount:false,rows:[
 row('document-row-1','合成酒厂 / 海岸12（2024）（桶）20L',{productVersion:'2024 A',packageSpec:'钢桶',packaging:'unknown'}),
 row('document-row-2','合成酒厂 / 海岸12（2024）（桶）20L',{productVersion:'2024 B',packageSpec:'一次性桶',count:'3',purchasePrice:'700'}),
 row('document-row-3','冲突候选（桶）20L',{milliliters:'30000',count:'',purchasePrice:'',priceBasis:'unknown',brewery:''}),
 row('document-row-4','缺数量候选（桶）20 l',{milliliters:'',count:'',purchasePrice:'1700',priceBasis:'line-total',brewery:''}),
 row('document-row-5','Route 20L Anniversary',{milliliters:'',count:'',packaging:'unknown',purchasePrice:'950',priceBasis:'per-keg',brewery:''}),
]};
const firstParse=parsePurchaseDocumentDraft({...rawDocument,rows:rawDocument.rows.map(({id,...row})=>row)},{resolveExplicitPackaging:true}),document=parsePurchaseDocumentDraft({...firstParse,rows:firstParse.rows.map(({id,...row})=>row)});
let recognitionCalls=0;
const server=createServer(async(req,res)=>{try{
 const pathname=new URL(req.url,'http://localhost').pathname,json=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
 if(pathname.startsWith('/api/')){
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=chunks.length?JSON.parse(Buffer.concat(chunks)):null;
  if(pathname==='/api/supplier/auth')return json({authenticated:true,supplier:{scopeId:scope,name:'合成供应商',role:'admin',mustChangePassword:false}});
  if(pathname==='/api/supplier/media')return json({avatar:null,logo:null});
  if(pathname==='/api/supplier/intake'&&req.method==='GET')return json({submissions:[],notifications:[]});
  if(pathname==='/api/supplier/uploads'){writes.push('image-source');assert.equal(body.kind,'purchase-order');return json({file:{id:fileId,name:body.name,type:body.type,size:image.length}});}
  if(pathname==='/api/supplier/recognize'){recognitionCalls++;assert.deepEqual(body,{fileId});return json({recognition:{purchaseDocument:document,text:'原始识别证据保留供核对'}});}
  throw Error('Unexpected synthetic API '+req.method+' '+pathname);
 }
 if(pathname==='/supplier-portal/feedback-widget.js'){res.setHeader('Content-Type','text/javascript');return res.end('// Feedback outside this isolated UI test.');}
 const filename=path.resolve(root,pathname==='/supplier'?'supplier-web/intake.html':'public'+pathname);assert(filename.startsWith(root+path.sep));
 res.setHeader('Content-Type',/\.(js|mjs)$/.test(pathname)?'text/javascript':pathname.endsWith('.css')?'text/css':pathname.endsWith('.png')?'image/png':pathname.endsWith('.svg')?'image/svg+xml':'text/html');res.end(await readFile(filename));
}catch(e){errors.push(e.message);res.statusCode=500;res.end('Synthetic fixture rejected request');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port,evidence=process.env.SUPPLIER_FIELD_MAPPING_EVIDENCE_DIR||'/private/tmp/supplier-order-field-mapping-ui';await mkdir(evidence,{recursive:true});
let browser,page;
async function draft(){return page.evaluate(async scope=>{const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('naughty-monkey-supplier-'+scope,1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});try{return await new Promise((resolve,reject)=>{const request=db.transaction('preview').objectStore('preview').get('active-draft');request.onsuccess=()=>resolve({beers:request.result.beers.map(beer=>beer.fields),order:request.result.orderDocuments[0],number:request.result.documentNumber});request.onerror=()=>reject(request.error);});}finally{db.close();}},scope);}
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>{if(!route.request().url().startsWith(base+'/')){external.push(route.request().url());return route.abort('blockedbyclient');}return route.continue();});
 await page.goto(base+'/supplier');await page.locator('#new-order-entry:not(:disabled)').click();
 await page.locator('#order-input').setInputFiles({name:'synthetic-order.png',mimeType:'image/png',buffer:image});await page.getByRole('button',{name:'识别订购明细',exact:true}).click();
 const cards=page.locator('.order-candidate');await cards.nth(4).waitFor();assert.equal(await cards.count(),5);
 for(const index of [0,1]){assert.equal(await cards.nth(index).getByLabel('酒款名称',{exact:true}).inputValue(),'海岸12（2024）');assert.equal(await cards.nth(index).getByLabel('容量 L / 桶',{exact:true}).inputValue(),'20');assert.equal(await cards.nth(index).getByLabel('酒厂 / 品牌',{exact:true}).inputValue(),'合成酒厂');}
 assert.equal(await cards.nth(0).getByLabel('报价 元 / 桶',{exact:true}).inputValue(),'680','the real first and second parser passes retain an explicit per-keg quotation');
 assert.equal(await cards.nth(0).getByLabel('产品版本 / 年份',{exact:true}).inputValue(),'2024 A');assert.equal(await cards.nth(1).getByLabel('产品版本 / 年份',{exact:true}).inputValue(),'2024 B');assert.equal(await cards.nth(1).getByLabel('包装 / 订货规格',{exact:true}).inputValue(),'一次性桶');
 assert.equal(await cards.nth(2).getByLabel('容量 L / 桶',{exact:true}).inputValue(),'');assert.equal(await cards.nth(2).getByLabel('订购桶数',{exact:true}).inputValue(),'');assert.match(await cards.nth(2).innerText(),/容量信息矛盾.*独立容量列为 30 L/s);assert.match(await cards.nth(2).innerText(),/不会默认一桶/);
 assert.equal(await cards.nth(3).getByLabel('容量 L / 桶',{exact:true}).inputValue(),'20');assert.equal(await cards.nth(3).getByLabel('订购桶数',{exact:true}).inputValue(),'');assert.equal(await cards.nth(3).getByLabel('报价 元 / 桶',{exact:true}).inputValue(),'');assert.match(await cards.nth(3).innerText(),/行合计或总价/);
 assert.equal(await cards.nth(4).getByLabel('酒款名称',{exact:true}).inputValue(),'Route 20L Anniversary');assert.equal(await cards.nth(4).getByLabel('容量 L / 桶',{exact:true}).inputValue(),'');assert.equal(await cards.nth(4).getByLabel('报价 元 / 桶',{exact:true}).inputValue(),'');assert.match(await cards.nth(4).innerText(),/已保留原酒名/);assert(!await cards.nth(4).locator('.order-candidate-select input').isChecked());await cards.nth(4).locator('.order-candidate-select input').check();
 await page.screenshot({path:path.join(evidence,'desktop-candidates.png'),fullPage:true});await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:path.join(evidence,'narrow-candidates.png'),fullPage:true});
 await cards.nth(0).getByLabel('酒款名称',{exact:true}).focus();await page.keyboard.press('Tab');assert(await cards.nth(0).getByLabel('酒厂 / 品牌',{exact:true}).evaluate(input=>input===document.activeElement));
 await page.getByRole('button',{name:'采用选中的待核对明细 ↗',exact:true}).click();await page.getByText(/保存成功：本次资料已采用/).waitFor();
 let saved=await draft();assert.equal(saved.beers.length,5,'Different versions/specifications must all be adopted');assert.equal(saved.number,'SYNTHETIC-FIELDS');
 const fields=beer=>[beer.beerName,beer.brewery,beer.productVersion,beer.packageSpec,beer.liters,beer.orderedCount,beer.quotedPrice];
 const expected=[['海岸12（2024）','合成酒厂','2024 A','钢桶','20','2','680'],['海岸12（2024）','合成酒厂','2024 B','一次性桶','20','3','700'],['冲突候选','','','桶','','',''],['缺数量候选','','','桶','20','',''],['Route 20L Anniversary','','','','','','']];
 assert.deepEqual(saved.beers.map(fields),expected);assert(saved.beers[2].notes.includes('独立容量列为 30 L'));assert.equal(saved.order.recognition.purchaseDocument.rows[0].name,document.rows[0].name);assert.equal(saved.order.reviewRows[0].sourceId,'document-row-1');
 await page.reload();await page.locator('#portal-navigation[aria-busy=false]').waitFor({state:'attached'});saved=await draft();assert.deepEqual(saved.beers.map(fields),expected);assert.equal(await page.locator('#beer-list .beer-select').count(),5);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:path.join(evidence,'narrow-restored-draft.png'),fullPage:true});
 assert.equal(recognitionCalls,1);assert.deepEqual(writes,['image-source']);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS supplier order field mapping UI: real supplier bundle, independent candidate fields, preserved versions/names, ambiguous capacities and quantities, total-price protection, 5 adopted draft rows including preserved formal name and double-parser explicit price, keyboard, desktop/390px and reload recovery. Synthetic HTTP only; no order, stock, payment or provider writes. Evidence: '+evidence);
}catch(error){await page?.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});console.error({errors,external,text:await page?.locator('body').innerText().catch(()=>'<unavailable>')});throw error;}
finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
