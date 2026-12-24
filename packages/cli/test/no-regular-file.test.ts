/**
 * A file of a project that is a pipe or a device would be waited for without end when it is opened. Windows
 * has no such files in a folder, so here the file system is told to call chosen files pipes: whatever looks
 * before it opens one refuses it, and whatever opens one without looking is written down. The same holds
 * with real pipes on Linux (hostile-project.test.ts), where an open would hang the whole test.
 */
import { execFileSync } from 'node:child_process';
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
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { main, type Io } from '../src/index.js';

const state = vi.hoisted(() => ({ pipes: new Set<string>(), opened: [] as string[] }));

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  const key = (p: unknown): string | undefined => {
    if (typeof p === 'string') return resolve(p).toLowerCase();
    if (p instanceof URL) return resolve(fileURLToPath(p)).toLowerCase();
    return undefined;
  };
  const isPipe = (p: unknown): boolean => {
    const k = key(p);
    return k !== undefined && state.pipes.has(k);
  };
  const asPipe = <T extends object>(found: T): T =>
    Object.assign(Object.create(Object.getPrototypeOf(found) as object) as T, found, {
      isFile: () => false,
      isFIFO: () => true,
      isDirectory: () => false,
      isSymbolicLink: () => false,
      size: 0,
    });
  const opens =
    <A extends unknown[], R>(fn: (p: unknown, ...rest: A) => R) =>
    (p: unknown, ...rest: A): R => {
      if (isPipe(p)) {
        state.opened.push(String(p));
        throw Object.assign(new Error(`opened a pipe: ${String(p)}`), { code: 'EAGAIN' });
      }
      return fn(p, ...rest);
    };
  const looks =
    <A extends unknown[], R>(fn: (p: unknown, ...rest: A) => R) =>
    (p: unknown, ...rest: A): R => {
      const found = fn(p, ...rest);
      return found && typeof found === 'object' && isPipe(p) ? asPipe(found) : found;
    };
  const fake = {
    ...real,
    statSync: looks(real.statSync as (p: unknown, ...rest: unknown[]) => unknown),
    lstatSync: looks(real.lstatSync as (p: unknown, ...rest: unknown[]) => unknown),
    readFileSync: opens(real.readFileSync as (p: unknown, ...rest: unknown[]) => unknown),
    openSync: opens(real.openSync as (p: unknown, ...rest: unknown[]) => unknown),
    createReadStream: opens(real.createReadStream as (p: unknown, ...rest: unknown[]) => unknown),
    readdirSync: (p: unknown, options?: { withFileTypes?: boolean }) => {
      const listed = (real.readdirSync as (p: unknown, o?: unknown) => unknown[])(p, options);
      if (options?.withFileTypes !== true) return listed;
      return (listed as { name: string }[]).map((d) =>
        isPipe(join(String(p), d.name)) ? asPipe(d) : d,
      );
    },
  };
  return { ...fake, default: fake };
});

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));
afterEach(() => {
  state.pipes.clear();
  state.opened.length = 0;
});

const git = (dir: string, ...args: string[]): void => {
  execFileSync(
    'git',
    ['-C', dir, '-c', 'user.name=x', '-c', 'user.email=x@example.test', ...args],
    {
      stdio: 'pipe',
    },
  );
};
async function run(argv: string[], cwd: string) {
  let out = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (out += t), cwd, env: {} };
  return { code: await main(argv, io), out };
}

/** A repository with a schema, code, every file of Stonekeep that pr and wydanie read, and a change. */
async function project(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-rury-'));
  temps.push(dir);
  const files: Record<string, string> = {
    'db/1.sql': 'CREATE TABLE klienci (id int PRIMARY KEY, email text);\n',
    'src/wysylka.ts':
      'export const wyslij = (email: string) => fetch(`https://x.example/${email}`);\n',
    'stonekeep.policy.yaml': 'version: 1\nfields: {}\n',
    'stonekeep.change-policy.yaml': 'version: 1\nrules: []\n',
    'stonekeep.config.json': '{}\n',
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  await run(['scan'], dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'a');
  writeFileSync(join(dir, 'db/2.sql'), 'ALTER TABLE klienci ADD COLUMN telefon text;\n');
  writeFileSync(join(dir, 'src/wysylka.ts'), `${files['src/wysylka.ts'] ?? ''}// zmiana\n`);
  // every file of Stonekeep is part of the change too, as when a pipe takes the place of one
  await run(['scan'], dir);
  for (const name of ['stonekeep.change-policy.yaml', 'stonekeep.policy.yaml'])
    writeFileSync(join(dir, name), `${files[name] ?? ''}# zmiana\n`);
  writeFileSync(join(dir, 'stonekeep.config.json'), '{ }\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'b');
  return dir;
}

describe('a file of the project that is a pipe is looked at, never opened', () => {
  it.each([
    'stonekeep-datamap.json',
    'stonekeep.change-policy.yaml',
    'stonekeep.policy.yaml',
    'stonekeep.config.json',
    'db/2.sql',
    'src/wysylka.ts',
  ])('%s, in pr and wydanie', async (name) => {
    const dir = await project();
    state.pipes.add(resolve(dir, name).toLowerCase());
    const out = folder();
    for (const argv of [
      ['pr', '--base', 'HEAD~1'],
      ['wydanie', '--base', 'HEAD~1', '--client', 'K', '-o', join(out, 'r')],
    ]) {
      const r = await run(argv, dir);
      expect(state.opened, `${argv[0]}: ${r.out.slice(0, 300)}`).toEqual([]);
      expect(r.out).not.toMatch(/\n\s+at /);
      // in the words of the Polish result, and a source file is no schema file
      expect(r.out).not.toMatch(/not a (?:regular )?file/);
      expect(r.out).not.toContain('Nie odczytano pliku schematu: src/');
    }
  });

  it('an entity, a JSON Schema and an OpenAPI file as pipes: the scan is not whole, the map keeps them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stonekeep-rury-typeorm-'));
    temps.push(dir);
    cpSync(fileURLToPath(new URL('../../../fixtures/typeorm-openapi/', import.meta.url)), dir, {
      recursive: true,
    });
    // a schema that is read, so that the scan has a result at all
    mkdirSync(join(dir, 'db'));
    writeFileSync(
      join(dir, 'db/klienci.sql'),
      'CREATE TABLE klienci (id int PRIMARY KEY, email text);\n',
    );
    expect((await run(['scan'], dir)).code).toBe(0);
    const mapFile = join(dir, 'stonekeep-datamap.json');
    const filesOf = (): string[] =>
      [
        ...new Set(
          (
            JSON.parse(readFileSync(mapFile, 'utf8')) as {
              fields: { location: { file: string } }[];
            }
          ).fields.map((f) => f.location.file),
        ),
      ].sort();
    const before = filesOf();
    const sources = ['src/entities/Customer.entity.ts', 'schemas/lead.schema.json', 'openapi.yaml'];
    for (const name of sources) expect(before).toContain(name);
    for (const name of sources) state.pipes.add(resolve(dir, name).toLowerCase());
    const r = await run(['scan', '--json'], dir);
    expect(state.opened).toEqual([]);
    expect(r.code, r.out.slice(0, 400)).toBe(4);
    const said = JSON.parse(r.out) as { complete: boolean; incomplete: string[] };
    expect(said.complete).toBe(false);
    for (const name of sources) expect(said.incomplete.join('\n')).toContain(name);
    state.pipes.clear();
    expect(filesOf()).toEqual(before);
  });

  it('a changed source that is a pipe is said as such in pr and in the report of wydanie', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stonekeep-rury-kod-'));
    temps.push(dir);
    const put = (name: string, text: string): void => {
      mkdirSync(join(dir, name, '..'), { recursive: true });
      writeFileSync(join(dir, name), text);
    };
    put('db/1.sql', 'CREATE TABLE users (id int, email text, telefon text);\n');
    put('src/user.ts', 'export interface User { email: string; telefon: string }\n');
    put('src/kurs.ts', "export const kurs = () => fetch('https://kursy.example.invalid/eur');\n");
    put(
      'stonekeep.config.json',
      JSON.stringify({
        flows: {
          models: { User: 'users' },
          modelModules: { User: ['src/user.ts'] },
          http: {
            client: 'axios',
            targets: { KURIER_URL: { name: 'kurier', kind: 'external_service' } },
          },
        },
      }),
    );
    await run(['scan'], dir);
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'a');
    put('src/kurs.ts', "export const kurs = () => fetch('https://kursy.example.invalid/usd');\n");
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'b');
    state.pipes.add(resolve(dir, 'src/kurs.ts').toLowerCase());
    const json = await run(['pr', '--base', 'HEAD~1', '--format', 'json'], dir);
    const review = JSON.parse(json.out) as { unread: { file: string; reason: string }[] };
    expect(review.unread).toContainEqual(
      expect.objectContaining({ file: 'src/kurs.ts', reason: 'not-regular' }),
    );
    const text = await run(['pr', '--base', 'HEAD~1'], dir);
    expect(text.out).toContain('to nie jest zwykły plik (potok albo urządzenie)');
    expect(text.out).not.toContain('to nie jest plik tekstowy');
    const out = folder();
    await run(['wydanie', '--base', 'HEAD~1', '--client', 'K', '-o', join(out, 'r')], dir);
    const report = (readdirSync(out, { recursive: true }) as string[])
      .filter((name) => /\.(?:html|md|json)$/.test(name))
      .map((name) => readFileSync(join(out, name), 'utf8'))
      .join('\n');
    expect(report.length).toBeGreaterThan(0);
    expect(report).toContain('nie są zwykłymi plikami');
    expect(report).not.toContain('nie są tekstem');
    expect(state.opened).toEqual([]);
  });

  it('a schema file that is a pipe makes the scan incomplete, and is named', async () => {
    const dir = await project();
    state.pipes.add(resolve(dir, 'db/2.sql').toLowerCase());
    const r = await run(['scan', '--dry-run', '--json'], dir);
    expect(state.opened).toEqual([]);
    expect(r.code).toBe(4);
    const said = JSON.parse(r.out) as { complete: boolean; incomplete: string[] };
    expect(said.complete).toBe(false);
    expect(said.incomplete.join('\n')).toContain('db/2.sql');
  });
});

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-rury-wynik-'));
  temps.push(dir);
  return dir;
}
