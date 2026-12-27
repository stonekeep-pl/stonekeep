/**
 * What a newcomer met with a project of their own: a shop that asks its database with SQL written in the
 * code and has no rules of the client. Real repositories, invented data.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 5 })));

const FILES = {
  'package.json': JSON.stringify({ name: 'sklep-sql', dependencies: { pg: '8' } }),
  'db/001_init.sql': `CREATE TABLE klienci (
  id SERIAL PRIMARY KEY,
  imie TEXT NOT NULL,
  email TEXT NOT NULL,
  telefon TEXT,
  pesel TEXT
);
CREATE TABLE newsletter (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL
);
CREATE TABLE produkty (
  id SERIAL PRIMARY KEY,
  nazwa TEXT NOT NULL,
  cena_gr INTEGER NOT NULL
);
`,
  'src/db.ts': `import { Pool } from 'pg';
export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
`,
};
const ANALYTICS = `import { pool } from './db';

export async function wyslijDoAnalityki(): Promise<void> {
  const { rows } = await pool.query('SELECT email, telefon, pesel FROM klienci');
  await fetch('https://api.analityka-probna.example/v2/import', {
    method: 'POST',
    body: JSON.stringify(rows.map((k) => ({ email: k.email, tel: k.telefon, pesel: k.pesel }))),
  });
}
`;
const EXCEPTION = `version: 1
revision: '1'
project: sklep-sql
exceptions:
  - rule: new-recipient
    field: klienci.pesel
    recipient: api.analityka-probna.example
    owner: IOD
    reason: umowa powierzenia z 1 grudnia 2026
    expiresOn: 2099-01-31
`;

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-newcomer-'));
  temps.push(dir);
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const git = (...args: string[]): string =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=T',
        '-c',
        'user.email=t@example.test',
        '-c',
        'core.autocrlf=false',
        ...args,
      ],
      { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  const run = async (...argv: string[]) => {
    let out = '';
    let err = '';
    const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
    return { code: await main(argv, io), out, err };
  };
  const commit = (message: string): void => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  return { dir, write, git, run, commit };
}

/** The shop after `init` and `flows --init`, committed; then the change, with the map of a new `scan`. */
async function shop(before: Record<string, string> = {}) {
  const r = repo();
  r.git('init', '-q', '-b', 'main');
  for (const [path, text] of Object.entries({ ...FILES, ...before })) r.write(path, text);
  await r.run('init', '--ci', 'none');
  await r.run('flows', '--init');
  r.commit('start');
  r.git('tag', 'start');
  return r;
}

describe('a number of the state to a new recipient, in a project without rules of the client', () => {
  let first: Awaited<ReturnType<typeof shop>>;
  beforeAll(async () => {
    first = await shop();
    first.write('src/analityka.ts', ANALYTICS);
    await first.run('scan');
    first.commit('analityka');
  }, 120_000);

  it('stops the change, also with the map committed: the map answers for fields and not for a recipient', async () => {
    const { code, out } = await first.run('pr', '--base', 'start');
    expect(code).toBe(1);
    expect(out).toContain(
      '[zablokuj] Nowy odbiorca danych: „klienci.pesel” (Numery identyfikacyjne i dokumentów (PESEL, NIP, dowód osobisty)) → „api.analityka-probna.example”',
    );
    expect(out).toContain('dane tej kategorii nie idą do nowego odbiorcy bez zapisanej decyzji');
    // the advice that lifted the block before is not what is printed
    expect(out).not.toContain('dodaj plik mapy');
    // contact data still ask
    expect(out).toContain('[wymagaj przeglądu] Nowy odbiorca danych: „klienci.email”');
    expect(out).toContain('[wymagaj przeglądu] Nowy odbiorca danych: „klienci.telefon”');
    // the table is the one that the query names
    expect(out).not.toContain('newsletter.email');
    expect(out).not.toContain('rows.');
    // the last line does not say that nothing stops
    expect(out).not.toContain('nic z tej listy samo nie zatrzymuje');
    expect(out).toContain(
      'a nie zasady klienta: projekt nie ma pliku stonekeep.change-policy.yaml',
    );
  });

  it('the recipient written at the field in stonekeep.policy.yaml is the decision: a question is left', async () => {
    first.write(
      'stonekeep.policy.yaml',
      `version: 1
fields:
  klienci.pesel:
    purpose: weryfikacja wieku
    owner: właścicielka sklepu
    recipients: [api.analityka-probna.example]
`,
    );
    const { code, out } = await first.run('pr', '--base', 'start');
    expect(out).not.toContain('[zablokuj] Nowy odbiorca danych: „klienci.pesel”');
    // who reads only the output sees what let it pass, and that the same change wrote it
    expect(out).toContain(
      'decyzja w stonekeep.policy.yaml, zapisana w tej samej zmianie: „cel: weryfikacja wieku, odpowiada: właścicielka sklepu”',
    );
    expect(out).toMatch(
      /„klienci\.pesel”[^\n]*api\.analityka-probna\.example[^\n]*src\/analityka\.ts:5/,
    );
    expect(code).toBe(0);
  });

  it.each([
    ['alone', ''],
    ['with an empty purpose and owner', '    purpose:\n    owner:\n'],
    ['with a purpose and no owner', '    purpose: dostawa\n    owner:\n'],
    ['with answers that decide nothing', '    purpose: nie ustalono\n    owner: nie ustalono\n'],
    ['with a sign', '    purpose: "-"\n    owner: "?"\n'],
    ['with a letter', '    purpose: x\n    owner: xxx\n'],
    ['with a character that nobody sees', '    purpose: "\\u200b"\n    owner: "\\u200b"\n'],
    ['with n/d', '    purpose: n/d\n    owner: nd\n'],
    ['with TODO', '    purpose: TODO\n    owner: do ustalenia\n'],
    ['with another way to say nothing', '    purpose: Nie ustalono jeszcze\n    owner: nie wiem\n'],
  ])('the recipient %s is no decision: it still stops', async (_, answers) => {
    first.write(
      'stonekeep.policy.yaml',
      `version: 1
fields:
  klienci.pesel:
${answers}    recipients: [api.analityka-probna.example]
`,
    );
    const { code, out } = await first.run('pr', '--base', 'start');
    expect(out).toContain('[zablokuj] Nowy odbiorca danych: „klienci.pesel”');
    expect(out).toContain('sam odbiorca nie wystarczy');
    expect(code).toBe(1);
  });

  it('an exception in the rules of the base for this field and this recipient lets it through', async () => {
    const r = await shop({ 'stonekeep.change-policy.yaml': EXCEPTION });
    r.write('src/analityka.ts', ANALYTICS);
    await r.run('scan');
    r.commit('analityka');
    const { code, out } = await r.run('pr', '--base', 'start');
    expect(out).not.toContain('[zablokuj]');
    expect(out).toContain('wyjątek do 2099-01-31');
    expect(code).toBe(0);
  }, 120_000);

  it('an exception written in the same change does not: the rules of the base count as well', async () => {
    const r = await shop();
    r.write('src/analityka.ts', ANALYTICS);
    r.write('stonekeep.change-policy.yaml', EXCEPTION);
    await r.run('scan');
    r.commit('analityka i wyjątek');
    const { code, out } = await r.run('pr', '--base', 'start');
    expect(code).toBe(1);
    expect(out).toContain('[zablokuj] Nowy odbiorca danych: „klienci.pesel”');
  }, 120_000);
});

describe('ways round the stop that one person can take', () => {
  const HOST = 'api.analityka-probna.example';
  const STOP = '[zablokuj] Nowy odbiorca danych: „klienci.pesel”';
  const after = async (files: Record<string, string>, before: Record<string, string> = {}) => {
    const r = await shop(before);
    for (const [path, text] of Object.entries(files)) r.write(path, text);
    await r.run('scan');
    r.commit('zmiana');
    return r.run('pr', '--base', 'start');
  };
  const settings = (more: object): string =>
    JSON.stringify({ minConfidence: 0.5, exclude: [], overrides: {}, flows: {}, ...more });
  const BARE = `version: 1\nfields:\n  klienci.pesel:\n    recipients: [${HOST}]\n`;

  it.each([
    [
      'an own function with the address as a parameter',
      {
        'src/http.ts': `export async function wyslij(url: string, dane: unknown): Promise<void> {
  await fetch(url, { method: 'POST', body: JSON.stringify(dane) });
}
`,
        'src/analityka.ts': ANALYTICS.replace(
          "import { pool } from './db';",
          "import { pool } from './db';\nimport { wyslij } from './http';",
        ).replace(
          /await fetch\('([^']+)', \{[\s\S]*?\n {2}\}\);/,
          "await wyslij('$1', { pesel: rows[0].pesel });",
        ),
      },
    ],
    [
      'the address in a constant',
      {
        'src/analityka.ts': ANALYTICS.replace(
          'export async',
          `const CEL_URL = 'https://${HOST}/v2/import';\nexport async`,
        ).replace(/fetch\('[^']+'/, 'fetch(CEL_URL'),
      },
    ],
    [
      'one of two addresses in a constant',
      {
        'src/analityka.ts': ANALYTICS.replace(
          'export async',
          `const CEL_URL = process.env.NODE_ENV === 'test' ? 'https://api.kurier-probny.example' : 'https://${HOST}/v2';\nexport async`,
        ).replace(/fetch\('[^']+'/, 'fetch(CEL_URL'),
      },
    ],
    [
      'an address of the own network beside it',
      {
        'src/analityka.ts': ANALYTICS.replace(
          'export async',
          `const CEL_URL = process.env.NODE_ENV === 'test' ? 'http://localhost:3000' : 'https://${HOST}/v2';\nexport async`,
        ).replace(/fetch\('[^']+'/, 'fetch(CEL_URL'),
      },
    ],
    [
      'another category for the field in the same change',
      {
        'src/analityka.ts': ANALYTICS,
        'stonekeep.config.json': settings({
          overrides: { 'klienci.pesel': { category: 'other' } },
        }),
      },
    ],
    [
      'the field left out in the same change',
      {
        'src/analityka.ts': ANALYTICS,
        'stonekeep.config.json': settings({ overrides: { 'klienci.pesel': { ignore: true } } }),
      },
    ],
  ])(
    '%s does not lift it',
    async (_, files) => {
      const { code, out } = await after(files);
      expect(out).toContain(STOP);
      expect(out).toContain(HOST);
      expect(code).toBe(1);
    },
    120_000,
  );

  // the advice of the program itself, followed for the address that it named, must not let the other one in
  const FIRST = 'api.kurier-probny.example';
  const ANSWER = `version: 1\nfields:\n  klienci.pesel:\n    purpose: odbiór paczki\n    owner: właścicielka sklepu\n    recipients: [${FIRST}]\n`;
  const PHP = (url: string): string => `<?php
${url}
function zamow(PDO $db): void {
  $k = $db->query('SELECT email, pesel FROM klienci WHERE id = 1')->fetch();
  $ch = curl_init(KURIER_URL);
  curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode(['pesel' => $k['pesel']]));
  curl_exec($ch);
}
`;
  it.each<[string, Record<string, string>]>([
    [
      'a constant of PHP',
      {
        'src/kurier.php': PHP(
          `const KURIER_URL = APP_ENV === 'test' ? 'https://${FIRST}' : 'https://${HOST}/v2';`,
        ),
      },
    ],
    [
      'a define of PHP',
      {
        'src/kurier.php': PHP(
          `define('KURIER_URL', APP_ENV === 'test' ? 'https://${FIRST}' : 'https://${HOST}/v2');`,
        ),
      },
    ],
    [
      'two addresses in the call itself',
      {
        'src/analityka.ts': ANALYTICS.replace(
          /fetch\('[^']+'/,
          `fetch(process.env.NODE_ENV === 'test' ? 'https://${FIRST}' : 'https://${HOST}/v2'`,
        ),
      },
    ],
    [
      'a known service beside an unknown address',
      {
        'src/analityka.ts': ANALYTICS.replace(
          /fetch\('[^']+'/,
          `fetch(process.env.NODE_ENV === 'test' ? 'https://api.openai.com/v1' : 'https://${HOST}/v2'`,
        ),
      },
    ],
  ])(
    '%s: the second address stops too, also when the first one is decided',
    async (_, files) => {
      const { code, out } = await after({ ...files, 'stonekeep.policy.yaml': ANSWER });
      expect(out).toMatch(new RegExp(`${STOP.replace(/[[\]]/g, '\\$&')}[^\\n]*${HOST}`));
      expect(code).toBe(1);
    },
    120_000,
  );

  it('the recipient alone, accepted in an earlier change, is no decision either', async () => {
    const { code, out } = await after(
      { 'src/analityka.ts': ANALYTICS },
      { 'stonekeep.policy.yaml': BARE },
    );
    expect(out).toContain(STOP);
    expect(code).toBe(1);
  }, 120_000);

  it('an address that only the server knows is asked about, and the output says why it did not stop', async () => {
    const { code, out } = await after({
      'src/analityka.ts': ANALYTICS.replace(
        /fetch\('[^']+'/,
        "fetch(process.env.ANALITYKA_URL ?? ''",
      ),
    });
    expect(out).toMatch(
      /„klienci\.pesel”[^\n]*ANALITYKA_URL[^\n]*z kodu nie widać, jaki to adres, więc program tylko pyta/,
    );
    // contact data would not stop anywhere, so there is nothing to explain
    expect(out).not.toMatch(/„klienci\.email”[^\n]*z kodu nie widać, jaki/);
    expect(code).toBe(0);
  }, 120_000);

  it('a decision for one firm to which the change only adds another one is told as that', async () => {
    const answer = (to: string): string =>
      `version: 1\nfields:\n  klienci.pesel:\n    purpose: odbiór paczki\n    owner: właścicielka sklepu\n    recipients: [${to}]\n`;
    const { out } = await after(
      {
        'src/analityka.ts': ANALYTICS,
        'stonekeep.policy.yaml': answer(`kurier.example, ${HOST}`),
      },
      { 'stonekeep.policy.yaml': answer('kurier.example') },
    );
    expect(out).toContain(
      'była wcześniej, a tego odbiorcę dopisano do niej dopiero w tej zmianie: „cel: odbiór paczki',
    );
  }, 120_000);

  it('a decision written for a way that is there already is no new place in the code', async () => {
    const { out } = await after(
      { 'stonekeep.policy.yaml': BARE.replace('klienci.pesel', 'klienci.email') },
      { 'src/analityka.ts': ANALYTICS },
    );
    expect(out).not.toContain('nowe miejsce w kodzie');
  }, 120_000);

  it('another category that was accepted before counts', async () => {
    const { code, out } = await after(
      { 'src/analityka.ts': ANALYTICS },
      {
        'stonekeep.config.json': settings({
          overrides: { 'klienci.pesel': { category: 'other' } },
        }),
      },
    );
    expect(out).not.toContain('[zablokuj]');
    expect(code).toBe(0);
  }, 120_000);

  it('a host that is called a service of the company is named as a change of the rules', async () => {
    const { out } = await after({
      'stonekeep.config.json': settings({
        exclude: ['stare/**'],
        flows: {
          targets: {
            [HOST]: { name: 'analityka', kind: 'own_service' },
            'crm.local': { name: 'crm', kind: 'own_service' },
          },
        },
      }),
    });
    expect(out).toContain(`własna usługa ${HOST} w stonekeep.config.json`);
    expect(out).toContain('jest: „analityka”');
    expect(out).not.toContain('crm.local');
    // the content of a setting that is not shown: not "było: brak, jest: brak"
    expect(out).toContain('ustawienie exclude w stonekeep.config.json” (zmieniono treść)');
    expect(out).not.toContain('było: brak, jest: brak');
  }, 120_000);

  it('an exception that says neither who nor why is refused', async () => {
    const { code, err } = await after({
      'stonekeep.change-policy.yaml': EXCEPTION.replace('IOD', '"-"').replace(/umowa.*/, 'TODO'),
    });
    expect(code).toBe(2);
    expect(err).toContain('exceptions.0.owner: wpisz, kto odpowiada albo dlaczego');
    expect(err).toContain('exceptions.0.reason: wpisz, kto odpowiada albo dlaczego');
  }, 120_000);
});

describe('columns that a later migration adds', () => {
  it('are placed at the statement that adds them, and not at the CREATE TABLE', async () => {
    const r = await shop();
    r.write(
      'db/003_produkty.sql',
      'ALTER TABLE produkty ADD COLUMN opis TEXT;\nALTER TABLE produkty ADD COLUMN waga_g INTEGER;\n',
    );
    await r.run('scan');
    r.commit('produkty');
    const { out } = await r.run('pr', '--base', 'start');
    expect(out).toMatch(/Pole „produkty\.opis” [^\n]*db\/003_produkty\.sql:1/);
    expect(out).toMatch(/Pole „produkty\.waga_g” [^\n]*db\/003_produkty\.sql:2/);
    expect(out).toMatch(/Tabela „produkty”[^\n]*db\/001_init\.sql:13/);
  }, 120_000);
});

describe('a field read from the answer of a query that nobody could read', () => {
  it('is named with where it came from, and not by the name of a variable', async () => {
    const r = await shop();
    r.write(
      'src/raport.ts',
      `import { pool } from './db';

export async function wyslijRaport(sql: string): Promise<void> {
  const { rows } = await pool.query(sql);
  await fetch('https://api.analityka-probna.example/v2/raport', {
    method: 'POST',
    body: JSON.stringify({ wzrost: rows[0].wzrost_cm, nr: rows[0].nr_dowodu }),
  });
}
`,
    );
    await r.run('scan');
    r.commit('raport');
    const { out } = await r.run('pr', '--base', 'start');
    expect(out).toContain('„nr_dowodu (z wyniku zapytania)”');
    expect(out).not.toContain('rows.nr_dowodu');
  }, 120_000);
});

describe('a field that is masked in one place and goes out whole in a new one', () => {
  const MASKED = `import { pool } from './db';

const zakryj = (t: string): string => t.slice(0, 3) + '******';
export async function zapisz(id: number): Promise<void> {
  const { rows } = await pool.query('SELECT telefon FROM klienci WHERE id = $1', [id]);
  console.log('klient', zakryj(rows[0].telefon));
}
`;
  const WHOLE = `import { pool } from './db';

export async function raport(): Promise<void> {
  const { rows } = await pool.query('SELECT telefon FROM klienci WHERE id > 10');
  console.info({ wynik: rows });
}
`;
  const RULES = `version: 1
revision: '1'
project: sklep-sql
decisions:
  masking-removed: zablokuj
`;

  it('is stopped, and not with the words that a mask was removed: none was', async () => {
    const r = await shop({ 'src/zapis.ts': MASKED, 'stonekeep.change-policy.yaml': RULES });
    r.write('src/raport.ts', WHOLE);
    r.commit('raport');
    const { code, out } = await r.run('pr', '--base', 'start');
    expect(code).toBe(1);
    expect(out).not.toContain('Zniknęło maskowanie');
    expect(out).toContain(
      '[zablokuj] Nowe miejsce bez maskowania, które to pole ma gdzie indziej: „klienci.telefon”',
    );
    expect(out).toContain('src/raport.ts:5');
  }, 120_000);

  it('a mask that is really taken away keeps its words', async () => {
    const r = await shop({ 'src/zapis.ts': MASKED, 'stonekeep.change-policy.yaml': RULES });
    r.write('src/zapis.ts', MASKED.replace('zakryj(rows[0].telefon)', 'rows[0].telefon'));
    r.commit('bez maski');
    const { code, out } = await r.run('pr', '--base', 'start');
    expect(code).toBe(1);
    expect(out).toContain('[zablokuj] Zniknęło maskowanie: „klienci.telefon”');
  }, 120_000);
});
