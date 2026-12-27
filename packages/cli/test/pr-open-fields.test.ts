/**
 * What nobody has assessed and what a ban may be about: said by its name in `flows`, in `pr` and in the
 * report for the client, and never better than it is.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ReleaseReport } from '@stonekeep/connectors';
import { MAX_FILE_BYTES, type ChangeReview, type PathReport } from '@stonekeep/core';
import { main } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 3 })));

const SCHEMA = `CREATE TABLE klienci (id int, email text, telefon text, uwagi text);
CREATE TABLE maszyny (id int, oznaczenie text, opis_techniczny text);
`;
const RULES = `version: 1
revision: '1'
project: sklep
aiRecipients: [asystent]
prohibitions:
  - id: bez-licznika
    categories: [contact]
    recipients: [licznik.example.net]
    reason: Klient nie zgadza się na tego odbiorcę.
`;
const config = (models: Record<string, string>) =>
  JSON.stringify({
    flows: {
      models,
      targets: {
        ASYSTENT_URL: { name: 'asystent', kind: 'external_service' },
        KURIER_URL: { name: 'kurier', kind: 'external_service' },
      },
    },
  });
const TYPE = 'interface Klient { email: string; telefon: string; uwagi: string }\n';

async function shop(
  before: Record<string, string>,
  now: Record<string, string>,
  models: Record<string, string> = { Klient: 'klienci' },
) {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-open-'));
  temps.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=A', '-c', 'user.email=a@example.com', ...args], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const commit = (files: Record<string, string>): void => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'x');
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
    'db/1.sql': SCHEMA,
    'stonekeep.config.json': config(models),
    'stonekeep.change-policy.yaml': RULES,
    'src/pusty.ts': 'export const a = 1;\n',
    ...before,
  });
  await run('scan');
  commit({ 'opis.md': 'mapa\n' });
  git('switch', '-q', '-c', 'zmiana');
  commit(now);
  const review = async (): Promise<ChangeReview> => {
    const r = await run('pr', '--base', 'main', '--format', 'json');
    if (r.out === '') throw new Error(r.err);
    return JSON.parse(r.out) as ChangeReview;
  };
  const report = async (folder: string, ...more: string[]) => {
    const r = await run('wydanie', '--base', 'main', '--client', 'Sklep', '-o', folder, ...more);
    const read = (name: string): string => readFileSync(join(dir, folder, name), 'utf8');
    return {
      ...r,
      html: read('raport-wydania.html'),
      json: JSON.parse(read('raport-wydania.json')) as ReleaseReport,
    };
  };
  return { dir, run, commit, review, report };
}
const ways = (r: ChangeReview): string[] =>
  r.items
    .filter((i) => i.sink !== undefined)
    .map((i) => `${i.decision} ${i.fieldId} ${i.recipient ?? i.sink ?? ''}`);

describe('a field that nobody has assessed', () => {
  const SENDS = `import axios from 'axios';\n${TYPE}export async function a(k: Klient) {
  await axios.post(process.env.ASYSTENT_URL!, { uwagi: k.uwagi });
  console.info({ uwagi: k.uwagi });
}
`;
  it('is a question by its name where it leaves the program: flows, pr and the report', async () => {
    const s = await shop({}, { 'src/a.ts': SENDS });
    const flows = (await s.run('flows')).out;
    expect(flows).toContain('klienci.uwagi');
    expect(flows).toContain('pole, którego nikt nie ocenił');
    expect(flows).toContain('## Pola, których nikt nie ocenił: 2');
    expect(flows).not.toContain('Skąd wiadomo, że to dane osobowe');
    expect((await s.run('flows', '--format', 'klient')).out).toContain('klienci.uwagi');
    const review = await s.review();
    expect(ways(review).sort()).toEqual([
      'review klienci.uwagi asystent',
      'review klienci.uwagi log',
    ]);
    const { out } = await s.run('pr', '--base', 'main');
    expect(out).toContain('AI: „asystent”');
    expect(out).toContain('tego pola nikt nie ocenił');
    const { json } = await s.report('raport');
    const toAi = json.entries.find((e) => e.to === 'asystent');
    expect(toAi).toMatchObject({ state: 'open' });
    expect(toAi?.question).toMatch(/^Nikt nie ocenił, co jest w tym polu\. Czy usługa AI/);
  });

  it('is no finding of `flows`: it stops no build and nobody can accept it', async () => {
    const s = await shop({}, { 'src/a.ts': SENDS });
    const report = JSON.parse((await s.run('flows', '--format', 'json')).out) as PathReport;
    expect(report.findings).toEqual([]);
    expect(report.questions?.map((f) => [f.source.field, f.fixable])).toEqual([
      ['uwagi', false],
      ['uwagi', false],
    ]);
    expect((await s.run('flows', '--base', 'main', '--fail-on-new')).code).toBe(0);
    const id = report.questions?.[0]?.id ?? '';
    expect((await s.run('flows', '--pokaz', id)).out).toContain('„overrides”');
    const until = new Date(Date.now() + 86_400_000 * 30).toISOString().slice(0, 10);
    const why = ['--wlasciciel', 'Anna Testowa', '--uzasadnienie', 'bo tak', '--do', until];
    const accepted = await s.run('flows', '--akceptuj', id, ...why);
    expect(accepted.code).toBe(2);
    expect(accepted.err).toContain('nikt jeszcze nie ocenił');
  });

  it('stays one when the policy has a purpose and this recipient for it', async () => {
    const policy = `version: 1
fields:
  klienci.uwagi:
    purpose: obsługa zamówienia
    owner: sklep
    retention: 2 lata
    recipients: [asystent]
`;
    const s = await shop({ 'stonekeep.policy.yaml': policy }, { 'src/a.ts': SENDS });
    const { json } = await s.report('raport');
    expect(json.entries.find((e) => e.to === 'asystent')).toMatchObject({ state: 'open' });
  });

  it('a table without people is asked about where it leaves the company, and not in a log', async () => {
    const s = await shop(
      {},
      {
        'src/a.ts': `import axios from 'axios';\ninterface Maszyna { oznaczenie: string; opis_techniczny: string }
export async function a(m: Maszyna) {
  await axios.post(process.env.KURIER_URL!, { o: m.oznaczenie });
  console.info(m.opis_techniczny);
}
`,
      },
      { Maszyna: 'maszyny' },
    );
    expect(ways(await s.review())).toEqual(['review maszyny.oznaczenie kurier']);
  });
});

describe('a ban and a value without a type', () => {
  const PHP = {
    'a.php': "<?php\nfile_get_contents('https://licznik.example.net/p?e=' . $klient->email);\n",
  };
  it('ends with 1, says first what may be broken, and what would settle it', async () => {
    const s = await shop({}, PHP);
    const { code, out } = await s.run('pr', '--base', 'main');
    expect(code).toBe(1);
    const lines = out.split('\n').filter((x) => x.trim() !== '');
    const first = lines.findIndex((x) => x.includes('może łamać zakaz klienta'));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(3);
    expect(out).toContain('„bez-licznika” dotyczy klienci.email, a dostaje je licznik.example.net');
    expect(out).toContain('a.php:2');
    expect(out).toContain('"klient": "klienci"');
    expect(out).not.toContain('porównanie jest niepełne');
  });

  it('the line from the message settles it: then the ban stops the change', async () => {
    const s = await shop({}, PHP, { Klient: 'klienci', klient: 'klienci' });
    expect(ways(await s.review())).toEqual(['block klienci.email licznik.example.net']);
  });

  it('without a ban on this recipient it stays a question with 0', async () => {
    const s = await shop(
      {},
      { 'a.php': "<?php\nfile_get_contents('https://inny.example.net/p?e=' . $klient->email);\n" },
    );
    expect((await s.run('pr', '--base', 'main')).code).toBe(0);
    expect(ways(await s.review())).toEqual(['review klienci.email inny.example.net']);
  });
});

describe('a way that was taken back', () => {
  const send = (fields: string): string =>
    `import axios from 'axios';\n${TYPE}export const a = (k: Klient) => axios.post(process.env.ASYSTENT_URL!, { ${fields} });\n`;

  it('says what still goes to the same recipient', async () => {
    const s = await shop({}, { 'src/a.ts': send('email: k.email, telefon: k.telefon') });
    await s.report('pierwszy');
    s.commit({ 'src/a.ts': send('telefon: k.telefon') });
    const second = await s.report('drugi', '--previous', 'pierwszy/raport-wydania.json');
    const [gone] = second.json.since?.gone ?? [];
    expect(second.json.since?.gone).toHaveLength(1);
    expect(gone).toContain('email');
    expect(gone).toMatch(/, ale do tego odbiorcy nadal trafia: telefon/);
    expect(second.html).toContain('ale do tego odbiorcy nadal trafia: telefon');
  });

  it('and nothing more when nothing goes there any longer', async () => {
    const s = await shop({}, { 'src/a.ts': send('email: k.email') });
    await s.report('pierwszy');
    s.commit({ 'src/a.ts': 'export const a = 1;\n' });
    const second = await s.report('drugi', '--previous', 'pierwszy/raport-wydania.json');
    expect(second.json.since?.gone).toHaveLength(1);
    expect(second.json.since?.gone[0]).not.toContain('nadal trafia');
  });
});

describe('an address inside', () => {
  it('is shown to the engineers and has no name in the report for the client', async () => {
    const s = await shop(
      {},
      {
        'src/a.ts': `${TYPE}export const a = (k: Klient) => fetch('http://jan:haslo@10.0.0.7:8080/crm?t=1', { method: 'POST', body: k.telefon });\n`,
      },
    );
    const { out } = await s.run('flows');
    expect(out).toContain('10.0.0.7');
    expect(out).not.toMatch(/haslo|8080|crm\?/);
    const { html } = await s.report('raport');
    expect(html).toContain('adres wewnętrzny');
    expect(html).not.toContain('10.0.0.7');
  });
});

describe('a project without a data map, or with a damaged one', () => {
  const say = async (file: string | undefined, more: Record<string, string> = {}) => {
    const s = await shop({}, { 'src/a.ts': 'export const a = 2;\n', ...more });
    const map = join(s.dir, 'stonekeep-datamap.json');
    if (file === undefined) rmSync(map);
    else writeFileSync(map, file);
    return [
      await s.run('pr', '--base', 'main'),
      await s.run('wydanie', '--base', 'main', '--client', 'Sklep', '-o', 'raport'),
    ];
  };
  it('pr and wydanie say in Polish what to do, and end with 2', async () => {
    for (const { code, err } of await say(undefined)) {
      expect(code).toBe(2);
      expect(err).toContain('Nie ma mapy danych');
      expect(err).toMatch(/stonekeep(?:\.cmd)? scan/);
      expect(err).not.toMatch(/Datamap|not found/);
    }
    for (const { code, err } of await say('{ "version": 1, ')) {
      expect(code).toBe(2);
      expect(err).toContain('Nie da się odczytać mapy danych');
      expect(err).not.toMatch(/Cannot parse/);
    }
  });

  it('in English when the config says so', async () => {
    const own = JSON.parse(config({ Klient: 'klienci' })) as Record<string, unknown>;
    const english = JSON.stringify({ ...own, language: 'en' });
    for (const { err } of await say(undefined, { 'stonekeep.config.json': english }))
      expect(err).toContain('not found');
  });
});

describe('a text that somebody writes, or a jsonb, goes to a recipient outside', () => {
  // the client stands in a file of its own, so the call itself is no new connection
  const CLIENT = {
    'src/ai.ts': "import OpenAI from 'openai';\nexport const openai = new OpenAI();\n",
  };
  const send = (content: string, type = ''): string => `import { openai } from './ai';
${type}export async function wyslij(k: ${type === '' ? 'any' : 'Zgloszenie'}) {
  await openai.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: ${content} }] });
}
`;
  it.each([
    ['uwagi', 'string', 'k.uwagi'],
    ['tresc', 'string', '`Treść: ${k.tresc}`'],
    ['dane', 'Record<string, unknown>', 'JSON.stringify(k.dane)'],
    ['dane', 'unknown', 'JSON.stringify({ dane: k.dane })'],
  ])('%s: %s is a question by its name', async (field, type, content) => {
    const typed = `interface Zgloszenie { ${field}: ${type} }\n`;
    // without a type `k.dane` can be the data of any answer: it stays a remark with its line
    for (const declared of field === 'dane' ? [typed] : [typed, '']) {
      const s = await shop(CLIENT, { 'src/a.ts': send(content, declared) }, {});
      const [item, ...more] = (await s.review()).items.filter((i) => i.sink !== undefined);
      expect(more).toEqual([]);
      expect(item).toMatchObject({ decision: 'review', recipient: 'openai', unassessed: true });
      expect(item?.fieldId.endsWith(`.${field}`)).toBe(true);
      const { out } = await s.run('pr', '--base', 'main');
      expect(out).toContain('tego pola nikt nie ocenił');
      expect(out).not.toContain('Bez zatrzymania');
    }
  });

  it('is asked once: what was sent before the change is no question again', async () => {
    const type = 'interface Zgloszenie { uwagi: string }\n';
    const s = await shop(
      { ...CLIENT, 'src/a.ts': send('k.uwagi', type) },
      { 'src/a.ts': send("'Uwagi: ' + k.uwagi", type) },
      {},
    );
    expect(ways(await s.review())).toEqual([]);
  });

  it('a number, a state and a written text are none', async () => {
    const type = "interface Zgloszenie { ile: number; stan: 'nowe' | 'stare'; tytul: string }\n";
    const s = await shop(CLIENT, { 'src/a.ts': send('`${k.ile} ${k.stan} ${k.tytul}`', type) }, {});
    expect(ways(await s.review())).toEqual([]);
    expect((await s.review()).openValues).toEqual([]);
  });
});

describe('a free text that is handed to a helper which asks an AI service', () => {
  const AI = {
    'src/ai.ts': `import OpenAI from 'openai';
const openai = new OpenAI();
export async function pytaj(pytanie: string) {
  return openai.responses.create({ model: 'm', input: pytanie });
}
`,
  };
  const USES =
    "import { pytaj } from './ai';\ninterface Zgloszenie { id: number; uwagi: string }\n";
  const one = (x: string): string => `${USES}export const f = (z: Zgloszenie) => pytaj(${x});\n`;
  const list = (x: string): string => `${USES}export const f = (l: Zgloszenie[]) => pytaj(${x});\n`;
  const items = async (before: Record<string, string>, now: Record<string, string>) =>
    (await (await shop({ ...AI, ...before }, now, {})).review()).items;

  it.each([
    ['joined with a text', one("'Streść: ' + z.uwagi")],
    ['a list in one text', list("l.map((z) => z.uwagi).join('\\n---\\n')")],
    ['shortened', one('z.uwagi.trim().slice(0, 500)')],
  ])('%s: the call is a question by the name of the field', async (_, code) => {
    const found = await items({}, { 'src/a.ts': code });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ decision: 'review', recipient: 'openai', unassessed: true });
    expect(found[0]?.fieldId).toBe('Zgloszenie.uwagi');
  });

  it('also when the helper puts it into a text of its own', async () => {
    const helper = AI['src/ai.ts'].replace('input: pytanie', 'input: `Pytanie: ${pytanie}`');
    const found = await items({ 'src/ai.ts': helper }, { 'src/a.ts': one("'S: ' + z.uwagi") });
    expect(found.map((i) => [i.decision, i.fieldId])).toEqual([['review', 'Zgloszenie.uwagi']]);
  });

  it('a number, a written text and a log of the program are none', async () => {
    const calm = `${USES}export const a = (z: Zgloszenie) => pytaj('Numer ' + z.id);
export const b = () => pytaj('Napisz wiersz');
export const c = (z: Zgloszenie) => console.log('Uwagi: ' + z.uwagi);
`;
    expect(await items({}, { 'src/a.ts': calm })).toEqual([]);
  });

  it('nothing new: another file has sent this field there before', async () => {
    const before = { 'src/b.ts': one('z.uwagi') };
    expect(await items(before, { 'src/a.ts': one("'S: ' + z.uwagi") })).toEqual([]);
  });

  it('nothing new: the change only calls a variable by another name', async () => {
    const before = {
      'src/w.js': "import { pytaj } from './ai';\nexport const w = (z) => pytaj(z.uwagi);\n",
      'src/a.ts': "import { w } from './w';\nexport const f = (k: any) => w(k);\n",
    };
    const now = "import { w } from './w';\nexport const f = (klient: any) => w(klient);\n";
    expect(await items(before, { 'src/a.ts': now })).toEqual([]);
  });
});

describe('a helper that asks an AI service is written in another way', () => {
  const HEAD = "import OpenAI from 'openai';\nconst openai = new OpenAI();\n";
  const ASK = "openai.responses.create({ model: 'm', input: `Streść: ${tresc}` })";
  const helper = `${HEAD}export async function pytaj(tresc: string) {\n  return ${ASK};\n}\n`;
  const uses = (call: string, from = 'pytaj'): string =>
    `import { ${from} } from './ai';\ninterface Zgloszenie { uwagi: string }\nexport const f = (z: Zgloszenie) => ${call}(z.uwagi);\n`;
  const BASE = { 'src/ai.ts': helper, 'src/a.ts': uses('pytaj') };
  const items = async (now: Record<string, string>, before: Record<string, string> = BASE) =>
    (await (await shop(before, now, {})).review()).items.map(
      (i) => `${i.decision} ${i.kind} ${i.recipient ?? ''}`,
    );

  it.each([
    ['an arrow function', `export const pytaj = async (tresc: string) => ${ASK};\n`],
    [
      'an arrow function with a body and the type of its result',
      `export const pytaj = async (tresc: string): Promise<unknown> => {\n  return ${ASK};\n};\n`,
    ],
    [
      'a function expression',
      `export const pytaj = async function (tresc: string) {\n  return ${ASK};\n};\n`,
    ],
    ['a parameter with another name', helper.replace(HEAD, '').replaceAll('tresc', 'pytanie')],
  ])('%s: nothing is new', async (_, code) => {
    expect(await items({ 'src/ai.ts': HEAD + code })).toEqual([]);
  });

  it('a method: nothing is new', async () => {
    const code = `${HEAD}export class Ai {\n  async pytaj(tresc: string) {\n    return ${ASK};\n  }\n}\nexport const ai = new Ai();\n`;
    expect(await items({ 'src/ai.ts': code, 'src/a.ts': uses('ai.pytaj', 'ai') })).toEqual([]);
    // and when the file that calls it stays as it was
    const object = (own: string): string =>
      `${HEAD}export const ai = {\n  ${own}(tresc: string) {\n    return ${ASK};\n  },\n};\n`;
    const before = { 'src/ai.ts': object('pytaj: function '), 'src/a.ts': uses('ai.pytaj', 'ai') };
    expect(await items({ 'src/ai.ts': object('async pytaj') }, before)).toEqual([]);
  });

  it('a call that was not there is asked about, also in a helper that was', async () => {
    const without = { ...BASE, 'src/ai.ts': helper.replace(ASK, 'tresc.length') };
    expect(await items({ 'src/ai.ts': helper }, without)).toEqual([
      'review new-ai-transfer openai',
    ]);
    const arrow = `${HEAD}export const pytaj = async (tresc: string) => ${ASK};\n`;
    const second = `export const drugi = async (dane: any) => ${ASK.replace('tresc', 'dane')};\n`;
    // nothing calls the second one yet, so no data of a person is seen on its way
    expect(await items({ 'src/ai.ts': arrow + second })).toEqual(['show unknown-recipient openai']);
  });

  it.each([
    ['another parameter', '(tresc: string, dane: any)', 'tresc', 'dane'],
    ['a parameter of a function around', '(tresc: string, dane: any)', 'tresc', 'dane'],
    ['the name of a property', '(tresc: any)', 'tresc.numer', 'tresc.dane'],
    ['the parameter of another callback', '(tresc: any[], dane: any)', 'x', 'y'],
  ])('%s is something else that is sent', async (what, parameters, was, is) => {
    const send = (x: string): string => ASK.replace('tresc', x);
    const body = (x: string): string =>
      what.includes('around')
        ? `[1].map(() => ${send(x)})`
        : what.includes('callback')
          ? `tresc.map((x: any) => dane.map((y: any) => ${send(x)}))`
          : send(x);
    const file = (x: string, form: string): string =>
      `${HEAD}export ${form.replace('PARAMS', parameters).replace('BODY', body(x))}\n`;
    const before = { 'src/ai.ts': file(was, 'function pytaj PARAMS { return BODY; }') };
    const now = { 'src/ai.ts': file(is, 'const pytaj = PARAMS => BODY;') };
    expect(await items(now, before)).toEqual(['show unknown-recipient openai']);
  });
});

describe('a recipient that a person has named in "targets"', () => {
  const CRM = `const ADRES = process.env.CRM_URL;
export const f = (numer: number) => fetch(ADRES + '/zamowienia', { method: 'POST', body: \`\${numer}\` });
`;
  const review = async (targets: object, code = CRM) => {
    const flows = JSON.stringify({ flows: { targets } });
    const s = await shop({ 'stonekeep.config.json': flows }, { 'src/a.ts': code }, {});
    return (await s.review()).items.map((i) => `${i.kind} ${i.recipient ?? ''}`);
  };
  const crm = (kind: string) => ({ name: 'crm', kind });

  it('is no unknown one: by the variable, the constant or the host', async () => {
    expect(await review({})).toEqual(['unknown-recipient process.env.CRM_URL']);
    expect(await review({ CRM_URL: crm('own_service') })).toEqual([]);
    expect(await review({ ADRES: crm('own_service') })).toEqual([]);
    expect(await review({ CRM_URL: crm('external_service') })).toEqual([]);
    const host = CRM.replace('process.env.CRM_URL', "'https://crm.example.com'");
    expect(await review({ 'crm.example.com': crm('own_service') }, host)).toEqual([]);
    expect(await review({ INNY_URL: crm('own_service') })).toEqual([
      'unknown-recipient process.env.CRM_URL',
    ]);
  });

  it('a known service stays a question, unless it runs in the company', async () => {
    const ai = `import OpenAI from 'openai';
const openai = new OpenAI();
export const f = (x: string) => openai.responses.create({ model: 'm', input: x });
`;
    const named = (kind: string) => review({ openai: { name: 'model', kind } }, ai);
    expect(await named('ai_service')).toEqual(['unknown-recipient openai']);
    expect(await named('own_service')).toEqual([]);
  });

  const AI = `import OpenAI from 'openai';
const openai = new OpenAI();
export const f = () => openai.responses.create({ model: 'm', input: zawartosc });
`;
  const ASKED = `${RULES}decisions:\n  unknown-recipient: wymagaj przeglądu\n`;

  it('a service known by its name is not called unknown: what it gets is', async () => {
    const s = await shop({ 'stonekeep.change-policy.yaml': ASKED }, { 'src/a.ts': AI }, {});
    for (const format of ['text', 'markdown']) {
      const { out } = await s.run('pr', '--base', 'main', '--format', format);
      expect(out).toContain('zapytanie do znanej usługi, nie wiadomo, co zawiera');
      expect(out).toContain('Co jest w tym zapytaniu i czy są w nim dane osobowe?');
      expect(out).not.toMatch(/Nieznany odbiorca|→ .openai|Dokąd idzie/);
    }
    const { json } = await s.report('raport');
    expect(json.entries).toMatchObject([
      {
        what: 'Nieznana treść zapytań',
        about: 'zapytania do znanych usług: OpenAI (1)',
        question: 'Co jest w tych zapytaniach i czy są w nich dane osobowe?',
      },
    ]);
    expect(json.next.map((n) => n.what)).toContain(
      'ustala, co jest w zapytaniach do znanych usług',
    );
  });

  it('next to an unknown address both are asked: where it goes and what is in it', async () => {
    const both = { 'src/a.ts': AI, 'src/b.ts': CRM };
    const s = await shop({ 'stonekeep.change-policy.yaml': ASKED }, both, {});
    const { out } = await s.run('pr', '--base', 'main');
    expect(out).toContain('Nieznany odbiorca: połączenie, którego nie opisują ustawienia');
    expect(out).toContain('zapytanie do znanej usługi, nie wiadomo, co zawiera');
    const { json } = await s.report('raport');
    expect(json.entries).toMatchObject([
      {
        what: 'Nieznany odbiorca albo treść',
        about: 'połączenia z siecią, których nie opisano: OpenAI i inne (2)',
        question: 'Dokąd idą te połączenia, co w nich jest i czy są to dane osobowe?',
      },
    ]);
  });

  it('the report names a few services and hosts, never a name from the code', async () => {
    const sends = (from: string, call: string): string =>
      `${from}\nexport const f = () => ${call};\n`;
    const calls = {
      'src/a.ts': AI,
      'src/b.ts': sends("import * as s from '@sentry/node';", 's.captureMessage(cos)'),
      'src/c.ts': sends("import S from 'stripe';\nconst s = new S('');", 's.customers.create(cos)'),
      'src/d.ts': sends('', "fetch('https://a.example.net/klucz?x=1', { body: cos })"),
    };
    const s = await shop({ 'stonekeep.change-policy.yaml': ASKED }, calls, {});
    const about = async (folder: string) =>
      (await s.report(folder)).json.entries.map((e) => e.about);
    expect(await about('r1')).toEqual([
      'połączenia z siecią, których nie opisano: OpenAI, Sentry, Stripe i inne (4)',
    ]);
    const nothing = Object.fromEntries(
      ['a', 'b', 'c'].map((x) => [`src/${x}.ts`, 'export const a = 1;\n']),
    );
    s.commit(nothing);
    expect(await about('r2')).toEqual([
      'połączenia z siecią, których nie opisano: a.example.net (1)',
    ]);
    s.commit({ 'src/d.ts': "export const f = () => fetch('http://10.0.0.7/x', { body: cos });\n" });
    expect(await about('r3')).toEqual([
      'połączenia z siecią, których nie opisano: adres wewnętrzny (1)',
    ]);
    s.commit({ 'src/d.ts': CRM });
    expect(await about('r4')).toEqual(['połączenia z siecią, których nie opisano (1)']);
  });

  it('a request that shows no data of a person is one sentence that agrees with itself', async () => {
    const code =
      "import * as Sentry from '@sentry/node';\nexport const f = () => Sentry.captureMessage('start');\n";
    const s = await shop({}, { 'src/a.ts': code }, {});
    const { out } = await s.run('pr', '--base', 'main');
    expect(out).toContain(
      'Nowe lub zmienione zapytanie do znanej usługi: „@sentry/node” (w kodzie nie widać, żeby szły tam dane osób)',
    );
    expect(out).not.toContain('nie wiadomo, co zawiera');
  });

  it('a system of the company gets a question without a contract, another company with one', async () => {
    const send = `${TYPE}export const f = (k: Klient) =>
  fetch(process.env.CRM_URL!, { method: 'POST', body: JSON.stringify({ tel: k.telefon }) });
`;
    const asked = async (kind: string) => {
      const flows = { models: { Klient: 'klienci' }, targets: { CRM_URL: crm(kind) } };
      const cfg = { 'stonekeep.config.json': JSON.stringify({ flows }) };
      const s = await shop(cfg, { 'src/a.ts': send });
      const { items } = await s.review();
      expect(items.map((i) => `${i.kind} ${i.fieldId} ${i.sink ?? ''}`)).toEqual([
        `new-recipient klienci.telefon ${kind === 'own_service' ? 'own' : 'external'}`,
      ]);
      const { out } = await s.run('pr', '--base', 'main');
      const { json } = await s.report('raport');
      return { out, entry: json.entries[0] };
    };
    const own = await asked('own_service');
    expect(own.out).toContain('Do czego ten własny system potrzebuje tego pola?');
    expect(own.out).not.toContain('umowie');
    expect(own.entry).toMatchObject({
      what: 'Dane mogą trafić do kolejnego własnego systemu',
      question: 'Do czego ten system potrzebuje tych danych?',
    });
    const other = await asked('external_service');
    expect(other.out).toContain('Czy ma dostawać to pole i na jakiej umowie?');
    expect(other.entry?.question).toBe('Czy ta firma ma dostawać te dane i na jakiej umowie?');
  });
});

describe('an address behind a constant', () => {
  const URL_ = "'https://api.partner.example/v1'";
  const send = (address: string, value = 'tel: k.telefon'): string =>
    `${TYPE}export const f = (k: Klient) =>
  fetch(${address}, { method: 'POST', body: JSON.stringify({ ${value} }) });
`;
  const imported = (name: string): string => `import { ${name} } from './adresy';\n`;
  const to = async (now: Record<string, string>, before: Record<string, string> = {}) =>
    (await (await shop(before, now)).review()).items.map(
      (i) => `${i.decision} ${i.kind} ${i.recipient ?? ''}`,
    );
  const HOST = 'review new-recipient api.partner.example';

  it.each([
    ['in the file', { 'src/a.ts': `const ADRES = ${URL_};\n${send('ADRES')}` }],
    [
      'from another file',
      {
        'src/adresy.ts': `export const ADRES = ${URL_};\n`,
        'src/a.ts': imported('ADRES') + send('`${ADRES}/x`'),
      },
    ],
    [
      'in PHP',
      {
        'src/a.php': `<?php\nconst ADRES = ${URL_};\nfunction f($klient) { wp_remote_post(ADRES, ['body' => ['tel' => $klient['telefon']]]); }\n`,
      },
    ],
  ])('%s: pr and the report say the host', async (_, files) => {
    expect(await to(files)).toEqual([HOST]);
    const { json, html } = await (await shop({}, files)).report('raport');
    expect(json.entries.map((e) => e.to)).toEqual(['api.partner.example']);
    expect(html).not.toContain('ADRES');
  });

  it('a call without a field too, also when the constant stands in an object of another file', async () => {
    const files = {
      'src/adresy.ts': `export const ADRES = ${URL_};\nexport const INNE = { partner: ADRES };\n`,
      'src/a.ts': `${imported('ADRES')}export const f = (n: number) => fetch(ADRES, { body: \`\${n}\` });\n`,
      'src/b.ts': `${imported('INNE')}export const f = (n: number) => fetch(INNE.partner + '/b', { body: \`\${n}\` });\n`,
    };
    const calls = await to(files);
    expect(calls).toEqual(Array(2).fill('show unknown-recipient api.partner.example'));
  });

  it('what an import may open: files of the project, no link out of it, no folder, no pipe, nothing huge', async () => {
    const call = (from: string): string =>
      `import { ADRES } from '${from}';\nexport const f = (n: number) => fetch(ADRES, { body: \`\${n}\` });\n`;
    const adresy = `export const ADRES = ${URL_};\n`;
    const s = await shop({}, { 'src/w/adresy.ts': adresy });
    const outside = mkdtempSync(join(tmpdir(), 'stonekeep-open-'));
    temps.push(outside);
    writeFileSync(join(outside, 'adresy.ts'), adresy);
    // git is not asked about these: they stand on the disk when an import is looked up
    writeFileSync(join(s.dir, '.git/info/exclude'), 'src/link\nsrc/folder.ts\nsrc/potok.ts\n');
    symlinkSync(outside, join(s.dir, 'src/link'), 'junction');
    mkdirSync(join(s.dir, 'src/folder.ts'));
    if (process.platform !== 'win32') execFileSync('mkfifo', [join(s.dir, 'src/potok.ts')]);
    const up = relative(join(s.dir, 'src'), join(outside, 'adresy')).replaceAll('\\', '/');
    s.commit({
      'src/duzy.ts': `${adresy}// ${'x'.repeat(MAX_FILE_BYTES)}\n`,
      'src/a1.ts': call('./w/adresy'),
      'src/a2.ts': call('./link/adresy'),
      'src/a3.ts': call(up),
      'src/a4.ts': call('./folder'),
      'src/a5.ts': call('./potok'),
      'src/a6.ts': call('./duzy'),
    });
    const { items } = await s.review();
    expect(
      items
        .filter((i) => i.kind === 'unknown-recipient')
        .map((i) => `${i.location?.file ?? ''} ${i.recipient ?? ''}`)
        .sort(),
    ).toEqual([
      'src/a1.ts api.partner.example',
      ...[2, 3, 4, 5, 6].map((n) => `src/a${n}.ts ADRES`),
    ]);
  });

  it('a value that only the server knows keeps the name, and a new default is asked about', async () => {
    const code = (value: string) => ({ 'src/a.ts': `const ADRES = ${value};\n${send('ADRES!')}` });
    const byDefault = code(`process.env.ADRES ?? ${URL_}`);
    expect(await to(code('process.env.ADRES'))).toEqual(['review new-recipient ADRES']);
    expect(await to(byDefault)).toEqual([HOST]);
    expect(await to({ 'src/b.ts': 'export const b = 2;\n' }, byDefault)).toEqual([]);
  });

  it('another host behind the same constant is another recipient', async () => {
    const adresy = `export const ADRES = ${URL_};\n`;
    const before = { 'src/adresy.ts': adresy, 'src/a.ts': imported('ADRES') + send('ADRES') };
    const now = { 'src/adresy.ts': adresy.replace('api.partner', 'api.inny') };
    expect(await to(now, before)).toContain('review new-recipient api.inny.example');
  });

  it('a ban counts by the host and still by the name of the constant', async () => {
    const files = { 'src/a.ts': `const ADRES = ${URL_};\n${send('ADRES')}` };
    for (const name of ['api.partner.example', 'ADRES']) {
      const rules = RULES.replace('licznik.example.net', name);
      expect(await to(files, { 'stonekeep.change-policy.yaml': rules })).toEqual([
        'block new-recipient api.partner.example',
      ]);
    }
  });

  it('a field that nobody has assessed has no kind, and no English word for it', async () => {
    const s = await shop(
      {},
      { 'src/a.ts': `const ADRES = ${URL_};\n${send('ADRES', 'u: k.uwagi')}` },
    );
    const { json, html } = await s.report('raport');
    expect(json.entries).toMatchObject([{ category: null, to: 'api.partner.example' }]);
    expect(html).not.toContain('unknown');
    expect((await s.run('pr', '--base', 'main')).out).not.toContain('unknown');
  });
});

describe('a constant that the settings explain', () => {
  const PARTNER = "'https://api.partner.example/v1'";
  const CRM = "'https://crm.sklep.example/api'";
  const settings = (more: Record<string, { name: string; kind: string }> = {}) =>
    JSON.stringify({
      flows: {
        models: { Klient: 'klienci' },
        targets: { CRM_URL: { name: 'CRM', kind: 'own_service' }, ...more },
      },
    });
  const own = { 'stonekeep.config.json': settings() };
  const send = (value = 'u: k.uwagi', address = 'CRM_URL'): string =>
    `${TYPE}export const f = (k: Klient) =>
  fetch(${address}, { method: 'POST', body: JSON.stringify({ ${value} }) });
`;
  const imported = "import { CRM_URL } from './adresy';\n";
  const adresy = (value: string) => ({ 'src/adresy.ts': `export const CRM_URL = ${value};\n` });
  const to = async (now: Record<string, string>, before: Record<string, string> = {}) => {
    const { items } = await (await shop({ ...own, ...before }, now)).review();
    return items
      .filter((i) => i.kind !== 'path-removed' && i.kind !== 'control-changed')
      .map((i) => `${i.decision} ${i.kind} ${i.recipient ?? ''}`);
  };
  const ASKED = 'review new-recipient api.partner.example';

  it.each<[string, Record<string, string>]>([
    ['imported', { ...adresy(PARTNER), 'src/a.ts': imported + send() }],
    ['in the file', { 'src/a.ts': `const CRM_URL = ${PARTNER};\n${send()}` }],
    [
      'one of two addresses',
      { 'src/a.ts': `const CRM_URL = Date.now() > 5 ? ${PARTNER} : ${CRM};\n${send()}` },
    ],
    [
      'in PHP',
      {
        'src/a.php': `<?php\nconst CRM_URL = ${PARTNER};\nfunction f($klient) { wp_remote_post(CRM_URL, ['body' => ['tel' => $klient['telefon']]]); }\n`,
      },
    ],
  ])('holds a partner, %s: a question with both names', async (_, files) => {
    const s = await shop({ ...own }, files);
    const { items } = await s.review();
    expect(items.map((i) => `${i.decision} ${i.kind} ${i.recipient ?? ''}`)).toContain(ASKED);
    expect((await s.run('pr', '--base', 'main')).out).toContain(
      '„api.partner.example” (w kodzie: „CRM_URL”)',
    );
    const { json, html } = await s.report('raport');
    expect(json.entries.map((e) => e.to)).toContain('api.partner.example');
    expect(html).not.toContain('CRM_URL');
  });

  it('a call without a field of the schema is asked about too', async () => {
    const call = `${imported}export const f = (tresc: string) => fetch(CRM_URL, { body: tresc });\n`;
    const files = { ...adresy(PARTNER), 'src/a.ts': call };
    const asked = await to(files);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((x) => x.startsWith('review ') && x.endsWith('api.partner.example'))).toBe(
      true,
    );
    expect(await to({ 'src/a.ts': call }, adresy(CRM))).not.toContain(
      'review unknown-recipient crm.sklep.example',
    );
  });

  it('holds the own system as before: quiet, also when it was not used yet', async () => {
    const before = { ...adresy(CRM), 'src/a.ts': imported + send() };
    expect(await to({ 'src/b.ts': 'export const b = 2;\n' }, before)).toEqual([]);
    expect(await to({ 'src/a.ts': `${imported}// opis\n${send()}` }, before)).toEqual([]);
    expect(await to({ 'src/a.ts': imported + send() }, adresy(CRM))).toEqual([
      'review new-recipient CRM',
    ]);
  });

  it('gets another host, and only the file with the constant is changed', async () => {
    const text = `${imported}export const f = (tresc: string) => fetch(CRM_URL, { method: 'POST', body: tresc });\n`;
    for (const [caller, asked] of [
      [imported + send('t: k.telefon'), ASKED],
      [text, 'review unknown-recipient api.partner.example'],
    ] as const)
      expect(await to(adresy(PARTNER), { ...adresy(CRM), 'src/a.ts': caller })).toEqual([asked]);
  });

  it('a host that is named itself, and one that nobody knows, keep the word of the settings', async () => {
    const partner = { 'api.partner.example': { name: 'Partner', kind: 'external_service' } };
    const files = { ...adresy(PARTNER), 'src/a.ts': imported + send('t: k.telefon') };
    expect(await to(files, { 'stonekeep.config.json': settings(partner) })).toEqual([
      'review new-recipient Partner',
    ]);
    // the declaration that comes with the change hides nothing: one question, under the new name, and
    // the host that the code holds stays beside it
    const withName = { ...files, 'stonekeep.config.json': settings(partner) };
    expect(await to(withName)).toEqual(['review new-recipient Partner']);
    const { items } = await (await shop({ ...own }, withName)).review();
    expect(items.filter((i) => i.kind === 'new-recipient').map((i) => i.inCode)).toEqual([
      'api.partner.example',
    ]);
    expect((await (await shop({ ...own }, withName)).run('pr', '--base', 'main')).out).toContain(
      '„Partner” (w kodzie: „api.partner.example”)',
    );
    expect(
      await to({ ...adresy('process.env.CRM_URL!'), 'src/a.ts': imported + send('t: k.telefon') }),
    ).toEqual(['review new-recipient CRM']);
  });

  it('leads to a known service: its name, and the name in the code', async () => {
    const files = { 'src/a.ts': `const CRM_URL = 'https://api.openai.com/v1';\n${send()}` };
    const s = await shop({ ...own }, files);
    expect((await s.run('pr', '--base', 'main')).out).toMatch(
      /AI: „openai” \(w kodzie: „CRM_URL”\)/i,
    );
  });

  const php = (value: string): Record<string, string> => ({
    'src/a.php': `<?php\nfunction f($klient) { wp_remote_post(${value}, ['body' => ['tel' => $klient['telefon']]]); }\n`,
  });
  const byDefault = (host: string): [string, Record<string, string>][] => [
    ['??', { 'src/a.ts': `const CRM_URL = process.env.CRM_URL ?? '${host}';\n${send()}` }],
    ['||', { 'src/a.ts': send('u: k.uwagi', `process.env.CRM_URL || '${host}'`) }],
    [
      'an import',
      {
        'src/adresy.ts': `export const CRM_URL = process.env.CRM_URL ?? '${host}';\n`,
        'src/a.ts': imported + send(),
      },
    ],
    ['a destructuring', { 'src/a.ts': `const { CRM_URL = '${host}' } = process.env;\n${send()}` }],
    ['getenv', php(`getenv('CRM_URL') ?: '${host}'`)],
    ['env', php(`env('CRM_URL', '${host}')`)],
  ];
  const text = (address: string): Record<string, string> => ({
    'src/a.ts': `export const f = (tresc: string) =>
  fetch(${address}, { method: 'POST', body: tresc });\n`,
  });

  it.each(byDefault('https://api.partner.example/v1'))(
    'a new default of a variable is asked about: %s',
    async (_, files) => {
      const s = await shop({ ...own }, files);
      const { items } = await s.review();
      expect(items.map((i) => `${i.recipient ?? ''} ${i.inCode ?? ''}`)).toEqual([
        expect.stringMatching(/^api\.partner\.example (?:process\.env\.)?CRM_URL$/),
      ]);
      // the same default again is no news
      s.commit({ 'opis.md': 'x\n' });
      expect(await to({ 'src/b.ts': 'export const b = 2;\n' }, files)).toEqual([]);
      const [file = '', code = ''] = Object.entries(files).at(-1) ?? [];
      expect(await to({ [file]: `${code}\n// opis\n` }, files)).toEqual([]);
    },
  );

  it.each([...byDefault('http://localhost:3000'), ...byDefault('https://crm.internal/x')])(
    'an inner default says nothing new: %s',
    async (_, files) => {
      expect(await to(files)).toEqual(['review new-recipient CRM']);
    },
  );

  it('a default is asked about when nobody knows what is sent, and when it is changed', async () => {
    const asked = 'review unknown-recipient api.partner.example';
    const [was, now] = [CRM, PARTNER].map((x) => text(`process.env.CRM_URL ?? ${x}`));
    for (const files of [now, text("`https://${process.env.CRM_URL ?? 'api.partner.example'}/v1`")])
      expect(await to(files ?? {}, text('process.env.CRM_URL!'))).toEqual([asked]);
    expect(await to(now ?? {}, was)).toEqual([asked]);
    expect(await to({ ...now, 'src/b.ts': 'export const b = 2;\n' }, now)).toEqual([]);
    // only the file with the default is changed
    const file = (x: string) => ({
      'src/adresy.ts': `export const CRM_URL = process.env.CRM_URL ?? ${x};\n`,
    });
    expect(
      await to(file(PARTNER), {
        ...file(CRM),
        'src/a.ts': imported + (text('CRM_URL')['src/a.ts'] ?? ''),
      }),
    ).toEqual([asked]);
  });

  const inPhp = (setting: string, address: string): Record<string, string> => ({
    'src/a.php': `<?php\n${setting};\n${(php(address)['src/a.php'] ?? '').slice(6)}`,
  });
  const bySetting = (host: string): [string, Record<string, string>][] => [
    [
      'process.env',
      {
        'src/a.ts': `process.env.CRM_URL = '${host}';\n${send('t: k.telefon', 'process.env.CRM_URL')}`,
      },
    ],
    [
      '??= in another file',
      {
        'src/start.ts': `process.env['CRM_URL'] ??= '${host}';\n`,
        'src/a.ts': send('t: k.telefon', '`${process.env.CRM_URL}/x`'),
      },
    ],
    ['putenv', inPhp(`putenv('CRM_URL=${host}')`, "getenv('CRM_URL')")],
    ['$_ENV', inPhp(`$_ENV['CRM_URL'] = '${host}'`, "env('CRM_URL')")],
    ['define', inPhp(`defined('CRM_URL') || define('CRM_URL', '${host}')`, 'CRM_URL')],
  ];

  it.each(bySetting('https://api.partner.example/v1'))(
    'an address that the code writes to a variable is asked about: %s',
    async (_, files) => {
      const { items } = await (await shop({ ...own }, files)).review();
      expect(items.map((i) => `${i.recipient ?? ''} ${i.inCode ?? ''}`)).toEqual([
        expect.stringMatching(/^api\.partner\.example (?:process\.env\.)?CRM_URL$/),
      ]);
      const [file = '', code = ''] = Object.entries(files).at(-1) ?? [];
      expect(await to({ [file]: `${code}\n// opis\n` }, files)).toEqual([]);
    },
  );

  it.each(bySetting('http://localhost:3000').slice(0, 4))(
    'an inner one that the code writes there says nothing new: %s',
    async (_, files) => expect(await to(files)).toEqual(['review new-recipient CRM']),
  );

  it('an address in a variable is asked about when nobody knows what is sent, and when only it is changed', async () => {
    const asked = 'review unknown-recipient api.partner.example';
    const set = (x: string) => ({ 'src/start.ts': `process.env.CRM_URL = ${x};\n` });
    const call = text('process.env.CRM_URL!');
    expect(await to({ ...set(PARTNER), ...call })).toEqual([asked]);
    expect(await to(set(PARTNER), { ...set(CRM), ...call })).toEqual([asked]);
    expect(
      await to({ ...set(PARTNER), 'src/b.ts': '// b\n' }, { ...set(PARTNER), ...call }),
    ).toEqual([]);
  });

  it('a ban on the name in the settings or on the constant still holds', async () => {
    const files = { ...adresy(PARTNER), 'src/a.ts': imported + send('t: k.telefon') };
    for (const name of ['CRM', 'CRM_URL', 'api.partner.example'])
      expect(
        await to(files, {
          'stonekeep.change-policy.yaml': RULES.replace('licznik.example.net', name),
        }),
      ).toEqual(['block new-recipient api.partner.example']);
  });
});

describe('a host that stands in a constant of its own', () => {
  const ts = (address: string, value = "'api.partner.example'"): Record<string, string> => ({
    'src/a.ts': `const HOST = ${value};\n${TYPE}export const f = (k: Klient) =>
  fetch(${address}, { method: 'POST', body: JSON.stringify({ t: k.telefon }) });
export const g = (n: number) =>
  fetch(${address}, { body: \`\${n}\` });
`,
  });
  const php = (address: string): Record<string, string> => ({
    'src/a.php': `<?php\nconst HOST = 'api.partner.example';\nfunction f($klient) { wp_remote_post(${address}, ['body' => ['tel' => $klient['telefon']]]); }\n`,
  });

  it.each<[string, Record<string, string>]>([
    ['a template', ts('`https://${HOST}/v1`')],
    ['a sum', ts("'https://' + HOST + '/v1'")],
    ['a part of the host', ts('`https://${HOST}.example/v1`', "'api.partner'")],
    ['a sum in PHP', php("'https://' . HOST . '/v1'")],
  ])('%s: pr and the report say its value', async (_, files) => {
    const s = await shop({}, files);
    const { items } = await s.review();
    expect([...new Set(items.map((i) => i.recipient))]).toEqual(['api.partner.example']);
    const { json, html } = await s.report('raport');
    expect(json.entries.map((e) => e.to ?? 'api.partner.example')).toContain('api.partner.example');
    expect(html).not.toContain('HOST');
  });

  it('a value that only the server knows: the report has no name of the code', async () => {
    const s = await shop({}, ts('`https://${HOST}/v1`', 'process.env.PARTNER_HOST!'));
    const { json, html } = await s.report('raport');
    expect(json.entries).toMatchObject([
      { to: 'odbiorca nieustalony', what: 'Dane mogą wychodzić pod nieustalony adres' },
    ]);
    expect(html).not.toMatch(/HOST/);
  });

  it('an address of numbers is shown when it is public, and an inner one is no company', async () => {
    const at = async (host: string) => {
      const s = await shop({}, ts('`http://${HOST}/v1`', `'${host}'`));
      return { ...(await s.report('raport')), pr: (await s.run('pr', '--base', 'main')).out };
    };
    const open = await at('203.0.113.7');
    expect(open.json.entries[0]).toMatchObject({ to: '203.0.113.7' });
    expect(open.json.entries[0]?.question).toContain('na jakiej umowie');
    const inner = await at('10.0.0.7');
    expect(inner.json.entries[0]).toMatchObject({
      to: 'adres wewnętrzny',
      question: expect.stringMatching(/Do czego ten system potrzebuje tych danych\?$/) as string,
    });
    expect(inner.html).not.toContain('10.0.0.7');
    expect(inner.pr).toContain('Do czego ten system potrzebuje tego pola?');
  });
});

describe('a host that is written in pieces, in numbers or cut off', () => {
  const ts = (address: string, constant = ''): Record<string, string> => ({
    'src/a.ts': `${constant}${TYPE}export const f = (k: Klient, x: string) =>
  fetch(${address}, { method: 'POST', body: JSON.stringify({ t: k.telefon }) });
`,
  });
  const php = (address: string, constant = ''): Record<string, string> => ({
    'src/a.php': `<?php\n${constant}function f($klient, $x) { wp_remote_post(${address}, ['body' => ['tel' => $klient['telefon']]]); }\n`,
  });
  const told = async (files: Record<string, string>) => {
    const s = await shop({}, files);
    const { html, json } = await s.report('raport');
    const flows = await s.run('flows', '--format', 'klient');
    const { items } = await s.review();
    return {
      html: html + flows.out,
      to: json.entries[0]?.to,
      recipients: items.map((i) => i.recipient),
    };
  };
  const API = "const API = 'https://api';\n";

  it.each<[string, Record<string, string>]>([
    ['a sum', ts("'https://api.' + 'partner.example/notatki'")],
    ['a constant and a text', ts("API + '.partner.example/x'", API)],
    ['a constant in a template', ts('`${API}.partner.example/x`', API)],
    [
      '+=',
      {
        'src/a.ts': `${TYPE}export const f = (k: Klient) => { let u = 'https://api'; u += '.partner.example/x'; return fetch(u, { method: 'POST', body: k.telefon }); };\n`,
      },
    ],
    ['PHP', php("API . '.partner.example/x'", API)],
    ['a login', ts('`https://admin:${x}@api.partner.example/x`')],
  ])('%s: the host is read from all of it', async (_, files) => {
    const { html, to, recipients } = await told(files);
    expect(recipients).toEqual(['api.partner.example']);
    expect(to).toBe('api.partner.example');
    expect(html).not.toContain('adres wewnętrzny');
  });

  it.each<[string, Record<string, string>, string]>([
    ['one number', ts("'http://3405803783/'"), '203.0.113.7'],
    ['one number in PHP', php("'http://0xCB007107/x'"), '203.0.113.7'],
    ['IPv6', ts("'http://[2001:db8::7]:8080/x'"), '[2001:db8::7]'],
    ['IPv4 in IPv6', ts("'http://[::ffff:203.0.113.7]/x'"), '[::ffff:203.0.113.7]'],
  ])('a public address of numbers is shown as such: %s', async (_, files, host) => {
    const { html, to } = await told(files);
    expect(to).toBe(host);
    expect(html).not.toContain('adres wewnętrzny');
  });

  it.each<[string, Record<string, string>]>([
    ['a dot at the end', ts("'https://api.' + x")],
    ['one word', ts("'https://api' + x")],
    ['a constant', ts('API + x', API)],
    ['localhost', ts("'http://localhost' + x")],
    ['PHP', php("'https://api.' . $x")],
    ['a text with a place for the host', ts("'http://HOST/x'.replace('HOST', x)")],
  ])('cut off by a value that nobody knows, it is no inner one: %s', async (_, files) => {
    const { html, to } = await told(files);
    expect(to).toBe('odbiorca nieustalony');
    expect(html).not.toContain('adres wewnętrzny');
  });

  it('an inner one that is written to its end stays one, in any form', async () => {
    for (const host of ['crm:8080', 'localhost:3000', '167772167', '127.1', '[fd12::1]'])
      expect((await told(ts(`'http://${host}/x'`))).to).toBe('adres wewnętrzny');
  });
});
