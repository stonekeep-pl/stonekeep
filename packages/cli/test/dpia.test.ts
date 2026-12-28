/**
 * `stonekeep dpia`: the pre-check, the answers of people, the document, and above all the check that
 * says which answer is older than the project. Every scenario starts from the finished assessment of the
 * example shop and changes the data map or the record the way a release would.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Interrupted } from '../src/hint.js';
import { main, type Io } from '../src/index.js';

const example = fileURLToPath(
  new URL('../../../examples/sklep-rumianek/projekt/', import.meta.url),
);
const A = 'zlecenia-nfz';
let dir: string;

/** The day of the command; the example was answered on 2026-12-21. */
let day: string;
/** What a person types on a terminal, line by line. Without it the command runs as in a pipe. */
let typed: string[] | undefined;
let asked: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-dpia-'));
  cpSync(example, dir, { recursive: true });
  day = '2027-02-01';
  typed = undefined;
  asked = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function dpia(...argv: string[]) {
  let out = '';
  let err = '';
  const lines = typed;
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (err += t),
    cwd: dir,
    env: {},
    ...(lines !== undefined
      ? {
          ask: (question: string) => {
            asked.push(question);
            const answer = lines.shift();
            // the end of what was typed is Ctrl+C
            return answer === undefined
              ? Promise.reject(new Interrupted())
              : Promise.resolve(answer);
          },
        }
      : {}),
  };
  const code = await main(['dpia', ...argv, '--date', day], io);
  return { code, out, err };
}

interface Item {
  key: string;
  state: 'ok' | 'brak' | 'nieaktualne' | 'do-potwierdzenia';
  why: string[];
}
interface Checked {
  code: number;
  state: string;
  items: Item[];
  notes: string[];
  keys: (state: Item['state']) => string[];
  why: (key: string) => string;
}
async function check(activity = A, ...more: string[]): Promise<Checked> {
  const r = await dpia('sprawdz', activity, '--json', ...more);
  const json = JSON.parse(r.out) as {
    exitCode: number;
    activities: { state: string; items: Item[]; notes: string[] }[];
  };
  const [a] = json.activities;
  if (a === undefined) throw new Error('no activity in the answer');
  expect(json.exitCode).toBe(r.code);
  return {
    code: r.code,
    state: a.state,
    items: a.items,
    notes: a.notes,
    keys: (state) =>
      a.items
        .filter((i) => i.state === state)
        .map((i) => i.key)
        .sort(),
    why: (key) => (a.items.find((i) => i.key === key)?.why ?? []).join('\n'),
  };
}

interface MapField {
  id: string;
  entity: string;
  field: string;
  category: string;
  [key: string]: unknown;
}
function map(change: (fields: MapField[]) => MapField[]): void {
  const path = join(dir, 'stonekeep-datamap.json');
  const json = JSON.parse(readFileSync(path, 'utf8')) as { fields: MapField[] };
  json.fields = change(json.fields);
  writeFileSync(path, JSON.stringify(json, null, 2));
}
const column = (entity: string, field: string, category: string): MapField => ({
  id: `${entity}.${field}`,
  entity,
  field,
  category,
  rule: 'test',
  confidence: 0.9,
  source: 'sql',
  location: { file: 'migracje/002.sql', line: 3 },
});
function ropa(change: (text: string) => string): void {
  const path = join(dir, 'stonekeep.ropa.yaml');
  const before = readFileSync(path, 'utf8');
  const after = change(before);
  expect(after, 'the record was not changed').not.toBe(before);
  writeFileSync(path, after);
}
const NFZ = '      - Narodowy Fundusz Zdrowia\n';
/** The fingerprint of the code as `stonekeep flows --format json` writes it today. */
async function codeNow(): Promise<unknown> {
  const { sources } = JSON.parse(await flowsNow()) as { sources?: { digest?: string } };
  expect(sources?.digest).toMatch(/^[0-9a-f]{64}$/);
  return sources;
}
/** The report of `stonekeep flows --format json`, as the command prints it. */
async function flowsNow(): Promise<string> {
  const config = join(dir, 'stonekeep.config.json');
  const json = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
  if (json['flows'] === undefined)
    writeFileSync(
      config,
      JSON.stringify({ ...json, flows: { organization: 'rumianek', project: 'sklep' } }),
    );
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  // 2 is the code of a report that read no file of code: the shop of the example has none at first
  expect(await main(['flows', '--format', 'json'], io)).toBeLessThanOrEqual(2);
  expect(err).not.toContain('error:');
  return out;
}
const answers = (): string => readFileSync(join(dir, 'stonekeep.dpia.yaml'), 'utf8');

describe('stonekeep dpia: help and wrong use', () => {
  it('prints Polish help; a bare call, an unknown command and an unknown option are mistakes', async () => {
    const help = await dpia('--help');
    expect(help.code).toBe(0);
    expect(help.out).toContain('Użycie:');
    expect(help.out).not.toMatch(/[—–]/);
    expect((await dpia('cokolwiek')).code).toBe(2);
    expect((await dpia('sprawdz', '--nie-ma-takiej')).code).toBe(2);
  });

  it('needs the record of processing, an activity that exists and a role that is no address', async () => {
    const unknown = await dpia('pytania', 'nie-ma');
    expect(unknown).toMatchObject({ code: 2 });
    expect(unknown.err).toContain('zamowienia, zlecenia-nfz, newsletter');
    const address = await dpia('odpowiedz', A, 'opis', 'tekst', '--role', 'jan@example.com');
    expect(address.code).toBe(2);
    expect((await dpia('odpowiedz', A, 'opis', 'tekst')).code).toBe(2);
    const mail = await dpia('odpowiedz', A, 'opis', 'pisz na jan@example.com', '--role', 'IOD');
    expect(mail).toMatchObject({ code: 2 });
    expect(mail.err).toContain('bez adresów e-mail');
    rmSync(join(dir, 'stonekeep.ropa.yaml'));
    const none = await dpia('sprawdz');
    expect(none.code).toBe(2);
    expect(none.err).toContain('stonekeep ropa --init');
  });

  it('a broken file of answers is an error, never an empty assessment', async () => {
    writeFileSync(join(dir, 'stonekeep.dpia.yaml'), 'version: 1\nassessments: [\n');
    expect((await dpia('sprawdz')).code).toBe(2);
    writeFileSync(
      join(dir, 'stonekeep.dpia.yaml'),
      `version: 1\nassessments:\n  ${A}:\n    answers:\n      opis: { text: x, by: IOD, on: 2026-12-21, facts: 7 }\n`,
    );
    const lost = await dpia('sprawdz');
    expect(lost.code).toBe(2);
    expect(lost.err).toContain('wskazuje stan faktów, którego w pliku nie ma');
  });
});

describe('stonekeep dpia: is an assessment needed', () => {
  beforeEach(() => rmSync(join(dir, 'stonekeep.dpia.yaml')));

  it('takes one answer from the data map and asks a person for the others', async () => {
    const first = await dpia('wstepna', A, '--json');
    const [r] = JSON.parse(first.out) as {
      outcome: string;
      indicated: string[];
      unanswered: string[];
    }[];
    expect(r?.outcome).toBe('brak-odpowiedzi');
    expect(r?.indicated).toEqual(['uodo-4', 'wp248-4']);
    expect(r?.unanswered).toHaveLength(13);
    expect((await dpia('sprawdz')).code).toBe(4);
  });

  it('large scale with health data is the case of Art. 35(3)(b); two distinct criteria point to it too', async () => {
    await dpia('kryterium', A, 'osoby-wymagajace-ochrony', 'tak', '--role', 'kierownik sklepu');
    expect((await dpia('wstepna', A)).out).toContain('spełnione różne kryteria: 2');
    const scale = await dpia('kryterium', A, 'duza-skala', 'tak', '--role', 'kierownik sklepu');
    expect(scale.out).toContain('wskazuje na potrzebę oceny skutków');
    expect(scale.out).toContain('art. 35 ust. 3 lit. b');
  });

  it('criteria of the list and of the guidelines are counted together, and the same criterion once', async () => {
    const Z = 'zamowienia';
    // one criterion that is in both sources is one criterion
    await dpia('kryterium', Z, 'ocena', 'tak', '--role', 'kierownik sklepu');
    await dpia('kryterium', Z, 'pozostale', 'nie', '--role', 'kierownik sklepu');
    const one = await dpia('wstepna', Z, '--json');
    const [same] = JSON.parse(one.out) as { outcome: string; indicated: string[] }[];
    expect(same?.indicated).toEqual(['uodo-1', 'wp248-1']);
    expect(same?.outcome).toBe('nie-wskazuje');
    expect((await dpia('wstepna', Z)).out).toContain(
      'to samo w wykazie i w wytycznych liczy się raz',
    );
    // one of the list alone and one of the guidelines alone are two
    await dpia('kryterium', Z, 'ocena', 'nie', '--role', 'kierownik sklepu');
    await dpia('kryterium', Z, 'lokalizacja', 'tak', '--role', 'kierownik sklepu');
    await dpia('kryterium', Z, 'monitorowanie', 'tak', '--role', 'kierownik sklepu');
    const two = await dpia('wstepna', Z, '--json');
    const [apart] = JSON.parse(two.out) as { outcome: string; indicated: string[] }[];
    expect(apart?.indicated).toEqual(['uodo-12', 'wp248-3']);
    expect(apart?.outcome).toBe('wskazuje');
  });

  it('says "nie wskazuje" only when every question has an answer; "nie ustalono" is none', async () => {
    await dpia('kryterium', 'newsletter', 'pozostale', 'nie', '--role', 'IOD');
    expect((await dpia('wstepna', 'newsletter')).out).toContain('nie wskazuje na potrzebę');
    const open = await dpia(
      'kryterium',
      'newsletter',
      'duza-skala',
      'nie-ustalono',
      '--role',
      'IOD',
    );
    expect(open.out).toContain('brak odpowiedzi');
  });

  it('a "no" of a person does not outweigh a health column of the data map', async () => {
    await dpia('kryterium', A, 'dane-wrazliwe', 'nie', '--role', 'IOD');
    const r = await dpia('wstepna', A);
    expect(r.out).toContain('[tak] dane-wrazliwe');
    expect(r.out).toContain('liczy się mapa');
  });

  it('the decision is of a person and needs a reason; one against the indication is said aloud', async () => {
    expect((await dpia('potrzeba', A, 'nie', '--role', 'IOD')).code).toBe(2);
    await dpia('kryterium', A, 'duza-skala', 'tak', '--role', 'IOD');
    const no = await dpia(
      'potrzeba',
      A,
      'nie',
      '--role',
      'właściciel sklepu',
      '--reason',
      'bo tak',
    );
    expect(no.code).toBe(0);
    expect(no.err).toContain('wstępna ocena wskazuje na potrzebę');
  });
});

describe('stonekeep dpia: the document', () => {
  it('cannot be closed, and does not say "zakończona", while a required answer is missing', async () => {
    rmSync(join(dir, 'stonekeep.dpia.yaml'));
    await dpia('potrzeba', A, 'tak', '--role', 'właściciel sklepu', '--reason', 'dane o zdrowiu');
    const close = await dpia('zakoncz', A, '--role', 'właściciel');
    expect(close.code).toBe(4);
    expect(close.err).toContain('Niezbędność i proporcjonalność (brak odpowiedzi)');
    expect(close.err).toContain('Konsultacja z inspektorem ochrony danych');
    expect(answers()).not.toContain('decision:\n      by');
    const doc = await dpia('dokument', A);
    expect(doc.out).toContain('Wersja robocza: brakuje odpowiedzi');
    expect(doc.out.indexOf('## W skrócie')).toBeLessThan(doc.out.indexOf('## Otwarte pytania'));
    expect(doc.out).not.toMatch(/Ocena zakończona/);
    expect(doc.out.indexOf('## Otwarte pytania')).toBeLessThan(doc.out.indexOf('## 1.'));
    expect(doc.err).toContain('to nie jest zakończona ocena');
    expect((await dpia('sprawdz', A)).code).toBe(4);
    expect((await dpia('sprawdz', A, '--tylko-zmiany')).code).toBe(0);
  });

  it('a decision written into the file by hand over a missing answer does not count', async () => {
    writeFileSync(
      join(dir, 'stonekeep.dpia.yaml'),
      answers().replace(/\n {6}niezbednosc:\n(?: {8}.*\n)+/, '\n'),
    );
    const doc = await dpia('dokument', A);
    expect(doc.out).not.toContain('**Ocena zakończona.**');
    expect(doc.out).toContain('Decyzja wymaga potwierdzenia');
    expect((await check()).code).toBe(1);
  });

  it('keeps facts apart from judgements, names the scale and the sources', async () => {
    const doc = (await dpia('dokument', A)).out;
    for (const part of [
      '## 2. Opis przetwarzania (art. 35 ust. 7 lit. a RODO)',
      '## 3. Niezbędność i proporcjonalność (art. 35 ust. 7 lit. b RODO)',
      '## 4. Ryzyko naruszenia praw lub wolności osób (art. 35 ust. 7 lit. c RODO)',
      '## 5. Środki planowane w celu zaradzenia ryzyku (art. 35 ust. 7 lit. d RODO)',
      'Inspektor ochrony danych (art. 35 ust. 2 RODO)',
      '## 7. Uprzednie konsultacje z organem nadzorczym (art. 36 ust. 1 RODO)',
      '### Fakty z projektu',
      '### Odpowiedzi ludzi',
      'Program niczego nie mnoży',
      'M.P. 2019 poz. 666',
      'nie stwierdza zgodności z RODO',
    ])
      expect(doc, part).toContain(part);
    expect(doc).toContain('zlecenia_nfz.pesel_pacjenta (migracje/001_start.sql:24)');
    expect(doc).not.toMatch(/[—–]/);
  });

  it('the page is self-contained and escapes what people wrote', async () => {
    await dpia('odpowiedz', A, 'opis', '<script>alert(1)</script> & reszta', '--role', 'IOD');
    const r = await dpia('dokument', A, '--format', 'html');
    expect(r.out).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; reszta');
    expect(r.out).not.toMatch(/<script|<link|<img|https?:\/\//);
    expect(r.out).toContain("default-src 'none'");
  });

  it('values of 3 and 3, and every severity of 4, stand beside the answer about Art. 36 and decide nothing', async () => {
    // the example has a risk of 1 and 4: it is named, and no sentence answers the question beforehand
    const before = (await dpia('dokument', A)).out;
    const part = before.slice(before.indexOf('## 7.'), before.indexOf('## 8.'));
    expect(part).toContain(
      '- waga 4, skutek nieodwracalny, także przy małym prawdopodobieństwie: Ujawnienie informacji o zdrowiu',
    );
    expect(part).not.toContain('Żadne ocenione ryzyko');
    expect(part.indexOf('Czy po zastosowaniu środków pozostaje wysokie ryzyko')).toBeLessThan(
      part.indexOf('waga 4, skutek nieodwracalny'),
    );
    const r = await dpia(
      ...['ryzyko', A, 'zdrowie', '--prawdopodobienstwo', '3', '--waga', '4'],
      ...['--srodek', 'szkolenie obsługi', '--po-prawdopodobienstwo', '3', '--po-waga', '4'],
      ...['--role', 'kierownik sklepu'],
    );
    expect(r.out).toContain('art. 36');
    const doc = (await dpia('dokument', A)).out;
    expect(doc).toContain('**Obie wartości co najmniej 3**');
    expect(doc).toContain('- obie wartości co najmniej 3: Ujawnienie informacji o zdrowiu');
    const no = await dpia(
      'konsultacje',
      A,
      'nie',
      '--role',
      'właściciel sklepu',
      '--reason',
      'nie',
    );
    expect(no.err).toContain('obie wartości co najmniej 3 (zdrowie)');
    const yes = await dpia(
      'konsultacje',
      A,
      'tak',
      '--role',
      'właściciel sklepu',
      '--reason',
      'zostaje',
    );
    expect(yes.out).toContain('konsultuje się z Prezesem UODO');
    // lines of help carry placeholders, never ready numbers a person could copy as an answer
    expect((await dpia('ryzyka', A)).out).not.toMatch(/--(po-)?(prawdopodobienstwo|waga) \d/);
    expect((await dpia('--help')).out).not.toMatch(/--(po-)?(prawdopodobienstwo|waga) \d/);
  });

  it('a risk needs both values before and after; measures cannot make it worse', async () => {
    const base = ['ryzyko', A, 'tozsamosc', '--role', 'IOD'];
    expect((await dpia(...base, '--prawdopodobienstwo', '5', '--waga', '1')).code).toBe(2);
    const worse = await dpia(
      ...base,
      ...['--prawdopodobienstwo', '1', '--waga', '1', '--srodek', 'szkolenie obsługi'],
      ...['--po-prawdopodobienstwo', '2', '--po-waga', '1'],
    );
    expect(worse.code).toBe(2);
    const own = await dpia(
      ...[
        'ryzyko',
        A,
        '--dodaj',
        'Pomylenie pacjentów o tym samym nazwisku',
        '--skutek',
        'Wyrób dostaje inna osoba',
      ],
      ...[
        '--prawdopodobienstwo',
        '2',
        '--waga',
        '3',
        '--po-prawdopodobienstwo',
        '2',
        '--po-waga',
        '3',
      ],
      ...['--role', 'kierownik sklepu'],
    );
    expect(own.code).toBe(0);
    expect((await dpia('ryzyka', A)).out).toContain('wlasne-2: Pomylenie pacjentów');
  });
});

describe('stonekeep dpia sprawdz: which answer is older than the project', () => {
  it('nothing changed: nothing is asked again', async () => {
    const r = await check();
    expect(r).toMatchObject({ code: 0, state: 'zakonczona' });
    expect(r.keys('nieaktualne')).toEqual([]);
    expect((await dpia('sprawdz')).code).toBe(0);
  });

  it('a new column of a category that was there: necessity and the risks of that category', async () => {
    map((fields) => [...fields, column('zlecenia_nfz', 'alergie', 'health')]);
    const r = await check();
    expect(r.code).toBe(1);
    expect(r.keys('nieaktualne')).toEqual([
      'niezbednosc',
      'ryzyko:dane-wrazliwe-u-odbiorcy',
      'ryzyko:zdrowie',
      'tajemnica',
    ]);
    expect(r.why('niezbednosc')).toContain(
      'nowa kolumna zlecenia_nfz.alergie w kategorii, która już tu była',
    );
    expect(r.keys('do-potwierdzenia')).toEqual(['decyzja', 'iod', 'konsultacje', 'stanowisko']);
    expect(r.keys('ok')).toEqual(
      expect.arrayContaining([
        ...['opis', 'skala', 'prawa', 'opinie-osob', 'potrzeba', 'drogi', 'inne-ryzyka'],
        ...['ryzyko:tozsamosc', 'ryzyko:nieuprawniony-dostep', 'ryzyko:utrata-danych'],
      ]),
    );
    expect(r.keys('brak')).toEqual([]);
  });

  it('a new category of data: the description, the general risks, and a risk nobody has assessed', async () => {
    map((fields) => [...fields, column('zlecenia_nfz', 'numer_rachunku', 'financial')]);
    const r = await check();
    expect(r.code).toBe(1);
    expect(r.keys('nieaktualne')).toEqual([
      'drogi',
      'inne-ryzyka',
      'niezbednosc',
      'opis',
      'ryzyko:dane-wrazliwe-u-odbiorcy',
      'ryzyko:niepozadana-zmiana',
      'ryzyko:nieuprawniony-dostep',
      'ryzyko:utrata-danych',
      'ryzyko:wlasne-1',
      'skala',
    ]);
    expect(r.why('opis')).toContain('wnosi kategorię danych, której ta czynność nie miała');
    expect(r.keys('brak')).toEqual(['ryzyko:finanse']);
    expect(r.keys('ok')).toEqual(
      expect.arrayContaining(['prawa', 'ryzyko:zdrowie', 'ryzyko:tozsamosc', 'opinie-osob']),
    );
  });

  it('a new health column where there was none changes the pre-check as well', async () => {
    map((fields) => [...fields, column('zamowienia', 'choroby_przewlekle', 'health')]);
    const r = await check('zamowienia');
    expect(r).toMatchObject({ code: 1, state: 'do-przejrzenia' });
    expect(r.why('potrzeba')).toContain('doszły spełnione kryteria: uodo-4, wp248-4');
    expect((await check('newsletter')).code).toBe(0);
    expect((await check(A)).code).toBe(0);
  });

  it('a new recipient: who gets the data, the rights of people, the risks of disclosure', async () => {
    ropa((t) => t.replace(NFZ, `${NFZ}      - Biuro rachunkowe\n`));
    const r = await check();
    expect(r.code).toBe(1);
    expect(r.keys('nieaktualne')).toEqual([
      'drogi',
      'inne-ryzyka',
      'opis',
      'prawa',
      'ryzyko:dane-wrazliwe-u-odbiorcy',
      'ryzyko:nieuprawniony-dostep',
      'ryzyko:tozsamosc',
      'ryzyko:wlasne-1',
      'ryzyko:zdrowie',
      'tajemnica',
    ]);
    expect(r.why('prawa')).toBe('nowy odbiorca danych: Biuro rachunkowe');
    expect(r.keys('ok')).toEqual(
      expect.arrayContaining([
        ...['niezbednosc', 'skala', 'opinie-osob', 'potrzeba'],
        ...['ryzyko:niepozadana-zmiana', 'ryzyko:utrata-danych'],
      ]),
    );
  });

  it('a recipient in the decision about one field counts like one in the record', async () => {
    writeFileSync(
      join(dir, 'stonekeep.policy.yaml'),
      'version: 1\nfields:\n  zlecenia_nfz.pesel_pacjenta:\n    recipients: [firma windykacyjna]\n',
    );
    const r = await check();
    expect(r.code).toBe(1);
    expect(r.why('ryzyko:tozsamosc')).toBe('nowy odbiorca danych: firma windykacyjna');
  });

  it('a recipient removed: the same parts, and the reason says that it is gone', async () => {
    ropa((t) => t.replace(NFZ, ''));
    const r = await check();
    expect(r.code).toBe(1);
    expect(r.keys('nieaktualne')).toEqual([
      'drogi',
      'inne-ryzyka',
      'opis',
      'prawa',
      'ryzyko:dane-wrazliwe-u-odbiorcy',
      'ryzyko:nieuprawniony-dostep',
      'ryzyko:tozsamosc',
      'ryzyko:wlasne-1',
      'ryzyko:zdrowie',
      'tajemnica',
    ]);
    expect(r.why('opis')).toBe('odbiorcy Narodowy Fundusz Zdrowia nie ma już wśród odbiorców');
    expect(r.keys('ok')).toContain('niezbednosc');
  });

  it('a renamed table with the same columns makes no answer older, and is said', async () => {
    map((fields) =>
      fields.map((f) =>
        f.entity === 'zlecenia_nfz'
          ? { ...f, entity: 'zlecenia_wyroby', id: `zlecenia_wyroby.${f.field}` }
          : f,
      ),
    );
    ropa((t) => t.replace('entities: [zlecenia_nfz]', 'entities: [zlecenia_wyroby]'));
    const r = await check();
    expect(r).toMatchObject({ code: 0, state: 'zakonczona' });
    expect(r.notes).toEqual(['tabela zlecenia_nfz nazywa się teraz zlecenia_wyroby']);
    expect((await dpia('dokument', A)).out).toContain('**Ocena zakończona warunkowo');
  });

  it('a renamed table that also got a column is a rename and one new column, not a new table', async () => {
    map((fields) => [
      ...fields.map((f) =>
        f.entity === 'zlecenia_nfz'
          ? { ...f, entity: 'zlecenia_wyroby', id: `zlecenia_wyroby.${f.field}` }
          : f,
      ),
      column('zlecenia_wyroby', 'alergie', 'health'),
    ]);
    ropa((t) => t.replace('entities: [zlecenia_nfz]', 'entities: [zlecenia_wyroby]'));
    const r = await check();
    expect(r.keys('nieaktualne')).toEqual([
      'niezbednosc',
      'ryzyko:dane-wrazliwe-u-odbiorcy',
      'ryzyko:zdrowie',
      'tajemnica',
    ]);
    expect(r.why('niezbednosc')).toBe(
      'nowa kolumna zlecenia_wyroby.alergie w kategorii, która już tu była: „Dane dotyczące zdrowia (art. 9 RODO)”',
    );
    expect(r.notes).toEqual(['tabela zlecenia_nfz nazywa się teraz zlecenia_wyroby']);
  });

  it('a table that left and another one that came with other columns is not a rename', async () => {
    map((fields) => [
      ...fields.filter((f) => f.entity !== 'zlecenia_nfz'),
      column('recepty', 'pesel_pacjenta', 'government_id'),
      column('recepty', 'lek', 'health'),
      column('recepty', 'lekarz', 'identity'),
      column('recepty', 'dawkowanie', 'health'),
    ]);
    ropa((t) => t.replace('entities: [zlecenia_nfz]', 'entities: [recepty]'));
    const r = await check();
    expect(r.notes).toEqual([]);
    expect(r.keys('nieaktualne')).toEqual(expect.arrayContaining(['opis', 'skala', 'prawa']));
  });

  it('a column renamed by a person in the data map is the same column', async () => {
    const path = join(dir, 'stonekeep-datamap.json');
    const json = JSON.parse(readFileSync(path, 'utf8')) as {
      version: number;
      fields: MapField[];
      renamed?: Record<string, { from: string; on: string }>;
    };
    json.fields = json.fields.map((f) =>
      f.id === 'zlecenia_nfz.pesel_pacjenta'
        ? { ...f, field: 'pesel', id: 'zlecenia_nfz.pesel' }
        : f,
    );
    writeFileSync(path, JSON.stringify(json));
    expect((await check()).keys('nieaktualne')).toContain('ryzyko:tozsamosc');
    json.version = 2;
    json.renamed = {
      'zlecenia_nfz.pesel': { from: 'zlecenia_nfz.pesel_pacjenta', on: '2027-01-15' },
    };
    writeFileSync(path, JSON.stringify(json));
    expect(await check()).toMatchObject({ code: 0, state: 'zakonczona' });
  });

  it('an activity split in two: the old assessment says where its fields are, nothing moves by itself', async () => {
    ropa((t) =>
      t
        .replace(
          / {2}- id: zlecenia-nfz\n {4}name: .*\n/,
          '  - id: zlecenia-wydanie\n    name: Wydanie wyrobu na zlecenie\n',
        )
        .replace(
          '    entities: [zlecenia_nfz]\n',
          '    fields: [zlecenia_nfz.pesel_pacjenta, zlecenia_nfz.imie_nazwisko_pacjenta]\n',
        )
        .replace(
          '  - id: newsletter',
          `  - id: zlecenia-rozliczenie
    name: Rozliczenie refundacji z NFZ
    purposes: [rozliczenie refundacji]
    legalBasis: [legal_obligation]
    specialCategoryConditions: [health_care]
    dataSubjects: [pacjenci]
    fields: [zlecenia_nfz.pesel_pacjenta, zlecenia_nfz.rozpoznanie_choroby]
    recipients: [Narodowy Fundusz Zdrowia]
    retention: 5 lat (przykład)
  - id: newsletter`,
        ),
    );
    const all = await dpia('sprawdz');
    expect(all.code).toBe(1);
    expect(all.out).toContain('Czynności zlecenia-nfz nie ma już w rejestrze');
    expect(all.out).toContain('zlecenia-wydanie (2), zlecenia-rozliczenie (2)');
    expect(all.out).toContain('stonekeep dpia przenies zlecenia-nfz <nowa>');
    // the new activities have no answers of their own
    expect((await check('zlecenia-rozliczenie')).state).toBe('przed-decyzja');

    expect((await dpia('przenies', A, 'zlecenia-wydanie', '--role', 'IOD')).code).toBe(0);
    const moved = await check('zlecenia-wydanie');
    expect(moved.code).toBe(1);
    expect(moved.why('niezbednosc')).toContain(
      'kolumny zlecenia_nfz.rozpoznanie_choroby („Dane dotyczące zdrowia (art. 9 RODO)”) nie ma już w tej czynności; jest teraz w czynności: zlecenia-rozliczenie; była ostatnią kolumną tej kategorii',
    );
    expect(moved.why('potrzeba')).toContain('odpadły kryteria: uodo-4, wp248-4');
    // the opinion of the officer and the decision were given for another activity
    expect(moved.keys('brak')).toEqual(['decyzja', 'inne-ryzyka', 'iod', 'konsultacje']);
    expect((await dpia('dokument', 'zlecenia-wydanie')).out).toContain(
      'Odpowiedzi przeniesiono z oceny czynności `zlecenia-nfz`',
    );
    expect((await dpia('przenies', A, 'zlecenia-wydanie', '--role', 'IOD')).code).toBe(2);
    expect((await dpia('usun', 'newsletter')).code).toBe(2);
    expect((await dpia('usun', A)).code).toBe(0);
    expect((await dpia('sprawdz', 'zlecenia-wydanie', '--tylko-zmiany')).code).toBe(1);
  });

  it('an activity that keeps its name and gives fields to a new one says where they went', async () => {
    ropa((t) =>
      t
        .replace(
          '    entities: [zlecenia_nfz]\n',
          '    fields: [zlecenia_nfz.pesel_pacjenta, zlecenia_nfz.rozpoznanie_choroby]\n',
        )
        .replace(
          '  - id: newsletter',
          `  - id: odbior
    name: Odbiór wyrobu przez osobę upoważnioną
    purposes: [potwierdzenie odbioru]
    legalBasis: [legal_obligation]
    dataSubjects: [osoby odbierające]
    fields: [zlecenia_nfz.imie_nazwisko_pacjenta]
    recipients: []
    retention: 5 lat (przykład)
  - id: newsletter`,
        ),
    );
    const r = await check();
    expect(r.code).toBe(1);
    expect(r.why('niezbednosc')).toContain('jest teraz w czynności: odbior');
    expect(r.keys('ok')).toEqual(
      expect.arrayContaining(['ryzyko:zdrowie', 'ryzyko:tozsamosc', 'prawa']),
    );
  });

  it('a change of the purpose or of the retention period in the record reaches the answers that rest on it', async () => {
    ropa((t) =>
      t.replace(
        'retention: 5 lat od końca roku, w którym zrealizowano',
        'retention: 10 lat od końca roku, w którym zrealizowano',
      ),
    );
    const r = await check();
    expect(r.keys('nieaktualne')).toEqual(['niezbednosc']);
    expect(r.why('niezbednosc')).toContain('okres przechowywania. Było: „5 lat');
  });

  it('looking again: confirm what still holds, answer what does not, then the officer and the decision', async () => {
    map((fields) => [...fields, column('zlecenia_nfz', 'alergie', 'health')]);
    expect((await dpia('zakoncz', A, '--role', 'właściciel sklepu')).code).toBe(4);
    await dpia(
      ...['odpowiedz', A, 'niezbednosc', 'Alergie są potrzebne do doboru wyrobu.'],
      ...['--role', 'kierownik sklepu'],
    );
    await dpia(
      ...['potwierdz', A, 'ryzyko:zdrowie', 'ryzyko:dane-wrazliwe-u-odbiorcy', 'tajemnica'],
      ...['--role', 'kierownik sklepu'],
    );
    const mid = await check();
    expect(mid.keys('nieaktualne')).toEqual([]);
    expect(mid.keys('do-potwierdzenia')).toEqual(['decyzja', 'iod', 'konsultacje', 'stanowisko']);
    expect(mid.code).toBe(1);
    expect((await dpia('zakoncz', A, '--role', 'właściciel sklepu')).code).toBe(4);
    // the advice is confirmed by the role that gave it, the decisions by the controller
    const other = await dpia('potwierdz', A, 'iod', '--role', 'właściciel sklepu');
    expect(other.code).toBe(2);
    expect(other.err).toContain('tylko ona może potwierdzić');
    expect((await dpia('potwierdz', A, 'konsultacje', '--role', 'IOD')).code).toBe(2);
    expect((await dpia('potwierdz', A, 'iod', '--role', 'IOD')).code).toBe(0);
    await dpia('potwierdz', A, 'stanowisko', 'konsultacje', '--role', 'właściciel sklepu');
    expect((await dpia('potwierdz', A, 'decyzja', '--role', 'właściciel sklepu')).code).toBe(2);
    expect((await dpia('zakoncz', A, '--role', 'właściciel sklepu')).code).toBe(0);
    expect(await check()).toMatchObject({ code: 0, state: 'zakonczona' });
    // the facts the first answers were given on stay in the file for those that still rest on them
    expect(answers()).toMatch(/facts:\n {6}- id: 1\n[\s\S]*- id: 2\n/);
    expect(answers().startsWith('# Ocena skutków')).toBe(true);
  });

  it('"it does not occur here" whose facts changed is answered anew, never confirmed', async () => {
    await dpia(
      ...['ryzyko', A, 'dane-wrazliwe-u-odbiorcy', '--nie-dotyczy'],
      ...['--reason', 'Odbiorcy dostają tylko to, co muszą.', '--role', 'kierownik sklepu'],
    );
    ropa((t) => t.replace(NFZ, `${NFZ}      - Firma kurierska\n`));
    const r = await check();
    expect(r.why('ryzyko:dane-wrazliwe-u-odbiorcy')).toContain(
      'nowy odbiorca danych: Firma kurierska',
    );
    expect(r.why('ryzyko:dane-wrazliwe-u-odbiorcy')).toContain('trzeba odpowiedzieć na nowo');
    const blanket = await dpia(
      ...['potwierdz', A, 'opis', 'prawa', 'ryzyko:dane-wrazliwe-u-odbiorcy'],
      ...['--role', 'kierownik sklepu'],
    );
    expect(blanket.code).toBe(2);
    expect(blanket.err).toContain('Tego się nie potwierdza: odpowiedz na nowo');
    // nothing of the blanket call was written: not the parts named before the refused one either
    expect((await check()).keys('nieaktualne')).toContain('opis');
  });

  it('ways of data in the code are facts when a report of flows is given, and are not guessed without it', async () => {
    const finding = {
      source: { fieldIds: ['zlecenia_nfz.rozpoznanie_choroby'] },
      sink: {
        recipient: { kind: 'application_log', name: 'logger' },
        location: { file: 'src/zlecenia.ts', line: 41, column: 3 },
      },
    };
    const coverage = { files: { ts: 4, js: 0, php: 0 }, unread: [], unsupported: [], gaps: [] };
    writeFileSync(
      join(dir, 'drogi.json'),
      JSON.stringify({ version: 2, kind: 'possible_paths', findings: [finding], coverage }),
    );
    const risks = await dpia('ryzyka', A, '--drogi', 'drogi.json');
    expect(risks.out).toContain('[?] dane-w-logach');
    expect(risks.out).toContain('zlecenia_nfz.rozpoznanie_choroby → logger (src/zlecenia.ts:41)');
    const r = await check(A, '--drogi', 'drogi.json');
    expect(r.keys('brak')).toEqual(['ryzyko:dane-w-logach']);
    await dpia(
      ...[
        'ryzyko',
        A,
        'dane-w-logach',
        '--prawdopodobienstwo',
        '3',
        '--waga',
        '3',
        '--srodek',
        'usunięto wpis z logu',
      ],
      ...[
        '--po-prawdopodobienstwo',
        '1',
        '--po-waga',
        '3',
        '--role',
        'kierownik sklepu',
        '--drogi',
        'drogi.json',
      ],
    );
    // without the report the program cannot know whether the way is still there, and says so
    const blind = await check();
    expect(blind.notes.join(' ')).toContain('dróg nie porównano');
    expect((await dpia('ryzyka', A)).out).not.toContain('[?] dane-w-logach');
    expect((await dpia('sprawdz', A, '--drogi', 'brak.json')).code).toBe(2);
    writeFileSync(
      join(dir, 'drogi.json'),
      JSON.stringify({ version: 2, kind: 'possible_paths', findings: [], coverage }),
    );
    const gone = await check(A, '--drogi', 'drogi.json');
    expect(gone.why('ryzyko:dane-w-logach')).toContain('nie ma już w kodzie');
  });

  it('no report of the code, or one that left places out, needs the answer of a person before closing', async () => {
    rmSync(join(dir, 'stonekeep.dpia.yaml'));
    await dpia('kryterium', A, 'pozostale', 'nie', '--role', 'kierownik sklepu');
    await dpia('potrzeba', A, 'tak', '--role', 'właściciel sklepu', '--reason', 'dane o zdrowiu');
    expect((await check()).keys('brak')).toContain('drogi');
    const report = (coverage: object, sources: unknown = now): void =>
      writeFileSync(
        join(dir, 'drogi.json'),
        JSON.stringify({ version: 2, kind: 'possible_paths', findings: [], coverage, sources }),
      );
    const files = { ts: 4, js: 0, php: 0 };
    const now = await codeNow();
    // a complete report answers it: nobody is asked
    report({ files, unread: [], unsupported: [], gaps: [] });
    expect((await check(A, '--drogi', 'drogi.json')).keys('brak')).not.toContain('drogi');
    // a report that could not read a query or a file says where, and the question is back
    report({
      files,
      unread: [{ file: 'src/eksport.ts', reason: 'syntax' }],
      unsupported: [],
      gaps: [
        { code: 'raw_query', count: 2, at: [{ file: 'src/raport.ts', line: 17, column: 1 }] },
        { code: 'test_file', count: 9, at: [] },
      ],
    });
    expect((await check(A, '--drogi', 'drogi.json')).keys('brak')).toContain('drogi');
    const shown = (await dpia('pytania', A, '--drogi', 'drogi.json')).out;
    expect(shown).toContain(
      'Czego raport dróg nie przeczytał: nie przeczytano pliku src/eksport.ts',
    );
    expect(shown).toContain('raw_query: 2 miejsc, np. src/raport.ts:17');
    expect(shown).not.toContain('test_file');
    expect(shown).toContain('[?] drogi: Drogi danych w kodzie, których program nie sprawdził');
    // a complete report without a fingerprint is of unknown age: the question stays
    const complete = { files, unread: [], unsupported: [], gaps: [] };
    report(complete, null);
    const unknown = await check(A, '--drogi', 'drogi.json');
    expect(unknown.keys('brak')).toContain('drogi');
    expect((await dpia('pytania', A, '--drogi', 'drogi.json')).out).toContain(
      'raport dróg danych nie ma odcisku plików',
    );
    // a report of the code of today is believed, and after a change of the code it is not
    report(complete);
    expect((await check(A, '--drogi', 'drogi.json')).keys('brak')).not.toContain('drogi');
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src', 'eksport.ts'), 'export const eksport = (): number => 1;\n');
    expect((await check(A, '--drogi', 'drogi.json')).keys('brak')).toContain('drogi');
    expect((await dpia('pytania', A, '--drogi', 'drogi.json')).out).toContain(
      'powstał dla innego stanu kodu niż dzisiejszy',
    );
    expect(await codeNow()).not.toEqual(now);
    expect(JSON.stringify(await codeNow())).not.toContain('eksport');
  });

  it('an answered question about the ways is asked again when the report is older than the code', async () => {
    // the report is the one the command writes, not one made for the test
    const write = async (): Promise<void> =>
      writeFileSync(join(dir, 'drogi.json'), await flowsNow());
    await write();
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src', 'eksport.ts'), 'export const eksport = (): number => 1;\n');
    const old = await check(A, '--drogi', 'drogi.json');
    expect(old.code).toBe(1);
    expect(old.why('drogi')).toContain('powstał dla innego stanu kodu');
    // the same report made again says nothing new, and the answer of the person is asked once more
    await write();
    expect((await check(A, '--drogi', 'drogi.json')).why('drogi')).not.toContain(
      'innego stanu kodu',
    );
  });
});

describe('stonekeep dpia: the order of the document', () => {
  it('summary, open points and all risks come before the parts; the lists of the pre-check are an annex', async () => {
    const doc = (await dpia('dokument', A)).out;
    const at = (text: string): number => {
      const i = doc.indexOf(text);
      expect(i, text).toBeGreaterThan(-1);
      return i;
    };
    const order = [
      '## W skrócie',
      '## Otwarte pytania',
      '## Ryzyka w skrócie',
      '## 1. Czy ocena skutków jest potrzebna',
      '## 4. Ryzyko naruszenia praw lub wolności osób',
      '## 8. Decyzja i następny przegląd',
      '## Załącznik: pytania i kryteria wstępnej oceny',
      '## Źródła',
    ].map(at);
    expect(order).toEqual([...order].sort((x, y) => x - y));
    expect(doc).toContain('- **Ryzyka dla osób:** 7: ocenione 7, nie występuje 0, bez oceny 0');
    expect(doc).toContain('- **Dziś obie wartości co najmniej 3:** żadne ryzyko');
    expect(doc).toContain(
      '- **Dziś waga 4 (skutek nieodwracalny):** Ujawnienie informacji o zdrowiu',
    );
    expect(doc).toContain(
      '- **Kto zdecydował i kiedy:** właściciel sklepu, 2026-12-21 (warunkowo, do 2027-03-31)',
    );
    // the rights of people belong to necessity and proportionality (WP 248 rev.01, Annex 2)
    expect(doc.slice(at('## 3.'), at('## 4.'))).toContain('### Prawa osób');
    expect(doc.slice(at('## 5.'), at('## 6.'))).not.toContain('### Prawa osób');
    expect(doc).toContain('W razie potrzeby, a przynajmniej gdy zmienia się ryzyko');
    expect(doc).toContain('czy przetwarzanie odbywa się zgodnie z oceną skutków');
    expect(doc).toContain(
      '| Dane zobaczy albo dostanie ktoś nieuprawniony | 3 / 3 | 2 / 3 | logowanie dwuetapowe do panelu;',
    );
    // section 1 names the criteria that are met, with the source, and not the other twenty-two
    const first = doc.slice(at('## 1.'), at('## 2.'));
    expect(first).toContain(
      '- Dane wrażliwe lub dane o wysoce osobistym charakterze (wytyczne WP 248 rev.01, 4)',
    );
    expect(first).not.toContain('Przetwarzanie danych genetycznych');
    // who answered is said once above the table, not in fourteen rows
    const annex = doc.slice(at('## Załącznik'));
    expect(annex).toContain(
      'Wszystkie odpowiedzi ludzi w tej tabeli: kierownik sklepu, 2026-12-21.',
    );
    expect(annex.match(/kierownik sklepu, 2026-12-21/g)).toHaveLength(1);
    expect(annex).toContain('| nie | około 400 zleceń rocznie, jeden sklep |');
  });

  it('on the page every cell carries the heading of its column, for a narrow screen', async () => {
    const html = (await dpia('dokument', A, '--format', 'html')).out;
    expect(html).toContain('<td data-l="Po środkach">2 / 3</td>');
    expect(html).toContain('<td data-l="Odpowiedź">nie</td>');
    expect(html).toContain('content:attr(data-l)');
    expect(html.indexOf('id="s-sum"')).toBeLessThan(html.indexOf('id="s-need"'));
    expect(html.indexOf('id="s-annex"')).toBeGreaterThan(html.indexOf('id="s-dec"'));
    expect(html).toContain('tr{break-inside:avoid');
  });
});

describe('stonekeep dpia: measures with a deadline, and the day of the next review', () => {
  // the example has one measure that is not in place yet: until 2027-03-31, role "programista"
  const PLANNED = 'szyfrowanie kolumny z numerem PESEL';

  it('a measure that is not in place yet has a deadline and a role, and the risk two values', async () => {
    const lost = await dpia('ryzyko', A, 'tozsamosc', '--termin', '2027-03-31', '--role', 'IOD');
    expect(lost.code).toBe(2);
    expect(lost.err).toContain('--termin dotyczy środka');
    const base = ['ryzyko', A, 'zdrowie', '--role', 'kierownik sklepu'];
    const past = await dpia(
      ...[...base, '--srodek', 'szkolenie', '--termin', '2027-01-01', '--odpowiada', 'kadry'],
    );
    expect(past.code).toBe(2);
    expect(past.err).toContain('już minął');
    const nobody = await dpia(...base, '--srodek', 'szkolenie', '--termin', '2027-06-01');
    expect(nobody.code).toBe(2);
    expect(nobody.err).toContain('potrzebuje terminu i roli');
    const digits = await dpia(...base, '--srodek', '12345');
    expect(digits.code).toBe(2);
    expect(digits.err).toContain('nie nazywa środka');
    // a measure that does not work yet lowers nothing today: the value of today has to be said
    const planned = ['--srodek', 'szkolenie', '--termin', '2027-06-01', '--odpowiada', 'kadry'];
    const blind = await dpia(...base, '--srodek', 'widok tylko w zleceniu', ...planned);
    expect(blind.code).toBe(2);
    expect(blind.err).toContain('--dzis-prawdopodobienstwo <1-4> --dzis-waga <1-4>');
    const lower = await dpia(
      ...[...base, ...planned, '--dzis-prawdopodobienstwo', '1', '--dzis-waga', '4'],
    );
    expect(lower.code).toBe(2);
    expect(lower.err).toContain('Żaden środek jeszcze nie działa');
    expect(answers()).toContain(
      `- text: ${PLANNED}\n            owner: programista\n            due: 2027-03-31`,
    );
    const r = await dpia('sprawdz', A);
    expect(r.code).toBe(0);
    expect(r.out).toContain('zakończona warunkowo: środki w toku jeszcze nie działają');
    expect(r.out).toContain(
      `Środki w toku, jeszcze nie działają (1): ${PLANNED}, do 2027-03-31, programista`,
    );
    const doc = (await dpia('dokument', A)).out;
    expect(doc).toContain(
      '- **Środki w toku:** 1, jeszcze nie działają; najbliższy termin 2027-03-31',
    );
    expect(doc).toContain(`${PLANNED} (w toku: do 2027-03-31, odpowiada: programista)`);
    expect(doc).toContain(`| ${PLANNED} | Użycie numeru identyfikacyjnego`);
    expect(doc).toContain('| 3 / 3 | dziś 2 / 3; po wdrożeniu 1 / 3 |');
    expect(doc).toContain('- dziś, ze środkami, które już działają: prawdopodobieństwo 2');
    expect(doc).toContain(
      '**Ocena zakończona warunkowo: jeden środek ma zacząć działać do 2027-03-31.**',
    );
    expect(doc).not.toContain('**Ocena zakończona.**');
    expect(doc).toContain('Ocena zakończona warunkowo *(właściciel sklepu, 2026-12-21)*');
  });

  it('after the deadline the check ends with 1; a measure in place sends Art. 36 and the closing back', async () => {
    day = '2027-04-01';
    const late = await check();
    expect(late.code).toBe(1);
    expect(late.keys('nieaktualne')).toEqual(['srodek:tozsamosc:2']);
    expect(late.why('srodek:tozsamosc:2')).toContain(
      'termin 2027-03-31 minął, odpowiada: programista',
    );
    expect((await dpia('sprawdz', A)).out).toContain('ponownego przejrzenia: minął termin. Kod 1.');
    expect((await dpia('dokument', A)).out).not.toContain('**Ocena zakończona');
    expect((await dpia('zakoncz', A, '--role', 'właściciel sklepu')).code).toBe(4);
    const done = ['ryzyko', A, 'tozsamosc', '--role', 'programista', '--wykonano'];
    expect((await dpia(...done, '1')).code).toBe(2);
    expect((await dpia(...done, '2')).code).toBe(0);
    expect(answers()).not.toContain('due:');
    expect(answers()).not.toContain('nowLikelihood');
    // the answer about Art. 36 and the closing were given while the measure did not work
    const after = await check();
    expect(after.code).toBe(1);
    expect(after.keys('do-potwierdzenia')).toEqual(['decyzja', 'konsultacje']);
    expect(after.keys('ok')).toEqual(expect.arrayContaining(['iod', 'stanowisko']));
    await dpia('potwierdz', A, 'konsultacje', '--role', 'właściciel sklepu');
    expect((await dpia('zakoncz', A, '--role', 'właściciel sklepu')).code).toBe(0);
    expect(await check()).toMatchObject({ code: 0, state: 'zakonczona' });
    expect((await dpia('dokument', A)).out).toContain('**Ocena zakończona.**');
  });

  it('a measure turned into a working one by hand in the file does not pass', async () => {
    const path = join(dir, 'stonekeep.dpia.yaml');
    const planned = `          - text: ${PLANNED}\n            owner: programista\n            due: 2027-03-31\n`;
    const now = '        nowLikelihood: 2\n        nowSeverity: 3\n';
    const file = answers();
    expect(file).toContain(planned);
    expect(file).toContain(now);
    // the deadline and the role taken away, the values of today left: the file contradicts itself
    writeFileSync(path, file.replace(planned, `          - ${PLANNED}\n`));
    const broken = await dpia('sprawdz', A);
    expect(broken.code).toBe(2);
    expect(broken.err).toContain('nowLikelihood');
    // only one of the two taken away
    writeFileSync(path, file.replace('            owner: programista\n', ''));
    expect((await dpia('sprawdz', A)).code).toBe(2);
    // both and the values of today: a file that reads well, and the fingerprints no longer fit
    writeFileSync(path, file.replace(planned, `          - ${PLANNED}\n`).replace(now, ''));
    const r = await check();
    expect(r).toMatchObject({ code: 1, state: 'do-przejrzenia' });
    expect(r.keys('do-potwierdzenia')).toEqual(['decyzja', 'konsultacje']);
    expect(r.why('decyzja')).toContain('stan środków');
    expect((await dpia('dokument', A)).out).not.toContain('**Ocena zakończona');
  });

  it('who wrote an entry is part of its fingerprint: a role changed by hand is seen', async () => {
    const path = join(dir, 'stonekeep.dpia.yaml');
    const file = answers();
    const closing = /( {4}decision:\n {6}by: )właściciel sklepu/;
    expect(file).toMatch(closing);
    writeFileSync(path, file.replace(closing, '$1prezes zarządu'));
    const r = await check();
    expect(r.code).toBe(1);
    expect(r.keys('do-potwierdzenia')).toEqual(['decyzja']);
    expect(r.why('decyzja')).toContain('sam wpis zmieniono w pliku');
    // the same for the decision whether to assess at all, and for the advice of the officer
    writeFileSync(path, file.replace('decyduję ja.', 'decyduje zarząd.'));
    const need = await check();
    expect(need.code).toBe(1);
    expect(need.why('potrzeba')).toContain('odcisk się nie zgadza');
    writeFileSync(path, file.replace('3) pseudonimizację rozpoznań w bazie.', 'Bez uwag.'));
    const advice = await check();
    expect(advice.keys('do-potwierdzenia')).toEqual(
      expect.arrayContaining(['iod', 'stanowisko', 'decyzja']),
    );
    expect(file).toContain('Odcisk to nie podpis');
  });

  it('the day of the next review: the check says when it has passed, and the review asks what no file shows', async () => {
    await dpia('ryzyko', A, 'tozsamosc', '--wykonano', '2', '--role', 'programista');
    await dpia('potwierdz', A, 'konsultacje', '--role', 'właściciel sklepu');
    await dpia('zakoncz', A, '--role', 'właściciel sklepu');
    expect((await dpia('przeglad', A, '--role', 'IOD')).code).toBe(2);
    expect((await dpia('przeglad', A, '--do', '2027-01-01', '--role', 'IOD')).code).toBe(2);
    // while the day has not come it may be moved without the three answers
    await dpia('przeglad', A, '--do', '2027-11-30', '--role', 'IOD');
    const set = await dpia('przeglad', A, '--do', '2027-12-21', '--role', 'IOD');
    expect(set.out).toContain('Następny przegląd oceny czynności zlecenia-nfz: do 2027-12-21.');
    const fine = await dpia('sprawdz', A);
    expect(fine.code).toBe(0);
    expect(fine.out).toContain('Następny przegląd: do 2027-12-21');
    expect((await dpia('dokument', A)).out).toContain('Następny przegląd: do 2027-12-21.');

    day = '2027-12-22';
    const late = await check();
    expect(late).toMatchObject({ code: 1, state: 'do-przejrzenia' });
    expect(late.keys('nieaktualne')).toEqual(['przeglad']);
    expect(late.why('przeglad')).toContain('termin przeglądu minął 2027-12-21');
    const doc = (await dpia('dokument', A)).out;
    expect(doc).toContain('- **Następny przegląd:** do 2027-12-21, termin minął');
    expect(doc).not.toContain('**Ocena zakończona.**');

    // once the day has passed, moving it is not a review: the three answers are
    const bare = await dpia('przeglad', A, '--do', '2028-12-21', '--role', 'IOD');
    expect(bare.code).toBe(2);
    expect(bare.err).toContain(
      '--skala tak|nie, --uzycie tak|nie, --dostawca tak|nie, --odstepstwo tak|nie',
    );
    const said = await dpia(
      ...['przeglad', A, '--do', '2028-12-21', '--skala', 'tak', '--uzycie', 'nie'],
      ...['--dostawca', 'nie', '--odstepstwo', 'nie', '--role', 'IOD'],
    );
    expect(said.out).toContain('Do ponownego przejrzenia po tym, co zgłoszono: skala.');
    const after = await check();
    expect(after.code).toBe(1);
    expect(after.keys('nieaktualne')).toEqual(['skala']);
    expect(after.why('skala')).toContain(
      'w przeglądzie z 2027-12-22 (IOD): zmieniła się liczba osób',
    );
    expect(after.keys('do-potwierdzenia')).toEqual(['decyzja', 'iod', 'konsultacje', 'stanowisko']);
    await dpia(
      ...['odpowiedz', A, 'skala', 'Około 2000 zleceń rocznie, trzy województwa.'],
      ...['--role', 'kierownik sklepu'],
    );
    await dpia('potwierdz', A, 'iod', '--role', 'IOD');
    await dpia('potwierdz', A, 'stanowisko', 'konsultacje', '--role', 'właściciel sklepu');
    expect((await dpia('zakoncz', A, '--role', 'właściciel sklepu')).code).toBe(0);
    expect(await check()).toMatchObject({ code: 0, state: 'zakonczona' });
  });

  it('a review of an activity nobody assesses sends the decision back', async () => {
    day = '2027-12-22';
    expect((await check('newsletter')).code).toBe(1);
    await dpia(
      ...['przeglad', 'newsletter', '--do', '2028-12-01', '--skala', 'nie', '--uzycie', 'tak'],
      ...['--dostawca', 'nie', '--odstepstwo', 'nie', '--role', 'IOD'],
    );
    const r = await check('newsletter');
    expect(r.keys('nieaktualne')).toEqual(['potrzeba']);
    expect(r.why('potrzeba')).toContain('tych samych danych używa się w nowy sposób');
    await dpia('potwierdz', 'newsletter', 'potrzeba', '--role', 'właściciel sklepu');
    expect((await check('newsletter')).code).toBe(0);
  });
});

describe('stonekeep dpia without a subcommand', () => {
  it('in a pipe prints the state of every activity and the next command, and asks nobody', async () => {
    rmSync(join(dir, 'stonekeep.dpia.yaml'));
    const r = await dpia();
    expect(r.code).toBe(0);
    expect(r.out).toContain('zlecenia-nfz: Realizacja zleceń na wyroby medyczne z refundacją');
    expect(r.out).toContain('czeka na decyzję, czy przeprowadzić ocenę');
    expect(r.out).toContain(
      'następny krok: stonekeep dpia kryterium zlecenia-nfz ocena tak|nie|nie-ustalono --role <rola>   (pytań bez odpowiedzi: 13)',
    );
    await dpia('kryterium', A, 'pozostale', 'nie', '--role', 'kierownik sklepu');
    expect((await dpia()).out).toContain(
      'następny krok: stonekeep dpia potrzeba zlecenia-nfz tak|nie',
    );
    await dpia('potrzeba', A, 'tak', '--role', 'właściciel sklepu', '--reason', 'dane o zdrowiu');
    expect((await dpia()).out).toContain(
      'następny krok: stonekeep dpia odpowiedz zlecenia-nfz opis',
    );
    rmSync(join(dir, 'stonekeep.ropa.yaml'));
    expect((await dpia()).code).toBe(2);
  });

  it('a list with numbers takes no "tak" for the first line', async () => {
    typed = ['tak', 't', 'nie', 'k'];
    const r = await dpia();
    expect(r.code).toBe(0);
    expect(r.out.match(/Wpisz numer z listy\./g)).toHaveLength(3);
  });

  it('on a terminal asks one thing at a time; Enter is no answer; stopping loses nothing', async () => {
    rmSync(join(dir, 'stonekeep.dpia.yaml'));
    // activity 2, the role, an Enter, "tak" to the first question, then the terminal is left
    typed = ['2', 'kierownik sklepu', '', '', 'tak', 'k'];
    const first = await dpia();
    expect(first.code).toBe(0);
    expect(first.out).toContain('Enter to nie odpowiedź');
    expect(first.out).toContain('Koniec na dziś. Odpowiedzi są zapisane');
    expect(answers()).toMatch(/ocena:\n {10}answer: tak\n {10}by: kierownik sklepu/);
    expect(asked[0]).toContain('Która czynność? [1-3, Enter = wyjście]');

    // the next start goes on with the second question; Ctrl+C in the middle keeps what was answered
    typed = ['zlecenia-nfz', 'kierownik sklepu', '', 'nie', '?', 'p', 'nie'];
    asked = [];
    const stopped = await dpia();
    expect(stopped.code).toBe(5);
    expect(stopped.err).toContain('Przerwano. Odpowiedzi podane do tej chwili są zapisane.');
    const file = answers();
    expect(file).toMatch(/decyzje-automatyczne:\n {10}answer: nie/);
    expect(file).toMatch(/monitorowanie:\n {10}answer: nie-ustalono/);
    expect(file).not.toContain('monitorowanie-miejsc-publicznych');
    expect(file).toMatch(/biometria:\n {10}answer: nie/);
  });

  it('leads from the decision through answers, one risk, and to what is left', async () => {
    rmSync(join(dir, 'stonekeep.dpia.yaml'));
    await dpia('kryterium', A, 'pozostale', 'nie', '--role', 'kierownik sklepu');
    typed = [
      '2',
      // the decision and its reason; an empty reason is asked again
      ...['tak', '', 'Dane o zdrowiu pacjentów.'],
      // the part is done: what is left is listed, and Enter takes the first part of the list
      '',
      // seven questions: the description, the scale, secrecy, the ways in the code, necessity, rights, views
      ...[
        'Opis przebiegu.',
        'Około 400 zleceń.',
        'Dwie osoby z obsługi.',
        'Programista przejrzał kod.',
      ],
      ...['Dane są wymagane.', 'Klauzula przy formularzu.', 'Nie pytano.'],
      '',
      // first risk: it applies; a number is no measure; Enter does not say that a measure works
      ...['tak', '12345', 'logowanie dwuetapowe', '', 'tak'],
      // a measure that does not work yet needs a day and a role; Enter is neither
      ...['przegląd uprawnień', 'nie', '', '2027-06-30', '', 'kierownik sklepu', ''],
      // before, today, after in one line each; "4 3" after is higher than before and is asked again
      ...['3', '3 3', '2 3', '4 3', '3 3', '2 3', '2 3'],
      // second risk: does not apply
      ...['nie', 'Zlecenia nie da się zmienić po pobraniu z systemu NFZ.'],
      'k',
    ];
    const r = await dpia('--role', 'właściciel sklepu');
    expect(r.code).toBe(0);
    expect(r.out).toContain('Pusta odpowiedź nie jest zapisywana');
    expect(r.out).toContain('To nie nazywa środka');
    // the parts with the number of open points, and the end of a part says so
    expect(r.out).toMatch(
      /Co zostało, część po części:\n {2}1\. Opis, niezbędność, prawa osób: punktów: 7, pytań około 7\n {2}2\. Ryzyka dla osób: punktów: \d+, pytań około \d+/,
    );
    expect(r.out).toContain(
      'Część „Opis, niezbędność, prawa osób”: nic więcej do zrobienia teraz.',
    );
    expect(r.out).toContain('Enter to nie odpowiedź');
    expect(r.out).toContain('Wpisz dwie liczby od 1 do 4');
    expect(r.out).toContain('Po zastosowaniu środków ryzyko nie może być wyższe');
    expect(asked.filter((q) => q.includes('Czy ten środek już działa? [tak/nie]'))).toHaveLength(3);
    expect(asked.join('\n')).not.toContain('Enter = środek już działa');
    expect(typed).toEqual([]);
    const state = await check();
    expect(state.keys('ok')).toEqual(
      expect.arrayContaining([
        ...['potrzeba', 'opis', 'skala', 'tajemnica', 'drogi', 'niezbednosc', 'prawa'],
        ...['opinie-osob', 'ryzyko:nieuprawniony-dostep', 'ryzyko:niepozadana-zmiana'],
      ]),
    );
    expect(answers()).toContain(
      '- text: przegląd uprawnień\n            owner: kierownik sklepu\n            due: 2027-06-30',
    );
    expect(answers()).toContain('residualLikelihood: 2');
    expect(answers()).toContain('nowLikelihood: 2');
  });

  it('ends the risks with the question about other risks, and takes one of the person', async () => {
    const path = join(dir, 'stonekeep.dpia.yaml');
    writeFileSync(path, answers().replace(/ {4}otherRisks:\n(?: {6}.*\n)+/, ''));
    expect((await check()).keys('brak')).toEqual(['inne-ryzyka']);
    typed = [
      ...['2', ''],
      // yes: its name, what may happen, no measure, 2 and 2; then no other
      ...['tak', 'Pomyłka przy wydaniu', 'Wyrób dostaje inna osoba.', '', '2 2', 'nie'],
      'k',
    ];
    const r = await dpia('--role', 'kierownik sklepu');
    expect(asked.filter((q) => q.includes('Czy są inne ryzyka dla osób? [tak/nie]'))).toHaveLength(
      2,
    );
    expect(r.code).toBe(0);
    expect(answers()).toMatch(/wlasne-2:\n {8}title: Pomyłka przy wydaniu/);
    expect((await check()).keys('brak')).toEqual([]);
  });

  it('in the role of the officer asks for the advice and for nothing else', async () => {
    rmSync(join(dir, 'stonekeep.dpia.yaml'));
    await dpia('kryterium', A, 'pozostale', 'nie', '--role', 'kierownik sklepu');
    await dpia('potrzeba', A, 'tak', '--role', 'właściciel sklepu', '--reason', 'dane o zdrowiu');
    typed = ['2', 'Zalecam szyfrowanie kolumny z numerem PESEL.'];
    const r = await dpia('--role', 'IOD');
    expect(r.code).toBe(0);
    expect(r.out).toContain('W roli inspektora program pyta tylko o zalecenia');
    expect(asked).toHaveLength(2);
    expect(answers()).toMatch(/dpo:\n {6}opinion: Zalecam szyfrowanie[^\n]*\n {6}by: IOD/);
  });

  it('the person of the controller is not asked to type the advice in, only whether there is an officer', async () => {
    writeFileSync(
      join(dir, 'stonekeep.dpia.yaml'),
      answers().replace(/ {4}dpo:\n(?: {6}.*\n)+/, ''),
    );
    expect((await check()).keys('brak')).toEqual(['iod']);
    typed = ['2', '', 'k'];
    const r = await dpia('--role', 'właściciel sklepu');
    expect(r.code).toBe(0);
    // the record names an officer: nobody is asked whether there is one
    expect(asked.some((q) => q.includes('Czy wyznaczono inspektora ochrony danych?'))).toBe(false);
    expect(r.out).toContain('Rejestr czynności wymienia inspektora ochrony danych (dpo).');
    expect(r.out).toContain('Zalecenia wpisuje inspektor w swojej roli');
    expect(typed).toEqual([]);
    expect(answers()).not.toContain('dpo:');
    // "there is none" beside a record that names one is refused, on the command line and in the file
    const none = await dpia('iod', A, '--brak-iod', '--role', 'kierownik sklepu');
    expect(none.code).toBe(2);
    expect(none.err).toContain('nie można zapisać, że go nie wyznaczono');
    writeFileSync(
      join(dir, 'stonekeep.dpia.yaml'),
      answers().replace(
        /( {4}priorConsultation:)/,
        '    dpo:\n      none: true\n      by: kierownik sklepu\n      on: 2026-12-21\n      covers: aaaaaaaaaaaa\n$1',
      ),
    );
    expect((await check()).why('iod')).toContain('a rejestr czynności go wymienia');
    // a record without an officer: the question is asked
    writeFileSync(
      join(dir, 'stonekeep.dpia.yaml'),
      answers().replace(/ {4}dpo:\n(?: {6}.*\n)+/, ''),
    );
    ropa((t) => t.replace(/dpo:\n(?: {2}.*\n)+/, ''));
    typed = ['2', '', 'tak', 'k'];
    asked = [];
    await dpia('--role', 'właściciel sklepu');
    expect(asked.some((q) => q.includes('Czy wyznaczono inspektora ochrony danych?'))).toBe(true);
  });

  it('after a change of the project asks whether the old answer still holds, then closes and sets the review', async () => {
    map((fields) => [...fields, column('zlecenia_nfz', 'alergie', 'health')]);
    typed = [
      '2',
      // secrecy still holds; necessity: a new answer; two risks: the old assessment still holds
      ...['', 'tak', 'nie', 'Alergie są potrzebne do doboru wyrobu.', '', 'tak', 'tak'],
      // the advice waits for the officer; the answer about Art. 36 is confirmed; closing has to wait
      ...['', 'tak', ''],
    ];
    const first = await dpia('--role', 'właściciel sklepu');
    expect(first.code).toBe(0);
    expect(first.out).toContain(
      'Do ponownego przejrzenia: Niezbędność i proporcjonalność (kierownik sklepu, 2026-12-21)',
    );
    expect(first.out).toContain('nowa kolumna zlecenia_nfz.alergie w kategorii, która już tu była');
    expect(first.out).toContain('stonekeep dpia potwierdz zlecenia-nfz iod --role');
    expect(first.out).toContain('Oceny nie można jeszcze zakończyć');
    expect(typed).toEqual([]);
    expect((await dpia('potwierdz', A, 'iod', '--role', 'IOD')).code).toBe(0);
    // the controller's answer to the advice, closing, the day of the next review
    typed = ['2', '', 'tak', '', 'tak', '2026-01-01', '2028-02-01'];
    const r = await dpia('--role', 'właściciel sklepu');
    expect(r.out).toContain('Ten dzień już był');
    expect(r.out).toContain('zlecenia-nfz: zakończona warunkowo');
    expect(typed).toEqual([]);
    const state = await check();
    expect(state).toMatchObject({ code: 0, state: 'zakonczona' });
    expect((await dpia('sprawdz', A)).out).toContain('Następny przegląd: do 2028-02-01');
  });
});

describe('stonekeep dpia: the controller assesses and decides, the officer advises', () => {
  it('no decision is taken in the role of the officer, however it is written', async () => {
    for (const args of [
      ['zakoncz', A, '--role', 'IOD'],
      ['potrzeba', A, 'tak', '--reason', 'tak', '--role', 'iod'],
      ['konsultacje', A, 'nie', '--reason', 'nie', '--role', 'Inspektor Ochrony Danych'],
      ['stanowisko', A, 'tak', '--role', 'IOD'],
      ['potwierdz', A, 'potrzeba', '--role', 'IOD spółki'],
    ]) {
      const r = await dpia(...args);
      expect(r, args.join(' ')).toMatchObject({ code: 2 });
      expect(r.err).toContain(
        'inspektor ochrony danych doradza i monitoruje (art. 39 ust. 1 lit. c',
      );
    }
    // the other way round: who decided does not give the advice of the officer
    const self = await dpia('iod', A, 'Bez uwag.', '--role', 'właściciel sklepu');
    expect(self.code).toBe(2);
    expect(self.err).toContain('nie może wydać zaleceń inspektora');
    expect(await check()).toMatchObject({ code: 0, state: 'zakonczona' });
  });

  it('a role of the officer written into a decision by hand does not count', async () => {
    writeFileSync(
      join(dir, 'stonekeep.dpia.yaml'),
      answers().replace(
        /( {4}priorConsultation:\n(?: {6}.*\n)*? {6}by: )właściciel sklepu/,
        '$1IOD',
      ),
    );
    const r = await check();
    expect(r.code).toBe(1);
    expect(r.why('konsultacje')).toContain('wpisała to rola „IOD”');
    expect((await dpia('zakoncz', A, '--role', 'właściciel sklepu')).code).toBe(4);
  });

  it('the document says who assessed and that the officer advised; an officer who assessed is named', async () => {
    const doc = (await dpia('dokument', A)).out;
    expect(doc).toContain(
      '- **Kto oceniał:** kierownik sklepu; doradzał inspektor ochrony danych (IOD)',
    );
    expect(doc).toContain('Na pytania odpowiadały i ryzyka oceniały role: kierownik sklepu.');
    expect(doc).toContain(
      'Inspektor doradzał (art. 39 ust. 1 lit. c RODO); nie oceniał ryzyka i nie podejmował decyzji.',
    );
    expect(doc).not.toContain('sama wpisała też');
    const own = await dpia('odpowiedz', A, 'skala', 'Około 400 zleceń.', '--role', 'IOD');
    expect(own.code).toBe(0);
    const r = await dpia('sprawdz', A);
    expect(r.out).toContain('rola, która wydała zalecenia inspektora, sama wpisała też: skala');
    // the sentence follows what the entries show, and the summary carries the note
    for (const format of ['md', 'html']) {
      const after = (await dpia('dokument', A, '--format', format)).out;
      expect(after, format).not.toContain('nie oceniał ryzyka');
      expect(after, format).toContain(
        'Inspektor doradzał (art. 39 ust. 1 lit. c RODO), a rola, która wydała zalecenia, sama wpisała też: skala. Decyzji nie podejmowała.',
      );
      expect(after, format).toContain(
        'Inspektor nie powinien opiniować własnej pracy (art. 38 ust. 6 RODO',
      );
    }
    const summary = (await dpia('dokument', A)).out;
    expect(
      summary.slice(summary.indexOf('## W skrócie'), summary.indexOf('## Otwarte pytania')),
    ).toContain(
      'Uwaga: rola, która wydała zalecenia inspektora, sama wpisała też: skala (art. 38 ust. 6 RODO)',
    );
  });

  it('advice that is not followed is said with the reason; new advice asks the controller again', async () => {
    const doc = (await dpia('dokument', A)).out;
    expect(doc).toContain(
      'Czy administrator przyjmuje zalecenia: **częściowo** *(właściciel sklepu, 2026-12-21)*',
    );
    expect(doc).toContain('Uzasadnienie: Zalecenia 1 i 2 przyjmujemy');
    const bare = await dpia('stanowisko', A, 'nie', '--role', 'właściciel sklepu');
    expect(bare.code).toBe(2);
    expect(bare.err).toContain('zapisuje dlaczego');
    const part = await dpia('stanowisko', A, 'częściowo', '--role', 'właściciel sklepu');
    expect(part.code).toBe(2);
    expect(part.err).toContain('które przyjmuje, których nie i dlaczego');
    expect((await dpia('stanowisko', A, 'moze', '--role', 'właściciel sklepu')).code).toBe(2);
    expect((await dpia('iod', A, 'Zalecam także szkolenie obsługi.', '--role', 'IOD')).code).toBe(
      0,
    );
    const r = await check();
    expect(r.code).toBe(1);
    expect(r.keys('brak')).toEqual(['stanowisko']);
    expect(r.keys('do-potwierdzenia')).toEqual(['decyzja']);
    expect((await dpia('dokument', A)).out).toContain(
      'Czy administrator przyjmuje zalecenia: **brak odpowiedzi**',
    );
    expect((await dpia('zakoncz', A, '--role', 'właściciel sklepu')).code).toBe(4);
    await dpia('stanowisko', A, 'tak', '--role', 'właściciel sklepu');
    expect((await dpia('zakoncz', A, '--role', 'właściciel sklepu')).code).toBe(0);
  });
});

describe('stonekeep dpia: what follows from the record and from an answer of the pre-check', () => {
  it('the condition of Art. 9(2) is printed with the facts, and (h) asks who is bound by secrecy', async () => {
    const doc = (await dpia('dokument', A)).out;
    expect(doc).toContain(
      '| Przesłanka dla danych szczególnych kategorii | art. 9 ust. 2 lit. h (profilaktyka zdrowotna, diagnoza, opieka zdrowotna); warunek z ust. 3: tajemnica zawodowa | stonekeep.ropa.yaml |',
    );
    expect(doc).toContain('### Tajemnica zawodowa\n');
    expect(doc).toContain('(art. 9 ust. 2 lit. h i ust. 3 RODO)');
    expect(doc).toContain('| Podstawa prawna | art. 6 ust. 1 lit. c (obowiązek prawny) |');
    ropa((t) =>
      t.replace(
        'specialCategoryConditions: [health_care]',
        'specialCategoryConditions: [public_health]',
      ),
    );
    const r = await check();
    expect(r.code).toBe(1);
    expect(r.why('tajemnica')).toContain('zmieniono w rejestrze: przesłanka z art. 9 ust. 2 RODO');
    expect(r.keys('ok')).toContain('niezbednosc');
  });

  it('"yes" to scoring or to automated decisions proposes the risks and asks about Art. 22', async () => {
    const Z = 'zamowienia';
    const none = (await dpia('ryzyka', Z)).out;
    expect(none).not.toContain('bledna-ocena');
    await dpia('kryterium', Z, 'ocena', 'tak', '--role', 'kierownik sklepu');
    await dpia('kryterium', Z, 'decyzje-automatyczne', 'tak', '--role', 'kierownik sklepu');
    await dpia('potrzeba', Z, 'tak', '--role', 'właściciel sklepu', '--reason', 'ocena klientów');
    const risks = (await dpia('ryzyka', Z)).out;
    expect(risks).toContain('[?] bledna-ocena: Błędna albo dyskryminująca ocena osoby');
    expect(risks).toContain(
      '[?] decyzja-bez-czlowieka: Decyzja wobec osoby zapada bez udziału człowieka (art. 22 RODO)',
    );
    expect(risks).toContain(
      'fakt: wstępna ocena, pytanie „ocena”: tak (kierownik sklepu, 2027-02-01)',
    );
    const asked22 = (await dpia('pytania', Z)).out;
    expect(asked22).toContain('[?] art22: Decyzje zautomatyzowane (art. 22 ust. 1 do 4 RODO)');
    expect(asked22).toContain('Prawnie uzasadniony interes takim wyjątkiem nie jest');
    const r = await check(Z);
    expect(r.keys('brak')).toEqual(
      expect.arrayContaining([
        'art22',
        'ryzyko:bledna-ocena',
        'ryzyko:decyzja-bez-czlowieka',
        'inne-ryzyka',
      ]),
    );
    expect((await dpia('ryzyko', Z, '--innych-nie-ma', '--role', 'kierownik sklepu')).code).toBe(0);
    expect((await check(Z)).keys('ok')).toContain('inne-ryzyka');
  });
});

describe('stonekeep dpia sprawdz: personal data that no activity names', () => {
  it('a new table with a national id in no activity is said, and the check ends with 1', async () => {
    map((fields) => [...fields, column('pelnomocnicy', 'pesel', 'government_id')]);
    const all = await dpia('sprawdz');
    expect(all.code).toBe(1);
    expect(all.out).toContain(
      'Dane osobowe poza rejestrem czynności: żadna ocena ich nie obejmuje',
    );
    expect(all.out).toContain('! tabela pelnomocnicy: pelnomocnicy.pesel (migracje/002.sql:3)');
    expect(all.out).toContain(
      'Wynik: jedna tabela z danymi osobowymi poza rejestrem czynności. Kod 1.',
    );
    const json = JSON.parse((await dpia('sprawdz', '--json')).out) as {
      exitCode: number;
      outside: { table: string }[];
    };
    expect(json).toMatchObject({ exitCode: 1, outside: [{ table: 'pelnomocnicy' }] });
    expect((await dpia()).out).toContain('Dane osobowe poza rejestrem czynności');
    expect((await dpia('dokument', A)).out).toContain(
      'poza rejestrem czynności są tabele z danymi osobowymi: pelnomocnicy. Ta ocena ich nie obejmuje',
    );
  });

  it('a table joined by a foreign key to a table of an assessed activity sends that assessment back', async () => {
    writeFileSync(
      join(dir, 'migracje/003_pelnomocnicy.sql'),
      'CREATE TABLE pelnomocnicy (\n  id BIGSERIAL PRIMARY KEY,\n  zlecenie_id BIGINT NOT NULL REFERENCES zlecenia_nfz (id),\n  pesel CHAR(11) NOT NULL\n);\n',
    );
    map((fields) => [...fields, column('pelnomocnicy', 'pesel', 'government_id')]);
    const r = await check();
    expect(r).toMatchObject({ code: 1, state: 'do-przejrzenia' });
    expect(r.keys('nieaktualne')).toEqual(['rejestr:poza:pelnomocnicy']);
    expect(r.why('rejestr:poza:pelnomocnicy')).toContain(
      'klucz obcy łączy ją z tabelą tej czynności (zlecenia_nfz)',
    );
    expect((await dpia('dokument', A)).out).not.toContain('**Ocena zakończona');
    expect((await dpia('zakoncz', A, '--role', 'właściciel sklepu')).code).toBe(4);
    expect((await dpia('potwierdz', A, 'rejestr:poza:pelnomocnicy', '--role', 'IOD')).code).toBe(2);
    // named in the record, it is a new table of the activity: the answers that depend on it are asked
    ropa((t) => t.replace('entities: [zlecenia_nfz]', 'entities: [zlecenia_nfz, pelnomocnicy]'));
    const named = await check();
    expect(named.keys('nieaktualne')).toEqual(expect.arrayContaining(['opis', 'ryzyko:tozsamosc']));
    expect(named.keys('nieaktualne')).not.toContain('rejestr:poza:pelnomocnicy');
  });

  it('a table taken out of the record is outside as well', async () => {
    ropa((t) => t.replace('entities: [newsletter]', 'entities: []'));
    const all = await dpia('sprawdz');
    expect(all.code).toBe(1);
    expect(all.out).toContain('! tabela newsletter: newsletter.email');
  });
});

describe('stonekeep dpia: who decides, and when', () => {
  it('the officer is known by any spelling, and only the role of the record decides', async () => {
    for (const role of [
      'I.O.D.',
      'I O D',
      'inspektor',
      'Data Protection Officer',
      'Datenschutzbeauftragter',
      'ＩＯＤ',
      'D.P.O',
    ]) {
      const r = await dpia('zakoncz', A, '--role', role);
      expect(r.code, role).toBe(2);
      expect(await check(), role).toMatchObject({ code: 0, state: 'zakonczona' });
    }
    // the giver of the advice does not accept it, whatever the spelling
    expect((await dpia('iod', A, 'Zalecam szkolenie obsługi.', '--role', 'I.O.D.')).code).toBe(0);
    const own = await dpia('stanowisko', A, 'tak', '--role', 'I.O.D.');
    expect(own.code).toBe(2);
    expect(own.err).toContain('inspektor ochrony danych doradza i monitoruje');
    // a role that is no officer and is not the one of the record does not decide either
    const other = await dpia('stanowisko', A, 'tak', '--role', 'kierownik sklepu');
    expect(other.code).toBe(2);
    expect(other.err).toContain(
      'w imieniu administratora decyduje rola „właściciel sklepu” (stonekeep.ropa.yaml, controller.decisionRole), a nie „kierownik sklepu”',
    );
    expect((await dpia('stanowisko', A, 'tak', '--role', 'Właściciel  sklepu')).code).toBe(0);
  });

  it('a record without the deciding role asks for it once, and writes it into the record', async () => {
    ropa((t) => t.replace(/ {2}# która rola decyduje[^\n]*\n {2}decisionRole: [^\n]*\n/, ''));
    const refused = await dpia('stanowisko', A, 'tak', '--role', 'właściciel sklepu');
    expect(refused.code).toBe(2);
    expect(refused.err).toContain('stonekeep dpia decyduje "<rola>"');
    expect((await check()).why('decyzja')).toContain('rejestr czynności nie mówi jeszcze');
    const officer = await dpia('decyduje', 'I.O.D.');
    expect(officer.code).toBe(2);
    expect((await dpia('decyduje')).code).toBe(2);
    // the guide asks once, before anything else, and refuses the officer as well
    typed = ['2', 'IOD', 'właściciel sklepu', 'k'];
    const guide = await dpia('--role', 'właściciel sklepu');
    expect(guide.code).toBe(0);
    expect(asked[1]).toContain('Która rola decyduje?');
    const record = readFileSync(join(dir, 'stonekeep.ropa.yaml'), 'utf8');
    expect(record).toContain('  decisionRole: właściciel sklepu\n');
    expect(record).toContain('# PRZYKŁAD (dane wymyślone)');
    expect(await check()).toMatchObject({ code: 0, state: 'zakonczona' });
    typed = ['2', 'k'];
    asked = [];
    await dpia('--role', 'właściciel sklepu');
    expect(asked.join('\n')).not.toContain('Która rola decyduje?');
    // another role in the record: what the old one decided has to be confirmed
    const next = await dpia('decyduje', 'zarząd spółki');
    expect(next.code).toBe(0);
    expect(next.out).toContain('Wcześniej: „właściciel sklepu”');
    const after = await check();
    expect(after.code).toBe(1);
    expect(after.why('decyzja')).toContain('decyduje rola „zarząd spółki”');
    // an officer as the deciding role in the record is a mistake of the record
    ropa((t) => t.replace('decisionRole: zarząd spółki', 'decisionRole: Inspektor ochrony danych'));
    expect((await dpia('sprawdz')).code).toBe(2);
    // and the same command repairs it
    expect((await dpia('decyduje', 'zarząd spółki')).code).toBe(0);
    expect((await dpia('sprawdz')).code).toBe(1);
  });

  it('no entry is dated after today, and no decision before the answers it covers', async () => {
    day = '2020-03-01';
    const early = await dpia(...['stanowisko', A, 'tak', '--role', 'właściciel sklepu']);
    expect(early.code).toBe(2);
    expect(early.err).toContain(
      'wpis ma datę 2020-03-01, wcześniejszą niż najnowsza odpowiedź, której dotyczy (2026-12-21)',
    );
    // closing on a day before the answers: every answer is of a later day, and each is named
    const close = await dpia('zakoncz', A, '--role', 'właściciel sklepu');
    expect(close.code).toBe(4);
    expect((await check()).why('skala')).toContain(
      'wpis ma datę 2026-12-21, późniejszą niż dzień polecenia (2020-03-01)',
    );
    const need = await dpia('potrzeba', A, 'tak', '--role', 'właściciel sklepu', '--reason', 'tak');
    expect(need.code).toBe(2);
    expect(
      (await dpia('konsultacje', A, 'nie', '--role', 'właściciel sklepu', '--reason', 'nie')).code,
    ).toBe(2);
    // the same by hand: a decision of 2020 over answers of 2026
    day = '2027-02-01';
    const file = answers();
    writeFileSync(
      join(dir, 'stonekeep.dpia.yaml'),
      file.replace(/( {4}decision:\n(?: {6}.*\n)*? {6}on: )2026-12-21/, '$12020-03-01'),
    );
    const old = await check();
    expect(old.code).toBe(1);
    expect(old.why('decyzja')).toContain('wcześniejszą niż najnowsza odpowiedź');
    // an answer of 2031 is no answer of today
    writeFileSync(
      join(dir, 'stonekeep.dpia.yaml'),
      file.replace(/( {6}skala:\n(?: {8}.*\n)*? {8}on: )2026-12-21/, '$12031-05-05'),
    );
    const future = await check();
    expect(future.code).toBe(1);
    expect(future.why('skala')).toContain(
      'wpis ma datę 2031-05-05, późniejszą niż dzień polecenia (2027-02-01)',
    );
  });
});

describe('stonekeep dpia: what leaves an assessment leaves a trace', () => {
  it('a table taken out of the entities of an activity is listed until a person says what became of it', async () => {
    // a table the data map knows nothing of: only the record names it
    ropa((t) => t.replace('entities: [zlecenia_nfz]', 'entities: [zlecenia_nfz, skany_zlecen]'));
    await dpia('odpowiedz', A, 'skala', 'Około 400 zleceń rocznie.', '--role', 'kierownik sklepu');
    expect((await check()).items.map((i) => i.key)).not.toContain('rejestr:usunieta:skany_zlecen');
    ropa((t) => t.replace('entities: [zlecenia_nfz, skany_zlecen]', 'entities: [zlecenia_nfz]'));
    const gone = await check();
    expect(gone.code).toBe(1);
    expect(gone.keys('nieaktualne')).toContain('rejestr:usunieta:skany_zlecen');
    expect(gone.why('rejestr:usunieta:skany_zlecen')).toContain(
      'ocena obejmowała tabelę skany_zlecen',
    );
    const bare = await dpia(
      'potwierdz',
      A,
      'rejestr:usunieta:skany_zlecen',
      '--role',
      'kierownik sklepu',
    );
    expect(bare.code).toBe(2);
    const said = await dpia(
      ...['potwierdz', A, 'rejestr:usunieta:skany_zlecen', '--role', 'kierownik sklepu'],
      ...['--reason', 'Skany usunięto, zlecenia przychodzą tylko z systemu NFZ.'],
    );
    expect(said.code).toBe(0);
    expect((await check()).keys('nieaktualne')).not.toContain('rejestr:usunieta:skany_zlecen');
    const doc = (await dpia('dokument', A)).out;
    expect(doc).toContain('### Co usunięto z oceny');
    expect(doc).toContain(
      '- Tabela skany_zlecen nie należy już do tej czynności. Powód: Skany usunięto, zlecenia przychodzą tylko z systemu NFZ. *(kierownik sklepu, 2027-02-01)*',
    );
  });

  it('an own risk is removed with a reason that the document shows; a removal by hand is named', async () => {
    const proposed = await dpia(
      'ryzyko',
      A,
      'zdrowie',
      '--usun',
      '--reason',
      'x',
      '--role',
      'kierownik sklepu',
    );
    expect(proposed.code).toBe(2);
    expect(proposed.err).toContain('--nie-dotyczy');
    expect((await dpia('ryzyko', A, 'wlasne-1', '--usun', '--role', 'kierownik sklepu')).code).toBe(
      2,
    );
    // by hand, after the closing: the decision names the risk that is gone
    const file = answers();
    writeFileSync(
      join(dir, 'stonekeep.dpia.yaml'),
      file.replace(/ {6}wlasne-1:\n(?: {8}.*\n)+/, ''),
    );
    const hand = await check();
    expect(hand.code).toBe(1);
    expect(hand.why('decyzja')).toContain(
      'ryzyko „wlasne-1” było w ocenie w dniu zakończenia, a w pliku go nie ma i nikt nie zapisał dlaczego',
    );
    writeFileSync(join(dir, 'stonekeep.dpia.yaml'), file);
    const removed = await dpia(
      ...['ryzyko', A, 'wlasne-1', '--usun', '--role', 'kierownik sklepu'],
      ...['--reason', 'Wyroby odbiera już tylko pacjent, za okazaniem dokumentu.'],
    );
    expect(removed.code).toBe(0);
    const after = await check();
    expect(after.code).toBe(1);
    expect(after.why('decyzja')).not.toContain('nikt nie zapisał dlaczego');
    for (const format of ['md', 'html']) {
      const doc = (await dpia('dokument', A, '--format', format)).out;
      expect(doc, format).toContain('Co usunięto z oceny');
      expect(doc, format).toContain(
        'Ryzyko „Osoba odbierająca wyrób dowiaduje się o rozpoznaniu pacjenta” usunięto z analizy. Powód: Wyroby odbiera już tylko pacjent, za okazaniem dokumentu.',
      );
    }
  });

  it('a field the scanner only suspects, outside the record, is a question and no finding', async () => {
    map((fields) => [
      ...fields,
      { ...column('oferty', 'stanowisko', 'demographic'), confidence: 0.55 },
    ]);
    const r = await dpia('sprawdz');
    expect(r.code).toBe(0);
    expect(r.out).toContain('Do sprawdzenia przez człowieka');
    expect(r.out).toContain('? tabela oferty: oferty.stanowisko (może:');
    expect(r.out).not.toContain('Dane osobowe poza rejestrem czynności');
    const json = JSON.parse((await dpia('sprawdz', '--json')).out) as {
      outside: unknown[];
      outsideQuestions: { table: string }[];
    };
    expect(json.outside).toEqual([]);
    expect(json.outsideQuestions.map((o) => o.table)).toEqual(['oferty']);
    // a clear field in the same table makes it a finding again
    map((fields) => [...fields, column('oferty', 'pesel_kandydata', 'national_id')]);
    const sure = await dpia('sprawdz');
    expect(sure.code).toBe(1);
    expect(sure.out).toContain('! tabela oferty');
  });
});

describe('stonekeep dpia: wording of the questions', () => {
  it('criterion 9 of the list carries its examples, and no article is printed twice', async () => {
    rmSync(join(dir, 'stonekeep.dpia.yaml'));
    const pre = (await dpia('wstepna', A)).out;
    expect(pre).toContain('serwisy oferujące pracę');
    expect(pre).toContain('Pomyśl o pracownikach i o kandydatach w rekrutacji');
    for (const out of [pre, (await dpia('pytania', A)).out, (await dpia('dokument', A)).out])
      expect(out).not.toMatch(/\((art\. \d+[^)]*)\) \(\1/);
  });

  it('the guide marks the values of today before the question of Art. 36 as the document does', async () => {
    writeFileSync(
      join(dir, 'stonekeep.dpia.yaml'),
      answers().replace(/ {4}priorConsultation:\n(?: {6}.*\n)+/, ''),
    );
    typed = ['2', '', 'k'];
    const r = await dpia('--role', 'właściciel sklepu');
    expect(r.out).toContain('[waga 4, skutek nieodwracalny, także przy małym prawdopodobieństwie]');
    expect(r.out).toContain('Niczego nie rozstrzygają: odpowiada człowiek.');
    expect(r.out).not.toContain('[obie wartości co najmniej 3]');
  });
});
