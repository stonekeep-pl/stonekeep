// The first decision with a type makes a map that 0.9.0 cannot read. Nobody may learn that from an error
// message of an old program, and the way back has to exist.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { main } from '../src/index.js';

let dir: string;
const MAP = 'stonekeep-datamap.json';
const COPY = 'stonekeep-mapa-kopia.json';
const read = (f: string) => readFileSync(join(dir, f), 'utf8');
const write = (f: string, text: string) => writeFileSync(join(dir, f), text);
const version = () => (JSON.parse(read(MAP)) as { version: number }).version;
async function run(...args: string[]) {
  let [out, err] = ['', ''];
  const io = {
    stdout: (t: string) => (out += t),
    stderr: (t: string) => (err += t),
    env: {},
    cwd: dir,
  };
  return { code: await main(args, io), out, err, all: () => out + err };
}
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-map-version-'));
  write(
    'a.sql',
    'CREATE TABLE klienci (id int, email text); CREATE TABLE wpisy_qx (id int, miara_qz int);\n',
  );
  await run('scan');
  expect(version()).toBe(1);
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
const decide = () =>
  write(
    'stonekeep.config.json',
    JSON.stringify({ overrides: { 'wpisy_qx.miara_qz': { ignore: true } } }),
  );

it('scan says it once, keeps a copy, and migracja --undo puts the old map back', async () => {
  const before = read(MAP);
  decide();
  const first = await run('scan', '--lang', 'pl');
  expect(version()).toBe(2);
  expect(first.all()).toContain('Stonekeep 0.9.0 nie przeczyta już tej mapy');
  expect(first.all()).toContain('stonekeep migracja --undo');
  const again = await run('scan', '--lang', 'pl');
  expect(again.all()).not.toContain('0.9.0 nie przeczyta');
  expect((await run('migracja', '--undo')).code).toBe(0);
  expect(read(MAP)).toBe(before);
  expect(existsSync(join(dir, COPY))).toBe(false);
});

it('check notices a map that an older program wrote back, and scan repairs it', async () => {
  const old = read(MAP);
  decide();
  await run('scan');
  // what `scan` of 0.9.0 does: version 1, without the types
  write(MAP, old);
  for (const command of ['check', 'scan']) {
    const r = await run(command, '--lang', 'pl');
    expect(r.all(), command).toContain('Mapę zapisała starsza wersja Stonekeep');
  }
  expect(version()).toBe(2);
  expect((await run('check', '--lang', 'pl')).all()).not.toContain('starsza wersja');
});

it('does not touch a copy that a migration has made, and --dry-run and --json stay clean', async () => {
  decide();
  const dry = await run('scan', '--dry-run');
  expect([existsSync(join(dir, COPY)), dry.all().includes('0.9.0 nie')]).toEqual([false, false]);
  write(COPY, '{"own":1}');
  const r = await run('scan', '--json');
  expect(() => JSON.parse(r.out) as object).not.toThrow();
  expect(read(COPY)).toBe('{"own":1}');
});
