#!/usr/bin/env node
// A deliberately small LAN-only TLS bridge. The application and database stay on loopback.
import http from 'node:http';
import https from 'node:https';
import {constants} from 'node:fs';
import {open, realpath} from 'node:fs/promises';
import {isIP} from 'node:net';
import {isAbsolute, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {X509Certificate} from 'node:crypto';

const fields = ['bindAddress', 'httpsPort', 'helpPort', 'upstreamPort', 'keyFile', 'certFile', 'caFile', 'helpFile'];
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
const hopHeaders = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);
const loopbackNames = new Set(['localhost', '127.0.0.1', '[::1]']);
const AUTH_LIMIT = 2000;

export function validateConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== fields.length || fields.some(key => !Object.hasOwn(value, key))) {
    throw new Error('Invalid LAN configuration fields');
  }
  const ip = value.bindAddress;
  if (typeof ip !== 'string' || isIP(ip) !== 4) throw new Error('A private IPv4 bind address is required');
  const [a, b] = ip.split('.').map(Number);
  if (!(a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168)) {
    throw new Error('A private IPv4 bind address is required');
  }
  for (const key of ['httpsPort', 'helpPort', 'upstreamPort']) {
    if (!Number.isInteger(value[key]) || value[key] < 1 || value[key] > 65535) throw new Error('Invalid LAN port');
  }
  if (value.httpsPort === value.helpPort) throw new Error('LAN listeners must use different ports');
  for (const key of ['keyFile', 'certFile', 'caFile', 'helpFile']) {
    if (typeof value[key] !== 'string' || !isAbsolute(value[key]) || value[key].includes('\0')) {
      throw new Error('Absolute LAN file paths are required');
    }
  }
  if (new Set(['keyFile', 'certFile', 'caFile', 'helpFile'].map(key => resolve(value[key]))).size !== 4) {
    throw new Error('LAN input files must be distinct');
  }
  const publicOrigin = `https://${ip}${value.httpsPort === 443 ? '' : `:${value.httpsPort}`}`;
  return Object.freeze({...value, publicOrigin, publicHost: new URL(publicOrigin).host, upstreamOrigin: `http://127.0.0.1:${value.upstreamPort}`});
}

// Check the opened inode as well as the path, and never follow a symbolic link.
async function readChecked(file, {privateFile = false, maxBytes = 256 * 1024} = {}) {
  if (!isAbsolute(file) || await realpath(file) !== resolve(file)) throw new Error('LAN files must not use symbolic links');
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes || stat.uid !== process.getuid?.()) throw new Error('Invalid LAN file ownership or size');
    if (privateFile && ((stat.mode & 0o777) !== 0o600 || stat.nlink !== 1)) throw new Error('Private LAN files must have mode 600');
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

export async function loadPrivateConfig(file) {
  if (typeof file !== 'string' || !isAbsolute(file)) throw new Error('An absolute private configuration path is required');
  const raw = await readChecked(file, {privateFile: true, maxBytes: 16 * 1024});
  const config = validateConfig(JSON.parse(raw.toString('utf8')));
  const [key, cert, ca, helpHtml] = await Promise.all([
    readChecked(config.keyFile, {privateFile: true}),
    readChecked(config.certFile),
    readChecked(config.caFile),
    readChecked(config.helpFile),
  ]);
  // Only the public DER certificate is downloadable, even if a PEM input has extra material.
  const caCertificate = new X509Certificate(ca).raw;
  return {config, key, cert, caCertificate, helpHtml};
}

function reply(res, status, message) {
  if (res.destroyed) return;
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(status, {'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
  res.end(message);
}

function canonicalPath(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//') || /[#\\\s\x00-\x1f\x7f]/.test(raw)) return null;
  try {
    const path = raw.split('?')[0];
    if (path.includes('//') || /%(?:2f|5c)/i.test(path)) return null;
    const decoded = decodeURIComponent(new URL(raw, 'http://lan.invalid').pathname);
    if (decoded.startsWith('//') || /[\\\x00-\x1f\x7f]/.test(decoded)) return null;
    return new URL(decoded, 'http://lan.invalid').pathname;
  } catch { return null; }
}

function headerCount(req, target) {
  let count = 0;
  for (let i = 0; i < req.rawHeaders.length; i += 2) if (req.rawHeaders[i].toLowerCase() === target) count++;
  return count;
}

function strippedHeaders(headers) {
  const connectionTokens = new Set(String(headers.connection || '').toLowerCase().split(',').map(item => item.trim()));
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !hopHeaders.has(name) && !connectionTokens.has(name)));
}

function upstreamHeaders(req, config, body) {
  const headers = strippedHeaders(req.headers);
  for (const name of Object.keys(headers)) {
    if (name === 'forwarded' || name.startsWith('x-forwarded-') || name.startsWith('proxy-') ||
        ['x-real-ip', 'x-original-host', 'x-original-url', 'x-rewrite-url', 'x-url-scheme', 'expect'].includes(name)) delete headers[name];
  }
  headers.host = `127.0.0.1:${config.upstreamPort}`;
  if (req.headers.origin) headers.origin = config.upstreamOrigin;
  if (body) headers['content-length'] = String(body.length);
  return headers;
}

function responseHeaders(headers, config) {
  const result = strippedHeaders(headers);
  if (result['set-cookie']) result['set-cookie'] = result['set-cookie'].map(cookie => /(?:^|;)\s*secure\s*(?:;|$)/i.test(cookie) ? cookie : `${cookie}; Secure`);
  if (typeof result.location === 'string') {
    try {
      const location = new URL(result.location);
      if (['http:', 'https:'].includes(location.protocol) && loopbackNames.has(location.hostname)) {
        result.location = config.publicOrigin + location.pathname + location.search + location.hash;
      }
    } catch { /* Relative locations already refer to the public origin. */ }
  }
  return result;
}

function authBody(req, res) {
  return new Promise(resolveBody => {
    const chunks = [];
    let bytes = 0, finished = false;
    const finish = value => { if (!finished) { finished = true; resolveBody(value); } };
    req.on('data', chunk => {
      if (finished) return;
      bytes += chunk.length;
      if (bytes > AUTH_LIMIT) { chunks.length = 0; reply(res, 413, 'Request too large'); finish(null); }
      else chunks.push(chunk);
    });
    req.on('end', () => {
      if (finished) return;
      const body = Buffer.concat(chunks);
      try {
        const parsed = JSON.parse(body.toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !['login', 'logout'].includes(parsed.action)) {
          reply(res, 403, 'This authentication action is local only'); finish(null); return;
        }
      } catch { reply(res, 400, 'Invalid JSON'); finish(null); return; }
      finish(body);
    });
    req.on('aborted', () => finish(null));
    req.on('error', () => finish(null));
  });
}

export function createProxyHandler(config) {
  return async (req, res) => {
    const path = canonicalPath(req.url);
    if (!path) { reply(res, 400, 'Invalid request path'); req.resume(); return; }
    if (headerCount(req, 'host') !== 1 || req.headers.host !== config.publicHost) { reply(res, 403, 'Invalid request host'); req.resume(); return; }
    const origin = req.headers.origin;
    if (headerCount(req, 'origin') > 1 || origin && origin !== config.publicOrigin || !safeMethods.has(req.method) && origin !== config.publicOrigin) {
      reply(res, 403, 'Invalid request origin'); req.resume(); return;
    }
    let body;
    if (path.replace(/\/$/, '') === '/api/auth' && req.method === 'POST') {
      if (Number(req.headers['content-length'] || 0) > AUTH_LIMIT) { reply(res, 413, 'Request too large'); req.resume(); return; }
      body = await authBody(req, res);
      if (!body || req.aborted || res.destroyed) return;
    }
    let upstreamResponse;
    const upstream = http.request({hostname: '127.0.0.1', port: config.upstreamPort, method: req.method, path: req.url,
      headers: upstreamHeaders(req, config, body)}, response => {
      upstreamResponse = response;
      if (res.destroyed) { response.destroy(); return; }
      res.writeHead(response.statusCode || 502, responseHeaders(response.headers, config));
      res.flushHeaders();
      response.on('error', () => reply(res, 502, 'Bad gateway'));
      response.pipe(res);
    });
    const cancel = () => { upstream.destroy(); upstreamResponse?.destroy(); };
    req.once('aborted', cancel);
    res.once('close', () => { if (!res.writableFinished) cancel(); });
    upstream.setTimeout(120_000, () => upstream.destroy());
    upstream.on('error', () => reply(res, 502, 'Bad gateway'));
    req.once('error', cancel);
    if (body) upstream.end(body);
    else req.pipe(upstream);
  };
}

export function createHelpHandler(config, {helpHtml, caCertificate}) {
  const host = `${config.bindAddress}${config.helpPort === 80 ? '' : `:${config.helpPort}`}`;
  return (req, res) => {
    if (headerCount(req, 'host') !== 1 || req.headers.host !== host) { reply(res, 403, 'Invalid request host'); req.resume(); return; }
    if (!['GET', 'HEAD'].includes(req.method) || !['/', '/ca.cer'].includes(req.url)) { reply(res, 404, 'Not found'); req.resume(); return; }
    const ca = req.url === '/ca.cer';
    const data = ca ? caCertificate : helpHtml;
    const headers = {'Content-Type': ca ? 'application/pkix-cert' : 'text/html; charset=utf-8', 'Content-Length': data.length,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
    if (ca) headers['Content-Disposition'] = 'attachment; filename="taproom-lan-ca.cer"';
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : data);
  };
}

export async function startServers(bundle) {
  const {config, key, cert} = bundle;
  const proxy = https.createServer({key, cert, minVersion: 'TLSv1.2', requestTimeout: 120_000, headersTimeout: 15_000}, createProxyHandler(config));
  const help = http.createServer({requestTimeout: 15_000, headersTimeout: 10_000}, createHelpHandler(config, bundle));
  const servers = [proxy, help];
  for (const server of servers) {
    server.on('upgrade', (_req, socket) => socket.destroy());
    server.on('clientError', (_error, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); });
  }
  const listen = (server, port) => new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(port, config.bindAddress, () => { server.removeListener('error', reject); resolveListen(); });
  });
  try { await listen(proxy, config.httpsPort); await listen(help, config.helpPort); }
  catch (error) { for (const server of servers) server.close(); throw error; }
  return servers;
}

async function main() {
  if (process.argv.length !== 4 || process.argv[2] !== '--config') throw new Error('Usage: lan-https-proxy.mjs --config /absolute/private/lan.json');
  const bundle = await loadPrivateConfig(process.argv[3]);
  const servers = await startServers(bundle);
  console.log('LAN HTTPS and certificate help listeners are ready.');
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    for (const server of servers) server.close();
    setTimeout(() => { for (const server of servers) server.closeAllConnections(); }, 5_000).unref();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => { console.error('LAN HTTPS startup failed. Check private configuration, file permissions, certificates and listener availability.'); process.exitCode = 1; });
}
