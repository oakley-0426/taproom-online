import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';
import {assessedProductIdentity,researchBeerFocused,extractIbuEvidence,normalizeDescriptionFields,researchTextSources,validateEvidence} from '../lib/catalog-research';
import {researchQueries} from '../lib/catalog-research-plan';
import {canCollectProductSource,discoverMedia,discoverSearchMediaReport,productNameMatches} from '../lib/catalog-media';

const name='Windows Up IPA',brewery='Alpine Beer Company',url='https://brewery.example/products/windows-up';
const source=(text:string,suffix='')=>({url:url+suffix,label:name+' · '+brewery,snippet:text});
for(const [text,value] of [['苦度(IBU): 70','70'],['IBU: 0','0'],['130 IBUs','130'],['IBU 70.50','70.5']] as const){
 const found=extractIbuEvidence([source(text)],name,brewery);
 assert.equal(found.length,1,text);assert.equal(found[0].value,value);assert.equal(found[0].state,'needs_review');assert.equal(found[0].sourceValidated,true);assert(found[0].quote.includes(text));
}
for(const text of ['ABV 7.0%; rating 4.05 from 442 ratings','苦度未知','IBU: 60–70','IBU: 60-70','60–70 IBU','60 to 70 IBU','70+ IBU','-5 IBU','IBU: -5'])assert.equal(extractIbuEvidence([source(text)],name,brewery).length,0,text);
assert.equal(extractIbuEvidence([{url,label:'Different Beer · Other Brewery',snippet:'Different Beer · Other Brewery IBU: 70'}],name,brewery).length,0);
assert.equal(extractIbuEvidence([{url,label:name+' · Other Brewery',snippet:'IBU: 70'}],name,brewery).length,0);
assert.equal(extractIbuEvidence([source('IBU: 70 用户酒评 Other Beer IBU: 80')],name,brewery).length,1,'Community lists must not create another product fact');
const conflict=extractIbuEvidence([source('IBU: 70'),source('IBU: 65','?year=2020')],name,brewery);
assert.equal(conflict.length,2);assert(conflict.every(item=>item.state==='conflict'));
assert(extractIbuEvidence([source('IBU: 70')],name,brewery,false).every(item=>item.state==='rejected'&&!item.sourceValidated));
assert.equal(extractIbuEvidence([source('苦度(IBU): 70 IBU')],name,brewery).length,1,'Repeated labels within one source are one fact');

const quote='这款IPA采用西楚和马赛克啤酒花，带有热带水果香气，入口柔润。';
const fields=normalizeDescriptionFields([{field:2,value:'这款IPA采用西楚（Citra）和马赛克（Mosaic）啤酒花，带有热带水果香气，入口柔润。',url,quote}]);
assert.equal(fields[0].value,quote,'Remove unquoted model-added Latin aliases; retain supported Chinese facts');
assert.equal(validateEvidence(fields,[{url,snippet:quote}],[2],true)[0].state,'needs_review');
assert.equal(normalizeDescriptionFields([{field:2,value:'使用西楚（Citra）啤酒花。',quote:'Hopped with Citra.'}])[0].value,'使用西楚（Citra）啤酒花。');
assert.equal(validateEvidence([{field:2,value:'使用Mosaic与2025年新配方。',url,quote}],[{url,snippet:quote}],[2],true)[0].state,'rejected','Unsupported ingredients and years remain rejected');
const plans=researchQueries('高山之窗',{hints:{brewery:'待核实',origin:'未知',style:'待分类'}});
assert(plans.every(plan=>!/(待核实|未知|待分类)/.test(plan.query)),'Placeholder values must not pollute searches');
const duplicates=Array.from({length:15},(_,i)=>({url:`https://www.jiuhuar.com/craftbeer/59253fd27901124ae1ec74c1.html?page=${i}`,label:name,snippet:brewery+' IBU 70'}));
const rich={url,label:name+' official product',snippet:brewery+' tasting notes'};
const rated={url:'https://untappd.com/b/alpine-windows-up/1706096',label:name,snippet:brewery+' 4.0 from 100 ratings'};
const selected=researchTextSources([...duplicates,rich,rated],name,{brewery});
assert.equal(selected.filter(item=>item.url.includes('jiuhuar.com')).length,1);assert(selected.includes(rich));assert(selected.includes(rated));

assert(productNameMatches('Alpine Windows Up',name));
for(const title of ['Alpine Windows Up Double IPA','Alpine Windows Up Hazy IPA','Alpine Windows Up Lager','Windows Down IPA'])assert(!productNameMatches(title,name),title);
assert(!productNameMatches('ET Stay Home 13','ET Stay Home 12 IPA'),'Keep every version number');
assert(!productNameMatches('LBC','LBC IPA'),'Do not drop style from short, single-word names');
const page={url,label:'Alpine Windows Up',snippet:'Windows Up by Alpine Beer Company',images:[
 {url:'https://images.example/windows-up-label.jpg',caption:'Image'},
 {url:'https://images.example/unrelated.jpg',caption:'Other Beer'},
 {url:'https://images.example/brand.png',caption:'Alpine brewery logo'},
 {url:'https://127.0.0.1/private.jpg',caption:'Windows Up label'},
]};
const report=discoverSearchMediaReport([page],name,brewery,true);
assert.equal(report.mediaCandidates.length,1);assert.equal(report.mediaCandidates[0].field,6);assert.equal(report.mediaCandidates[0].manualConfirmation,true);assert.equal(report.mediaCandidates[0].productScoped,true);
assert.equal(report.rejectedHints.length,3);assert(new Set(report.rejectedHints.map(item=>item.reason)).size>=3,'Keep distinct filtering reasons');
assert(canCollectProductSource({...page,url:'https://caskcartel.com/products/alpine-windows-up'},name,brewery),'Matching product title can omit the style while source still proves brewery');
assert.equal(discoverSearchMediaReport([{...page,label:'Windows Up',snippet:'Different Brewery'}],name,brewery,true).mediaCandidates.length,0);
assert.equal(discoverSearchMediaReport([{...page,label:'Windows Up Double IPA'}],name,brewery,true).mediaCandidates.length,0);
const untappd={url:'https://untappd.com/b/alpine-windows-up/1706096',label:'Windows Up · Alpine Beer Company',snippet:brewery,images:[{url:'https://assets.untappd.com/site/beer_logos/beer-1706096_a_sm.jpeg',caption:''}]};
assert.equal(discoverSearchMediaReport([untappd],name,brewery,true).mediaCandidates[0].field,6,'Exact product IDs establish a label even with an empty search caption');
assert.equal(discoverSearchMediaReport([{...untappd,images:[{...untappd.images[0],url:untappd.images[0].url.replace('1706096','99')}]}],name,brewery,true).mediaCandidates.length,0);
const productHtml='<script type="application/ld+json">'+JSON.stringify({'@type':'Product',name:'Windows Up',image:[{contentUrl:'https://images.example/windows-up-art.jpg',caption:'Windows Up label artwork'},'https://images.example/windows-up-can.jpg']})+'</script>';
const productImages=discoverMedia(productHtml,url,name,true);
assert.equal(productImages.length,2);assert.equal(productImages.filter(image=>image.field===6).length,1);assert.equal(productImages.filter(image=>image.field===7).length,1);
assert.equal(discoverMedia(productHtml.replaceAll('Windows Up','Windows Down'),url,name,true).length,0);
console.log('PASS: independent source-backed IBU, zero and uncapped values, conflicts, source/identity safeguards, richer description evidence, placeholder cleanup, strict style/version image identity and per-hint rejection diagnostics.');

const proof={url:'https://brewery.example/beers/golden-moon',label:'Golden Moon IPA by Lantern Brewery',snippet:'Lantern Brewery brews Golden Moon IPA.'};
const extracted={name:'Golden Moon IPA',brewery:'Lantern Brewery',identity:'ambiguous',uncertaintyScope:'packaging'};
const verified={identity:'matched',productConfirmed:true,identityUrl:proof.url};
assert.equal(assessedProductIdentity('金月（桶）20L',{},extracted,verified,[proof]),'matched');
for(const scope of ['product','insufficient','requested_edition',undefined])assert.equal(assessedProductIdentity('金月',{}, {...extracted,uncertaintyScope:scope},verified,[proof]),'ambiguous');
for(const query of ['金月 2024','金月 桶陈','Golden Moon Batch 3'])assert.equal(assessedProductIdentity(query,{}, {...extracted,uncertaintyScope:'unspecified_vintage'},verified,[proof]),'ambiguous');
assert.equal(assessedProductIdentity('金月',{},extracted,{...verified,identity:'missing'},[proof]),'missing');
assert.equal(assessedProductIdentity('金月',{},extracted,{...verified,identity:'ambiguous',uncertaintyScope:'product'},[proof]),'ambiguous');
assert.equal(assessedProductIdentity('金月',{},extracted,{...verified,identityUrl:'https://unused.example'},[proof]),'ambiguous');
assert.equal(assessedProductIdentity('金月',{},extracted,{identity:'matched'},[proof]),'ambiguous');
assert.equal(assessedProductIdentity('金月',{english:'Silver Moon IPA'},extracted,verified,[proof]),'ambiguous');
assert.equal(assessedProductIdentity('金月',{}, {...extracted,alternatives:[{name:'Golden Moon IPA',brewery:'Other Brewery'}]},verified,[proof]),'ambiguous');
assert.equal(assessedProductIdentity('金月',{}, extracted,verified,[{...proof,label:'Golden Moon IPA',snippet:'By Other Brewery'}]),'ambiguous');

// One partial primary search must preserve the provider receipt and sources. No network is used.
const originalFetch=globalThis.fetch,oldKey=process.env.TENCENT_SEARCHPRO_API_KEY,oldModelKey=process.env.TENCENT_TOKENHUB_API_KEY;
process.env.TENCENT_SEARCHPRO_API_KEY='synthetic'; delete process.env.TENCENT_TOKENHUB_API_KEY;
let calls=0;
globalThis.fetch=async(input)=>{assert.equal(String(input),'https://api.wsa.cloud.tencent.com/SearchPro');return ++calls===1?Response.json({Response:{RequestId:'synthetic',Pages:[{url:proof.url,title:proof.label,passage:proof.snippet}]}}):new Response(null,{status:429});};
try{
 const partial=await researchBeerFocused('Golden Moon IPA');
 assert.equal(calls,2,'After a quota rejection, retain earlier sources without further paid searches');
 assert(partial.sources.some(source=>source.url===proof.url));
 assert.match(partial.review?.warning||'',/部分文字检索未完成/);
 calls=0;
 globalThis.fetch=async()=>{calls++;throw Error('synthetic failure');};
 await assert.rejects(()=>researchBeerFocused('Golden Moon IPA'),/腾讯SearchPro/);
 assert.equal(calls,1,'A complete outage must not spend three further queries to establish the same failure');
}finally{
 globalThis.fetch=originalFetch;
 if(oldKey===undefined)delete process.env.TENCENT_SEARCHPRO_API_KEY;else process.env.TENCENT_SEARCHPRO_API_KEY=oldKey;
 if(oldModelKey===undefined)delete process.env.TENCENT_TOKENHUB_API_KEY;else process.env.TENCENT_TOKENHUB_API_KEY=oldModelKey;
}
console.log('PASS: cited independent product identity, packaging and unspecified vintage, competing editions and brewery safeguards, partial source receipts.');

const abvQuote='The brewery lists 7.0% ABV.',abvPage=[{url,snippet:abvQuote}];
for(const unit of ['7.0%','7.0 ％ vol','7.0% ABV']){
 const item=validateEvidence([{field:1,value:unit,url,quote:abvQuote}],abvPage,[1],true)[0];
 assert.equal(item.value,'7.0');assert.equal(item.state,'needs_review');assert.equal(item.quote,abvQuote);
}
for(const [value,quote] of [['7%','7 IBU; four stars.'],['7%','The range is 6–7% ABV.'],['7-8%','7% ABV'],['101%','101% ABV.'],['8%','7% ABV.']])
 assert.equal(validateEvidence([{field:1,value,url,quote}],[{url,snippet:quote}],[1],true)[0].state,'rejected');
assert.equal(assessedProductIdentity('金月',{}, {...extracted,alternatives:[{name:extracted.name,brewery:extracted.brewery,version:'Double Dry Hopped'}]},verified,[proof]),'ambiguous');
