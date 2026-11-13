import assert from 'node:assert/strict';
import {imageSearchDirections} from '../lib/catalog-image-directions';
import type {CatalogRow} from '../lib/catalog';

const values=Array(30).fill('');values[0]='ET Stay(ed) Home 12';values[5]='ET Stay(ed) Home 12';
const page=(url:string,label:string,images:{url:string;caption:string}[]=[])=>({url,label,snippet:label,images,date:'',site:''});
const product='https://untappd.com/b/evil-twin-brewing-nyc-et-stay-ed-home-12/1234567';
const row:CatalogRow={id:'directions',version:1,values,brewery:'Evil Twin NYC',searchPro:{query:'Test',requestId:'x',version:'standard',pages:[
 page(product,'Evil Twin NYC ET Stay(ed) Home 12'),page(product,'ET Stayed Home 12'),
 page('https://untappd.com/b/evil-twin-other/999','ET Stay(ed) Home 13'),
 page('https://www.tavour.com/b/et-stay-home-12','ET Stay(ed) Home 12',[{url:'https://images.tavour.com/stay12.jpg',caption:'can'}]),
 page('https://127.0.0.1/private','ET Stay(ed) Home 12'),page('javascript:alert(1)','ET Stay(ed) Home 12'),
 ]}};
const before=JSON.stringify(row);let requests=0;const originalFetch=globalThis.fetch;
globalThis.fetch=async()=>{requests++;throw Error('Directions must not fetch or write');};
try{
 const links=imageSearchDirections(row);assert.equal(links[0].kind,'untappd');assert.equal(links.filter(d=>d.url===product).length,1);
 assert(!links.some(d=>d.url.includes('/999')||d.url.includes('127.0.0.1')||d.url.startsWith('javascript:')));
 assert(links.some(d=>d.kind==='source'));
 for(const link of links.filter(d=>d.label.startsWith('Google 图片'))){const url=new URL(link.url);assert.equal(url.hostname,'www.google.com');assert.equal(url.searchParams.get('udm'),'2');assert(url.searchParams.get('q')?.includes('"ET Stay(ed) Home 12"'));assert(url.searchParams.get('q')?.includes('"Evil Twin NYC"'));}
 assert.equal(links.filter(d=>d.label.startsWith('Google 图片')).length,2);
 const empty=imageSearchDirections({...row,searchPro:undefined});assert(empty.some(d=>d.label==='查找 Untappd 酒款页'));
 const blank=imageSearchDirections({...row,values:Array(30).fill('')});assert.equal(blank.length,0);
 const officialValues=[...values];officialValues[0]='Active Low';officialValues[5]='Active Low';
 const official=imageSearchDirections({...row,values:officialValues,brewery:'Halfway Crooks',searchPro:{query:'Active Low',requestId:'x',version:'standard',pages:[page('https://halfwaycrooks.beer/beer/active-low/','Halfway Crooks Active Low')]}});
 assert(official.some(d=>d.kind==='official'));assert.equal(requests,0);assert.equal(JSON.stringify(row),before);
 console.log('PASS: manual product/image directions preserve complete identity/version, use real public sources, deduplicate, avoid invented product URLs and make no requests or source changes.');
}finally{globalThis.fetch=originalFetch;}
