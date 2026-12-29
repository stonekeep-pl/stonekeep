/**
 * The fix end to end, on our own fixture: what the shop sends before and after `--zastosuj`, measured
 * by a receiver on 127.0.0.1. The shop runs with stand-ins of its packages, which post to that receiver.
 */
import { execFile } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';
import { startReceiver, type Receiver } from './support/receiver.js';

const fixture = fileURLToPath(new URL('../../../fixtures/dwa-sklepy/wydanie-b', import.meta.url));
const ORDER = { number: 'ZAM-TEST-1', phone: '+48 500 000 001', email: 'jan@example.test' };
const ZAMOWIENIE = { numer: 'ZAM-TEST-2', telefon: '+48 500 000 002' };
const SYNTHETIC = { ...ORDER, ...ZAMOWIENIE };

let dir: string;
let receiver: Receiver;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-fix-'));
  cpSync(fixture, join(dir, 'sklep'), { recursive: true });
  receiver = await startReceiver(SYNTHETIC);
});
afterEach(async () => {
  await receiver.close();
  rmSync(dir, { recursive: true, force: true });
});

async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  return { code: await main(argv, io), out, err };
}

interface Finding {
  id: string;
  fixable: boolean;
  source: { entity: string; field: string };
  sink: { kind: string; recipient: { name: string } };
}
async function findings(): Promise<Finding[]> {
  const r = await run('flows', 'sklep', '--format', 'json');
  return (JSON.parse(r.out) as { findings: Finding[] }).findings;
}

/** Compile the shop, give it stand-in packages and run its functions. Returns what arrived where. */
async function runShop(): Promise<Record<string, string[]>> {
  receiver.received.clear();
  const built = mkdtempSync(join(dir, 'built-'));
  const src = join(dir, 'sklep/src');
  for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.ts')) continue;
    const { outputText } = ts.transpileModule(readFileSync(join(src, file), 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    });
    const to = join(built, file.replace(/\.ts$/, '.js'));
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, outputText);
  }
  const post = `const post = (path, body) => fetch(${JSON.stringify(receiver.url)} + path, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());`;
  const packages = {
    pino: `${post} module.exports = () => ({ info: (...a) => post('/log', a), debug: (...a) => post('/log', a) });`,
    openai: `${post} exports.default = class { chat = { completions: { create: (b) => post('/openai', b) } } };`,
    '@anthropic-ai/sdk': `${post} exports.default = class { messages = { create: (b) => post('/anthropic', b) } };`,
    '@prisma/client': `exports.PrismaClient = class {
      order = { findUnique: async () => (${JSON.stringify({ id: 1, total: 10, ...ORDER })}) };
      zamowienie = { findUnique: async () => (${JSON.stringify({ id: 2, kwota: 10, ...ZAMOWIENIE })}) };
    };`,
  };
  for (const [name, code] of Object.entries(packages)) {
    mkdirSync(join(built, 'node_modules', name), { recursive: true });
    writeFileSync(
      join(built, 'node_modules', name, 'index.js'),
      `Object.defineProperty(exports, '__esModule', { value: true });\n${code}`,
    );
  }
  // the logger stand-in is a plain CommonJS function
  writeFileSync(join(built, 'node_modules/pino/index.js'), packages.pino);
  writeFileSync(
    join(built, 'main.js'),
    `(async () => {
      await require('./orders/confirm').confirmOrder(1);
      await require('./orders/summary').summarise(1);
      await require('./zamowienia/potwierdzenie').potwierdzZamowienie(2);
    })().catch((e) => { console.error(e); process.exitCode = 1; });`,
  );
  await promisify(execFile)(process.execPath, ['main.js'], { cwd: built });
  return Object.fromEntries(
    [...receiver.received].map(([path, names]) => [path, [...names].sort()]),
  );
}

describe('stonekeep flows --popraw', () => {
  it('shows a diff and writes nothing without --zastosuj', async () => {
    const file = join(dir, 'sklep/src/orders/confirm.ts');
    const before = readFileSync(file, 'utf8');
    const log = (await findings()).find(
      (f) => f.sink.kind === 'log' && f.source.entity === 'Order',
    );
    const r = await run('flows', 'sklep', '--popraw', log?.id ?? '');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^-.*phone: order\.phone/m);
    expect(r.out).toMatch(/^\+(?!.*phone).*order\.number/m);
    expect(r.out).toContain('Nic nie zapisano');
    expect(readFileSync(file, 'utf8')).toBe(before);
  });

  it('after --zastosuj the phone no longer arrives in the log or at the AI services', async () => {
    expect(await runShop()).toEqual({
      '/log': ['number', 'numer', 'phone', 'telefon'].sort(),
      '/openai': ['number', 'phone'],
      '/anthropic': ['numer', 'telefon'],
    });
    for (const f of await findings()) {
      expect(f.fixable).toBe(true);
      const r = await run('flows', 'sklep', '--popraw', f.id, '--zastosuj');
      expect(r.code, r.out).toBe(0);
      expect(r.out).toContain('Zapisano:');
    }
    expect(await findings()).toEqual([]);
    // the orders are still logged and summarised, only without the phone number
    expect(await runShop()).toEqual({
      '/log': ['numer', 'number'].sort(),
      '/openai': ['number'],
      '/anthropic': ['numer'],
    });
  }, 120_000);

  it('refuses an unknown id and --zastosuj on its own', async () => {
    expect((await run('flows', 'sklep', '--popraw', '0000000000000000')).code).toBe(2);
    expect((await run('flows', 'sklep', '--zastosuj')).code).toBe(2);
  });
});
