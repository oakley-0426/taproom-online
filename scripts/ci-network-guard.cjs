// CI transport guard: mocked fetch/HTTP clients remain usable, real outbound I/O does not.
'use strict';
const net = require('node:net');
const tls = require('node:tls');
const dns = require('node:dns');
const {syncBuiltinESMExports} = require('node:module');
function loopback(host) {
  return typeof host === 'string' && (host === 'localhost' || host === '::1' || host === '[::1]' || /^127(?:\.[0-9]{1,3}){3}$/.test(host));
}
function blocked() {
  const error = new Error('CI_NETWORK_BLOCKED: only loopback test transports are allowed');
  error.code = 'CI_NETWORK_BLOCKED';
  return error;
}
function check(args) {
  // Node's public connect API accepts options, port[, host], or a Unix socket path.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (first && typeof first === 'object') {
    if (first.path || first.socketPath) throw blocked();
    if (!loopback(first.host || first.hostname || 'localhost')) throw blocked();
  } else if (typeof first === 'number' || typeof first === 'string' && /^\d+$/.test(first)) {
    if (typeof args[1] === 'string' && !loopback(args[1])) throw blocked();
  } else throw blocked();
}
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {check(args); return originalConnect.apply(this, args);};
const originalTls = tls.connect;
tls.connect = function (...args) {check(args); return originalTls.apply(this, args);};
// Prevent DNS queries themselves from leaving the host. Tests can replace these
// functions with fixtures; localhost DNS is the only lookup delegated to the OS.
for (const target of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
  for (const name of ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCaa', 'resolveCname', 'resolveMx', 'resolveNaptr', 'resolveNs', 'resolvePtr', 'resolveSoa', 'resolveSrv', 'resolveTxt', 'reverse']) {
    if (typeof target[name] !== 'function') continue;
    const original = target[name];
    target[name] = function (host, ...args) {
      if (loopback(host)) return original.call(this, host, ...args);
      const error = blocked(), callback = args.at(-1);
      if (typeof callback === 'function') {queueMicrotask(() => callback(error)); return;}
      if (target === dns.promises || target === dns.promises.Resolver.prototype) return Promise.reject(error);
      throw error;
    };
  }
}
syncBuiltinESMExports();
