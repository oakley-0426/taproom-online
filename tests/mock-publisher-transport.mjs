// Existing research fixtures describe responses via fetch. Exercise their normal
// DNS-pinned publisher path entirely in-process, including redirects and byte limits.
import dns from 'node:dns/promises';
import https from 'node:https';
import {syncBuiltinESMExports} from 'node:module';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import assert from 'node:assert/strict';
import {mock} from 'node:test';

const originalFetch=globalThis.fetch;
mock.method(dns,'lookup',async (_hostname,options)=>{
  assert.equal(options.all,true);
  return [{address:'93.184.216.34',family:4}];
});
mock.method(https,'request',(url,options,accept)=>{
  assert.equal(options.method,'GET');
  assert.equal(options.agent,false);
  assert.equal(options.servername,url.hostname);
  assert.equal(typeof options.lookup,'function');
  const outgoing=new EventEmitter();
  outgoing.end=async()=>{
    try{
      assert.notEqual(globalThis.fetch,originalFetch,'Publisher read requires an explicit test fixture');
      const res=await globalThis.fetch(url,{signal:options.signal,redirect:'manual'});
      const incoming=Readable.from(res.body?[Buffer.from(await res.arrayBuffer())]:[]);
      incoming.statusCode=res.status;
      incoming.headers=Object.fromEntries(res.headers);
      accept(incoming);
    }catch(error){outgoing.emit('error',error);}
  };
  return outgoing;
});
syncBuiltinESMExports();
