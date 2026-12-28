/**
 * Independent security test of the program's side, written by somebody who did not write the program. Every test says what a SAFE program does:
 * a red one is a finding. The panel is the author's stand-in on 127.0.0.1; everything is invented.
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';
import { panelAddress } from '../src/panel-lacze.js';
import { startFakePanel, type FakePanel } from './support/panel-atrapa.js';

/** Control characters and marks that turn the direction of a text. */
// eslint-disable-next-line no-control-regex
const ACTS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const CODE = '0123456789ABCDEFGHJK';
let work = '';
let dir = '';
let profile = '';
let panel: FakePanel;
async function run(argv: string[], answers?: string[]) {
  let out = '';
  let err = '';
  const left = [...(answers ?? [])];
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (err += t),
    cwd: dir,
    env: {
      SOURCE_DATE_EPOCH: '1798000000',
      APPDATA: profile,
      XDG_CONFIG_HOME: profile,
      HOME: profile,
    },
    ...(answers === undefined
      ? {}
      : {
          ask: (q: string) => {
            out += q;
            return Promise.resolve(left.shift() ?? '');
          },
        }),
  };
  const code = await main(argv, io);
  return { code, out, err, all: out + err };
}
const connect = () => run(['panel', 'polacz', panel.url], [CODE, 't', 'n']);
const once = (path: string, status: number, body: unknown, headers = {}) => {
  panel.instead = (seen, response) => {
    if (seen.path !== path) return false;
    response.writeHead(status, { 'content-type': 'application/json', ...headers });
    response.end(JSON.stringify(body));
    return true;
  };
};
beforeEach(async () => {
  work = mkdtempSync(join(tmpdir(), 'stonekeep-atak-'));
  dir = join(work, 'projekt');
  profile = join(work, 'profil');
  mkdirSync(dir);
  mkdirSync(profile);
  writeFileSync(join(dir, 'stonekeep.config.json'), '{ "project": "sklep-wisla" }\n');
  panel = await startFakePanel();
  panel.codes.add(CODE);
});
afterEach(async () => {
  await panel.close();
  rmSync(work, { recursive: true, force: true, maxRetries: 3 });
});

describe('what the person is told', () => {
  it('a code somebody else has used: tell the agency, it may have been stolen', async () => {
    panel.codes.clear();
    const r = await connect();
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/agencj/i);
  }, 240_000);
  it('the limit of a day is called a day, not an hour', async () => {
    expect((await connect()).code).toBe(0);
    once(
      '/lacze/v1/pliki',
      429,
      { error: 'za-duzo', text: 'Projekt przyjmuje najwyżej 20 plików statystyk na dobę.' },
      { 'retry-after': '3600' },
    );
    const r = await run(['panel', 'wyslij', '--tak']);
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/dob/);
  }, 120_000);
  it('a refused signature while connecting speaks of the address, not of a connection that was ended', async () => {
    once('/lacze/v1/polacz', 401, {
      error: 'podpis',
      text: 'Panel nie rozpoznał połączenia albo podpisu.',
    });
    const r = await connect();
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/adres/i);
    expect(r.err).not.toContain('odwołane');
  });
});

describe('a false address', () => {
  it('letters of another alphabet are shown as xn--', () => {
    expect(panelAddress('https://p\u0430nel.example.test')).toContain('xn--');
    expect(panelAddress('https://panel\u3002example.test')).toBe('https://panel.example.test');
  });
  it('a redirect takes neither the code nor a file elsewhere', async () => {
    let hits = 0;
    const other = createServer((_, res) => {
      hits += 1;
      res.end('{}');
    });
    await new Promise<void>((ok) => other.listen(0, '127.0.0.1', ok));
    const to = `http://127.0.0.1:${String((other.address() as AddressInfo).port)}/lacze/v1/polacz`;
    for (const status of [301, 302, 307, 308]) {
      once('/lacze/v1/polacz', status, {}, { location: to });
      expect((await connect()).code).toBe(2);
    }
    other.close();
    expect(hits).toBe(0);
  });
  it('a hostile panel puts nothing on the terminal that acts or hides', async () => {
    const evil = '\u001b[2J\u001b]0;x\u0007Agencja\u202Egnp.exe\u2066\r\nPołączono';
    panel.agency = evil;
    panel.client = evil;
    const r = await connect();
    expect(r.all).not.toMatch(ACTS);
    once('/lacze/v1/stan', 418, { error: 'blad', text: evil });
    expect((await run(['panel', 'stan'])).all).not.toMatch(ACTS);
  });
  it('an id of the panel that is a path is refused', async () => {
    once('/lacze/v1/polacz', 201, {
      connection: '../../x',
      agency: 'A',
      client: 'B',
      slug: 'c',
      check: '00000000',
      state: 'czynne',
      accepts: [],
    });
    expect((await connect()).code).toBe(2);
    expect(existsSync(join(profile, 'stonekeep'))).toBe(false);
  });
});

describe('the key file', () => {
  it.runIf(process.platform === 'win32')(
    'in a profile that other users may read, the key is closed or the person is warned',
    async () => {
      const granted = spawnSync('icacls', [profile, '/grant', '*S-1-5-32-545:(OI)(CI)(RX)'], {
        encoding: 'utf8',
      });
      expect(granted.status).toBe(0);
      const r = await connect();
      expect(r.code).toBe(0);
      const folder = join(profile, 'stonekeep', 'panel');
      const key = readdirSync(folder).find((f) => f.endsWith('.klucz')) ?? '';
      const sddl = spawnSync(
        'powershell',
        ['-NoProfile', '-Command', `(Get-Acl -LiteralPath '${join(folder, key)}').Sddl`],
        { encoding: 'utf8' },
      ).stdout;
      expect(sddl.length).toBeGreaterThan(10);
      const open = /;;;BU\)/.test(sddl);
      const saysClosed = r.all.includes('nie mają wstępu');
      expect({ open, saysClosed }).not.toEqual({ open: true, saysClosed: true });
    },
    60_000,
  );
});

describe('the job for a CI', () => {
  it('every action is pinned to a full commit', async () => {
    const r = await run(['panel', 'automat', '--github']);
    const job = readFileSync(join(dir, '.github', 'workflows', 'stonekeep-panel.yml'), 'utf8');
    const uses = [...job.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1] ?? '');
    expect(uses.length, r.all.slice(0, 300)).toBeGreaterThan(0);
    expect(uses.filter((u) => !/@[0-9a-f]{40}$/.test(u))).toEqual([]);
  });
  // Open: the job is called a trial until the package carries a lock file. `fails` turns red when it does.
  it.fails('the package that the job installs brings the exact versions of its parts', () => {
    const at = (f: string) => fileURLToPath(new URL(`../${f}`, import.meta.url));
    const ranges = ['', '../core/', '../connectors/', '../ai/'].flatMap((d) => {
      const p = JSON.parse(readFileSync(at(`${d}package.json`), 'utf8')) as {
        dependencies?: Record<string, string>;
      };
      return Object.entries(p.dependencies ?? {})
        .filter(([, v]) => /^[\^~]/.test(v))
        .map((x) => x.join('@'));
    });
    expect(existsSync(at('npm-shrinkwrap.json')) ? [] : ranges).toEqual([]);
  });
});
