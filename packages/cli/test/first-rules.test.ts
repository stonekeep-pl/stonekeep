// The first set of rules of a project is no change of rules: the version before had none to weaken.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import type { ReleaseReport } from '@stonekeep/connectors';
import { main } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 3 })));

it('overrides written with the first map are not asked about; a later one is', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-first-rules-'));
  temps.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
      cwd: dir,
      stdio: 'pipe',
    });
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  const run = async (...args: string[]) => {
    let out = '';
    const io = { stdout: (t: string) => (out += t), stderr: (t: string) => (out += t) };
    const code = await main(args, { ...io, env: {}, cwd: dir });
    return { code, out };
  };
  const commit = (message: string) => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  const released = async (base: string, folder: string) => {
    const r = await run('wydanie', '--base', base, '--client', 'Sklep', '-o', folder);
    try {
      const text = readFileSync(join(dir, folder, 'raport-wydania.json'), 'utf8');
      return (JSON.parse(text) as ReleaseReport).entries.map((e) => e.what);
    } catch {
      throw new Error(r.out);
    }
  };
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  write(
    'migrations/1.sql',
    'CREATE TABLE zamowienia (id serial PRIMARY KEY, email text NOT NULL, status text, numer text);\n',
  );
  commit('sklep');
  git('tag', 'v1');

  const first = { overrides: { 'zamowienia.status': { ignore: true, note: 'powód: z listy' } } };
  write('stonekeep.config.json', JSON.stringify(first));
  expect((await run('scan')).code).toBe(0);
  commit('Stonekeep');
  const pr = await run('pr', '--base', 'v1');
  expect(pr.out).not.toContain('Zmieniono zasady kontroli');
  expect(await released('v1', 'raport')).not.toContain('Zmieniono zasady kontroli');
  git('tag', 'v2');

  const second = { overrides: { ...first.overrides, 'zamowienia.email': { ignore: true } } };
  write('stonekeep.config.json', JSON.stringify(second));
  expect((await run('scan')).code).toBe(0);
  commit('ciszej');
  const later = await run('pr', '--base', 'v2');
  // the setting is named in words since the report of a change says where it stands
  expect(later.out).toContain(
    'Zmieniono zasady kontroli: „ustawienie overrides.zamowienia.email w stonekeep.config.json”',
  );
  expect(await released('v2', 'raport-2')).toContain('Zmieniono zasady kontroli');
}, 240_000);
