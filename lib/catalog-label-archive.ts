import {createPublicPageReader} from './public-product-page';
import {publicSourceUrl} from './catalog-media-sources';
import {conflictingImageEdition,imageBrandName,imageFilenameText} from './catalog-image-identity';
import {imageNameCore,imageStyleOnly,normalizeIdentity} from './catalog-research-plan';
import {decodeMediaText,productTextMatches,unrelatedMedia,type MediaCandidate,type ProductSourceEvidence,type PublicPageReader} from './catalog-media';

const menu='https://www.beermenus.com';
const gallery='https://brewing.com';
const retailer='https://beer-bee.com';
const printIndex='https://www.beersyndicate.com';
export const isPrintSource=(source:string)=>/^https:\/\/www\.beersyndicate\.com\/app\/Beer\/Details\/\d+\?currentFilter=/.test(source);
export const isShopPackaging=(url:string)=>/^https:\/\/beer-bee\.com\/product\/[a-z0-9-]+\/$/.test(url);
export function archivePage(value:string,start:string){
 if(value!==start||!publicSourceUrl(value))return false;
 const u=new URL(value);
 if(u.hash)return false;
 if(u.origin===printIndex){
  const param=u.pathname==='/app/Beer'?'SearchString':isPrintSource(value)?'currentFilter':'';
  return !!param&&u.searchParams.size===1&&productText.test(u.searchParams.get(param)||'');
 }
 if(u.origin===retailer)return isShopPackaging(value)||u.pathname==='/'&&u.searchParams.size===1&&productText.test(u.searchParams.get('s')||'');
 if(u.origin===menu&&/^\/beers\/\d+-[a-z0-9-]+(?:\/label)?$/.test(u.pathname)&&!u.search)return true;
 return (u.origin===menu&&u.pathname==='/search'||u.origin===gallery&&u.pathname==='/labels/')&&
  u.searchParams.size===1&&productText.test(u.searchParams.get('q')||'');
}
const readArchive=createPublicPageReader({acceptUrl:archivePage});
const text=(value:string)=>decodeMediaText(value).replace(/&#160;|&nbsp;/gi,' ').replace(/\s+/g,' ').trim();
const key=(s:string)=>s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[\s.'’_-]+/g,' ').trim();
const same=(a:string,b:string)=>!!key(a)&&key(a)===key(b);
const title=(html:string)=>text(html.match(/<title\b[^>]*>([^<]{1,320})<\/title>/i)?.[1]||'');
const attribute=(tag:string,name:string)=>{
 const values=[...tag.matchAll(new RegExp('\\s'+name+'="([^"]{1,650})"','gi'))];
 return values.length===1?text(values[0][1]):'';
};
const productText=/^[a-z\d][a-z\d '’.-]{2,74}$/i;
type Credit={product:string;brand:string;name:string};
function validRelease(product:string,brand:string){
 return productText.test(product)&&productText.test(brand)&&normalizeIdentity(brand).length>=3&&
  normalizeIdentity(product).length>=4&&/[a-z]{3}/i.test(product)&&!imageStyleOnly(product)&&!imageStyleOnly(brand)&&
  !/\b(?:collab(?:oration)?|with|x|feat|www|https?)\b|\d{6,}|\.[a-z]{2,}\b/i.test(product);
}

// Only separate a brewery embedded in the input if it was supplied or a
// public result explicitly spells out the full credit and the complete beer.
// No arbitrary first-word split or translated/guessed brewery name.
export function archiveCredit(pages:ProductSourceEvidence[],name:string,brewery:string):Credit|undefined{
 const core=imageNameCore(name),words=core.split(/\s+/),brand=imageBrandName(brewery);
 const usable=pages.filter(p=>publicSourceUrl(p.url)&&!conflictingImageEdition(p.label,name));
 if(!usable.length||!productText.test(core)||imageStyleOnly(core))return;
 if(brand){
  const count=words.findIndex((_,i)=>same(words.slice(0,i+1).join(' '),brand))+1;
  if(!count&&!usable.some(p=>productTextMatches(p.label+' '+p.snippet.slice(0,1200),brand)))return;
  const product=words.slice(count).join(' ');
  if(validRelease(product,brand))return {brand,product,name};
  return;
 }
 const matches:Credit[]=[];
 for(let i=1;i<=Math.min(words.length-1,4);i++){
  const maker=words.slice(0,i).join(' '),product=words.slice(i).join(' ');
  if(!validRelease(product,maker))continue;
  const evidence=usable.some(p=>{
   const url=new URL(p.url);
   if(/^(?:www\.)?beeradvocate\.com$/.test(url.hostname)&&/^\/beer\/profile\/\d+\/?$/.test(url.pathname)&&
     same(imageBrandName(p.label.split('|')[0].trim()),maker))return true;
   const excerpt=p.label+' '+p.snippet.slice(0,1200);
   return ['Beer Company','Beer Co','Brewing Company','Brewing Co','Brewing','Brewery']
    .some(suffix=>productTextMatches(excerpt,maker+' '+suffix+' '+product));
  });
  if(evidence)matches.push({brand:maker,product,name});
 }
 if(matches.length===1)return matches[0];
}

function candidate(credit:Credit,sourceUrl:string,url:string):MediaCandidate{
 return {field:6,kind:'product-art',status:'needs_review',url,sourceUrl,
  label:credit.brand+' '+credit.product+' · beer label'+(isMenuArtwork(sourceUrl)?'（资料图，请核对包装版本）':''),productScoped:true,manualConfirmation:true};
}

// BeerMenus places a small thumbnail on its product page. Only the published
// /label link may supply the original. The two pages, both image references
// and the independent brewery byline all have to refer to the same beer.
async function menuProduct(credit:Credit,read:PublicPageReader,signal:AbortSignal){
 const {name,product,brand}=credit;
 const query=menu+'/search?'+new URLSearchParams({q:product});
 const list=await read(query,signal);
 if(list.url!==query)return;
 const expected=brand+' '+product;
 const names=[expected];
 if(/\bIPA$/i.test(name)&&!/\bIPA$/i.test(product))names.push(expected+' IPA');
 const matches=new Map<string,{path:string;id:string;release:string}>();
 for(const a of list.html.matchAll(/<a\b[^<>]{0,400}\shref="(\/beers\/(\d+)-([a-z0-9-]+))"[^<>]{0,300}>\s*([^<>]{1,180})<\/a>/gi)){
  const release=text(a[4]);
  if(!names.some(n=>same(n,release))||!same(a[3],release)||conflictingImageEdition(release,name))continue;
  matches.set(a[2],{path:a[1],id:a[2],release});
 }
 // Prefer an exact release over an optional appended style. Two IDs
 // at the same rank are ambiguous even when their titles agree.
 const results=[...matches.values()],exact=results.filter(m=>same(m.release,expected));
 const chosen=exact.length?exact:results;
 if(chosen.length!==1)return;
 const [{path,id,release}]=chosen;
 const page=await read(menu+path,signal);
 if(page.url!==menu+path||!same(title(page.html),release+' - Where to Buy Near Me - BeerMenus'))return;
 const heading=page.html.match(/<h1\b[^>]*>([^<]{1,180})<\/h1>/i);
 if(!heading||!same(text(heading[1]),release))return;
 const bylines=[...page.html.matchAll(/<a\b[^<>]{0,400}\shref="\/breweries\/\d+-([a-z0-9-]+)"[^<>]{0,300}>([^<>]{1,140})<\/a>/gi)];
 const verified=bylines.some(m=>{
  // A state in parentheses is part of the brewery link, not the product.
  const full=text(m[2]),maker=full.replace(/ \(([A-Z]{2})\)$/,'');
  return same(imageBrandName(maker),brand)&&same(m[1],full.replace(/[()]/g,''));
 });
 if(!verified)return;
 return {path,id,release,html:page.html};
}

// A second, independent publisher must identify the exact beer before
// an artwork credit can supply a missing brewery for image review only.
export async function menuConfirmsArtwork(product:string,brand:string,read:PublicPageReader,signal:AbortSignal){
 if(!validRelease(product,brand)||normalizeIdentity(product).length<10||!product.includes(' '))return false;
 return !!await menuProduct({name:product,product,brand},read,signal);
}

async function menuLabel(credit:Credit,read:PublicPageReader,signal:AbortSignal){
 const item=await menuProduct(credit,read,signal);
 if(!item)return;
 const {id,path,release,html}=item;
 const links=[...html.matchAll(/(<a\b[^<>]{1,600}>)\s*(<img\b[^<>]{1,1000}>)\s*<\/a>/gi)]
  .filter(m=>attribute(m[1],'href')===path+'/label'&&same(attribute(m[2],'alt'),release+' beer'));
 if(links.length!==1)return;
 const thumb=attribute(links[0][2],'src');
 const file=thumb.match(/^https:\/\/d2sochvv0rudri\.cloudfront\.net\/beer_labels\/(\d+)\/thumb_([a-z0-9._-]+\.(?:png|jpe?g|webp))$/i);
 if(!file||file[1]!==id||!publicSourceUrl(thumb)||!productTextMatches(imageFilenameText(thumb),credit.brand+' '+credit.product))return;
 const sourceUrl=menu+attribute(links[0][1],'href');
 const label=await read(sourceUrl,signal);
 if(label.url!==sourceUrl||!same(title(label.html),'Photo of '+release+' beer Label'))return;
 const originals=(label.html.match(/<img\b[^<>]{1,1000}>/gi)||[]).map(tag=>attribute(tag,'src')).filter(url=>{
  const image=url.match(/^https:\/\/d2sochvv0rudri\.cloudfront\.net\/beer_labels\/(\d+)\/([a-z0-9._-]+\.(?:png|jpe?g|webp))$/i);
  return image&&image[1]===id&&image[2]===file[2]&&publicSourceUrl(url)&&!unrelatedMedia(url,release)&&
   !conflictingImageEdition(imageFilenameText(url),credit.name);
 });
 if(originals.length===1)return candidate(credit,sourceUrl,originals[0]);
}

// The gallery mixes unrelated search hits and keg collars. Scope the image
// to a single linked filing and require a matching credit on that exact tag.
async function galleryLabel(credit:Credit,read:PublicPageReader,signal:AbortSignal){
 const {product,brand,name}=credit;
 const sourceUrl=gallery+'/labels/?'+new URLSearchParams({q:product});
 const page=await read(sourceUrl,signal);
 if(page.url!==sourceUrl)return;
 const found=new Set<string>();
 for(const m of page.html.matchAll(/(<a\b[^<>]{1,600}>)\s*(<img\b[^<>]{1,3000}>)\s*<\/a>/gi)){
  const link=attribute(m[1],'href'),img=m[2];
  const record=link.match(/^https:\/\/www\.ttbonline\.gov\/colasonline\/viewColaDetails\.do\?action=publicFormDisplay&ttbid=(\d{14})$/);
  if(!record||!same(attribute(img,'data-name'),product)||!same(imageBrandName(attribute(img,'data-brewery')),brand))continue;
  const url=attribute(img,'src'),caption=attribute(img,'alt');
  const image=url.match(/^https:\/\/brewing\.com\/wp-content\/uploads\/labels\/(\d{14})\.jpg$/);
  if(!image||image[1]!==record[1]||!productTextMatches(caption,product)||conflictingImageEdition(caption,name)||
    unrelatedMedia(url,caption)||/\b(?:keg|collar|cap|back label|neck label|template|warning|sticker)\b/i.test(caption))continue;
  if(Number(attribute(img,'width'))>=600&&Number(attribute(img,'height'))>=300)found.add(url);
 }
 if(found.size===1)return candidate(credit,sourceUrl,[...found][0]);
}

// For a named packaging photo, look for a corresponding front wrap. This
// archive also lists proof sheets, back labels and keg collars. Only use
// explicitly published, matching front files, at most two per release.
async function printedLabels(credit:Credit,read:PublicPageReader,signal:AbortSignal,collaboration?:MediaCandidate['collaboration']){
 const {name,brand,product}=credit;
 const search=printIndex+'/app/Beer?'+new URLSearchParams({SearchString:product});
 const list=await read(search,signal);
 if(list.url!==search)return [];
 const records=new Map<string,{sourceUrl:string;release:string;byline:string}>();
 for(const item of list.html.matchAll(/<tr>([\s\S]{1,3600}?)<\/tr>/gi)){
  const row=item[1];
  const link=row.match(/<strong>\s*<a href="(\/app\/Beer\/Details\/\d+\?currentFilter=[^"]{1,240})">\s*([^<]{1,180})<\/a>/i);
  const maker=row.match(/Brewed By:\s*<\/strong>\s*<a href="\/app\/Place\/Details\/\d+">\s*([^<]{1,120})<\/a>/i);
  const file=row.match(/<a href="([^"]{1,300})">\s*<img src="\\images\\beerLabels\\label_thumb_(\d{14})_front\.jpg"/i);
  if(!link||!maker||!file||file[1]!==link[1])continue;
  const byline=text(maker[1]).replace(/,\s*LLC$/i,''),release=text(link[2]);
  if(!same(imageBrandName(byline),brand)||!same(release,product)&&!same(release,byline+' '+product))continue;
  const sourceUrl=printIndex+decodeMediaText(link[1]);
  if(!archivePage(sourceUrl,sourceUrl)||!same(new URL(sourceUrl).searchParams.get('currentFilter')||'',product))continue;
  records.set(file[2],{sourceUrl,release,byline});
 }
 const results=await Promise.allSettled([...records].sort(([a],[b])=>b.localeCompare(a)).slice(0,2).map(async ([code,{sourceUrl,release,byline}])=>{
  const {html,url}=await read(sourceUrl,signal);
  if(url!==sourceUrl||![' - Beer Syndicate',' - Bottle / Can - Beer Syndicate'].some(suffix=>same(title(html),release+suffix)))return;
  const images=(html.match(/<img\b[^<>]{1,850}>/gi)||[]).filter(t=>attribute(t,'itemprop')==='image');
  if(images.length!==1)return;
  const original=attribute(images[0],'src'),caption=attribute(images[0],'alt');
  const dated=caption.match(/^(.+) (?:January|February|March|April|May|June|July|August|September|October|November|December) ((?:19|20)\d\d)$/i);
  if(original!==printIndex+'/images/beerLabels/label_thumb_'+code+'_front.jpg'||!dated||!same(dated[1],release))return;
  const body=text(html.replace(/<[^>]+>/g,' '));
  if(!productTextMatches(body,release+' is brewed by '+byline)||/\b(?:keg|collar|template)\b/i.test(body.split('Beer Profile').pop()?.split('Place of Origin')[0]||''))return;
  return {...candidate({name,brand,product},sourceUrl,original),label:brand+' '+product+' · 馆藏酒标，包装版本待核对',...(collaboration?{collaboration}:{})};
 }));
 return results.flatMap(r=>r.status==='fulfilled'&&r.value?[r.value]:[]);
}

// The shop search mixes regular, double and special releases. A link is
// useful only when the full credited slug, title, primary-image alt and
// published preview all identify the same release. No related product tiles.
async function shopPackaging(credit:Credit,read:PublicPageReader,signal:AbortSignal){
 const {name,brand,product}=credit,full=brand+' '+product;
 if(!productText.test(full))return;
 const search=retailer+'/?'+new URLSearchParams({s:full});
 const list=await read(search,signal);
 if(list.url!==search)return;
 const links=new Set<string>();
 for(const m of list.html.matchAll(/<a\b[^<>]{1,680}>/gi)){
  const href=attribute(m[0],'href');
  if(isShopPackaging(href)&&same(new URL(href).pathname.split('/')[2],full))links.add(href);
 }
 if(links.size!==1)return;
 const sourceUrl=[...links][0],page=await read(sourceUrl,signal);
 if(page.url!==sourceUrl)return;
 const heading=title(page.html);
 if(!productTextMatches(heading,full)||conflictingImageEdition(heading,name))return;
 const pics=(page.html.match(/<img\b[^<>]{1,2600}>/gi)||[]).filter(tag=>/\bwp-post-image\b/.test(attribute(tag,'class')));
 const covers=(page.html.match(/<meta\b[^<>]{1,1000}>/gi)||[]).filter(tag=>attribute(tag,'property')==='og:image');
 if(pics.length!==1||covers.length!==1)return;
 const alt=attribute(pics[0],'alt'),url=publicSourceUrl(attribute(covers[0],'content'));
 if(!url||!same(alt,product)&&!same(alt,full)||!/^https:\/\/beer-bee\.com\/wp-content\/uploads\/(?:sites\/\d+\/)?\d{4}\/\d{2}\/[^/?#]+\.(?:jpe?g|png|webp)$/i.test(url))return;
 if(publicSourceUrl(attribute(pics[0],'data-src')||attribute(pics[0],'src'))!==url||
   unrelatedMedia(url,heading)||conflictingImageEdition(imageFilenameText(url),name))return;
 return {field:7,kind:'product-photo',status:'needs_review',url,sourceUrl,label:heading,productScoped:true,manualConfirmation:true} satisfies MediaCandidate;
}

// These pages also carry pictorial icons and occasional package photos.
// Require a positive reading of a flat label before displaying one.
export const isMenuArtwork=(source:string)=>/^https:\/\/www\.beermenus\.com\/beers\/\d+-[a-z0-9-]+\/label$/.test(source);

export async function archiveImages(pages:ProductSourceEvidence[],name:string,brewery:string,existing:MediaCandidate[],signal?:AbortSignal,read:PublicPageReader=readArchive,remaining=9500){
 signal?.throwIfAborted();
 const joint=existing.find(m=>m.field===7&&m.collaboration?.requested===name&&m.sourceUrl.startsWith('https://www.beeradvocate.com/beer/profile/'))?.collaboration;
 const credit=joint?{name,brand:joint.brewery,product:joint.product}:archiveCredit(pages,name,brewery);
 if(!credit||!validRelease(credit.product,credit.brand))return [];
 const budget=AbortSignal.timeout(Math.min(9500,Math.max(1,remaining))),stop=signal?AbortSignal.any([signal,budget]):budget;
 const tasks:Promise<MediaCandidate|undefined>[]=[];
 const missingLabel=!existing.some(m=>m.field===6);
 if(!joint&&missingLabel)tasks.push(galleryLabel(credit,read,stop),menuLabel(credit,read,stop));
 if(!existing.some(m=>m.field===7))tasks.push(shopPackaging(credit,read,stop));
 const printed=missingLabel&&existing.some(m=>m.field===7)?printedLabels(credit,read,stop,joint).catch(()=>[]):[];
 const [results,wraps]=await Promise.all([Promise.allSettled(tasks),printed]);
 signal?.throwIfAborted();
 return [...results.flatMap(r=>r.status==='fulfilled'&&r.value?[r.value]:[]),...wraps];
}
