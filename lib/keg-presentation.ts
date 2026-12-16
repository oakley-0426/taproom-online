import {mountArrangement,type Keg,type Session,type Store} from './domain';

/** Describe saved stock without treating every unbound historical keg as cold-room stock. */
export function kegLocationLabel(keg: Pick<Keg, 'status'>, binding?: Pick<Session, 'slot'> | null) {
  if (['returned', 'discarded', 'empty', 'voided'].includes(keg.status)) return '历史记录';
  if (binding) return binding.slot?'酒板 '+binding.slot:'待安排销售位';
  return keg.status === 'active' ? '绑定待核查' : '冷库';
}

export function kegStatusTone(status: Keg['status']): 'green' | 'amber' | 'neutral' {
  return status === 'active' ? 'green' : status === 'hold' ? 'amber' : 'neutral';
}

/** A missing timestamp is not proof that a keg has never been mounted. */
export function kegMissingFirstMountLabel(state: Pick<Store, 'sessions' | 'events'>, keg: Pick<Keg, 'id' | 'status' | 'openingInventory'>) {
  const hasMountHistory = state.sessions.some(session => session.kegId === keg.id)
    || state.events.some(event => event.kegId === keg.id && ['mount', 'pause', 'resume', 'finish', 'temporary', 'abnormal'].includes(event.type));
  return keg.status === 'ready' && !keg.openingInventory && !hasMountHistory ? '尚未上枪' : '时间未记录';
}

/** Explain the existing mount prerequisites; paused sessions remain active bindings. */
export function kegMountBlockers(state:Pick<Store,'kegs'|'sessions'>&Partial<Pick<Store,'beers'|'mountArrangements'>>,keg:Keg,today:string,permitted:boolean){
  const reasons:string[]=[];
  if(!permitted)reasons.push('当前账号没有上枪权限，请由获授权员工办理。');
  if(!['ready','partial'].includes(keg.status))reasons.push('当前酒桶状态不能上枪。');
  try{mountArrangement(state,keg);}catch(error){reasons.push(error instanceof Error?error.message:'销售位安排待核对');}
  if(keg.expires&&keg.expires<today)reasons.push('酒桶已过期，不能上枪；请核对日期或办理异常处理。');
  const bindings=state.sessions.filter(session=>!session.end);
  const sameBeer=bindings.find(session=>state.kegs.find(item=>item.id===session.kegId)?.beerId===keg.beerId);
  if(sameBeer)reasons.push(`同款酒已在枪 · ${sameBeer.slot||'待安排销售位'}${sameBeer.paused?'（暂停中）':''}，请先办理下枪。`);
  const sameSlot=keg.slot&&bindings.find(session=>session.slot===keg.slot);
  if(sameSlot&&!sameBeer)reasons.push(`销售位 ${keg.slot} 已有酒桶${sameSlot.paused?'（暂停中）':''}，请先办理下枪或重新分配销售位。`);
  if(new Set(bindings.map(session=>session.tap)).size>=20)reasons.push('已有 20 桶在枪，请先下枪再办理。');
  return reasons;
}
