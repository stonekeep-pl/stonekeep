/** A value that nobody can follow, in a file of the change: asked about or named, never passed over. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ReleaseReport } from '@stonekeep/connectors';
import type { ChangeReview } from '@stonekeep/core';
import { main } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 3 })));

const RULES = (more = '') => `version: 1
revision: '1'
project: sklep
prohibitions:
  - id: bez-licznika
    categories: [contact]
    recipients: [licznik.example.net, zakazany]
    reason: Klient nie zgadza się na tego odbiorcę.
${more}`;
const ALLOWED = `exceptions:
  - rule: new-recipient
    field: users.telefon
    recipient: sms
    owner: IOD
    reason: umowa powierzenia z bramką
    expiresOn: 2099-01-31
`;
const CONFIG = {
  flows: {
    models: { User: 'users' },
    targets: {
      SMS_URL: { name: 'sms', kind: 'external_service' },
      ZLY_URL: { name: 'zakazany', kind: 'external_service' },
    },
  },
};

async function pr(
  files: Record<string, string>,
  rules = RULES(),
  before: Record<string, string> = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-unknown-'));
  temps.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
      cwd: dir,
      stdio: 'pipe',
    });
  const commit = (all: Record<string, string>) => {
    for (const [file, text] of Object.entries(all)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    git('add', '-A');
    git('commit', '-q', '-m', 'zmiana');
  };
  const run = async (...args: string[]) => {
    let [out, err] = ['', ''];
    const code = await main(args, {
      stdout: (t) => (out += t),
      stderr: (t) => (err += t),
      env: {},
      cwd: dir,
    });
    return { code, out, err };
  };
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  commit({
    'db/1.sql': 'CREATE TABLE users (id int, email text, telefon text);\n',
    'src/user.ts': 'export interface User { email: string; telefon: string }\n',
    'stonekeep.config.json': JSON.stringify(CONFIG),
    'stonekeep.change-policy.yaml': rules,
    ...before,
  });
  await run('scan');
  commit({ 'opis.md': 'mapa\n' });
  git('switch', '-q', '-c', 'zmiana');
  commit(files);
  const r = await run('pr', '--base', 'main', '--format', 'json');
  if (r.out === '') throw new Error(r.err);
  const review = JSON.parse(r.out) as ChangeReview;
  const found = review.items.filter((i) => i.origin === 'code' && i.sink !== undefined);
  return {
    run,
    read: (file: string) => readFileSync(join(dir, file), 'utf8'),
    code: r.code,
    review,
    found,
    ways: found.map((i) =>
      `${i.decision} ${i.fieldId} ${i.sink ?? ''} ${i.recipient ?? ''}`.trim(),
    ),
    unknown: review.openValues,
  };
}

describe('a variable that no code here gives', () => {
  const SMS = 'review users.telefon external sms';
  it.each([
    [
      'curl with a field',
      'panel/sms.php',
      "<?php\n$ch = curl_init(getenv('SMS_URL'));\ncurl_setopt($ch, CURLOPT_POSTFIELDS, ['t' => $user->telefon]);\ncurl_exec($ch);\n",
      SMS,
    ],
    [
      'the same in JavaScript',
      'web/sms.js',
      "fetch(process.env.SMS_URL, { method: 'POST', body: user.telefon });\n",
      SMS,
    ],
    [
      'the same in TypeScript',
      'src/sms.ts',
      "declare const user: any;\nfetch(process.env.SMS_URL!, { method: 'POST', body: user.telefon });\n",
      SMS,
    ],
    [
      'what an unknown call gives back',
      'src/sms.ts',
      "import { api } from 'nieznany-pakiet';\nexport async function a(id: string) {\n  const user = await api.get(id);\n  await fetch(process.env.SMS_URL!, { method: 'POST', body: user.telefon });\n}\n",
      SMS,
    ],
    [
      'a whole object in a log',
      'panel/dziennik.php',
      '<?php\nerror_log(json_encode($user));\n',
      'review users.* log',
    ],
    [
      'the same in JavaScript',
      'web/dziennik.js',
      'console.log(JSON.stringify(user));\n',
      'review users.* log',
    ],
    [
      'the same with a parameter',
      'src/dziennik.ts',
      'export const a = (user: any) => console.log(JSON.stringify(user));\n',
      'review users.* log',
    ],
    [
      'a mail to the office',
      'panel/poczta.php',
      "<?php\nmail('biuro@example.net', 'Nowy klient', 'Telefon: ' . $user->telefon);\n",
      'review users.telefon external poczta e-mail',
    ],
  ])('%s (%s): a question', async (_name, file, text, way) => {
    const r = await pr({ [file]: text });
    expect(r.ways).toEqual([way]);
    expect(r.found[0]?.location?.file).toBe(file);
  });

  it.each([
    ['a.php', '<?php\nerror_log($cos);\n', 2],
    ['a.js', 'console.log(cos);\n', 1],
    ['src/a.ts', 'export const a = (cos: any) => {\n  console.log(cos);\n};\n', 2],
  ])('without a personal name it is named with its line (%s)', async (file, text, line) => {
    const r = await pr({ [file]: text });
    expect(r.ways).toEqual([]);
    expect(r.unknown).toEqual([{ file, lines: [line] }]);
    // nobody may read this as "nothing has changed"
    expect((await r.run('pr', '--base', 'main')).out).toContain(
      'Bez zatrzymania, ale nie ustalono, co wychodzi z programu (miejsca: 1)',
    );
  });

  it.each([
    ['b.js', "console.log('start ' + cos);\n", 1],
    ['c.js', 'const t = `start ${cos}`;\nconsole.log(t);\n', 2],
    ['a.php', "<?php\nerror_log('zamowien: ' . $n);\n", 2],
    [
      'src/a.ts',
      'export const a = (id: string, stan: string) =>\n  fetch(process.env.SMS_URL!, { body: JSON.stringify({ id, stan }) });\n',
      2,
    ],
  ])('a state, a count or a part of a text is one quiet line (%s)', async (file, text, line) => {
    const r = await pr({ [file]: text });
    expect([r.code, r.ways, r.unknown]).toEqual([0, [], []]);
    expect(r.review.otherOpenValues).toEqual([{ file, lines: [line] }]);
    const { out } = await r.run('pr', '--base', 'main');
    expect(out).not.toMatch(/Nie ustalono|nie ustalono/);
    expect(out).toContain('(np. identyfikatory, stany, liczby): 1.');
  });

  it('names the host and the ban on it, also inside of a function nobody knows', async () => {
    const r = await pr({
      'a.php': "<?php\nprzekaz_dalej('https://licznik.example.net/p?e=' . $user->email);\n",
    });
    expect(r.ways).toEqual(['review users.email external licznik.example.net']);
    expect(r.found[0]?.accepted.mayBreak).toEqual(['bez-licznika']);
  });

  it('texts, numbers, what the code gives itself and the address of a mail are no question', async () => {
    const r = await pr({
      'a.php':
        "<?php\n$tytul = 'Zażółć gęślą';\n$n = 1 + 2;\nerror_log($tytul);\nerror_log('start ' . $n);\nmail($user->email, 'Potwierdzenie', 'Dziękujemy');\n",
      'a.js':
        "const email = 'Wyślij e-mail do biura';\nconsole.log(email);\nconsole.log('gotowe', 3, Date.now());\n",
    });
    expect([r.code, r.ways, r.unknown]).toEqual([0, [], []]);
  });
});

describe('the address of another company inside a page or a text', () => {
  const HOST = 'https://licznik.example.net/p?e=';
  it.each([
    ['Blade', 'widoki/a.blade.php', `<img src="${HOST}{{ $user->email }}">\n`],
    [
      'Blade without blanks',
      'widoki/a.blade.php',
      '<img src="//licznik.example.net/p?e={{$user->email}}">\n',
    ],
    ['Twig', 'widoki/a.html.twig', `<p>\n<img src="${HOST}{{ user.email|url_encode }}"></p>\n`],
    ['PHP in a page', 'widoki/a.phtml', `<p>x</p>\n<img src="${HOST}<?= $user->email ?>">\n`],
    ['PHP, a text', 'a.php', `<?php\n$html = "<img src='${HOST}{$user->email}'>";\n`],
    ['PHP, pieces', 'a.php', `<?php\n$html = '<img src="${HOST}' . $user->email . '">';\n`],
    [
      'a template string with any',
      'src/a.ts',
      `export const a = (user: any) => \`<img src="${HOST}\${user.email}">\`;\n`,
    ],
    [
      'JSX',
      'web/A.jsx',
      `export const A = ({ user }) => <img src={\`${HOST}\${user.email}\`} />;\n`,
    ],
  ])('%s: a transfer to that host', async (_name, file, text) => {
    const r = await pr({ [file]: text });
    expect(r.ways).toEqual(['review users.email external licznik.example.net']);
    expect(r.found[0]?.location).toMatchObject({
      file,
      line: text.slice(0, text.indexOf('email')).split('\n').length,
    });
  });

  it('with a type it is followed, and a ban stops it', async () => {
    const r = await pr({
      'src/a.ts': `import type { User } from './user';\nexport const a = (u: User) => \`<img src="${HOST}\${u.email}">\`;\n`,
    });
    expect([r.code, r.ways]).toEqual([1, ['block users.email external licznik.example.net']]);
  });

  it('a page that shows a field, the own address, mailto and tel stay quiet', async () => {
    const r = await pr({
      'widoki/a.blade.php':
        '<p>{{ $user->email }}</p>\n<a href="mailto:{{ $user->email }}">a</a>\n<a href="tel:{{ $user->telefon }}">b</a>\n<a href="/konto?e={{ $user->email }}">c</a>\n{{-- <img src="https://licznik.example.net/?e={{ $user->email }}"> --}}\n',
      'widoki/b.phtml':
        '<p><?= $user->email ?></p>\n<a href="https://licznik.example.net/">x</a> <?= $user->email ?>\n',
      'widoki/c.twig':
        '<p>{{ user.email }}</p>\n{# https://licznik.example.net/?e={{ user.email }} #}\n',
      'src/a.ts':
        'import type { User } from \'./user\';\nexport const a = (u: User) => `<p>${u.email}</p><a href="mailto:${u.email}">x</a><a href="/k?e=${u.email}">y</a>`;\n',
      'web/A.jsx': 'export const A = ({ user }) => <p title={user.email}>{user.telefon}</p>;\n',
    });
    expect([r.code, r.ways, r.unknown]).toEqual([0, [], []]);
  });
});

describe('a value without a type whose name is a field of the map', () => {
  const send = (target: string) =>
    `export const a = (u: any) => fetch(process.env.${target}!, { method: 'POST', body: u.telefon });\n`;

  it('what the client allowed for this field stays allowed', async () => {
    const r = await pr({ 'src/a.ts': send('SMS_URL') }, RULES(ALLOWED));
    expect([r.code, r.ways]).toEqual([0, ['show users.telefon external sms']]);
    expect(r.found[0]?.likely).toBe(true);
  });

  it('what is forbidden: nobody knows, exit 1 and how to settle it', async () => {
    const r = await pr({ 'src/a.ts': send('ZLY_URL') });
    expect([r.code, r.ways]).toEqual([1, ['review users.telefon external zakazany']]);
    expect(r.review.gaps).toEqual([
      expect.stringMatching(
        /może łamać zakaz klienta: .*users\.telefon.*\(src\/a\.ts:1\).*nie ma w kodzie typu/,
      ),
    ]);
  });

  it('the same with a type is stopped', async () => {
    const r = await pr({
      'src/a.ts': `import type { User } from './user';\n${send('ZLY_URL').replace('u: any', 'u: User')}`,
    });
    expect([r.code, r.ways]).toEqual([1, ['block users.telefon external zakazany']]);
    expect(r.review.gaps).toEqual([]);
  });
});

describe('the report for the client', () => {
  const report = async (r: Awaited<ReturnType<typeof pr>>) => {
    await r.run('wydanie', '--base', 'main', '--client', 'Sklep', '-o', 'raport');
    const html = r.read('raport/raport-wydania.html');
    return { html, json: JSON.parse(r.read('raport/raport-wydania.json')) as ReleaseReport };
  };

  it('says that a doubtful way may break a ban, and says nothing of a ban where there is none', async () => {
    const forbidden = await report(
      await pr({
        'src/a.ts':
          'export const a = (user: any) => `<img src="https://licznik.example.net/p?e=${user.email}">`;\n',
      }),
    );
    expect(forbidden.json.entries.map((e) => e.question)).toEqual([
      'To może łamać zakaz klienta. Czy ta firma ma dostawać te dane i na jakiej umowie?',
    ]);
    expect(forbidden.html).toContain('To może łamać zakaz klienta.');
    const free = await report(
      await pr({ 'web/a.js': 'fetch(process.env.SMS_URL, { body: user.telefon });\n' }),
    );
    expect(free.json.entries.map((e) => e.question)).toEqual([
      'Czy ta firma ma dostawać te dane i na jakiej umowie?',
    ]);
  });

  it('counts the places where nobody knows what goes out, without a file', async () => {
    const r = await pr({ 'web/a.js': 'console.log(cos);\nconsole.log(innego);\n' });
    const { json, html } = await report(r);
    const sentence =
      'Miejsca, w których program coś wysyła albo zapisuje, a nie ustalono, czy są to dane osobowe: 2.';
    expect(json.notChecked.sentences).toContain(sentence);
    expect(html).toContain(sentence);
    expect(html).not.toContain('a.js');
    expect(html).toContain('Nie widać zmian, ale nie wszystko sprawdzono');
    // and the people who can look have the place
    const text = (await r.run('pr', '--base', 'main')).out;
    expect(text).toMatch(
      /Nie ustalono, co trafia do dziennika albo odbiorcy \(2\):\n {2}web\/a\.js, wiersze: 1, 2/,
    );
  });
});

describe('a way that ends where nobody can follow it', () => {
  const ends = `import type { User } from './user';
import { narzedzia } from 'nieznany-pakiet';
export const a = (u: User, jak: string) => narzedzia[jak](u.telefon);
`;
  it('is a question with its place when the field is under a ban', async () => {
    const r = await pr({ 'src/a.ts': ends });
    expect(r.ways).toEqual(['review users.telefon unknown']);
    expect(r.found[0]).toMatchObject({
      proposed: { mayBreak: ['bez-licznika'] },
      location: { file: 'src/a.ts', line: 3 },
    });
  });

  it('is none without a ban, and none when it was there before', async () => {
    const other = RULES().replace('categories: [contact]', 'categories: [government_id]');
    expect((await pr({ 'src/a.ts': ends }, other)).ways).toEqual([]);
    const known = await pr({ 'src/a.ts': `${ends}export const b = 1;\n` }, RULES(), {
      'src/a.ts': ends,
    });
    expect(known.ways).toEqual([]);
  });
});

it('a call that is named with its field is not asked about a second time', async () => {
  const r = await pr({
    'src/a.ts':
      "import type { User } from './user';\nexport const a = (u: User) => fetch(process.env.PARTNER_URL!, { method: 'POST', body: u.telefon });\n",
  });
  expect(r.review.items.filter((i) => i.location?.file === 'src/a.ts')).toHaveLength(1);
});

describe('the kind says what it is', () => {
  const masked =
    "import type { User } from './user';\nexport const m = (u: User) => console.log(u.telefon.slice(-3));\n";
  it.each([
    ['a file', "file_put_contents('a.csv', $user->telefon);", {}, ['new-path']],
    ['a log', 'error_log($user->telefon);', {}, ['new-path']],
    // a new place, and the field goes there without the mask it had so far: both are said
    [
      'a log beside a masked one',
      'error_log($user->telefon);',
      { 'src/m.ts': masked },
      ['masking-removed', 'new-path'],
    ],
  ])('%s', async (_name, line, before, kinds) => {
    const r = await pr({ 'a.php': `<?php\n${line}\n` }, RULES(), before);
    expect(r.found.map((i) => i.kind).sort()).toEqual(kinds);
    expect([...new Set(r.found.map((i) => i.location?.file))]).toEqual(['a.php']);
  });

  it('names the variable and not its type', async () => {
    const r = await pr({
      'src/a.ts':
        'export const a = (dane: Record<string, string>) => {\n  const email = dane.kontakt;\n  console.log(email);\n};\n',
    });
    expect(JSON.stringify(r.review.items)).not.toContain('Record');
  });
});
