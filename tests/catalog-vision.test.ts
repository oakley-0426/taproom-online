import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {inspectMediaCandidates,normalizeImageVision} from '../lib/catalog-vision';
import {imageVisionBlocked} from '../lib/catalog-vision-types';
import type {MediaCandidate} from '../lib/catalog-media';
const model='hy-vision-2.0-instruct',raw={kind:'flat-label',identity:'matched',name:'Electric Limbs',brewery:'Beachwood Brewing',abv:'6.7',year:'2024',text:'Electric Limbs 6.7% ABV',reason:'平面产品酒标'};
assert.equal(normalizeImageVision(raw,'Electric Limbs','Beachwood',model).identity,'matched');
assert.equal(normalizeImageVision({...raw,name:'Limbs',identity:'mismatch'},'Electric Limbs','Beachwood',model).identity,'uncertain');
assert.equal(normalizeImageVision({...raw,name:'Other Beer',identity:'mismatch'},'Electric Limbs','Beachwood',model).identity,'mismatch');
assert.equal(normalizeImageVision({...raw,name:''},'Electric Limbs','Beachwood',model).identity,'uncertain');
assert.equal(normalizeImageVision({...raw,brewery:'Other'},'Electric Limbs','Beachwood',model).identity,'uncertain');
assert.equal(normalizeImageVision({...raw,abv:'101',year:'2024 vintage'},'Electric Limbs','Beachwood',model).abv,'');
assert.throws(()=>normalizeImageVision({...raw,kind:'invented'},'Electric Limbs','Beachwood',model));
assert.match(imageVisionBlocked(normalizeImageVision({...raw,name:'Other Beer',identity:'mismatch'},'Electric Limbs','Beachwood',model)),/不符/);
assert.match(imageVisionBlocked(normalizeImageVision({...raw,kind:'brewery-logo'},'Electric Limbs','Beachwood',model)),/酒厂标志/);
const originalFetch=globalThis.fetch,originalEnv={...process.env};
const candidate:MediaCandidate={field:6,kind:'product-art',url:'https://halfwaycrooks.beer/label.png',sourceUrl:'https://halfwaycrooks.beer/beer/test/',label:'Test label',status:'needs_review'};
const bytes=await sharp({create:{width:30,height:40,channels:3,background:'white'}}).png().toBuffer();
try{
 process.env.TENCENT_TOKENHUB_API_KEY='test-only';process.env.BEER_IMAGE_VISION_ENABLED='false';
 globalThis.fetch=async()=>{throw Error('disabled must not call');};
 assert.deepEqual(await inspectMediaCandidates([candidate],'Electric Limbs','Beachwood'),[candidate]);
 process.env.BEER_IMAGE_VISION_ENABLED='true';let calls=0,downloads=0;
 globalThis.fetch=async(url,options)=>{
  if(String(url).includes('/chat/completions')){calls++;const body=JSON.parse(String(options?.body));assert.equal(body.model,model);assert.equal(body.web_search_options,undefined);assert.match(body.messages[0].content[0].image_url.url,/^data:image\/jpeg;base64,/);assert.equal(body.messages[0].content[1].type,'text');return Response.json({choices:[{message:{content:JSON.stringify({...raw,kind:'product-packaging'})}}],usage:{prompt_tokens:20,completion_tokens:30,total_tokens:50}});}
  downloads++;return new Response(bytes,{headers:{'content-type':'image/png'}});
 };
 const results=await inspectMediaCandidates(Array.from({length:8},(_,i)=>({...candidate,url:candidate.url+'?'+i})),'Electric Limbs','Beachwood');
 assert.equal(calls,6);assert.equal(downloads,6);assert.equal(results[0].field,7);assert.equal(results[0].kind,'product-photo');assert.equal(results[0].width,30);assert.equal(results[0].vision?.usage?.total_tokens,50);assert.equal(results[7].vision?.status,'skipped');
 calls=0;globalThis.fetch=async(url)=>String(url).includes('/chat/completions')?(calls++,Response.json({error:{code:'403002',message:'secret-token private-ip'}},{status:403})):new Response(bytes,{headers:{'content-type':'image/png'}});
 const failed=await inspectMediaCandidates([candidate],'Electric Limbs','Beachwood');assert.equal(calls,1);assert.equal(failed[0].vision?.status,'failed');assert.match(failed[0].vision!.reason,/未获准访问/);assert.doesNotMatch(failed[0].vision!.reason,/secret-token|private-ip/);assert.equal(failed[0].url,candidate.url);
 calls=0;globalThis.fetch=async()=>{calls++;throw Error('must not fetch');};
 const unsupported=await inspectMediaCandidates([{...candidate,url:'https://127.0.0.1/private'}],'Electric Limbs','Beachwood');assert.equal(calls,0);assert.equal(unsupported[0].vision?.status,'failed');
 const controller=new AbortController();controller.abort();await assert.rejects(()=>inspectMediaCandidates([candidate],'Electric Limbs','Beachwood',controller.signal),{name:'AbortError'});
}finally{globalThis.fetch=originalFetch;process.env=originalEnv;}
console.log('PASS: vision opt-in, classification, literal identity, bounded paid calls, verified bytes, usage, no retry, error redaction and cancellation.');
