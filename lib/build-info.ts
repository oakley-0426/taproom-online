import {APP_VERSION} from './version';

export const deploymentEnvironmentLabels={
  unmarked:'环境未标记',development:'开发环境',test:'测试环境',staging:'预发布环境',production:'正式环境',
} as const;
export type DeploymentEnvironment=keyof typeof deploymentEnvironmentLabels;
export type SourceState='clean'|'dirty'|'unknown';
export type PublicBuildInfo={version:string;commit:string|null;sourceState:SourceState;environment:DeploymentEnvironment};

export function safeBuildCommit(value:unknown):string|null {
  return typeof value==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value)?value.toLowerCase():null;
}
export function safeDeploymentEnvironment(value:unknown):DeploymentEnvironment {
  return typeof value==='string'&&Object.hasOwn(deploymentEnvironmentLabels,value)?value as DeploymentEnvironment:'unmarked';
}
export function publicBuildInfo(input:{commit?:unknown;sourceState?:unknown;environment?:unknown}):PublicBuildInfo {
  const commit=safeBuildCommit(input.commit),sourceState=commit&&(input.sourceState==='clean'||input.sourceState==='dirty')?input.sourceState:'unknown';
  return {version:APP_VERSION,commit,sourceState,environment:safeDeploymentEnvironment(input.environment)};
}

/** next.config supplies only these three sanitized, public build-time constants. */
export const BUILD_INFO:Readonly<PublicBuildInfo>=Object.freeze(publicBuildInfo({
  commit:process.env.NEXT_PUBLIC_TAPROOM_BUILD_COMMIT,
  sourceState:process.env.NEXT_PUBLIC_TAPROOM_SOURCE_STATE,
  environment:process.env.NEXT_PUBLIC_TAPROOM_DEPLOYMENT_ENV,
}));
