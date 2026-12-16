import {archivePage,menuConfirmsArtwork} from './catalog-label-archive';
import {createPublicPageReader} from './public-product-page';
import {publicSourceUrl,breweryOfficialHosts} from './catalog-media-sources';
import {creditedImageName,imageBrandName,conflictingImageEdition} from './catalog-image-identity';
import {imageNameCore,normalizeIdentity,imageStyleOnly} from './catalog-research-plan';
import {decodeMediaText,discoverMedia,productTextMatches,type MediaCandidate,type ProductSourceEvidence,type PublicPageReader} from './catalog-media';

// Use published links only. No guessed beer IDs, filenames or product slugs.
// Neither directory is a text source or an alternative rating provider.
const artwork='https://craftbeerartwork.com';
const breweryIndex=/^\/beer\/profile\/(\d+)\/?$/;
const host=(u:URL)=>u.hostname.replace(/^www\./,'');
const directoryReader=createPublicPageReader({acceptUrl:(url,start)=>{
 const u=new URL(url),original=new URL(start);
 if(u.origin==='https://trippinganimals.com')return url===start&&!u.search&&!u.hash&&
   (u.pathname==='/sitemap.xml'||/^\/beer\/[a-z0-9-]+\/$/.test(u.pathname));
 return archivePage(url,start)||host(u)===host(original)&&(
  u.origin===artwork&&/^\/(?:wp-sitemap(?:-posts-artwork-\d+)?\.xml|artwork\/[a-z0-9-]+\/?)$/.test(u.pathname)||
  host(u)==='beeradvocate.com'&&/^\/beer\/profile\/\d+(?:\/\d+)?\/?$/.test(u.pathname));
}});
const title=(html:string)=>decodeMediaText(html.match(/<title\b[^>]*>([^<]{1,500})<\/title>/i)?.[1]||'').trim();
const same=(a:string,b:string)=>!!normalizeIdentity(a)&&normalizeIdentity(a)===normalizeIdentity(b);
const namedProduct=(name:string,brand:string)=>creditedImageName(name,brand)||imageNameCore(name);
const distinctive=(value:string)=>normalizeIdentity(value).length>=6&&/[a-z]{3}/i.test(value)&&
 !/^(?:(?:new england|west coast|american|hazy|pale|india|double|imperial|milk|sour|german|dry hopped|craft) )*(?:ipa|ale|lager|beer|stout|porter|pilsner)$/i.test(value);
const locs=(xml:string,pattern:RegExp)=>(xml.match(/<loc>[^<]{1,350}<\/loc>/gi)||[]).flatMap(tag=>{
 const value=decodeMediaText(tag.slice(5,-6).trim());
 if(!publicSourceUrl(value))return [];
 const url=new URL(value);
 return url.origin===artwork&&!url.search&&!url.hash&&pattern.test(url.pathname)?[url.href]:[];
});

// Only this publisher's public list of URLs is cached. Never store the
// search, user, article bodies or accepted candidates in the shared index.
const indexes=new WeakMap<PublicPageReader,{until:number;urls:string[]}>();
async function artworkIndex(read:PublicPageReader,signal:AbortSignal){
 const cached=indexes.get(read);
 if(cached&&cached.until>Date.now())return cached.urls;
 const root=artwork+'/wp-sitemap.xml';
 const index=await read(root,signal,'sitemap');if(index.url!==root)return [];
 const lists=[...new Set(locs(index.html,/^\/wp-sitemap-posts-artwork-\d+\.xml$/))].slice(0,3);
 const groups=await Promise.allSettled(lists.map(async link=>{
  const page=await read(link,signal,'sitemap');
  return page.url===link?locs(page.html,/^\/artwork\/[a-z0-9-]+\/?$/).slice(0,2500):[];
 }));
 signal.throwIfAborted();
 const urls=[...new Set(groups.flatMap(g=>g.status==='fulfilled'?g.value:[]))];
 const complete=urls.length&&groups.every(g=>g.status==='fulfilled');
 indexes.set(read,{until:Date.now()+(complete?21600000:120000),urls});
 return urls;
}
// A collaboration can list its guest brewers in a different order from
// the catalog. Require the entire guest list as well as a distinct lead.
// The menu listing's heading and product slug must agree independently of
// the artwork publisher, including every word and version of the name.
function listedCollaboration(pages:ProductSourceEvidence[],name:string,brand:string){
 const request=name.normalize('NFKC').match(/^(.{6,130}?)\s+\(([^()]{3,120})\s+collab(?:oration)?\)$/i);
 if(!request||!distinctive(request[1])||imageStyleOnly(request[1]))return;
 const product=request[1].trim(),partners=request[2].split(/\s+&\s+/).map(s=>s.trim());
 if(partners.length>2||partners.some(p=>!/[a-z]{3}/i.test(p))||new Set(partners.map(normalizeIdentity)).size!==partners.length)return;
 const credits=new Map<string,string>();
 for(const page of pages){
  if(!publicSourceUrl(page.url))continue;
  const u=new URL(page.url),slug=u.pathname.match(/^\/beers\/\d+-([a-z0-9-]+)\/?$/i)?.[1];
  if(host(u)!=='beermenus.com'||!slug)continue;
  const lead=page.snippet.trim().match(/^([^+]{3,70}?)\s+\+\s+/)?.[1];
  if(!lead||!/[a-z]{3}/i.test(lead)||partners.some(p=>same(p,lead)))continue;
  if(![partners,partners.slice().reverse()].some(order=>{
   const full=[lead,...order,product].join(' ');
   return same(page.label,full)&&same(slug,full);
  }))continue;
  credits.set(normalizeIdentity(lead),lead);
 }
 if(credits.size!==1)return;
 const brewery=[...credits.values()][0];
 if(brand&&!same(brand,brewery))return;
 return {requested:name,product,brewery,partners};
}
type Collaboration=NonNullable<MediaCandidate['collaboration']>;
function collaborationMedia(page:{url:string;html:string},byline:string,collaboration:Collaboration){
 const {product,brewery,partners}=collaboration;
 const [lead,...guests]=byline.split(/\s+&\s+/).map(s=>s.trim());
 if(!same(lead,brewery)||guests.length!==partners.length||!partners.every(p=>guests.some(g=>same(g,p))))return [];
 const entries=discoverMedia(page.html,page.url,product,true,brewery).filter(m=>{
  const u=new URL(m.url);
  if(u.origin!==artwork||u.search||u.hash||!m.productScoped||conflictingImageEdition(m.label,product))return false;
  const file=u.pathname.match(/^\/wp-content\/uploads\/\d{4}\/\d{2}\/([a-z0-9-]+)-(label|can|bottle)(?:-\d+x\d+)?\.(?:jpe?g|png|webp)$/i);
  if(!file||!same(file[1],product))return false;
  const caption=m.field===6?m.label.match(/^(.+?) beer label:/i):m.label.match(/^(.+?) (can|bottle)\b/i);
  return !!caption&&same(caption[1],product)&&file[2]===(m.field===6?'label':caption[2]?.toLowerCase());
 });
 // Two published sizes of one asset give the reader a fallback. It
 // compares decoded pixels before sending anything to the review model.
 return ([6,7] as const).flatMap(field=>entries.filter(m=>m.field===field).slice(0,2))
  .map(m=>({...m,collaboration,label:m.label+' · '+[brewery,...partners].join(' / ')}));
}
// The publisher's primary can is sometimes lazy-loaded without an alt.
// Its surrounding rail advertises unrelated beers. Only pair a single
// primary check-in with its labelled artwork; never follow the check-in.
function pairedCan(html:string,label:MediaCandidate,product:string,brand:string):MediaCandidate[]{
 const sections=[...html.matchAll(/<div\b[^<>]{0,400}\sid="cba-artwork-can"[^<>]{0,200}>/gi)];
 if(sections.length!==1)return [];
 const block=html.slice(sections[0].index!+sections[0][0].length).split(/<\/div>|<section\b/i,1)[0];
 const links=[...block.matchAll(/<a\s+class="cba-can-checkin"\s+href="https:\/\/untappd\.com\/(?:c|user\/[\w-]+\/checkin)\/\d+"[^<>]{0,250}>\s*(<img\b[^<>]{1,2400}>)/gi)];
 if(links.length!==1)return [];
 const img=links[0][1],urls=[...img.matchAll(/\sdata-src="([^"]{1,400})"/gi)];
 if(urls.length!==1||!/\salt=""/i.test(img))return [];
 const url=urls[0][1];
 if(!/^https:\/\/craftbeerartwork\.com\/wp-content\/uploads\/\d{4}\/\d{2}\/[a-z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(url)||
  url===label.url||conflictingImageEdition(url.split('/').pop()!,product))return [];
 return [{field:7,kind:'product-photo',status:'needs_review',manualConfirmation:true,productScoped:true,
  url,sourceUrl:label.sourceUrl,label:brand+' '+product+' can',artworkLabel:label.url}];
}
// An independently credited artwork can lead to the brewery's own
// package photo. A directory item is never a license to invent a slug.
async function breweryCan(brand:string,product:string,read:PublicPageReader,signal:AbortSignal){
 const site='https://trippinganimals.com';
 if(!same(brand,'Tripping Animals')||!breweryOfficialHosts(brand).includes('trippinganimals.com'))return;
 const root=site+'/sitemap.xml',listing=await read(root,signal,'sitemap');
 if(listing.url!==root)return;
 const links=new Set<string>();
 for(const m of listing.html.matchAll(/<loc>(https:\/\/trippinganimals\.com\/beer\/([a-z0-9-]+)\/)<\/loc>/gi)){
  if(same(m[2],product))links.add(m[1]);
 }
 if(links.size!==1)return;
 const url=[...links][0],page=await read(url,signal);
 if(page.url!==url||!same(title(page.html),product+' | '+brand))return;
 const primary=discoverMedia(page.html,url,product,true,brand).filter(m=>{
  const image=new URL(m.url),file=image.pathname.match(/^\/tripping-animals\/cans_([a-z0-9_-]+)_distro\.png$/i);
  return m.field===7&&image.origin==='https://cooler-images.arryved.com'&&!!file&&same(file[1],product)&&
    !image.hash&&/^\?width=\d+&height=\d+$/.test(image.search)&&productTextMatches(m.label,brand);
 });
 if(primary.length===1)return {...primary[0],label:brand+' '+product+' · 酒厂罐图',brewerySource:true};
}
async function artworkMedia(name:string,brand:string,read:PublicPageReader,signal:AbortSignal,collaboration?:Collaboration){
 const product=collaboration?.product||namedProduct(name,brand);
 if(!distinctive(product)||brand&&!/[a-z]{3}/i.test(brand)||!brand&&(normalizeIdentity(product).length<10||!product.includes(' ')))return [];
 const urls=await artworkIndex(read,signal);
 const exact=urls.filter(url=>same(new URL(url).pathname.split('/')[2],product));
 if(exact.length!==1)return [];
 const page=await read(exact[0],signal);
 if(page.url!==exact[0])return [];
 const credit=title(page.html).match(/^(.+?)\s+[–—-]\s+(.+?) beer label art\s*\|/i);
 if(!credit||!same(credit[1],product))return [];
 if(collaboration)return collaborationMedia(page,credit[2],collaboration);
 const printed=imageBrandName(credit[2]);
 const needsCredit=!brand;
 brand=brand||printed;
 if(!same(printed,brand))return [];
 // A page also advertises other labels and different versions of this beer.
 // Require the exact primary image credit, not the surrounding page title.
 const labels=discoverMedia(page.html,page.url,name,true,brand).filter(m=>{
  const u=new URL(m.url),alt=m.label.match(/^(.+?) beer label from ([^:]+)(?::|$)/i);
  return m.field===6&&u.origin===artwork&&u.pathname.startsWith('/wp-content/uploads/')&&
   !!alt&&same(alt[1],product)&&same(imageBrandName(alt[2]),brand);
 }).slice(0,1);
 if(!labels.length)return [];
 const photos=pairedCan(page.html,labels[0],product,brand);
 // Both publishers use their own scope and one shared deadline. Waiting
 // for the corroborating credit first can starve the official package page.
 const [approved,official]=await Promise.all([
  needsCredit?menuConfirmsArtwork(product,brand,read,signal):true,
  photos.length?breweryCan(brand,product,read,signal).catch(()=>undefined):undefined,
 ]);
 if(!approved)return [];
 if(official)photos.unshift(official);
 return [...labels,...photos];
}

function breweryListing(pages:ProductSourceEvidence[],name:string,brand:string){
 for(const page of pages){
  if(!publicSourceUrl(page.url))continue;
  const u=new URL(page.url),id=u.pathname.match(breweryIndex)?.[1];
  if(!id||host(u)!=='beeradvocate.com'||u.search||u.hash)continue;
  const brewery=imageBrandName(page.label.split('|')[0].trim());
  if(!/[a-z]{3}/i.test(brewery)||brand&&/[a-z]/i.test(brand)&&!same(brand,brewery))continue;
  // When the brewery field is missing, insist on the entire printed credit
  // at the start of the requested product, separate from the beer name.
  const product=creditedImageName(name,brewery)||(same(brand,brewery)?imageNameCore(name):'');
  if(distinctive(product))return {url:u.href,id,brewery,product};
 }
}
// A search result may link directly to a beer absent from the public
// brewery list. Require an exact structured credit, a brewery already
// present in the request, and just one matching numbered product.
type Profile={url:string;brewery:string;product:string};
function directProfile(pages:ProductSourceEvidence[],name:string,brand:string){
 const matches=new Map<string,Profile>();
 for(const page of pages){
  if(!publicSourceUrl(page.url))continue;
  const u=new URL(page.url);
  if(host(u)!=='beeradvocate.com'||u.search||u.hash||!/^\/beer\/profile\/\d+\/\d+\/?$/.test(u.pathname))continue;
  const fields=page.label.split('|').map(t=>t.trim());
  if(fields.length!==3||fields[2]!=='BeerAdvocate')continue;
  const brewery=imageBrandName(fields[1]);
  if(!/[a-z]{3}/i.test(brewery)||brand&&!same(brand,brewery))continue;
  const product=creditedImageName(name,brewery);
  if(!distinctive(product)||imageStyleOnly(product)||!same(product,fields[0])||conflictingImageEdition(fields[0],name))continue;
  matches.set(u.pathname.replace(/\/$/,''),{url:u.href,brewery,product});
 }
 if(matches.size===1)return [...matches.values()][0];
}
async function packaging(listing:NonNullable<ReturnType<typeof breweryListing>>,name:string,read:PublicPageReader,signal:AbortSignal){
 const {id,brewery,product}=listing;
 const page=await read(listing.url,signal),index=new URL(page.url);
 if(!publicSourceUrl(page.url)||host(index)!=='beeradvocate.com'||index.pathname.match(breweryIndex)?.[1]!==id||
    !same(imageBrandName(title(page.html).split('|')[0].trim()),brewery))return [];
 const links=new Set<string>();
 for(const m of page.html.matchAll(/<a\b[^>]*href=["']([^"']{1,350})["'][^>]*>([\s\S]{1,240}?)<\/a>/gi)){
  const text=decodeMediaText(m[2].replace(/<[^>]+>/g,'')).trim();
  if(!same(text,product)||conflictingImageEdition(text,name))continue;
  let u:URL;try{u=new URL(decodeMediaText(m[1]),page.url);}catch{continue;}
  if(publicSourceUrl(u.href)&&u.origin===index.origin&&!u.search&&!u.hash&&new RegExp('^/beer/profile/'+id+'/\\d+/?$').test(u.pathname))links.add(u.href);
 }
 if(links.size!==1)return [];
 return profileMedia({url:[...links][0],brewery,product},name,read,signal);
}
async function profileMedia({url:link,brewery,product}:Profile,name:string,read:PublicPageReader,signal:AbortSignal){
 const beer=await read(link,signal);
 if(!publicSourceUrl(beer.url))return [];
 const final=new URL(beer.url);
 if(host(final)!=='beeradvocate.com'||final.search||final.hash||
    final.pathname.replace(/\/$/,'')!==new URL(link).pathname.replace(/\/$/,''))return [];
 const [label,credit]=title(beer.html).split('|').map(t=>t.trim());
 if(!same(label,product)||!same(imageBrandName(credit||''),brewery))return [];
 const beerId=new URL(link).pathname.split('/')[4];
 return discoverMedia(beer.html,beer.url,name,true,brewery).filter(m=>{
  const u=new URL(m.url);
  return m.field===7&&u.origin==='https://cdn.beeradvocate.com'&&!u.search&&!u.hash&&same(m.label,product)&&
   new RegExp('^/im/sq/beers/\\d+/'+beerId+'-\\d+\\.(?:jpg|jpeg|png|webp)$','i').test(u.pathname);
 }).slice(0,1);
}

// For "Lead & Guest Product Imperial IPA" the primary brewery sometimes
// lists only the release name. Follow its published breadcrumb, then verify
// the guest from the release's own collaboration note. A different beer
// from the same brewery is only a route to the index, never an image source.
async function collaborationPhoto(pages:ProductSourceEvidence[],name:string,brand:string,read:PublicPageReader,signal:AbortSignal):Promise<MediaCandidate[]>{
 const input=name.match(/^([a-z\d .'-]{3,50}?)\s*&\s*([a-z\d .'-]{9,110}?)\s+((?:Imperial|Double) IPA)$/i);
 if(!input||brand&&!same(brand,input[1]))return [];
 const lead=input[1],rest=input[2];
 const refs=new Map<string,string>();
 for(const p of pages){
  if(!publicSourceUrl(p.url)||!same(imageBrandName(p.label),lead))continue;
  const u=new URL(p.url),id=u.pathname.match(/^\/beer\/profile\/(\d+)\/\d+\/?$/)?.[1];
  if(id&&host(u)==='beeradvocate.com'&&!u.search&&!u.hash)refs.set(id,p.url);
 }
 if(refs.size!==1)return [];
 const [[id,source]]=[...refs],entry=await read(source,signal);
 const start=new URL(entry.url);
 if(!publicSourceUrl(entry.url)||host(start)!=='beeradvocate.com'||!new RegExp('^/beer/profile/'+id+'/\\d+/?$').test(start.pathname))return [];
 const breadcrumb=[...entry.html.matchAll(/<a href="(\/beer\/profile\/\d+\/)" itemprop="item">\s*<span itemprop="name">([^<]{1,120})<\/span>/gi)]
  .find(m=>m[1]==='/beer/profile/'+id+'/'&&same(imageBrandName(decodeMediaText(m[2])),lead));
 if(!breadcrumb)return [];
 const indexUrl=new URL(breadcrumb[1],entry.url).href,index=await read(indexUrl,signal);
 if(index.url!==indexUrl||!same(imageBrandName(title(index.html).split('|')[0]),lead))return [];
 const releases=new Map<string,{product:string;guest:string}>();
 for(const m of index.html.matchAll(/<a href="(\/beer\/profile\/(\d+)\/\d+\/)"><b>([^<]{3,140})<\/b><\/a>/gi)){
  const product=decodeMediaText(m[3]).trim();
  if(m[2]!==id||!distinctive(product)||!rest.toLowerCase().endsWith(' '+product.toLowerCase()))continue;
  const guest=rest.slice(0,-product.length).trim();
  if(guest.length<3||same(guest,lead)||imageStyleOnly(guest))continue;
  // A shorter title may be a different beer (e.g. Fluctuation). Require
  // a separate complete credit before splitting the partner and product.
  if(pages.some(p=>publicSourceUrl(p.url)&&[' Brewery x ',' Brewing x ',' x '].some(join=>
    productTextMatches(p.label+' '+p.snippet.slice(0,3600),lead+join+guest+' Brewing')||
    productTextMatches(p.label+' '+p.snippet.slice(0,3600),lead+join+guest+' Brewery'))))
   releases.set(m[1],{product,guest});
 }
 if(releases.size!==1)return [];
 const [[path,{product,guest}]]=[...releases];
 const url=new URL(path,indexUrl).href,beer=await read(url,signal);
 const [release,credit]=title(beer.html).split('|').map(v=>v.trim());
 if(beer.url!==url||!same(release,product)||!same(imageBrandName(credit||''),lead))return [];
 const partner=beer.html.match(/class="st-notes-text">\s*Collaboration with ([^<]{3,120})<br/i)?.[1];
 const description=beer.html.match(/<meta name="description" content="([^"]{1,650})"/i)?.[1]||'';
 if(!partner||!same(imageBrandName(decodeMediaText(partner)),guest)||
   !/\b(?:Imperial|Double) IPA style beer brewed by\b/i.test(description))return [];
 const thumb=beer.html.match(/<img class="ba-thumb" src="(https:\/\/cdn\.beeradvocate\.com\/data\/rating_photos\/\d+\/\d+-[a-f\d]{32})-sq\.jpg"[^<>]{0,260} alt="([^"]+)"/i);
 const original=beer.html.match(/<meta property="og:image" content="([^"]{1,500})"/i)?.[1];
 if(!thumb||!same(decodeMediaText(thumb[2]),product)||!original||original!==thumb[1]+'-lg.jpg')return [];
 return [{field:7,kind:'product-photo',url:original,sourceUrl:url,label:release+' · '+lead+' / '+guest,
  productScoped:true,manualConfirmation:true,status:'needs_review',collaboration:{requested:name,product,brewery:lead,partners:[guest]}}];
}

export async function directoryImages(pages:ProductSourceEvidence[],name:string,brewery:string,existing:MediaCandidate[],signal?:AbortSignal,read:PublicPageReader=directoryReader){
 signal?.throwIfAborted();
 if(!pages.length||imageStyleOnly(name))return [];
 const budget=AbortSignal.timeout(16000),stop=signal?AbortSignal.any([signal,budget]):budget;
 const brand=imageBrandName(brewery),listing=breweryListing(pages,name,brand);
 const jobs:Promise<MediaCandidate[]>[]=[];
 if(!existing.some(m=>m.field===7)){
  const direct=directProfile(pages,name,brand);
  if(direct)jobs.push(profileMedia(direct,name,read,stop));
  else if(listing)jobs.push(packaging(listing,name,read,stop));
  else if(name.includes('&'))jobs.push(collaborationPhoto(pages,name,brand,read,stop));
 }
 const collaboration=listedCollaboration(pages,name,brand);
 if(!existing.some(m=>m.field===6)||collaboration&&!existing.some(m=>m.field===7)){
  jobs.push(artworkMedia(name,collaboration?.brewery||brand||listing?.brewery||'',read,stop,collaboration)
   .then(items=>items.filter(item=>!existing.some(prior=>prior.field===item.field))));
 }
 const results=await Promise.allSettled(jobs);
 signal?.throwIfAborted();
 return results.flatMap(r=>r.status==='fulfilled'?r.value:[]);
}
