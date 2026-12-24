/** `report verify` says which report lies there, and an unchecked signature is not taken for a checked one. */
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeReportFolder } from '@stonekeep/connectors';
import { main, type Io } from '../src/index.js';

let dir: string;
let fingerprint = '';
async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  return { code: await main(argv, io), out, err };
}
const create = (folder: string, client: string, caseNumber: string) =>
  run(
    ...['report', 'create', '--client', client, '--project', 'sklep', '--case', caseNumber],
    ...['-o', folder, '--key', 'klucz'],
  );
const verify = (folder: string, ...more: string[]) =>
  run('report', 'verify', folder, '--fingerprint', fingerprint, ...more);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-ktory-raport-'));
  const made = await run('report', 'keygen', '-o', 'klucz');
  fingerprint = /([0-9A-F]{4} ){15}[0-9A-F]{4}/.exec(made.out)?.[0] ?? '';
  expect((await create('raport', 'Sklep Wisła', 'DSR-2026-014')).code).toBe(0);
  expect((await create('obcy', 'Sklep Narew', 'DSR-2026-014')).code).toBe(0);
  // A report of a release, as `stonekeep wydanie` writes it.
  writeReportFolder(
    join(dir, 'wydanie'),
    [
      {
        path: 'raport-wydania.json',
        content: JSON.stringify({
          version: 1,
          kind: 'release',
          simulation: false,
          client: 'Sklep Wisła',
          project: 'sklep',
          createdOn: '2026-12-18',
          from: { label: 'v1.0', on: null },
          to: { label: 'v1.1', on: null },
        }),
      },
    ],
    { project: 'sklep', caseNumber: null, runId: null, simulation: false },
  );
  expect((await run('report', 'sign', 'wydanie', '--key', 'klucz')).code).toBe(0);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('report verify: which report this is', () => {
  it('says whose it is, what it is about and when it was made, before everything else', async () => {
    const { code, out } = await verify('raport');
    expect(code).toBe(0);
    const at = (text: string | RegExp) => {
      const found = out.search(text);
      expect(found, String(text)).toBeGreaterThanOrEqual(0);
      return found;
    };
    const told = [
      at('klient: Sklep Wisła'),
      at('projekt: sklep'),
      at('rodzaj: realizacja wniosku osoby'),
      at('sprawa: DSR-2026-014'),
      at(/podpisano: \d{4}-\d\d-\d\d \d\d:\d\d \(czas polski\)/),
      at('Podpis dowodzi, kto zrobił ten raport. Nie dowodzi, że to raport najnowszy'),
    ];
    expect(Math.max(...told)).toBeLessThan(at('Klucz zaufany'));
  });

  it('gives the time in Poland, not in UTC', async () => {
    const { out } = await verify('raport');
    const utc = /Utworzono \(UTC\): (\S+?)\. /.exec(out)?.[1] ?? '';
    const parts = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Europe/Warsaw',
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(utc));
    expect(out).toContain(`podpisano: ${parts} (czas polski)`);
  });

  it('a report of a release names its version', async () => {
    const { code, out } = await verify('wydanie');
    expect(code).toBe(0);
    expect(out).toContain('rodzaj: zmiany w wydaniu');
    expect(out).toContain('wydanie: v1.1 (porównano z: v1.0)');
    expect(out).toContain('data raportu: 2026-12-18');
  });

  it('the report of another client, case or release is an error with its own sentence and code', async () => {
    const fits = await verify('raport', '--client', 'sklep wisła ', '--case', 'DSR-2026-014');
    expect(fits.code).toBe(0);
    expect((await verify('wydanie', '--release', 'v1.1')).code).toBe(0);
    for (const [folder, flags, sentence] of [
      [
        'obcy',
        ['--client', 'Sklep Wisła'],
        'innego klienta: „Sklep Narew”, a pytasz o „Sklep Wisła”',
      ],
      [
        'raport',
        ['--case', 'DSR-2026-015'],
        'innej sprawy: „DSR-2026-014”, a pytasz o „DSR-2026-015”',
      ],
      ['wydanie', ['--release', 'v1.2'], 'innego wydania: „v1.1”, a pytasz o „v1.2”'],
      ['raport', ['--release', 'v1.1'], 'nie podaje wydania'],
      ['wydanie', ['--case', 'DSR-2026-014'], 'nie podaje sprawy'],
    ] as const) {
      const r = await verify(folder, ...flags);
      expect(r.code, sentence).toBe(16);
      expect(r.out, sentence).toContain(sentence);
      // Nobody may read "Podpis prawidłowy" first and stop there.
      expect(r.out.startsWith('To nie ten raport'), sentence).toBe(true);
    }
  });

  it('asks the same of a report without a signature check', async () => {
    const r = await run('report', 'verify', 'obcy', '--client', 'Sklep Wisła');
    expect(r.code).toBe(16);
    expect(r.out).toContain('innego klienta');
  });

  it('a file that nobody can vouch for names nobody', async () => {
    cpSync(join(dir, 'raport'), join(dir, 'zmieniony'), { recursive: true });
    writeFileSync(
      join(dir, 'zmieniony', 'raport-dla-klienta.json'),
      JSON.stringify({ kind: 'client', client: 'Podmieniony' }),
    );
    const r = await verify('zmieniony', '--client', 'Podmieniony');
    expect(r.code).toBe(10);
    expect(r.out).not.toContain('Podmieniony');
  });

  it('says that a signature is there and was not checked', async () => {
    const { code, out } = await run('report', 'verify', 'raport');
    expect(code).toBe(0);
    const unchecked = out.indexOf('Ten folder ma podpis, ale go NIE sprawdzono');
    expect(unchecked).toBe(0);
    expect(out.indexOf('Pliki zgodne z manifestem')).toBeGreaterThan(unchecked);
    expect(out).toContain('--fingerprint');
    expect(out).toContain('klient: Sklep Wisła');
  });

  it('another sum means another report or a changed one, also beside a signature', async () => {
    const { out } = await run('report', 'verify', 'obcy');
    const sum = /SHA-256: ([0-9a-f]{64})/.exec(out)?.[1] ?? '';
    const other = await run('report', 'verify', 'raport', '--manifest-sha256', sum);
    expect(other.code).toBe(1);
    expect(other.out).toContain('to inny raport albo zmieniony');
    const signed = await verify('raport', '--manifest-sha256', sum);
    expect(signed.code).toBe(1);
    expect(signed.out).toContain('to inny raport albo zmieniony');
    expect((await verify('obcy', '--manifest-sha256', sum)).code).toBe(0);
  });
});
