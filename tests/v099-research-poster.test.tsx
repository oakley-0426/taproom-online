import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {readFileSync} from 'node:fs';
import {allPosterTemplates} from '../lib/poster-template-versions';
import {makeCopyRequest,briefFromBeer,mergePosterCopy,copyGenerationFields,validCopyLayout,validateCopyResponse,restorePosterCopyDraft} from '../lib/poster-copy';
import {generatePosterCopy} from '../lib/poster-copy-model';
import {posterTextLayout,type PosterEdits} from '../lib/poster-renderer';
import {COPY_KEYS} from '../lib/poster-layout';
import type {PosterBeer} from '../lib/poster-beers';
import CatalogMatchCandidates from '../app/catalog-match-candidates';
import {adoptionChoices,recommendedKeys} from '../lib/catalog-adoption';
import type {CatalogRow} from '../lib/catalog';

const beer:PosterBeer={id:'beer:synthetic',name:'合成酒',english:'Synthetic Beer',brewery:'示例酒厂',style:'皮尔森',origin:'中国',abv:'5',rating:'',description:'清爽麦香，草本气息，干爽收口。',tags:[],artwork:'',status:'已保存'};
const brief=briefFromBeer(beer),copy={headline:'杯沿有风',taste:'草本\n干爽',tagline:'坐会儿再走'};
function context(){const ctx={font:'',letterSpacing:'',measureText:(text:string)=>({width:Array.from(text).length*Number(ctx.font.match(/([\d.]+)px/)?.[1]||64),actualBoundingBoxAscent:50})};return ctx as unknown as CanvasRenderingContext2D;}
for(const template of allPosterTemplates){
 const edits:PosterEdits={headline:{text:'手写内容',scale:1.5,color:'#123456',fontSize:700},taste:{text:'旧词\n旧词',scale:1.5,color:'#222222',fontSize:700},tagline:{text:'旧文案',scale:1,color:'#333333'}};
 const adapted=mergePosterCopy(template,edits,copy),before=JSON.stringify(edits);
 for(const key of COPY_KEYS){assert.equal(adapted[key].fit,'adapt');assert(posterTextLayout(context(),template.fields.find(field=>field.key===key)!,adapted[key]).fits,`${template.id}: generated ${key} must adapt before adoption`);}
 assert.equal(JSON.stringify(edits),before);assert.equal(mergePosterCopy(template,edits,copy,['headline']).headline,edits.headline,'Preserved hand text keeps its own formatting');
 const request=makeCopyRequest(brief,template,edits),changed=makeCopyRequest(brief,template,{...edits,headline:{...edits.headline,width:500}});assert.notEqual(changed.key,request.key,'Changing a copy frame creates a distinct generation request while existing candidates remain reviewable');
 assert.equal(makeCopyRequest(brief,template,{...edits,headline:{...edits.headline,text:'另一段手写内容'}}).key,request.key,'Handwritten text never enters the generation request identity');
 const draft={response:{requestKey:request.key,provider:'synthetic',candidates:[{id:'one',copy,basis:[]}]},manualKeys:{one:['headline']}};
 assert(restorePosterCopyDraft(draft,brief,template,brief.beerId,edits));assert.equal(restorePosterCopyDraft(draft,brief,template,brief.beerId,{...edits,headline:{...edits.headline,width:500}}),draft,'R009 keeps same-source candidates after a frame change for a fresh fit check');
 assert.throws(()=>validateCopyResponse(draft.response,changed,copyGenerationFields(template,changed.layout)),/已变化/,'A fresh provider response still must match its exact geometry-bound request');
}
for(const invalid of [null,[],{title:{width:100}},{headline:{width:0}},{headline:{width:99999}},{headline:{text:'injected'}},{headline:{font:'unregistered'}},{headline:{height:'10'}}])assert(!validCopyLayout(invalid));
const template=allPosterTemplates[0],layout={headline:{width:700,height:260,horizontalScale:1.2},tagline:{width:600}},request=makeCopyRequest(brief,template,layout),oldFetch=globalThis.fetch;
const envKeys=['POSTER_COPY_ENABLED','POSTER_COPY_MODEL','TENCENT_TOKENHUB_API_KEY'] as const,prior=Object.fromEntries(envKeys.map(key=>[key,process.env[key]]));
try{
 process.env.POSTER_COPY_ENABLED='true';process.env.POSTER_COPY_MODEL='hy3';process.env.TENCENT_TOKENHUB_API_KEY='synthetic-no-provider-key';
 const copies=[copy,{...copy,headline:'今天先清脆',tagline:'草本绕杯沿'},{...copy,headline:'聊聊这一口',tagline:'干爽碰个杯'}];let calls=0;
 globalThis.fetch=async(_url,options)=>{calls++;const input=JSON.parse(String(options?.body)),facts=JSON.parse(input.messages[1].content);assert.equal(facts.savedFacts.description,beer.description);assert.deepEqual(facts.constraints,request.constraints);if(calls===1)return Response.json({choices:[{message:{content:JSON.stringify({candidates:copies.map(value=>({copy:{...value,tagline:'超'.repeat(200)}}))})}}]});assert.match(facts.correction,/最多/);return Response.json({choices:[{message:{content:JSON.stringify({candidates:copies.map(value=>({copy:value}))})}}]});};
 const response=await generatePosterCopy(request,template,beer);assert.equal(calls,2,'An unusable model set gets at most one content repair');assert.equal(validateCopyResponse(response,request,copyGenerationFields(template,request.layout)),response);
 calls=0;globalThis.fetch=async()=>{calls++;return Response.json({choices:[{message:{content:JSON.stringify({candidates:copies.map(value=>({copy:{...value,tagline:'超'.repeat(200)}}))})}}]});};
 await assert.rejects(()=>generatePosterCopy(request,template,beer),/最多.*当前海报已保留/);assert.equal(calls,2,'Persistent invalid output is never presented as successful candidates');
 const tooSmall=makeCopyRequest(brief,template,{taste:{width:1,height:1}});calls=0;await assert.rejects(()=>generatePosterCopy(tooSmall,template,beer),/文字框过小/);assert.equal(calls,0,'Impossible geometry is explained before billing a model call');
}finally{globalThis.fetch=oldFetch;for(const key of envKeys){if(prior[key]===undefined)delete process.env[key];else process.env[key]=prior[key];}}
const candidate={key:'candidate:0',chineseName:'合成候选',name:'Synthetic Beer',brewery:'Synthetic Brewery',version:'2026',specification:'20L',evidence:[],sources:[{url:'https://brewery.example/product',label:'酒厂产品页'}],differences:[],decision:'pending' as const,decisionVersion:0};
const references=renderToStaticMarkup(createElement(CatalogMatchCandidates,{candidates:[candidate]}));assert(references.includes('酒厂产品页')&&references.includes('2026')&&references.includes('20L'));for(const removed of ['匹配，保存判定','对照此候选','不匹配','<article'])assert(!references.includes(removed));
const search=readFileSync('app/preparation/beer-info-search.tsx','utf8');assert(!search.includes("decision!=='matched'")&&!search.includes('先在候选卡保存'),'Text and image buttons do not depend on saved version-match judgments');
console.log(`PASS: ${allPosterTemplates.length} templates adapt generated copy, preserve hand text, bind current frames, reject malformed geometry, repair model output once, retain sources and remove saved version-match gates; providers fully stubbed.`);

const imageRow:CatalogRow={id:'pending-images',version:1,values:Array(30).fill(''),review:{testedAt:'synthetic',identity:'ambiguous',warning:'',evidence:[],images:[{field:7,url:'/api/beer-images/11111111-1111-4111-8111-111111111111',sourceUrl:'https://brewery.example/version-pending',label:'历史包装，版本待确认',kind:'product-photo',status:'needs_review',width:1200,height:1200,size:12000,manualConfirmation:true,vision:{status:'reviewed',model:'synthetic',at:'synthetic',identity:'mismatch',kind:'product-packaging',reason:'来源版本存在差异'}}]}};
const manualImage=adoptionChoices(imageRow)[0];assert(manualImage.manualReview);assert.match(manualImage.blocked,/与目标不符/);assert.match(manualImage.blocked,/版本/);assert.deepEqual(recommendedKeys(imageRow),[],'Unknown/version-different images are never automatically selected');assert.equal(imageRow.review!.identity,'ambiguous');assert.equal(imageRow.review!.images![0].vision!.identity,'mismatch','Explicit adoption never forges automatic identity verification');
for(const patch of [{url:'https://brewery.example/unverified.png'},{sourceUrl:'javascript:alert(1)'},{width:0},{size:21000000},{kind:'brewery-logo' as const},{vision:{...imageRow.review!.images![0].vision!,kind:'brewery-logo' as const}}]){const invalidImage=adoptionChoices({...imageRow,review:{...imageRow.review!,images:[{...imageRow.review!.images![0],...patch}]}})[0];assert(invalidImage.blocked);assert.equal(invalidImage.manualReview,false,'File/source/type safety cannot be overridden by version review');}
const batchSource=readFileSync('app/catalog-research-review.tsx','utf8');assert(batchSource.includes('(!choice.blocked||choice.manualReview)&&<label>'),'Batch image view exposes the same explicit manual field confirmation as its server');
console.log('PASS: bulk image adoption uses manual confirmation for unknown/different versions, preserves original mismatch evidence, and still rejects unverified files, unsafe sources and wrong image kinds.');
