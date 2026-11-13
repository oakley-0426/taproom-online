/** A bounded local edit history. It never contains server archives or source approval. */
export class PosterEditHistory<T> {
 private entries:T[]=[];
 private future:T[]=[];
 get redoLength(){return this.future.length;}
 private current:T|undefined;
 private signature='';
 private action:unknown;
 private at=0;
 constructor(private readonly limit=60,private readonly mergeMilliseconds=900){}
 get length(){return this.entries.length;}
 reset(value?:T){this.entries=[];this.future=[];this.current=value;this.signature=value===undefined?'':JSON.stringify(value);this.action=undefined;this.at=0;}
 record(value:T,action:unknown,now=Date.now()){
  const signature=JSON.stringify(value);if(signature===this.signature)return;this.future=[];
  if(this.current!==undefined){
   if(!this.entries.length||action!==this.action||now-this.at>this.mergeMilliseconds)this.entries.push(this.current);
   if(this.entries.length>this.limit)this.entries.shift();
  }
  this.current=value;this.signature=signature;this.action=action;this.at=now;
 }
 undo():T|undefined{
  const value=this.entries.pop();if(value===undefined)return;if(this.current!==undefined)this.future.push(this.current);
  this.current=value;this.signature=JSON.stringify(value);this.action=undefined;this.at=0;return value;
 }
 redo():T|undefined{const value=this.future.pop();if(value===undefined)return;if(this.current!==undefined)this.entries.push(this.current);this.current=value;this.signature=JSON.stringify(value);this.action=undefined;this.at=0;return value;}
}
