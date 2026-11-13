import assert from 'node:assert/strict';
import {beerInformationForm,beerInformationSave,encodeBeerInformationDraft,decodeBeerInformationDraft} from '../lib/beer-information-draft';
import {beerAbvIssue} from '../lib/beer-information';
import {initial,command} from '../lib/domain';
import {catalogValues,type CatalogRow} from '../lib/catalog';
import {applyCatalogNameEvidence,editCatalogRow,mergeCatalogDrafts,encodeCatalogDraft,decodeCatalogDraft} from '../lib/catalog-drafts';
const owner={id:'owner',name:'合成管理员'},state=initial(owner.id),payload={name:'合成英文对照酒',brewery:'合成酒厂',style:'拉格',origin:'中国',tags:[]};
for(const abv of [undefined,null,'','  ','\t']){
 assert.match(beerAbvIssue(abv,{required:true}),/请填写酒精度/);
 assert.throws(()=>command(state,'beerSave',{...payload,abv},owner),/请填写酒精度/);
}
for(const abv of ['abc','NaN','Infinity','-1','100.1',{},[],false])assert.match(beerAbvIssue(abv,{required:true}),/有效数值/);
for(const abv of ['0',0,'6.5','100']){
 assert.equal(beerAbvIssue(abv,{required:true}),'');
 const saved=command(state,'beerSave',{...payload,abv},owner).state;
 assert.equal(saved.beers.at(-1)!.abv,String(abv));assert.equal(saved.kegs.length,0);
}
assert.equal(beerAbvIssue('',{required:false}),'');assert.equal(state.beers[0].abv,'','Historical gaps are preserved');
assert.throws(()=>command(state,'beerSave',{...payload,abv:'',beerInformation:'draft'},owner),/请填写酒精度/,'Payload cannot enable the internal purchase placeholder boundary');
assert.throws(()=>command(state,'beerSave',{...payload,abv:''},{id:'staff',name:'合成员工'}),/管理员/,'Permission checks remain first');
const placeholder=command(state,'beerSave',{...payload,abv:''},owner,undefined,{beerInformation:'draft'}).state;
assert.equal(placeholder.beers.at(-1)!.abv,'');assert.equal(placeholder.kegs.length,0);
assert.equal(state.beers.length,4,'Rejected or draft commands do not mutate the original');
const bilingual=command(state,'beerSave',{...payload,abv:'0',breweryEnglishName:'  Synthetic Brewery  ',catalog:{'5':'Synthetic Beer','3':'4.1'}},owner).state;
const beer=bilingual.beers.at(-1)!,retained=command(bilingual,'beerSave',{...payload,id:beer.id,abv:'0'},owner).state.beers.at(-1)!;
assert.equal(retained.id,beer.id);assert.equal(retained.breweryEnglishName,'Synthetic Brewery');assert.equal(retained.catalog?.['5'],'Synthetic Beer');assert.equal(retained.catalog?.['3'],'4.1','Existing ratings are not erased');
assert.throws(()=>command(bilingual,'beerSave',{...retained,breweryEnglishName:'Wrong\nBrewery'},owner),/英文名称/);
const cleared=command(bilingual,'beerSave',{...retained,breweryEnglishName:'',catalog:{...retained.catalog,'5':''}},owner).state.beers.at(-1)!;
assert.equal(cleared.breweryEnglishName,undefined);assert.equal(cleared.catalog?.['5'],'');
const row:CatalogRow={id:'row',version:1,beerId:beer.id,values:Array(30).fill(''),breweryEnglishName:'Synthetic Brewery'};
assert.equal(catalogValues(row,bilingual,[],[])[5],'Synthetic Beer');
const local=editCatalogRow(row,{breweryEnglishName:'Hand Edited Brewery'}),encoded=encodeCatalogDraft('owner',[local],3),decoded=decodeCatalogDraft(encoded,'owner')!;
assert.equal(decoded.rows[0].breweryEnglishName,'Hand Edited Brewery');
const merged=mergeCatalogDrafts([{...row,version:2,breweryEnglishName:'Other Saved Brewery'}],decoded.rows)[0];
assert.equal(merged.breweryEnglishName,'Hand Edited Brewery');assert(merged.draftConflicts?.some(conflict=>conflict.field==='breweryEnglishName'));
console.log('PASS: completed ABV validation, zero handling, historical/draft compatibility, permissions, shared bilingual fields and draft conflict recovery.');

const incompleteForm=beerInformationForm({...state.beers[0],breweryEnglishName:'Unsaved Brewery',catalog:{'5':'Unsaved Beer'}}),originalBaseline=JSON.stringify(beerInformationForm(state.beers[0]));
const informationRaw=encodeBeerInformationDraft('owner',incompleteForm,originalBaseline),informationDraft=decodeBeerInformationDraft(informationRaw,'owner')!;
assert.equal(informationDraft.form.abv,'');assert.equal(informationDraft.form.breweryEnglishName,'Unsaved Brewery');assert.equal(informationDraft.form.catalog?.['5'],'Unsaved Beer');assert.equal(informationDraft.baseline,originalBaseline);
assert.equal(decodeBeerInformationDraft(informationRaw,'another-owner'),null,'Account isolation remains explicit');
assert.equal(decodeBeerInformationDraft(JSON.stringify({...JSON.parse(informationRaw),form:{...incompleteForm,password:'never copy'}}),'owner'),null,'Only beer editing fields may enter a recovered form');
assert.equal(decodeBeerInformationDraft(JSON.stringify({...JSON.parse(informationRaw),baseline:'{}'}),'owner'),null);
console.log('PASS: incomplete beer-information drafts retain translations and original edit baseline, reject other accounts and unexpected fields.');

const remoteArtwork={...retained,catalog:{...retained.catalog,'7':'https://synthetic.example/product.png'}},artworkForm=beerInformationForm(remoteArtwork),artworkBaseline=JSON.stringify(artworkForm);
const preservedArtwork=command({...bilingual,beers:bilingual.beers.map(item=>item.id===retained.id?remoteArtwork:item)},'beerSave',beerInformationSave({...artworkForm,breweryEnglishName:'Only Translation Changed'},artworkBaseline),owner).state.beers.at(-1)!;
assert.equal(preservedArtwork.catalog?.['7'],remoteArtwork.catalog['7'],'Unrelated translation edits preserve saved catalog-only artwork');
assert.equal(beerInformationSave({...artworkForm,imageUrl:'/api/beer-images/11111111-1111-4111-8111-111111111111'},artworkBaseline).imageUrl,'/api/beer-images/11111111-1111-4111-8111-111111111111');

const nameA={field:'beerEnglishName' as const,value:'Name A',url:'https://synthetic.example/beer',quote:'Name A'},nameB={...nameA,value:'Name B',quote:'Name B'},splitRow={...row,values:row.values.map((value,index)=>index===2?'Keep this description':value),review:{identity:'matched',testedAt:'2026-10-24',warning:'',evidence:[],nameEvidence:[nameA,nameB]}};
let applied=applyCatalogNameEvidence(splitRow,nameA)!;applied=applyCatalogNameEvidence(applied,nameB)!;applied=applyCatalogNameEvidence(applied,nameA)!;
assert.equal(applied.values[5],'Name A');assert.equal(applied.values[2],'Keep this description');assert.equal(applied.beerId,row.beerId);assert.equal(applied.dirty,true);
assert.equal(applyCatalogNameEvidence(applied,{...nameA,value:'Other stale choice'}),null,'Old or foreign-row choices cannot enter the current editor');
