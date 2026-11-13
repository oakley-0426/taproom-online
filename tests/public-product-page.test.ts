import assert from 'node:assert/strict';
import {publicAddress,publicEndpoint,pinnedLookup,createPublicPageReader} from '../lib/public-product-page';
import {canCollectProductSource,discoverMedia} from '../lib/catalog-media';
import {createProductDataCollector} from '../lib/catalog-product-collection';
import {publicSourceUrl} from '../lib/catalog-media-sources';

for(const address of ['93.184.216.34','2606:4700:4700::1111'])assert(publicAddress(address));
for(const address of ['0.0.0.0','10.1.2.3','100.64.0.1','127.0.0.1','169.254.169.254','168.63.129.16','192.88.99.1','172.16.1.2','192.168.0.1','198.18.0.1','203.0.113.1','224.0.0.1','255.255.255.255','::1','fc00::1','fe80::1','::ffff:127.0.0.1','2001:db8::1','2002:7f00:1::'])assert(!publicAddress(address),address);
for(const url of ['http://new-brewery.com/product/harlen','https://new-brewery.com:444/product/harlen','https://user@new-brewery.com/product/harlen','https://localhost/product/harlen','https://127.1/product/harlen','https://[::1]/product/harlen','https://brewery.example/product/harlen'])assert.equal(publicSourceUrl(url),'');
await assert.rejects(()=>publicEndpoint('new-brewery.com',async()=>[{address:'93.184.216.34',family:4},{address:'127.0.0.1',family:4}]),/非公网/);
const endpoint=await publicEndpoint('new-brewery.com',async()=>[{address:'93.184.216.34',family:4}]);
const lookup:any=pinnedLookup(endpoint);lookup('new-brewery.com',{all:true},(error:any,addresses:any)=>{assert.equal(error,null);assert.deepEqual(addresses,[endpoint]);});
lookup('new-brewery.com',{},(error:any,address:any,family:any)=>{assert.equal(error,null);assert.equal(address,endpoint.address);assert.equal(family,4);});

const calls:string[]=[],resolved:string[]=[];
const reader=createPublicPageReader({resolve:async host=>{resolved.push(host);return [{address:host==='private-target.com'?'10.0.0.2':'93.184.216.34',family:4}];},load:async(url,pinned)=>{
 assert.equal(pinned.address,'93.184.216.34');calls.push(url.href);
 return {status:url.pathname==='/redirect'?302:200,headers:url.pathname==='/redirect'?{location:'https://private-target.com/product/harlen'}:{'content-type':'text/html'},bytes:Buffer.from('<h1>Harlen</h1>')};
}});
assert((await reader('https://new-brewery.com/product/harlen')).html.includes('Harlen'));
await assert.rejects(()=>reader('https://new-brewery.com/redirect'),/非公网/);assert.equal(calls.length,2,'Redirect destination must be validated before connecting');assert(resolved.includes('private-target.com'));
const oversized=createPublicPageReader({resolve:async()=>[endpoint],load:async()=>({status:200,headers:{'content-type':'text/html'},bytes:Buffer.alloc(2000001)})});
await assert.rejects(()=>oversized('https://new-brewery.com/product/harlen'),/过大/);
const cancel=new AbortController();cancel.abort();await assert.rejects(()=>reader('https://new-brewery.com/product/harlen',cancel.signal),{name:'AbortError'});
const hanging=createPublicPageReader({resolve:async()=>new Promise(()=>{}),load:async()=>{throw Error('must not connect');}}),abort=new AbortController();
const pending=hanging('https://new-brewery.com/product/harlen',abort.signal);abort.abort();await assert.rejects(()=>pending,{name:'AbortError'});
const deadline=new AbortController(),timeout=new DOMException('deadline','TimeoutError');
const timedReader=createPublicPageReader({resolve:async()=>[endpoint],load:async()=>{deadline.abort(timeout);throw new DOMException('transport aborted','AbortError');}});
await assert.rejects(()=>timedReader('https://new-brewery.com/product/harlen',deadline.signal),{name:'TimeoutError'});

const source={url:'https://new-brewery.com/product-page/fair-isle-harlen',label:'Fair Isle Brewing — Harlen',snippet:'Harlen by Fair Isle Brewing'};
assert(canCollectProductSource(source,'Harlen','Fair Isle Brewing'));
for(const changed of [{...source,label:'Other Beer'},{...source,label:'Harlen',snippet:'Other Brewery'},{...source,url:'https://new-brewery.com/about'},{...source,url:'https://127.0.0.1/product/harlen'}])assert(!canCollectProductSource(changed,'Harlen','Fair Isle Brewing'));
const jsonLd={ '@context':'https://schema.org','@graph':[{ '@type':'Organization',name:'Fair Isle Brewing',logo:'https://images.new-brewery.com/logo.png'},{'@type':'Product',name:'Harlen',image:[{ '@type':'ImageObject',contentUrl:'https://images.new-brewery.com/harlen.jpg'}]},{'@type':'Product',name:'Other Beer',image:'https://images.new-brewery.com/other.jpg'}]};
const html=`<script type="application/ld+json">${JSON.stringify(jsonLd)}</script><meta property="og:title" content="Fair Isle Harlen"><meta property="og:image" content="https://images.new-brewery.com/harlen.jpg">`;
const media=discoverMedia(html,source.url,'Harlen',true);assert.equal(media.length,1);assert.equal(media[0].field,7);assert(media[0].url.endsWith('/harlen.jpg'));
const chinese={url:'https://new-brewery.com/products/佛手',label:'尖山精酿 佛手',snippet:'尖山精酿的佛手啤酒'};
assert(canCollectProductSource(chinese,'佛手','尖山精酿'));
assert.equal(discoverMedia('<img alt="佛手" src="https://images.new-brewery.com/foshou.jpg">',chinese.url,'佛手',true).length,1);
const variants='<img alt="Harlen" src="https://cdn.shopify.com/s/files/1/harlen.jpg?width=100"><img alt="Harlen" src="https://cdn.shopify.com/s/files/1/harlen.jpg?width=1920"><img alt="Harlen" src="https://cdn.shopify.com/s/files/1/harlen.jpg?width=2000&crop=center"><img alt="Harlen" src="https://cdn.shopify.com/s/files/1/comingsoon.png"><meta property="og:title" content="Harlen"><meta property="og:image" content="https://new-brewery.com/og-beer.png">';
const variantMedia=discoverMedia(variants,source.url,'Harlen',true);assert.equal(variantMedia.length,1);assert(variantMedia[0].url.endsWith('width=1920'),'Use the largest published uncropped version, without inventing an original URL');
let reads=0;const collect=createProductDataCollector(async url=>{reads++;return {html,url};},[source]);
assert.equal((await collect([source.url],'Harlen','Fair Isle Brewing',undefined,true)).mediaCandidates.length,1);
await collect([source.url],'Harlen','Fair Isle Brewing',undefined,true);assert.equal(reads,1,'New sources use the same request-local read cache');
const unavailable=await collect(['https://unrelated-new-brewery.com/product/harlen'],'Harlen','Fair Isle Brewing',undefined,true);assert.equal(unavailable.mediaCandidates.length,0);assert.equal(reads,1,'Browser/model URLs without a matching search result cannot expand collection');
console.log('PASS: public product-source admission, JSON-LD images without brewery/other-product art, DNS address rejection/pinning, redirect checks, bounded bytes, cancellation and request-local caching.');
