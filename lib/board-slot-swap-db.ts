import {createHash} from 'node:crypto';
import {actor,sameOrigin} from './auth';
import {PermissionError,audit,authorizeCommit,requirePermissions} from './authorization';
import {can,type Permission} from './permissions';
import {readStoreWithRelated,saveStore} from '../db/store';
import {assertScopedBoardPlan} from './board-overview';
import {SuccessionError,type SuccessionPlan} from './succession';
import {checkBoardMove,moveBoardSlot} from './board-slot-swap';

const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function moveBoardSlots(request:Request) {
  try {
    if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
    const user=await actor(request);
    if(!user)return reply({message:'请先登录'},401);
    if(request.headers.get('X-Board-User-Id')!==user.id)return reply({message:'账号已变化，请重新打开酒板'},403);
    const full=can(user,'inventory.assign');
    const needed:Permission[]=['inventory.view','beer.view',full?'inventory.assign':'board.operate'];
    requirePermissions(user,needed);
    const key=request.headers.get('Idempotency-Key');
    if(!key?.trim()||key.length>120)return reply({message:'请保留移位请求标识'},400);
    const raw=await request.text();
    if(raw.length>4096)return reply({message:'请求过大'},413);
    let payload:unknown;
    try {payload=JSON.parse(raw);} catch {return reply({message:'请求格式错误'},400);}
    // Legacy "swap" requests are replay-only. The current operation is
    // explicit: "insert" within one board, "exchange" between boards.
    const legacy=(payload as {action?:unknown}|null)?.action==='swap';
    const parse=()=>{checkBoardMove(payload);return payload;};
    const input=legacy?null:parse();
    const token='board-swap:'+digest([user.id,key]),hash=digest(payload);
    const ids=input?[input.from,...input.between,input.to].map(row=>row.slotId):[];
    const snapshot=()=>readStoreWithRelated(user.id,(db,session)=>
      db.collection<SuccessionPlan>('succession_plans').find({slotId:{$in:ids}},{session}).toArray());
    const snap=await snapshot();
    const replay=(current:typeof snap)=>{
      const prior=current.state.processed.find(entry=>entry.key===token);
      if(!prior)return null;
      if(prior.hash!==hash)throw new SuccessionError('同一移位请求不能提交不同内容',409);
      return reply({...prior.result,reused:true});
    };
    const prior=replay(snap);
    if(prior)return prior;
    if(!input)throw new SuccessionError('酒板移位方式已更新，请刷新页面后重新拖动',409);
    if(snap.revision!==input.revision)throw new SuccessionError('酒板已变化，请按最新位置重新拖动',409);
    if(!full){
      for(const plan of snap.related)assertScopedBoardPlan(plan);
      if(snap.state.kegs.some(keg=>ids.includes(keg.slot)&&keg.status==='partial'))
        throw new PermissionError('含余酒分配的销售位请由店长调整');
    }
    const {state,movedPlans,changes,message}=moveBoardSlot(snap.state,snap.related,input,user,new Date().toISOString());
    const result={ok:true,message,revision:snap.revision+1};
    state.processed.push({key:token,hash,result});
    const saved=await saveStore(state,snap.revision,async(db,session)=>{
      const fresh=await authorizeCommit(db,session,user,needed);
      const collection=db.collection<SuccessionPlan>('succession_plans');
      for(const id of ids) {
        const old=snap.related.find(plan=>plan.slotId===id),next=movedPlans.find(plan=>plan.slotId===id);
        // Mongo uses the fixed slot as _id. A move to a vacant slot rekeys
        // the whole document inside the same transaction as the live kegs.
        if(old) {
          const filter={_id:id,id:old.id,version:old.version};
          const matched=next?(await collection.replaceOne(filter,next,{session})).matchedCount:
            (await collection.deleteOne(filter,{session})).deletedCount;
          if(!matched)throw new SuccessionError('接续计划已变化，请刷新酒板',409);
        }else if(next)await collection.insertOne(next,{session});
      }
      await audit(db,session,fresh,'board.move',changes.from+(input.action==='exchange'?'↔':'→')+changes.to,{...changes,revision:result.revision});
    });
    if(!saved)return replay(await snapshot())??reply({message:'另一项操作已完成，请按最新酒板重新拖动'},409);
    return reply(result);
  }catch(error){
    if(error instanceof PermissionError||error instanceof SuccessionError)return reply({message:error.message},error.status);
    return reply({message:'移位回执尚未确认，请核对原请求'},503);
  }
}
