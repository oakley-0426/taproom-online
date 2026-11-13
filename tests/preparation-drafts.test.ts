import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {preparationPayload,preparationSaveInput} from '../lib/preparation-validation';
import {preparationAutoSyncConfig,runPreparationAutoSync} from '../lib/preparation-sync';

const payload={activeStage:'information',forms:{beerName:'合成酒',orderReview:JSON.stringify({documentKey:'stable-document',lines:[{beerName:'合成酒',liters:'20'}]}),catalogValues:JSON.stringify(Array(30).fill('')),posterDraft:JSON.stringify({templateId:'local',artwork:'/api/beer-images/example',edits:{title:{text:'合成海报'}}})}};
assert.deepEqual(preparationPayload(payload),payload);
const manualDraft=JSON.stringify({C330:'46.5',C355:'45',C375:'',C400:'4.',C440:'45',CAN:'0'});assert.equal(preparationPayload({...payload,forms:{manualPrices:manualDraft}}).forms.manualPrices,manualDraft,'unfinished or invalid price text remains recoverable as a draft');
assert.equal(preparationSaveInput({key:'source:line:1',expectedVersion:0,payload}).expectedVersion,0);
assert.equal(preparationPayload({...payload,purchaseId:'existing-purchase',beerId:'existing-beer',forms:{beerBaseHash:'a'.repeat(64)}}).forms.beerBaseHash,'a'.repeat(64));
for(const bad of [
  {...payload,activeStage:'registered'},
  {...payload,completed:true},
  {...payload,forms:{...payload.forms,secret:'unsupported'}},
  {...payload,forms:{beerName:'x'.repeat(501)}},
  {...payload,forms:{beerBaseHash:'unverified-base'}},
  {...payload,forms:{orderReview:'not-json'}},
  {...payload,forms:{manualPrices:'not-json'}},
  {...payload,forms:{manualPrices:'[]'}},
  {...payload,forms:{manualPrices:'{"UNKNOWN":"45"}'}},
  {...payload,forms:{manualPrices:'{"C330":45}'}},
  {...payload,forms:{manualPrices:'{"__proto__":{"C330":"45"}}'}},
  {...payload,forms:{posterDraft:JSON.stringify({artwork:'data:image/png;base64,abc'})}},
  {...payload,forms:{posterDraft:JSON.stringify({artwork:'blob:temporary'})}},
  {...payload,forms:{posterDraft:JSON.stringify({artwork:'javascript:alert(1)'})}},
  {...payload,forms:{catalogValues:'{"__proto__":{"approved":true}}'}},
  {...payload,sourceId:'a'.repeat(64)},
])assert.throws(()=>preparationPayload(bad));
assert.throws(()=>preparationPayload({...payload,forms:{description:'中'.repeat(8000),orderReview:JSON.stringify({text:'中'.repeat(99000)}),posterDraft:JSON.stringify({text:'中'.repeat(249000)})}}),/上限/);
assert.throws(()=>preparationSaveInput({key:'a',expectedVersion:-1,payload}));
assert.throws(()=>preparationSaveInput({key:'a',expectedVersion:0,payload,registered:true}));
assert.deepEqual(preparationAutoSyncConfig({}),{enabled:false});
assert.deepEqual(await runPreparationAutoSync({env:{}}),{enabled:false,state:'disabled',message:'飞书后台自动同步尚未启用'});
const offlineEnv:NodeJS.ProcessEnv={...process.env,FEISHU_AUTO_SYNC_ENABLED:'false'};delete offlineEnv.MONGODB_URI;
const disabledCli=spawnSync(process.execPath,['--import','tsx','scripts/feishu-auto-sync.mts','--once'],{encoding:'utf8',env:offlineEnv});assert.equal(disabledCli.status,0,disabledCli.stderr);assert.match(disabledCli.stdout,/未启用/);
assert.throws(()=>preparationAutoSyncConfig({FEISHU_AUTO_SYNC_ENABLED:'true'}),/配置/);
assert.throws(()=>preparationAutoSyncConfig({FEISHU_AUTO_SYNC_ENABLED:'true',FEISHU_AUTO_SYNC_USER_ID:'worker',FEISHU_AUTO_SYNC_INTERVAL_SECONDS:'1'}),/配置/);
assert.deepEqual(preparationAutoSyncConfig({FEISHU_AUTO_SYNC_ENABLED:'true',FEISHU_AUTO_SYNC_USER_ID:'worker'}),{enabled:true,userId:'worker',intervalSeconds:120,lookbackDays:30,maxPages:100});
console.log('Preparation draft schema, safe poster references and disabled worker checks passed');

const {bindPreparationBeer,preparationBeerForm}=await import('../lib/preparation-beer');
const {initial}=await import('../lib/domain');
const existingBeer={...initial('owner').beers[0],abv:'5.2',catalog:{'2':'已核对主档介绍','5':'Synthetic Existing'}};
const unbound={activeStage:'information' as const,purchaseId:'unlinked-purchase',forms:{...preparationBeerForm(),manualPrices:'{\"C330\":\"46\"}',posterDraft:'{\"note\":\"保留海报稿\"}',selectedCupId:'C330'}};
const bound=bindPreparationBeer(unbound,'unlinked-purchase',existingBeer,'a'.repeat(64));assert.equal(bound.forms.beerName,existingBeer.name);assert.equal(bound.forms.description,'已核对主档介绍');assert.equal(bound.forms.beerBaseHash,'a'.repeat(64));assert.equal(bound.forms.manualPrices,unbound.forms.manualPrices);assert.equal(bound.forms.posterDraft,unbound.forms.posterDraft);assert.equal(bound.forms.selectedCupId,'C330');
for(const patch of [{beerName:'人工名称'},{description:'本页尚未核对介绍'},{imageUrl:'/api/beer-images/synthetic-local'}]){const edited={...unbound,forms:{...unbound.forms,...patch}},kept=bindPreparationBeer(edited,'unlinked-purchase',existingBeer,'a'.repeat(64));assert.deepEqual(kept.forms,edited.forms,'Any information edit requires explicit rebase; the entire draft is preserved');assert.equal(kept.beerId,existingBeer.id);assert.equal(kept.forms.beerBaseHash,undefined);}
assert.equal(bindPreparationBeer(unbound,'other-purchase',existingBeer,'a'.repeat(64)),unbound);
assert.equal(bindPreparationBeer(bound,'unlinked-purchase',{...existingBeer,name:'另一份更新'},'b'.repeat(64)),bound,'An existing binding is never silently rebased');
console.log('First preparation identity binding fills only untouched information and preserves pricing, media and edited drafts');
