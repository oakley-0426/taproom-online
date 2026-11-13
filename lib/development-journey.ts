export type DevelopmentJourney =
  | {status:'unconfigured'|'invalid'|'future';hours:null;minutes:null;seconds:null;startedAt:null;startedAtLabel:null}
  | {status:'running';hours:number;minutes:number;seconds:number;startedAt:string;startedAtLabel:string};

/** User-confirmed project milestone; this is not evidence of the first V0.1 generation. */
export const USER_CONFIRMED_PROJECT_STARTED_AT='2026-10-05T13:39:37Z';
export const DEVELOPMENT_JOURNEY_REFRESH_MS=1_000;

/** One public configuration point. An explicit invalid/future value must remain visible as such. */
export function resolveDevelopmentJourneyStart(configured:string|null|undefined):string {
  return configured??USER_CONFIRMED_PROJECT_STARTED_AT;
}

type JourneyClock={now:()=>number;schedule:(tick:()=>void,intervalMs:number)=>()=>void};
/** Read the absolute clock each tick; never accumulate guessed time or keep callbacks after cleanup. */
export function subscribeDevelopmentJourneyClock(publish:(now:number)=>void,clock:JourneyClock={now:()=>Date.now(),schedule:(tick,interval)=>{const timer=setInterval(tick,interval);return ()=>clearInterval(timer);}}):()=>void {
  let active=true;
  const tick=()=>{if(active)publish(clock.now());};
  tick();const stop=clock.schedule(tick,DEVELOPMENT_JOURNEY_REFRESH_MS);
  return ()=>{if(active){active=false;stop();}};
}

/** An explicit zoned timestamp is required. Never infer the first run from storage or Git. */
export function developmentJourney(startedAt:string|null|undefined,now:number):DevelopmentJourney {
  const empty=(status:'unconfigured'|'invalid'|'future'):DevelopmentJourney=>({status,hours:null,minutes:null,seconds:null,startedAt:null,startedAtLabel:null});
  if(startedAt===undefined||startedAt===null||typeof startedAt==='string'&&!startedAt.trim())return empty('unconfigured');
  if(typeof startedAt!=='string')return empty('invalid');
  const match=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.exec(startedAt);
  if(!match||!Number.isFinite(now))return empty('invalid');
  const [,year,month,day,hour,minute,second,zone]=match;
  const y=Number(year),m=Number(month),d=Number(day);
  const calendar=new Date(0);calendar.setUTCFullYear(y,m,0);
  if(m<1||m>12||d<1||d>calendar.getUTCDate()||Number(hour)>23||Number(minute)>59||Number(second)>59)return empty('invalid');
  if(zone!=='Z'){
    const offsetHours=Number(zone.slice(1,3)),offsetMinutes=Number(zone.slice(4));
    if(offsetHours>14||offsetMinutes>59||offsetHours===14&&offsetMinutes!==0)return empty('invalid');
  }
  const start=Date.parse(startedAt);
  if(!Number.isFinite(start))return empty('invalid');
  if(start>now)return empty('future');
  const startedAtLabel=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(start)+'（UTC+8）';
  const elapsedSeconds=Math.floor((now-start)/1_000);
  return {status:'running',hours:Math.floor(elapsedSeconds/3_600),minutes:Math.floor(elapsedSeconds/60)%60,seconds:elapsedSeconds%60,startedAt:new Date(start).toISOString(),startedAtLabel};
}
