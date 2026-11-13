import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp, writeFile, chmod, symlink, rm, realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {validateConfig, loadPrivateConfig, createProxyHandler, createHelpHandler} from '../scripts/lan-https-proxy.mjs';

const example = {bindAddress: '192.168.5.7', httpsPort: 3443, helpPort: 3080, upstreamPort: 3114,
  keyFile: '/private/lan/key.pem', certFile: '/private/lan/cert.pem', caFile: '/private/lan/ca.cer', helpFile: '/private/lan/help.html'};
const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { server.removeListener('error', reject); resolve(server.address().port); });
});
const close = server => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
const request = (port, options = {}, body) => new Promise((resolve, reject) => {
  if (typeof body === 'string' && !Array.isArray(options.headers)) options = {...options, headers: {...options.headers, 'content-length': Buffer.byteLength(body)}};
  const req = http.request({hostname: '127.0.0.1', port, path: '/', ...options}, res => {
    const chunks = [];
    res.on('data', chunk => chunks.push(chunk));
    res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString()}));
  });
  req.on('error', error => { error.message += ` (${options.method || 'GET'} ${options.path || '/'})`; reject(error); });
  if (Array.isArray(body)) { for (const chunk of body) req.write(chunk); req.end(); }
  else req.end(body);
});
async function fixture(t, handle) {
  const calls = [];
  const upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const entry = {method: req.method, path: req.url, headers: req.headers, body: Buffer.concat(chunks).toString()};
    calls.push(entry);
    if (handle) handle(req, res, entry);
    else { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(entry)); }
  });
  const upstreamPort = await listen(upstream);
  const config = validateConfig({...example, upstreamPort});
  const proxy = http.createServer(createProxyHandler(config));
  const port = await listen(proxy);
  t.after(async () => { await close(proxy); await close(upstream); });
  const headers = {host: config.publicHost, origin: config.publicOrigin};
  return {calls, port, config, headers};
}

test('configuration accepts only RFC1918 IPv4 and fixed loopback upstream schema', () => {
  for (const ip of ['10.1.2.3', '172.16.0.1', '172.31.255.254', '192.168.1.1']) assert.equal(validateConfig({...example, bindAddress: ip}).bindAddress, ip);
  for (const ip of ['0.0.0.0', '127.0.0.1', '8.8.8.8', '100.64.0.1', '169.254.1.1', '172.32.0.1', '::', '::1', 'localhost', '192.168.001.2']) {
    assert.throws(() => validateConfig({...example, bindAddress: ip}));
  }
  for (const extra of ['upstreamHost', 'upstreamOrigin', 'publicOrigin', 'arbitrary']) assert.throws(() => validateConfig({...example, [extra]: 'https://example.com'}));
  for (const port of [0, 65536, 3114.5, '3114']) assert.throws(() => validateConfig({...example, upstreamPort: port}));
  assert.throws(() => validateConfig({...example, helpPort: example.httpsPort}));
  assert.throws(() => validateConfig({...example, keyFile: 'relative.pem'}));
  assert.throws(() => validateConfig({...example, caFile: example.keyFile}));
  assert.equal(validateConfig(example).upstreamOrigin, 'http://127.0.0.1:3114');
  assert.equal(validateConfig({...example, httpsPort: 443}).publicOrigin, 'https://192.168.5.7');
});

test('private config and key cannot be world-readable or symlinks', async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'taproom-lan-config-')));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const file = join(dir, 'lan.json');
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem'), ca = join(dir, 'ca.cer'), help = join(dir, 'help.html');
  await writeFile(file, JSON.stringify({...example, keyFile: key, certFile: cert, caFile: ca, helpFile: help}), {mode: 0o644});
  await assert.rejects(loadPrivateConfig(file), /600/);
  await chmod(file, 0o600);
  const link = join(dir, 'linked.json');
  await symlink(file, link);
  await assert.rejects(loadPrivateConfig(link), /symbolic/);
  await writeFile(key, 'not a secret test fixture', {mode: 0o644});
  await writeFile(cert, 'test'); await writeFile(ca, 'test'); await writeFile(help, '<p>Help</p>');
  await assert.rejects(loadPrivateConfig(file), /600/);
  await chmod(key, 0o600);
  const keyLink = join(dir, 'key-link.pem');
  await symlink(key, keyLink);
  await writeFile(file, JSON.stringify({...example, keyFile: keyLink, certFile: cert, caFile: ca, helpFile: help}));
  await assert.rejects(loadPrivateConfig(file), /symbolic/);
});

test('rejects foreign or duplicate Host and Origin and writes without exact Origin', async t => {
  const {port, config, headers, calls} = await fixture(t);
  const cases = [
    {headers: {...headers, host: 'evil.example'}},
    {headers: {...headers, host: `${config.bindAddress}:9999`}},
    {headers: {...headers, origin: 'https://evil.example'}},
    {headers: {...headers, origin: `${config.publicOrigin}/`}},
    {method: 'POST', headers: {host: config.publicHost}},
    {method: 'PUT', headers: {...headers, origin: 'null'}},
    {headers: {...headers, origin: ['https://evil.example', config.publicOrigin]}},
    {headers: ['Host', config.publicHost, 'Host', 'evil.example']},
  ];
  for (const options of cases) assert.equal((await request(port, options)).status, 403);
  assert.equal(calls.length, 0);
  assert.equal((await request(port, {headers: {host: config.publicHost}})).status, 200);
  assert.equal((await request(port, {method: 'OPTIONS', headers: {host: config.publicHost}})).status, 200);
});

test('rejects absolute URLs and ambiguous slash paths', async t => {
  const {port, headers, calls} = await fixture(t);
  for (const path of ['http://evil.example/api/auth', '//evil.example/api/auth', '/api//auth', '/\\evil.example/api/auth', '/%2fapi/auth', '/%5capi/auth', '/%zz', '/api/auth#fragment']) {
    assert.equal((await request(port, {path, headers})).status, 400, path);
  }
  assert.equal(calls.length, 0);
});

test('auth setup and unknown actions cannot cross the LAN bridge, including route variants', async t => {
  const {port, headers, calls} = await fixture(t);
  for (const path of ['/api/auth', '/api/auth/', '/api/%61uth', '/a/../api/auth', '/a/%2e%2e/api/auth', '/%2e/api/auth', '/api/auth?next=1']) {
    assert.equal((await request(port, {path, method: 'POST', headers}, JSON.stringify({action: 'setup', username: 'admin', password: 'example-only'}))).status, 403);
  }
  for (const body of ['{}', '[]', 'null', '{"action":"reset"}', '{"action":"LOGIN"}']) {
    assert.equal((await request(port, {path: '/api/auth', method: 'POST', headers}, body)).status, 403);
  }
  assert.equal((await request(port, {path: '/api/auth', method: 'POST', headers}, '{')).status, 400);
  assert.equal(calls.length, 0);
});

test('auth enforces a 2000-byte limit and forwards login/logout validation unchanged', async t => {
  const {port, headers, calls} = await fixture(t);
  for (const body of ['{"action":"login"}', '{"action":"login","username":"","password":""}', '{"action":"logout"}']) {
    const response = await request(port, {path: '/api/auth', method: 'POST', headers}, body);
    assert.equal(response.status, 200);
    assert.equal(calls.at(-1).body, body);
  }
  const before = calls.length;
  const big = JSON.stringify({action: 'login', password: '字'.repeat(700)});
  assert.equal((await request(port, {path: '/api/auth', method: 'POST', headers: {...headers, 'content-length': Buffer.byteLength(big)}}, big)).status, 413);
  assert.equal((await request(port, {path: '/api/auth', method: 'POST', headers}, [big.slice(0, 300), big.slice(300)])).status, 413);
  assert.equal(calls.length, before);
});

test('rewrites loopback authority and removes spoofed forwarding and hop headers', async t => {
  const {port, headers, config} = await fixture(t);
  const response = await request(port, {method: 'POST', path: '/api/store?x=1', headers: {...headers,
    forwarded: 'host=evil.example;proto=https', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'https',
    'x-forwarded-for': '1.2.3.4', 'x-forwarded-port': '443', 'x-real-ip': '1.2.3.4', 'proxy-authorization': 'test-only',
    'x-original-url': '/api/auth', connection: 'x-spoof', 'x-spoof': 'do-not-forward', cookie: 'session=synthetic'}}, 'body');
  const received = JSON.parse(response.body);
  assert.equal(received.headers.host, `127.0.0.1:${config.upstreamPort}`);
  assert.equal(received.headers.origin, config.upstreamOrigin);
  for (const key of ['forwarded', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-for', 'x-forwarded-port', 'x-real-ip', 'proxy-authorization', 'x-original-url', 'x-spoof']) assert.equal(received.headers[key], undefined, key);
  assert.equal(received.headers.cookie, 'session=synthetic');
  assert.equal(received.body, 'body');
  assert.equal(received.path, '/api/store?x=1');
  const connectionOrigin = await request(port, {method: 'POST', path: '/api/store', headers: {...headers, connection: 'origin'}}, 'body');
  assert.equal(JSON.parse(connectionOrigin.body).headers.origin, config.upstreamOrigin);
});

test('preserves cookie restrictions while adding Secure and rebases loopback redirects', async t => {
  const {port, headers, config} = await fixture(t, (_req, res) => {
    res.setHeader('Set-Cookie', ['session=synthetic; Path=/; HttpOnly; SameSite=Lax', 'other=x; Secure; SameSite=Strict']);
    res.setHeader('Location', 'http://localhost:3114/tap-control?from=login#voice');
    res.writeHead(302); res.end();
  });
  const response = await request(port, {headers});
  assert.deepEqual(response.headers['set-cookie'], ['session=synthetic; Path=/; HttpOnly; SameSite=Lax; Secure', 'other=x; Secure; SameSite=Strict']);
  assert.equal(response.headers.location, `${config.publicOrigin}/tap-control?from=login#voice`);
});

test('keeps remote redirects unchanged', async t => {
  const {port, headers} = await fixture(t, (_req, res) => { res.setHeader('Location', 'https://example.com/resource'); res.writeHead(302); res.end(); });
  assert.equal((await request(port, {headers})).headers.location, 'https://example.com/resource');
});

test('response streams before completion and client cancellation closes upstream', {timeout: 5000}, async t => {
  let finishStream, upstreamClosed;
  const closed = new Promise(resolve => { upstreamClosed = resolve; });
  const {port, headers} = await fixture(t, (_req, res) => {
    res.writeHead(200, {'Content-Type': 'text/event-stream'});
    res.write('data: first\n\n');
    finishStream = () => res.end('data: last\n\n');
    res.once('close', upstreamClosed);
  });
  const req = http.request({hostname: '127.0.0.1', port, headers});
  const responsePromise = once(req, 'response'); req.end();
  const [response] = await responsePromise;
  const [first] = await once(response, 'data');
  assert.equal(first.toString(), 'data: first\n\n');
  assert.equal(response.complete, false);
  assert.equal(typeof finishStream, 'function');
  response.destroy(); req.destroy();
  await closed;
});

test('upstream failures return a generic 502', async t => {
  const dead = http.createServer();
  const deadPort = await listen(dead); await close(dead);
  const config = validateConfig({...example, upstreamPort: deadPort});
  const proxy = http.createServer(createProxyHandler(config)); const port = await listen(proxy);
  t.after(() => close(proxy));
  const result = await request(port, {headers: {host: config.publicHost}});
  assert.equal(result.status, 502);
  assert.equal(result.body, 'Bad gateway');
  assert.doesNotMatch(result.body, /ECONN|127\.0|secret|3114/i);
});

test('HTTP help exposes only read-only help and public CA bytes', async t => {
  const config = validateConfig(example);
  const caCertificate = Buffer.from('synthetic-public-certificate');
  const helpHtml = Buffer.from('<p>Install the public certificate</p>');
  const server = http.createServer(createHelpHandler(config, {caCertificate, helpHtml}));
  const port = await listen(server); t.after(() => close(server));
  const headers = {host: `${config.bindAddress}:${config.helpPort}`};
  assert.equal((await request(port, {headers})).body, helpHtml.toString());
  const ca = await request(port, {headers, path: '/ca.cer'});
  assert.equal(ca.body, caCertificate.toString());
  assert.equal(ca.headers['content-type'], 'application/pkix-cert');
  assert.match(ca.headers['content-disposition'], /attachment/);
  assert.equal((await request(port, {headers, method: 'HEAD', path: '/ca.cer'})).body, '');
  for (const path of ['/api/auth', '/api/store', '/key.pem', '/ca.key', '/cert.pem', '/lan.json', '/../key.pem', '/ca.cer?file=key.pem', '//ca.cer']) assert.equal((await request(port, {headers, path})).status, 404, path);
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) assert.equal((await request(port, {headers, method, path: '/ca.cer'}, 'setup')).status, 404);
  assert.equal((await request(port, {headers: {host: 'evil.example'}})).status, 403);
});
