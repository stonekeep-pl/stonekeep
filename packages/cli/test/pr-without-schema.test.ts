/** A service or a front end with no schema of its own: `scan` has nothing to make a map from, `pr` judges its code. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ChangeReview } from '@stonekeep/core';
import { main } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 3 })));

type Files = Record<string, string | null>;
function project(before: Files, now: Files) {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-kod-'));
  temps.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=A', '-c', 'user.email=a@example.com', ...args], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const commit = (files: Files): void => {
    for (const [file, text] of Object.entries(files)) {
      if (text === null) rmSync(join(dir, file));
      else {
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(join(dir, file), text);
      }
    }
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'x');
  };
  git('init', '-q', '-b', 'main');
  commit({ 'package.json': '{"name":"usluga"}\n', ...before });
  git('checkout', '-q', '-b', 'zmiana');
  if (Object.keys(now).length > 0) commit(now);
  const run = async (...args: string[]) => {
    let [out, err] = ['', ''];
    const code = await main(args, {
      cwd: dir,
      env: {},
      stdout: (s) => void (out += s),
      stderr: (s) => void (err += s),
    });
    return { code, out, err };
  };
  const review = async () => {
    const r = await run('pr', '--base', 'main', '--format', 'json');
    return { ...r, json: JSON.parse(r.out) as ChangeReview };
  };
  return { dir, run, review };
}

const SEND = `import axios from 'axios';
export async function wyslij(klient: { pesel: string; miasto: string }) {
  await axios.post('https://api.kredyt-partner.pl/v1', { pesel: klient.pesel });
}
`;
const SCHEMA = 'CREATE TABLE klienci (id int primary key, email text, pesel text);\n';

describe('pr in a project without a schema', () => {
  it('names the field and the recipient, says that it saw only code, and writes no map', async () => {
    const p = project({}, { 'src/wyslij.ts': SEND });
    const text = await p.run('pr', '--base', 'main');
    expect(text.err).not.toMatch(/Nie ma mapy danych/);
    expect(text.out).toContain('pesel');
    expect(text.out).toContain('api.kredyt-partner.pl');
    // grave data to a new outside firm stop here as in a project with a schema
    expect(text.code).toBe(1);
    expect(text.out).toContain('Zmiana zatrzymana');
    expect(text.out).toContain('W projekcie nie ma pliku schematu');
    const { json } = await p.review();
    expect(json.complete).toBe(true);
    expect(existsSync(join(p.dir, 'stonekeep-datamap.json'))).toBe(false);
  });

  it('a change that sends nothing passes with 0 and still says what was not seen', async () => {
    const p = project({ 'src/wyslij.ts': SEND }, { 'src/b.ts': 'export const suma = 1 + 2;\n' });
    const r = await p.run('pr', '--base', 'main');
    expect(r.code).toBe(0);
    expect(r.out).toContain('W projekcie nie ma pliku schematu');
  });

  it('a schema that the settings leave out is named, not said to be missing', async () => {
    const p = project(
      { 'db/001.sql': SCHEMA, 'stonekeep.config.json': '{"exclude":["db/**"],"flows":{}}\n' },
      { 'src/wyslij.ts': SEND },
    );
    const r = await p.run('pr', '--base', 'main');
    expect(r.out).toContain('db/001.sql');
    expect(r.out).toContain('„exclude”');
    expect(r.out).not.toContain('W projekcie nie ma pliku schematu');
    expect(r.out).toContain('api.kredyt-partner.pl');
  });

  it('PHP as well', async () => {
    const p = project(
      {},
      {
        'src/w.php':
          "<?php\nfunction wyslij(array $klient): void {\n  $ch = curl_init('https://api.kredyt-partner.pl/v1');\n  curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode(['pesel' => $klient['pesel']]));\n  curl_exec($ch);\n}\n",
      },
    );
    const r = await p.run('pr', '--base', 'main');
    expect(r.out).toContain('api.kredyt-partner.pl');
    expect(r.out).toContain('pesel');
  });
});

describe('the same code beside a schema', () => {
  const withMap = async (code: string) => {
    const p = project({ 'db/schema.sql': SCHEMA, 'stonekeep.config.json': '{"flows":{}}\n' }, {});
    expect((await p.run('scan')).code).toBe(0);
    const git = (...a: string[]) =>
      execFileSync('git', ['-c', 'user.name=A', '-c', 'user.email=a@example.com', ...a], {
        cwd: p.dir,
        stdio: 'pipe',
      });
    git('add', '-A');
    git('commit', '-qm', 'mapa');
    git('branch', '-f', 'main', 'HEAD');
    mkdirSync(join(p.dir, 'src'));
    writeFileSync(join(p.dir, 'src/wyslij.ts'), code);
    git('add', '-A');
    git('commit', '-qm', 'kod');
    return p.run('pr', '--base', 'main');
  };
  it('is not judged more mildly: a PESEL to a new firm stops', async () => {
    const r = await withMap(SEND);
    expect(r.code).toBe(1);
    expect(r.out).toContain('klienci.pesel');
    expect(r.out).toContain('Zmiana zatrzymana');
  });
  it('an e-mail of a guessed table still only asks', async () => {
    const r = await withMap(SEND.replaceAll('pesel', 'email'));
    expect(r.code).toBe(0);
    expect(r.out).toContain('prawdopodobnie to pole');
  });
});

describe('where a map has to be made first, pr still refuses', () => {
  it('there is a schema and nobody scanned it', async () => {
    const r = await project({ 'db/schema.sql': SCHEMA }, { 'src/wyslij.ts': SEND }).run(
      'pr',
      '--base',
      'main',
    );
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/Nie ma mapy danych[^]*scan/);
  });

  it('a map was named and is not there', async () => {
    const r = await project({}, { 'src/wyslij.ts': SEND }).run(
      'pr',
      '--base',
      'main',
      '-d',
      'mapa.json',
    );
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/Nie ma mapy danych/);
  });

  it('the change took the schema away: no green result', async () => {
    const p = project(
      { 'db/schema.sql': SCHEMA },
      { 'db/schema.sql': null, 'src/b.ts': 'export const a = 1;\n' },
    );
    const r = await p.run('pr', '--base', 'main');
    expect(r.code).not.toBe(0);
    expect(r.out + r.err).toMatch(/Nie odczytano żadnego schematu|Nie ma mapy danych/);
  });

  it('the change took the schema and its map away: no green result', async () => {
    const p = project({ 'db/schema.sql': SCHEMA }, {});
    expect((await p.run('scan')).code).toBe(0);
    const git = (...a: string[]) =>
      execFileSync('git', ['-c', 'user.name=A', '-c', 'user.email=a@example.com', ...a], {
        cwd: p.dir,
        stdio: 'pipe',
      });
    git('add', '-A');
    git('commit', '-qm', 'mapa');
    git('branch', '-f', 'main', 'HEAD');
    git('rm', '-q', 'db/schema.sql', 'stonekeep-datamap.json');
    git('commit', '-qm', 'bez');
    const r = await p.run('pr', '--base', 'main');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/Nie ma mapy danych/);
  });
});
