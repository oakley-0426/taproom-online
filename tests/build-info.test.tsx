import assert from 'node:assert/strict';
import {realpathSync} from 'node:fs';
import {dirname} from 'node:path';
import {renderToStaticMarkup} from 'react-dom/server';
import {APP_VERSION} from '../lib/version';
import {BUILD_INFO,publicBuildInfo,safeBuildCommit,safeDeploymentEnvironment} from '../lib/build-info';
import {captureBuildInfo,publicBuildEnvironment} from '../scripts/build-info';
import BuildIdentity from '../app/build-identity';

const directory=realpathSync(process.cwd()),sha='a1'.repeat(20),sha256='a'.repeat(64);
const fakeGit=(status='',commit=sha,top=directory)=>(args:readonly string[])=>{
  if(args[0]==='rev-parse'&&args[1]==='--show-toplevel')return top+'\n';
  if(args[0]==='rev-parse'&&args[1]==='--verify')return commit+'\n';
  if(args[0]==='status')return status;
  throw Error('Unexpected git command');
};
for(const commit of [sha,sha.toUpperCase(),sha256]) assert.equal(safeBuildCommit(commit),commit.toLowerCase());
for(const value of ['79d740a','HEAD','',sha+'\n','/private/path',null,42])assert.equal(safeBuildCommit(value),null);
for(const environment of ['development','test','staging','production','unmarked'])assert.equal(safeDeploymentEnvironment(environment),environment);
for(const environment of [undefined,'','NODE_ENV=production','TEST','__proto__','/private/production','mongodb://credential@host/private','SECRET_ENV_VALUE'])assert.equal(safeDeploymentEnvironment(environment),'unmarked');

assert.deepEqual(captureBuildInfo(directory,'test',fakeGit()),{version:APP_VERSION,commit:sha,sourceState:'clean',environment:'test'});
for(const changes of [' M app/page.tsx\n','?? confidential-untracked-filename\n'])assert.deepEqual(captureBuildInfo(directory,'test',fakeGit(changes)),{version:APP_VERSION,commit:sha,sourceState:'dirty',environment:'test'});
assert.deepEqual(captureBuildInfo(directory,'production',()=>{throw Error('PRIVATE_PATH SECRET_ERROR');}),{version:APP_VERSION,commit:null,sourceState:'unknown',environment:'production'});
assert.deepEqual(captureBuildInfo(directory,'test',fakeGit('',sha,dirname(directory))),{version:APP_VERSION,commit:null,sourceState:'unknown',environment:'test'},'archive nested inside a parent repository must not use its commit');
assert.equal(captureBuildInfo(directory,'test',fakeGit('','shortSHA')).commit,null);
const statusUnavailable=captureBuildInfo(directory,'test',args=>{if(args[0]==='status')throw Error('PRIVATE_STATUS_ERROR');return fakeGit()(args);});
assert.deepEqual(statusUnavailable,{version:APP_VERSION,commit:sha,sourceState:'unknown',environment:'test'},'a known commit does not imply known working-tree state');
assert.equal(publicBuildInfo({sourceState:'clean'}).sourceState,'unknown','missing commit must not claim a clean build');
const unknownInput=publicBuildInfo({commit:'SECRET_COMMIT',sourceState:'SECRET_STATE',environment:'SECRET_ENV_VALUE'});
assert(!JSON.stringify(unknownInput).includes('SECRET'));
assert.deepEqual(publicBuildEnvironment({version:'untrusted-version',commit:sha,sourceState:'dirty',environment:'test'}),{
  NEXT_PUBLIC_TAPROOM_BUILD_COMMIT:sha,NEXT_PUBLIC_TAPROOM_SOURCE_STATE:'dirty',NEXT_PUBLIC_TAPROOM_DEPLOYMENT_ENV:'test',
},'only the three approved public strings are bundled');
assert(!JSON.stringify(captureBuildInfo(directory,'SECRET_ENV_VALUE',fakeGit('?? SECRET_FILENAME\n'))).includes('SECRET'));

const markup=renderToStaticMarkup(<BuildIdentity className="test-build-identity"/>);
assert(markup.includes('aria-label="版本与构建信息"'));
assert(markup.includes('data-app-version="'+APP_VERSION+'"'));
assert(markup.includes('V'+APP_VERSION));
assert(markup.includes('data-build-commit="'+(BUILD_INFO.commit??'unknown')+'"'));
assert(markup.includes('<details class="build-identity-commit">'),'full commit can be revealed on touch and keyboard');
if(BUILD_INFO.commit)assert(markup.includes(BUILD_INFO.commit));else assert(markup.includes('提交未知'));
console.log('Build identity: public whitelist, truthful Git provenance, dirty/unknown states and accessible display passed.');
