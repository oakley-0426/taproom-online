import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {currentPosterTemplates} from '../lib/poster-template-versions';
import {makeCopyRequest,briefFromBeer,mergePosterCopy,type PosterCopy} from '../lib/poster-copy';
import {generatePosterCopy} from '../lib/poster-copy-model';
import {posterTextLayout,editFor,type PosterEdits} from '../lib/poster-renderer';
import {effectivePosterField,posterRuns,posterSourceFontSubstitution} from '../lib/poster-typography';
import {posterFontNames} from '../lib/poster-font-loader';
import {PosterEditHistory} from '../lib/poster-edit-history';
import type {PosterBeer} from '../lib/poster-beers';
const ctx={font:'',letterSpacing:'',measureText:(text:string)=>({width:Array.from(text).reduce((n,c)=>n+(/[\u0000-\u024f]/u.test(c)?.55:.85),0)*Number(ctx.font.match(/([\d.]+)px/)?.[1]??64),actualBoundingBoxAscent:50})} as unknown as CanvasRenderingContext2D;
const beers:PosterBeer[]=[
 {id:'synthetic-hops',name:'海岸散步第12版',style:'皮尔森',description:'草本气息，麦香，清爽收口。',tags:[],english:'Coastal Walk 12',brewery:'合成酒厂',origin:'中国',abv:'5',rating:'',artwork:'',status:'合成'},
 {id:'synthetic-stout',name:'夜色散步第12版',style:'世涛',description:'咖啡香，可可气息，醇厚酒体。',tags:[],english:'Night Walk 12',brewery:'合成酒厂',origin:'中国',abv:'8',rating:'',artwork:'',status:'合成'},
 {id:'synthetic-sour',name:'果园散步第12版',style:'水果酸艾尔',description:'果酸明亮，花香，轻盈酒体。',tags:[],english:'Orchard Walk 12',brewery:'合成酒厂',origin:'中国',abv:'4',rating:'',artwork:'',status:'合成'}
];
const sets:PosterCopy[][][]=[
 [[{headline:'草本绕杯沿',taste:'草本\n麦香',tagline:'麦香留一会'},{headline:'麦香先打招呼',taste:'麦香\n清爽',tagline:'清爽碰个杯'},{headline:'把清爽聊开',taste:'清爽\n草本',tagline:'草本轻轻摇'}],[{headline:'麦香落在掌心',taste:'麦香\n草本',tagline:'草本陪一程'},{headline:'清爽接住话头',taste:'清爽\n麦香',tagline:'麦香慢半拍'},{headline:'草本轻敲杯口',taste:'草本\n清爽',tagline:'清爽聊到晚'}]],
 [[{headline:'咖啡藏进夜色',taste:'咖啡\n可可',tagline:'醇厚多留步'},{headline:'可可先入座',taste:'可可\n醇厚',tagline:'咖啡绕杯边'},{headline:'醇厚聊到深处',taste:'醇厚\n咖啡',tagline:'可可留一口'}],[{headline:'可可轻碰夜晚',taste:'可可\n咖啡',tagline:'咖啡陪慢聊'},{headline:'醇厚绕个弯',taste:'醇厚\n可可',tagline:'可可不着急'},{headline:'咖啡接住夜风',taste:'咖啡\n醇厚',tagline:'醇厚坐一会'}]],
 [[{headline:'果酸划个逗号',taste:'果酸\n花香',tagline:'轻盈聊两句'},{headline:'花香轻推杯门',taste:'花香\n轻盈',tagline:'果酸碰一下'},{headline:'轻盈留给闲聊',taste:'轻盈\n果酸',tagline:'花香慢入座'}],[{headline:'花香绕过话题',taste:'花香\n果酸',tagline:'果酸留半拍'},{headline:'轻盈跳过忙碌',taste:'轻盈\n花香',tagline:'花香聊到晚'},{headline:'果酸敲响杯沿',taste:'果酸\n轻盈',tagline:'轻盈慢一步'}]]
];
const oldFetch=globalThis.fetch,keys=['SYSTEM_ASSISTANT_ENABLED','SYSTEM_ASSISTANT_MODEL_SOURCE','SYSTEM_ASSISTANT_MODEL','SYSTEM_ASSISTANT_TOKENHUB_API_KEY','POSTER_COPY_ENABLED','POSTER_COPY_MODEL','TENCENT_TOKENHUB_API_KEY'] as const,env=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
const audit:any[]=[];let calls=0;
try{
 for(const key of keys)delete process.env[key];Object.assign(process.env,{SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'dedicated',SYSTEM_ASSISTANT_MODEL:'deepseek/deepseek-flash',SYSTEM_ASSISTANT_TOKENHUB_API_KEY:'synthetic-no-provider-key'});
 for(const template of currentPosterTemplates){
  const original=JSON.stringify(template),record:any={id:template.id,name:template.name,metrics:'synthetic canvas metrics; visual/browser review separate',fields:template.fields.map(field=>({key:field.key,sourceFont:field.typography?.fontName,sourceFontSize:field.typography?.fontSize,sourceLeading:field.typography?.leading,sourceTracking:field.typography?.tracking,align:field.align,sourceTransform:field.typography?.sourceTransform,box:{x:field.x,y:field.y,width:field.width,height:field.height},replacement:posterSourceFontSubstitution(field)||undefined})),samples:[]};
  for(const text of ['海岸散步\n皮尔森','海岸散步第12版\n水果酸艾尔','Coastal Walk 12 / 海岸\n5% · 20L']){
   const field=template.fields.find(f=>f.key==='title')!,layout=posterTextLayout(ctx,field,{...editFor(field,{}),text});assert(layout.fits,`${template.id}: ${text}`);assert.equal(layout.lines.join('').replace(/\s/g,''),text.replace(/\s/g,''));assert(layout.size<=field.typography!.fontSize);record.samples.push({key:'title',text,size:layout.size,lines:layout.lines,fits:layout.fits});
  }
  for(let b=0;b<beers.length;b++){
   let previous:PosterCopy[]=[];let edits:PosterEdits={headline:{text:'手写主题',scale:1,color:'#123456',offsetX:12,offsetY:-4,width:template.fields.find(f=>f.key==='headline')!.width}};
   for(let round=0;round<2;round++){
    const request=makeCopyRequest(briefFromBeer(beers[b]),template,edits);globalThis.fetch=async(_url,options)=>{calls++;const body=JSON.parse(String(options?.body));assert.equal(body.model,'deepseek/deepseek-flash');assert(!body.response_format);const payload=JSON.parse(body.messages[1].content);assert.deepEqual(payload.avoidPrevious,previous);assert.equal(payload.constraints.find((c:any)=>c.key==='headline').maxLines,1);return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({candidates:sets[b][round].map(copy=>({copy}))})}}]});};
    const response=await generatePosterCopy(request,template,beers[b],previous);
    for(const candidate of response.candidates){edits=mergePosterCopy(template,edits,candidate.copy);for(const key of ['headline','tagline'] as const){const layout=posterTextLayout(ctx,template.fields.find(f=>f.key===key)!,edits[key]);assert(layout.fits,`${template.id}/${b}/${round}/${key}`);assert.equal(layout.lines.length,1);assert.equal(layout.lines[0],candidate.copy[key]);}assert.equal(edits.headline.offsetX,12);assert.equal(edits.headline.color,'#123456');}
    previous=response.candidates.map(candidate=>candidate.copy);
   }
  }
  assert.equal(JSON.stringify(template),original);audit.push(record);
 }
 const field=currentPosterTemplates.find(t=>t.sourceTemplateId==='7')!.fields.find(f=>f.key==='tagline')!,edit={text:'花香慢慢聊',scale:1,color:field.color},effective=effectivePosterField(field,edit);
 assert.equal(field.typography!.fontName,'MFJiaHei_Noncommercial-Regular');assert.equal(effective.font,'PosterLiHei');assert(posterRuns(effective,edit.text,70,edit).every(run=>run.fontName==='MFLiHei_Noncommercial-Regular'));
 assert(posterFontNames({...currentPosterTemplates[7],fields:[field]},{tagline:edit},'/label.png').includes('PosterLiHei'));
 const manuallySelected={...edit,font:'PosterHeavy'};assert(posterRuns(effectivePosterField(field,manuallySelected),edit.text,70,manuallySelected).every(run=>run.font==='PosterHeavy'));
 const sourceBytes=readFileSync('docs/assets/poster-ui-feedback-20261106/MFLiHei_Noncommercial-Regular.otf'),runtimeBytes=readFileSync('public/posters/fonts/lihei.otf');assert.deepEqual(runtimeBytes,sourceBytes);assert.equal(createHash('sha256').update(runtimeBytes).digest('hex'),'6f0991b6bc5c020576f7a85dc0e509e1fcde19dbbae0e517339ea25920e92cbf');
 const history=new PosterEditHistory<PosterEdits>();history.reset({});const first=mergePosterCopy(currentPosterTemplates[0],{},sets[0][0][0]),second=mergePosterCopy(currentPosterTemplates[0],first,sets[0][1][2]);history.record(first,'first',1000);history.record(second,'second',3000);assert.deepEqual(history.undo(),first);assert.deepEqual(history.redo(),second);
 if(process.env.POSTER_AUDIT_OUTPUT){mkdirSync(dirname(process.env.POSTER_AUDIT_OUTPUT),{recursive:true});writeFileSync(process.env.POSTER_AUDIT_OUTPUT,JSON.stringify({templates:audit,calls,providerCalls:0,fontReplacement:'template 7 and 7-cup-price-v1 tagline only; source metadata retained'},null,2)+'\n');}
 console.log(`PASS: ${audit.length} templates / 3 beer styles / two rounds / all three candidates, single-line rendering, complete long/mixed names, non-copy edits, undo/redo, approved original font bytes and explicit replacement; ${calls} stub calls, zero provider calls.`);
}finally{globalThis.fetch=oldFetch;for(const key of keys){if(env[key]===undefined)delete process.env[key];else process.env[key]=env[key];}}
