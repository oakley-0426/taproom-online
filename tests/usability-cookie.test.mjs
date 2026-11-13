import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const child=String.raw`
import assert from 'node:assert/strict';
import {Socket} from 'node:net';
import {pathToFileURL} from 'node:url';
let connections=0;
Socket.prototype.connect=function(){connections++;throw Error('Cookie regression must not open a network connection');};
globalThis.fetch=async()=>{connections++;throw Error('Cookie regression must not fetch external data');};
assert.equal(process.env.MONGODB_URI,undefined);
assert.equal(process.env.NODE_OPTIONS,undefined);
const mode=process.argv.at(-1),expected=mode==='v084'?'taproom_v084_development_session':mode==='preview'?'taproom_usability_preview_session':'taproom_session',other=mode==='preview'?'taproom_session':'taproom_usability_preview_session';
const {cookieName,sessionCookie,sessionToken,actor,revoke}=await import(pathToFileURL(process.cwd()+'/lib/auth.ts').href);
assert.equal(cookieName,expected);
const request=value=>new Request('http://127.0.0.1:3156/api/auth',{headers:value?{Cookie:value}:{}});
const expectedToken=mode==='v084'?'synthetic-v084':mode==='preview'?'synthetic-preview':'synthetic-original';
assert.equal(sessionToken(request('taproom_session=synthetic-original; taproom_usability_preview_session=synthetic-preview; taproom_v084_development_session=synthetic-v084')),expectedToken);
assert.equal(sessionToken(request('taproom_v084_development_session=synthetic-v084; taproom_usability_preview_session=synthetic-preview; taproom_session=synthetic-original')),expectedToken);
assert.equal(sessionToken(request(other+'=synthetic-other')),undefined,'the other application cookie is ignored');
assert.equal(sessionToken(request(expected+'_suffix=decoy; prefix_'+expected+'=decoy')),undefined,'cookie names must match exactly');
assert.equal(sessionToken(request()),undefined);
assert.equal(await actor(request(other+'=synthetic-other')),null,'foreign-only sessions do not query a database');
await revoke(request(other+'=synthetic-other'));
const issued=sessionCookie('synthetic-current');
assert.equal(issued.split(';')[0],expected+'=synthetic-current');
for(const flag of ['HttpOnly','SameSite=Strict','Path=/','Max-Age=86400'])assert(issued.split(';').map(item=>item.trim()).includes(flag));
assert(!issued.includes('Domain='));
const cleared=sessionCookie('',0);
assert.equal(cleared.split(';')[0],expected+'=');assert(cleared.includes('Max-Age=0'));
assert(!cleared.startsWith(other+'='),'logout expires only its own cookie');
// Apply the logout Set-Cookie to a synthetic same-host browser jar.
const jar=new Map([[expected,'synthetic-current'],[other,'synthetic-other']]);
const [pair]=cleared.split(';'),name=pair.slice(0,pair.indexOf('='));jar.delete(name);
assert.equal(jar.has(expected),false);assert.equal(jar.get(other),'synthetic-other');
assert.equal(connections,0,'no database or network connection');
console.log(JSON.stringify({mode,cookieName,networkConnections:connections}));
`;

for(const mode of ['default','preview','v084']){
 // Deliberate allowlist: no inherited database settings, provider credentials or Node preload hooks.
 const env={PATH:path.dirname(process.execPath),APP_SECURE_COOKIES:'false',...(mode==='preview'?{USABILITY_PREVIEW_INSTANCE_ID:'synthetic-cookie-isolation-instance'}:{}),...(mode==='v084'?{APP_SESSION_COOKIE_NAME:'taproom_v084_development_session'}:{})};
 const output=spawnSync(process.execPath,['--import','tsx','--input-type=module','--eval',child,mode],{cwd:root,env,encoding:'utf8',timeout:20000});
 assert.ifError(output.error);assert.equal(output.status,0,output.stderr||output.stdout);
 const result=JSON.parse(output.stdout.trim());assert.equal(result.mode,mode);assert.equal(result.networkConnections,0);
 console.log('PASS cookie isolation: '+mode+' import, parsing, issuance and logout leave the other cookie untouched');
}

for(const value of ['', 'bad; injected=1', 'bad\r\nSet-Cookie: other=1', 'bad name', 'a'.repeat(65)]){
 const output=spawnSync(process.execPath,['--import','tsx','--input-type=module','--eval',"await import('./lib/auth.ts');"],{cwd:root,env:{PATH:path.dirname(process.execPath),APP_SESSION_COOKIE_NAME:value},encoding:'utf8',timeout:20000});
 assert.ifError(output.error);assert.notEqual(output.status,0);assert.match(output.stderr,/APP_SESSION_COOKIE_NAME must be/);
}
console.log('PASS cookie names reject empty, oversized and header injection values');
