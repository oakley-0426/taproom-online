import assert from 'node:assert/strict';
import path from 'node:path';

export async function runImagePreviewCases({page,base,evidence,cases,options}){
 const form=()=>page.getByRole('region',{name:'多酒款订购单',exact:true});
 const preview=()=>page.getByRole('region',{name:'上传图片预览',exact:true});
 const supplier=()=>form().getByRole('combobox',{name:'供应商',exact:true});
 const A='合成预览供应商A',B='合成预览供应商B';
 const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const until=async(check,message,timeout=15000)=>{const end=Date.now()+timeout;while(Date.now()<end){try{if(await check())return;}catch{}await sleep(50);}throw Error(message);};
 const scenario=async(name,work)=>{const start=Date.now();try{await work();cases.push({name,status:'passed',milliseconds:Date.now()-start});console.log('PASS order image UI: '+name);}catch(error){cases.push({name,status:'failed',error:error.message});throw error;}};
 const fixture=(name=A)=>({supplierName:name,rows:[{name:'正常人',brewery:'',liters:'20',count:'2',labelPrice:'1000',purchasePrice:'800'},{name:'聊天记录',brewery:'',liters:'30',count:'1',labelPrice:'1200',purchasePrice:'900'}]});
 let recognition=fixture(),imageGate=null,optionGate=null,optionBody=options,failRecognition=false,recognitionCalls=0;
 const recognitionRoute=async route=>{recognitionCalls++;const captured=recognition,gate=imageGate;imageGate=null;if(gate)await gate;await route.fulfill({status:failRecognition?503:200,contentType:'application/json',body:JSON.stringify(failRecognition?{message:'合成识别暂不可用'}:captured)}).catch(()=>{});};
 const optionsRoute=async route=>{if(optionGate)await optionGate;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(optionBody)}).catch(()=>{});};
 await page.route('**/api/procurement/beer-image',recognitionRoute);
 await page.route('**/api/suppliers?view=order-options',optionsRoute);
 await page.addInitScript(()=>{const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);window.__previewUrls={created:[],revoked:[]};URL.createObjectURL=value=>{const url=create(value);window.__previewUrls.created.push(url);return url;};URL.revokeObjectURL=url=>{window.__previewUrls.revoked.push(url);return revoke(url);};});
 async function cancel(){if(await form().count()){const button=form().getByRole('button',{name:'取消',exact:true});if(await button.count())await button.click();}await until(async()=>await form().count()===0,'Order cancelled');}
 async function open({waitOptions=true,route='/preparation'}={}){
  if(await form().count())await cancel();
  await page.goto(base+route);await page.locator('#preorder-create').click();await form().waitFor();
  if(waitOptions)await until(async()=>await form().getByText('正在读取供应商…',{exact:true}).count()===0,'Options loaded');
 }
 async function pickSupplier(name){await supplier().click();await page.getByRole('option',{name,exact:true}).click();}
 async function upload(name='订购原图A.png',index=0){await form().getByLabel('选择酒标或订购单图片',{exact:true}).nth(index).setInputFiles({name,mimeType:'image/png',buffer:image});}
 async function recognized(){await until(async()=>await form().getByText(/已将图片中的 .* 款酒全部展开为明细/).count()>0,'Recognition finished');}
 async function fit(){assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'No page horizontal overflow');assert.equal(await form().evaluate(el=>el.scrollWidth>el.clientWidth+1),false,'No form horizontal overflow');}
 async function imageLoaded(name){const img=preview().getByRole('img',{name:'上传原图：'+name,exact:true});await img.waitFor();await until(()=>img.evaluate(node=>node.complete&&node.naturalWidth>0),'Original image rendered');return img;}
 await page.goto(base+'/preparation');
 const image=Buffer.from(await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=960;canvas.height=640;const c=canvas.getContext('2d');c.fillStyle='#fffdf7';c.fillRect(0,0,960,640);c.fillStyle='#264134';c.font='bold 42px sans-serif';c.fillText('SYNTHETIC PURCHASE ORDER',50,90);c.font='30px sans-serif';c.fillText('Supplier A',50,165);c.fillText('Beer 1   20 L   x 2   1000',50,250);c.fillText('Beer 2   30 L   x 1   1200',50,330);c.strokeStyle='#b9c6b2';c.strokeRect(25,25,910,590);return canvas.toDataURL('image/png').split(',')[1];}),'base64');
 try{
 await scenario('top original preview, full supplier name normalization, zoom and review on desktop and mobile',async()=>{
  recognition=fixture(' 合 成 预 览 供 应 商 Ａ ');await open();await form().getByRole('button',{name:/保存并发起付款审批/}).click();await form().getByRole('alert').waitFor();assert.equal(new URL(page.url()).pathname,'/preparation','Unsaved payment action stays in creation until validation passes');await upload();await recognized();await imageLoaded('订购原图A.png');
  await until(async()=>(await supplier().innerText()).includes(A),'Supplier auto-selected');
  assert.equal(await form().locator('.lifecycle-builder-lines > article').count(),2);
  assert(await preview().evaluate(node=>!!(node.compareDocumentPosition(document.querySelector('.preorder-header-fields'))&Node.DOCUMENT_POSITION_FOLLOWING)),'Preview appears before supplier fields');
  for(const [width,height] of [[1440,1000],[390,844],[320,700]]){
   await page.setViewportSize({width,height});await fit();const trigger=preview().getByRole('button',{name:'放大查看上传图片：订购原图A.png',exact:true});await trigger.click();await page.getByRole('dialog').waitFor();await page.getByRole('button',{name:'原始尺寸',exact:true}).click();await page.getByRole('button',{name:'适应窗口',exact:true}).click();await page.getByRole('button',{name:'关闭图片预览',exact:true}).click();await until(()=>trigger.evaluate(node=>document.activeElement===node),'Zoom returns focus');await page.screenshot({path:path.join(evidence,'preview-'+width+'.png'),fullPage:true});
  }
  await page.setViewportSize({width:1440,height:1000});await form().getByLabel('共同预计到货时间',{exact:true}).fill('2027-02-15');await form().getByRole('button',{name:'逐款核对后继续',exact:true}).click();await form().getByRole('heading',{name:'核对整张订购单',exact:true}).waitFor();await imageLoaded('订购原图A.png');await preview().getByRole('button',{name:'放大查看上传图片：订购原图A.png',exact:true}).click();await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});await form().getByRole('button',{name:'返回修改',exact:true}).click();await imageLoaded('订购原图A.png');
 });
 await scenario('replacement and cancellation revoke originals; manual supplier is retained',async()=>{
  await pickSupplier(B);const firstUrl=await preview().getByRole('img').first().getAttribute('src');recognition=fixture(A);await upload('替换原图B.png');await recognized();await imageLoaded('替换原图B.png');assert.equal(await preview().getByRole('img').count(),1);assert((await supplier().innerText()).includes(B));await until(()=>page.evaluate(url=>window.__previewUrls.revoked.includes(url),firstUrl),'Replaced image object URL released');
  const currentUrl=await preview().getByRole('img').first().getAttribute('src');await cancel();await until(()=>page.evaluate(url=>window.__previewUrls.revoked.includes(url),currentUrl),'Cancelled image object URL released');assert.equal(await preview().count(),0);
 });
 await scenario('recognized child shares its source through edits, source-row deletion and preview-only restoration',async()=>{
  recognition=fixture(A);recognition.rows[1].purchasePrice='';await open();await upload('共享来源原图.png');await recognized();await imageLoaded('共享来源原图.png');await until(async()=>(await supplier().innerText()).includes(A),'Shared source supplier selected');
  const rows=()=>form().locator('.lifecycle-builder-lines > article');
  assert.equal(await rows().count(),2);assert.equal(await rows().nth(0).getByLabel('选择酒标或订购单图片',{exact:true}).count(),1);assert.equal(await rows().nth(1).getByLabel('选择酒标或订购单图片',{exact:true}).count(),0);await rows().nth(1).locator('.preorder-shared-image').waitFor();
  assert.equal(await form().getByLabel('明细 1 实付金额',{exact:true}).inputValue(),'800');
  assert.equal(await form().getByLabel('明细 2 实付金额',{exact:true}).inputValue(),'1200');
  await form().getByLabel('明细 2 容量',{exact:true}).fill('35');await form().getByLabel('明细 2 桶数',{exact:true}).fill('7');await form().getByLabel('明细 2 实付金额',{exact:true}).fill('890');
  assert.equal(await form().getByLabel('明细 1 容量',{exact:true}).inputValue(),'20');assert.equal(await form().getByLabel('明细 1 桶数',{exact:true}).inputValue(),'2');await form().getByLabel('明细 1 桶数',{exact:true}).fill('4');assert.equal(await form().getByLabel('明细 2 桶数',{exact:true}).inputValue(),'7');assert.equal(await rows().nth(1).getByLabel('选择酒标或订购单图片',{exact:true}).count(),0,'Editing must not expose a duplicate uploader');
  const sourceUrl=await preview().getByRole('img').getAttribute('src');await form().getByRole('button',{name:'移除明细 1',exact:true}).click();assert.equal(await rows().count(),1);await imageLoaded('共享来源原图.png');assert.equal(await preview().getByRole('img').getAttribute('src'),sourceUrl);assert.equal(await form().getByLabel('明细 1 桶数',{exact:true}).inputValue(),'7');assert.equal(await form().getByLabel('明细 1 容量',{exact:true}).inputValue(),'35');assert.equal(await form().getByLabel('选择酒标或订购单图片',{exact:true}).count(),0);assert((await supplier().innerText()).includes(A));assert.match(await rows().nth(0).locator('.preorder-shared-image').innerText(),/共用本组/);
  await page.setViewportSize({width:390,height:844});await fit();await page.screenshot({path:path.join(evidence,'shared-source-mobile.png'),fullPage:true});await page.setViewportSize({width:1440,height:1000});
  const callsBeforeRestore=recognitionCalls;await page.reload();await form().waitFor();await until(async()=>(await supplier().innerText()).includes(A),'Shared supplier survives refresh');assert.equal(await form().getByLabel('选择酒标或订购单图片',{exact:true}).count(),0);assert.equal(await preview().getByRole('img').count(),0);assert.match(await preview().innerText(),/共享来源原图.png/);
  await preview().getByLabel('重新选择原图：共享来源原图.png',{exact:true}).setInputFiles({name:'恢复共享原图.png',mimeType:'image/png',buffer:image});await imageLoaded('恢复共享原图.png');assert.equal(recognitionCalls,callsBeforeRestore,'Preview-only restore must not invoke recognition');assert.equal(await form().getByLabel('明细 1 桶数',{exact:true}).inputValue(),'7');assert.equal(await form().getByLabel('明细 1 容量',{exact:true}).inputValue(),'35');assert.equal(await form().getByLabel('明细 1 实付金额',{exact:true}).inputValue(),'890');assert((await supplier().innerText()).includes(A));
  await form().getByRole('button',{name:'添加一款明细',exact:true}).click();await form().getByRole('button',{name:'移除明细 1',exact:true}).click();await until(async()=>await preview().getByRole('img').count()===0,'Final shared source released');await until(async()=>(await supplier().innerText()).includes('请选择供应商'),'Final shared supplier released');
 });
 await scenario('legacy draft child-source links migrate without exposing a second recognition control',async()=>{
  recognition=fixture(A);await open();await upload('旧草稿共享原图.png');await recognized();await until(async()=>(await supplier().innerText()).includes(A),'Legacy fixture supplier applied');
  await until(()=>page.evaluate(()=>Object.keys(sessionStorage).some(key=>key.startsWith('taproom.preorder.draft.1.preparation.')&&JSON.parse(sessionStorage.getItem(key)).draft.lines.length===2)),'Image draft persisted');
  await page.evaluate(()=>{const key=Object.keys(sessionStorage).find(key=>key.startsWith('taproom.preorder.draft.1.preparation.'));const stored=JSON.parse(sessionStorage.getItem(key));for(const row of stored.draft.lines)delete row.imageGroupId;stored.draft.lines[1].imageSourceId=stored.draft.lines[0].id;sessionStorage.setItem(key,JSON.stringify(stored));});
  await page.reload();await form().waitFor();await until(async()=>(await supplier().innerText()).includes(A),'Legacy supplier restored');const rows=form().locator('.lifecycle-builder-lines > article');assert.equal(await rows.count(),2);assert.equal(await rows.nth(0).getByLabel('选择酒标或订购单图片',{exact:true}).count(),1);assert.equal(await rows.nth(1).getByLabel('选择酒标或订购单图片',{exact:true}).count(),0);assert.match(await preview().innerText(),/旧草稿共享原图.png/);await form().getByLabel('明细 2 桶数',{exact:true}).fill('6');assert.equal(await rows.nth(1).getByLabel('选择酒标或订购单图片',{exact:true}).count(),0);
 });
 await scenario('supplier list arriving after recognition fills the matching supplier',async()=>{
  let release;optionGate=new Promise(resolve=>release=resolve);recognition=fixture(A);await open({waitOptions:false});await upload('供应商慢加载.png');await recognized();assert((await supplier().innerText()).includes('请选择供应商'));release();optionGate=null;await until(async()=>(await supplier().innerText()).includes(A),'Late supplier options applied');
 });
 await scenario('manual selection made during recognition survives its late response',async()=>{
  await open();let release;imageGate=new Promise(resolve=>release=resolve);recognition=fixture(A);await upload('延迟识别.png');await form().getByText('正在识别酒款…',{exact:true}).waitFor();await pickSupplier(B);release();await recognized();assert((await supplier().innerText()).includes(B));
 });
 await scenario('ambiguous and inactive or unknown suppliers stay unselected without automatic creation',async()=>{
  const optionA=options.suppliers.find(value=>value.name===A);assert(optionA);optionBody={...options,suppliers:[...options.suppliers,{...optionA,_id:'synthetic-duplicate',name:' 合成预览供应商Ａ '} ]};recognition=fixture(A);await open();await upload('同名供应商.png');await recognized();assert((await supplier().innerText()).includes('请选择供应商'));
  optionBody={...options,suppliers:[...options.suppliers,{...optionA,_id:'synthetic-inactive',name:'合成停用供应商',status:'inactive'}]};recognition=fixture('合成停用供应商');await open();await upload('停用供应商.png');await recognized();assert((await supplier().innerText()).includes('请选择供应商'));
  optionBody=options;recognition=fixture('原图未建档供应商');await open();await upload('陌生供应商.png');await recognized();assert((await supplier().innerText()).includes('请选择供应商'));assert.equal(await form().getByLabel('新增供应商名称',{exact:true}).count(),0);
 });
 await scenario('multiple source images remain visible and conflicting suppliers require explicit selection',async()=>{
  recognition=fixture(A);await open();await upload('多图第一张.png');await recognized();await until(async()=>(await supplier().innerText()).includes(A),'First supplier selected');await form().getByRole('button',{name:'添加一款明细',exact:true}).click();recognition={supplierName:B,rows:[fixture().rows[1]]};await upload('多图第二张.png',1);await until(async()=>await preview().getByRole('img').count()===2,'Both source previews shown');await until(async()=>await form().getByText('正在识别酒款…',{exact:true}).count()===0,'Second recognition finished');assert((await supplier().innerText()).includes('请选择供应商'));await form().getByRole('button',{name:'移除明细 3',exact:true}).click();await until(async()=>await preview().getByRole('img').count()===1,'Removed source preview cleared');
 });
 await scenario('replacement failure and removal clear obsolete automatic supplier hints',async()=>{
  recognition=fixture(A);await open();await upload('旧来源供应商A.png');await recognized();await until(async()=>(await supplier().innerText()).includes(A),'Initial auto supplier');
  failRecognition=true;recognition=fixture(B);await upload('新来源识别失败.png');await form().getByRole('alert').filter({hasText:'合成识别暂不可用'}).waitFor();await imageLoaded('新来源识别失败.png');await until(async()=>(await supplier().innerText()).includes('请选择供应商'),'Failed replacement clears old auto supplier');assert.equal(await form().locator('.preorder-supplier-recognition').filter({hasText:'已带入图片中的供应商'}).count(),0);
  failRecognition=false;await form().getByRole('button',{name:'重试识别',exact:true}).click();await recognized();await until(async()=>(await supplier().innerText()).includes(B),'Retry fills current source supplier');await form().getByRole('button',{name:'移除图片',exact:true}).first().click();await until(async()=>(await supplier().innerText()).includes('请选择供应商'),'Removing final source clears auto supplier');assert.equal(await preview().getByRole('img').count(),0);assert.match(await preview().innerText(),/上传后在这里核对原图/);
 });
 await scenario('recognition failure retains the original and retry works; refresh explains unavailable original',async()=>{
  await open();failRecognition=true;recognition=fixture(A);await upload('失败保留.png');await form().getByRole('alert').filter({hasText:'合成识别暂不可用'}).waitFor();await imageLoaded('失败保留.png');failRecognition=false;await form().getByRole('button',{name:'重试识别',exact:true}).click();await recognized();await imageLoaded('失败保留.png');
  await page.reload();await form().waitFor();await until(async()=>await preview().innerText().then(text=>text.includes('失败保留.png')),'Restored draft names source image');assert.equal(await preview().getByRole('img').count(),0);assert.match(await preview().innerText(),/重新|重选/);assert.equal(await form().locator('.lifecycle-builder-lines > article').count(),2);await until(async()=>(await supplier().innerText()).includes(A),'Restored supplier options loaded');
 });
 await scenario('original orders entry shares the same preview and supplier behavior',async()=>{
  recognition=fixture(B);await open({route:'/orders'});await upload('订购入口原图.png');await recognized();await imageLoaded('订购入口原图.png');await until(async()=>(await supplier().innerText()).includes(B),'Original entry supplier selected');await cancel();
 });
 }finally{if(optionGate)optionGate=null;await page.unroute('**/api/procurement/beer-image',recognitionRoute);await page.unroute('**/api/suppliers?view=order-options',optionsRoute);}
}
