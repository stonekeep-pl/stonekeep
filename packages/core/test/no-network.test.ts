import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { request } from 'node:https';
import { connect, createServer as listen, type AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { expect, it } from 'vitest';

/** Kept by tools/test-network/local-only.mjs, which vitest.config.ts loads before every test file. */
const takeBlocked = (globalThis as unknown as Record<symbol, () => string[]>)[
  Symbol.for('stonekeep.tests.take-blocked')
] as () => string[];

it('a forgotten interceptor cannot let a test reach a real service', async () => {
  await expect(fetch('https://api.getresponse.com/v3/contacts')).rejects.toThrow();
  const error = await new Promise<Error>((done) => {
    request({ host: 'acme.fakturownia.pl', path: '/clients.json' }).on('error', done).end();
  });
  expect(error.message).toContain('no connection to acme.fakturownia.pl');
  // remembered, so that the test itself would fail; taken back here, because it was the point
  expect(takeBlocked()).toEqual(['api.getresponse.com', 'acme.fakturownia.pl']);
});

it('a process that a test starts stays here too, and no proxy carries a request out', () => {
  const child = spawnSync(process.execPath, [
    '-e',
    "require('node:net').connect(9, '192.0.2.1').on('error', () => {})",
  ]);
  expect(child.stderr.toString()).toContain('tried to reach another computer: 192.0.2.1');
  expect(child.status).toBe(1);
  // known here as well, so a test that does not look at its child fails too
  expect(takeBlocked()).toEqual(['192.0.2.1']);
  expect(
    Object.keys(process.env).filter((k) => /_proxy$/i.test(k) && !/^no_proxy$/i.test(k)),
  ).toEqual([]);
});

it('a process that was started with a proxy on this computer does not use it', async () => {
  let asked = 0;
  const proxy = listen((socket) => {
    asked++;
    socket.destroy();
  }).listen(0, '127.0.0.1');
  await new Promise((done) => proxy.once('listening', done));
  const { port } = proxy.address() as AddressInfo;
  const child = spawn(
    process.execPath,
    ['-e', "fetch('https://api.getresponse.com/v3/contacts').catch(() => {})"],
    {
      env: {
        ...process.env,
        NODE_USE_ENV_PROXY: '1',
        HTTPS_PROXY: `http://127.0.0.1:${port}`,
      },
    },
  );
  let said = '';
  child.stderr.on('data', (text: Buffer) => (said += text.toString()));
  expect(await new Promise((done) => child.once('close', done))).toBe(1);
  // an older Node knows no such setting and tries the service itself
  expect(said).toMatch(/tried to reach another computer: (?:proxy 127|api\.getresponse)/);
  expect(asked).toBe(0);
  expect(takeBlocked()).toHaveLength(1);
  await new Promise((done) => proxy.close(done));
});

it('reserved names fail without blame, and this computer stays reachable', async () => {
  await expect(fetch('https://api.example.test/')).rejects.toThrow();
  expect(takeBlocked()).toEqual([]);
  const server = createServer((_, response) => response.end('ok')).listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  const { port } = server.address() as AddressInfo;
  expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('ok');
  expect(await (await fetch(`http://localhost:${port}/`)).text()).toBe('ok');
  await new Promise((done) => server.close(done));
});

it('the addresses of this computer in its own network are this computer', async () => {
  const own = Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((i) => i.family === 'IPv4' && !i.internal);
  for (const { address } of own) {
    const said = await new Promise<string>((done) => {
      const socket = connect({ host: address, port: 9, timeout: 500 });
      const end = (text: string) => {
        socket.destroy();
        done(text);
      };
      socket.once('connect', () => end('connected'));
      socket.once('timeout', () => end('silence'));
      socket.once('error', (e) => end(e.message));
    });
    expect(said).not.toContain('tests stay on this computer');
  }
  expect(takeBlocked()).toEqual([]);
});
