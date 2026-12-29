/**
 * What `stonekeep panel` does in a company network, shown on this computer only: an HTTPS server with a
 * certificate of an authority made here, and a proxy that only knows CONNECT, both on 127.0.0.1.
 *
 *   node tools/panel-lacze/siec-firmowa.mjs            every case
 *   node tools/panel-lacze/siec-firmowa.mjs --tylko-ca without the proxy cases
 *
 * It needs `openssl` and a built CLI (`pnpm build`). Each case is one line: its name, what the program
 * said, how often the server and the proxy were asked. The documentation (packages/docs/panel-polaczenie.md)
 * says only what this prints, with the version of Node.js it was run on.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const module = fileURLToPath(new URL('../../packages/cli/dist/panel-lacze.js', import.meta.url));
const say = (line) => process.stdout.write(`${line}\n`);
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-siec-'));
const at = (name) => join(dir, name);
const openssl = (...args) => {
  const done = spawnSync('openssl', args, {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, MSYS_NO_PATHCONV: '1' },
  });
  if (done.status !== 0)
    throw new Error(`openssl ${args[0]} failed: ${done.error?.message ?? done.stderr}`);
};
const PROXY_PASSWORD = 'tajne-haslo-proxy';

try {
  openssl(
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    'ca.key',
    '-out',
    'ca.pem',
    '-days',
    '2',
    '-subj',
    '/CN=Urzad testowy',
  );
  openssl(
    'req',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    'srv.key',
    '-out',
    'srv.csr',
    '-subj',
    '/CN=localhost',
  );
  writeFileSync(at('ext.cnf'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\n');
  openssl(
    'x509',
    '-req',
    '-in',
    'srv.csr',
    '-CA',
    'ca.pem',
    '-CAkey',
    'ca.key',
    '-CAcreateserial',
    '-out',
    'srv.pem',
    '-days',
    '2',
    '-extfile',
    'ext.cnf',
  );
  writeFileSync(
    at('child.mjs'),
    `const m = await import(${JSON.stringify(pathToFileURL(module).href)});
const key = m.keyFromSeed(Buffer.alloc(32, 7));
try {
  const r = await m.panelState({ panel: process.argv[2], connection: 'pol_1', key }, { timeoutMs: 5000, pause: () => Promise.resolve() });
  console.log('answered: ' + JSON.stringify(r));
} catch (e) { console.log('problem (' + e.trouble + '): ' + e.message); }
`,
  );

  const hits = [];
  const proxied = [];
  const server = https
    .createServer(
      { key: readFileSync(at('srv.key')), cert: readFileSync(at('srv.pem')) },
      (request, response) => {
        hits.push(request.url);
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('{"state":"czeka-na-nazwe"}');
      },
    )
    .listen(0, '127.0.0.1');
  const proxy = net
    .createServer((socket) => {
      socket.once('data', (first) => {
        const text = first.toString();
        const line = text.split('\r\n')[0];
        proxied.push(
          line.replace(/:\d+/, ':<port>') +
            (/proxy-authorization/i.test(text) ? ' +authorization' : ''),
        );
        const to = /^CONNECT ([^:]+):(\d+)/.exec(line);
        if (!to) return socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
        const up = net.connect(Number(to[2]), to[1], () => {
          socket.write('HTTP/1.1 200 OK\r\n\r\n');
          socket.pipe(up);
          up.pipe(socket);
        });
        up.on('error', () => socket.destroy());
        socket.on('error', () => up.destroy());
      });
    })
    .listen(0, '127.0.0.1');
  const dead = net.createServer((socket) => socket.destroy()).listen(0, '127.0.0.1');
  await Promise.all(
    [server, proxy, dead].map((s) => new Promise((done) => s.once('listening', done))),
  );
  const address = `https://localhost:${server.address().port}`;
  const via = (s, password = false) =>
    `http://${password ? `jan:${PROXY_PASSWORD}@` : ''}127.0.0.1:${s.address().port}`;

  // the environment of the cases is made here: nothing of the caller's proxy or TLS settings leaks in
  const base = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !/_proxy$|^NODE_(?:EXTRA|TLS|USE)/i.test(k)),
  );
  let leaked = false;
  const run = (name, env) =>
    new Promise((done) => {
      hits.length = 0;
      proxied.length = 0;
      let out = '';
      const child = spawn(process.execPath, [at('child.mjs'), address], {
        env: { ...base, ...env },
      });
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (out += d));
      child.on('close', () => {
        if (out.includes(PROXY_PASSWORD)) leaked = true;
        const said = out
          .split('\n')
          .filter((l) => /^(?:answered|problem)/.test(l))
          .join(' ')
          .replace(/localhost:\d+/g, 'localhost:<port>');
        say(
          `${name}\n  ${said}\n  server asked: ${hits.length}, proxy asked: ${JSON.stringify(proxied)}`,
        );
        done();
      });
    });
  const CA = { NODE_EXTRA_CA_CERTS: at('ca.pem') };
  say(`Node.js ${process.version}, ${process.platform}`);
  await run('own-ca-unknown', {});
  await run('own-ca-in-NODE_EXTRA_CA_CERTS', CA);
  await run('NODE_TLS_REJECT_UNAUTHORIZED=0-own-ca-unknown', { NODE_TLS_REJECT_UNAUTHORIZED: '0' });
  if (!process.argv.includes('--tylko-ca')) {
    await run('HTTPS_PROXY-alone', { ...CA, HTTPS_PROXY: via(proxy) });
    await run('HTTPS_PROXY-with-NODE_USE_ENV_PROXY=1', {
      ...CA,
      HTTPS_PROXY: via(proxy),
      NODE_USE_ENV_PROXY: '1',
    });
    await run('proxy-with-password', {
      ...CA,
      HTTPS_PROXY: via(proxy, true),
      NODE_USE_ENV_PROXY: '1',
    });
    await run('proxy-with-password-that-fails', {
      ...CA,
      HTTPS_PROXY: via(dead, true),
      NODE_USE_ENV_PROXY: '1',
    });
    await run('NO_PROXY-names-the-panel', {
      ...CA,
      HTTPS_PROXY: via(proxy),
      NODE_USE_ENV_PROXY: '1',
      NO_PROXY: 'localhost',
    });
  }
  say(
    leaked
      ? 'LEAK: a message repeated the password of the proxy'
      : 'no message repeated the password of the proxy',
  );
  for (const s of [server, proxy, dead]) s.close();
  server.closeAllConnections();
  process.exitCode = leaked ? 1 : 0;
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
