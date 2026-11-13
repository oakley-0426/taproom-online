import assert from 'node:assert/strict';
import {classificationAdoption,classificationPatch,classificationIssue,selectedClassificationLabel} from '../lib/catalog-classifications';
import {preparationBeerForm,preparationBeerSave} from '../lib/preparation-beer';
import {initial} from '../lib/domain';
const options=[{kind:'style' as const,name:'合成印度淡色艾尔',base:'美式IPA'},{kind:'origin' as const,name:'合成群岛',base:'日本'}];
assert.deepEqual(classificationAdoption('style','合成印度淡色艾尔',options),{style:'美式IPA',styleLabel:'合成印度淡色艾尔'});
assert.deepEqual(classificationAdoption('origin','合成群岛',options),{origin:'日本',originLabel:'合成群岛'});
assert.deepEqual(classificationAdoption('style','拉格',options),{style:'拉格',styleLabel:''});
assert.deepEqual(classificationAdoption('origin','日本',options),{origin:'日本',originLabel:''});
// Unregistered source text stays visible; no catch-all classification is invented.
const unresolved=classificationAdoption('style','未登记的原文风格',options);
assert.deepEqual(unresolved,{style:'待分类',styleLabel:'未登记的原文风格'});
assert.match(classificationIssue('style',unresolved.style!,unresolved.styleLabel,options),/未登记的原文风格.*尚未登记/);
assert.match(classificationIssue('origin','其他','合成群岛',options),/产地.*合成群岛.*日本.*基础分类不匹配/);
assert.equal(classificationIssue('style','美式IPA','合成印度淡色艾尔',options),'');
assert.throws(()=>selectedClassificationLabel('style','世涛','合成印度淡色艾尔',options),/酒型.*美式IPA.*基础分类不匹配/);
assert.equal(selectedClassificationLabel('style','拉格','拉格',options),'','Legacy duplicate base labels carry no separate classification');
assert.equal(selectedClassificationLabel('origin','日本',null,options),'');
// Restored mismatches remain actionable; reselecting an existing option pairs its base.
const beer=initial('admin').beers[0],oldDraft={...preparationBeerForm(beer),style:'其他',styleLabel:'合成印度淡色艾尔',origin:'其他',originLabel:'合成群岛',abv:'5'};
assert(classificationIssue('style',oldDraft.style,oldDraft.styleLabel,options));
const resolved={...oldDraft,...classificationPatch('style',oldDraft.styleLabel,options),...classificationPatch('origin',oldDraft.originLabel,options)};
const saved=preparationBeerSave(beer,resolved);
assert.equal(saved.id,beer.id);assert.equal(saved.style,'美式IPA');assert.equal(saved.styleLabel,'合成印度淡色艾尔');assert.equal(saved.origin,'日本');assert.equal(saved.originLabel,'合成群岛');
const switched={...resolved,...classificationPatch('style','世涛',options)};
assert.equal(switched.styleLabel,'');assert.equal(switched.originLabel,'合成群岛','Changing one category preserves the unrelated detailed category');
console.log('PASS: registered supplier/search classification adoption, visible unresolved source text, actionable field mismatch, legacy base labels, restored draft repair and same-ID save.');
