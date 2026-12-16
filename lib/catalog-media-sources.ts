import {excludedCatalogUrl} from './catalog-source-policy';
// Reviewed publisher/CDN relationships; model output never extends this registry.
export const reviewedImageHosts:Record<string,string[]>={
 'halfwaycrooks.beer':['cdn.halfwaycrooks.beer','halfwaycrooks.beer'],
 'www.halfwaycrooks.beer':['cdn.halfwaycrooks.beer','www.halfwaycrooks.beer'],
 'untappd.com':['assets.untappd.com','untappd.s3.amazonaws.com'],
 'www.untappd.com':['assets.untappd.com','untappd.s3.amazonaws.com'],
 'hkbeerco.com':['hkbeerco.com','www.hkbeerco.com','cdn.shopify.com'],
 'www.hkbeerco.com':['hkbeerco.com','www.hkbeerco.com','cdn.shopify.com'],
 'www.mahou.com':['www.mahou.com','mahou.com'],
 'hopcitybeer.com':['hopcitybeer.com','cdn.shopify.com'],
 'www.beerdrop.com':['www.beerdrop.com'],
 'rarbrewing.com':['rarbrewing.com','www.rarbrewing.com'],
 'www.rarbrewing.com':['rarbrewing.com','www.rarbrewing.com'],
 'hudsonvalleybrewery.com':['images.squarespace-cdn.com','static1.squarespace.com'],
 'www.hudsonvalleybrewery.com':['images.squarespace-cdn.com','static1.squarespace.com'],
 'www.beertasting.com':['beertasting.app'],
 'beertasting.com':['beertasting.app'],
 'beachwoodbrewing.com':['beachwoodbrewing.com','www.beachwoodbrewing.com'],
 'www.beachwoodbrewing.com':['beachwoodbrewing.com','www.beachwoodbrewing.com'],
 'shop.beachwoodbrewing.com':['shop.beachwoodbrewing.com','cdn.shopify.com'],
};
export const reviewedPageHosts=new Set(Object.keys(reviewedImageHosts));

// Verified from published product HTML. These publishers still use dynamic page
// admission/DNS pinning; this registry only permits original image saving after confirmation.
export const additionalImageHosts:Record<string,string[]>={
 'www.leftfieldbeer.co.uk':['static.wixstatic.com','www.leftfieldbeer.co.uk'],
 'shop.ghostwhalelondon.com':['cdn.shopify.com','shop.ghostwhalelondon.com'],
 'craftshack.com':['cdn.shopify.com','craftshack.com'],
 'www.beerandbrewing.com':['www.datocms-assets.com','www.beerandbrewing.com'],
 'beerandbrewing.com':['www.datocms-assets.com','www.beerandbrewing.com'],
};

// Additional publishers need not be registered to discover product images. They must
// enter through a matching search result and the server's DNS-pinned public reader.
export function publicSourceUrl(value:string){
 try{const u=new URL(value),host=u.hostname.toLowerCase();return !excludedCatalogUrl(value)&&u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&host.includes('.')&&!/^[\d.]+$/.test(host)&&!host.includes(':')&&!/(?:^|\.)(?:localhost|local|internal|invalid|test|example)$/.test(host)?u.href:'';}catch{return '';}
}

// Publisher preference is independent of download admission. Only reviewed official
// brewery domains enter here; retailers and community sites retain fallback roles.
const officialBreweries=[
 {names:['halfwaycrooks'],hosts:['halfwaycrooks.beer']},
 {names:['hudsonvalley'],hosts:['hudsonvalleybrewery.com']},
 {names:['beachwood'],hosts:['shop.beachwoodbrewing.com','beachwoodbrewing.com']},
 {names:['hongkongbeer','hkbeer'],hosts:['hkbeerco.com']},
 {names:['rarbrewing','rar'],hosts:['rarbrewing.com']},
 {names:['mahou'],hosts:['mahou.com']},
 {names:['tsingtao'],hosts:['tsingtao.com.cn']},
 {names:['suntory'],hosts:['suntory.com']},
 {names:['sapporo'],hosts:['sapporobreweries.com']},
 {names:['messorem'],hosts:['messorem.co']},
 {names:['otherhalf'],hosts:['otherhalfbrewing.com']},
 {names:['trippinganimals'],hosts:['trippinganimals.com']},
 {names:['outerrange'],hosts:['outerrange.com']},
];
// Prefer a complete publisher prefix over a missing or untranslated brand.
export function publishedBreweryPrefix(name:string){
 const parts=name.trim().split(/\s+/);
 for(let n=Math.min(4,parts.length-1);n>0;n--){
  const prefix=parts.slice(0,n).join(' ');
  if(officialBreweries.some(b=>b.names.includes(prefix.toLowerCase().replace(/[^a-z0-9]/g,''))))return prefix;
 }
 return '';
}
export function breweryOfficialHosts(brewery:string){
 const identity=brewery.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g,'');
 return officialBreweries.find(item=>item.names.some(name=>name==='rar'?identity===name:identity.includes(name)))?.hosts||[];
}
export function officialProductSource(url:string){
 try{const page=new URL(url),host=page.hostname.replace(/^www\./,'');return page.protocol==='https:'&&officialBreweries.some(item=>item.hosts.includes(host))&&/\/(?:products?|product-page|beers?|beer-ordering|blog)\//.test(page.pathname);}catch{return false;}
}
