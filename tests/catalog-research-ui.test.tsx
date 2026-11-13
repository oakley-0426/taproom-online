import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import CatalogImageDirections from '../app/catalog-image-directions';
import {renderToStaticMarkup} from 'react-dom/server';
import CatalogInlineResearch from '../app/catalog-inline-research';
import CatalogRowEditor from '../app/catalog-row-editor';
import type {CatalogRow} from '../lib/catalog';
import {searchBeer,searchConfiguration} from '../lib/catalog-search';
import {mergeDraftResearch} from '../lib/catalog-search-draft';
import {catalogSearchState,catalogSearchCounts} from '../lib/catalog-search-state';
import CatalogResearchReview from '../app/catalog-research-review';
import CatalogResearchResultStatus from '../app/catalog-research-result-status';
import {CatalogSearchServiceDetails} from '../app/catalog-search-service-status';
const row:CatalogRow={id:'test',version:0,values:Array(30).fill(''),sources:[{url:'https://brewery.example/beer',label:'酒厂产品页'}],review:{testedAt:'2026-10-14',identity:'missing',warning:'',evidence:[{field:2,value:'无引用介绍',url:'',quote:'',state:'rejected'},{field:1,value:'7.4',url:'https://brewery.example/beer',quote:'7.4% ABV',state:'needs_review'},{field:5,value:'Chapter & Verse',url:'javascript:alert(1)',quote:'',state:'rejected'}]}};
const markup=renderToStaticMarkup(<CatalogInlineResearch row={row} complete busy={false} onConfirm={()=>{}}/>);
assert(markup.includes('信息来源：'));assert(markup.includes('酒厂产品页 · brewery.example ↗'));assert(markup.indexOf('酒厂产品页 · brewery.example ↗')<markup.lastIndexOf('查看引用依据'));assert(markup.includes('未提供可追溯来源'));assert(!markup.includes('href="javascript:'));
const unknown=renderToStaticMarkup(<CatalogInlineResearch row={{...row,sources:[]}} complete onConfirm={()=>{}}/>);assert(unknown.includes('本次搜索未取得该来源'));
assert.equal((markup.match(/确认并保存<\/button>/g)||[]).length,3);assert(!markup.includes('disabled=""'));
const running=renderToStaticMarkup(<CatalogInlineResearch row={row} complete busy onConfirm={()=>{}}/>);assert(running.includes('disabled=""'));
const legacy=renderToStaticMarkup(<CatalogInlineResearch row={{...row,values:row.values.map((v,i)=>i===2?'服务端已有介绍':v),review:{...row.review!,evidence:[]}}} complete onConfirm={()=>{}}/>);assert(legacy.includes('服务端已有介绍'));assert(!legacy.includes('disabled=""'));
const linked=renderToStaticMarkup(<CatalogRowEditor row={{...row,beerId:'stable-master',linkedBeerId:'stable-master',review:undefined,values:row.values.map((value,index)=>index===0?'合成已关联酒款':value),brewery:'合成酒厂'}} beers={[]} options={[]} busy={false} error="" onSearch={()=>{}} onPreview={()=>{}} onConfirmImage={()=>{}} onEdit={()=>{}} onName={()=>{}} onClassification={()=>{}} onBeer={()=>{}} onAdd={()=>{}} onSave={()=>{}} onSaveNext={()=>{}} onClose={()=>{}}/>);
assert(linked.includes('按酒名搜集资料'),'Linked records without prior reviews expose the research entry');assert(linked.includes('仅在点击搜索或按回车后检索'));assert(linked.includes('建议图片搜索的方向'));assert(linked.includes('收起，保留填写'));assert(linked.includes('stable-master')===false,'Master identity is retained by the row, never offered as an editable browser field');
console.log('PASS: visible per-field provenance, explicit missing sources, safe links and manual confirmation for unverified fields.');

// Exercise the actual offline path that used to create review.testedAt:"" and
// make every review count as "已检索", rather than constructing the fixed view.
const configurationKeys=['BEER_SEARCH_PROVIDER','TENCENT_SEARCHPRO_API_KEY','TENCENTCLOUD_WSA_APIKEY','TENCENT_TOKENHUB_API_KEY'] as const;
const priorConfiguration=Object.fromEntries(configurationKeys.map(key=>[key,process.env[key]])),priorFetch=globalThis.fetch;
try{
 for(const key of configurationKeys)delete process.env[key];
 globalThis.fetch=async()=>{throw Error('Offline queries must not call a provider');};
 const localValues=Array(30).fill('');localValues[0]='离线合成酒';localValues[1]='5.2';localValues[2]='已有本地介绍';
 const blank={id:'offline',version:0,values:localValues.map((value,index)=>index===0?value:'')};
 const offline=mergeDraftResearch(blank,await searchBeer({name:localValues[0]},[{values:localValues}]),'offline-key');
 assert.equal(catalogSearchState(offline).kind,'local');assert(offline.review?.testedAt);
 const inlineOffline=renderToStaticMarkup(<CatalogInlineResearch row={offline} complete onConfirm={()=>{}}/>);
 assert(inlineOffline.includes('本地参考 · 待联网核实'));assert(inlineOffline.includes('本地查询时间'));assert(inlineOffline.includes('已有本地介绍'));assert(!inlineOffline.includes('Invalid Date'));assert(!inlineOffline.includes('1970'));
 const pending=mergeDraftResearch({...blank,id:'pending'},await searchBeer({name:'无本地资料'},[]),'pending-key');
 assert.equal(catalogSearchState(pending).kind,'pending');
 const reviewOffline=renderToStaticMarkup(<CatalogResearchReview rows={[offline,pending]} admin busy={false} draft={false} onCommit={async()=>{}} onPreview={()=>{}}/>);
 assert(reviewOffline.includes('1 款本地参考，待联网'));assert(reviewOffline.includes('1 款待联网'));assert(!reviewOffline.includes('款已检索'));assert(!reviewOffline.includes('款联网完成'));
 const passage={url:'/api/catalog/files/local/source',label:'合成本地资料',snippet:'合成酒介绍'};
 const library=mergeDraftResearch({...blank,id:'library'},await searchBeer({name:'合成酒'},[],undefined,undefined,Promise.resolve([passage])),'library-key');
 assert.equal(catalogSearchState(library).kind,'local');assert.equal(library.review?.evidence[0].url,passage.url);
 const oldDates=['','broken-date','   '];
 for(const testedAt of oldDates){
  const old={...row,review:{...row.review!,testedAt}};
  assert.equal(catalogSearchState(old).kind,'unknown');
  const historical=renderToStaticMarkup(<CatalogResearchResultStatus row={old}/>);
  assert(historical.includes('历史资料 · 联网状态未记录'));assert(historical.includes('检索时间未记录'));assert(!historical.includes('Invalid Date'));assert(!historical.includes('1970'));
 }
 const dated=renderToStaticMarkup(<CatalogResearchResultStatus row={{...row,review:{...row.review!,testedAt:'2026-10-24T06:00:00.000Z'}}}/>);assert(dated.includes('2026'));assert(!dated.includes('Invalid Date'));
 process.env.TENCENT_SEARCHPRO_API_KEY='synthetic-search-key';
 assert.equal(searchConfiguration().configured,true);assert.equal(searchConfiguration().providerVerified,false);
 const loaded=renderToStaticMarkup(<CatalogSearchServiceDetails service={{scopeKey:'test',checking:false,configuration:searchConfiguration(),recheck:()=>{}}}/>);
 assert(loaded.includes('联网搜索：配置已加载'));assert(loaded.includes('资料研究模型：未启用'));assert(loaded.includes('配置状态不代表提供方调用成功'));assert(loaded.includes('重新检查联网服务'));assert(!loaded.includes('synthetic-search-key'));
 globalThis.fetch=async()=>new Response('synthetic rate limit',{status:429});
 const failed=mergeDraftResearch({...blank,id:'failed'},await searchBeer({name:'合成酒'},[],undefined,undefined,Promise.resolve([passage])),'failed-key');
 assert.equal(catalogSearchState(failed).kind,'failed');assert.equal(failed.review?.evidence[0].url,passage.url,'Local evidence survives a provider failure');
 const failedMarkup=renderToStaticMarkup(<CatalogInlineResearch row={failed} complete/>);assert(failedMarkup.includes('联网检索失败'));assert(!catalogSearchCounts([failed]).includes('联网完成'));
 globalThis.fetch=async(input)=>{assert.equal(String(input),'https://api.wsa.cloud.tencent.com/SearchPro');return Response.json({Response:{Pages:[]}});};
 const online=mergeDraftResearch({...blank,id:'online'},await searchBeer({name:'合成酒'},[]),'online-key');
 assert.equal(catalogSearchState(online).kind,'online');assert.equal(online.review?.identity,'missing','A successful provider response does not establish a beer identity');
 const onlineMarkup=renderToStaticMarkup(<CatalogInlineResearch row={online} complete/>);assert(onlineMarkup.includes('联网检索已完成 · 待人工核对'));assert(!onlineMarkup.includes('Invalid Date'));assert.equal(catalogSearchCounts([online]),'1 款联网完成');
 const oldLocal=mergeDraftResearch(blank,{values:localValues,sources:[],candidates:[],status:'本地参考 · 待联网核实',mode:'local',message:'本地参考'},'legacy-key');
 assert.equal(catalogSearchState(oldLocal).kind,'local');assert.equal(catalogSearchState(oldLocal).date,'','Old local receipts retain their status without inventing a timestamp');
}finally{globalThis.fetch=priorFetch;for(const key of configurationKeys){if(priorConfiguration[key]===undefined)delete process.env[key];else process.env[key]=priorConfiguration[key];}}
console.log('PASS: searchBeer → draft merge → rendered offline/pending/failed/online states, honest counts, unverified provider configuration and legacy dates.');

// R004: the preparation editor and catalog render the same direction cards and load
// the same complete layout, including independent touch targets at narrow widths.
const directionValues=Array(30).fill('');directionValues[0]='合成酒 中文第2版';directionValues[5]='Bright & Sunny 2026 (Batch #2)';
const directionMarkup=renderToStaticMarkup(<CatalogImageDirections row={{id:'synthetic-directions',version:0,values:directionValues,brewery:'合成酒厂',breweryEnglishName:'North & South Brewery'}}/>);
assert(directionMarkup.includes('class="catalog-image-directions"'));assert(directionMarkup.includes('class="catalog-image-direction-links"'));
assert.equal((directionMarkup.match(/<a /g)||[]).length,3,'Each search is a separate native link card');
for(const label of ['查找 Untappd 酒款页','Google 图片 · 酒标','Google 图片 · 罐瓶实拍'])assert(directionMarkup.includes(label));
for(const match of directionMarkup.matchAll(/<a href="([^"]+)"/g)){const url=new URL(match[1].replaceAll('&amp;','&'));assert(url.searchParams.get('q')?.includes('Bright & Sunny 2026 (Batch #2)'));assert(url.searchParams.get('q')?.includes('North & South Brewery'));}
assert(directionMarkup.includes('target="_blank" rel="noopener noreferrer"'));assert(directionMarkup.includes('再上传或确认保存'));
const updatedDirections=renderToStaticMarkup(<CatalogImageDirections row={{id:'synthetic-directions',version:0,values:directionValues.map((value,index)=>index===5?'New Version 2027':value),breweryEnglishName:'Changed Brewery'}}/>);assert(updatedDirections.includes('New+Version+2027'));assert(updatedDirections.includes('Changed+Brewery'));assert(!updatedDirections.includes('Bright+%26+Sunny'));
const directionCss=readFileSync(new URL('../app/catalog-image-directions.css',import.meta.url),'utf8');assert(directionCss.includes('display:grid'));assert(directionCss.includes('min-height:44px'));assert(directionCss.includes(':focus-visible'));assert.match(directionCss,/@media\(max-width:560px\).*grid-template-columns:1fr/);
assert(readFileSync(new URL('../app/catalog.css',import.meta.url),'utf8').startsWith('@import "./catalog-image-directions.css";'));
assert(readFileSync(new URL('../app/preparation/preparation.css',import.meta.url),'utf8').startsWith('@import "../catalog-image-directions.css";'));
const preparationSource=readFileSync(new URL('../app/preparation/preparation-workspace.tsx',import.meta.url),'utf8');assert(preparationSource.includes('<CatalogImageDirections row='));assert(!preparationSource.includes('className="prep-search-links"'));
console.log('PASS: shared catalog/preparation direction cards, three independent links, live bilingual/version context, touch targets, keyboard focus and narrow-screen layout.');
