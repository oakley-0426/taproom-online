import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';
import {searchBeer} from '../lib/catalog-search';
import {validateEvidence} from '../lib/catalog-research';
const url='/api/catalog/files/'+'a'.repeat(64)+'#chunk-0',snippet='Chapter & Verse is 7.4% ABV. 油桃与蜂蜜酿造的野菌艾尔。',library=[{url,label:'本地资料：酒款目录.csv · 片段 1',snippet}];
const keys=['TENCENT_SEARCHPRO_API_KEY','TENCENTCLOUD_WSA_APIKEY','TENCENT_TOKENHUB_API_KEY','BEER_SEARCH_PROVIDER','HUNYUAN_LOCAL_URL'] as const,saved=Object.fromEntries(keys.map(k=>[k,process.env[k]])),original=globalThis.fetch;
try{
 for(const key of keys)delete process.env[key];
 process.env.TENCENT_SEARCHPRO_API_KEY='test-only';process.env.TENCENT_TOKENHUB_API_KEY='test-model';let internet=0,models=0;
 globalThis.fetch=async(input,options)=>{
  if(String(input).includes('api.wsa.cloud.tencent.com')){internet++;return Response.json({Response:{Pages:[{url:'https://brewery.example/chapter',title:'Chapter & Verse',passage:'Chapter & Verse ABV 7.4%',pics:[]}]}});}
  assert(String(input).includes('tokenhub.tencentmaas.com'));models++;
  const body=JSON.parse(String(options?.body)),payload=JSON.parse(body.messages[1].content);
  assert(payload.sources.some((s:any)=>s.url===url),'Local text must reach both extraction and verification');if(models===1)assert(payload.sources.some((s:any)=>s.url.startsWith('https://')),'Internet sources remain alongside local text');
  return Response.json({choices:[{message:{content:JSON.stringify(models===1?{identity:'matched',name:'Chapter & Verse',brewery:'Test',fields:[{field:1,value:'7.4',url,quote:'7.4% ABV'}]}:{identity:'matched',approvedFields:[1]})}}]});
 };
 const result=await searchBeer({name:'Chapter & Verse'},[],undefined,undefined,Promise.resolve(library));
 assert.equal(models,2);assert.equal(internet,5);assert.equal(result.values[1],'7.4');assert.equal(result.evidence![0].url,url);assert(result.sources.some(s=>s.label.includes('酒款目录.csv')));assert(result.sources.some(s=>s.url.startsWith('https://')));
 assert.equal(validateEvidence([{field:1,value:'7.4',url,quote:'7.4% ABV'}],library,[1])[0].state,'needs_review');
 assert.equal(validateEvidence([{field:1,value:'7.4',url,quote:'Invented'}],library,[1])[0].state,'rejected');
 delete process.env.TENCENT_TOKENHUB_API_KEY;
 const noModel=await searchBeer({name:'Chapter & Verse'},[],undefined,undefined,Promise.resolve(library));assert(noModel.review!.evidence.some(e=>e.url===url));assert(noModel.sources.some(s=>s.url.startsWith('https://')));
 console.log('PASS: simultaneous local/library and internet search, both sources used by extraction/verification, truthful citations and no-model review fallback.');
}finally{globalThis.fetch=original;for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}}
