import assert from 'node:assert/strict';
import {GET,POST} from '../app/api/pricing/route';
const endpoint='http://localhost:3000/api/pricing';
const get=await GET(new Request(endpoint));assert.equal(get.status,401);assert.equal(get.headers.get('Cache-Control'),'no-store');
const crossOrigin=await POST(new Request(endpoint,{method:'POST',headers:{Origin:'https://untrusted.example','Content-Type':'application/json'},body:'{}'}));assert.equal(crossOrigin.status,403);
const noOrigin=await POST(new Request(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}));assert.equal(noOrigin.status,403);
const anonymous=await POST(new Request(endpoint,{method:'POST',headers:{Origin:'http://localhost:3000','Content-Type':'application/json'},body:'{}'}));assert.equal(anonymous.status,401);
assert.equal(anonymous.headers.get('Cache-Control'),'no-store');
console.log('PASS pricing API anonymous access, same-origin boundary and no-store responses. Authenticated preview cases require the isolated MongoDB acceptance environment.');
