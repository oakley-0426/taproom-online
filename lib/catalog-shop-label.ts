import {createPublicPageReader} from './public-product-page';
import {decodeMediaText,type MediaCandidate,type ProductSourceEvidence,type PublicPageReader} from './catalog-media';
import {imageStyleOnly,researchHint} from './catalog-research-plan';

// A product link must already be in the public search results. The store
// sells many breweries and a shop logo is not a brewery credit.
export const isShopSource=(url:string)=>/^https:\/\/detail\.youzan\.com\/show\/goods\?alias=[a-z0-9]{10,20}(?:&from_source=gbox_seo)?$/.test(url);
const shopReader=createPublicPageReader({acceptUrl:(url,start)=>url===start&&isShopSource(url)});
const trim=(s:string)=>s.normalize('NFKC').replace(/\s+/g,'').toLowerCase();
const attribute=(tag:string,name:string)=>{
 const values=[...tag.matchAll(new RegExp('\\s'+name+'="([^"]{1,450})"','gi'))];
 return values.length===1?decodeMediaText(values[0][1]):'';
};
const styleSuffix=/(?:双倍|三倍|帝国)?(?:浑浊|西海岸|新英格兰|美式|德式|英式)?(?:ipa|世涛|波特|拉格|艾尔|皮尔森|西打)$/i;
const brandText=(s:string)=>trim(researchHint(s)).replace(/精酿$/,'');
// Only an explicit edition on a uniquely identified local beer or in
// the user's hints can disambiguate a bare Chinese name. Never replace
// an edition already typed by the user or infer one from a store page.
export function imageEditionName(name:string,style:string){
 const edition=trim(researchHint(style));
 return /^[\u4e00-\u9fff]{3,24}$/.test(name)&&!styleSuffix.test(name)&&!/(?:帝国|双倍|三倍|干投|限定|桶陈|无醇)/.test(name)&&
  /^(?:双倍|三倍|帝国)(?:浑浊|西海岸|新英格兰)?(?:ipa|世涛|波特)$/.test(edition)?name+' '+style.trim():name;
}
function shopRelease(name:string,brewery:string){
 const brand=brandText(brewery);
 if(!/^[\u4e00-\u9fff]{2,18}$/.test(brand))return;
 const request=trim(name),style=request.match(styleSuffix)?.[0];
 if(!style)return;
 const stem=request.slice(0,-style.length);
 const product=stem.startsWith(brand)?stem.slice(brand.length):stem;
 if(!/^[\u4e00-\u9fff]{2,32}(?:\d+(?:\.\d+)?)?$/.test(product)||imageStyleOnly(product)||product===brand)return;
 return {brand,product,style,full:brand+product+style};
}

export async function shopLabel(pages:ProductSourceEvidence[],name:string,brewery:string,signal:AbortSignal,read:PublicPageReader=shopReader):Promise<MediaCandidate|undefined>{
 signal.throwIfAborted();
 const release=shopRelease(name,brewery);
 if(!release)return;
 const links=new Set(pages.filter(p=>isShopSource(p.url)&&trim(p.label)===release.full).map(p=>p.url));
 if(links.size!==1)return;
 const sourceUrl=[...links][0],page=await read(sourceUrl,signal);
 signal.throwIfAborted();
 if(page.url!==sourceUrl)return;
 const title=decodeMediaText(page.html.match(/<title\b[^>]*>([^<]{1,160})<\/title>/i)?.[1]||'').split(/\s+-\s+/)[0];
 if(trim(title)!==release.full)return;
 const covers=(page.html.match(/<meta\b[^<>]{1,900}>/gi)||[]).filter(tag=>attribute(tag,'property')==='og:image');
 const images=(page.html.match(/<img\b[^<>]{1,1100}>/gi)||[]).filter(tag=>trim(attribute(tag,'alt'))===release.full+'商品图0');
 if(covers.length!==1||images.length!==1)return;
 const url=attribute(images[0],'src'),cover=attribute(covers[0],'content');
 const asset=url.match(/^(https:\/\/img\.yzcdn\.cn\/upload_files\/\d{4}\/\d{2}\/\d{2}\/[a-zA-Z0-9_-]{22,48}\.jpg)!middle\.jpg$/);
 if(!asset||cover.split('?')[0]!==asset[1])return;
 return {field:6,kind:'product-art',status:'needs_review',label:title,sourceUrl,url,productScoped:true,manualConfirmation:true};
}

// The model must actually read this name, brewery and style. In particular,
// the seller, its logo and the words in the search target do not suffice.
export function printedShopLabel(name:string,brewery:string,visible:string,maker:string,style:string){
 const release=shopRelease(name,brewery);
 if(!release||trim(style)!==release.style)return false;
 const brand=brandText(maker);
 if(brand!==release.brand&&!(release.brand==='顽啤猴'&&brand==='naughtymonkey'))return false;
 const printed=trim(visible).replace(styleSuffix,'');
 return printed===release.product||printed===release.brand+release.product;
}
