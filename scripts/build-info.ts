import {execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {publicBuildInfo,safeBuildCommit,type PublicBuildInfo} from '../lib/build-info';

type GitReader=(args:readonly string[])=>string;

/** Build configuration only. Never publish command output, paths, errors, or the process environment. */
export function captureBuildInfo(directory:string,environment:unknown,readGit?:GitReader):PublicBuildInfo {
  const git=readGit??(args=>execFileSync('git',['--no-optional-locks','-c','core.fsmonitor=false',...args],{cwd:directory,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:3000,maxBuffer:256*1024}));
  let commit:string|null=null;
  try {
    // A source archive nested inside another repository must not inherit its commit.
    if(resolve(git(['rev-parse','--show-toplevel']).trim())!==realpathSync(directory)) return publicBuildInfo({environment});
    commit=safeBuildCommit(git(['rev-parse','--verify','HEAD']).trim());
    if(!commit)return publicBuildInfo({environment});
    const changes=git(['status','--porcelain=v1','--untracked-files=normal']);
    return publicBuildInfo({commit,sourceState:changes.length?'dirty':'clean',environment});
  } catch {
    return publicBuildInfo({commit,sourceState:'unknown',environment});
  }
}

export function publicBuildEnvironment(info:PublicBuildInfo):Record<string,string> {
  const safe=publicBuildInfo(info);
  return {
    NEXT_PUBLIC_TAPROOM_BUILD_COMMIT:safe.commit??'',
    NEXT_PUBLIC_TAPROOM_SOURCE_STATE:safe.sourceState,
    NEXT_PUBLIC_TAPROOM_DEPLOYMENT_ENV:safe.environment,
  };
}
