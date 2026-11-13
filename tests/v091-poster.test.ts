import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {legacyPosterTemplates,currentPosterTemplates,currentPosterTemplate,posterTemplateById} from '../lib/poster-template-versions';
import {posterBeerContent,posterBeerOptions,type PosterBeer} from '../lib/poster-beers';
import {lifecyclePosterTemplateMatches,lifecyclePosterPriceIncluded,lifecyclePosterPriceText} from '../lib/lifecycle-poster';
import {parsePosterCopyModelContent,PosterCopyResultError} from '../lib/poster-copy-model';
import {createPosterPsd} from '../lib/poster-psd';
import {drawPosterText,POSTER_WIDTH,POSTER_HEIGHT,type PosterEdits} from '../lib/poster-renderer';
import {previewPricing,pricingConfiguration} from '../lib/pricing';
const beer:PosterBeer={id:'beer:synthetic-v091',name:'合成酒款',brewery:'合成酒厂',english:'Synthetic',style:'金色艾尔',origin:'中国',abv:'0',rating:'4.05',description:'IBU 25。清爽干净。',tags:[],artwork:'',status:'合成资料'};
const pricing=previewPricing({pricingMode:'standard',ruleSetVersion:pricingConfiguration().version,purchaseCost:'629',containerId:'20L',selectedCupId:'C400',costAdjustment:'none'}),plan={pricing,cup:{pricingCupId:'C400' as const,catalogCupId:'synthetic-cup',catalogCupName:'合成直杯'}};
const price=lifecyclePosterPriceText(plan);
const intersects=(a:{x:number;y:number;width:number;height:number},b:{x:number;y:number;width:number;height:number})=>a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y;
function canvas(width:number,height:number){const ctx={font:'64px PosterBold',textBaseline:'',fillStyle:'',textAlign:'',letterSpacing:'',measureText:(text:string)=>({width:Array.from(text).length*Number(ctx.font.match(/([\d.]+)px/)?.[1]??64)*.65,actualBoundingBoxAscent:50}),save(){},restore(){},translate(){},transform(){},scale(){},fillText(){},drawImage(){},fillRect(){},strokeRect(){}};return {width,height,getContext:()=>ctx} as unknown as HTMLCanvasElement;}
for(const original of legacyPosterTemplates){
 const next=currentPosterTemplate(original),priceField=next.fields.find(field=>field.key==='price')!;
 assert.notEqual(original.id,next.id);assert.equal(next.sourceTemplateId,original.id);assert.equal(posterTemplateById(next.id),next);assert.equal(posterTemplateById(original.id),original);
 assert.equal(next.background,original.background);assert.equal(next.layerManifest,original.layerManifest);assert(!original.fields.some(field=>field.key==='price'));
 for(const field of original.fields)assert.deepEqual({...next.fields.find(item=>item.key===field.key),label:field.label},field,'Original source geometry/typography stays unchanged');
 assert(!original.fields.some(field=>intersects(priceField,field)));assert(!original.artwork||!intersects(priceField,original.artwork));
 const content=posterBeerContent(beer,next),edits:PosterEdits={...content.edits,price:{text:price,scale:1,color:priceField.color,fit:'adapt' as const}},attributes=content.edits.attributes.text;
 assert.equal(attributes,'中国  ABV: 0%  IBU: 25');assert.equal(edits.attributes.text,attributes);assert.equal(content.edits.ratingLabel.text,'UNTAPPD','The source caption is fixed independently of verification; numeric facts are unchanged');
 assert(lifecyclePosterPriceIncluded(plan,next,edits,'price'));assert(!lifecyclePosterPriceIncluded(plan,next,{...edits,attributes:edits.price},'attributes'));
 assert(drawPosterText(canvas(POSTER_WIDTH,POSTER_HEIGHT).getContext('2d')!,priceField,edits.price).fits);
 assert(lifecyclePosterTemplateMatches({templateId:original.id,templateSnapshot:structuredClone(original)},original));assert(!lifecyclePosterTemplateMatches({templateId:original.id,templateSnapshot:original},next));
}
const raw=JSON.stringify({candidates:[{copy:{headline:'合成主题',taste:'自在\n慢饮',tagline:'坐坐聊聊'}}]});
for(const content of [raw,'```json\n'+raw+'\n```','```JSON '+raw+'```',[{type:'text',text:raw.slice(0,15)},{type:'text',text:raw.slice(15)}]])assert.deepEqual(parsePosterCopyModelContent({choices:[{finish_reason:'stop',message:{content}}]}),JSON.parse(raw));
for(const [reason,content,code] of [['length',raw,'truncated'],['max_tokens',raw,'truncated'],['stop',' ','empty'],['stop',raw.slice(0,-2),'format'],['stop','说明'+raw,'format'],['stop','```json\n'+raw+'\n```\n附言','format'],['tool_calls',raw,'format'],['stop',[{type:'reasoning',text:raw}],'format']] as const)assert.throws(()=>parsePosterCopyModelContent({choices:[{finish_reason:reason,message:{content}}]}),error=>error instanceof PosterCopyResultError&&error.reasonCode===code);
const values=Array(30).fill('');values[0]='合成';values[3]='4.05';
const confirmed=posterBeerOptions([],[{id:'synthetic',version:1,values,review:{testedAt:'2026-10-24T00:00:00Z',identity:'matched',warning:'',evidence:[{field:3,value:'4.05',url:'https://untappd.com/b/synthetic/12345',quote:'4.05 from 500 ratings',platform:'Untappd',ratingCount:500,state:'needs_review'}],applied:[{field:3,value:'4.05',previous:'',sourceUrl:'https://untappd.com/b/synthetic/12345',at:'2026-10-24T00:00:00Z',by:'synthetic'}]}}])[0];assert(confirmed.ratingVerified);assert.equal(posterBeerContent(confirmed,currentPosterTemplates[0]).edits.ratingLabel.text,'UNTAPPD');
const modern=currentPosterTemplates[1],content=posterBeerContent(beer,modern),priceField=modern.fields.find(field=>field.key==='price')!;
const edits=Object.fromEntries(modern.fields.map(field=>[field.key,{text:'',scale:1,color:field.color,hidden:true,fit:'adapt' as const}]));edits.attributes={...content.edits.attributes,hidden:false,fit:'adapt'};edits.price={text:price,scale:1,color:priceField.color,hidden:false,fit:'adapt'};
const psd=await createPosterPsd(modern,edits,'',canvas(POSTER_WIDTH,POSTER_HEIGHT),{manifest:JSON.parse(readFileSync('public'+modern.layerManifest,'utf8')),createCanvas:canvas,loadImage:async()=>({width:1,height:1}) as HTMLImageElement});
const texts=psd.children?.[1].children;assert.equal(texts?.find(layer=>layer.name==='杯型 / 容量 / 价格')?.text?.text,price);assert.equal(texts?.find(layer=>layer.name==='产地 / ABV / IBU')?.text?.text,content.edits.attributes.text);assert.notDeepEqual(texts?.find(layer=>layer.name==='杯型 / 容量 / 价格')?.text?.transform,texts?.find(layer=>layer.name==='产地 / ABV / IBU')?.text?.transform);
console.log('PASS: 17 explicit price-layout identities preserve legacy templates, independent visible attributes/prices and PSD text; unknown rating provenance stays pending; complete provider formats, empty/truncated/malformed output classified.');

const scoreUrl='https://untappd.com/b/synthetic-product/1234',scoreRow={id:'synthetic-row',version:1,beerId:'synthetic-v091',values:['合成酒款','0','','4.05'],review:{testedAt:'2026-10-24',identity:'matched' as const,warning:'',evidence:[],applied:[{field:3,value:'4.05',previous:'',sourceUrl:scoreUrl,at:'2026-10-24',by:'合成管理员',action:'confirmed' as const}]}};
const master={id:'synthetic-v091',name:'合成酒款',brewery:'合成酒厂',style:'拉格',origin:'中国',abv:'0',tags:[],catalog:{'3':'4.05'}};
assert.equal(posterBeerOptions([master],[scoreRow])[0].ratingVerified,false,'An old adoption URL alone cannot prove an Untappd rating');
const proven={...scoreRow,review:{...scoreRow.review,evidence:[{field:3,value:'4.05',url:scoreUrl,quote:'4.05 from 500 ratings',platform:'Untappd',ratingCount:500,state:'needs_review' as const}]}};
assert.equal(posterBeerOptions([master],[proven])[0].ratingVerified,true,'Saved rating and adoption must match the actual platform/count evidence');
