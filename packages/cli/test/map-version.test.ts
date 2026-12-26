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

// A project that `init` of this program made has no map that 0.9.0 ever read: nothing to copy, nothing to say.
it('a project made by init gets version 2 without a copy and without a word about an older version', async () => {
  rmSync(join(dir, MAP));
  expect((await run('init', '--ci', 'none')).code).toBe(0);
  expect(version()).toBe(1);
  write(
    'stonekeep.config.json',
    JSON.stringify({ overrides: { 'wpisy_qx.miara_qz': { ignore: true, note: 'powód: miara' } } }),
  );
  const first = await run('scan', '--lang', 'pl');
  expect(version()).toBe(2);
  expect(existsSync(join(dir, COPY))).toBe(false);
  expect(first.all()).not.toMatch(/0\.9\.0|wersję 2|starsza wersja|mapa-kopia/);
  // the decision is taken back: version 1 again, and still nobody speaks of an older program
  write('stonekeep.config.json', JSON.stringify({ overrides: {} }));
  for (const command of ['scan', 'check', 'scan']) {
    const r = await run(command, '--lang', 'pl');
    expect(r.all(), command).not.toMatch(/0\.9\.0|starsza wersja|mapa-kopia/);
  }
  expect(existsSync(join(dir, COPY))).toBe(false);
});

it('a map that was there before init is still treated as one that 0.9.0 may read', async () => {
  // the map of beforeEach was written by a scan, so init leaves it out of its list
  expect((await run('init', '--ci', 'none')).code).toBe(0);
  const before = read(MAP);
  decide();
  const first = await run('scan', '--lang', 'pl');
  expect(first.all()).toContain('Stonekeep 0.9.0 nie przeczyta już tej mapy');
  expect(first.out).toContain(`git add ${COPY}`);
  expect(existsSync(join(dir, COPY))).toBe(true);
  expect((await run('migracja', '--undo')).code).toBe(0);
  expect(read(MAP)).toBe(before);
});

it('this program taking its own decision back is not called the work of an older one', async () => {
  decide();
  await run('scan');
  expect(existsSync(join(dir, COPY))).toBe(true);
  write('stonekeep.config.json', JSON.stringify({ overrides: {} }));
  const back = await run('scan', '--lang', 'pl');
  expect(back.all()).not.toContain('starsza wersja');
  // the copy is there, so the map stays of the version it has
  expect(version()).toBe(2);
  expect((await run('check', '--lang', 'pl')).all()).not.toContain('starsza wersja');
  // an older program that writes version 1 over it is still noticed
  const map = JSON.parse(read(MAP)) as { version: number };
  write(MAP, JSON.stringify({ ...map, version: 1 }));
  expect((await run('check', '--lang', 'pl')).all()).toContain('Mapę zapisała starsza wersja');
});

it('init --force over a map of 0.9.0 does not make it a map created here: the copy and the way back stay', async () => {
  // a map as 0.9.0 wrote it: version 1, and a field that the schema of today no longer has
  const old = JSON.parse(read(MAP)) as { fields: Record<string, unknown>[] };
  const [first] = old.fields;
  write(
    MAP,
    `${JSON.stringify({ ...old, fields: [...old.fields, { ...first, id: 'klienci.stary', field: 'stary' }] }, null, 2)}\n`,
  );
  expect((await run('init', '--ci', 'none', '--force')).code).toBe(0);
  expect(version()).toBe(1);
  const listed = JSON.parse(read('stonekeep-files.json')) as { files: { path: string }[] };
  expect(listed.files.map((f) => f.path)).not.toContain(MAP);
  const before = read(MAP);
  // init wrote settings of its own: the decision goes into them
  const settings = JSON.parse(read('stonekeep.config.json')) as Record<string, unknown>;
  write(
    'stonekeep.config.json',
    JSON.stringify({ ...settings, overrides: { 'wpisy_qx.miara_qz': { ignore: true } } }),
  );
  const first2 = await run('scan', '--lang', 'pl');
  expect(version()).toBe(2);
  expect(first2.all()).toContain('Stonekeep 0.9.0 nie przeczyta już tej mapy');
  expect(first2.out).toContain(`git add ${COPY}`);
  expect(existsSync(join(dir, COPY))).toBe(true);
  expect((await run('migracja', '--undo')).code).toBe(0);
  expect(read(MAP)).toBe(before);
  expect(existsSync(join(dir, COPY))).toBe(false);
});
