import assert from 'node:assert/strict';
import {archiveCredit,archiveImages,archivePage,menuConfirmsArtwork} from '../lib/catalog-label-archive';
import {reviewedProductImage,namedOriginalForReview,reviewedPairedCan} from '../lib/catalog-image-review';
import {directoryImages} from '../lib/catalog-image-directories';
import {imageCanBeSaved} from '../lib/catalog-image-confirmation';
import {bilingualImageIdentity,canCollectProductSource,type PublicPageReader} from '../lib/catalog-media';
import {imageEditionName,isShopSource,printedShopLabel,shopLabel} from '../lib/catalog-shop-label';

const maker='River Walk',product='High Tide',name=maker+' '+product+' American IPA';
const pages=[{url:'https://shop.pub/products/high-tide',label:'High Tide IPA',snippet:'River Walk Beer Company High Tide IPA'}];
const credit={name,brand:maker,product};
assert.deepEqual(archiveCredit(pages,name,''),credit);
assert.deepEqual(archiveCredit(pages,name,'River Walk Brewing Company'),credit);
assert.deepEqual(archiveCredit([{...pages[0],url:'https://www.beeradvocate.com/beer/profile/123/',label:'River Walk Brewing',snippet:''}],name,''),credit);
assert.equal(archiveCredit([{...pages[0],snippet:'River Walker Beer Company High Tide'}],name,''),undefined);
assert.equal(archiveCredit([{...pages[0],url:'https://file1.jiuhuar.com/product'}],name,maker),undefined);
assert.equal(archiveCredit([],name,maker),undefined);
assert.equal(archiveCredit(pages,name.replace('High Tide','Double High Tide'),''),undefined);
assert.equal(archiveCredit(pages,'River Walk Double High Tide Double West Coast IPA',maker)?.product,'Double High Tide');
assert.equal(archiveCredit(pages,'River Walk High Tide 2026',maker)?.product,'High Tide 2026');
for(const invalid of ['IPA','River Walk IPA','River Walk','River Walk Amber x Noon','High Tide (Cloud Collab)','High Tide 13812345678','a@x.org','https://www.site.org']){
 assert.equal(archiveCredit(pages,invalid,maker),undefined,invalid);
}
const menu='https://www.beermenus.com',q=menu+'/search?q=High+Tide',path='/beers/4242-river-walk-high-tide';
const page=menu+path,art=page+'/label',cdn='https://d2sochvv0rudri.cloudfront.net/beer_labels/4242/',asset='river-walk-high-tide-1.jpg';
const list='<a href="'+path+'">River Walk High Tide</a><a href="/beers/3434-river-walk-double-high-tide">River Walk Double High Tide</a>';
const detail='<title>River Walk High Tide - Where to Buy Near Me - BeerMenus</title><h1>River Walk High Tide</h1>'+
 '<a href="/breweries/5678-river-walk-beer-company-ca">River Walk Beer Company (CA)</a>'+
 '<a class="beer-label-img" href="'+path+'/label"><img alt="River Walk High Tide beer" src="'+cdn+'thumb_'+asset+'" /></a>';
const original='<title>Photo of River Walk High Tide beer Label</title><meta property="og:image" content="https://www.beermenus.com/logo.png">'+
 '<img src="'+cdn+asset+'"><img src="https://d2sochvv0rudri.cloudfront.net/beer_labels/5678/wrong.jpg">';
const g='https://brewing.com/labels/?q=High+Tide',id='26001001002345',file='https://brewing.com/wp-content/uploads/labels/'+id+'.jpg';
const card='<a href="https://www.ttbonline.gov/colasonline/viewColaDetails.do?action=publicFormDisplay&#038;ttbid='+id+'">'+
 '<img data-name="High Tide" data-brewery="River Walk Brewery" src="'+file+'" alt="Label: High Tide" width="900" height="600"></a>';
const fixtures:Record<string,string>={[q]:list,[page]:detail,[art]:original,[g]:card};
for(const url of Object.keys(fixtures))assert(archivePage(url,url));
for(const u of [q+'&q=Other',g+'#fragment',page+'?junk=1',page+'/bad',art.replace('www.',''),q.replace('www.beermenus.com','jiuhuar.com'),g.replace('brewing.com','127.0.0.1'),g.replace('https:','http:')]){
 assert(!archivePage(u,u),u);
 assert(!archivePage(u,g),u);
}
assert(!archivePage(art,page));
async function lookup(changes:Record<string,string>={},redirect='',request=name,brand=maker){
 const calls:string[]=[];
 const read:PublicPageReader=async(url,signal)=>{
  calls.push(url);assert(signal&&!signal.aborted);
  if(!(url in fixtures))throw Error('not published');
  return {url:url===redirect?'https://cdn.jiuhuar.com/elsewhere':url,html:changes[url]??fixtures[url]};
 };
 const result=await archiveImages(pages,request,brand,[],undefined,async (u,s)=>u.startsWith('https://beer-bee.com/')?{url:u,html:''}:read(u,s));
 assert(calls.length<=4&&calls.every(url=>url in fixtures),'Only published links and bounded directory queries');
 return result;
}
const [flat,scan]=await lookup();
assert.deepEqual([flat.url,scan.url],[file,cdn+asset]);
assert([flat,scan].every(m=>m.field===6&&m.kind==='product-art'&&m.manualConfirmation&&m.productScoped&&imageCanBeSaved(m)));
assert(!namedOriginalForReview(scan));
const withStyle=list+'<a href="/beers/9137-river-walk-high-tide-ipa">River Walk High Tide IPA</a>';
assert.equal((await lookup({[q]:withStyle}))[1]?.url,cdn+asset);
const visual={kind:'flat-label',name:product,brewery:maker,identity:'matched'};
assert.equal(reviewedProductImage(scan,visual,true,name,maker)?.field,6);
for(const refuse of [{identity:'uncertain'},{identity:'mismatch'},{kind:'product-packaging'},{kind:'reject'},{kind:'brewery-logo'},{name:'River Walk',brewery:'River Walk'},{brewery:'Wrong'},{brewery:''},{name:'Double High Tide'},{name:'High Tide 2024'}]){
 assert(!reviewedProductImage(scan,{...visual,...refuse},true,name,maker),JSON.stringify(refuse));
}
for(const [url,broken] of [
 [q,list+list.replaceAll('4242','1111')],[q,list.replace('4242','abc')],[q,list.replace('high-tide','other-release')],
 [q,list.replace('High Tide','High Tide 2025')],[q,list.replace(path,'https://file1.jiuhuar.com'+path)],
 [page,detail.replace('River Walk Beer Company','Same Brand')],[page,detail.replace('walk-beer-company','wrong')],
 [page,detail.replace('<h1>','<h1>Fresh Hop ')],[page,detail.replace('thumb_','logo_')],[page,detail.replace('thumb_'+asset,'thumb_brewery-1.jpg')],[page,detail.replace('/label"','/fake"')],
 [page,detail.replace('4242/thumb','1234/thumb')],[page,detail.replace('High Tide beer','High Tide DDH beer')],
 [art,original.replace('High Tide','High Tide Anniversary')],[art,original.replace('4242','2121')],
 [art,original.replace('cloudfront.net','file1.jiuhuar.com')],[art,original.replace(asset,'different.jpg')],
 [art,original.replace('src="','src="https://other.site/bad.png" src="')],
]){
 assert.deepEqual((await lookup({[url]:broken})).map(m=>m.url),[file],url);
}
for(const broken of [
 card.replace('River Walk Brewery','Another Brewery'),card.replace('High Tide','Double High Tide'),card.replace('Label:','Keg collar:'),
 card.replace('Label:','Limited Edition:'),card.replace(id,'12345001001234'),card.replace('900','128'),card.replace(file,'https://jiuhuar.com/beer.png'),
 card+card.replaceAll(id,'26001001002346')
])assert.deepEqual((await lookup({[g]:broken})).map(m=>m.url),[cdn+asset]);
for(const url of Object.keys(fixtures))assert.equal((await lookup({},url)).length,1);
assert.deepEqual(await lookup({},'',name,'Conflicting Brewery'),[]);
assert.deepEqual(await archiveImages(pages,name,maker,[],undefined,async()=>{throw Error('offline')}),[]);
const cancel=new AbortController();
await assert.rejects(()=>archiveImages(pages,name,maker,[],cancel.signal,async()=>{cancel.abort();throw Error('cancelled')}),{name:'AbortError'});
const stopped=AbortSignal.abort();
await assert.rejects(()=>archiveImages(pages,name,maker,[],stopped,async()=>{throw Error('must not read')}),{name:'AbortError'});

// A standalone release with no brewer needs two exact, independent publishers.
const standalone='Hidden Harbor',origin='https://craftbeerartwork.com',link=origin+'/artwork/hidden-harbor/';
const map=origin+'/wp-sitemap-posts-artwork-1.xml',src=origin+'/wp-content/uploads/2026/01/harbor.jpg';
const artwork='<title>Hidden Harbor – River Walk beer label art | Craft Beer Artwork</title><img src="'+src+'" alt="Hidden Harbor beer label from River Walk: water">';
const replace=(s:string)=>s.replaceAll('High+Tide','Hidden+Harbor').replaceAll('High Tide',standalone).replaceAll('high-tide','hidden-harbor');
const paired:Record<string,string>={
 [origin+'/wp-sitemap.xml']:'<loc>'+map+'</loc>',[map]:'<loc>'+link+'</loc>',[link]:artwork,
 [replace(q)]:replace(list),[replace(page)]:replace(detail),
};
const verify:PublicPageReader=async url=>({url,html:paired[url]||''});
assert(await menuConfirmsArtwork(standalone,maker,verify,AbortSignal.timeout(1000)));
assert.deepEqual((await directoryImages(pages,standalone,'',[],undefined,verify)).map(m=>m.url),[src]);
const canUrl=origin+'/wp-content/uploads/2026/01/package.jpg';
const primary='<div class="art" id="cba-artwork-can"><p><a class="cba-can-checkin" href="https://untappd.com/c/718" target="_blank">'+
 '<img data-lazyloaded="1" src="data:image/svg+xml;base64,AA" data-src="'+canUrl+'" alt="" /></a></p></div>';
paired[link]=artwork+primary;
const [beerLabel,beerCan]=await directoryImages(pages,standalone,'',[],undefined,verify);
assert.equal(beerCan?.url,canUrl);
assert.equal(beerCan.artworkLabel,beerLabel.url);
assert(!namedOriginalForReview(beerCan));
const accepted=reviewedProductImage(beerLabel,{...visual,name:standalone},true,standalone,maker);
assert(!reviewedProductImage(beerLabel,{...visual,name:standalone,brewery:'Conflicting Brewery'},true,standalone,''));
const verdict={kind:'product-packaging',identity:'uncertain',sameLabel:1,name:'',brewery:'',reason:'罐上蓝色锚和小船的位置相同'};
const uncertain=reviewedPairedCan(beerCan,verdict,[accepted],standalone);
assert(uncertain?.manualConfirmation&&uncertain.vision?.identity==='uncertain'&&uncertain.vision.name==='');
assert.equal(reviewedPairedCan(beerCan,{...verdict,name:standalone,brewery:maker,identity:'matched'},[accepted],standalone)?.vision?.identity,'matched');
for(const change of [{identity:'mismatch'},{identity:''},{kind:'flat-label'},{kind:'reject'},{sameLabel:2},{sameLabel:0},{reason:''},
 {name:'Other Product'},{name:'Double Hidden Harbor'},{year:'2026'},{brewery:'Another Brewer'}]){
 assert(!reviewedPairedCan(beerCan,{...verdict,...change},[accepted],standalone));
}
assert(!reviewedPairedCan(beerCan,verdict,[undefined],standalone));
assert(!reviewedPairedCan(beerCan,verdict,[{...accepted!,sourceUrl:page}],standalone));
assert(!reviewedPairedCan(beerCan,verdict,[{...accepted!,vision:{...accepted!.vision!,identity:'uncertain'}}],standalone));
for(const edition of ['Hidden Harbor 2026','Double Hidden Harbor','Hidden Harbor DDH'])assert(!reviewedPairedCan(beerCan,verdict,[accepted],edition));
for(const wrong of [primary+primary,primary.replace('artwork-can','rail'),primary.replace('package.jpg','other-edition-double.jpg'),
 primary.replace('alt=""','alt="Other"'),primary.replace('untappd.com','file1.jiuhuar.com'),primary.replace(origin,'https://file1.jiuhuar.com')]){
 paired[link]=artwork+wrong;
 assert.deepEqual((await directoryImages(pages,standalone,'',[],undefined,verify)).map(m=>m.url),[src]);
}
paired[replace(page)]=replace(detail).replace('River Walk Beer Company','Other Brewer');
assert.deepEqual(await directoryImages(pages,standalone,'',[],undefined,verify),[]);
const shopHost='https://beer-bee.com',search=shopHost+'/?s=River+Walk+Double+High+Tide';
const target='River Walk Double High Tide Double West Coast IPA';
const regular=shopHost+'/product/river-walk-high-tide/',double=shopHost+'/product/river-walk-double-high-tide/';
const photo=shopHost+'/wp-content/uploads/sites/23/2026/04/river-walk-double-high-tide-can.jpg';
const catalog='<a href="'+regular+'">ordinary</a><a href="'+double+'">double</a>';
const pageBody='<title>River Walk Double High Tide (Can) - Beer Bee</title><meta property="og:image" content="'+photo+'">'+
 '<img class="wp-post-image" alt="Double High Tide" data-src="'+photo+'"><img alt="High Tide" class="woocommerce_thumbnail" src="wrong.jpg">';
const retail=async (listing=catalog,contents=pageBody,destination=double)=>{
 const visited:string[]=[];
 const items=await archiveImages(pages,target,maker,[flat],undefined,async u=>{
  visited.push(u);
  if(u===search)return {url:u,html:listing};
  if(u!==double)throw Error('unexpected product link');
  return {url:destination,html:contents};
 });
 assert(visited.length<=2&&visited.every(u=>archivePage(u,u)&&(u===search||u===double)));
 return items;
};
const [packageImage]=await retail();
assert.equal(packageImage.url,photo);
assert.equal(packageImage.field,7);
assert(!namedOriginalForReview(packageImage));
const doublePrint={...visual,kind:'product-packaging',name:'Double High Tide'};
assert(reviewedProductImage(packageImage,doublePrint,true,target,'')?.manualConfirmation);
for(const changed of [{name:'High Tide'},{name:'Triple High Tide'},{identity:'uncertain'},{kind:'flat-label'},{brewery:'River Town'},{brewery:''}]){
 assert(!reviewedProductImage(packageImage,{...doublePrint,...changed},true,target,''));
}
assert.deepEqual(await retail(catalog.replace(double,regular)),[]);
assert.deepEqual(await retail(catalog,pageBody,regular),[]);
for(const html of [pageBody.replace('Double High Tide','High Tide'),pageBody.replace('alt="Double','alt="Triple'),
 pageBody.replace('wp-post-image','logo'),pageBody.replace(photo,photo+'?other'),pageBody.replaceAll(shopHost,'https://file1.jiuhuar.com'),pageBody+pageBody]){
 assert.deepEqual(await retail(catalog,html),[]);
}
assert(!archivePage(search+'&s=wrong',search));
assert(!archivePage(double,search));
assert(!archivePage(double+'#other',double+'#other'));

// An official, explicitly listed package may be used alongside the
// secondary photograph. A redirect, wrong image or failed credit cannot.
const mill='https://trippinganimals.com',release=mill+'/beer/hidden-harbor/';
const officialCan='https://cooler-images.arryved.com/tripping-animals/cans_HiddenHarbor_distro.png?width=1300&height=1800';
const tripping=(v:string)=>v.replaceAll('River Walk Beer Company','Tripping Animals Brewing').replaceAll('River Walk','Tripping Animals')
 .replaceAll('river-walk-beer-company','tripping-animals-brewing').replaceAll('river-walk','tripping-animals');
const beerPage='<title>Hidden Harbor | Tripping Animals</title><meta property="og:title" content="Hidden Harbor | Tripping Animals">'+
 '<meta property="og:image" content="'+officialCan+'"><meta property="og:image:alt" content="Three beers from Tripping Animals Brewing">';
const records:Record<string,string>={
 [origin+'/wp-sitemap.xml']:paired[origin+'/wp-sitemap.xml'],[map]:paired[map],[link]:tripping(artwork+primary),
 [replace(q)]:tripping(replace(list)),[tripping(replace(page))]:tripping(replace(detail)),
 [mill+'/sitemap.xml']:'<loc>'+release+'</loc>',[release]:beerPage,
};
const originalCan=async (override:Record<string,string>={})=>directoryImages(pages,standalone,'',[],undefined,async url=>({url,html:override[url]??records[url]??''}));
assert.deepEqual((await originalCan()).map(m=>m.url),[src,officialCan,canUrl]);
for(const wrong of [
 {[release]:beerPage.replace('HiddenHarbor','Harbor')},{[release]:beerPage.replaceAll('Hidden Harbor','Double Hidden Harbor')},
 {[release]:beerPage.replace('cooler-images.arryved.com','file1.jiuhuar.com')},{[mill+'/sitemap.xml']:'<loc>'+release+'ipa</loc>'}
])assert.deepEqual((await originalCan(wrong)).map(m=>m.url),[src,canUrl]);
assert.deepEqual(await originalCan({[replace(q)]:''}),[]);

// Follow the publisher's own links, never a guessed brewery/beer ID.
const ba='https://www.beeradvocate.com/beer/profile/234/',entry=ba+'100/',published=ba+'200/';
const doubleName='River Walk & Sunny Bay Hidden Harbor Imperial IPA';
const searchResults=[
 {url:entry,label:'River Walk Brewery',snippet:''},
 {url:'https://shop.pub/ipa',label:'Brewery credits',snippet:'River Walk Brewery x Sunny Bay Brewing Company'},
];
const stem='https://cdn.beeradvocate.com/data/rating_photos/1/80-'+'b'.repeat(32);
const catalogIndex='<title>River Walk Brewery | NY | Beers | BeerAdvocate</title>'+
 '<a href="/beer/profile/234/199/"><b>Harbor</b></a><a href="/beer/profile/234/200/"><b>Hidden Harbor</b></a>';
const breweryRef='<a href="/beer/profile/234/" itemprop="item"><span itemprop="name">River Walk Brewery</span></a>';
const releaseBody='<title>Hidden Harbor | River Walk Brewery | BeerAdvocate</title>'+
 '<meta name="description" content="Hidden Harbor is a Hazy Imperial IPA style beer brewed by River Walk Brewery">'+
 '<div class="st-notes-text">Collaboration with Sunny Bay Brewing Co.<br /></div>'+
 '<img class="ba-thumb" src="'+stem+'-sq.jpg" width="400" height="400" alt="Hidden Harbor">'+
 '<meta property="og:image" content="'+stem+'-lg.jpg">';
async function collaborating(changes:Record<string,string>={},results=searchResults){
 const sitemap:Record<string,string>={[entry]:breweryRef,[ba]:catalogIndex,[published]:releaseBody,...changes};
 return directoryImages(results,doubleName,'',[flat],undefined,async url=>({url,html:sitemap[url]||''}));
}
const [together]=await collaborating();
assert.equal(together.url,stem+'-lg.jpg');
assert.deepEqual(together.collaboration?.partners,['Sunny Bay']);
const both={kind:'product-packaging',name:'Hidden Harbor',brewery:'River Walk / Sunny Bay',identity:'matched'};
assert.equal(reviewedProductImage(together,both,true,doubleName,'')?.vision?.identity,'matched');
assert(!reviewedProductImage(together,{...both,brewery:'River Walk / Another'},true,doubleName,''));
assert.deepEqual(await collaborating({},searchResults.slice(0,1)),[]);
for(const [key,html] of [
 [entry,breweryRef.replace('/234/','/235/')],[entry,breweryRef.replace('River Walk','Walk')],
 [ba,catalogIndex.replace('Hidden Harbor','HDHC Hidden Harbor')],[ba,catalogIndex+catalogIndex.replace('/200/','/250/')],
 [published,releaseBody.replace('Sunny Bay','Evening')],[published,releaseBody.replace('Hazy Imperial','American')],
 [published,releaseBody.replace('Hidden Harbor |','Harbor |')],[published,releaseBody.replace('-lg.jpg','-bad.jpg')],
 [published,releaseBody.replace('cdn.beeradvocate.com','file1.jiuhuar.com')],
])assert.deepEqual(await collaborating({[key]:html}),[]);

const printBase='https://www.beersyndicate.com',printSearch=printBase+'/app/Beer?SearchString=Hidden+Harbor';
const issue='23116001000691',issuePath='/app/Beer/Details/998?currentFilter=Hidden%20Harbor';
const printURL=printBase+issuePath,wrap=printBase+'/images/beerLabels/label_thumb_'+issue+'_front.jpg';
const row='<tr><td><a href="'+issuePath+'"><img src="\\images\\beerLabels\\label_thumb_'+issue+'_front.jpg"></a></td>'+
 '<td><strong><a href="'+issuePath+'">Hidden Harbor</a></strong><strong>Brewed By: </strong>'+
 '<a href="/app/Place/Details/234">River Walk Brewery, LLC</a></td></tr>';
const detailBody='<title>Hidden Harbor - Beer Syndicate</title><img src="'+wrap+'" itemprop="image" alt="Hidden Harbor April 2023">'+
 '<h1>Beer Profile</h1> Hidden Harbor is brewed by River Walk Brewery, LLC in New York.';
const print=async (list=row,description=detailBody,redirect='')=>{
 const events:string[]=[];
 const results=await archiveImages(searchResults,doubleName,'',[together],undefined,async url=>{
  events.push(url);
  return {url:redirect||url,html:url===printSearch?list:url===printURL?description:''};
 });
 assert(events.length<=2&&events.every(u=>archivePage(u,u)&&(u===printSearch||u===printURL)));
 return results;
};
const [jointLabel]=await print();
assert.equal(jointLabel.url,wrap);
assert(!namedOriginalForReview(jointLabel));
assert(reviewedProductImage(jointLabel,{...both,kind:'flat-label'},true,doubleName,''));
assert(!reviewedProductImage(jointLabel,{...both,kind:'flat-label',brewery:'River Walk'},true,doubleName,''));
for(const wrong of [row.replace('River Walk','Walk'),row.replace('Hidden Harbor','Harbor'),row.replace('_front','_back'),
 row.replace('998','999'),row.replaceAll('Hidden%20Harbor','Harbor'),row.replace('River Walk','Another Brewery')]){
 assert.deepEqual(await print(wrong),[]);
}
for(const wrong of [detailBody.replace('April','Limited Edition April'),detailBody.replace('_front','_back'),
 detailBody.replace(issue,'24000000000000'),detailBody.replace('April 2023',''),detailBody.replace('Beer Profile','Beer Profile Keg'),
 detailBody.replace('River Walk Brewery','Another Brewery'),detailBody.replace(wrap,'https://file1.jiuhuar.com/label.jpg')]){
 assert.deepEqual(await print(row,wrong),[]);
}
assert.deepEqual(await print(row,detailBody,'https://other.pub'),[]);
assert(!archivePage(printSearch+'&more=1',printSearch+'&more=1'));
assert(!archivePage(printURL,printSearch));

// The same publisher sometimes omits its English brand in a search
// snippet. Keep both the exact product URL and the Chinese credit.
const bilingual={url:'https://truemanbrewing.com/beers/summer-harvest',label:'夏收 · Summer Harvest',snippet:'夏收 · Summer Harvest 楚门津酿。'};
assert(canCollectProductSource(bilingual,'Summer Harvest','Trueman Brewing Co.'));
for(const change of [{url:bilingual.url+'-double'},{url:bilingual.url.replace('trueman','another')},{label:'Other Harvest'},{snippet:'商品列表'}]){
 assert(!canCollectProductSource({...bilingual,...change},'Summer Harvest','Trueman Brewing Co.'));
}
assert(!canCollectProductSource(bilingual,'Summer Harvest','Another Maker'));
const officialCider={url:'https://truemanbrewing.com/beers/apple-harvest',label:'金秋西打 · Apple Harvest',snippet:'金秋西打 · Apple Harvest 楚门津酿。其他产品……'};
for(const query of ['金秋西打','楚门 金秋西打','楚门津酿 金秋 西打','Apple Harvest']){
 assert.deepEqual(bilingualImageIdentity([officialCider],query,'楚门津酿'),{name:'Apple Harvest',brewery:'Trueman Brewing'});
}
for(const query of ['金秋','金秋西打 2026','别家 金秋西打','金秋西打 帝国','Double Apple Harvest']){
 assert(!bilingualImageIdentity([officialCider],query,'楚门津酿'));
}
for(const brand of ['','另一个酒厂','待核实'])assert(!bilingualImageIdentity([officialCider],'金秋西打',brand));
for(const change of [{url:officialCider.url+'-dry'},{url:officialCider.url.replace('.com','.com.example')},{snippet:'其他商品 '+officialCider.snippet},{snippet:officialCider.label+' 另一家酒厂 楚门津酿'}]){
 assert(!bilingualImageIdentity([{...officialCider,...change}],'金秋西打','楚门津酿'));
}
const second={url:officialCider.url+'-dry',label:officialCider.label+' Dry',snippet:officialCider.label+' Dry 楚门津酿。'};
assert(!bilingualImageIdentity([officialCider,second],'金秋西打','楚门津酿'));
const dessert={url:'https://truemanbrewing.com/beers/snow-ice-cream-cider',label:'雪峰冰激凌西打 · Snow Ice Cream Cider',snippet:'雪峰冰激凌西打 · Snow Ice Cream Cider 楚门津酿。'};
assert.equal(bilingualImageIdentity([dessert],'楚门 雪峰 冰淇淋西打','楚门津酿')?.name,'Snow Ice Cream Cider');
assert(!bilingualImageIdentity([dessert],'楚门 雪峰 草莓冰淇淋西打','楚门津酿'));
const vintage={...officialCider,label:'金秋西打2024 · Apple Harvest',snippet:'金秋西打2024 · Apple Harvest 楚门津酿。'};
assert(!bilingualImageIdentity([vintage],'金秋西打2024','楚门津酿'));
const officialArt={...flat,sourceUrl:officialCider.url+'/',label:officialCider.label,productScoped:true};
const makerBoth={...visual,name:'Apple Harvest',brewery:'TRUEMAN BREWING 楚门津酿'};
assert.equal(reviewedProductImage(officialArt,makerBoth,true,'Apple Harvest','Trueman Brewing')?.vision?.identity,'matched');
assert(!reviewedProductImage(officialArt,{...makerBoth,brewery:'Another Brewing 楚门津酿'},true,'Apple Harvest','Trueman Brewing'));
assert(!reviewedProductImage(officialArt,{...makerBoth,name:'Double Apple Harvest'},true,'Apple Harvest','Trueman Brewing'));

const store='https://detail.youzan.com/show/goods?alias=abcdefghij12345&from_source=gbox_seo';
const label='狸造 金杯咖啡2.0 帝国世涛';
const picture='https://img.yzcdn.cn/upload_files/2026/01/07/abcdefghijklmnopqrstuvwx.jpg';
const body='<title>'+label+' - 某精酿商店</title><meta property="og:image" content="'+picture+'?imageView2/2/w/260"/>'+
 '<img src="'+picture+'!middle.jpg" alt="'+label+' 商品图0"><img src="'+picture+'!mini.jpg" alt="'+label+' 商品缩略图0">';
const shop={url:store,label,snippet:''};
async function candidateFor(html=body,url=store,results=[shop],request=label,brewery='狸造精酿'){
 return shopLabel(results,request,brewery,AbortSignal.timeout(1000),async source=>{
  assert.equal(source,store);
  return {html,url};
 });
}
const primaryLabel=await candidateFor();
assert(primaryLabel&&primaryLabel.field===6&&primaryLabel.url===picture+'!middle.jpg'&&imageCanBeSaved(primaryLabel));
assert(!namedOriginalForReview(primaryLabel));
const correct={...visual,name:'金杯咖啡 2.0',brewery:'狸造',style:'帝国世涛'};
assert.equal(reviewedProductImage(primaryLabel,correct,true,label,'狸造精酿')?.vision?.identity,'matched');
for(const change of [{name:'金杯咖啡'},{name:'金杯咖啡20'},{name:'金杯咖啡3.0'},{style:''},{style:'世涛'},{year:'2019'},
 {kind:'reject'},{kind:'product-packaging'},{brewery:'狸猫'},{identity:'uncertain'},{identity:'mismatch'},{brewery:''}]){
 assert(!reviewedProductImage(primaryLabel,{...correct,...change},true,label,'狸造精酿'));
}
assert(!reviewedProductImage(primaryLabel,correct,false,label,'狸造精酿'));
assert(!await candidateFor(body,store,[shop],label,'狸猫'));
assert(!await candidateFor(body,store,[shop],label.replace('2.0','')));
assert(!await candidateFor(body,store,[shop,{...shop,url:store.replace('12345','54321')}]));
assert(!await candidateFor(body,store+'0'));
for(const bad of [body+body,body.replace('2.0','3.0'),body.replace('商品图0','商品图1'),body.replace('og:image','og:logo'),
 body.replace('abcdefghij','xxxxxxxxxx'),body.replaceAll('img.yzcdn.cn','file1.jiuhuar.com'),body.replace('!middle','!small')]){
 assert(!await candidateFor(bad));
}
for(const url of [store.replace('detail.','api.'),store.replace('https:','http:'),store+'&alias=123456789012',store+'#x',store.replace('youzan.com','youzan.com.example.org')]){
 assert(!isShopSource(url));
 assert(!await candidateFor(body,url,[{...shop,url}]));
}
const saved=imageEditionName('聊天记录','双倍IPA');
assert.equal(saved,'聊天记录 双倍IPA');
assert(printedShopLabel(saved,'顽啤猴','聊天记录','Naughty Monkey','双倍 IPA'));
assert(!printedShopLabel(saved,'顽啤猴','聊天记录','Naughty Monkey','三倍IPA'));
assert(!printedShopLabel('聊天记录','顽啤猴','聊天记录','Naughty Monkey','双倍IPA'));
assert(!printedShopLabel(saved,'顽啤猴','聊天记录','Another Monkey','双倍IPA'));
for(const original of [label,'示例桶陈','示例酒名 三倍IPA','示例酒名世涛','A Proper Name','双倍干投','示例酒名 2026']){
 assert.equal(imageEditionName(original,'双倍IPA'),original);
}
for(const style of ['待分类','待核实','双倍IPA 2026','美式IPA',''])assert.equal(imageEditionName('聊天记录',style),'聊天记录');
await assert.rejects(()=>shopLabel([shop],label,'狸造',stopped),{name:'AbortError'});
console.log('PASS: Chinese bilingual credits, exact product covers and visible brewery, style and edition checks.');
console.log('PASS: independent label links, brewery and release checks, image verdicts, timeouts and cancellation.');
