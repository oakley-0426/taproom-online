'use client';
import {useEffect,useState} from 'react';
import {BUILD_INFO,deploymentEnvironmentLabels} from '@/lib/build-info';
import type {RuntimeIdentity} from '@/lib/runtime-identity';
import {applicationServiceLabels,requiredApplicationServices} from '@/scripts/application-service-policy.mjs';

export default function BuildIdentity({className='',journeyTarget=false}:{className?:string;journeyTarget?:boolean}) {
  const [actual,setActual]=useState<RuntimeIdentity|null>(null);
  useEffect(()=>{const controller=new AbortController();fetch('/api/runtime',{cache:'no-store',signal:controller.signal}).then(response=>response.ok?response.json():null).then(value=>{if(!controller.signal.aborted&&value?.version===BUILD_INFO.version&&['full','synthetic','unmanaged'].includes(value.serviceMode))setActual(value);}).catch(()=>{});return()=>controller.abort();},[]);
  const info=actual??BUILD_INFO,sourceLabel=info.sourceState==='dirty'?'含未提交修改':info.sourceState==='clean'?'工作区干净':'工作区状态未知';
  return <aside className={`build-identity ${className}`} aria-label="版本与构建信息" data-app-version={info.version} data-build-commit={info.commit??'unknown'} data-build-state={info.sourceState} data-deployment-environment={info.environment}>
    <span className="build-identity-version">V{info.version}</span>
    <span className="build-identity-environment">{deploymentEnvironmentLabels[info.environment]}</span>
    {actual&&<span>{actual.label}{actual.serviceMode==='full'&&actual.missingServices.length?' · 联网能力缺项':''}</span>}
    <details className="build-identity-commit"><summary>版本详情</summary><span>构建 {info.commit?.slice(0,12)??'提交未知'} · {sourceLabel}</span><code className="build-identity-full-commit">{info.commit??'构建时无法核验 Git 提交'}</code>{actual&&<><span>Build ID：{actual.buildId??'未由受控启动器标记'}</span><ul>{requiredApplicationServices.map((name:keyof typeof applicationServiceLabels)=><li key={name}>{applicationServiceLabels[name]}：{actual.services[name]?'配置已加载':'未启用'}</li>)}</ul><span>配置状态不代表真实调用已成功；实际结果在对应操作中反馈。</span></>}{journeyTarget&&<div id="orders-development-journey"/>}</details>
  </aside>;
}
