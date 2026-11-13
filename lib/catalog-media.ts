import type {ImageVisionReview} from './catalog-vision-types';
import {reviewedPageHosts,publicSourceUrl} from './catalog-media-sources';
import {primaryResearchName,normalizeIdentity} from './catalog-research-plan';
import {untappdBeerUrl} from './catalog-rating';
export type MediaCandidate={field:6|7|8;url:string;sourceUrl:string;label:string;kind:'brewery-logo'|'product-art'|'product-photo'|'poster';status:'needs_review';width?:number;height?:number;size?:number;quality?:string;vision?:ImageVisionReview;manualConfirmation?:boolean;productScoped?:boolean;brewerySource?:boolean};
const hosts=reviewedPageHosts;
export function productTextMatches(text:string,product:string){
 const clean=(s:string)=>s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g,' ').trim();
 // Parenthesized suffixes are published both ways: Stay(ed), Stayed and Stay.
 // Keep the rest of the full name, especially its version number, in every match.
 const variants=(s:string)=>[s.replace(/\(([A-Za-z]{1,3})\)/g,'$1'),s.replace(/\([A-Za-z]{1,3}\)/g,'')].map(clean);
 return variants(product).some(p=>variants(text).some(t=>/^[\u4e00-\u9fff ]+$/.test(p)?p.length>=2&&t.includes(p):p.length>=3&&(` ${t} `).includes(` ${p} `)));
}
export function productNameMatches(text:string,name:string){
 const english=primaryResearchName(name),chinese=name.match(/[\u4e00-\u9fff]{2,}/g)||[];
 if(!/[A-Za-z]/.test(english))return chinese.some(alias=>text.includes(alias));
 if(productTextMatches(text,english))return true;
 // Some publishers omit the trailing style ("Windows Up" versus "Windows Up IPA").
 // Only omit a style after a multiword distinctive name; all version numbers remain.
 const core=english.replace(/\s+(?:American IPA|India Pale Ale|Double IPA|Pale Ale|Sour Ale|IPA|DIPA|Lager|Stout|Porter|Pilsner|Saison)$/i,'').trim();
 if(core===english||core.split(/\s+/).length<2||core.replace(/[^A-Za-z]/g,'').length<6||!productTextMatches(text,core))return false;
 const styleGroups=[['IPA','American IPA','India Pale Ale'],['Double IPA','DIPA','Imperial IPA'],['Triple IPA'],['Hazy IPA','New England IPA'],['Black IPA'],['Session IPA'],['Pale Ale'],['Sour Ale'],['Lager'],['Stout'],['Porter'],['Pilsner'],['Saison']];
 const expected=styleGroups.find(group=>group.some(style=>style.toLowerCase()===english.slice(core.length).trim().toLowerCase()));
 // Omitting a style is allowed; substituting another published style is not.
 return !styleGroups.some(group=>group!==expected&&group.some(style=>productTextMatches(text,core+' '+style)));
}
export const productBreweryName=(value:string)=>primaryResearchName(value).replace(/\s+(?:(?:beer|brewing)\s+(?:company|co\.?)|brewery|brewing|beer\s+co\.?)$/i,'').trim();
export function unrelatedMedia(url:string,label:string){
 return /(?:\bfavicon\b|\bbadge\b|brewery logo|website logo|coming soon|placeholder|no image|国旗|酒厂标|徽章|图标|头像|二维码|世界杯|暂无图片)/i.test(label)||/(?:\/badges?\/|\/profile\/|\/brewery_logos\/|header-logo|draft-icon|ic-(?:gray|color)\.|wechat_public|thumbnail\/!90r|coming[-_]?soon|placeholder|no[-_]?image|\/(?:og-beer|favicon|logo|default-product)\.(?:png|jpe?g|webp))/i.test(url);
}
export function mediaUrl(value:string){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!/^(localhost|0\.|169\.254\.|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(u.hostname)?u.href:'';}catch{return '';}}
const decode=(s:string)=>s.replace(/&amp;/g,'&').replace(/&#39;/g,"'").replace(/&quot;/g,'"');
export {decode as decodeMediaText};
export const decodedPath=(value:string)=>{try{return decodeURIComponent(value).replace(/[-_/]/g,' ');}catch{return '';}};
export const productPath=/\/(?:products?|product-page|beers?|beer-ordering|craftbeer|blog|review)\//;
export type ProductSourceEvidence={url:string;label:string;snippet:string};
export type PublicPageReader=(url:string,signal?:AbortSignal,format?:'html'|'sitemap')=>Promise<{html:string;url:string}>;
export function canCollectProductSource(page:ProductSourceEvidence,name:string,brewery:string){
 if(!mediaUrl(page.url))return false;
 const url=new URL(page.url);if(hosts.has(url.hostname))return true;
 const brand=productBreweryName(brewery);
 return !!publicSourceUrl(page.url)&&!!brand&&productNameMatches(page.label,name)&&productTextMatches(page.label+' '+page.snippet,brand)&&(productPath.test(url.pathname)||productTextMatches(decodedPath(url.pathname),primaryResearchName(name))||url.pathname==='/'&&/^\d{1,12}$/.test(url.searchParams.get('p')||''));
}
export function productPageExcerpt(html:string,product:string){
 const text=decode(html.replace(/<(script|style|nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&#(?:x[0-9a-f]+|\d+);/gi,m=>{const hex=m.startsWith('&#x');const code=parseInt(m.slice(hex?3:2,-1),hex?16:10);return code>0&&code<=0x10ffff?String.fromCodePoint(code):' ';}).replace(/&nbsp;/gi,' ').replace(/\s+/g,' ').trim());
 if(!productNameMatches(text,product))return '';
 const index=text.toLowerCase().indexOf(product.toLowerCase());
 return text.slice(Math.max(0,index-200),Math.max(0,index-200)+9000);
}
/** Ranking evidence only: a named Product and its brewery publisher declare the
 * same public domain. This never admits a URL or approves an image for adoption. */
export function productPublisherMatches(html:string,sourceUrl:string,productName:string,brewery:string){
 const identity=(value:string)=>value.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9\u4e00-\u9fff]/g,'').replace(/(?:brewingcompany|beercompany|brewingco|beerco|brewery|brewing)$/,'');
 const brand=identity(productBreweryName(brewery));if(brand.length<3)return false;
 const samePublisher=(item:any)=>{
  if(!item||typeof item!=='object'||typeof item.name!=='string'||identity(item.name)!==brand)return false;
  try{const declared=publicSourceUrl(item.url||item['@id']||'');return !!declared&&new URL(declared).hostname.replace(/^www\./,'')===new URL(sourceUrl).hostname.replace(/^www\./,'');}catch{return false;}
 };
 const nodes:any[]=[];
 for(const script of html.match(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi)||[])try{const data=JSON.parse(script.slice(script.indexOf('>')+1,script.lastIndexOf('</')));nodes.push(...(Array.isArray(data)?data:Array.isArray(data?.['@graph'])?data['@graph']:[data]));}catch{/* Malformed metadata supplies no publisher evidence. */}
 const types=(item:any)=>Array.isArray(item?.['@type'])?item['@type']:[item?.['@type']];
 const products=nodes.slice(0,60).filter(item=>types(item).includes('Product')&&typeof item.name==='string'&&productNameMatches(item.name,productName));
 return products.some(item=>samePublisher(item.manufacturer)||samePublisher(item.brand)||nodes.slice(0,60).some(publisher=>types(publisher).some((type:string)=>['Organization','Brewery','LocalBusiness'].includes(type))&&samePublisher(publisher)&&[item.manufacturer,item.brand].some(brandInfo=>identity(typeof brandInfo==='string'?brandInfo:brandInfo?.name||'')===brand)));
}
export function discoverMedia(html:string,sourceUrl:string,productName:string,manualReview=false,brewery=''):MediaCandidate[]{
 productName=primaryResearchName(productName);
 const normal=(s:string)=>s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g,'');
 const product=normal(productName.normalize('NFKD'));if(product.length<(/[\u4e00-\u9fff]/.test(product)?2:3))return [];
 const matches:MediaCandidate[]=[],brewerySource=productPublisherMatches(html,sourceUrl,productName,brewery);
 // Untappd publishes its full label on the enclosing lightbox link, not srcset.
 const lightboxes=new Map<string,string>();
 for(const anchor of html.matchAll(/<a\b([^>]*)>\s*(<img\b[^>]*>)\s*<\/a>/gi)){
  const large=anchor[1].match(/\bdata-image\s*=\s*["']([^"']+)["']/i)?.[1];
  if(large)lightboxes.set(anchor[2],decode(large));
 }
 for(const tag of html.match(/<img\b[^>]*>/gi)||[]){
  const attrs:Record<string,string>={};for(const m of tag.matchAll(/([\w-]+)\s*=\s*["']([^"']*)["']/g)){const key=m[1].toLowerCase();if(!attrs[key])attrs[key]=decode(m[2]);}
  let src=attrs['data-original']||attrs['data-src']||attrs.src||'';
  if(src.includes('{width}')){try{const sizes=JSON.parse(attrs['data-widths']||'[]').filter((n:unknown)=>Number.isInteger(n)&&Number(n)>0&&Number(n)<=10000);if(!sizes.length)continue;src=src.replace('{width}',String(Math.max(...sizes)));}catch{continue;}}
  let url='';try{url=mediaUrl(new URL(src,sourceUrl).href);}catch{}if(!url||!src||/\.svg(?:\?|$)/i.test(url))continue;
  // Next image optimizers publish the original URL as a query argument, rather than a guessed suffix.
  if(new URL(url).hostname===new URL(sourceUrl).hostname&&new URL(url).pathname==='/_next/image'){
   const original=mediaUrl(new URL(url).searchParams.get('url')||'');if(original)url=original;
  }
  // Use only larger variants actually published for this image, never guessed CDN suffixes.
  const stem=(value:string)=>new URL(value).pathname.replace(/-(?:\d+x\d+|jpg)(?=\.[^.]+$)/,'');
  const variants=(attrs.srcset||attrs['data-srcset']||'').split(',').flatMap(part=>{const match=part.trim().match(/^(\S+)\s+(\d+)w$/);if(!match)return [];try{const candidate=mediaUrl(new URL(match[1],sourceUrl).href);return candidate&&new URL(candidate).hostname===new URL(url).hostname&&stem(candidate)===stem(url)?[{url:candidate,width:Number(match[2])}]:[];}catch{return [];}}).sort((a,b)=>b.width-a.width);
  if(variants[0]&&variants[0].width>=Number(attrs.width||0))url=variants[0].url;
  // Squarespace publishes a full source and dimensions in data-image. Its templates
  // may repeat alt="" after the useful alt; keep the first nonempty alt above.
  if(attrs['data-image']&&/^\d+x\d+$/.test(attrs['data-image-dimensions']||''))try{
   const original=mediaUrl(new URL(attrs['data-image'],sourceUrl).href);
   if(original&&new URL(original).hostname===new URL(url).hostname&&new URL(original).pathname===new URL(url).pathname)url=original;
  }catch{}
  if(attrs['data-photoswipe-src']){try{const original=mediaUrl(new URL(attrs['data-photoswipe-src'],sourceUrl).href);if(original&&new URL(original).hostname===new URL(url).hostname&&new URL(original).pathname.replace(/_\d+x\d+(?=\.)/,'')===new URL(url).pathname.replace(/_\d+x(?=\.)/,''))url=original;}catch{}}
  const alt=attrs.alt||'',exact=normal(alt.normalize('NFKD'));
  const source=new URL(sourceUrl),image=new URL(url),bid=source.hostname.replace(/^www\./,'')==='untappd.com'?source.pathname.match(/\/(?:b\/[^/]+|beer)\/(\d+)(?:\/|$)/)?.[1]:undefined;
  const label=exact===product+'label';
  // Matching visible product alt text avoids selecting unrelated footer artwork.
  if(unrelatedMedia(url,alt))continue;
  const dims=(attrs['data-image-dimensions']||'').match(/^(\d+)x(\d+)$/),width=dims?Number(dims[1]):variants[0]?.width||Number(attrs.width)||undefined,height=dims?Number(dims[2]):variants.length?undefined:Number(attrs.height)||undefined;
  if(bid){
   // The product page ID must match the label ID; never use brewery or related-beer art.
   if(label&&image.hostname==='assets.untappd.com'&&image.pathname.startsWith('/site/beer_logos/beer-'+bid+'_')){
    const large=mediaUrl(lightboxes.get(tag)||'');
    if(large){const original=new URL(large);if(original.hostname==='assets.untappd.com'&&!original.port&&new RegExp('^/site/beer_logos_hd/beer-'+bid+'_[a-z0-9]+_hd\\.(?:jpe?g|png|webp)$','i').test(original.pathname))url=large;}
    matches.push({field:6,url,sourceUrl,label:alt,kind:'product-art',status:'needs_review',width,height});
   }
  }else if(exact===product||label||productNameMatches(alt,productName)&&!/(?:\bicon\b|\bbadge\b|brewery logo|酒厂|图标|徽章)/i.test(alt)){
   const art=label||/\blabels?\b|\bartwork\b|酒标|标签/i.test(alt+' '+decodedPath(new URL(url).pathname));
   matches.push({field:art?6:7,url,sourceUrl,label:alt,kind:art?'product-art':'product-photo',status:'needs_review',width,height});
  }
 }
 const source=new URL(sourceUrl);
 // Product JSON-LD is shared by Shopify, Wix, WooCommerce and other publishers.
 // Collect only images declared for the named Product, never Organization logos or other products.
 if(source.hostname.replace(/^www\./,'')!=='untappd.com')for(const script of html.match(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi)||[]){
  try{
   const root=JSON.parse(script.slice(script.indexOf('>')+1,script.lastIndexOf('</')));
   const nodes=Array.isArray(root)?root:Array.isArray(root['@graph'])?root['@graph']:[root];
   for(const item of nodes.slice(0,30)){
    const types=Array.isArray(item?.['@type'])?item['@type']:[item?.['@type']];
    if(!types.includes('Product')||!productNameMatches(item.name||'',productName))continue;
    const images=Array.isArray(item.image)?item.image:[item.image];
    for(const image of images.slice(0,20)){
     const value=typeof image==='string'?image:image?.contentUrl||image?.url;if(typeof value!=='string')continue;
     const url=mediaUrl(new URL(value,sourceUrl).href);if(!url||/\.svg(?:\?|$)/i.test(url)||unrelatedMedia(url,image?.caption||''))continue;
     const art=/\blabel\b|\bartwork\b|酒标|标签/i.test((typeof image==='object'?image?.caption||'':'')+' '+decodedPath(new URL(url).pathname));
     matches.push({field:art?6:7,url,sourceUrl,label:(typeof image==='object'?image?.caption:'')||item.name,kind:art?'product-art':'product-photo',status:'needs_review'});
    }
   }
  }catch{/* Invalid product metadata is not image provenance. */}
 }
 if(source.pathname.includes('/products/'))for(const script of html.match(/<script\b[^>]*type=["']application\/json["'][^>]*>[\s\S]*?<\/script>/gi)||[]){try{const data=JSON.parse(script.slice(script.indexOf('>')+1,script.lastIndexOf('</'))),item=data.product||data;if(!productNameMatches(item.title||'',productName)||!Array.isArray(item.images))continue;for(const image of item.images){const url=mediaUrl(new URL(typeof image==='string'?image:image.src,sourceUrl).href);if(url){const alt=typeof image==='object'?image?.alt||'':'',art=/\blabel\b|\bartwork\b|酒标|标签/i.test(alt+' '+decodedPath(new URL(url).pathname));matches.unshift({field:art?6:7,url,sourceUrl,label:alt||item.title,kind:art?'product-art':'product-photo',status:'needs_review'});}}}catch{}}
 // Product-scoped Open Graph image published on an exact product page, never a listing/brewery page.
 if(source.hostname.replace(/^www\./,'')!=='untappd.com'&&(productPath.test(source.pathname)||productTextMatches(decodedPath(source.pathname),productName))){
  const metas=new Map<string,string>();for(const tag of html.match(/<meta\b[^>]*>/gi)||[]){const attrs:Record<string,string>={};for(const m of tag.matchAll(/([\w-]+)\s*=\s*["']([^"']*)["']/g))attrs[m[1].toLowerCase()]=decode(m[2]);if(attrs.property&&attrs.content)metas.set(attrs.property,attrs.content);}
  if(productNameMatches(metas.get('og:title')||'',productName)){const original=metas.get('og:image:secure_url')||metas.get('og:image');if(original){let url='';try{url=mediaUrl(new URL(original,sourceUrl).href);}catch{}if(url&&!/\.svg(?:\?|$)/i.test(url)){const art=/\blabel\b|\bartwork\b|酒标|标签/i.test((metas.get('og:image:alt')||'')+' '+decodedPath(new URL(url).pathname));matches.push({field:art?6:7,url,sourceUrl,label:metas.get('og:image:alt')||metas.get('og:title')||productName,kind:art?'product-art':'product-photo',status:'needs_review',width:Number(metas.get('og:image:width'))||undefined,height:Number(metas.get('og:image:height'))||undefined});}}}
 }
 const ordered=matches.filter(m=>!unrelatedMedia(m.url,m.label)).map(m=>{
  const wix=new URL(m.url).hostname==='static.wixstatic.com'?new URL(m.url).pathname.match(/\/(?:fit|fill)\/w_(\d+),h_(\d+)/):null;
  const shopify=new URL(m.url).hostname==='cdn.shopify.com'?Number(new URL(m.url).searchParams.get('width')):0;
  return wix?{...m,width:Number(wix[1]),height:Number(wix[2])}:shopify?{...m,width:shopify,height:undefined}:m;
 }).sort((a,b)=>{
  const native=(m:MediaCandidate)=>{const u=new URL(m.url);return u.hostname==='cdn.shopify.com'?u.searchParams.has('crop')?0:u.searchParams.has('width')?1:2:1;};
  return native(b)-native(a)||(b.width||b.height||0)-(a.width||a.height||0);
 });
 const key=(m:MediaCandidate)=>{
  const u=new URL(m.url);
  if(u.hostname==='static.wixstatic.com')return m.url.match(/^https:\/\/static\.wixstatic\.com\/media\/[^/?]+/)?.[0]||m.url;
  if(u.hostname==='cdn.shopify.com'){for(const param of ['width','height','crop'])u.searchParams.delete(param);u.pathname=u.pathname.replace(/_\d+x(?:\d+)?(?=\.[^.]+$)/,'');return u.href;}
  return m.url;
 };
 return ordered.filter((m,i,a)=>a.findIndex(x=>key(x)===key(m))===i).map(m=>({...m,productScoped:true,...(brewerySource?{brewerySource:true}:{}),...(manualReview?{manualConfirmation:true}:{})})).slice(0,manualReview?30:8);
}
export type ProductPageFact={field:3|4;value:string;url:string;quote:string;platform?:string;ratingCount?:number};
export function discoverProductFacts(html:string,sourceUrl:string,productName:string,brewery:string):ProductPageFact[]{
 if(!untappdBeerUrl(sourceUrl)||!productName.trim())return [];
 const url=new URL(sourceUrl),bid=url.hostname.replace(/^www\./,'')==='untappd.com'?url.pathname.match(/\/(?:b\/[^/]+|beer)\/(\d+)(?:\/|$)/)?.[1]:undefined;if(!bid||!brewery)return [];
 const normal=normalizeIdentity;
 const facts:ProductPageFact[]=[];
 for(const tag of html.match(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi)||[]){
  try{const data=JSON.parse(tag.slice(tag.indexOf('>')+1,tag.lastIndexOf('</')));if(data['@type']!=='Product'||String(data.sku)!==bid||normal(data.name||'')!==normal(brewery+' '+productName)||normal(data.brand?.name||'')!==normal(brewery))continue;
   const r=data.aggregateRating,rawRating=r?.ratingValue,n=(typeof rawRating==='number'||typeof rawRating==='string'&&/^\d+(?:\.\d+)?$/.test(rawRating))?Number(rawRating):NaN,rawCount=r?.ratingCount??r?.reviewCount,count=typeof rawCount==='string'&&/^\d+$/.test(rawCount)?Number(rawCount):rawCount;
   if(r?.['@type']==='AggregateRating'&&String(r.bestRating)==='5'&&Number.isFinite(n)&&n>=0&&n<=5&&Number.isSafeInteger(count)&&count>0)facts.push({field:3,value:String(n),url:sourceUrl,quote:`Untappd aggregateRating: ratingValue=${n}, bestRating=5, reviewCount=${count}`,platform:'Untappd',ratingCount:count});
   for(const meta of html.match(/<meta\b[^>]*>/gi)||[]){const name=meta.match(/name=["']([^"']+)["']/i)?.[1],content=meta.match(/content=["']([^"']*)["']/i)?.[1];if(name==='keywords'&&content){const parts=decode(content).split(',').map(s=>s.trim());if(normal(parts[0])===normal(productName)&&normal(parts[1])===normal(brewery)){const country=parts.at(-2)||'',countries:Record<string,string>={'United States':'美国','United Kingdom':'英国','Germany':'德国','China':'中国','Japan':'日本','Belgium':'比利时','Canada':'加拿大','Australia':'澳大利亚'};if(countries[country])facts.push({field:4,value:countries[country],url:sourceUrl,quote:'Untappd product keywords: '+decode(content)});}}}
  }catch{/* Invalid or unrelated publisher metadata is not evidence. */}
 }
 return facts.filter((f,i)=>facts.findIndex(x=>x.field===f.field&&x.value===f.value)===i);
}
export type RejectedImageHint={url:string;sourceUrl:string;reason:string};
export function discoverSearchMediaReport(pages:{url:string;label:string;snippet:string;images:{url:string;caption:string}[]}[],name:string,brewery:string,manualReview=false){
 const breweryName=productBreweryName(brewery);
 const results:MediaCandidate[]=[];
 const rejectedHints:RejectedImageHint[]=[];
 const reject=(page:{url:string},pic:{url:string},reason:string)=>{if(rejectedHints.length<60&&!rejectedHints.some(item=>item.url===pic.url&&item.sourceUrl===page.url&&item.reason===reason))rejectedHints.push({url:pic.url,sourceUrl:page.url,reason});};
 for(const page of pages){
  // Search excerpts may contain an Untappd check-in JSON record. Read only the label
  // explicitly attached to this beer ID/name and its adjacent brewery, never user photos.
  if(mediaUrl(page.url)&&new URL(page.url).hostname.replace(/^www\./,'')==='untappd.com'){
   const snippet=page.snippet.replace(/\\\//g,'/');
   for(const entry of snippet.matchAll(/"beer"\s*:\s*(\{[^{}]*\})\s*,\s*"brewery"\s*:\s*\{([^{}]*)/g)){
    try{const beer=JSON.parse(entry[1]),breweryValue=entry[2].match(/"brewery_name"\s*:\s*("(?:[^"\\]|\\.)*")/)?.[1];
     if(!Number.isInteger(beer.bid)||beer.bid<=0||!productNameMatches(beer.beer_name||'',name)||!breweryValue||breweryName&&!productTextMatches(JSON.parse(breweryValue),breweryName)||!mediaUrl(beer.beer_label))continue;
     const image=new URL(beer.beer_label);if(image.hostname!=='assets.untappd.com'||!new RegExp('^/site/beer_logos(?:_hd)?/beer-'+beer.bid+'_[a-z0-9]+_(?:sm|hd)\\.(?:jpe?g|png|webp)$','i').test(image.pathname))continue;
     results.push({field:6,url:image.href,sourceUrl:page.url,label:beer.beer_name+' label',kind:'product-art',status:'needs_review',productScoped:true,...(manualReview?{manualConfirmation:true}:{})});
    }catch{/* Truncated or unrelated JSON is not image provenance. */}
   }
  }
  const sourceMatches=productNameMatches(page.label,name),breweryMatches=!breweryName||productTextMatches(page.snippet+' '+page.label,breweryName);
  for(const pic of page.images){
   if(!mediaUrl(pic.url)||!mediaUrl(page.url)){reject(page,pic,'图片或来源地址未通过安全校验');continue;}
   if(!sourceMatches){reject(page,pic,'来源标题未匹配目标酒名或版本');continue;}
   if(!breweryMatches){reject(page,pic,'来源未证明目标酒厂');continue;}
   if(unrelatedMedia(pic.url,pic.caption)){reject(page,pic,'网站图标、酒厂标识或无关图片');continue;}
   const u=new URL(pic.url),source=new URL(page.url);
   let untappdLabel=false;
   if(source.hostname.replace(/^www\./,'')==='untappd.com'){
    const id=source.pathname.match(/^\/b\/[^/]+\/(\d+)/)?.[1];
    if(!id||u.hostname!=='assets.untappd.com'||!new RegExp('^/site/beer_logos(?:_hd)?/beer-'+id+'_').test(u.pathname)){reject(page,pic,'Untappd 图片与产品页酒款 ID 不一致，或不是酒款酒标');continue;}
    untappdLabel=true;
   }
   const genericCaption=!pic.caption.trim()||/^(?:image|photo|product|beer|label|beer label|artwork|图片|酒标|产品图片)$/i.test(pic.caption.trim());
   // An exact product URL can supplement an empty/generic caption. It never
   // overrides an explicit caption naming another beer or another version.
   if(!untappdLabel&&!productNameMatches(pic.caption,name)&&!(genericCaption&&productNameMatches(decodedPath(u.pathname),name))){reject(page,pic,'图片说明和已发布图片路径未匹配目标酒名或版本');continue;}
   const label=untappdLabel||/\blabel\b|\bartwork\b|酒标|标签/i.test(pic.caption+' '+decodedPath(u.pathname)),poster=/\bposter\b|海报/i.test(pic.caption);
   results.push({field:label?6:poster?8:7,url:pic.url,sourceUrl:page.url,label:pic.caption||name+(label?' 酒标':' 产品图片'),kind:label?'product-art':poster?'poster':'product-photo',status:'needs_review',productScoped:true,...(manualReview?{manualConfirmation:true}:{})});
  }
 }
 return {mediaCandidates:results.filter((m,i,a)=>a.findIndex(x=>x.url===m.url)===i).slice(0,manualReview?100:8),rejectedHints};
}
export function discoverSearchMedia(pages:{url:string;label:string;snippet:string;images:{url:string;caption:string}[]}[],name:string,brewery:string,manualReview=false):MediaCandidate[]{return discoverSearchMediaReport(pages,name,brewery,manualReview).mediaCandidates;}
