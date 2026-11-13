import assert from 'node:assert/strict';
import templatesData from '../lib/poster-templates.json';
import {briefFromBeer,usableTastes,makeCopyRequest,localCopyProvider,validateCopyResponse,validBrief,mergePosterCopy} from '../lib/poster-copy';
import {copyConstraint,COPY_KEYS,fitPosterText,copyTextProblem} from '../lib/poster-layout';
import type {PosterBeer} from '../lib/poster-beers';
import type {PosterTemplate} from '../lib/poster-renderer';
const templates=templatesData as PosterTemplate[];
const beer:PosterBeer={id:'one',name:'日常',brewery:'',style:'皮尔森',origin:'',abv:'',english:'',description:'草本香气与柑橘香，清爽收口。',rating:'',artwork:'',tags:[],status:'网页研究'};
const brief=briefFromBeer(beer),before=JSON.stringify(beer);
assert(validBrief(brief));assert.equal(brief.tastes[0].text,'柑橘');assert.equal(brief.tastes[0].source,'saved-description');assert(brief.tastes[0].reference?.includes('柑橘'));
assert.equal(briefFromBeer({...beer,description:'可能有草本香；柑橘口味待核对。没有咖啡香。'}).tastes.length,0);
assert.equal(usableTastes({...brief,tastes:[{text:'果酸',source:'search',status:'pending'},{text:'芒果',source:'search',status:'conflict'},{text:'草本',source:'search',status:'confirmed',reference:'https://source.example'}]}).map(t=>t.text).join(','),'草本');
assert(!validBrief({...brief,tastes:[{text:'ABCDEF',source:'manual',status:'confirmed'}]}));
assert(!validBrief({...brief,tastes:[{text:'咖啡',source:'prompt',status:'confirmed'}]}));
assert.deepEqual(briefFromBeer({...beer,description:'酸爽收口，干净风味。'}).tastes.map(t=>t.text),['酸爽','干净']);
assert.deepEqual(briefFromBeer({...beer,description:'',menuDescription:'麦香和咖啡气息。'}).tastes.map(t=>t.text),['麦香','咖啡']);
async function run(){
 for(const template of templates){
  const request=makeCopyRequest(brief,template),response=await localCopyProvider(request,new AbortController().signal);
  validateCopyResponse(response,request,template.fields);assert(response.candidates.length>=1);
  for(const candidate of response.candidates){
   assert(!candidate.copy.headline.includes(beer.description));assert(candidate.basis.some(t=>t.includes('皮尔森')));
   for(const key of COPY_KEYS){const field=template.fields.find(f=>f.key===key)!,c=copyConstraint(field),layout=fitPosterText(field,candidate.copy[key],1,(text,size)=>Array.from(text).length*size);
    assert.equal(copyTextProblem(field,candidate.copy[key]),'');assert(layout.fits,`${template.id}:${key}`);assert(layout.size>=c.minFont);
    const enlarged=fitPosterText(field,candidate.copy[key],1.5,(text,size)=>Array.from(text).length*size);assert(enlarged.fits);assert(enlarged.size>=c.minFont);
   }
  }
  assert.throws(()=>validateCopyResponse(null,request,template.fields),/格式错误/);
  assert.throws(()=>validateCopyResponse({...response,requestKey:'old beer'},request,template.fields),/已变化/);
  const invalid=structuredClone(response);invalid.candidates[0].copy.headline='长'.repeat(100);assert.throws(()=>validateCopyResponse(invalid,request,template.fields),/最多/);
  const headline=template.fields.find(f=>f.key==='headline')!,measure=(value:string,size:number)=>Array.from(value).length*size;
  assert.equal(copyConstraint(headline).maxLines,1);
  for(const separator of ['\n','\r','\r\n','\u2028','\u2029']){
   const text=`金色气泡${separator}轻轻冒头`,layout=fitPosterText(headline,text,1,measure);
   assert(layout.fits,`${template.id}: two-line headline fits`);assert.deepEqual(layout.lines,['金色气泡','轻轻冒头']);assert.match(copyTextProblem(headline,text),/最多1行/);
   const fixed=fitPosterText({...headline,typography:{...headline.typography!,fontSize:700}},text,1,measure,true,true);assert(fixed.fits);assert.equal(fixed.lines.length,2);assert(fixed.size<700,'Explicit headline size remains an upper bound');
  }
  const tagline=template.fields.find(f=>f.key==='tagline')!,text='来一口\r\n试试',layout=fitPosterText(tagline,text,1,measure);
  assert.equal(copyConstraint(tagline).maxLines,1);assert(layout.fits);assert.deepEqual(layout.lines,['来一口 试试']);
  for(const separator of ['\n','\r','\r\n','\u2028','\u2029'])assert.match(copyTextProblem(tagline,`聊${separator}聊`),/最多1行/);
  const invalidTagline=structuredClone(response);invalidTagline.candidates[0].copy.tagline='来\n坐';assert.throws(()=>validateCopyResponse(invalidTagline,request,template.fields),/最多1行/);
  const fixed=fitPosterText({...tagline,typography:{...tagline.typography!,fontSize:700}},text,1,measure,true);assert(fixed.fits);assert.equal(fixed.lines.length,1);assert(fixed.size<700);
  for(const field of [headline,tagline]){const small=fitPosterText({...field,typography:{...field.typography!,fontSize:24}},'来聊',1,measure,true);assert.equal(small.size,24,'Small handwritten type is not enlarged to the automatic floor');}

 }
 const english=fitPosterText({key:'english',label:'英文',x:0,y:0,width:600,height:400,font:'PosterLatin',color:'#000000',align:'left'},'低电平 Active Low',1,(text,size)=>text.length*size*.6);assert(english.fits);assert(english.lines.includes('Active'));assert(english.lines.includes('Low'));assert(!english.lines.some(line=>line.endsWith('Act')));
 const f=templates[1].fields.find(f=>f.key==='headline')!,long=fitPosterText(f,'字'.repeat(200),1,(text,size)=>text.length*size);assert(!long.fits);assert.equal(long.size,copyConstraint(f).minFont);
 assert.equal(long.lines.join(''),'字'.repeat(200),'Extreme overflow preserves the complete single line');
 assert.deepEqual(fitPosterText(f,'Active\nLow',1,(text,size)=>text.length*size*.5).lines,['Active','Low']);
 const noEvidence=makeCopyRequest({...brief,tastes:[]},templates[0]);const generic=await localCopyProvider(noEvidence,new AbortController().signal);validateCopyResponse(generic,noEvidence,templates[0].fields);assert.equal(generic.candidates[0].copy.taste,'今日\n新酒');assert(generic.candidates[0].basis[0].includes('依据不足'));
 const manuallyEdited={headline:{text:'自己写的文案',scale:1.2,color:'#123456'},title:{text:'酒名',scale:1,color:'#000000'}};const merged=mergePosterCopy(templates[0],manuallyEdited,generic.candidates[0].copy,['headline']);assert.deepEqual(merged.headline,manuallyEdited.headline);assert.deepEqual(merged.title,manuallyEdited.title);assert.equal(merged.tagline.text,generic.candidates[0].copy.tagline);assert.equal(mergePosterCopy(templates[0],manuallyEdited,generic.candidates[0].copy).headline.text,generic.candidates[0].copy.headline);assert.equal(manuallyEdited.headline.text,'自己写的文案');
 const controller=new AbortController();controller.abort();await assert.rejects(localCopyProvider(makeCopyRequest(brief,templates[0]),controller.signal));
 assert.notEqual(makeCopyRequest(brief,templates[0]).key,makeCopyRequest(brief,templates[1]).key);
 assert.notEqual(makeCopyRequest(brief,templates[0]).key,makeCopyRequest({...brief,beerId:'other'},templates[0]).key);
 assert.equal(JSON.stringify(beer),before);
 console.log('PASS: poster creative-copy separation, attributed taste adapter, uncertain evidence exclusion, provider freshness/abort, generic copy for missing taste and readable layout budgets across all 17 templates.');
}
void run().catch(error=>{console.error(error);process.exitCode=1;});
