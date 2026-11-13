import assert from 'node:assert/strict';
import {NextRequest} from 'next/server';
import {sameOrigin} from '../lib/request-origin';
const req=(url:string,origin?:string,host?:string)=>new NextRequest(url,{headers:{...(origin?{Origin:origin}:{}),...(host?{Host:host}:{})}});
const local=req('http://127.0.0.1:3000/api/auth','http://127.0.0.1:3000','127.0.0.1:3000');
assert.equal(new URL(local.url).hostname,'localhost');
assert.equal(sameOrigin(local),true);
assert.equal(sameOrigin(req('http://localhost:3000/api/team','http://localhost:3000','localhost:3000')),true);
assert.equal(sameOrigin(req('http://127.0.0.1:3000/api/store','http://evil.example','127.0.0.1:3000')),false);
assert.equal(sameOrigin(req('http://127.0.0.1:3000/api/auth','http://127.0.0.1:3001','127.0.0.1:3000')),false);
assert.equal(sameOrigin(req('http://127.0.0.1:3000/api/auth',undefined,'127.0.0.1:3000')),false);
assert.equal(sameOrigin(req('http://127.0.0.1:3000/api/auth','null','127.0.0.1:3000')),false);
assert.equal(sameOrigin(req('http://127.0.0.1:3000/api/auth','http://evil.example','evil.example')),false);
assert.equal(sameOrigin(req('http://127.0.0.1:3000/api/auth','http://localhost:3000','127.0.0.1:3000')),false);
assert.equal(sameOrigin(req('http://127.0.0.1:3000/api/auth','http://127.0.0.1:3000/path','127.0.0.1:3000')),false);
console.log('PASS: actual NextRequest loopback normalization and 9 same-origin/foreign-origin cases.');

assert.equal(sameOrigin(req('http://192.168.31.6:3000/api/auth','http://192.168.31.6:3000','192.168.31.6:3000')),true);
assert.equal(sameOrigin(req('http://192.168.31.6:3000/api/auth','http://evil.example','192.168.31.6:3000')),false);
