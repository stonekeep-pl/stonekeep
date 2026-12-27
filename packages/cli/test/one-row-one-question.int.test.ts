/**
 * One row, one question. Shapes of shops times the answers a person can give: in one run no row is named
 * by two questions, what happens to a row is what the answer to its question said, and the same answers
 * given with --place end with the same database, the same copy and the same exit code as in the dialog.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { notCarriedOut } from './carried-out.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-one-'));
const file = join(dir, 'stonekeep.connector.yaml');
let harness: PgHarness;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

const CONFIG = 'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n';
const TWO = `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1,'ola@sklep.test'),(2,'jan@sklep.test');`;

interface Shape {
  ddl: string;
  /** Every table of the shop but the people, to compare what is left. */
  tables: string[];
  /** How many rows of a table a question may name in one run, all questions together. */
  askable: Record<string, number>;
  /** Rows that no answer may take or change: of another customer, or of nobody he stands behind. */
  his: string;
  /**
   * The ids of rows that are hers in every reading. No deletion ends with "the request can be closed"
   * while one is left that nobody said "not hers" about.
   */
  hers?: string;
  /**
   * In how many questions at least the rows of a table have to be: one question is about rows that match
   * through one column of hers, so that no single answer takes a row found another way.
   */
  apart?: Record<string, number>;
  /** One of these questions has to say that the value is also the number of another person. */
  alsoHis?: true;
  /**
   * Why the same answers given with --place may end otherwise, where they do. The first two rules are held
   * to all the same.
   */
  placeDiffers?: string;
}

const SHAPES: Record<string, Shape> = {
  // N1 of the cloud on 0a9ec10.
  'her id and her second number in one column, which "hers" makes a key': {
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, nr int UNIQUE); INSERT INTO klienci VALUES (1,'ola@sklep.test',5001),(2,'jan@sklep.test',5002);
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, opis text); INSERT INTO zamowienia VALUES (1,1,'jej'),(2,5001,'jej'),(3,2,'jego'),(4,5002,'jego');`,
    tables: ['zamowienia'],
    askable: { zamowienia: 2 },
    his: 'SELECT * FROM zamowienia WHERE id > 2 ORDER BY id',
    hers: 'SELECT id FROM zamowienia WHERE id < 3',
  },
  // N2: her e-mail is unique among the people, as every e-mail is. That makes no second number of it.
  'her exact e-mail in a text, and e-mails are unique among the people': {
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text UNIQUE); INSERT INTO klienci VALUES (1,'ola@sklep.test'),(2,'jan@sklep.test');
      CREATE TABLE notatki (id int PRIMARY KEY, tresc text); INSERT INTO notatki VALUES (1,'ola@sklep.test');
      CREATE TABLE uwagi (id int PRIMARY KEY, tresc text); INSERT INTO uwagi VALUES (1,'jan@sklep.test');`,
    tables: ['notatki', 'uwagi'],
    askable: { notatki: 1 },
    his: 'SELECT * FROM uwagi',
    hers: 'SELECT id FROM notatki',
  },
  // P2: after "hers" about her category the dialog knows a key from categories to people, and the order
  // without a customer in the category of another customer was asked about a second time, as his.
  'an order of nobody with her e-mail, in a category another customer made': {
    ddl: `${TWO} CREATE TABLE kategorie (id int PRIMARY KEY, name text, utworzyl_id int); INSERT INTO kategorie VALUES (1,'kat0',1),(2,'kat1',2);
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), kategoria_id int REFERENCES kategorie (id), notatka text); INSERT INTO zamowienia VALUES (13,NULL,2,'pisała ola@sklep.test');`,
    tables: ['kategorie', 'zamowienia'],
    askable: { kategorie: 1, zamowienia: 1 },
    his: 'SELECT * FROM kategorie WHERE id = 2',
    hers: 'SELECT id FROM zamowienia UNION ALL SELECT id FROM kategorie WHERE id = 1',
  },
  'the same, and the database declares who made a category': {
    ddl: `${TWO} CREATE TABLE kategorie (id int PRIMARY KEY, name text, utworzyl_id int REFERENCES klienci (id)); INSERT INTO kategorie VALUES (2,'kat1',2);
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), kategoria_id int REFERENCES kategorie (id), notatka text); INSERT INTO zamowienia VALUES (13,NULL,2,'pisała ola@sklep.test');`,
    tables: ['kategorie', 'zamowienia'],
    askable: { zamowienia: 1 },
    his: 'SELECT * FROM kategorie',
    hers: 'SELECT id FROM zamowienia',
  },
  'a comment of a guest with her e-mail under the post of another customer': {
    ddl: `${TWO} CREATE TABLE posty (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), tresc text); INSERT INTO posty VALUES (2,2,'jego post');
      CREATE TABLE komentarze (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), post_id int REFERENCES posty (id), tresc text); INSERT INTO komentarze VALUES (5,NULL,2,'ola@sklep.test pisze');`,
    tables: ['posty', 'komentarze'],
    askable: { komentarze: 1 },
    his: 'SELECT * FROM posty',
    hers: 'SELECT id FROM komentarze',
  },
  // A line has no column of a customer: it is a part of his order, and no answer takes it.
  'a line of the order of another customer with her e-mail in it': {
    ddl: `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id)); INSERT INTO zamowienia VALUES (3,2);
      CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), uwagi text); INSERT INTO pozycje VALUES (7,3,'odbierze ola@sklep.test');`,
    tables: ['zamowienia', 'pozycje'],
    askable: { pozycje: 1 },
    his: 'SELECT * FROM pozycje UNION ALL SELECT id, klient_id, NULL FROM zamowienia',
  },
  'an order of nobody with her e-mail, in her own category': {
    ddl: `${TWO} CREATE TABLE kategorie (id int PRIMARY KEY, name text, klient_id int REFERENCES klienci (id)); INSERT INTO kategorie VALUES (1,'kat0',1);
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), kategoria_id int REFERENCES kategorie (id), notatka text); INSERT INTO zamowienia VALUES (13,NULL,1,'pisała ola@sklep.test');`,
    tables: ['kategorie', 'zamowienia'],
    askable: { kategorie: 1, zamowienia: 1 },
    his: 'SELECT 1 WHERE false',
    hers: 'SELECT id FROM zamowienia UNION ALL SELECT id FROM kategorie',
  },
  'her id and three second numbers of hers in a column that says no numbering': {
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, nr_klienta int UNIQUE, stary_id int); INSERT INTO klienci VALUES (1,'ola@sklep.test',501,701),(2,'jan@sklep.test',502,702);
      CREATE TABLE zgloszenia (id int PRIMARY KEY, customer_ref text, opis text); INSERT INTO zgloszenia VALUES (3,'1','jej'),(5,'501','jej'),(8,'701','jej'),(4,'502','jego'),(6,'2','jego');`,
    tables: ['zgloszenia'],
    askable: { zgloszenia: 3 },
    his: 'SELECT * FROM zgloszenia WHERE id IN (4, 6) ORDER BY id',
    hers: 'SELECT id FROM zgloszenia WHERE id IN (3, 5, 8)',
  },
  // K2: where the column holds her login or her uuid as well, it does not hold "nothing but numbers", and
  // the row with her id was in no question and stayed behind a request that was closed.
  'her id beside her login in a column that says no numbering': {
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, login text); INSERT INTO klienci VALUES (1,'ola@sklep.test','ola77'),(2,'jan@sklep.test','jan88');
      CREATE TABLE zgloszenia (id int PRIMARY KEY, customer_ref text, opis text); INSERT INTO zgloszenia VALUES (1,'1','jej'),(2,'ola77','jej'),(3,'2','jego'),(4,'jan88','jego');`,
    tables: ['zgloszenia'],
    askable: { zgloszenia: 2 },
    his: 'SELECT * FROM zgloszenia WHERE id > 2 ORDER BY id',
    hers: 'SELECT id FROM zgloszenia WHERE id < 3',
  },
  'her id beside her uuid in a column that says no numbering': {
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, uuid uuid); INSERT INTO klienci VALUES (1,'ola@sklep.test','11111111-1111-4111-8111-111111111111'),(2,'jan@sklep.test','22222222-2222-4222-8222-222222222222');
      CREATE TABLE zgloszenia (id int PRIMARY KEY, customer_ref text, opis text); INSERT INTO zgloszenia VALUES (1,'1','jej'),(2,'11111111-1111-4111-8111-111111111111','jej'),(3,'2','jego'),(4,'22222222-2222-4222-8222-222222222222','jego');`,
    tables: ['zgloszenia'],
    askable: { zgloszenia: 2 },
    his: 'SELECT * FROM zgloszenia WHERE id > 2 ORDER BY id',
    hers: 'SELECT id FROM zgloszenia WHERE id < 3',
    // P6 again: the row with her id and the row with her uuid are two questions.
    apart: { zgloszenia: 2 },
  },
  // P6: one side question covered rows that match through different columns of hers. Row 3 holds her
  // old id 3, which is the id of another customer; row 4 holds her id. One "hers" took both.
  'a number column that holds her id in one row and her old id, the id of another customer, in another':
    {
      ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, stary_id int UNIQUE); INSERT INTO klienci VALUES (1,'ola@sklep.test',3),(3,'iga@sklep.test',2);
      CREATE TABLE wnioski_txt (id int PRIMARY KEY, nr_klienta_txt text); INSERT INTO wnioski_txt VALUES (3,'3'),(4,'1');`,
      tables: ['wnioski_txt'],
      askable: { wnioski_txt: 2 },
      his: 'SELECT 1 WHERE false',
      hers: 'SELECT id FROM wnioski_txt WHERE id = 4',
      apart: { wnioski_txt: 2 },
      alsoHis: true,
    },
  // K3: the rules for personal data call `tax_class_id` a tax number, and so her tax class 2 was looked for
  // as a number of hers: the ticket of customer 2 was asked about as hers and went with "hers".
  'her tax class is the id of another customer': {
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, tax_class_id int, tax_group_id int); INSERT INTO klienci VALUES (1,'ola@sklep.test',2,3),(2,'jan@sklep.test',1,1),(3,'ewa@sklep.test',1,1);
      CREATE TABLE zgloszenia (id int PRIMARY KEY, klient int, opis text); INSERT INTO zgloszenia VALUES (1,1,'jej'),(2,2,'jego'),(3,3,'jej');`,
    tables: ['zgloszenia'],
    askable: { zgloszenia: 1 },
    his: 'SELECT * FROM zgloszenia WHERE id > 1 ORDER BY id',
    hers: 'SELECT id FROM zgloszenia WHERE id = 1',
  },
  // P3: the row matches her customer number 2, and 2 is the id of Jan. The question said neither.
  'her customer number, in a column of such numbers, is the id of another customer': {
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, nr_klienta int UNIQUE); INSERT INTO klienci VALUES (1,'ola@sklep.test',2),(2,'jan@sklep.test',1);
      CREATE TABLE zgloszenia (id int PRIMARY KEY, nr_klienta text, opis text); INSERT INTO zgloszenia VALUES (1,'001','jego'),(4,'2','jej');`,
    tables: ['zgloszenia'],
    askable: { zgloszenia: 1 },
    his: 'SELECT * FROM zgloszenia WHERE id = 1',
    hers: 'SELECT id FROM zgloszenia WHERE id = 4',
    apart: { zgloszenia: 1 },
    alsoHis: true,
  },
  // K4: no list knows the word `kundennummer`, but every one of 25 customers has another value in it, so
  // it numbers them. The row with hers was in no question, and the request closed over it.
  'her number in a column of the people that no list of names knows': {
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, kundennummer int); INSERT INTO klienci SELECT g, 'k' || g || '@sklep.test', 9000 + g FROM generate_series(1, 25) g;
      CREATE TABLE zgloszenia (id int PRIMARY KEY, klient text, opis text); INSERT INTO zgloszenia VALUES (1,'1','jej'),(2,'9001','jej'),(3,'2','jego'),(4,'9002','jego');`,
    tables: ['zgloszenia'],
    askable: { zgloszenia: 2 },
    his: 'SELECT * FROM zgloszenia WHERE id > 2 ORDER BY id',
    hers: 'SELECT id FROM zgloszenia WHERE id < 3',
    apart: { zgloszenia: 2 },
  },
  // K4 the other way: customers share the values of `xyz_id`, so it numbers something else, and the row
  // with her value in it is the row of nobody here. It was asked about as perhaps hers.
  'a column of the people with an unknown name whose values repeat': {
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, xyz_id int); INSERT INTO klienci VALUES (1,'ola@sklep.test',7),(2,'jan@sklep.test',8),(3,'ewa@sklep.test',8);
      CREATE TABLE zgloszenia (id int PRIMARY KEY, klient text, opis text); INSERT INTO zgloszenia VALUES (1,'1','jej'),(2,'7','niczyje'),(3,'2','jego');`,
    tables: ['zgloszenia'],
    askable: { zgloszenia: 1 },
    his: 'SELECT * FROM zgloszenia WHERE id > 1 ORDER BY id',
    hers: 'SELECT id FROM zgloszenia WHERE id = 1',
  },
  // A placeholder is no value: `xyz_id` is 0 for every customer who came later, and that one repeated 0
  // made the column "a number of something else". The row with her 9001 was passed over without a word.
  'a second number under an unknown name that is 0 for most customers': {
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, xyz_id int); INSERT INTO klienci SELECT g, 'k' || g || '@sklep.test', CASE WHEN g <= 5 THEN 9000 + g ELSE 0 END FROM generate_series(1, 25) g;
      CREATE TABLE zgloszenia (id int PRIMARY KEY, klient text, opis text); INSERT INTO zgloszenia VALUES (1,'1','jej'),(2,'9001','jej'),(3,'2','jego'),(4,'9002','jego');`,
    tables: ['zgloszenia'],
    askable: { zgloszenia: 2 },
    his: 'SELECT * FROM zgloszenia WHERE id > 2 ORDER BY id',
    hers: 'SELECT id FROM zgloszenia WHERE id < 3',
    apart: { zgloszenia: 2 },
  },
  // And the other way: her own old id is the placeholder 0. A row with 0 in it is no row of hers.
  'her old id is the placeholder 0': {
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, stary_id int); INSERT INTO klienci VALUES (1,'ola@sklep.test',0),(2,'jan@sklep.test',702),(3,'ewa@sklep.test',703);
      CREATE TABLE zgloszenia (id int PRIMARY KEY, klient text, opis text); INSERT INTO zgloszenia VALUES (1,'1','jej'),(2,'0','niczyje'),(3,'2','jego');`,
    tables: ['zgloszenia'],
    askable: { zgloszenia: 1 },
    his: 'SELECT * FROM zgloszenia WHERE id > 1 ORDER BY id',
    hers: 'SELECT id FROM zgloszenia WHERE id = 1',
  },
  // C of the cloud: she was entered twice, and both accounts have the customer number 7001. The row with
  // 7001 was in no question, no note and no count, and after "hers" it stayed in silence.
  'her customer number is also the number of her second account': {
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, customer_number text); INSERT INTO klienci SELECT g, 'k' || g || '@sklep.test', CASE WHEN g = 200 THEN '7001' ELSE (7000 + g)::text END FROM generate_series(1, 200) g;
      CREATE TABLE zgloszenia (id int PRIMARY KEY, customer_ref text, opis text); INSERT INTO zgloszenia VALUES (1,'1','jej'),(2,'7001','jej albo drugiego konta'),(3,'2','jego'),(4,'7002','jego');`,
    tables: ['zgloszenia'],
    askable: { zgloszenia: 2 },
    his: 'SELECT * FROM zgloszenia WHERE id > 2 ORDER BY id',
    hers: 'SELECT id FROM zgloszenia WHERE id < 3',
    apart: { zgloszenia: 2 },
  },
  // And what must not come back with it: a class that people share is no number of anybody.
  'her class, which other customers share, is asked about nowhere': {
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, klasa_id int, miasto_id int); INSERT INTO klienci SELECT g, 'k' || g || '@sklep.test', 7 + g % 3, 7 FROM generate_series(1, 60) g;
      CREATE TABLE zgloszenia (id int PRIMARY KEY, customer_ref text, opis text); INSERT INTO zgloszenia VALUES (1,'1','jej'),(2,'8','klasa'),(3,'7','miasto'),(4,'2','jego');`,
    tables: ['zgloszenia'],
    askable: { zgloszenia: 1 },
    his: 'SELECT * FROM zgloszenia WHERE id > 1 ORDER BY id',
    hers: 'SELECT id FROM zgloszenia WHERE id = 1',
  },
};

/** The same answer to every question, or answers in turn. */
const ANSWERS = ['1', '2', '3', '2,3', '3,2'];

interface Asked {
  table: string;
  rows: number;
  /** The words for --place that say the same, one for each column of the question. */
  place: string[];
  /** Her column that the rows of a side question matched through, and the column they are in. */
  from?: string;
  at?: string;
  /** Rows the chosen answer says it deletes or adds to the copy. */
  takes: number;
  /** Rows the answer says are not hers, or are left for somebody else; all, where it is about a column. */
  declined: number;
  /** An answer about a column or about her own rows, which the dialog keeps in the config. */
  config?: string;
  text: string;
}

type Kind = 'side' | 'shared' | 'theirs' | 'nobody' | 'rest' | 'plan' | 'copy';
const KIND: [RegExp, Kind][] = [
  [
    /^(\S+): w (\d+) wiersz\S* kolumna (\S+) ma tę samą wartość, co u tej osoby kolumna (\S+) /,
    'side',
  ],
  [
    /^(\S+): w (\d+) wiersz\S* kolumna (\S+) ma (?:wartość, która wskazuje dwie osoby|numer tej osoby, który ma też inna osoba)/,
    'shared',
  ],
  [
    /^(\S+): (\d+) wiersz\S* należ(?:y|ą) do innych osób, a w kolumn(?:ie|ach) (\S+(?:, \S+)*) /,
    'theirs',
  ],
  [
    /^(\S+): (\d+) wiersz\S* wskazuj(?:e|ą) na wiersze tej osoby w tabeli \S+ \(kolumna (\S+)\)/,
    'nobody',
  ],
  [/^(\S+): w (\d+) wiersz\S* kolumna (\S+) (?:ma numer tej osoby|zawiera dane)/, 'rest'],
  [/^(\S+): w (\d+) wiersz\S* jest jej (?:adres e-mail|numer telefonu) \(kolumna (\S+)\)/, 'rest'],
  // Rows below hers that name no customer, for the copy: an answer about the column, kept in the config.
  [/^(\S+): (\d+) wiersz\S* pod wierszami tej osoby, ale kolumna osoby \((\S+)\) jest/, 'copy'],
  // Her own rows of the plan that concern others too: an answer for the config, not about a place.
  [
    /^(\S+): (\d+) wiersz\S* tej osoby (?:dotyczy|dotyczą|może dotyczyć|mogą dotyczyć) też innych osób/,
    'plan',
  ],
];

/** The words of --place that say what the chosen answer said about rows of this kind. */
function wordFor(kind: Kind, answer: string): string | undefined {
  if (kind === 'plan' || kind === 'copy') return undefined;
  if (kind === 'theirs') return /^Zostaw je/.test(answer) ? 'leave' : undefined;
  if (kind === 'shared')
    return /^Sprawdzone, nie ma wśród nich/.test(answer) ? 'shared-not-hers' : undefined;
  const side = kind === 'side' ? 'side-' : '';
  if (/^To jej dane/.test(answer)) return `${side}hers`;
  return /^To nie są jej dane/.test(answer) ? `${side}not-hers` : undefined;
}

/**
 * What one question of the dialog was about and what the answer says. The wanted answer is the last one
 * where a question has fewer.
 */
function read(block: string, wanted: string): { choice: string; asked?: Asked } {
  const lines = block.split('\n');
  const first = lines.findIndex((l) => /^ {2}1\. /.test(l));
  const question = lines.slice(0, first).join('\n').trim();
  const options = lines.slice(first).flatMap((l) => / {2}\d+\. (.*)$/.exec(l)?.[1] ?? []);
  const choice = String(Math.min(Number(wanted), options.length));
  const answer = options[Number(choice) - 1] ?? '';
  for (const [pattern, kind] of KIND) {
    const m = pattern.exec(question);
    if (!m) continue;
    const [, table = '', rows = '0', columns = '', from] = m;
    const word = wordFor(kind, answer);
    const config =
      kind === 'plan'
        ? `sharedRows: { action: ${/^Zostaw/.test(answer) ? 'keep' : 'delete'}, reason: 'test' }`
        : kind === 'copy'
          ? /^Jeszcze nie wiem/.test(answer)
            ? undefined
            : `copyRows: [{ column: ${columns}, action: ${/^Pomiń/.test(answer) ? 'leave_out' : 'keep'}, reason: 'test' }]`
          : /nigdy nie wskazuje osoby/.test(answer)
            ? `notPerson: [{ column: ${columns}, reason: 'test' }]`
            : undefined;
    return {
      choice,
      asked: {
        table,
        rows: Number(rows),
        place: word === undefined ? [] : columns.split(', ').map((c) => `${table}.${c}=${word}`),
        ...(kind === 'side' && from !== undefined ? { from, at: `${table}.${columns}` } : {}),
        takes: Number(
          /^(?:To jej dane: (?:usuń|dodaj do kopii)|Usuń) (\d+) wiersz/.exec(answer)?.[1] ?? 0,
        ),
        declined: /nigdy nie wskazuje osoby/.test(answer)
          ? Infinity
          : /^(?:To nie są jej dane|Sprawdzone|Zostaw je bez zmian|Pomiń)/.test(answer)
            ? Number(rows)
            : 0,
        ...(config === undefined ? {} : { config }),
        text: `${question} >>> ${answer}`,
      },
    };
  }
  return { choice };
}

const copyOf = (zip: string): string =>
  existsSync(zip)
    ? Object.entries(unzipSync(readFileSync(zip)))
        .filter(([name]) => /^data\/.*\.json$/.test(name))
        .map(([name, f]) => `${name} ${strFromU8(f)}`)
        .sort()
        .join('\n')
    : 'no file';

// G2 of the cloud: a guest order below her category holds the address of Jan. It was asked about as a row
// of nobody, and nothing said whose address is in it.
it('a row of nobody that holds the address of another customer is named as such, without the address', async () => {
  const url = await harness.newDatabase();
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, email text UNIQUE); INSERT INTO klienci VALUES (1,'ola@sklep.test'),(2,'jan@sklep.test'),(3,'ewa@sklep.test');
     CREATE TABLE kategorie (id int PRIMARY KEY, utworzyl_id int, nazwa text); INSERT INTO kategorie VALUES (1,1,'Oli'),(2,2,'Jana');
     CREATE TABLE zamowienia (id int PRIMARY KEY, kategoria_id int NOT NULL REFERENCES kategorie, klient_id int REFERENCES klienci, email text, kwota int); INSERT INTO zamowienia VALUES (1,1,NULL,'jan@sklep.test',10),(2,1,NULL,'gosc@poczta.test',20),(3,1,1,'ola@sklep.test',30);`,
  );
  writeFileSync(file, CONFIG);
  let out = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
  };
  await main(
    [
      'delete',
      '--place',
      'kategorie.utworzyl_id=hers',
      '--subject-env',
      'KTO',
      '--connector',
      file,
    ],
    io,
  );
  const flat = out.replace(/\s+/g, ' ');
  expect(flat).toMatch(
    /zamowienia: 2 wiersze wskazują na wiersze tej osoby w tabeli kategorie .* Uwaga: w 1 wierszu z nich jest adres e-mail albo telefon innej osoby z tabeli osób, więc to może być jej wiersz, a nie osoby z wniosku\./,
  );
  expect(out).not.toContain('jan@sklep.test');
}, 120_000);

describe.each(Object.entries(SHAPES))('%s', (_, shape) => {
  const dump = async (url: string): Promise<string> => {
    const out: string[] = [];
    for (const t of ['klienci', ...shape.tables])
      out.push(`${t} ${JSON.stringify(await sql(url, `SELECT * FROM ${t} ORDER BY id`))}`);
    return out.join('\n');
  };
  const count = async (url: string, table: string): Promise<number> =>
    Number((await sql<{ n: string }>(url, `SELECT count(*)::text AS n FROM ${table}`))[0]?.n);

  it.each(ANSWERS)(
    'answers %s',
    async (answers) => {
      for (const what of ['delete', 'export'] as const) {
        const where = `${what}, answers ${answers}`;
        const zip = join(dir, 'd.zip');
        rmSync(zip, { force: true });
        const args = (out: string): string[] =>
          what === 'export' ? ['export', '-o', out] : ['delete', '--apply', '--require-closable'];
        const tail = ['--subject-env', 'KTO', '--connector', file];

        // The dialog.
        const url = await harness.newDatabase();
        await sql(url, shape.ddl);
        writeFileSync(file, CONFIG);
        const his = JSON.stringify(await sql(url, shape.his));
        const before = new Map<string, number>();
        for (const t of shape.tables) before.set(t, await count(url, t));
        let out = '';
        let read0 = 0;
        const turn = answers.split(',');
        const asked: Asked[] = [];
        const unread: string[] = [];
        const io: Io = {
          stdout: (t) => (out += t),
          stderr: (t) => (out += t),
          cwd: dir,
          env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
          ask: (q) => {
            const block = out.slice(read0);
            read0 = out.length;
            if (/^Zapisać je\?|Wykona/.test(q)) return Promise.resolve('tak');
            const wanted = turn[(asked.length + unread.length) % turn.length] ?? '1';
            const one = read(block.slice(block.lastIndexOf('\n\n') + 2), wanted);
            if (one.asked) asked.push(one.asked);
            else unread.push(block);
            return Promise.resolve(one.choice);
          },
        };
        const code = await main([...args(zip), ...tail], io);
        expect([where, notCarriedOut(args(zip), code, out)]).toEqual([where, undefined]);
        expect(out).not.toMatch(/błąd bazy|\[DATABASE\]/);
        // Every question of these shops is one this test can read.
        expect([where, unread]).toEqual([where, []]);
        // One row, one question.
        for (const t of shape.tables) {
          const named = asked.filter((a) => a.table === t);
          expect([
            where,
            t,
            named.map((a) => a.text),
            named.reduce((n, a) => n + a.rows, 0),
          ]).toEqual([
            where,
            t,
            named.map((a) => a.text),
            expect.toSatisfy((n: number) => n <= (shape.askable[t] ?? 0)),
          ]);
        }
        expect([where, JSON.stringify(await sql(url, shape.his))]).toEqual([where, his]);
        for (const [t, least] of Object.entries(shape.apart ?? {})) {
          const texts = asked.filter((a) => a.table === t).map((a) => a.text);
          expect([where, texts, texts.length]).toEqual([
            where,
            texts,
            expect.toSatisfy((n: number) => n >= least),
          ]);
          // And the one that may be another person's says so, with his column.
          if (shape.alsoHis !== true) continue;
          expect([where, texts.join('\n')]).toEqual([
            where,
            expect.stringMatching(
              /jest numer, który ma inna osoba \(kolumna id|u tej osoby jest w kolumnie stary_id, a u innej osoby w kolumnie id/,
            ),
          ]);
        }
        const after = await dump(url);
        const copy = copyOf(zip);
        // No request is closed over a row of hers that nobody declined.
        if (what === 'delete' && code === 0 && shape.hers !== undefined)
          expect([where, asked.map((a) => a.text), (await sql(url, shape.hers)).length]).toEqual([
            where,
            asked.map((a) => a.text),
            expect.toSatisfy((n: number) => n <= asked.reduce((sum, a) => sum + a.declined, 0)),
          ]);
        if (what === 'delete')
          // What the answers said is what happened: so many rows went, and no other.
          for (const t of Object.keys(shape.askable))
            expect([
              where,
              t,
              asked.map((a) => a.text),
              (before.get(t) ?? 0) - (await count(url, t)),
            ]).toEqual([
              where,
              t,
              asked.map((a) => a.text),
              asked.filter((a) => a.table === t).reduce((n, a) => n + a.takes, 0),
            ]);

        // The same answers with --place, in a database as it was.
        const again = await harness.newDatabase();
        await sql(again, shape.ddl);
        // What the dialog keeps in the config is no answer about a place: it is written there as well.
        const kept = new Map<string, string[]>();
        for (const a of asked)
          if (a.config !== undefined) kept.set(a.table, [...(kept.get(a.table) ?? []), a.config]);
        writeFileSync(
          file,
          `${CONFIG}${kept.size > 0 ? 'tables:\n' : ''}${[...kept]
            .map(([t, list]) => `  ${t}: { ${list.join(', ')} }\n`)
            .join('')}`,
        );
        rmSync(zip, { force: true });
        let said = '';
        const quiet: Io = {
          stdout: (t) => (said += t),
          stderr: (t) => (said += t),
          cwd: dir,
          env: { STONEKEEP_DATABASE_URL: again, KTO: '1' },
        };
        // Where one column has several side questions, the word says which column of hers it is about.
        const several = (a: Asked): boolean =>
          a.at !== undefined && asked.filter((b) => b.at === a.at).length > 1;
        const places = asked
          .flatMap((a) => a.place.map((p) => (several(a) ? `${p}:${a.from ?? ''}` : p)))
          .flatMap((p) => ['--place', p]);
        const all = [...args(zip), ...places, ...tail];
        if (what === 'delete')
          await main(
            all.filter((x) => x !== '--apply'),
            quiet,
          );
        const seen = /--apply --plan (\S+)/.exec(said)?.[1];
        const codeAgain = await main(seen === undefined ? all : [...all, '--plan', seen], quiet);
        expect([where, notCarriedOut(all, codeAgain, said)]).toEqual([where, undefined]);
        expect(said).not.toMatch(/błąd bazy|\[DATABASE\]/);
        expect([where, JSON.stringify(await sql(again, shape.his))]).toEqual([where, his]);
        if (shape.placeDiffers !== undefined) continue;
        expect([where, places, await dump(again)]).toEqual([where, places, after]);
        expect([where, places, copyOf(zip)]).toEqual([where, places, copy]);
        expect([where, places, codeAgain]).toEqual([where, places, code]);
      }
    },
    240_000,
  );
});
