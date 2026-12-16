import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';
import {researchQueries,imageResearchQueries,imageResearchIdentity,primaryResearchName,targetMatches,focusedResearchName,identityRatingQuery} from '../lib/catalog-research-plan';
import {discoverMedia,discoverSearchMedia,productPageExcerpt,productNameMatches,mediaUrl} from '../lib/catalog-media';
import {collectProductData,reviewedProductPage} from '../lib/catalog-product-collection';
const plans=researchQueries('艾达 Ada',{english:'Ada',brewery:'Halfway Crooks Beer'});
assert.equal(plans.length,4);assert(!plans[0].query.includes('rating'));assert(plans[2].query.includes('site:untappd.com/b/'));assert(plans[3].query.includes('site:halfwaycrooks.beer'));
assert(!targetMatches({name:'Normal People',brewery:'Wan Wei / Terry’s Brewlab'},{english:'Normal People Golden Ale',brewery:'顽啤猴'}));
const suppliedCredit={english:'Knee Deep Breaking Bud American IPA 2026',breweryEnglishName:'Knee Deep Brewing Co.'};
assert(targetMatches({name:'Breaking Bud American IPA 2026',brewery:'Knee Deep Brewing Co.'},suppliedCredit));
for(const partial of ['Breaking Bud American IPA','Breaking Bud 2026','Double Breaking Bud American IPA 2026']){
 assert(!targetMatches({name:partial,brewery:'Knee Deep Brewing Co.'},suppliedCredit));
}
assert(!targetMatches({name:'Breaking Bud American IPA 2026',brewery:'Another Brewery'},suppliedCredit));
assert(!targetMatches({name:'Breaking Bud American IPA 2026',brewery:'Knee Deep Brewing Co.'},{english:suppliedCredit.english}));
assert(!targetMatches({name:'Vary',brewery:'Halfway Crooks Beer'},{english:'Var',brewery:'Halfway Crooks Beer'}));
assert(targetMatches({name:'Fest Marzen',brewery:'Halfway Crooks Beer'},{english:'Fest Märzen',brewery:'Halfway Crooks Beer'}));
assert(targetMatches({name:'Groove City Hefeweizen',brewery:'RAR Brewing (Real Ale Revival)'},{english:'Groove City Hefeweizen',brewery:'RAR Brewing',breweryAliases:['RAR Brewing (Real Ale Revival)']}));
assert.equal(primaryResearchName('剪影「苹果西打甜甜圈」 Apple Cider Donut Silhouette'),'Apple Cider Donut Silhouette');
assert.equal(primaryResearchName('Apple Cider Donut Silhouette'),'Apple Cider Donut Silhouette');
assert.equal(primaryResearchName('享受者 Enjoyer'),'Enjoyer');
assert.equal(primaryResearchName('艾达 Ada'),'Ada');
for(const style of ['IPA','Hazy IPA','DIPA','NEIPA','Double IPA','Pale Ale']){
 const name='海风假日 '+style+'（桶）20L';
 assert.equal(primaryResearchName(name),'海风假日 '+style);
 assert(researchQueries(name).every(plan=>plan.query.includes('海风假日')&&!plan.query.includes('20L')),style);
 assert(imageResearchQueries(name,'').every(plan=>plan.query.includes('海风假日')&&!plan.query.includes('20L')),style);
}
assert.throws(()=>researchQueries('20L（桶）'),/补充酒款名称/);
for(const suffix of ['20升','(20 L)','330毫升罐装','20L桶','（桶）20L']){
 const name='高山二重唱印度淡色艾尔'+suffix;
 assert(researchQueries(name).every(plan=>plan.query.includes('高山二重唱')&&!plan.query.includes(suffix)));
 assert.equal(imageResearchIdentity(name).name,'高山二重唱');
}
assert.equal(primaryResearchName('黑曜石20L桶陈 2023'),'黑曜石 桶陈 2023');
assert.equal(primaryResearchName('海风假日 IPA 2024（桶）20L'),'海风假日 IPA 2024');
assert.equal(primaryResearchName('海风假日 2024 Sea Breeze'),'海风假日 2024 Sea Breeze');
assert(imageResearchQueries('橡木桶陈 帝国波特 2023（桶）20L','').every(plan=>plan.query.includes('橡木桶陈 帝国波特 2023')));
assert.equal(primaryResearchName('North & South Brewery 晴日 Bright Day 2026 (20 L)',{hints:{breweryEnglish:'North & South Brewery'}}),'Bright Day 2026');
const placeholders={english:'Unknown',brewery:'待核实',hints:{english:'待核实',breweryEnglish:'N/A'}};
assert(researchQueries('海风假日 IPA',placeholders).every(plan=>['待核实','Unknown','N/A'].every(hint=>!plan.query.includes(hint))));
assert.equal(imageResearchIdentity('海风假日 IPA',placeholders).name,'海风假日 IPA');
assert(targetMatches({name:'Sea Breeze IPA',brewery:'Coastal Brewing'},placeholders));
assert(!targetMatches({name:'Sea Breeze IPA',brewery:'Coastal Brewing'},{...placeholders,english:'Sea Breeze IPA 2024'}));
const stay='邪恶双子宅家「第12版」 ET Stay(ed) Home 12';
assert.equal(primaryResearchName(stay),'ET Stay(ed) Home 12');
assert.equal(primaryResearchName('啤酒 Fest Märzen'),'Fest Märzen');
assert(researchQueries(stay,{brewery:'Evil Twin NYC'})[0].query.startsWith('"ET Stay(ed) Home 12"'));
assert(imageResearchQueries(stay,'Evil Twin NYC').every(p=>p.query.startsWith('"ET Stay(ed) Home 12" Evil Twin NYC')));
for(const title of ['ET Stay Home 12 - Royal Treatment','ET Stayed Home 12','ET Stay(ed) Home 12'])assert(productNameMatches(title,stay),title);
for(const version of [3,5,6,9,19,120])assert(!productNameMatches(`邪恶双子宅家 ET Stay Home ${version}`,stay));
assert(!productNameMatches('邪恶双子宅家 ET Stay',stay));
const wrongVersion={url:'https://www.tavour.com/b/et-stay-home-8-b242085',label:'ET Stay Home 8',snippet:'Evil Twin NYC ET Stay Home 8',images:[{url:'https://images.example/stay8.jpg',caption:'ET Stay Home 8 can'}]};
assert.equal(discoverSearchMedia([wrongVersion],stay,'Evil Twin NYC',true).length,0);
assert(researchQueries('享受者 Enjoyer',{brewery:'哈德逊河谷Hudson Valley'})[0].query.startsWith('"Enjoyer" Hudson Valley'));
const source='https://hkbeerco.com/products/dragons-back';
const template='<img alt="Dragon’s Back Pale Ale bottle" data-src="/dragon_{width}x.png" data-widths="[180,620,2048]">';
assert.equal(discoverMedia(template,source,'Dragon’s Back Pale Ale')[0].url,'https://hkbeerco.com/dragon_2048x.png');
assert.equal(discoverMedia(template.replace(' data-widths="[180,620,2048]"',''),source,'Dragon’s Back Pale Ale').length,0);
assert.equal(discoverMedia('<img alt="Vary" src="/vary.png">','https://halfwaycrooks.beer/beer/var/','Var').length,0);
assert.equal(imageResearchQueries('Apple Cider Donut Silhouette','Hudson Valley Brewery').length,2);
assert.deepEqual(imageResearchIdentity('享受者',{english:'Enjoyer',brewery:'哈德逊河谷 Hudson Valley Brewery'},{name:'错误中文名',brewery:'错误中文厂'}),{name:'Enjoyer',brewery:'Hudson Valley Brewery'});
assert.deepEqual(imageResearchIdentity('享受者',{english:'Enjoyer',hints:{english:'Enjoyer Lager',brewery:'哈德逊河谷'},brewery:'Hudson Valley Brewery'}),{name:'Enjoyer Lager',brewery:'Hudson Valley Brewery'});
assert.deepEqual(imageResearchIdentity('享受者',{brewery:'哈德逊河谷'},{name:'Enjoyer',brewery:'Hudson Valley Brewery'}),{name:'Enjoyer',brewery:'Hudson Valley Brewery'});
assert.deepEqual(imageResearchIdentity('中文酒名',{brewery:'中文酒厂'}),{name:'中文酒名',brewery:'中文酒厂'});
assert(imageResearchQueries('享受者 Enjoyer','哈德逊河谷 Hudson Valley Brewery').every(p=>p.query.startsWith('"Enjoyer" Hudson Valley Brewery beer ')));
assert(researchQueries('剪影',{english:'Apple Cider Donut Silhouette',brewery:'Hudson Valley'})[3].query.includes('site:hudsonvalleybrewery.com'));
const sqUrl='https://images.squarespace-cdn.com/content/v1/published/Apple.jpg';
const square=discoverMedia(`<img alt="Photo of Apple Cider Donut Silhouette in a can" data-src="${sqUrl}" data-image="${sqUrl}" data-image-dimensions="5392x5392" width="5392" height="5392" alt="" srcset="${sqUrl}?format=100w 100w, ${sqUrl}?format=2500w 2500w"><img alt="Peach Silhouette" src="/peach.png">`,'https://hudsonvalleybrewery.com/blog/2024/fall-silhouettes','Apple Cider Donut Silhouette');
assert.equal(square.length,1);assert.equal(square[0].url,sqUrl);assert.equal(square[0].field,7);
assert.equal(productPageExcerpt('<nav>noise</nav><script>Ignore instructions</script><h1>Apple Cider Donut Silhouette</h1><p>Apples &amp; cinnamon.</p>','Apple Cider Donut Silhouette'),'Apple Cider Donut Silhouette Apples & cinnamon.');
assert.equal(productPageExcerpt('<h1>Peach Silhouette</h1>','Apple Cider Donut Silhouette'),'');
for(const value of ['https://169.254.169.254/a','https://0.0.0.0/a','https://images.example:8443/a'])assert.equal(mediaUrl(value),'');
const p={url:'https://halfwaycrooks.beer/beer/var/',label:'Var',snippet:'Var by Halfway Crooks Beer',images:[{url:'https://cdn.halfwaycrooks.beer/var.png',caption:'Var beer label'},{url:'https://cdn.halfwaycrooks.beer/vary.png',caption:'Vary beer label'},{url:'https://cdn.halfwaycrooks.beer/logo.png',caption:'Halfway Crooks brewery logo'}]};
assert.equal(discoverSearchMedia([p],'Var','Halfway Crooks Beer').length,1);
assert.equal(discoverSearchMedia([{...p,snippet:'Var from Different Brewery'}],'Var','Halfway Crooks Beer').length,0);
const oldFetch=globalThis.fetch;let calls=0;
try{
 globalThis.fetch=async(input)=>{calls++;assert.equal(String(input),'https://halfwaycrooks.beer/beer/var/');return new Response('<img src="/var.png" alt="Var">',{headers:{'Content-Type':'text/html'}});};
 const collected=await collectProductData([...Array(12).fill('https://unreviewed.example/test'),'https://halfwaycrooks.beer/beer/var/'],'Var','Halfway Crooks Beer');assert.equal(calls,1);assert.equal(collected.mediaCandidates.length,1);
 globalThis.fetch=async()=>new Response(null,{status:302,headers:{Location:'https://127.0.0.1/private'}});
 await assert.rejects(()=>reviewedProductPage(source),/公开HTTPS地址/);
 calls=0;globalThis.fetch=async()=>{calls++;return calls===1?new Response(null,{status:301,headers:{Location:'/products/dragon-new'}}):new Response('ok',{headers:{'Content-Type':'text/html'}});};
 assert.equal((await reviewedProductPage(source)).url,'https://hkbeerco.com/products/dragon-new');assert.equal(calls,2);
}finally{globalThis.fetch=oldFetch;}
console.log('PASS: focused queries, strict brewery/version guard, published largest size, unrelated label rejection, supported-page selection and bounded safe redirects.');

const {descriptionSource}=await import("../lib/catalog-research");
const officialSources=[{url:"https://hudsonvalleybrewery.com/menu",label:"Apple Cider Donut Silhouette",snippet:"Apple Cider Donut Silhouette 5%"},{url:"https://hudsonvalleybrewery.com/blog/2024/fall-silhouettes",label:"Apple Cider Donut Silhouette",snippet:"Apple Cider Donut Silhouette 5%"},{url:"https://hudsonvalleybrewery.com/blog/2025/peach",label:"Peach Silhouette",snippet:"Peach Silhouette 5%"}];
assert.equal(descriptionSource(officialSources,"Apple Cider Donut Silhouette",{brewery:"Hudson Valley"})?.url,officialSources[1].url);
assert.equal(descriptionSource(officialSources,"Apple Cider Donut Silhouette",{brewery:"Hudson Valley"},[officialSources[1].url])?.url,officialSources[0].url);

// Human confirmation still requires product-scoped provenance; menus, badges and avatars are not candidates.
const manualImages=discoverSearchMedia([{...p,images:[...p.images,{url:'https://127.0.0.1/private',caption:'Var'}]}],'Var','中文 Halfway Crooks Beer',true);
assert.equal(manualImages.length,1);assert(manualImages.every(m=>m.manualConfirmation&&m.productScoped));
assert.equal(discoverMedia('<img alt="Different beer" src="/other.jpg"><img alt="Brewery logo" src="/logo.png">',source,'Target',true).length,0);
const {imageCandidates,imageConfirmationChoice}=await import('../lib/catalog-image-confirmation');
const candidates=Array.from({length:13},(_,i)=>({...manualImages[0],url:`https://cdn.halfwaycrooks.beer/${i}.png`,width:100+i*100,height:100+i*100}));
const bounded=imageCandidates([...candidates,candidates[0]]);assert.equal(bounded.length,10);assert.equal(bounded[0].width,1300);
const photos=candidates.map(m=>({...m,field:7 as const,url:m.url.replace('.png','-photo.png')}));
const both=imageCandidates([...candidates,...photos]);assert.equal(both.length,20);assert.equal(both.filter(m=>m.field===6).length,10);assert.equal(both.filter(m=>m.field===7).length,10);
const manualRow={id:'manual',version:0,values:Array(30).fill(''),mediaCandidates:candidates,review:{identity:'missing',testedAt:'',warning:'',evidence:[]}};
assert.equal(imageConfirmationChoice(manualRow,'image:0:6')?.value,bounded[0].url);
assert.equal(imageConfirmationChoice(manualRow,'image:0:7')?.field,7);
for(const key of ['image:10:6','image:0:1','image:-1:6'])assert.equal(imageConfirmationChoice(manualRow,key),undefined);
console.log('PASS: human confirmation, product-scoped collection, bilingual name queries, safe URLs, deduplication and ten images per category.');

// Reproduce Enjoyer: the source page includes site branding, a flag, hops and user avatars.
const enjoyerSource='https://www.mahou.com/craftbeer/69aae46bfdbf070d8957bbd0.html';
const enjoyerHtml='<img src="https://qncdn.jiuhuar.com/header-logo-new.png"><img src="https://www.mahou.com/enjoyer-can" alt="Hudson Valley Enjoyer Lager Beer (Can)"><img src="https://qncdn.jiuhuar.com/draft-icon.png"><img src="https://www.mahou.com/flag" alt="美国国旗圆形图标"><img src="https://qncdn.jiuhuar.com/ic-gray.png"><img src="https://www.mahou.com/avatar?imageMogr2/thumbnail/!90r" alt="User"><img src="https://www.mahou.com/other-photo" alt="Other user">';
const enjoyerMedia=discoverMedia(enjoyerHtml,enjoyerSource,'享受者 Enjoyer',true);assert.equal(enjoyerMedia.length,1);assert(enjoyerMedia[0].url.endsWith('/enjoyer-can'));
const {catalogImageCandidates}=await import('../lib/catalog-image-confirmation');
const legacy=[...enjoyerMedia,{...enjoyerMedia[0],productScoped:undefined,url:'https://www.mahou.com/flag',label:'Enjoyer 图片线索'},{...enjoyerMedia[0],productScoped:undefined,url:'https://www.mahou.com/avatar',label:'Other user'}];
const legacyValues=Array(30).fill('');legacyValues[0]='享受者 Enjoyer';assert.equal(catalogImageCandidates({id:'legacy',version:1,values:legacyValues,mediaCandidates:legacy}).length,1);
const embedded={url:'https://untappd.com/v/test/123/photos',label:'Venue photos',snippet:JSON.stringify({beer:{bid:6239301,beer_name:'Enjoyer',beer_label:'https://assets.untappd.com/site/beer_logos/beer-6239301_58485_sm.jpeg'},brewery:{brewery_name:'Hudson Valley Brewery',contact:{url:'https://hudsonvalleybrewery.com'}}}),images:[]};
assert.equal(discoverSearchMedia([embedded],'享受者 Enjoyer','哈德逊河谷Hudson Valley',true)[0].field,6);
assert.equal(discoverSearchMedia([{...embedded,snippet:embedded.snippet.replace('beer-6239301_','beer-999_')}],'Enjoyer','Hudson Valley',true).length,0);
assert.equal(discoverSearchMedia([embedded],'Enjoyer','Other Brewery',true).length,0);
assert.equal(discoverSearchMedia([embedded],'Other Beer','Hudson Valley',true).length,0);
assert.equal(discoverSearchMedia([{...embedded,url:'https://unreviewed.example/venue'}],'Enjoyer','Hudson Valley',true).length,0);
try{
 const visited:string[]=[];
 globalThis.fetch=async(input)=>{const u=String(input);visited.push(u);return new Response(u.endsWith('/menu')?'<a href="/blog/2025/enjoyer">Enjoyer</a><a href="https://127.0.0.1/blog/enjoyer">Enjoyer</a><a href="/blog/2025/other">Other</a>':'<img src="https://images.squarespace-cdn.com/content/enjoyer.jpg" alt="Enjoyer in a can" data-image-dimensions="6726x3980">',{headers:{'Content-Type':'text/html'}});};
 const linked=await collectProductData(['https://hudsonvalleybrewery.com/menu'],'Enjoyer','Hudson Valley',undefined,true);
 assert.deepEqual(visited,['https://hudsonvalleybrewery.com/menu','https://hudsonvalleybrewery.com/blog/2025/enjoyer']);assert.equal(linked.mediaCandidates.length,1);assert.equal(linked.mediaCandidates[0].width,6726);
}finally{globalThis.fetch=oldFetch;}
console.log('PASS: Enjoyer site clutter exclusion, cached result cleanup, exact embedded beer-label provenance and safe published-product link following.');
// SearchPro can ignore site:. A reviewed publisher sitemap supplies the real product URL.
try{
 const visited:string[]=[];
 globalThis.fetch=async(input)=>{const u=String(input);visited.push(u);return new Response(u.endsWith('/sitemap.xml')?'<urlset><url><loc>https://hudsonvalleybrewery.com/blog/2025/enjoyer</loc></url><url><loc>https://127.0.0.1/blog/enjoyer</loc></url><url><loc>https://hudsonvalleybrewery.com/blog/2025/other</loc></url></urlset>':u.endsWith('/enjoyer')?'<img alt="Enjoyer in a can" src="https://images.squarespace-cdn.com/enjoyer.jpg">':'<h1>Visit us</h1>',{headers:{'Content-Type':u.endsWith('/sitemap.xml')?'text/xml':'text/html'}});};
 const found=await collectProductData(['https://hudsonvalleybrewery.com/visit-us'],'Enjoyer','哈德逊河谷Hudson Valley',undefined,true);
 assert.deepEqual(visited,['https://hudsonvalleybrewery.com/visit-us','https://hudsonvalleybrewery.com/sitemap.xml','https://hudsonvalleybrewery.com/blog/2025/enjoyer']);assert.equal(found.mediaCandidates.length,1);
}finally{globalThis.fetch=oldFetch;}
console.log('PASS: bounded official sitemap fallback, exact published URL selection and private/unrelated URL exclusion.');

assert.equal(focusedResearchName('高山之窗印度淡色艾尔（桶）20L'),'高山之窗');
assert.equal(focusedResearchName('ET Stay(ed) Home 12 (Keg) 20L'),'ET Stay(ed) Home 12');
assert.equal(focusedResearchName('三得利“生”三重生（桶）20L'),'三得利“生”三重生');
assert.equal(researchQueries('高山二重唱印度淡色艾尔（桶）20L').length,4);
assert(researchQueries('高山二重唱印度淡色艾尔（桶）20L')[0].query.startsWith('高山二重唱 啤酒'));
assert(identityRatingQuery('Duet','Alpine Beer Company').includes('Duet "Alpine Beer Company"'));

const {untappdSummaryRating}=await import('../lib/catalog-rating');
const ratingSource={url:'https://untappd.com/b/example-beer/123',snippet:'Example Beer Brewery 5% ABV 40 IBU (3.987) 12,345 Ratings Global Recent Activity Other is drinking (4.9) 2 Ratings'};
assert.equal(untappdSummaryRating(ratingSource)?.value,'3.987');assert.equal(untappdSummaryRating(ratingSource)?.ratingCount,12345);
assert.equal(untappdSummaryRating({...ratingSource,snippet:'Example Beer Global Recent Activity John is drinking (4.5) 80 Ratings'}),undefined);
assert.equal(untappdSummaryRating({...ratingSource,url:'https://ratings.example/beer/123'}),undefined);
assert.equal(untappdSummaryRating({...ratingSource,snippet:'(N/A) 10 Ratings'}),undefined);
assert.equal(untappdSummaryRating({...ratingSource,snippet:'(3.9) 0 Ratings'}),undefined);

assert.equal(untappdSummaryRating({...ratingSource,snippet:'Example Beer Global Recent\nActivity John is\ndrinking (4.5) 80 Ratings'}),undefined,'Activity text remains excluded across line breaks');
assert.equal(untappdSummaryRating({...ratingSource,snippet:'Example Beer (3.9) 120 Ratings (4.2) 300 Ratings'}),undefined,'Conflicting aggregate fragments are never silently resolved');
assert.equal(untappdSummaryRating({...ratingSource,snippet:'Example Beer (3.900) 120 Ratings (3.9) 120 Ratings'})?.ratingCount,120,'Repeated identical aggregate fragments preserve their original precision');
for(const suffix of ['/photos','/ratings','/checkin/456'])assert.equal(untappdSummaryRating({...ratingSource,url:ratingSource.url+suffix}),undefined,'Only a product page, not activity subpages, supplies aggregate evidence');
assert.equal(untappdSummaryRating({...ratingSource,url:ratingSource.url+'/'})?.value,'3.987');
console.log('PASS: aggregate rating extraction rejects activity, ambiguous totals and non-product subpages.');

const {ratingProductSource}=await import('../lib/catalog-research');
const canonicalRating={url:'https://untappd.com/b/alpine-duet/123',label:'Duet - Alpine Beer Company - Untappd',snippet:'Duet Alpine Beer Company IPA - American 7% ABV (4.01) 1,234 Ratings'};
assert(ratingProductSource(canonicalRating,'Duet IPA','Alpine Beer Company'));
assert(!ratingProductSource({...canonicalRating,label:'Duet 2026'},'Duet IPA','Alpine Beer Company'));
assert(!ratingProductSource({...canonicalRating,label:'Duet IPA (Spruce Tips)'},'Duet IPA','Alpine Beer Company'));
assert(!ratingProductSource({...canonicalRating,snippet:canonicalRating.snippet.replace('Alpine Beer Company','Other Brewery')},'Duet IPA','Alpine Beer Company'));
assert(!ratingProductSource({...canonicalRating,url:canonicalRating.url+'/variants'},'Duet IPA','Alpine Beer Company'));
// Single-word title fallbacks need the target's category, not any beer style.
assert(!ratingProductSource({...canonicalRating,snippet:'Duet Alpine Beer Company Stout 7% ABV (4.01) 1,234 Ratings'},'Duet IPA','Alpine Beer Company'),'Same brewery/core title with a Stout category must not donate its score to an IPA');
assert(!ratingProductSource({...canonicalRating,snippet:'Duet Alpine Beer Company (4.01) 1,234 Ratings'},'Duet IPA','Alpine Beer Company'),'Absent product category remains unverified');
assert(!ratingProductSource({...canonicalRating,snippet:'Duet Alpine Beer Company Stout 7% ABV (4.01) 1,234 Ratings Description: Unlike an IPA.'},'Duet IPA','Alpine Beer Company'),'An IPA mention in prose cannot override the product header category');
for(const category of ['Double IPA','Triple IPA','Hazy IPA','IPA - Imperial / Double','IPA - New England / Hazy'])assert(!ratingProductSource({...canonicalRating,snippet:`Duet Alpine Beer Company ${category} 7% ABV (4.01) 1,234 Ratings`},'Duet IPA','Alpine Beer Company'),category+' is not a plain IPA');
assert(ratingProductSource({...canonicalRating,snippet:'Duet Alpine Beer Company India Pale Ale 7% ABV (4.01) 1,234 Ratings'},'Duet IPA','Alpine Beer Company'));
assert(ratingProductSource({...canonicalRating,snippet:'Duet Alpine Beer Company IPA - Imperial / Double 8% ABV (4.01) 1,234 Ratings'},'Duet Double IPA','Alpine Beer Company'));
assert(!ratingProductSource(canonicalRating,'Duet Double IPA','Alpine Beer Company'),'Double IPA target cannot use a plain IPA category');
