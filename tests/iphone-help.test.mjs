import assert from 'node:assert/strict';
import {test} from 'node:test';
import {renderIphoneHelp} from '../scripts/iphone-help.mjs';
const options={appUrl:'https://taproom.local:3135/',helpUrl:'http://taproom.local:3136/',caName:'Taproom iPhone CA · unique-2026',fingerprint:'AA:BB:CC:DD'};
test('public instructions preserve certificate identity and a relative certificate download',()=>{
 const html=renderIphoneHelp(options);
 assert.match(html,/charset="utf-8"/);assert(html.includes(options.caName));assert(html.includes(options.fingerprint));
 assert.match(html,/<a[^>]+href="\/ca\.cer"[^>]+download="ca\.cer"/);
 assert(html.includes('href="'+options.appUrl+'"'));assert(html.includes('https://support.apple.com/zh-cn/102390'));
 assert.equal((html.match(/<li>/g)||[]).length,5);assert(!html.includes('<script'));
});
test('untrusted inserted text and URL attributes cannot create markup',()=>{
 const html=renderIphoneHelp({...options,appUrl:'https://taproom.local/?a=" onmouseover="bad&b=1',helpUrl:'http://taproom.local/?a=<b>&c=2',caName:'CA <img src=x onerror=bad> & "quoted"',fingerprint:"AA'<svg/onload=bad>"});
 assert(!html.includes('<img'));assert(!html.includes('<svg'));assert(!html.includes('href="https://taproom.local/?a=" onmouseover='));
 assert(html.includes('CA &lt;img src=x onerror=bad&gt; &amp; &quot;quoted&quot;'));assert(html.includes('AA&#39;&lt;svg/onload=bad&gt;'));
 assert(html.includes('a=&quot; onmouseover=&quot;bad&amp;b=1'));assert(html.includes('a=&lt;b&gt;&amp;c=2'));
});
test('rendering refuses executable links and URLs containing credentials',()=>{
 assert.throws(()=>renderIphoneHelp({...options,appUrl:'javascript:alert(1)'}),/HTTP/);
 assert.throws(()=>renderIphoneHelp({...options,helpUrl:'http://user:password@taproom.local/'}),/账号密码/);
});
