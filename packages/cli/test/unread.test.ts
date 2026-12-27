/**
 * Green must not look like "checked": every file that a change touched and nobody read is named with
 * the reason, and so is a call to the network that the settings do not describe.
 */
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES, type ChangeReview } from '@stonekeep/core';
import type { ReleaseReport } from '@stonekeep/connectors';
import { main, type Io } from '../src/index.js';

let dir: string;
let template: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
    cwd: dir,
    stdio: 'pipe',
  }).toString();
const write = (file: string, text: string | Buffer) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};
const commit = (message: string) => {
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', message);
};
async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  return { code: await main(argv, io), out, err };
}
const pr = async (...more: string[]) => {
  const r = await run('pr', '--base', 'main', '--format', 'json', ...more);
  return { ...r, review: (r.out === '' ? undefined : JSON.parse(r.out)) as ChangeReview };
};
const files = (r: ChangeReview) => r.unread.map((u) => `${u.reason} ${u.file}`);
const brief = (r: ChangeReview) =>
  r.items.map((i) => `${i.decision} ${i.kind} ${i.fieldId}${i.recipient ? ` ${i.recipient}` : ''}`);

const CONFIG = {
  exclude: ['stare/**'],
  flows: {
    models: { User: 'users' },
    modelModules: { User: ['src/user.ts'] },
    http: {
      client: 'axios',
      targets: { KURIER_URL: { name: 'kurier', kind: 'external_service' } },
    },
  },
};
const RULES = (more = '', revision = '1') =>
  `version: 1\nrevision: '${revision}'\nproject: sklep\n${more}`;
const OLD_FETCH =
  "export async function kurs(): Promise<unknown> {\n  const r = await fetch('https://kursy.example.invalid/eur');\n  return r.json();\n}\n";

beforeAll(async () => {
  template = mkdtempSync(join(tmpdir(), 'stonekeep-unread-'));
  dir = template;
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  write('db/1.sql', 'CREATE TABLE users (id int, email text, telefon text);\n');
  write('src/user.ts', 'export interface User { email: string; telefon: string }\n');
  write('src/kurs.ts', OLD_FETCH);
  write('panel/stary.pl', '<?php echo 1;\n');
  write('stonekeep.config.json', JSON.stringify(CONFIG));
  write('stonekeep.change-policy.yaml', RULES());
  await run('scan');
  commit('A');
  git('switch', '-q', '-c', 'zmiana');
});
afterAll(() => rmSync(template, { recursive: true, force: true, maxRetries: 3 }));
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-unread-'));
  cpSync(template, dir, { recursive: true });
});
afterEach(async () => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  // git runs synchronously here: without a pause the test runner waits for a sign of life in vain
  await new Promise((done) => setTimeout(done, 20));
});

describe('a changed file that nobody read', () => {
  it('is named with the reason', async () => {
    write('web/sms.rb', 'fetch(u, { body: user.telefon });\n');
    write('panel/stary.pl', '<?php error_log($user->telefon);\n');
    // Go: Python stood here until it was read
    write('skrypty/a.go', 'package main\n');
    write('skrypty/wyslij', '#!/bin/sh\ncurl -d "$T" "$U"\n');
    write('dane/x.dziwne', 'abc\n');
    write('dane/y.zip', Buffer.from([0x50, 0x4b, 0, 0]));
    write('stare/z.ts', 'export const a = 1;\n');
    write('dist/b.ts', 'export const b = 1;\n');
    write('src/urwany.ts', 'export const x = {\n');
    write('src/duzy.ts', `// ${'x'.repeat(MAX_FILE_BYTES)}\n`);
    write('web/strona.html', '<form action="https://f.example.invalid"></form>\n');
    commit('B');
    const { code, review } = await pr();
    // two of them were meant to be read, so nobody can say that the change is fine
    expect(code).toBe(1);
    expect(review.gaps.map((g) => g.split(':')[1])).toEqual([
      expect.stringMatching(/^ src\/duzy\.ts\. Powód$/),
      expect.stringMatching(/^ src\/urwany\.ts\. Powód$/),
    ]);
    expect(files(review)).toEqual([
      'unknown-type dane/x.dziwne',
      'unknown-type dane/y.zip',
      'language panel/stary.pl',
      'language skrypty/a.go',
      'language skrypty/wyslij',
      'size src/duzy.ts',
      'syntax src/urwany.ts',
      'excluded stare/z.ts',
      'language web/sms.rb',
      'language web/strona.html',
    ]);
    expect(brief(review)).toContain('show unread-file file:web/sms.rb');
  });

  it('is there before the commit too, and not after the file is gone', async () => {
    write('web/sms.rb', 'x();\n');
    expect(files((await pr()).review)).toEqual(['language web/sms.rb']);
    commit('B');
    rmSync(join(dir, 'web/sms.rb'));
    rmSync(join(dir, 'panel/stary.pl'));
    commit('C');
    expect(files((await pr()).review)).toEqual([]);
  });

  it('is not one that cannot carry data away, or that only moved', async () => {
    for (const f of [
      'README.md',
      'docs/a.adoc',
      'web/a.css',
      'web/a.svg',
      'yarn.lock',
      'a.json',
      '.gitignore',
      'LICENSE',
      'web/pomoc.html',
    ])
      write(f, '<p>tekst</p>\n');
    write('src/a.d.ts', 'export declare const a: string;\n');
    mkdirSync(join(dir, 'nowy'));
    git('mv', 'panel/stary.pl', 'nowy/stary.pl');
    commit('B');
    const { review, out } = await pr();
    expect(files(review)).toEqual([]);
    expect(out).not.toContain('nie został');
    expect((await run('pr', '--base', 'main')).out).toContain('Bez zmian w danych osobowych');
  });

  it('a file moved to a place that is not read was read before, so it is named', async () => {
    mkdirSync(join(dir, 'stare'));
    git('mv', 'src/kurs.ts', 'stare/kurs.ts');
    commit('B');
    expect(files((await pr()).review)).toEqual(['renamed stare/kurs.ts']);
  });

  it('TypeScript counts as unread in a project that does not check its code', async () => {
    git('switch', '-q', 'main');
    write('stonekeep.config.json', '{}');
    commit('bez flows');
    git('switch', '-q', '-c', 'druga');
    write('src/a.ts', 'export const a = 1;\n');
    commit('B');
    expect(files((await pr()).review)).toEqual(['settings src/a.ts']);
  });

  it('files of another project are counted and not named', async () => {
    git('switch', '-q', 'main');
    mkdirSync(join(dir, 'apps/sklep'), { recursive: true });
    for (const f of [
      'db',
      'src',
      'panel',
      'stonekeep.config.json',
      'stonekeep-datamap.json',
      'stonekeep.change-policy.yaml',
    ])
      git('mv', f, `apps/sklep/${f}`);
    commit('przeniesiony');
    git('switch', '-q', '-c', 'druga');
    write('apps/inny-klient/tajne.rb', 'x();\n');
    write('apps/sklep/web/a.rb', 'x();\n');
    commit('B');
    const r = await run('pr', 'apps/sklep', '--base', 'main', '--format', 'json');
    expect(files(JSON.parse(r.out) as ChangeReview)).toEqual(['language web/a.rb']);
    expect(r.out).toContain('Poza katalogiem projektu zmieniono plików z kodem: 1');
    expect(r.out).not.toContain('inny-klient');
    const sarif = await run('pr', 'apps/sklep', '--base', 'main', '--format', 'sarif');
    expect(sarif.out).toContain('apps/sklep/web/a.rb');
  });
});

describe('a changed file that was meant to be read and was not', () => {
  const accepted = (more: string) => {
    git('switch', '-q', 'main');
    write('stonekeep.change-policy.yaml', RULES(more, '2'));
    commit('zasady');
    git('switch', '-q', 'zmiana');
    git('merge', '-q', '--no-edit', 'main');
  };
  const LEAK =
    "import type { User } from './user';\nexport const f = (u: User) => console.log(u.telefon);\n";
  it('stops the change, with the reason and what to do', async () => {
    for (const [text, reason, todo] of [
      [`${LEAK}// ${'x'.repeat(MAX_FILE_BYTES)}\n`, 'plik jest za duży', 'Podziel'],
      [`${LEAK}export const x = {\n`, 'błąd składni', 'Popraw'],
      [
        `${LEAK}export const x = ${'['.repeat(8000)}${']'.repeat(8000)};\n`,
        'nie udało się dokończyć',
        'podziel',
      ],
    ] as const) {
      write('src/a.ts', text);
      const { code, review } = await pr();
      expect([code, review.ok], reason).toEqual([1, false]);
      expect(review.gaps).toHaveLength(1);
      expect(review.gaps[0]).toContain('Nie odczytano zmienionego pliku: src/a.ts');
      expect(review.gaps[0]).toContain(reason);
      expect(review.gaps[0]).toContain(todo);
      const release = await run(
        'wydanie',
        '--base',
        'main',
        '--client',
        'S',
        '-o',
        `r${reason.length}`,
      );
      expect(release.code).toBe(1);
      expect(release.out).toContain('brakuje: Nie odczytano zmienionego pliku');
    }
  });

  it('a link to code outside the project stops it, a link to a file that is read does not', async () => {
    const link = (file: string, to: string) => {
      rmSync(join(dir, file), { force: true });
      try {
        symlinkSync(to, join(dir, file));
        git('add', file);
      } catch {
        // Windows without the right to make links: git keeps them as a file with the path in it
        git('config', 'core.symlinks', 'false');
        write(file, to);
        const blob = git('hash-object', '-w', file).trim();
        git('update-index', '--add', '--cacheinfo', `120000,${blob},${file}`);
      }
    };
    link('src/wspolne.ts', '../../inny-projekt/wyslij.ts');
    const out = await pr();
    expect(files(out.review)).toEqual(['link src/wspolne.ts']);
    expect(out.review.gaps.join()).toContain('kodu spoza projektu');
    expect(out.code).toBe(1);
    link('src/wspolne.ts', 'kurs.ts');
    const inside = await pr();
    expect([inside.code, inside.review.gaps]).toEqual([0, []]);
  });

  it('an exception settles one named file until its date', async () => {
    const exception = (until: string) =>
      `exceptions:\n  - { rule: unread-file, file: src/a.ts, owner: zespół, reason: przejrzany ręcznie, expiresOn: ${until} }\n`;
    write('src/a.ts', 'export const x = {\n');
    commit('B');
    accepted(exception('2099-12-31'));
    const r = await pr();
    expect([r.code, r.review.gaps]).toEqual([0, []]);
    // it is still not read, and the result says so
    expect((await run('pr', '--base', 'main')).out).toContain('1 zmieniony plik nie został');
    write('src/b.ts', 'export const x = {\n');
    expect((await pr()).review.gaps.join()).toMatch(/pliku: src\/b\.ts/);
    rmSync(join(dir, 'src/b.ts'));
    accepted(exception('2020-01-01'));
    expect((await pr()).code).toBe(1);
  });

  it('many of them are one gap with one count, the same in every form', async () => {
    for (let i = 10; i < 22; i++) write(`src/n/${i}.ts`, 'export const x = {\n');
    write('web/a.rb', 'x();\n');
    const { review } = await pr();
    expect(review.gaps).toHaveLength(1);
    expect(review.gaps[0]).toContain(
      'Nie odczytano zmienionych plików (12): src/n/10.ts, src/n/11.ts, src/n/12.ts, src/n/13.ts, src/n/14.ts i jeszcze 7.',
    );
    const text = (await run('pr', '--base', 'main')).out;
    expect(text.split('\n')[1]).toContain('13 zmienionych plików nie zostało sprawdzonych');
    // a file is listed once
    expect(text.match(/src\/n\/21\.ts/g)).toHaveLength(2);
    const release = await run('wydanie', '--base', 'main', '--client', 'S', '-o', 'r');
    expect(release.err).toContain('(12)');
    const report = JSON.parse(
      readFileSync(join(dir, 'r/raport-wydania.json'), 'utf8'),
    ) as ReleaseReport;
    expect(report.notChecked).toMatchObject({ new: 13, files: 13 });
  });
});

it('a schema that git ignores is no part of the change, and that is said in one line', async () => {
  git('switch', '-q', 'main');
  write('.gitignore', 'gen/\n');
  commit('gitignore');
  write('gen/schema.sql', 'CREATE TABLE klienci (id int, pesel text, email text);\n');
  write('gen/klient.ts', 'export const a = 1;\n');
  for (const base of ['main', 'HEAD']) {
    const r = await pr('--base', base);
    expect([r.code, r.review.items, r.review.gaps]).toEqual([0, [], []]);
    expect(r.review.notes.join('\n')).toContain(
      'Pominięto pliki, które git ignoruje, bo nie są częścią zmiany: gen/klient.ts, gen/schema.sql.',
    );
  }
  // a file that is not ignored is a part of it, committed or not
  write('db/2.sql', 'CREATE TABLE klienci (id int, pesel text);\n');
  expect((await pr()).code).toBe(1);
});

it('an unexpected error is no result: exit code 2 and a sentence', async () => {
  for (const args of [
    ['pr', '--base', 'main'],
    ['wydanie', '--base', 'main', '--client', 'S', '-o', 'r'],
  ]) {
    let err = '';
    const io: Io = {
      stdout: () => {
        throw new RangeError('Maximum call stack size exceeded');
      },
      stderr: (t) => (err += t),
      cwd: dir,
      env: {},
    };
    expect(await main(args, io), args[0]).toBe(2);
    expect(err).toContain('Nieoczekiwany błąd');
    expect(err).toContain('RangeError');
  }
});

describe('the result', () => {
  it('says it in the headline of a passing change and in every format', async () => {
    write('web/a.rb', 'x();\n');
    write('panel/stary.pl', '<?php echo 2;\n');
    commit('B');
    const head = 'Bez zatrzymania, ale 2 zmienione pliki nie zostały sprawdzone.';
    const text = (await run('pr', '--base', 'main')).out;
    expect(text.split('\n')[1]).toBe(head);
    expect(text).toContain('„web/a.rb” (Ruby: tego języka Stonekeep nie czyta)');
    const markdown = (await run('pr', '--base', 'main', '--format', 'markdown')).out;
    expect(markdown).toContain(`**${head}**`);
    expect(markdown).toMatch(/Zmieniony plik:\*\* `web\/a\.rb`, Ruby/);
    const sarif = JSON.parse((await run('pr', '--base', 'main', '--format', 'sarif')).out) as {
      runs: { results: { ruleId: string; level: string }[] }[];
    };
    expect(sarif.runs[0]?.results.map((r) => `${r.level} ${r.ruleId}`)).toEqual([
      'note stonekeep/unread-file',
      'note stonekeep/unread-file',
    ]);
    expect((await run('pr', '--base', 'main', '--format', 'github')).out).toContain(head);
  });

  it('a rule of the client can ask or block; an exception is for one file and ends', async () => {
    const rules = (level: string, until?: string) =>
      RULES(
        `decisions: { unread-file: ${level} }\n${until ? `exceptions:\n  - { rule: unread-file, file: ./web/a.rb, owner: zespół, reason: przejrzany ręcznie, expiresOn: ${until} }\n` : ''}`,
        `${level}${until ?? ''}`,
      );
    const accepted = (text: string) => {
      git('switch', '-q', 'main');
      write('stonekeep.change-policy.yaml', text);
      commit('zasady');
      git('switch', '-q', 'zmiana');
      git('merge', '-q', '--no-edit', 'main');
    };
    write('web/a.rb', 'x();\n');
    commit('B');
    accepted(rules('wymagaj przeglądu'));
    const asked = await pr();
    expect([asked.code, asked.review.decision]).toEqual([0, 'review']);
    expect((await pr('--przeglad-zatrzymuje')).code).toBe(1);
    accepted(rules('zablokuj'));
    expect((await pr()).code).toBe(1);
    accepted(rules('zablokuj', '2099-12-31'));
    const excused = await pr();
    expect(excused.code).toBe(0);
    // accepted is not read: the headline still says so
    expect((await run('pr', '--base', 'main')).out).toContain('1 zmieniony plik nie został');
    write('web/b.rb', 'x();\n');
    expect((await pr()).code).toBe(1);
    rmSync(join(dir, 'web/b.rb'));
    accepted(rules('zablokuj', '2020-01-01'));
    expect((await pr()).code).toBe(1);
  });

  it('a milder rule in the same change does not silence it', async () => {
    git('switch', '-q', 'main');
    write('stonekeep.change-policy.yaml', RULES('decisions: { unread-file: zablokuj }\n', '2'));
    commit('zasady');
    git('switch', '-q', '-c', 'druga');
    write('web/a.rb', 'x();\n');
    write('stonekeep.change-policy.yaml', RULES('', '3'));
    commit('B');
    expect((await pr()).code).toBe(1);
  });
});

describe('a call to the network that the settings do not describe', () => {
  const asks = (recipient = '') =>
    `review unknown-recipient file:src/nowy.ts${recipient && ` ${recipient}`}`;
  const ASKS: [code: string, recipient: string][] = [
    ["fetch('https://a.example.invalid/klucz?t=1');", 'a.example.invalid'],
    ['window.fetch(process.env.PARTNER_URL!);', 'process.env.PARTNER_URL'],
    ['const x = new XMLHttpRequest();', ''],
    ["navigator.sendBeacon('https://b.example.invalid', 'x');", 'b.example.invalid'],
    ["new WebSocket('wss://c.example.invalid');", 'c.example.invalid'],
    [
      "import https from 'node:https';\nhttps.request('https://d.example.invalid');",
      'd.example.invalid',
    ],
    ["import { get } from 'http';\nget('http://e.example.invalid');", 'e.example.invalid'],
    ["import got from 'got';\ngot.post(process.env.X_URL ?? '');", 'process.env.X_URL'],
    [
      "const request = require('superagent');\nrequest.post('https://f.example.invalid');",
      'f.example.invalid',
    ],
    [
      "import axios from 'axios';\naxios.post(process.env.INNY_URL ?? '', {});",
      'process.env.INNY_URL',
    ],
    [
      "import axios from 'axios';\nconst api = axios.create();\napi.post(INNY_URL, {});",
      'INNY_URL',
    ],
    ["import OpenAI from 'openai';\nconst ai = new OpenAI();\nai.responses.create({});", 'openai'],
  ];
  const SILENT = [
    "fetch('/api/koszyk');",
    "import axios from 'axios';\nimport { KURIER_URL } from './adresy';\naxios.post(KURIER_URL, {});",
    'const fetch = (x: string) => x;\nfetch("a");',
    "import http from 'node:http';\nhttp.createServer();",
    "import OpenAI from 'openai';\nexport const ai = new OpenAI();",
    "import { get } from 'lodash';\nget({}, 'a');",
  ];

  const QUESTION = 'decisions: { unknown-recipient: wymagaj przeglądu }\n';

  it('is named, each with the name or host that the code gives, and asked about when the rules say so', async () => {
    ASKS.forEach(([text], n) => {
      write(`src/pyta/${n}.ts`, `${text}\nexport {};\n`);
    });
    const named = async () => {
      const { review } = await pr();
      return ASKS.map(([text], n) => [
        text,
        ...review.items
          .filter((i) => i.fieldId === `file:src/pyta/${n}.ts`)
          .map((i) => `${i.decision} ${i.kind} ${i.recipient ?? ''}`),
      ]);
    };
    const all = (decision: string) =>
      ASKS.map(([text, recipient]) => [text, `${decision} unknown-recipient ${recipient}`]);
    // nothing of a person is in any of them
    expect(await named()).toEqual(all('show'));
    write('stonekeep.change-policy.yaml', RULES(QUESTION, '2'));
    expect(await named()).toEqual(all('review'));
  });

  it('is not one to the application itself, to a known target, or a namesake', async () => {
    SILENT.forEach((text, n) => {
      write(`src/milczy/${n}.ts`, `${text}\nexport {};\n`);
    });
    expect(brief((await pr()).review)).toEqual([]);
  });

  it('asks about a changed place, not about an old, moved or reformatted one', async () => {
    write(
      'src/kurs.ts',
      `// uwaga\n${OLD_FETCH.replaceAll("'", '"').replaceAll('\n  ', '\n\n      ')}export const n = 1;\n`,
    );
    expect(brief((await pr()).review)).toEqual([]);
    rmSync(join(dir, 'src/kurs.ts'));
    write('src/inny/kurs.ts', OLD_FETCH);
    expect(brief((await pr()).review)).toEqual([]);
    write('src/inny/kurs.ts', OLD_FETCH.replace("eur')", "eur', { body: tresc })"));
    expect(brief((await pr()).review)).toEqual([
      'review unknown-recipient file:src/inny/kurs.ts kursy.example.invalid',
    ]);
  });

  it('does not say that personal data goes there, and never shows the rest of the address', async () => {
    write('src/nowy.ts', "fetch('https://ktos:haslo@a.example.invalid/klucz?token=tajne');\n");
    const calm = (await run('pr', '--base', 'main')).out;
    write('stonekeep.change-policy.yaml', RULES(QUESTION, '2'));
    const asked = (await run('pr', '--base', 'main')).out;
    for (const out of [calm, asked]) {
      expect(out).toContain('Nieznany odbiorca: połączenie, którego nie opisują ustawienia');
      expect(out).toContain('w kodzie nie widać, żeby szły tam dane osób');
      expect(out).not.toMatch(/haslo|tajne|klucz/);
    }
    expect(asked).toContain('czy są w nim dane osobowe?');
  });

  it('an address added to the settings in the same change is still a question', async () => {
    write(
      'src/nowy.ts',
      "import axios from 'axios';\nexport const f = (dane: any) => axios.post(INNY_URL, dane);\n",
    );
    write(
      'stonekeep.config.json',
      JSON.stringify({
        ...CONFIG,
        flows: {
          ...CONFIG.flows,
          http: {
            client: 'axios',
            targets: {
              ...CONFIG.flows.http.targets,
              INNY_URL: { name: 'inny', kind: 'own_service' },
            },
          },
        },
      }),
    );
    expect(brief((await pr()).review)).toContain(asks('INNY_URL'));
  });

  it('an exception names the file and the recipient, and does not pass to another one', async () => {
    git('switch', '-q', 'main');
    write(
      'stonekeep.change-policy.yaml',
      RULES(
        'decisions: { unknown-recipient: zablokuj }\nexceptions:\n  - { rule: unknown-recipient, file: src/nowy.ts, recipient: a.example.invalid, owner: zespół, reason: kursy walut, expiresOn: 2099-12-31 }\n',
        '2',
      ),
    );
    commit('zasady');
    git('switch', '-q', '-c', 'druga');
    write('src/nowy.ts', "fetch('https://a.example.invalid');\n");
    expect((await pr()).code).toBe(0);
    write('src/nowy.ts', "fetch('https://b.example.invalid');\n");
    expect((await pr()).code).toBe(1);
  });
});

describe('the report for the client', () => {
  const release = async () => {
    const r = await run(
      'wydanie',
      '--base',
      'main',
      '--client',
      'Sklep',
      '-o',
      'r',
      '--technical',
      't',
    );
    const read = (f: string) => readFileSync(join(dir, f), 'utf8');
    return {
      ...r,
      html: read('r/raport-wydania.html'),
      json: JSON.parse(read('r/raport-wydania.json')) as ReleaseReport,
      technical: read('t/szczegoly-techniczne.txt'),
    };
  };
  it('is not calm when files were not read; the paths are only in the technical part', async () => {
    write('web/a.rb', 'x();\n');
    write('stare/b.ts', 'export const b = 1;\n');
    commit('B');
    const r = await release();
    expect(r.json).toMatchObject({ state: 'no_change', notChecked: { new: 2, files: 2 } });
    expect(r.html).toContain('Nie widać zmian, ale nie wszystko sprawdzono');
    expect(r.html).toContain('class="state to_complete"');
    expect(r.html).toContain(
      'nie sprawdzono: 2 (pominięte w ustawieniach: 1; napisane w języku, którego Stonekeep nie czyta: 1)',
    );
    expect(r.out).toContain('ale nie wszystko sprawdzono');
    expect(r.html + JSON.stringify(r.json)).not.toMatch(/a\.rb|b\.ts|stare|web\//);
    expect(r.technical).toContain('web/a.rb');
    expect(r.technical).toContain('stare/b.ts');
  });

  it('stays calm when every changed file was read', async () => {
    write('src/a.ts', 'export const a = 1;\n');
    write('README.md', 'Opis\n');
    commit('B');
    const r = await release();
    expect(r.html).toContain('class="state closed"');
    expect(r.html).not.toContain('nie wszystko sprawdzono');
  });

  it('makes one question of many calls, without names from the code', async () => {
    const send = (name: string) =>
      `export const ${name} = (dane: any) => fetch(process.env.${name}_URL!, { method: 'POST', body: JSON.stringify(dane) });\n`;
    write('src/a.ts', send('PARTNER') + send('DRUGI'));
    commit('B');
    const r = await release();
    expect(r.json.entries.map((e) => `${e.no} ${e.state} ${e.what}: ${e.about}`)).toEqual([
      'Z1 open Nieznany odbiorca: połączenia z siecią, których nie opisano (2)',
    ]);
    expect(r.html).not.toMatch(/PARTNER|DRUGI/);
    expect(r.technical.match(/^Z1 /gm)).toHaveLength(2);
  });
});

it('refuses an exception about files that does not name a file, or names a field', async () => {
  for (const [rule, more] of [
    ['unread-file', ''],
    ['new-field', ''],
    ['unread-file', 'field: users.email'],
    ['unread-file', 'file: a.js, recipient: ktos'],
    ['unknown-recipient', 'file: a.ts'],
    ['new-field', 'file: a.ts'],
  ] as const) {
    write(
      'stonekeep.change-policy.yaml',
      RULES(
        `exceptions:\n  - { rule: ${rule}, ${more && `${more}, `}owner: IOD, reason: umowa, expiresOn: 2099-01-01 }\n`,
      ),
    );
    expect((await pr()).code, `${rule} ${more}`).toBe(2);
  }
});

describe('Vue, Svelte and Astro', () => {
  const COMPONENT = (script: string, markup = '<p>{{ user.imie }}</p>', lang = ' lang="ts"') =>
    `<template>\n  ${markup}\n</template>\n\n<script setup${lang}>\nimport type { User } from '../src/user';\nconst props = defineProps<{ user: User }>();\n${script}</script>\n`;
  const LOGS = 'function zapisz(user: User) {\n  console.log(user.telefon);\n}\n';
  const before = (files: Record<string, string>) => {
    git('switch', '-q', 'main');
    for (const [file, text] of Object.entries(files)) write(file, text);
    commit('komponenty');
    git('switch', '-q', 'zmiana');
    git('merge', '-q', '--no-edit', 'main');
  };

  it('a path in the script is found, on its line in the file', async () => {
    before({ 'web/Konto.vue': COMPONENT('') });
    write('web/Konto.vue', COMPONENT(`${LOGS}fetch('https://obcy.example.invalid/x');\n`));
    const { review } = await pr();
    const places = review.items.map((i) => `${i.kind} ${i.location?.file}:${i.location?.line}`);
    expect(places).toContain('new-path web/Konto.vue:9');
    expect(places).toContain('unknown-recipient web/Konto.vue:11');
    // only the script changed, and it was read
    expect(files(review)).toEqual([]);
    expect(review.gaps).toEqual([]);
    expect(review.unchecked.map((u) => u.text).join()).toContain('przeczytano tylko skrypt');
  });

  it('a change of the markup is named, because it can call something too', async () => {
    before({ 'web/Konto.vue': COMPONENT(LOGS), 'web/Stary.svelte': '<script>a()</script>\n' });
    write('web/Konto.vue', COMPONENT(LOGS, '<p @click="wyslij(user.telefon)">x</p>'));
    write('web/Stary.svelte', '<script>b()</script>\n');
    write('web/Nowy.astro', '---\nconst a = 1;\n---\n<p>{a}</p>\n');
    const { code, review } = await pr();
    expect(files(review)).toEqual([
      'markup web/Konto.vue',
      'markup web/Nowy.astro',
      'language web/Stary.svelte',
    ]);
    expect([code, review.gaps]).toEqual([0, []]);
    expect((await run('pr', '--base', 'main')).out).toContain('Vue: przeczytano skrypt');
  });

  it('a change of the same size in the second of the commit is seen', async () => {
    before({ 'web/Stary.svelte': '<script>a()</script>\n' });
    // git remembers size and time of a file, and reads it again when its index is not younger than that
    const second = new Date('2026-12-01T10:00:00Z');
    const [file, index] = [join(dir, 'web/Stary.svelte'), join(dir, '.git/index')];
    utimesSync(file, second, second);
    git('add', '-A');
    utimesSync(index, second, second);
    write('web/Stary.svelte', '<script>b()</script>\n');
    utimesSync(file, second, second);
    // without the option git would write what it found into the index
    expect(git('--no-optional-locks', 'diff', '--name-only')).toBe('web/Stary.svelte\n');
    expect(files((await pr()).review)).toEqual(['language web/Stary.svelte']);
  });

  it('a script that was read and no longer is stops the change', async () => {
    before({ 'web/Konto.vue': COMPONENT(''), 'web/Opis.vue': COMPONENT('') });
    write('web/Konto.vue', COMPONENT('console.log(props.user.telefon);\n', '<p>x</p>', ''));
    write('web/Opis.vue', '<template><p>tekst</p></template>\n');
    let r = await pr();
    expect(files(r.review)).toEqual(['language web/Konto.vue', 'language web/Opis.vue']);
    expect(r.code).toBe(1);
    expect(r.review.gaps).toEqual([expect.stringContaining('web/Konto.vue. Powód: skrypt')]);
    write('web/Konto.vue', COMPONENT('const x = {\n'));
    r = await pr();
    expect(files(r.review)).toContain('syntax web/Konto.vue');
    expect(r.code).toBe(1);
  });

  it('only moved, it brings nothing', async () => {
    before({ 'web/Konto.vue': COMPONENT(LOGS) });
    mkdirSync(join(dir, 'app'));
    git('mv', 'web/Konto.vue', 'app/Konto.vue');
    commit('B');
    const { code, review } = await pr();
    expect([code, files(review), review.gaps]).toEqual([0, [], []]);
  });
});
