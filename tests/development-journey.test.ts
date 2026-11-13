import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createElement} from 'react';
import {renderToString} from 'react-dom/server';
import DevelopmentJourney from '../app/development-journey';
import {developmentJourney,resolveDevelopmentJourneyStart,subscribeDevelopmentJourneyClock,USER_CONFIRMED_PROJECT_STARTED_AT,DEVELOPMENT_JOURNEY_REFRESH_MS} from '../lib/development-journey';

const now=Date.parse('2026-10-18T08:30:00Z');
assert.equal(developmentJourney(undefined,now).status,'unconfigured');
for(const value of ['2026-10-18T08:00:00','2026-02-30T00:00:00Z','2026-13-01T00:00:00Z','2026-10-18T24:00:00Z','2026-10-18T00:00:00+14:01','not-a-date'])assert.equal(developmentJourney(value,now).status,'invalid',value);
const result=developmentJourney('2026-10-17T16:00:00+08:00',now);
assert.equal(result.status,'running');if(result.status==='running'){assert.equal(result.hours,24);assert.equal(result.minutes,30);assert.equal(result.seconds,0);assert.match(result.startedAtLabel,/2026\/10\/17 16:00.*UTC\+8/);assert.equal(result.startedAt,'2026-10-17T08:00:00.000Z');}
assert.equal(developmentJourney('2026-10-18T08:30:00Z',now).hours,0);
assert.equal(developmentJourney('2026-10-18T08:30:01Z',now).status,'future');
assert.equal(developmentJourney('2024-02-29T00:00:00Z',now).status,'running');
assert.equal(developmentJourney('2026-10-18T16:00:00+08:00',now+3_600_000).hours,1);
assert.deepEqual(developmentJourney('2026-10-18T08:00:00Z',now),developmentJourney('2026-10-18T16:00:00+08:00',now));

assert.equal(USER_CONFIRMED_PROJECT_STARTED_AT,'2026-10-05T13:39:37Z');
assert.equal(resolveDevelopmentJourneyStart(undefined),USER_CONFIRMED_PROJECT_STARTED_AT,'an absent public setting uses the user-confirmed project milestone');
assert.equal(resolveDevelopmentJourneyStart(null),USER_CONFIRMED_PROJECT_STARTED_AT);
const start=Date.parse(USER_CONFIRMED_PROJECT_STARTED_AT),confirmed=developmentJourney(resolveDevelopmentJourneyStart(undefined),now);
assert.equal(confirmed.status,'running');if(confirmed.status==='running'){
  assert.equal(confirmed.hours,Math.floor((now-start)/3_600_000));assert.match(confirmed.startedAtLabel,/2026\/10\/05 21:39:37.*UTC\+8/);assert.equal(confirmed.startedAt,'2026-10-05T13:39:37.000Z');
}
const override='2026-10-17T16:00:00+08:00';assert.equal(resolveDevelopmentJourneyStart(override),override);assert.equal(developmentJourney(resolveDevelopmentJourneyStart(override),now).hours,24);
for(const value of ['bad-date','2026-02-30T00:00:00Z','2026-10-18T08:00:00']){assert.equal(resolveDevelopmentJourneyStart(value),value);assert.equal(developmentJourney(resolveDevelopmentJourneyStart(value),now).status,'invalid','explicit invalid values never fall back to the valid default');}
const future='2099-01-01T00:00:00Z';assert.equal(resolveDevelopmentJourneyStart(future),future);assert.equal(developmentJourney(resolveDevelopmentJourneyStart(future),now).status,'future');assert.equal(developmentJourney(resolveDevelopmentJourneyStart(''),now).status,'unconfigured');
assert.equal(developmentJourney(USER_CONFIRMED_PROJECT_STARTED_AT,start-1).status,'future');assert.equal(developmentJourney(USER_CONFIRMED_PROJECT_STARTED_AT,start).hours,0);assert.equal(developmentJourney(USER_CONFIRMED_PROJECT_STARTED_AT,start+3_599_999).hours,0);assert.equal(developmentJourney(USER_CONFIRMED_PROJECT_STARTED_AT,start+3_600_000).hours,1);
for(const [elapsed,hours,minutes,seconds] of [[0,0,0,0],[999,0,0,0],[1_000,0,0,1],[59_999,0,0,59],[60_000,0,1,0],[3_599_999,0,59,59],[3_600_000,1,0,0],[333*3_600_000+12*60_000+8_000,333,12,8]]){
  const journey=developmentJourney(USER_CONFIRMED_PROJECT_STARTED_AT,start+elapsed);
  assert.equal(journey.status,'running');if(journey.status==='running')assert.deepEqual([journey.hours,journey.minutes,journey.seconds],[hours,minutes,seconds]);
}
for(const invalidNow of [NaN,Infinity,-Infinity])assert.equal(developmentJourney(USER_CONFIRMED_PROJECT_STARTED_AT,invalidNow).status,'invalid');
assert.equal(developmentJourney(42 as unknown as string,now).status,'invalid');

// Host timezone changes cannot change the absolute clock or the explicit Shanghai label.
for(const timezone of ['UTC','America/Los_Angeles','Asia/Tokyo']){
  const script=`import {developmentJourney} from './lib/development-journey.ts';console.log(JSON.stringify(developmentJourney('${USER_CONFIRMED_PROJECT_STARTED_AT}',${now})));`;
  const processResult=spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',script],{cwd:process.cwd(),env:{PATH:process.env.PATH||'',NODE_ENV:'test',TZ:timezone},encoding:'utf8'});
  assert.equal(processResult.status,0,processResult.stderr);assert.deepEqual(JSON.parse(processResult.stdout),confirmed,timezone);
}

// Both the SSR output and first hydrated render start from the same null-clock state.
// No server clock, host timezone or old "first version" claim is embedded in that markup.
const firstMarkup=renderToString(createElement(DevelopmentJourney,{startedAt:USER_CONFIRMED_PROJECT_STARTED_AT}));
assert.equal(firstMarkup,renderToString(createElement(DevelopmentJourney,{startedAt:USER_CONFIRMED_PROJECT_STARTED_AT})));
assert(firstMarkup.includes('data-journey-status="loading"'));assert(firstMarkup.includes('项目历程 · 正在计算经过时间'));assert(!firstMarkup.includes('<time'));assert(!/第一版|0\.1|实际工时/.test(firstMarkup));

// Exercise the actual subscription used by the component without changing any global clock/timer.
let clockNow=start+30*60_000,nextHandle=0,cancelled=0;
assert.equal(DEVELOPMENT_JOURNEY_REFRESH_MS,1_000);
const scheduled=new Map<number,()=>void>(),queued:((()=>void))[]=[],observed:number[][]=[];
const clock={now:()=>clockNow,schedule:(tick:()=>void,interval:number)=>{assert.equal(interval,DEVELOPMENT_JOURNEY_REFRESH_MS);const handle=++nextHandle;scheduled.set(handle,tick);queued.push(tick);return ()=>{cancelled++;scheduled.delete(handle);};}};
const publish=(value:number)=>{const current=developmentJourney(USER_CONFIRMED_PROJECT_STARTED_AT,value);assert.equal(current.status,'running');if(current.status==='running')observed.push([current.hours,current.minutes,current.seconds]);};
const unmount=subscribeDevelopmentJourneyClock(publish,clock);assert.deepEqual(observed,[[0,30,0]]);assert.equal(scheduled.size,1);
clockNow+=1_000;scheduled.values().next().value!();assert.deepEqual(observed,[[0,30,0],[0,30,1]]);
clockNow=start+3_600_000;scheduled.values().next().value!();assert.deepEqual(observed.at(-1),[1,0,0]);
clockNow=start+9*3_600_000+12*60_000+8_000;scheduled.values().next().value!();assert.deepEqual(observed.at(-1),[9,12,8],'a delayed tab reads elapsed time directly instead of counting callbacks');
unmount();unmount();assert.equal(cancelled,1);assert.equal(scheduled.size,0);queued[0]();assert.equal(observed.length,4,'a queued callback after unmount cannot publish');
clockNow=start+11*3_600_000+2_000;const refreshed=subscribeDevelopmentJourneyClock(publish,clock);assert.deepEqual(observed.at(-1),[11,0,2],'a refresh/remount immediately uses the same fixed origin and current absolute time');assert.equal(scheduled.size,1);refreshed();assert.equal(cancelled,2);assert.equal(scheduled.size,0);
console.log('Development journey: confirmed project default, explicit overrides, three host timezones, elapsed second/minute/hour boundaries, one-second refresh, invalid/future honesty, SSR first-render consistency and interval cleanup passed.');
