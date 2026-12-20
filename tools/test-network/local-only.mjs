/**
 * No test talks to another computer. Loaded before every test file (vitest.config.ts, `pnpm test:tools`).
 *
 * The connectors are tested with invented answers, and an interceptor that another suite switched off once
 * let two runs reach real services. This stops the connection itself, whatever the test forgot: a socket to
 * a host that is not this computer fails before its name is looked up, and the host is remembered, so that
 * the test fails too. Names that can never exist (RFC 2606) fail quietly: tests use them on purpose.
 */
import net from 'node:net';

const KEY = Symbol.for('stonekeep.tests.blocked-hosts');
/** @type {string[]} */
export const blocked = (globalThis[KEY] ??= []);

const LOCAL = /^(?:localhost|127(?:\.\d{1,3}){3}|::1|::|0\.0\.0\.0|::ffff:127(?:\.\d{1,3}){3})$/i;
const NEVER_EXISTS = /(?:^|\.)(?:test|invalid|example|localhost|example\.(?:com|net|org))$/i;

/** The host of `connect(options)`, `connect(port, host)` or `connect(path)`; undefined means a local pipe or port. */
export function hostOf(args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (first !== null && typeof first === 'object') return first.path ? undefined : first.host;
  return typeof args[1] === 'string' && /^\d+$/.test(String(first)) ? args[1] : undefined;
}

const connect = net.Socket.prototype.connect;
if (connect[KEY] === undefined) {
  const guarded = function (...args) {
    const host = hostOf(args);
    if (host === undefined || host === '' || LOCAL.test(host)) return connect.apply(this, args);
    if (!NEVER_EXISTS.test(host)) blocked.push(host);
    const error = Object.assign(
      new Error(`tests stay on this computer: no connection to ${host}`),
      {
        code: 'ENOTFOUND',
        hostname: host,
      },
    );
    process.nextTick(() => this.destroy(error));
    return this;
  };
  guarded[KEY] = true;
  net.Socket.prototype.connect = guarded;
}
