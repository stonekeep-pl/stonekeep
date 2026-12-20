import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { request } from 'node:https';
import { type AddressInfo } from 'node:net';
import { expect, it } from 'vitest';

/** Kept by tools/test-network/local-only.mjs, which vitest.config.ts loads before every test file. */
const blocked = (globalThis as unknown as Record<symbol, string[]>)[
  Symbol.for('stonekeep.tests.blocked-hosts')
] as string[];

it('a forgotten interceptor cannot let a test reach a real service', async () => {
  await expect(fetch('https://api.getresponse.com/v3/contacts')).rejects.toThrow();
  const error = await new Promise<Error>((done) => {
    request({ host: 'acme.fakturownia.pl', path: '/clients.json' }).on('error', done).end();
  });
  expect(error.message).toContain('no connection to acme.fakturownia.pl');
  // remembered, so that the test itself would fail; taken back here, because it was the point
  expect(blocked.splice(0)).toEqual(['api.getresponse.com', 'acme.fakturownia.pl']);
});

it('a process that a test starts stays here too, and no proxy carries a request out', () => {
  const child = spawnSync(process.execPath, [
    '-e',
    "require('node:net').connect(9, '192.0.2.1').on('error', () => {})",
  ]);
  expect(child.stderr.toString()).toContain('tried to reach another computer: 192.0.2.1');
  expect(child.status).toBe(1);
  expect(
    Object.keys(process.env).filter((k) => /_proxy$/i.test(k) && !/^no_proxy$/i.test(k)),
  ).toEqual([]);
});

it('reserved names fail without blame, and this computer stays reachable', async () => {
  await expect(fetch('https://api.example.test/')).rejects.toThrow();
  expect(blocked).toEqual([]);
  const server = createServer((_, response) => response.end('ok')).listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  const { port } = server.address() as AddressInfo;
  expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('ok');
  expect(await (await fetch(`http://localhost:${port}/`)).text()).toBe('ok');
  await new Promise((done) => server.close(done));
});
