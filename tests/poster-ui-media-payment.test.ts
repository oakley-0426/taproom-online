import assert from 'node:assert/strict';
import sharp from 'sharp';
import {createPublicImageReader} from '../lib/public-product-page';
import {fetchReviewedImage} from '../lib/beer-image-storage';
import {normalizeProofAmount} from '../lib/payment-proof-recognition';
import {preparationBeerForm} from '../lib/preparation-beer';
const bytes=await sharp({create:{width:30,height:50,channels:3,background:'white'}}).png().toBuffer();
let loads=0;
const resolve=async()=>[{address:'8.8.8.8',family:4}];
const read=createPublicImageReader({resolve,load:async(url,_endpoint,limit)=>{loads++;assert.equal(limit,20*1024*1024);return {status:200,headers:{'content-type':'image/png'},bytes};}});
for(const [url,source] of [['https://cdn.beeradvocate.com/test.png','https://www.beeradvocate.com/beer/profile/1/2'],['https://media.new-publisher.com/product.png','https://new-publisher.com/products/beer']]){
 const image=await fetchReviewedImage(url,source,true,{productScoped:true},read);assert.deepEqual(image.bytes,bytes);assert.equal(image.height,50);
 await assert.rejects(()=>fetchReviewedImage(url,source,true,undefined,read),/产品来源/);
}
await assert.rejects(()=>fetchReviewedImage('https://127.0.0.1/private','https://brewery.com/beer',true,{productScoped:true},read),/来源/);
let hop=0;const redirected=createPublicImageReader({resolve,load:async()=>++hop===1?{status:302,headers:{location:'http://127.0.0.1/private'},bytes:Buffer.alloc(0)}:{status:200,headers:{'content-type':'image/png'},bytes}});
await assert.rejects(()=>redirected('https://brewery.com/photo'),/HTTPS/);assert.equal(hop,1);
await assert.rejects(()=>createPublicImageReader({resolve:async()=>[{address:'127.0.0.1',family:4}],load:async()=>{throw Error('never connect');}})('https://brewery.com/photo'),/非公网/);
for(const status of [403,500])await assert.rejects(()=>createPublicImageReader({resolve,load:async()=>({status,headers:{},bytes})})('https://brewery.com/photo'),/不可用/);
await assert.rejects(()=>createPublicImageReader({resolve,load:async()=>({status:200,headers:{'content-type':'text/html'},bytes})})('https://brewery.com/photo'),/不可用/);
const paid=(amount:string)=>({amount,currency:'CNY',status:'paid',evidence:'支付成功 '+amount});
assert.equal(normalizeProofAmount({visibleText:'支付成功 120.50',amounts:[paid('120.50')],reason:''},'synthetic').amount,'120.50');
assert.equal(normalizeProofAmount({visibleText:'支付成功 120.50 支付成功 200.00',amounts:[paid('120.50'),paid('200.00')],reason:'多笔金额'},'synthetic').amount,null);
assert.equal(normalizeProofAmount({visibleText:'余额200.00',amounts:[{amount:'200.00',currency:'CNY',status:'balance',evidence:'余额200.00'}],reason:''},'synthetic').amount,null);
assert.equal(normalizeProofAmount({visibleText:'支付成功 100',amounts:[paid('999')],reason:''},'synthetic').amount,null);
assert.equal(preparationBeerForm({name:'test',catalog:{'7':''},imageUrl:'/api/beer-images/existing'} as any).imageUrl,'/api/beer-images/existing');
assert.equal(loads,2);console.log('PASS dynamic publisher bytes, SSRF/redirect/content/error guards, actual/ambiguous/unsupported payment facts, legacy image fallback');
