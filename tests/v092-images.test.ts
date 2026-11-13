import assert from 'node:assert/strict';
import {beerImageEditGeometry,beerImageFileIssue,drawBeerImageEdit,originalBeerImageEdit} from '../lib/beer-image-edit';
import {preparationBeerForm,preparationBeerSave} from '../lib/preparation-beer';
import {preparationPayload} from '../lib/preparation-validation';
import {initial,command} from '../lib/domain';
import {requiredCommandPermissions} from '../lib/permissions';

const original=originalBeerImageEdit();
assert.deepEqual(beerImageEditGeometry(1600,1200,original),{turns:0,rotatedWidth:1600,rotatedHeight:1200,width:1600,height:1200,left:0,top:0});
assert.deepEqual(beerImageEditGeometry(1600,1200,{...original,turns:1}),{turns:1,rotatedWidth:1200,rotatedHeight:1600,width:1200,height:1600,left:0,top:0});
assert.deepEqual(beerImageEditGeometry(1600,1200,{...original,square:true,zoom:2,x:100,y:-100}),{turns:0,rotatedWidth:1600,rotatedHeight:1200,width:600,height:600,left:1000,top:0});
assert.equal(beerImageEditGeometry(1600,1200,{...original,turns:-1}).turns,3);
assert.throws(()=>beerImageEditGeometry(10000,10000,original),/4000万/);
assert.throws(()=>beerImageEditGeometry(NaN,100,original));
assert.equal(beerImageFileIssue({size:10,type:'image/webp'}),'');assert.match(beerImageFileIssue({size:0,type:'image/png'}),/非空/);assert.match(beerImageFileIssue({size:20*1024*1024+1,type:'image/jpeg'}),/20MB/);assert.match(beerImageFileIssue({size:10,type:'image/svg+xml'}),/JPG/);
// Preview is scaled, but both render paths use the same crop and transform.
const calls:unknown[][]=[],context={scale:(...args:number[])=>calls.push(['scale',...args]),translate:(...args:number[])=>calls.push(['translate',...args]),rotate:(value:number)=>calls.push(['rotate',value]),drawImage:(...args:unknown[])=>calls.push(['draw',...args])},canvas={width:0,height:0,getContext:()=>context},image={naturalWidth:3200,naturalHeight:2400} as HTMLImageElement,edited={...original,turns:1,square:true,zoom:1.5,x:30,y:-40};
const preview=drawBeerImageEdit(canvas as unknown as HTMLCanvasElement,image,edited,true);assert.equal(canvas.width,1200);const previewTransforms=calls.slice(1);calls.length=0;const output=drawBeerImageEdit(canvas as unknown as HTMLCanvasElement,image,edited);assert.deepEqual(output,preview);assert.equal(canvas.width,1600);assert.deepEqual(calls.slice(1),previewTransforms);

const state=initial('admin'),label='/api/beer-images/11111111-1111-4111-8111-111111111111',photo='/api/beer-images/22222222-2222-4222-8222-222222222222',newLabel='/api/beer-images/33333333-3333-4333-8333-333333333333',newPhoto='/api/beer-images/44444444-4444-4444-8444-444444444444';
const beer={...state.beers[0],abv:'5.2',imageUrl:photo,catalog:{'6':label,'7':photo,'11':'原价'}};state.beers[0]=beer;
const forms=preparationBeerForm(beer);assert.equal(forms.labelUrl,label);assert.equal(forms.imageUrl,photo);
const labelOnly=preparationBeerSave(beer,{...forms,labelUrl:newLabel}),labelSaved=command(state,'beerSave',labelOnly,{id:'admin',name:'合成管理员'}).state.beers[0];assert.equal(labelSaved.id,beer.id);assert.equal(labelSaved.catalog?.['6'],newLabel);assert.equal(labelSaved.catalog?.['7'],photo);assert.equal(labelSaved.imageUrl,photo);assert(requiredCommandPermissions('beerSave',labelOnly,state).includes('beer.image'));
const photoOnly=preparationBeerSave(beer,{...forms,imageUrl:newPhoto}),photoSaved=command(state,'beerSave',photoOnly,{id:'admin',name:'合成管理员'}).state.beers[0];assert.equal(photoSaved.catalog?.['6'],label);assert.equal(photoSaved.catalog?.['7'],newPhoto);assert.equal(photoSaved.imageUrl,newPhoto);assert.equal(photoSaved.catalog?.['11'],'原价');assert.equal(state.kegs.length,0);
const both=preparationBeerSave(beer,{...forms,labelUrl:newLabel,imageUrl:newPhoto}),bothSaved=command(state,'beerSave',both,{id:'admin',name:'合成管理员'}).state.beers[0];assert.equal(preparationBeerForm(bothSaved).labelUrl,newLabel);assert.equal(preparationBeerForm(bothSaved).imageUrl,newPhoto);
const recovered=preparationPayload({activeStage:'information',beerId:beer.id,forms:{...forms,labelUrl:newLabel,imageUrl:newPhoto}});assert.equal(recovered.forms.labelUrl,newLabel);assert.equal(recovered.forms.imageUrl,newPhoto);
const legacy=preparationBeerSave(beer,{...forms,labelUrl:'',imageUrl:'',description:'旧草稿文字'});assert.equal(legacy.catalog['6'],label);assert.equal(legacy.catalog['7'],photo);assert(!('imageUrl' in legacy));
assert.throws(()=>command(state,'beerSave',preparationBeerSave(beer,{...forms,labelUrl:'javascript:alert(1)'}),{id:'admin',name:'合成管理员'}),/图片地址无效/);
console.log('PASS: independent label/photo canonical save and draft recovery, permission requirement, legacy preservation, bounded crop/rotation and shared preview/export geometry.');
