export type RequestTicket={epoch:number;sequence:number;userId:string|null};
type VersionedIdentity={revision:number;me:{id:string}};

/** Responses share one account epoch and a monotonic store revision. */
export class StoreResponseGate {
 private epoch=0;
 private sequence=0;
 private acceptedSequence=0;
 private userId:string|null=null;
 private revision=-1;
 reset(){this.epoch++;this.acceptedSequence=0;this.userId=null;this.revision=-1;}
 begin():RequestTicket{return {epoch:this.epoch,sequence:++this.sequence,userId:this.userId};}
 current(ticket:RequestTicket){return ticket.epoch===this.epoch&&(!ticket.userId||ticket.userId===this.userId);}
 latest(ticket:RequestTicket){return this.current(ticket)&&ticket.sequence===this.sequence&&ticket.sequence>=this.acceptedSequence;}
 accept(ticket:RequestTicket,data:VersionedIdentity):'accepted'|'stale'|'obsolete'|'account-changed'{
  if(!this.current(ticket))return 'obsolete';
  if(!Number.isSafeInteger(data.revision)||data.revision<0||!data.me?.id)throw Error('读取数据格式错误');
  if(this.userId&&data.me.id!==this.userId){
   if(!this.latest(ticket))return 'obsolete';
   this.reset();this.userId=data.me.id;this.revision=data.revision;return 'account-changed';
  }
  if(data.revision<this.revision||data.revision===this.revision&&ticket.sequence<this.acceptedSequence)return 'stale';
  this.userId=data.me.id;this.revision=data.revision;this.acceptedSequence=Math.max(this.acceptedSequence,ticket.sequence);return 'accepted';
 }
}

/** Separate resources without a global revision use only their latest read. */
export class LatestReadGate {
 private epoch=0;private sequence=0;
 begin(){return {epoch:this.epoch,sequence:++this.sequence};}
 current(ticket:{epoch:number;sequence:number}){return ticket.epoch===this.epoch&&ticket.sequence===this.sequence;}
 reset(){this.epoch++;}
}
