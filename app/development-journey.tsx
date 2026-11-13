'use client';

import {useEffect,useState} from 'react';
import {Sparkles} from 'lucide-react';
import {developmentJourney,subscribeDevelopmentJourneyClock} from '@/lib/development-journey';

export default function DevelopmentJourney({startedAt}:{startedAt:string|null}) {
  // The server and first client render agree; the actual clock is read after hydration.
  const [now,setNow]=useState<number|null>(null);
  useEffect(()=>subscribeDevelopmentJourneyClock(setNow),[]);
  const journey=now===null?null:developmentJourney(startedAt,now);
  const running=journey?.status==='running';
  const text=running?`项目历程 · 已经过 ${new Intl.NumberFormat('zh-CN').format(journey.hours)} 小时 ${String(journey.minutes).padStart(2,'0')} 分 ${String(journey.seconds).padStart(2,'0')} 秒`:journey?.status==='invalid'||journey?.status==='future'?'项目历程 · 起点待核对':journey?.status==='unconfigured'?'项目历程 · 起点未设置':'项目历程 · 正在计算经过时间';
  return <aside className="development-journey" aria-label="开发历程" data-journey-status={journey?.status??'loading'} title={running?`项目起点 ${journey.startedAtLabel}。显示自然经过时间，不代表实际工作时长。`:'从明确配置的项目起点计算经过时间；非法或未来起点不会显示经过时间。'}>
    <Sparkles size={13} aria-hidden="true"/><span>{text}</span>{running&&<time dateTime={journey.startedAt} className="journey-start-sr">起点 {journey.startedAtLabel}</time>}
  </aside>;
}
