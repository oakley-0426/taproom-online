import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {gzipSync} from 'node:zlib';
import {discoverMedia,discoverSearchMedia,canCollectProductSource,imageNameMatches,type MediaCandidate} from '../lib/catalog-media';
import {createProductDataCollector} from '../lib/catalog-product-collection';
import {imageCandidates,catalogImageCandidates,imageCanBeSaved,imageConfirmationChoice} from '../lib/catalog-image-confirmation';
import {imageBrandMatches,publishedImageAliases,corroboratedImageBrewery} from '../lib/catalog-image-identity';
import {normalizeSearchPro} from '../lib/tencent-searchpro';
import {catalogProviderQuery,excludedCatalogUrl,catalogPageImages} from '../lib/catalog-source-policy';
import {reviewCatalogImages,reviewedProductImage,namedOriginalForReview,framedRetailLabel} from '../lib/catalog-image-review';
import {reviewedImagePreview,withImagePreviews,cachedReviewedImage} from '../lib/catalog-image-cache';
import type {SearchOutcome} from '../lib/catalog-search';
import {fetchReviewedImage} from '../lib/beer-image-storage';
import {searchBeer} from '../lib/catalog-search';
import {directoryImages} from '../lib/catalog-image-directories';
import {createPublicImageReader,createPublicPageReader} from '../lib/public-product-page';
import {imageResearchIdentity,imageResearchQueries,imageNameCore,imageStyleOnly} from '../lib/catalog-research-plan';

const name='Knee Deep Breaking Bud American IPA',brand='Knee Deep Brewing Co.';
const sourceUrl='https://guruofbrew.com/knee_deep_breaking_bud';
const html=[
 '<title>Knee Deep Breaking Bud IPA Beer Review</title>',
 '<img src="kneedeepbreakingbudcan.png"><img src="kneedeepbreakingbudlabel.jpg">',
 '<img src="kneedeepdoublebreakingbudlabel.jpg"><img alt="Other beer" src="kneedeepbreakingbudbottle.jpg">',
 '<img src="kneedeepbreakingbud.png"><img alt="Knee Deep Double Breaking Bud" src="double.jpg">',
].join('');
assert(canCollectProductSource({label:'Knee Deep Breaking Bud IPA Beer Review',url:sourceUrl,snippet:'Breaking Bud IPA'},name,brand));
{
 // The search snippet advertised only a photo. The source page also
 // publishes the flat label. A transient first-stage failure must not hide it.
 const page={label:'Knee Deep Breaking Bud IPA Beer Review',url:sourceUrl,snippet:'Breaking Bud IPA'};
 for(const error of [new DOMException('timeout','TimeoutError'),Object.assign(Error('reset'),{code:'ECONNRESET'})]){
  let calls=0;
  const collect=createProductDataCollector(async url=>{
   if(++calls===1)throw error;
   return {url,html};
  },[page]);
  const run=()=>collect([sourceUrl],name,brand,undefined,true);
  assert.equal((await run()).pageFailures.length,1);
  const [next,shared]=await Promise.all([run(),run()]);
  assert.deepEqual(next.mediaCandidates.map(m=>m.field),[7,6],'Retry an interrupted exact page once in a later stage');
  assert.deepEqual(shared.mediaCandidates,next.mediaCandidates);
  assert.deepEqual((await run()).mediaCandidates,next.mediaCandidates);
  assert.equal(calls,2);
 }
 for(const [error,allowed] of [[new DOMException('timeout','TimeoutError'),2],[Error('来源网站限制访问，未读取图片'),1],[Error('来源域名指向非公网地址'),1],[new DOMException('cancel','AbortError'),1]] as const){
  let calls=0;
  const collect=createProductDataCollector(async ()=>{calls++;throw error;},[page]);
  for(let i=0;i<4;i++)await collect([sourceUrl],name,brand,undefined,true);
  assert.equal(calls,allowed,'Persistent and non-transient errors are cached');
 }
 const several=[1,2,3].map(n=>({...page,url:page.url+'?page='+n}));
 const reads=new Map<string,number>();
 const capped=createProductDataCollector(async url=>{
  reads.set(url,(reads.get(url)||0)+1);
  throw new DOMException('timeout','TimeoutError');
 },several);
 for(let i=0;i<3;i++)await capped(several.map(p=>p.url),name,brand,undefined,true);
 assert.deepEqual([...reads.values()].sort(),[1,2,2],'Two interrupted sources per beer at most');
 const controller=new AbortController();
 let calls=0;
 const cancelled=createProductDataCollector(async ()=>{calls++;controller.abort();throw new DOMException('timeout','TimeoutError');},[page]);
 await assert.rejects(cancelled([sourceUrl],name,brand,controller.signal,true),{name:'AbortError'});
 await cancelled([sourceUrl],name,brand,undefined,true);
 assert.equal(calls,1,'Explicit cancellation never schedules a new read');
}
const result=discoverMedia(html,sourceUrl,name,true,brand);
assert.deepEqual(result.map(m=>m.field),[7,6]);
assert(result.every(m=>imageCanBeSaved(m)&&m.manualConfirmation));
{
 // A site on the brewery list is not necessarily this beer's publisher.
 // Keep the other photo, but prefer the validated same-product publisher.
 const credited:MediaCandidate={...result[0],sourceUrl:'https://newbrew.beer/products/test-beer',
  url:'/api/beer-images/10000000-0000-4000-8000-000000000001',brewerySource:true,width:1600,height:1600};
 const knownHost:MediaCandidate={...result[0],sourceUrl:'https://www.mahou.com/product/test-beer',
  url:'/api/beer-images/10000000-0000-4000-8000-000000000002',width:2400,height:2400};
 for(const pair of [[knownHost,credited],[credited,knownHost]]){
  assert.deepEqual(imageCandidates(pair,name).map(m=>m.url),[credited.url,knownHost.url]);
  const row={id:'priority',version:1,values:[name],mediaCandidates:pair};
  assert.deepEqual(catalogImageCandidates(row).map(m=>m.url),[credited.url,knownHost.url]);
  assert.equal(imageConfirmationChoice(row,'image:0:7')?.image.url,credited.url);
  assert.equal(imageConfirmationChoice(row,'image:1:7')?.image.url,knownHost.url);
 }
 assert.equal(imageCandidates([{...credited,width:180},knownHost],name)[0].url,knownHost.url);
 assert.equal(imageCandidates([{...credited,productScoped:false},knownHost],name)[0].url,knownHost.url);
 assert.equal(imageCandidates([{...credited,brewerySource:false},knownHost],name)[0].url,knownHost.url);
 assert.equal(imageCandidates([credited,{...knownHost,brewerySource:true}],name)[0].url,knownHost.url);
}

assert.equal(discoverMedia(html.replace(/<title>.*?<\/title>/,'<title>Different beer</title>'),sourceUrl,name,true,brand).length,0);
assert.equal(discoverMedia(html,sourceUrl.replace('breaking_bud','other_beer'),name,true,brand).length,0);
// A correctly captioned sibling on a gallery can match itself. The base product's
// compact filenames must never be reused for the Double edition.
assert.deepEqual(discoverMedia(html,sourceUrl,'Knee Deep Double Breaking Bud',true,brand).map(m=>m.url),['https://guruofbrew.com/double.jpg']);
assert(!imageNameMatches('双倍绝命毒师','绝命毒师'));
assert(!imageNameMatches('跳东湖10周年 双倍干投IPA','跳东湖'));
assert(!imageNameMatches('高山 高山二重唱 西海岸IPA','高山 高山之窗 美式IPA'));
assert(!imageNameMatches('Breaking Bud 2025','Breaking Bud 2026'));
assert(!imageNameMatches('DDH Breaking Bud','Breaking Bud'));
assert(imageNameMatches('Alpine Duet IPA','Alpine Duet West Coast IPA'));
assert(!imageNameMatches('Alpine Duet Stout','Alpine Duet West Coast IPA'));
assert(imageNameMatches('Schloss Eggenberg Hopfenkönig','Schloss Eggenberg Hopfenkönig German Pilsner'));
assert(imageNameMatches('SAPPORO SORACHI 1984啤酒','SORACHI 1984 Golden Ale'));
assert(!imageNameMatches('Other Alpine IPA','Alpine Duet West Coast IPA'));
assert(!imageNameMatches('Tsingtao Pure Draft Premium Lager Original Export','Tsingtao Pure Draft Beer'));
assert(imageNameMatches('Tsingtao Original Export','Tsingtao Original Export'));
for(const style of ['Festbier','Kölsch','Kolsch','Czech Premium Pilsner','American IPA','双倍浑浊IPA','德式艾尔'])assert(imageStyleOnly(style),style);
for(const beer of ['LBC IPA','Breaking Bud','In The Steep','Alternate Festbier','Pale Horse XTRM TURBO'])assert(!imageStyleOnly(beer),beer);
const stylePage='https://www.newbelgium.com/beer/festbier/';
const styleHTML='<title>Festbier German Lager | New Belgium Brewing</title><img src="/festbier.png" alt="nbb festbier can glass"><img src="/hero.jpg" alt="nbb festbier background m">';
const styleResults=[{url:stylePage,label:'Festbier | New Belgium Brewing',snippet:'Festbier Slow Body',images:[{url:stylePage+'can.png',caption:'Festbier can'}]}];
for(const offered of ['','Slow Body']){
 assert.equal(discoverMedia(styleHTML,stylePage,'Festbier',true,offered).length,0);
 assert.equal(discoverSearchMedia(styleResults,'Festbier',offered,true).length,0);
 assert(!canCollectProductSource(styleResults[0],'Festbier',offered));
}
assert.equal(discoverMedia(styleHTML,stylePage,'Festbier',true,'New Belgium Brewing').length,1);
assert.equal(discoverSearchMedia(styleResults,'Festbier','New Belgium Brewing',true).length,1);
assert.equal(imageResearchIdentity('磨磨叽叽 节日拉格',{english:'Festbier'},{name:'Festbier',brewery:'New Belgium Brewing'}).brewery,'');
assert.equal(imageResearchIdentity('磨磨叽叽 节日拉格',{english:'Festbier',breweryEnglishName:'Slow Body'},{name:'Festbier',brewery:'Another'}).brewery,'Slow Body');
const styleReview=await reviewCatalogImages(result,[],'Festbier','');
assert.equal(styleReview.mediaCandidates.length,0);assert.match(styleReview.failures[0].message,/补充酒厂/);
const sorachi='SORACHI 1984 Golden Ale',sapporo='https://www.sapporobreweries.com';
const researchArticle={url:sapporo+'/en/stories/detail/12.html',label:'Basic Research on Sorachi Ace',snippet:'Sapporo Breweries has launched Sapporo SORACHI1984.'};
const packagePic={url:sapporo+'/stories/4.webp',caption:'SAPPORO SORACHI 1984啤酒'};
for(const brewery of ['','Sapporo Breweries']){
 assert.equal(discoverSearchMedia([{...researchArticle,images:[packagePic]}],sorachi,brewery,true).length,1);
 for(const changed of [{caption:'SAPPORO SORACHI 1985啤酒'},{caption:'SAPPORO SORACHI 1984 商标'},{url:'https://another.com/sorachi.webp'}]){
  assert.equal(discoverSearchMedia([{...researchArticle,images:[{...packagePic,...changed}]}],sorachi,brewery,true).length,0);
 }
}
assert.equal(discoverSearchMedia([{...researchArticle,images:[packagePic]}],sorachi,'Another Brewery',true).length,0);
assert.equal(discoverSearchMedia([{...researchArticle,snippet:'Sapporo, other beer',images:[packagePic]}],sorachi,'',true).length,0);
assert(!imageBrandMatches('Hopeless Brewing','Hop'));
assert(imageBrandMatches('KneeDeep Brewing Company','Knee Deep'));
assert(imageResearchQueries('Knee Deep Double Breaking Bud Double West Coast lPA','')[0].query.startsWith('"Knee Deep Double Breaking Bud"'));
assert(imageNameMatches('Double Breaking Bud can','Double Breaking Bud'));
assert(imageResearchQueries('Alpine Windows Up American IPA','')[0].query.includes('"Alpine Windows Up"'));
assert.equal(imageResearchIdentity('马傲五星拉格',{english:'Mahou Cinco Estrellas',breweryEnglishName:'马傲'}).brewery,'Mahou');

const lager='Mahou Cinco Estrellas',official='https://www.mahou.com/us/beers/mahou-cinco-estrellas/';
assert.equal(discoverMedia('<img src="/carrusel.png" alt="Mahou 5 Estrellas Bottle">',official,lager,true,'Mahou')[0]?.field,7);
assert.equal(discoverMedia('<img src="/carrusel.png" alt="Mahou 5 Estrellas Sin Gluten Bottle">',official,lager,true,'Mahou').length,0);
assert.equal(discoverMedia('<img src="/bottle.png" alt="Mahou Cinco Estrellas Sin Filtrar">',official,lager,true,'Mahou').length,0);
const austrianName='Schloss Eggenberg Hopfenkönig German Pilsner';
const austrianPage={label:'Brauerei Schloss Eggenberg - Hopfenkönig',url:'https://www.bier-universum.com/database/brand-search/detail/brauerei-schloss-eggenberg-hopfenkoenig-1224',snippet:'Pilsner'};
assert(canCollectProductSource(austrianPage,austrianName,''));
assert.equal(discoverMedia('<img src="/bottle.jpg" width="200" height="400" alt="" title="Brauerei Schloss Eggenberg Hopfenkönig">',austrianPage.url,austrianName,true)[0]?.field,7);
const gallery='<img src="/badge.png" alt="Tag Mahou Cinco Estrellas"><img src="/logo-m-5estrellas1.png" alt="Mahou Cinco Estrellas"><img src="/bottle.png" alt="Bottle Mahou Cinco Estrellas"><img src="/sin.png" alt="Bottle Mahou Cinco Estrellas Sin Gluten"><img src="/mahou_sin_gluten.png" alt="Mahou Cinco Estrellas"><img src="/sello.png" alt="Label Mahou Cinco Estrellas">';
assert.deepEqual(discoverMedia(gallery,official,lager,true,'Mahou').map(m=>m.field),[7,6]);
assert.deepEqual(discoverMedia(gallery,official,lager+' Sin Gluten',true,'Mahou').map(m=>m.url),['https://www.mahou.com/sin.png']);
const cdn='https://images.squarespace-cdn.com/content/v1/beers/ipa.jpg';
const release='https://hudsonvalleybrewery.com/blog/2026/9/4/glycerin-subglitch-ikigai';
const article=`<img src="/other.jpg" alt="Ikigai Sour IPA"><img data-src="${cdn}" alt="Subglitch Sour IPA in glass and can." data-image="${cdn}" data-image-dimensions="5504x8256" srcset="${cdn}?format=500w 500w, ${cdn}?format=1000w 1000w, ${cdn}?format=2500w 2500w" alt="">`;
const published=discoverMedia(article,release,'Hudson Valley Subglitch Sour IPA',true,'Hudson Valley');
assert.equal(published.length,1);
assert.deepEqual([published[0].url,published[0].width,published[0].height,published[0].field],[cdn+'?format=1000w',1000,1500,7]);
assert.equal(discoverMedia(article,release,'Hudson Valley Subglitch Sour IPA',true,'Other Brewery').length,0);
assert.equal(discoverMedia(article,release,'Hudson Valley Different Product',true,'Hudson Valley').length,0);
const poster={...result[1],url:'https://images.brewery.com/green-packaging.png'};
const excluded={...result[0],url:'https://file1.jiuhuar.com/bg-123?width=500'};
const bannedPage='https://www.jiuhuar.com/craftbeer/abc.html';
const page={url:sourceUrl,label:name,title:name,snippet:name,passage:name,images:[{caption:name,url:excluded.url}],date:'',site:''};
const legacyPage={...page,images:[{url:excluded.url,caption:'label'},{url:result[0].url,caption:'product'}]};
assert.deepEqual(catalogPageImages(legacyPage),legacyPage.images.slice(1));
assert.deepEqual(catalogPageImages(legacyPage,true),[]);
assert.deepEqual(catalogPageImages({...legacyPage,url:bannedPage}),[]);
const saved:SearchOutcome={mode:'searchpro',status:'',values:[name],sources:[],candidates:[],message:'',mediaCandidates:[excluded,result[0]],
 review:{testedAt:'',identity:'matched',warning:'',evidence:[],images:[{...result[0],sourceUrl:bannedPage}]},
 searchPro:{query:name,requestId:'',version:'',pages:[legacyPage]}};
const filtered=withImagePreviews(saved,'viewer','allowed');
assert.deepEqual(filtered.mediaCandidates,[result[0]]);
assert.deepEqual(filtered.review?.images,[]);
assert.deepEqual(filtered.searchPro?.pages[0].images,legacyPage.images.slice(1));
assert.equal(saved.mediaCandidates?.length,2);
assert.equal(saved.searchPro?.pages[0].images.length,2);
assert.equal(excludedCatalogUrl('https://notjiuhuar.com/can.jpg'),false);
assert.equal(excludedCatalogUrl('https://jiuhuar.com.fake.org/can.jpg'),false);
for(const url of [bannedPage,excluded.url,'https://JIUHUAR.com./','https://cdn.store.com/p?url=https%253A%252F%252Ffile1.jiuhuar.com%252Fbg-2&malformed=%','https://cdn.store.com/_next/image?url=https%3A%2F%2Ffile1.jiuhuar.com%2Fbg-test'])assert(excludedCatalogUrl(url),url);
assert.equal(catalogProviderQuery('beer site:www.jiuhuar.com -site:jiuhuar.com'),'beer -site:jiuhuar.com');
assert(catalogProviderQuery('x'.repeat(500)).endsWith(' -site:jiuhuar.com'));
assert(catalogProviderQuery('x'.repeat(500)).length<=500);
assert.equal(normalizeSearchPro({Response:{Pages:[{...page,url:bannedPage}]}},'q').pages.length,0);
const [ok]=normalizeSearchPro({Response:{Pages:[{...page,pics:[{caption:name,origin_url:excluded.url}]}]}},'q').pages;
assert.deepEqual(ok.images,[]);
assert.equal(discoverMedia(html,bannedPage,name,true).length,0);
assert.equal(discoverSearchMedia([page],name,brand).length,0);
assert.equal(imageCandidates([excluded,{...poster,sourceUrl:bannedPage}]).length,0);
assert.equal(imageCanBeSaved(excluded),false);
assert.equal(imageCandidates([{...poster,url:'https://placehold.co/200x400/abc'}]).length,0);
assert.equal(imageCandidates([poster]).length,1,'A green package from another source remains eligible');
assert.equal(catalogImageCandidates({id:'reviewed',version:1,values:[name],mediaCandidates:[],review:{testedAt:'',identity:'matched',warning:'',evidence:[],mediaSearch:{message:'',failures:[],finalized:true}},searchPro:{query:name,requestId:'',version:'',pages:[{...page,images:[{caption:name,url:poster.url}]}]}}).length,0,'Do not resurrect rejected hints on preview or save');
let hops=0;
const redirect={resolve:async()=>[{address:'93.184.216.34',family:4}],load:async()=>{hops++;return {status:302,headers:{location:excluded.url},bytes:Buffer.alloc(0)};}};
await assert.rejects(()=>createPublicPageReader(redirect)(sourceUrl));
await assert.rejects(()=>createPublicImageReader(redirect)(poster.url));
assert.equal(hops,2,'Excluded hosts must not be contacted through redirects');

const verdict={kind:'product-packaging',identity:'matched',name:'Breaking Bud',brewery:'Knee Deep'};
assert.equal(reviewedProductImage(poster,verdict,false,name,brand)?.field,7);
assert.equal(reviewedProductImage(poster,{...verdict,kind:'flat-label'},false,name,brand)?.field,6);
for(const v of [{identity:'mismatch'},{kind:'reject'},{name:'Double Breaking Bud'},{brewery:'Another Beer Company'},{name:'Different product'},{name:'Breaking Bud Mango'},{name:'Breaking Bud Stout'},{name:'Bud'},{brewery:'Knee'},{brewery:'Knee Deeply'},{name:''},{name:'',brewery:''}]){
 assert.equal(reviewedProductImage(poster,{...verdict,...v},true,name,brand),undefined);
}
assert.equal(reviewedProductImage(poster,{...verdict,identity:'uncertain'},false,name,brand),undefined);

const title="Suntory The Premium Malt's Kaoru Ale";
for(const brewery of ['Suntory','Suntory Liquors Limited','Suntory Spirits Limited']){
 assert.equal(imageResearchIdentity('三得利 万志·蓝',{english:title},{name:title,brewery}).brewery,'Suntory');
}
assert.equal(imageResearchIdentity('三得利 万志·蓝',{english:title},{name:title,brewery:'Suntory & Another Brewery'}).brewery,'Suntory & Another Brewery');
const sources=[{url:'https://beer.example.org/beer',label:"The Premium Malt's Kaoru Ale (香るｴｰﾙ)"},{url:'https://shop.example.net/beer',label:"The Premium Malt’s Kaoru Ale / 香るエール"}];
const aliases=publishedImageAliases(sources,title,'Suntory');
assert.deepEqual(aliases,['香るエール']);
assert.deepEqual(publishedImageAliases([sources[0],sources[0]],title,'Suntory'),[]);
assert.deepEqual(publishedImageAliases(sources,title+' 2026','Suntory'),[]);
const japanese={...verdict,name:"The Premium Malt's 香るエール",brewery:'Suntory'};
assert.equal(reviewedProductImage(poster,japanese,false,title,'Suntory',aliases)?.field,7);
for(const wrong of [{name:"The Premium Malt's"},{name:"The Premium Malt's 余白の贅沢"},{name:"Different 香るエール"},{brewery:'Another'},{identity:'uncertain'}]){
 assert.equal(reviewedProductImage(poster,{...japanese,...wrong},false,title,'Suntory',aliases),undefined);
}
const bilingualTitle='Suntory Nama Beer (Triple Nama) (サントリー生ビール トリプル生)';
const bilingualTarget=imageResearchIdentity('三得利 三重生',{english:bilingualTitle});
assert.equal(bilingualTarget.name,bilingualTitle);
assert.equal(bilingualTarget.brewery,'Suntory');
assert(imageResearchQueries(bilingualTarget.name,bilingualTarget.brewery).every(p=>p.query.includes('"Nama Beer (Triple Nama)" Suntory')));
const directAliases=publishedImageAliases([],bilingualTarget.name,bilingualTarget.brewery);
assert.equal(reviewedProductImage(poster,{...japanese,name:'サントリー 生ビール トリプル生'},false,bilingualTitle,'Suntory',directAliases)?.field,7);
assert.equal(reviewedProductImage(poster,{...japanese,name:'サントリー 生ビール'},false,bilingualTitle,'Suntory',directAliases),undefined);
assert.equal(imageNameCore('No.18 Film.G · Milk Stout'),'No.18 Film.G');
assert.equal(imageNameCore('Halfway Crooks Whole Cone Active Low Un filtered German- style Pilsner'),'Halfway Crooks Whole Cone Active Low Unfiltered');
assert.equal(imageNameMatches('Whole Cone Active Low','Active Low'),false);
assert.equal(imageNameMatches('Active Low','Whole Cone Active Low'),false);
assert.equal(imageNameMatches('Outer Range In The Steep DDH Strata','Outer Range In The Steep New England IPA'),false);
const steep='Outer Range In the Steep New England IPA',maker='Outer Range Brewing Co.';
const brewArticle='<title>Review: In The Steep | Outer Range Brewing Co | Magazine</title><img alt="In The Steep" src="/photo.jpg"><img alt="In The Steep DDH Strata" src="/ddh.jpg"><img alt="Hyperboost In The Steep" src="/hyper.jpg">';
assert.equal(imageResearchQueries(steep,maker)[1].query,'"In the Steep" Outer Range IPA beer');
assert.deepEqual(discoverMedia(brewArticle,'https://beerandbrewing.com/review/steep',steep,true,maker).map(m=>m.label),['In The Steep']);
assert.equal(discoverMedia(brewArticle.replace('Outer Range','Different'),'https://beerandbrewing.com/review/steep',steep,true,maker).length,0);
assert(!imageNameMatches('Fresh Hop In The Steep',steep));
assert(!imageNameMatches('Wet-Hopped In The Steep',steep));
assert(imageNameMatches('Fresh Hop In The Steep','Fresh Hop In The Steep'));
const whole='Halfway Crooks Whole Cone Active Low Un filtered German- style Pilsner',brewer='Halfway Crooks Beer';
const wholePhoto={...poster,label:'Whole Cone Active Low'};
assert.equal(reviewedProductImage(wholePhoto,{...verdict,name:wholePhoto.label,brewery:brewer},true,whole,brewer)?.vision?.identity,'uncertain');
assert.equal(reviewedProductImage(wholePhoto,{...verdict,name:'Active Low',brewery:brewer},true,whole,brewer),undefined);
assert.equal(reviewedProductImage(wholePhoto,{...verdict,name:wholePhoto.label,brewery:brewer},false,whole,brewer),undefined);
const rarTitle='Nanticoke Nectar',rarProduct='RAR Nanticoke Nectar American IPA';
const profile={url:'https://www.beeradvocate.com/beer/profile/123/12345/',label:rarTitle,snippet:'American IPA'};
assert(canCollectProductSource(profile,rarProduct,'RAR'));
assert(!canCollectProductSource({...profile,url:'https://other.com/beer/profile/123/12345/'},rarProduct,'RAR'));
const numbered='<title>Nanticoke Nectar | RAR Brewing (Real Ale Revival) | BeerAdvocate</title><img alt="Nanticoke Nectar" src="/photo.jpg">';
assert.equal(discoverMedia(numbered,profile.url,rarProduct,true,'RAR').length,1);
assert.equal(discoverMedia(numbered.replace('RAR Brewing','Elsewhere'),profile.url,rarProduct,true,'RAR').length,0);
const yearly={...verdict,name:'The Rusty Nail',brewery:'Fremont Brewing',year:'2026'};
const productPage='Fremont - The Rusty Nail (2026)';
assert.equal(reviewedProductImage(poster,yearly,false,'Rusty Nail 2026','',[],productPage)?.field,7);
for(const wrong of [{year:''},{year:'2025'},{brewery:'Another'},{name:'Rusty Nail Cocoa'}]){
 assert.equal(reviewedProductImage(poster,{...yearly,...wrong},false,'Rusty Nail 2026','',[],productPage),undefined);
}
assert(!namedOriginalForReview({...poster,field:6,label:'Anatomy of a Label : Mahou Cinco Estrellas',width:408,height:232}));
assert(!namedOriginalForReview({...poster,field:7,label:'Hopfenkönig: A Historic Austrian Pilsner',width:1024,height:576}));
assert(namedOriginalForReview({...poster,field:7,label:'Brauerei Schloss Eggenberg Hopfenkönig',width:200,height:400}));
assert(!namedOriginalForReview({...poster,field:7,label:'nbb festbier background m',width:950,height:1600}));
assert(namedOriginalForReview({...poster,field:7,label:'Green bottle on white background',width:250,height:600}));
assert(namedOriginalForReview({...poster,field:6,label:'Breaking Bud label',width:3000,height:900}));
assert(!namedOriginalForReview({...poster,url:'https://cdn.beeradvocate.com/im/share-2026-11.png',label:'Strike Gently | Root + Branch Brewing'}));
assert(!namedOriginalForReview({...poster,url:'https://d.cdn.com/untappd_icon64_png.png',label:'View January DIPA (2027) on Untappd'}));
{
 const m:MediaCandidate={...poster,field:7,width:500,height:500,sourceUrl:'https://hopincraftbier.be/products/example',url:'https://media.cloudfront.net/images/23/products/5554/12.png'};
 const sample=Buffer.alloc(32*32*3,245);
 const fill=(a:number,b:number)=>{for(let y=3;y<29;y++)for(let x=a;x<b;x++)sample.fill(82,3*(y*32+x),3*(y*32+x+1));};
 fill(13,19);assert(!framedRetailLabel(m,sample),'The margin around a narrow can is not an artwork frame');
 fill(2,30);assert(framedRetailLabel(m,sample));
 assert(!framedRetailLabel({...m,sourceUrl:'https://other.com/products/example'},sample));
 assert(!framedRetailLabel({...m,width:400},sample));
 assert(!framedRetailLabel({...m,url:'https://other.com/photo.jpg'},sample));
}
{
 const product='Twisted Sail',host='https://trippinganimals.com/beer/twisted-sail/';
 const site={label:product+' | Tripping Animals',url:host};
 const peer={label:product+' | Tripping Animals Brewing | BeerAdvocate',url:'https://www.beeradvocate.com/beer/profile/55/123/'};
 assert.equal(corroboratedImageBrewery([site,peer],product),'Tripping Animals');
 for(const list of [[site],[peer],[site,site],[site,{...peer,label:'Twisted Sail | Other Brewery'}],[site,{...peer,url:bannedPage}],[site,{...peer,label:'Double Twisted Sail | Tripping Animals'}]]){
  assert.equal(corroboratedImageBrewery(list,product),'');
 }
 const horse='Messorem Pale Horse XTRM TURBO Pale Ale',page={url:'https://messorem.co/en/beers/pale-horse-xtrm-turbo/',label:'Messorem · PALE HORSE XTRM TURBO',snippet:''};
 const label='<title>Messorem</title><meta property="og:title" content="PALE HORSE XTRM TURBO - Messorem"><img src="/wp-content/123_MESSOREM_PALE_HORSE_XTRM_TURBO.png"><img src="/wp-content/144_MESSOREM_PALE_HORSE.png">';
 assert(canCollectProductSource(page,horse,'Messorem'));
 assert.deepEqual(discoverMedia(label,page.url,horse,true,'Messorem').map(m=>m.field),[6]);
 assert.equal(discoverMedia(label,page.url.replace('messorem.co','other.com'),horse,true,'Messorem').length,0);
 assert.equal(discoverMedia(label,page.url,horse,true,'Other').length,0);
 const heroes='Other Half Hand Truck Heroes Double New England IPA';
 const story='<title>Hand Truck Heroes | Other Half Brewing</title><h1>Hand Truck Heroes</h1><p>Double Dry Hopped Imperial India Pale Ale</p><img src="/main.png" alt="Hand Truck Heroes can image">';
 const source='https://otherhalfbrewing.com/beer/hand-truck-heroes/';
 assert.deepEqual(discoverMedia(story,source,heroes,true,'Other Half').map(m=>m.field),[7]);
 assert.equal(discoverMedia(story.replace('Imperial India Pale Ale','Pale Ale'),source,heroes,true,'Other Half').length,0);
 assert.equal(discoverMedia(story,source.replace('hand-truck','local'),heroes,true,'Other Half').length,0);
}
const generatedGlass='https://mgx-backend-cdn.metadl.com/generate/images/1064505/2026-03-27/glass.png';
assert(!namedOriginalForReview({...poster,field:7,url:generatedGlass,label:'Alpine Duet IPA',width:1024,height:1024}));
assert.equal(discoverMedia('<title>Alpine Duet IPA</title><img alt="Alpine Duet IPA" src="'+generatedGlass+'">','https://pourandpair.com/en/drinks/beer/alpine_duet_ipa/','Alpine Duet IPA',true,'Alpine').length,0);
{
// A brewery's published catalog can link to the numbered beer page. Match
// the entire brewery, entry text, page title and image ID independently.
const ba='https://www.beeradvocate.com/beer/profile/123/';
const catalogPage={label:'Knee Deep Brewing Company',url:ba,snippet:''};
const listing='<title>Knee Deep Brewing Company | Beers</title><a href="678/"><b>Slooow Mo</b></a>';
const linkedBeer='<title>Slooow Mo | Knee Deep Brewing Company | BeerAdvocate</title><img alt="Slooow Mo" src="https://cdn.beeradvocate.com/im/sq/beers/0/678-1.jpg">';
const slow='Knee Deep Slooow Mo American IPA';
async function catalogLookup(index=listing,beer=linkedBeer,product=slow,explicit=''){
 const calls:string[]=[];
 const found=await directoryImages([catalogPage],product,explicit,[{...poster,field:6}],undefined,async url=>{
  calls.push(url);assert([ba,ba+'678/'].includes(url));
  return {url,html:url===ba?index:beer};
 });
 return {found,calls};
}
const named=await catalogLookup();
assert.deepEqual(named.calls,[ba,ba+'678/']);
assert.equal(named.found.length,1);assert.equal(named.found[0].field,7);assert(named.found[0].manualConfirmation);
for(const incorrect of [
 listing.replace('Slooow Mo','Double Slooow Mo'),listing.replace('Knee Deep','Wrong'),
 listing.replace('678/','/beer/profile/222/678/'),listing.replace('678/','https://file1.jiuhuar.com/beer/profile/123/678/'),
 listing+'<a href="679/">Slooow Mo</a>',
]){
 const miss=await catalogLookup(incorrect);assert.equal(miss.found.length,0);assert.deepEqual(miss.calls,[ba]);
}
assert.equal((await catalogLookup(listing,linkedBeer,slow,'Wrong Brewery')).calls.length,0);
assert.equal((await catalogLookup(listing,linkedBeer,'Slooow Mo American IPA')).calls.length,0);
for(const wrong of [linkedBeer.replace('Knee Deep','Other'),linkedBeer.replace('678-1','689-1'),linkedBeer.replace('Slooow Mo','DDH Slooow Mo')]){
 assert.equal((await catalogLookup(listing,wrong)).found.length,0);
}
// A phrase search that keeps the brewer glued to the release
// misses pages whose title is "Release | Brewer | BeerAdvocate".
const edition='Knee Deep Double Breaking Bud Double West Coast IPA';
const distinct='"Double Breaking Bud" "Knee Deep" beer can';
assert.equal(imageResearchQueries(edition,'')[1].query,distinct);
assert.equal(imageResearchQueries(edition,'Knee Deep Brewing Co.')[1].query,distinct);
assert.notEqual(imageResearchQueries(edition,'Different Brewer')[1].query,distinct);
assert(imageResearchQueries(edition,'')[0].query.includes('"Knee Deep Double Breaking Bud"'));
assert(imageResearchQueries(name,'')[1].query.includes('"Knee Deep Breaking Bud"'));
assert(imageResearchQueries('Knee Deep Double IPA','')[1].query.includes('can bottle product photo'));
assert.equal(imageResearchQueries('Example Triple Cold Moon West Coast IPA','')[1].query,'"Triple Cold Moon" "Example" beer can');
const direct={url:ba+'678/',label:'Double Breaking Bud | Knee Deep Brewing Company | BeerAdvocate',snippet:''};
const directHtml=linkedBeer.replaceAll('Slooow Mo','Double Breaking Bud');
async function profileLookup(pages=[direct],requested=edition,credit='',html=directHtml,final=direct.url){
 const calls:string[]=[];
 const found=await directoryImages(pages,requested,credit,[{...poster,field:6}],undefined,async url=>{
  calls.push(url);return {url:final,html};
 });
 return {calls,found};
}
const exact=await profileLookup([direct,catalogPage]);
assert.deepEqual(exact.calls,[direct.url]);
assert.equal(exact.found.length,1);
assert.equal(exact.found[0].label,'Double Breaking Bud');
assert.equal(exact.found[0].field,7);assert(exact.found[0].productScoped&&exact.found[0].manualConfirmation);
assert.equal((await profileLookup([{...direct,url:direct.url.replace('www.','').slice(0,-1)}])).found.length,1);
assert.equal((await profileLookup([direct],name)).calls.length,0);
assert.equal((await profileLookup([direct],edition,'Different Brewery')).calls.length,0);
assert.equal((await profileLookup([direct],'Double Breaking Bud West Coast IPA')).calls.length,0);
for(const invalid of [
 {...direct,label:direct.label.replace('Double ','')},
 {...direct,label:direct.label.replace('Knee Deep','Another')},
 {...direct,label:direct.label.replace('Double','Triple')},
 {...direct,label:direct.label.replace('Bud','Bud 2026')},
 {...direct,url:direct.url+'?view=other'},
 {...direct,url:direct.url.replace('www.beeradvocate.com','example.org')},
 {...direct,url:direct.url.replace('www.beeradvocate.com','file1.jiuhuar.com')},
]){
 assert.equal((await profileLookup([invalid])).calls.length,0);
}
assert.equal((await profileLookup([direct,{...direct,url:ba+'679/'}])).calls.length,0);
for(const body of [
 directHtml.replace('Knee Deep','Other'),directHtml.replace('Double Breaking Bud','Breaking Bud'),
 directHtml.replace('alt="Double Breaking Bud"','alt="Breaking Bud"'),
 directHtml.replace('678-1','689-1'),directHtml.replace('cdn.beeradvocate.com','file1.jiuhuar.com'),
 directHtml.replace('678-1.jpg','678-1.jpg?crop=true')
])assert.equal((await profileLookup([direct],edition,'',body)).found.length,0);
for(const url of [ba+'679/',direct.url.replace('/123/','/124/'),direct.url.replace('www.beeradvocate.com','example.org')]){
 assert.equal((await profileLookup([direct],edition,'',directHtml,url)).found.length,0);
}
// Only the directory's published URL is requested, never a generated one.
// The same gallery advertises an almost identical fresh-hop release.
const gallery='https://craftbeerartwork.com',mapRoot=gallery+'/wp-sitemap.xml',listUrl=gallery+'/wp-sitemap-posts-artwork-1.xml';
const artUrl=gallery+'/artwork/in-the-steep/',artPath='/wp-content/uploads/2026/02/product.jpg';
const artBody='<title>In The Steep – Outer Range beer label art | Craft Beer Artwork</title><img alt="In The Steep beer label from Outer Range: mountain" src="'+artPath+'"><img alt="Fresh Hop In The Steep beer label from Outer Range: mountain" src="/wp-content/uploads/alternate.jpg">';
const pages=[{label:steep,url:'https://outerrange.com/beer/in-the-steep',snippet:''}];
const archiveCalls:string[]=[];
let body=artBody;
const artworkRead=async (url:string,signal?:AbortSignal,format?:'html'|'sitemap')=>{
 archiveCalls.push(url);
 if(format==='sitemap'){
  if(url===mapRoot)return {url,html:'<loc>'+listUrl+'</loc><loc>https://jiuhuar.com/wp-sitemap-posts-artwork-2.xml</loc>'};
  if(url===listUrl)return {url,html:'<loc>'+artUrl+'</loc><loc>https://127.0.0.1/artwork/in-the-steep/</loc><loc>'+gallery+'/artwork/fresh-hop-in-the-steep/</loc>'};
 }
 if(url===artUrl)return {url,html:body};
 throw Error('unexpected');
};
const labels=await directoryImages(pages,steep,maker,[{...poster,field:7}],undefined,artworkRead);
assert.deepEqual(archiveCalls,[mapRoot,listUrl,artUrl]);
assert.deepEqual(labels.map(m=>[m.field,m.url]),[[6,gallery+artPath]]);
body=artBody.replace('Outer Range','Other Brewery');assert.equal((await directoryImages(pages,steep,maker,[],undefined,artworkRead)).length,0);
assert.deepEqual(archiveCalls,[mapRoot,listUrl,artUrl,artUrl]);
body=artBody.replace('from Outer Range','from Other Brewery');assert.equal((await directoryImages(pages,steep,maker,[],undefined,artworkRead)).length,0);
assert.equal((await directoryImages(pages,steep,maker,[],undefined,async()=>{throw Error('unavailable');})).length,0);
const stopped=new AbortController();stopped.abort();await assert.rejects(()=>directoryImages(pages,steep,maker,[],stopped.signal,artworkRead),{name:'AbortError'});
}
{
 // A precise shared release may have a label and a separate package photo.
 // Neither a partial team nor a loosely matching gallery page is sufficient.
 const name='8th Trip Around the Sun (Messorem & XUL Collab)',brand='Tripping Animals Brewing Co.';
 const slug='8th-trip-around-the-sun';
 const menu={url:'https://www.beermenus.com/beers/123-tripping-animals-messorem-xul-'+slug,label:'Tripping Animals  Messorem  Xul 8th Trip Around the Sun',snippet:'Tripping Animals + Messorem + Xul 8th Trip Around the Sun Double IPA'};
 const gallery='https://craftbeerartwork.com',art=gallery+'/artwork/'+slug+'/',file='/wp-content/uploads/2026/12/'+slug;
 const page='<title>8th Trip Around the Sun – Tripping Animals &amp; Xül &amp; Messorem beer label art | Craft Beer Artwork</title>'+
  '<img alt="8th Trip Around the Sun beer label: jetpack" src="'+file+'-label-1024x609.jpg">'+
  '<img alt="8th Trip Around the Sun can beside a hazy beer" src="'+file+'-can.jpg">'+
  '<img alt="8th Trip Around the Sun beer label: alternate" src="'+file+'-ddh-label.jpg">'+
  '<img alt="Other product can" src="'+file+'-bottle.jpg">'+
  '<img alt="8th Trip Around the Sun beer label: fake" src="https://example.org'+file+'-label.jpg">';
 async function testCollab(target=name,credit='',source=menu,html=page,have:MediaCandidate[]=[]){
  return directoryImages([source],target,credit,have,undefined,async url=>{
   if(url===gallery+'/wp-sitemap.xml')return {url,html:'<loc>'+gallery+'/wp-sitemap-posts-artwork-1.xml</loc>'};
   if(url===gallery+'/wp-sitemap-posts-artwork-1.xml')return {url,html:'<loc>'+art+'</loc>'};
   if(url===art)return {url,html};
   throw Error('Unexpected source');
  });
 }
 const both=await testCollab();
 assert.deepEqual(both.map(m=>m.field),[6,7]);
 assert(both.every(m=>m.collaboration?.brewery==='Tripping Animals'&&m.manualConfirmation&&m.productScoped));
 assert.equal((await testCollab(name,brand)).length,2);
 assert.deepEqual((await testCollab(name,'',menu,page,[both[0]])).map(m=>m.field),[7]);
 assert.deepEqual((await testCollab(name,'',menu,page,[both[1]])).map(m=>m.field),[6]);
 assert.equal((await testCollab(name,'Different Brewing')).length,0);
 assert.equal((await testCollab('8th Trip Around the Sun',brand)).length,0);
 for(const wrong of ['Messorem','XUL & Other','XUL & XUL','Messorem & XUL & Other']){
  assert.deepEqual(await testCollab(name.replace('Messorem & XUL',wrong)),[]);
 }
 for(const bad of [{...menu,url:menu.url.replace('messorem-','')},{...menu,label:menu.label.replace('Xul','')},{...menu,url:menu.url.replace('beermenus.com','jiuhuar.com')},{...menu,snippet:'Another Brewery + Messorem + Xul'}]){
  assert.deepEqual(await testCollab(name,'',bad),[]);
 }
 for(const bad of [page.replace(' &amp; Xül',''),page.replace('Xül','Other'),page.replace('8th Trip','9th Trip'),page.replace('Tripping Animals','Different'),page.replace('Messorem','Messorem &amp; Other')]){
  assert.deepEqual(await testCollab(name,'',menu,bad),[]);
 }
 const label={kind:'flat-label',identity:'matched',name:'8th Trip Around the Sun',brewery:'Tripping Animals'};
 assert.equal(reviewedProductImage(both[0],label,true,name,'')?.vision?.identity,'matched');
 assert.equal(reviewedProductImage(both[1],{...label,brewery:'',kind:'product-packaging',identity:'uncertain'},true,name,brand)?.vision?.identity,'uncertain');
 assert(!reviewedProductImage(both[0],label,true,name.replace('XUL','Another'),brand));
 assert(!reviewedProductImage(both[0],label,true,name,'Other'));
 for(const wrong of [{name:'7th Trip Around the Sun'},{brewery:'Other'},{name:'Fresh Hop 8th Trip Around the Sun'},{identity:'mismatch'}]){
  assert(!reviewedProductImage(both[0],{...label,...wrong},true,name,brand));
 }
}
const initial={...process.env},real=fetch;
try{
 Object.assign(process.env,{SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'research',TENCENT_TOKENHUB_API_KEY:'test-only',TENCENT_RESEARCH_MODEL:'deepseek/deepseek-flash',SYSTEM_ASSISTANT_IMAGE_MODEL:'deepseek/deepseek-flash',BEER_IMAGE_VISION_ENABLED:'true',TENCENT_SEARCHPRO_API_KEY:'search-only'});
 const compressedPage=(body:string)=>new Response(gzipSync(body),{headers:{'Content-Type':'application/xml','Content-Encoding':'gzip'}});
 const reader=createPublicPageReader();
 globalThis.fetch=async()=>compressedPage('<urlset>compressible</urlset>');
 assert.equal((await reader('https://publisher.org/sitemap.xml',undefined,'sitemap')).html,'<urlset>compressible</urlset>');
 globalThis.fetch=async()=>compressedPage('a'.repeat(2000001));
 await assert.rejects(()=>reader('https://publisher.org/sitemap.xml',undefined,'sitemap'),/来源网页过大/);
 const solid=async(background:string,width=720)=>sharp({create:{width,height:720,channels:3,background}}).png().toBuffer();
 const green=await solid('#168738'),blue=await solid('#015599'),tiny=await solid('red',30);
 let models=0,downloads=0;
 globalThis.fetch=async(url,opts)=>{
  if(String(url).includes('tokenhub.tencentmaas.com')){
   models++;
   const b=JSON.parse(String(opts?.body)),urls=b.messages[1].content.filter((x:any)=>x.type==='image_url');
   assert.equal(b.model,'deepseek/deepseek-flash');assert.equal(urls.length,2);
   assert(urls.every((x:any)=>x.image_url.url.startsWith('data:image/jpeg;base64,')));
   return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({images:[{...verdict,id:1,kind:'flat-label'},{...verdict,id:2}]})}}]});
  }
  downloads++;
  if(String(url).includes('dead'))return new Response('',{status:404});
  return new Response(String(url).includes('tiny')?tiny:String(url).includes('can')?blue:green,{headers:{'Content-Type':'image/png'}});
 };
 const extra=(suffix:string):MediaCandidate=>({...poster,url:poster.url+'?'+suffix});
 const batch=await reviewCatalogImages([result[1],result[0],extra('duplicate'),extra('dead'),extra('tiny')],[],name,brand);
 assert.deepEqual(batch.mediaCandidates.map(m=>m.field),[6,7]);
 assert(batch.mediaCandidates.every(m=>m.width===720&&m.contentHash?.length===64&&m.vision?.identity==='matched'));
 assert.equal(models,1);assert.equal(downloads,5);assert.equal(batch.failures.length,2);
 const originalOutcome:SearchOutcome={status:'',mode:'searchpro',values:[name],sources:[],message:'',candidates:[],mediaCandidates:batch.mediaCandidates};
 const view=withImagePreviews(originalOutcome,'staffA','catalog');
 const label=view.mediaCandidates![0],previewId=label.previewId!;
 assert.match(previewId,/^[a-f0-9-]{36}$/);
 assert(!originalOutcome.mediaCandidates?.some(m=>m.previewId),'Only the response carries transient view IDs');
 assert.equal(reviewedImagePreview(previewId,'staffB','catalog'),undefined);
 assert.equal(reviewedImagePreview(previewId,'staffA','otherPermissions'),undefined);
 assert.deepEqual(reviewedImagePreview(previewId,'staffA','catalog')?.bytes,green);
 assert(!cachedReviewedImage({...label,url:poster.url+'?different-source'}));
 assert(!cachedReviewedImage({...label,sourceUrl:'https://other.example'}));
 const snap=await fetchReviewedImage(label.url,label.sourceUrl,true,label);
 assert.deepEqual(snap.bytes,green);assert.equal(downloads,5,'Saving uses exactly the reviewed bytes');
 const now=Date.now;
 try{
  Date.now=()=>now()+11*60*1000;
  assert(!reviewedImagePreview(previewId,'staffA','catalog'));
  assert(!cachedReviewedImage(label));
  await assert.rejects(()=>fetchReviewedImage(label.url,label.sourceUrl,true,label,async()=>blue),/来源图片已变化/);
 }finally{Date.now=now;}
 const narrow=await sharp({create:{width:150,height:300,channels:3,background:'#00aa12'}}).png().toBuffer();
 const padded=await sharp(narrow).extend({left:75,right:75,background:'white'}).png().toBuffer();
 globalThis.fetch=async(url,opts)=>{
  if(String(url).includes('tokenhub.tencentmaas.com')){
   const images=JSON.parse(String(opts?.body)).messages[1].content.filter((x:any)=>x.type==='image_url');
   assert.equal(images.length,1);
   return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({images:[{...verdict,id:1}]})}}]});
  }
  return new Response(String(url).includes('padded')?padded:narrow,{headers:{'Content-Type':'image/png'}});
 };
 const repeated=await reviewCatalogImages([extra('padded'),extra('original')],[],name,brand);
 assert.deepEqual(repeated.mediaCandidates.map(m=>m.width),[150]);
 assert.equal(repeated.mediaCandidates[0].vision?.identity,'matched');
 const gallery=(variant:string):MediaCandidate=>({...poster,url:'https://images.brewery.com/0123456789abceff01234567-'+variant+'.jpg'});
 let squareCalls=0;
 const large=await solid('#168738',610),square=await sharp(large).resize(400,400,{fit:'cover'}).png().toBuffer();
 globalThis.fetch=async(url,options)=>{
  if(String(url).includes('tokenhub.tencentmaas.com')){
   const request=JSON.parse(String(options!.body));squareCalls=request.messages[1].content.filter((item:any)=>item.type==='image_url').length;
   return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({images:[{...verdict,id:1}]})}}]});
  }
  return new Response(String(url).includes('-lg.')?large:square,{headers:{'content-type':'image/png'}});
 };
 const cropped=await reviewCatalogImages([gallery('lg'),gallery('sq')],[],name,brand);
 assert.equal(squareCalls,1);assert.equal(cropped.mediaCandidates.length,1);assert.equal(cropped.mediaCandidates[0].url,gallery('lg').url);
 assert.equal(published[0].smallerRendition,cdn+'?format=500w');
 const originalUrl=published[0].url,backupUrl=cdn+'?format=500w';
 const portrait=await sharp({create:{width:500,height:750,channels:3,background:'#00aa12'}}).jpeg().toBuffer();
 const attempts:string[]=[];
 const reviewPhoto=async(m:MediaCandidate=published[0],stop?:AbortSignal)=>reviewCatalogImages([m],[],'Hudson Valley Subglitch Sour IPA','Hudson Valley',stop,undefined,true);
 globalThis.fetch=async url=>{
  attempts.push(String(url));
  if(String(url)===originalUrl)throw Object.assign(Error('simulated transfer reset'),{code:'ECONNRESET'});
  assert.equal(String(url),backupUrl);
  return new Response(portrait,{headers:{'content-type':'image/jpeg'}});
 };
 const fallback=await reviewPhoto();
 assert.deepEqual(attempts,[originalUrl,backupUrl]);
 assert.equal(fallback.mediaCandidates.length,1);
 const delivered=fallback.mediaCandidates[0];
 assert.deepEqual([delivered.url,delivered.width,delivered.height,delivered.vision?.status,delivered.manualConfirmation],[backupUrl,500,750,'skipped',true]);
 assert(!delivered.smallerRendition);
 assert.equal(cachedReviewedImage(delivered)?.size,portrait.length);
 for(const changed of [
  backupUrl.replace('ipa.jpg','wrong.jpg'),backupUrl.replace('images.squarespace-cdn.com','file1.jiuhuar.com'),
  backupUrl+'&crop=1',backupUrl.replace('500w','1000w'),backupUrl+'#other',
 ]){
  attempts.length=0;
  const blocked=await reviewPhoto({...published[0],smallerRendition:changed});
  assert.deepEqual(attempts,[originalUrl]);assert.equal(blocked.mediaCandidates.length,0);
 }
 assert(!discoverMedia(article.replace('ipa.jpg?format=500w','wrong.jpg?format=500w'),release,'Hudson Valley Subglitch Sour IPA',true,'Hudson Valley')[0].smallerRendition);
 const dismissed=new AbortController();
 for(const response of ['forbidden','rate','invalid','cancelled']){
  attempts.length=0;
  globalThis.fetch=async url=>{
   attempts.push(String(url));
   if(response==='cancelled'){dismissed.abort();throw Object.assign(Error('cancelled'),{code:'ECONNRESET'});}
   return new Response('invalid bytes',{status:response==='rate'?429:response==='forbidden'?403:200,headers:{'content-type':'image/jpeg'}});
  };
  if(response==='cancelled')await assert.rejects(()=>reviewPhoto(published[0],dismissed.signal),{name:'AbortError'});
  else assert.equal((await reviewPhoto()).mediaCandidates.length,0);
  assert.deepEqual(attempts,[originalUrl]);
 }
 const controller=new AbortController();controller.abort();
 await assert.rejects(()=>reviewCatalogImages([result[0]],[],name,brand,controller.signal),{name:'AbortError'});
 assert.equal(models,1);
 process.env.BEER_IMAGE_VISION_ENABLED='false';
 let text=0,searches=0;
 globalThis.fetch=async input=>{
  const url=String(input);
  if(url.includes('api.wsa.cloud.tencent.com')){searches++;return Response.json({Response:{Pages:[{...page,url:bannedPage},{...page,url:sourceUrl}]}});}
  if(url.includes('tokenhub.tencentmaas.com')){text++;throw new DOMException('provider secret','TimeoutError');}
  assert.equal(url,sourceUrl);
  return new Response(html,{headers:{'Content-Type':'text/html'}});
 };
 const outcome=await searchBeer({name,hints:{brewery:brand}},[]);
 assert.equal(text,1);assert.equal(searches,5);assert.equal(outcome.review?.identity,'missing');
 assert.match(outcome.message,/文字模型/);assert.equal(outcome.values[1],'');
 assert.deepEqual(outcome.mediaCandidates?.map(m=>m.field),[6,7]);assert(!JSON.stringify(outcome).includes('provider secret'));
 process.env.BEER_IMAGE_VISION_ENABLED='true';
 // HTTP 200 can contain missing fields or malformed model output. Never
 // treat it as a verified identity, and keep the two image queries.
 for(const failAt of [1,2])for(const broken of ['{"unverified name":',JSON.stringify({identity:'matched',name:'Wrong release',fields:null})]){
  let textCalls=0,imageCalls=0,queries=0;
  globalThis.fetch=async(input,options)=>{
   const url=String(input);
   if(url.includes('api.wsa.cloud.tencent.com')){
    assert(!String(options?.body).includes('Wrong release'));queries++;
    return Response.json({Response:{Pages:[{...page,url:sourceUrl}]}});
   }
   if(url.includes('tokenhub.tencentmaas.com')){
    const request=JSON.parse(String(options?.body));
    if(Array.isArray(request.messages.at(-1).content)){
     imageCalls++;
     const inputs=request.messages.at(-1).content.filter((c:any)=>c.type==='image_url');
     return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({images:inputs.map((_:unknown,i:number)=>({
      id:i+1,kind:i?'product-packaging':'flat-label',identity:'matched',name:'Breaking Bud',brewery:'Knee Deep Brewing Co.'}))})}}]});
    }
    textCalls++;
    const valid=JSON.stringify({identity:'matched',name,brewery:brand,fields:[]});
    return Response.json({choices:[{message:{content:textCalls===failAt?broken:valid}}]});
   }
   if(url===sourceUrl)return new Response(html,{headers:{'Content-Type':'text/html'}});
   return new Response(url.includes('can')?blue:green,{headers:{'Content-Type':'image/png'}});
  };
  const safe=await searchBeer({name,hints:{brewery:brand}},[]);
  assert.equal(safe.review?.identity,'missing');assert.equal(safe.values[1],'');
  assert.match(safe.message,/格式无效/);assert.equal(textCalls,failAt);assert.equal(imageCalls,1);
  assert.equal(safe.review?.mediaSearch?.details?.queries.length,2);assert(queries>=5&&queries<=6);
  assert.deepEqual(safe.mediaCandidates?.map(m=>m.field),[6,7]);
  assert(safe.mediaCandidates!.every(m=>m.manualConfirmation&&m.vision?.status==='reviewed'));
  assert(!JSON.stringify(safe).includes('Wrong release'));
 }
 // Exhaustion at extraction or verification must not discard named photos,
 // leak a provider message or trigger a second attempt on the same account.
 for(const [status,code,failAt] of [[402,'',1],[402,'403004',2],[429,'',1],[403,'401008',1]] as const){
  let modelCalls=0;
  globalThis.fetch=async(input,options)=>{
   const url=String(input);
   if(url.includes('api.wsa.cloud.tencent.com'))return Response.json({Response:{Pages:[{...page,url:bannedPage},{...page,url:sourceUrl,pics:[{caption:'photo',origin_url:'https://images.brewery.com/weak.jpg'}]}]}});
   if(url.includes('tokenhub.tencentmaas.com')){
    modelCalls++;
    assert(!String(options?.body).includes('image_url'));
    if(modelCalls===failAt)return Response.json({error:{code,message:'secret-provider-message'}},{status});
    return Response.json({choices:[{message:{content:JSON.stringify({identity:'matched',name,brewery:brand,fields:[]})}}]});
   }
   if(url===sourceUrl)return new Response(html,{headers:{'Content-Type':'text/html'}});
   assert(!url.includes('weak.jpg'));
   return new Response(url.includes('can')?blue:green,{headers:{'Content-Type':'image/png'}});
  };
  const fallback=await searchBeer({name,hints:{brewery:brand}},[]);
  assert.equal(modelCalls,failAt);
  assert.match(fallback.message,/模型额度/);
  assert.equal(fallback.review?.identity,'missing');
  assert.equal(fallback.values[1],'');
  assert.deepEqual(fallback.mediaCandidates?.map(m=>m.field),[6,7]);
  assert(fallback.mediaCandidates!.every(m=>m.manualConfirmation&&m.vision?.status==='skipped'&&!!cachedReviewedImage(m)));
  assert(withImagePreviews(fallback,'u1','allowed').mediaCandidates!.every(m=>m.previewId));
  assert(!JSON.stringify(fallback).includes('secret-provider-message'));
 }
 assert.equal(outcome.searchPro?.pages.length,1);
}finally{globalThis.fetch=real;process.env=initial;}
await import('./catalog-label-archive.test');
console.log('PASS: source exclusions, redirects, edition isolation, compact published names, separate images, visual verification, deduplication, cancellation and text outage.');
