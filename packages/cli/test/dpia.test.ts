/**
 * `stonekeep dpia`: the pre-check, the answers of people, the document, and above all the check that
 * says which answer is older than the project. Every scenario starts from the finished assessment of the
 * example shop and changes the data map or the record the way a release would.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

  it('large scale with health data is the case of Art. 35(3)(b); two criteria of a list point to it too', async () => {
    await dpia('kryterium', A, 'osoby-wymagajace-ochrony', 'tak', '--role', 'IOD');
    expect((await dpia('wstepna', A)).out).toContain('2 z wytycznych WP 248');
    const scale = await dpia('kryterium', A, 'duza-skala', 'tak', '--role', 'IOD');
    expect(scale.out).toContain('wskazuje na potrzebę oceny skutków');
    expect(scale.out).toContain('art. 35 ust. 3 lit. b');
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
    const no = await dpia('potrzeba', A, 'nie', '--role', 'właściciel', '--reason', 'bo tak');
    expect(no.code).toBe(0);
    expect(no.err).toContain('wstępna ocena wskazuje na potrzebę');
  });
});

describe('stonekeep dpia: the document', () => {
  it('cannot be closed, and does not say "zakończona", while a required answer is missing', async () => {
    rmSync(join(dir, 'stonekeep.dpia.yaml'));
    await dpia('potrzeba', A, 'tak', '--role', 'właściciel', '--reason', 'dane o zdrowiu');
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

  it('a residual risk of 3 and 3 is shown beside the answer about Art. 36, and decides nothing', async () => {
    const r = await dpia(
      ...['ryzyko', A, 'zdrowie', '--prawdopodobienstwo', '3', '--waga', '4'],
      ...['--srodek', 'x', '--po-prawdopodobienstwo', '3', '--po-waga', '4', '--role', 'IOD'],
    );
    expect(r.out).toContain('art. 36');
    const doc = (await dpia('dokument', A)).out;
    expect(doc).toContain('**Wskazuje na wysokie ryzyko szczątkowe**');
    const yes = await dpia('konsultacje', A, 'tak', '--role', 'właściciel', '--reason', 'zostaje');
    expect(yes.out).toContain('konsultuje się z Prezesem UODO');
  });

  it('a risk needs both values before and after; measures cannot make it worse', async () => {
    const base = ['ryzyko', A, 'tozsamosc', '--role', 'IOD'];
    expect((await dpia(...base, '--prawdopodobienstwo', '5', '--waga', '1')).code).toBe(2);
    const worse = await dpia(
      ...base,
      ...['--prawdopodobienstwo', '1', '--waga', '1', '--srodek', 'x'],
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
    expect((await dpia('ryzyka', A)).out).toContain('wlasne-1: Pomylenie pacjentów');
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
    ]);
    expect(r.why('niezbednosc')).toContain(
      'nowa kolumna zlecenia_nfz.alergie w kategorii, która już tu była',
    );
    expect(r.keys('do-potwierdzenia')).toEqual(['decyzja', 'iod', 'konsultacje']);
    expect(r.keys('ok')).toEqual(
      expect.arrayContaining([
        ...['opis', 'skala', 'prawa', 'opinie-osob', 'potrzeba'],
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
      'niezbednosc',
      'opis',
      'ryzyko:dane-wrazliwe-u-odbiorcy',
      'ryzyko:niepozadana-zmiana',
      'ryzyko:nieuprawniony-dostep',
      'ryzyko:utrata-danych',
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
    ropa((t) =>
      t.replace('[Narodowy Fundusz Zdrowia]', '[Narodowy Fundusz Zdrowia, Biuro rachunkowe]'),
    );
    const r = await check();
    expect(r.code).toBe(1);
    expect(r.keys('nieaktualne')).toEqual([
      'opis',
      'prawa',
      'ryzyko:dane-wrazliwe-u-odbiorcy',
      'ryzyko:nieuprawniony-dostep',
      'ryzyko:tozsamosc',
      'ryzyko:zdrowie',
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
    ropa((t) => t.replace('recipients: [Narodowy Fundusz Zdrowia]', 'recipients: []'));
    const r = await check();
    expect(r.code).toBe(1);
    expect(r.keys('nieaktualne')).toEqual([
      'opis',
      'prawa',
      'ryzyko:dane-wrazliwe-u-odbiorcy',
      'ryzyko:nieuprawniony-dostep',
      'ryzyko:tozsamosc',
      'ryzyko:zdrowie',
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
    expect((await dpia('dokument', A)).out).toContain('**Ocena zakończona.**');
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
    expect(moved.keys('brak')).toEqual(['decyzja', 'iod', 'konsultacje']);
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
      'odpowiedz',
      A,
      'niezbednosc',
      'Alergie są potrzebne do doboru wyrobu.',
      '--role',
      'IOD',
    );
    await dpia(
      'potwierdz',
      A,
      'ryzyko:zdrowie',
      'ryzyko:dane-wrazliwe-u-odbiorcy',
      '--role',
      'IOD',
    );
    const mid = await check();
    expect(mid.keys('nieaktualne')).toEqual([]);
    expect(mid.keys('do-potwierdzenia')).toEqual(['decyzja', 'iod', 'konsultacje']);
    expect(mid.code).toBe(1);
    expect((await dpia('zakoncz', A, '--role', 'właściciel sklepu')).code).toBe(4);
    await dpia('potwierdz', A, 'iod', 'konsultacje', '--role', 'IOD');
    expect((await dpia('potwierdz', A, 'decyzja', '--role', 'IOD')).code).toBe(2);
    expect((await dpia('zakoncz', A, '--role', 'właściciel sklepu')).code).toBe(0);
    expect(await check()).toMatchObject({ code: 0, state: 'zakonczona' });
    // the facts the first answers were given on stay in the file for those that still rest on them
    expect(answers()).toMatch(/facts:\n {6}- id: 1\n[\s\S]*- id: 2\n/);
    expect(answers().startsWith('# Ocena skutków')).toBe(true);
  });

  it('ways of data in the code are facts when a report of flows is given, and are not guessed without it', async () => {
    const finding = {
      source: { fieldIds: ['zlecenia_nfz.rozpoznanie_choroby'] },
      sink: {
        recipient: { kind: 'application_log', name: 'logger' },
        location: { file: 'src/zlecenia.ts', line: 41, column: 3 },
      },
    };
    writeFileSync(
      join(dir, 'drogi.json'),
      JSON.stringify({ version: 2, kind: 'possible_paths', findings: [finding] }),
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
        'IOD',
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
      JSON.stringify({ version: 2, kind: 'possible_paths', findings: [] }),
    );
    const gone = await check(A, '--drogi', 'drogi.json');
    expect(gone.why('ryzyko:dane-w-logach')).toContain('nie ma już w kodzie');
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
    expect(doc).toContain('- **Ryzyka dla osób:** 6: ocenione 5, nie występuje 1, bez oceny 0');
    expect(doc).toContain('- **Po środkach wskazują na wysokie ryzyko:** żadne');
    expect(doc).toContain('- **Kto zdecydował i kiedy:** właściciel sklepu, 2026-12-21');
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
    expect(annex).toContain('Wszystkie odpowiedzi ludzi w tej tabeli: IOD, 2026-12-21.');
    expect(annex.match(/IOD, 2026-12-21/g)).toHaveLength(1);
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

  it('a measure that is not in place yet is shown with its deadline and its role', async () => {
    const lost = await dpia('ryzyko', A, 'tozsamosc', '--termin', '2027-03-31', '--role', 'IOD');
    expect(lost.code).toBe(2);
    expect(lost.err).toContain('--termin dotyczy środka');
    const past = await dpia(
      ...['ryzyko', A, 'zdrowie', '--srodek', 'x', '--termin', '2027-01-01', '--role', 'IOD'],
    );
    expect(past.code).toBe(2);
    expect(past.err).toContain('już minął');
    expect(answers()).toContain(
      `- text: ${PLANNED}\n            owner: programista\n            due: 2027-03-31`,
    );
    const r = await dpia('sprawdz', A);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`Środki w toku (1): ${PLANNED}, do 2027-03-31, programista`);
    const doc = (await dpia('dokument', A)).out;
    expect(doc).toContain('- **Środki w toku:** 1, najbliższy termin 2027-03-31');
    expect(doc).toContain(`${PLANNED} (w toku: do 2027-03-31, odpowiada: programista)`);
    expect(doc).toContain(`| ${PLANNED} | Użycie numeru identyfikacyjnego`);
    expect(doc).toContain('**Ocena zakończona.**');
  });

  it('after the deadline the check ends with 1; a measure in place asks nobody to confirm again', async () => {
    day = '2027-04-01';
    const late = await check();
    expect(late.code).toBe(1);
    expect(late.keys('nieaktualne')).toEqual(['srodek:tozsamosc:2']);
    expect(late.why('srodek:tozsamosc:2')).toContain(
      'termin 2027-03-31 minął, odpowiada: programista',
    );
    expect((await dpia('sprawdz', A)).out).toContain('ponownego przejrzenia: minął termin. Kod 1.');
    expect((await dpia('dokument', A)).out).not.toContain('**Ocena zakończona.**');
    expect((await dpia('zakoncz', A, '--role', 'właściciel sklepu')).code).toBe(4);
    expect((await dpia('ryzyko', A, 'tozsamosc', '--wykonano', '1', '--role', 'IOD')).code).toBe(2);
    expect((await dpia('ryzyko', A, 'tozsamosc', '--wykonano', '2', '--role', 'IOD')).code).toBe(0);
    expect(answers()).not.toContain('due:');
    expect(await check()).toMatchObject({ code: 0, state: 'zakonczona' });
  });

  it('the day of the next review: the check says when it has passed, and the review asks what no file shows', async () => {
    await dpia('ryzyko', A, 'tozsamosc', '--wykonano', '2', '--role', 'IOD');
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
    expect(bare.err).toContain('--skala tak|nie, --uzycie tak|nie, --dostawca tak|nie');
    const said = await dpia(
      ...['przeglad', A, '--do', '2028-12-21', '--skala', 'tak', '--uzycie', 'nie'],
      ...['--dostawca', 'nie', '--role', 'IOD'],
    );
    expect(said.out).toContain('Do ponownego przejrzenia po tym, co zgłoszono: skala.');
    const after = await check();
    expect(after.code).toBe(1);
    expect(after.keys('nieaktualne')).toEqual(['skala']);
    expect(after.why('skala')).toContain(
      'w przeglądzie z 2027-12-22 (IOD): zmieniła się liczba osób',
    );
    expect(after.keys('do-potwierdzenia')).toEqual(['decyzja', 'iod', 'konsultacje']);
    await dpia(
      'odpowiedz',
      A,
      'skala',
      'Około 2000 zleceń rocznie, trzy województwa.',
      '--role',
      'IOD',
    );
    await dpia('potwierdz', A, 'iod', 'konsultacje', '--role', 'IOD');
    expect((await dpia('zakoncz', A, '--role', 'właściciel sklepu')).code).toBe(0);
    expect(await check()).toMatchObject({ code: 0, state: 'zakonczona' });
  });

  it('a review of an activity nobody assesses sends the decision back', async () => {
    day = '2027-12-22';
    expect((await check('newsletter')).code).toBe(1);
    await dpia(
      ...['przeglad', 'newsletter', '--do', '2028-12-01', '--skala', 'nie', '--uzycie', 'tak'],
      ...['--dostawca', 'nie', '--role', 'IOD'],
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
    await dpia('kryterium', A, 'pozostale', 'nie', '--role', 'IOD');
    expect((await dpia()).out).toContain(
      'następny krok: stonekeep dpia potrzeba zlecenia-nfz tak|nie',
    );
    await dpia('potrzeba', A, 'tak', '--role', 'IOD', '--reason', 'dane o zdrowiu');
    expect((await dpia()).out).toContain(
      'następny krok: stonekeep dpia odpowiedz zlecenia-nfz opis',
    );
    rmSync(join(dir, 'stonekeep.ropa.yaml'));
    expect((await dpia()).code).toBe(2);
  });

  it('on a terminal asks one thing at a time; Enter is no answer; stopping loses nothing', async () => {
    rmSync(join(dir, 'stonekeep.dpia.yaml'));
    // activity 2, the role, an Enter, "tak" to the first question, then the terminal is left
    typed = ['2', 'IOD', '', 'tak', 'k'];
    const first = await dpia();
    expect(first.code).toBe(0);
    expect(first.out).toContain('Enter to nie odpowiedź');
    expect(first.out).toContain('Koniec na dziś. Odpowiedzi są zapisane');
    expect(answers()).toMatch(/ocena:\n {10}answer: tak\n {10}by: IOD/);
    expect(asked[0]).toContain('Która czynność? [1-3, Enter = wyjście]');

    // the next start goes on with the second question; Ctrl+C in the middle keeps what was answered
    typed = ['zlecenia-nfz', 'IOD', 'nie', '?', 'p', 'nie'];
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
    await dpia('kryterium', A, 'pozostale', 'nie', '--role', 'IOD');
    typed = [
      '2',
      // the decision and its reason; an empty reason is asked again
      ...['tak', '', 'Dane o zdrowiu pacjentów.'],
      // five questions of the description
      ...[
        'Opis przebiegu.',
        'Około 400 zleceń.',
        'Dane są wymagane.',
        'Klauzula przy formularzu.',
        'Nie pytano.',
      ],
      // first risk: applies, 3 and 3, one measure in place, one with a deadline and a role, end of list, 2 and 3
      ...[
        'tak',
        '3',
        '3',
        'logowanie dwuetapowe',
        '',
        'przegląd uprawnień',
        '2027-06-30',
        'kierownik sklepu',
        '',
      ],
      // measures cannot make it worse: asked again
      ...['4', '3', '2', '3'],
      // second risk: does not apply
      ...['nie', 'Zlecenia nie da się zmienić po pobraniu z systemu NFZ.'],
      'k',
    ];
    const r = await dpia('--role', 'IOD');
    expect(r.code).toBe(0);
    expect(r.out).toContain('Pusta odpowiedź nie jest zapisywana');
    expect(r.out).toContain('Po zastosowaniu środków ryzyko nie może być wyższe');
    expect(typed).toEqual([]);
    const state = await check();
    expect(state.keys('ok')).toEqual(
      expect.arrayContaining([
        ...['potrzeba', 'opis', 'skala', 'niezbednosc', 'prawa', 'opinie-osob'],
        ...['ryzyko:nieuprawniony-dostep', 'ryzyko:niepozadana-zmiana'],
      ]),
    );
    expect(answers()).toContain(
      '- text: przegląd uprawnień\n            owner: kierownik sklepu\n            due: 2027-06-30',
    );
    expect(answers()).toContain('residualLikelihood: 2');
  });

  it('after a change of the project asks whether the old answer still holds, then closes and sets the review', async () => {
    map((fields) => [...fields, column('zlecenia_nfz', 'alergie', 'health')]);
    typed = [
      '2',
      // necessity: a new answer; two risks: the old assessment still holds
      ...['nie', 'Alergie są potrzebne do doboru wyrobu.', 'tak', 'tak'],
      // the officer and Art. 36 confirm; closing; the day of the next review
      ...['tak', 'tak', 'tak', '2026-01-01', '2028-02-01'],
    ];
    const r = await dpia('--role', 'IOD');
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      'Do ponownego przejrzenia: Niezbędność i proporcjonalność (IOD, 2026-12-21)',
    );
    expect(r.out).toContain('nowa kolumna zlecenia_nfz.alergie w kategorii, która już tu była');
    expect(r.out).toContain('Ten dzień już był');
    expect(r.out).toContain('zlecenia-nfz: zakończona, aktualna.');
    expect(typed).toEqual([]);
    const state = await check();
    expect(state).toMatchObject({ code: 0, state: 'zakonczona' });
    expect((await dpia('sprawdz', A)).out).toContain('Następny przegląd: do 2028-02-01');
  });
});
