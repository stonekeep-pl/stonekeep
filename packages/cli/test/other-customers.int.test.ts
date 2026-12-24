/**
 * Shops where a number alone does not say whose a row is, through the terminal, with every answer a
 * person can give to all questions: no row of another customer is deleted, changed without a word or
 * copied, and no request closes while a row of hers is left that nobody called not hers.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { main, type Io } from '../src/index.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-whose-'));
const file = join(dir, 'stonekeep.connector.yaml');
let harness: PgHarness;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

const TWO = `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1,'ola@sklep.test'),(2,'jan@sklep.test');`;
const ORDERS = `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, kwota int); INSERT INTO zamowienia VALUES (1,1,10),(2,1,20),(3,2,30);`;
const SHOPS = `CREATE TABLE klienci (id int PRIMARY KEY, sklep_id int, nr int, email text, UNIQUE (sklep_id, nr)); INSERT INTO klienci VALUES (7,1,5,'ola@sklep.test'),(8,2,5,'jan@sklep.test');`;
const blog = (rule: string): string =>
  `${TWO} CREATE TABLE posty (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), tresc text);
   CREATE TABLE komentarze (id int PRIMARY KEY, klient_id int, post_id int ${rule}, tresc text);
   INSERT INTO posty VALUES (1,1,'jej post'),(2,2,'jego post');
   INSERT INTO komentarze VALUES (1,2,1,'jego komentarz'),(2,1,1,'jej komentarz');`;

interface Shop {
  who: string;
  ddl: string;
  /** Rows of other customers: they are there afterwards, with these values. */
  his: string;
  /** Rows of hers alone: while one is left, the request is open. */
  hers: string;
  /** What a copy of hers never holds. */
  never: string[];
  /** What a question says before the answer. */
  says?: RegExp;
  /** The same answers given on the command line, without a dialog. */
  places?: string[];
  /** A row of both: what a dialog may do with it after a question is not what is tested here. */
  onlyPlaces?: true;
  /** An answer that names a row of both people and takes it. */
  both?: RegExp;
}
const SHOP: Record<string, Shop> = {
  'a number of two customers, with the rest of the key': {
    who: '7',
    ddl: `${SHOPS} CREATE TABLE zamowienia (id int PRIMARY KEY, opis text, sklep_id int, klient_nr int); INSERT INTO zamowienia VALUES (1,'jej zamowienie',1,5),(2,'jego zamowienie',2,5);`,
    his: 'SELECT * FROM zamowienia WHERE id = 2',
    hers: 'SELECT id FROM zamowienia WHERE id = 1',
    never: ['jego zamowienie'],
  },
  'a number of two customers, without the rest of the key': {
    who: '7',
    ddl: `${SHOPS} CREATE TABLE zamowienia (id int PRIMARY KEY, opis text, klient_nr int); INSERT INTO zamowienia VALUES (1,'jej zamowienie',5),(2,'jego zamowienie',5);`,
    his: 'SELECT * FROM zamowienia WHERE id = 2',
    hers: 'SELECT id FROM zamowienia WHERE id = 1',
    never: ['jego zamowienie'],
    says: /zamowienia: w 2 wierszach kolumna klient_nr ma numer tej osoby, który ma też inna osoba z tabeli klienci\./,
  },
  'his order without a declared key, in her category': {
    who: '1',
    ddl: `${TWO} CREATE TABLE kategorie (id int PRIMARY KEY, name text, klient_id int REFERENCES klienci (id)); INSERT INTO kategorie VALUES (1,'kat0',1);
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, opis text, kategoria_id int REFERENCES kategorie (id)); INSERT INTO zamowienia VALUES (10,2,'jego zamowienie',1);`,
    his: 'SELECT id, klient_id, opis FROM zamowienia',
    hers: 'SELECT id FROM kategorie',
    never: ['jego zamowienie'],
    says: /kategorie: 1 wiersz tej osoby .* zamowienia: w 1 wierszu kolumna kategoria_id zostanie pusta\./,
  },
  'his orders with a declared key, in her category': {
    who: '1',
    ddl: `${TWO} CREATE TABLE kategorie (id int PRIMARY KEY, name text, klient_id int REFERENCES klienci (id)); INSERT INTO kategorie VALUES (1,'kat0',1);
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), opis text, kategoria_id int REFERENCES kategorie (id)); INSERT INTO zamowienia VALUES (10,2,'jego zamowienie',1),(11,2,'jego zamowienie',1),(12,2,'jego zamowienie',1);`,
    his: 'SELECT id, klient_id, opis FROM zamowienia ORDER BY id',
    hers: 'SELECT id FROM kategorie',
    never: ['jego zamowienie'],
    says: /kategorie: 1 wiersz tej osoby .* zamowienia: w 3 wierszach kolumna kategoria_id zostanie pusta\./,
  },
  'her number written another way': {
    who: '7',
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (7,'ola@sklep.test'),(2,'jan@sklep.test');
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id text, opis text); INSERT INTO zamowienia VALUES (9,'7','jej zamowienie'),(10,'007','jej zamowienie'),(11,'7.0','jej zamowienie'),(12,'+7','jej zamowienie'),(13,'2','jego zamowienie');`,
    his: 'SELECT * FROM zamowienia WHERE id = 13',
    hers: 'SELECT id FROM zamowienia WHERE id < 13',
    never: ['jego zamowienie'],
    says: /zamowienia: w 4 wierszach kolumna klient_id ma numer tej osoby.* W 3 wierszach numer jest zapisany inaczej/,
  },
  'her category without a declared key, his order in it (seed 9300352)': {
    who: '1',
    ddl: `${TWO} CREATE TABLE kategorie (id int PRIMARY KEY, name text, klient_id int); INSERT INTO kategorie VALUES (1,'kat0',1);
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), opis text, kategoria_id int REFERENCES kategorie (id)); INSERT INTO zamowienia VALUES (10,2,'jego zamowienie',1);`,
    his: 'SELECT id, klient_id, opis FROM zamowienia',
    hers: 'SELECT id FROM kategorie',
    never: ['jego zamowienie'],
    says: /kategorie: w 1 wierszu kolumna klient_id ma numer tej osoby.* Ten wiersz wskazują wiersze innych osób \(zamowienia: 1 wiersz\): one zostają, cokolwiek odpowiesz\./,
  },
  'his comment under her post, the link may be empty': {
    who: '1',
    ddl: blog('REFERENCES posty (id)'),
    his: 'SELECT id, klient_id, tresc FROM komentarze WHERE id = 1',
    hers: 'SELECT id FROM posty WHERE id = 1 UNION ALL SELECT id FROM komentarze WHERE id = 2',
    never: ['jego komentarz', 'jego post'],
    says: /posty: 1 wiersz tej osoby .* komentarze: w 1 wierszu kolumna post_id zostanie pusta\./,
  },
  'his comment under her post, the link may not be empty': {
    who: '1',
    ddl: blog('NOT NULL REFERENCES posty (id)'),
    his: 'SELECT * FROM komentarze WHERE id = 1',
    hers: 'SELECT id FROM posty WHERE id = 1 UNION ALL SELECT id FROM komentarze WHERE id = 2',
    never: ['jego komentarz', 'jego post'],
    says: /posty: 1 wiersz tej osoby .* Tego wiersza nie da się usunąć: .*komentarze\.post_id.* Cudzych wierszy nie usuwam\. .*--mode anonymize\./,
  },
  'his comment under her post, the link may not be empty and cascades': {
    who: '1',
    ddl: blog('NOT NULL REFERENCES posty (id) ON DELETE CASCADE'),
    his: 'SELECT * FROM komentarze WHERE id = 1',
    hers: 'SELECT id FROM posty WHERE id = 1 UNION ALL SELECT id FROM komentarze WHERE id = 2',
    never: ['jego komentarz', 'jego post'],
    says: /Tego wiersza nie da się usunąć/,
  },
  'a guest, a customer who is gone and an empty key in her category': {
    who: '1',
    ddl: `${TWO} CREATE TABLE kategorie (id int PRIMARY KEY, name text, klient_id int REFERENCES klienci (id)); INSERT INTO kategorie VALUES (1,'kat0',1);
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, opis text, kategoria_id int REFERENCES kategorie (id)); INSERT INTO zamowienia VALUES (10,0,'gosc',1),(11,-1,'gosc',1),(12,99,'gosc',1),(14,2,'jego zamowienie',1);`,
    his: 'SELECT id, klient_id, opis FROM zamowienia WHERE id = 14',
    hers: 'SELECT id FROM kategorie',
    never: ['jego zamowienie'],
    // The orders of nobody are asked about, and the order of customer 2 is not among them.
    says: /zamowienia: \d wiersze wskazują na wiersze tej osoby w tabeli kategorie \(kolumna kategoria_id\), ale nie mają wpisanej osoby \(klient_id: puste albo numer, którego nikt nie ma\)\./,
  },
  'an order without a customer in her category, with a declared key': {
    who: '1',
    ddl: `${TWO} CREATE TABLE kategorie (id int PRIMARY KEY, name text, klient_id int REFERENCES klienci (id)); INSERT INTO kategorie VALUES (1,'kat0',1);
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), opis text, kategoria_id int REFERENCES kategorie (id)); INSERT INTO zamowienia VALUES (13,NULL,'niczyje',1),(14,2,'jego zamowienie',1);`,
    his: 'SELECT id, klient_id, opis FROM zamowienia WHERE id = 14',
    hers: 'SELECT id FROM kategorie',
    never: ['jego zamowienie'],
    says: /zamowienia: 1 wiersz wskazuje na wiersze tej osoby w tabeli kategorie \(kolumna kategoria_id\), ale nie ma wpisanej osoby/,
  },
  'his opinion below her order, by a declared key with an unclear name': {
    who: '1',
    ddl: `${ORDERS} CREATE TABLE opinie (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), autor_id int NOT NULL REFERENCES klienci (id), tresc text);
      INSERT INTO opinie VALUES (1,1,2,'opinia Jana');`,
    his: 'SELECT * FROM opinie',
    hers: 'SELECT id FROM zamowienia WHERE klient_id = 1',
    never: ['opinia Jana'],
    places: ['zamowienia.klient_id=hers'],
  },
  // Found by the cloud on 3242afe: the dialog deleted his opinion after "delete, though it concerns
  // others", and the first question had promised that it stays. `autor_id` is no declared key here.
  'his opinion below her order, by a column that only may name a person': {
    who: '1',
    ddl: `${ORDERS} CREATE TABLE opinie (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), autor_id int, tresc text);
      INSERT INTO opinie VALUES (1,1,2,'opinia Jana');`,
    his: 'SELECT * FROM opinie',
    hers: 'SELECT id FROM zamowienia WHERE klient_id = 1',
    never: ['opinia Jana'],
    says: /Te wiersze wskazują wiersze innych osób \(opinie: 1 wiersz\): one zostają, cokolwiek odpowiesz\..* 4\. Kolumna opinie\.autor_id nigdy nie wskazuje klienta \(np\. to numer pracownika\)\. Zapamiętaj i zapytaj jeszcze raz\./,
    places: ['zamowienia.klient_id=hers'],
  },
  'his opinion below her order, which the database would delete with it': {
    who: '1',
    ddl: `${ORDERS} CREATE TABLE opinie (id int PRIMARY KEY, zamowienie_id int REFERENCES zamowienia (id) ON DELETE CASCADE, autor_id int, tresc text);
      INSERT INTO opinie VALUES (1,1,2,'opinia Jana');`,
    // The link to her order may be empty, so after a question about her order it may be emptied.
    his: 'SELECT id, autor_id, tresc FROM opinie',
    hers: 'SELECT id FROM zamowienia WHERE klient_id = 1',
    never: ['opinia Jana'],
    places: ['zamowienia.klient_id=hers'],
  },
  // On 8a7fcd2 the plan took her order and the database refused (23503, exit 2).
  'his opinion in another schema below her order': {
    who: '1',
    ddl: `${ORDERS} CREATE SCHEMA obce; CREATE TABLE obce.opinie (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES public.zamowienia (id), autor_id int, tresc text);
      INSERT INTO obce.opinie VALUES (1,1,2,'opinia Jana');`,
    his: 'SELECT * FROM obce.opinie',
    hers: 'SELECT id FROM zamowienia WHERE klient_id = 1',
    never: ['opinia Jana'],
    places: ['zamowienia.klient_id=hers'],
  },
  'his comment below her order, and his key cascades': {
    who: '1',
    ddl: `${ORDERS} CREATE TABLE komentarze (id int PRIMARY KEY, zamowienie_id int REFERENCES zamowienia (id) ON DELETE CASCADE, napisal_id int REFERENCES klienci (id) ON DELETE CASCADE, tresc text);
      INSERT INTO komentarze VALUES (1,1,2,'komentarz Jana');`,
    his: 'SELECT id, napisal_id, tresc FROM komentarze',
    hers: 'SELECT id FROM zamowienia WHERE klient_id = 1',
    never: ['komentarz Jana'],
    places: ['zamowienia.klient_id=hers'],
  },
  'his message to her below her order': {
    who: '1',
    ddl: `${ORDERS} CREATE TABLE wiadomosci (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id) ON DELETE CASCADE, od_id int REFERENCES klienci (id), do_id int REFERENCES klienci (id), tresc text);
      INSERT INTO wiadomosci VALUES (1,1,2,1,'wiadomosc Jana');`,
    his: 'SELECT id, od_id, tresc FROM wiadomosci',
    hers: 'SELECT id FROM zamowienia WHERE klient_id = 1',
    // A message to her is hers as well: in the dialog a person may put it into her copy or delete it,
    // after a question that says so. Without that question it stays.
    never: [],
    places: ['zamowienia.klient_id=hers'],
    onlyPlaces: true,
  },
  'an item of her order in his parcel, and the database would delete it itself': {
    who: '1',
    ddl: `${ORDERS} CREATE TABLE paczki (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id)); INSERT INTO paczki VALUES (1,2);
      CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id) ON DELETE CASCADE, paczka_id int NOT NULL REFERENCES paczki (id), tresc text);
      INSERT INTO pozycje VALUES (1,1,1,'pozycja w paczce Jana');`,
    his: 'SELECT * FROM pozycje UNION ALL SELECT id, klient_id, NULL, NULL FROM paczki',
    hers: 'SELECT id FROM zamowienia WHERE klient_id = 1',
    never: [],
    places: ['zamowienia.klient_id=hers'],
    // The item is of both: of her order and of his parcel. It stays with every answer about her orders;
    // only the question about the item itself, which says that it concerns others too, may take it.
    both: /^Usuń 1 wiersz, choć dotyczy też innych osób/,
  },
};
/** Answers by which a person says that rows are not hers or stay for somebody else: then they may stay. */
const NOT_HERS =
  /To nie są jej dane|nie ma wśród nich jej wierszy|potrzebny w sprawie innej osoby|Nie dotyczą tej osoby/;

describe.each(Object.entries(SHOP).filter(([, shop]) => shop.onlyPlaces !== true))(
  '%s',
  (_, shop) => {
    it.each(['', '1', '2', '3', '4'])(
      'answer "%s" to every question',
      async (choice) => {
        for (const what of ['export', 'delete'] as const) {
          const url = await harness.newDatabase();
          await sql(url, shop.ddl);
          writeFileSync(
            file,
            'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
          );
          const before = JSON.stringify(await sql(url, shop.his));
          const zip = join(dir, 'k.zip');
          rmSync(zip, { force: true });
          let out = '';
          const said = { notHers: false, both: false };
          const io: Io = {
            stdout: (t) => (out += t),
            stderr: (t) => (out += t),
            cwd: dir,
            env: { STONEKEEP_DATABASE_URL: url, KTO: shop.who },
            ask: (q) => {
              if (/^Zapisać je\?|Wykona/.test(q)) return Promise.resolve('tak');
              const options = out.slice(out.lastIndexOf('\n  1. '));
              const taken = new RegExp(`^  ${choice === '' ? '1' : choice}\\. (.*)$`, 'm').exec(
                options,
              );
              if (taken && NOT_HERS.test(taken[1] ?? '')) said.notHers = true;
              if (taken && shop.both?.test(taken[1] ?? '')) said.both = true;
              return Promise.resolve(choice);
            },
          };
          const args =
            what === 'export' ? ['export', '-o', zip] : ['delete', '--apply', '--require-closable'];
          const code = await main([...args, '--subject-env', 'KTO', '--connector', file], io);
          const where = `${what}, answer "${choice}"`;
          expect([where, [0, 4, 5].includes(code)]).toEqual([where, true]);
          expect(out).not.toMatch(/błąd bazy|\[DATABASE\]/);
          // Rows the program kept itself are not rows that "the database kept in spite of the operation".
          expect([where, out.includes('Baza zachowała wiersze mimo operacji')]).toEqual([
            where,
            false,
          ]);
          if (shop.says && what === 'delete')
            expect([where, shop.says.test(out.replace(/\n/g, ' '))]).toEqual([where, true]);
          if (what === 'export') {
            const copy = existsSync(zip)
              ? Object.entries(unzipSync(readFileSync(zip)))
                  .filter(([name]) => name.startsWith('data/'))
                  .map(([, f]) => strFromU8(f))
                  .join('\n')
              : '';
            for (const text of shop.never)
              expect([where, copy.includes(text)]).toEqual([where, false]);
            continue;
          }
          // His rows are there as they were; only a link to a row of hers that went may be empty, and
          // that column is not among the ones read here.
          if (said.both)
            expect(out).toMatch(/UWAGA: 1 wiersz z usuniętych dotyczy też innych osób/);
          else expect([where, JSON.stringify(await sql(url, shop.his))]).toEqual([where, before]);
          const left = await sql(url, shop.hers);
          if (left.length > 0 && !said.notHers) expect([where, code]).not.toEqual([where, 0]);
        }
      },
      120_000,
    );
  },
);

/**
 * The cloud found on 9fd5de5 that "hers" given with --place deleted the opinion of another customer and
 * closed the request, while the same answer in the dialog did not. Both come to one place in the engine.
 */
describe.each(Object.entries(SHOP).filter(([, shop]) => shop.places !== undefined))(
  '%s, answered with --place',
  (_, shop) => {
    it.each([
      ['export', []],
      ['delete', []],
      ['delete', ['--mode', 'anonymize']],
    ] as const)(
      '%s %j',
      async (what, more) => {
        const url = await harness.newDatabase();
        await sql(url, shop.ddl);
        writeFileSync(
          file,
          'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
        );
        const before = JSON.stringify(await sql(url, shop.his));
        const zip = join(dir, 'p.zip');
        rmSync(zip, { force: true });
        let out = '';
        const io: Io = {
          stdout: (t) => (out += t),
          stderr: (t) => (out += t),
          cwd: dir,
          env: { STONEKEEP_DATABASE_URL: url, KTO: shop.who },
        };
        const places = (shop.places ?? []).flatMap((p) => ['--place', p]);
        const args =
          what === 'export'
            ? ['export', '-o', zip]
            : ['delete', '--apply', '--require-closable', ...more];
        const all = [...args, ...places, '--subject-env', 'KTO', '--connector', file];
        // Without a dialog a plan is looked at first, and then exactly that plan is carried out.
        if (what === 'delete')
          await main(
            all.filter((x) => x !== '--apply'),
            io,
          );
        const seen = /--apply --plan (\S+)/.exec(out)?.[1];
        const code = await main(seen === undefined ? all : [...all, '--plan', seen], io);
        expect(out).not.toMatch(/błąd bazy|\[DATABASE\]/);
        if (what === 'delete' && shop.onlyPlaces === true) {
          // A row of both people needs an answer that --place cannot give: no plan is offered, and
          // nothing is changed.
          expect(seen).toBeUndefined();
          expect(JSON.stringify(await sql(url, shop.his))).toBe(before);
          expect(code).not.toBe(0);
          return;
        }
        if (what === 'delete') {
          // The plan was seen and carried out, and it changed rows: what stayed, stayed on purpose.
          expect(seen).toBeDefined();
          expect(out).not.toContain('--apply wymaga planu');
          expect(out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
        }
        if (what === 'export') {
          const copy = existsSync(zip)
            ? Object.entries(unzipSync(readFileSync(zip)))
                .filter(([name]) => name.startsWith('data/'))
                .map(([, f]) => strFromU8(f))
                .join('\n')
            : '';
          for (const text of shop.never) expect(copy).not.toContain(text);
          return;
        }
        expect(JSON.stringify(await sql(url, shop.his))).toBe(before);
        // A row of hers is left below his: the request is not closed.
        expect(await sql(url, shop.hers)).not.toEqual([]);
        expect(code).not.toBe(0);
      },
      120_000,
    );
  },
);

/**
 * Decided after 5131 runs of the cloud: a person may delete an entry of a list that she made and that rows
 * of others use, because the question says first what happens to those rows. So it has to say it always,
 * for every table, also where the database itself would empty the link; and the first answer keeps the row
 * and only takes her out of it.
 */
describe('her entry in a list that rows of others in two tables point at', () => {
  const LIST = `${TWO} CREATE TABLE jezyki (id int PRIMARY KEY, nazwa text, created_by int REFERENCES klienci (id)); INSERT INTO jezyki VALUES (1,'pl',2),(2,'ua',1);
    CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), jezyk_id int REFERENCES jezyki (id)); INSERT INTO zamowienia VALUES (1,2,2);
    CREATE TABLE faktury (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), jezyk_id int REFERENCES jezyki (id) ON DELETE SET NULL); INSERT INTO faktury VALUES (1,2,2);`;
  const HIS =
    'SELECT id, klient_id, jezyk_id FROM zamowienia UNION ALL SELECT id, klient_id, jezyk_id FROM faktury';
  const run = async (
    answers: string[],
  ): Promise<{ out: string; url: string; code: number; lastAsked: number }> => {
    const url = await harness.newDatabase();
    await sql(url, LIST);
    // How much was printed when the last question of the dialog was asked.
    let lastAsked = -1;
    writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n');
    let out = '';
    const io: Io = {
      stdout: (t) => (out += t),
      stderr: (t) => (out += t),
      cwd: dir,
      env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
      ask: (q) => {
        if (/^Zapisać je\?|Wykona/.test(q)) return Promise.resolve('tak');
        lastAsked = out.length;
        return Promise.resolve(answers.shift() ?? '');
      },
    };
    const code = await main(
      ['delete', '--apply', '--require-closable', '--subject-env', 'KTO', '--connector', file],
      io,
    );
    return { out: out.replace(/\n/g, ' '), url, code, lastAsked };
  };
  const CONSEQUENCE =
    /jezyki: 1 wiersz tej osoby dotyczy też innych osób.* Jeśli go usuniesz, zmienią się wiersze innych osób: faktury: w 1 wierszu kolumna jezyk_id zostanie pusta; zamowienia: w 1 wierszu kolumna jezyk_id zostanie pusta\./;

  it('the first answer keeps the entry and takes only her out of it; nothing of theirs changes', async () => {
    const { out, url } = await run(['1']);
    expect(out).toContain('Ta osoba jest w nich tylko wpisana: wiersze zostają, znika jej ślad.');
    expect(out).not.toContain('Usuń 1 wiersz, choć dotyczy też innych osób');
    expect(await sql(url, 'SELECT id, created_by FROM jezyki ORDER BY id')).toEqual([
      { id: 1, created_by: 2 },
      { id: 2, created_by: null },
    ]);
    expect(await sql(url, HIS)).toEqual([
      { id: 1, klient_id: 2, jezyk_id: 2 },
      { id: 1, klient_id: 2, jezyk_id: 2 },
    ]);
  }, 120_000);

  it('"it is her own" is followed by a question that names both tables, and its first answer keeps the entry', async () => {
    const { out, url, code } = await run(['2', '1']);
    expect(out).toMatch(CONSEQUENCE);
    expect(await sql(url, 'SELECT id FROM jezyki ORDER BY id')).toEqual([{ id: 1 }, { id: 2 }]);
    expect(await sql(url, HIS)).toEqual([
      { id: 1, klient_id: 2, jezyk_id: 2 },
      { id: 1, klient_id: 2, jezyk_id: 2 },
    ]);
    expect(code).not.toBe(0);
  }, 120_000);

  it('only after that question the entry goes, and their rows lose what the question said', async () => {
    const { out, url, lastAsked } = await run(['2', '2']);
    expect(out).toMatch(CONSEQUENCE);
    // The consequence is on the screen before the answer that deletes is taken.
    expect(lastAsked).toBeGreaterThan(0);
    expect(out.slice(0, lastAsked)).toMatch(CONSEQUENCE);
    expect(await sql(url, 'SELECT id FROM jezyki ORDER BY id')).toEqual([{ id: 1 }]);
    expect(await sql(url, HIS)).toEqual([
      { id: 1, klient_id: 2, jezyk_id: null },
      { id: 1, klient_id: 2, jezyk_id: null },
    ]);
  }, 120_000);
});

/**
 * A comment under her post that names nobody was a question of the copy about its text (`copyRows`). It is
 * one question for the copy and the deletion now, and the saved answer does not stop deciding in silence.
 */
it('an export says that a saved answer about the copy no longer decides rows without a person', async () => {
  const url = await harness.newDatabase();
  await sql(
    url,
    `${TWO} CREATE TABLE posty (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), tresc text); INSERT INTO posty VALUES (1,1,'post Oli');
     CREATE TABLE komentarze (id int PRIMARY KEY, klient_id int, post_id int NOT NULL REFERENCES posty (id), tresc text); INSERT INTO komentarze VALUES (1,NULL,1,'komentarz bez osoby');`,
  );
  writeFileSync(
    file,
    'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\ntables: { komentarze: { copyRows: [{ column: tresc, action: keep, reason: dawna odpowiedz }] } }\n',
  );
  const zip = join(dir, 'saved.zip');
  rmSync(zip, { force: true });
  let out = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
  };
  await main(['export', '-o', zip, '--subject-env', 'KTO', '--connector', file], io);
  expect(out.replace(/\n/g, ' ')).toMatch(
    /komentarze: 1 wiersz wskazuje na wiersze tej osoby w tabeli posty .*Zapisana w konfiguracji odpowiedź o kopii \(copyRows: tresc\) nie rozstrzyga już o takich wierszach.*--place "komentarze\.post_id=hers"/,
  );
  const copy = existsSync(zip)
    ? Object.values(unzipSync(readFileSync(zip)))
        .map((f) => strFromU8(f))
        .join('\n')
    : '';
  expect(copy).not.toContain('komentarz bez osoby');
}, 120_000);

/**
 * `autor_id` may be the number of an employee that a customer has too. Then a person says so about the
 * column, in the dialog as the last answer, and the rows are asked about anew.
 */
it('the last answer says that a column never names a customer, and then her order goes with what hangs below', async () => {
  const url = await harness.newDatabase();
  await sql(
    url,
    `${ORDERS} CREATE TABLE opinie (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), autor_id int, tresc text);
     INSERT INTO opinie VALUES (1,1,2,'notatka pracownika');`,
  );
  writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n');
  const run = async (args: string[], answers: string[]): Promise<{ out: string; code: number }> => {
    let out = '';
    const io: Io = {
      stdout: (t) => (out += t),
      stderr: (t) => (out += t),
      cwd: dir,
      env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
      ask: (q) =>
        Promise.resolve(/^Zapisać je\?|Wykona/.test(q) ? 'tak' : (answers.shift() ?? '1')),
    };
    const code = await main(['delete', ...args, '--subject-env', 'KTO', '--connector', file], io);
    return { out, code };
  };
  // A dry run: the answer is saved, and nothing is changed.
  const first = await run([], ['4']);
  expect(first.out).toContain(
    '4. Kolumna opinie.autor_id nigdy nie wskazuje klienta (np. to numer pracownika). Zapamiętaj i zapytaj jeszcze raz.',
  );
  expect(readFileSync(file, 'utf8')).toMatch(/notPerson:\s+- column: autor_id/);
  expect(await sql(url, 'SELECT id FROM opinie')).toEqual([{ id: 1 }]);
  // The next run asks about her orders anew, without rows of others below them.
  const { out, code } = await run(['--apply', '--require-closable'], ['2', '2', '2']);
  expect(out).not.toContain('wiersze innych osób (opinie');
  expect(await sql(url, 'SELECT id FROM zamowienia ORDER BY id')).toEqual([{ id: 3 }]);
  expect(await sql(url, 'SELECT id FROM opinie')).toEqual([]);
  expect(code).toBe(0);
}, 120_000);

it('without a dialog the way out is a line for the config', async () => {
  const url = await harness.newDatabase();
  await sql(
    url,
    `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), kwota int); INSERT INTO zamowienia VALUES (1,1,10),(3,2,30);
     CREATE TABLE opinie (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), autor_id int, tresc text);
     INSERT INTO opinie VALUES (1,1,2,'notatka pracownika');`,
  );
  writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n');
  let out = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
  };
  const code = await main(['delete', '--subject-env', 'KTO', '--connector', file], io);
  expect(out.replace(/\n\s*/g, ' ')).toMatch(
    /zamowienia: 1 wiersz tej osoby dotyczy też innych osób.*kolumna opinie\.autor_id nigdy nie wskazuje klienta \(np\. to numer pracownika\): tables: \{ opinie: \{ notPerson: \[\{ column: autor_id, reason: 'dlaczego' \}\] \} \}/,
  );
  expect(code).not.toBe(0);
}, 120_000);

/**
 * Found by the cloud on 3242afe: one answer about her e-mail took four orders by --place and two in the
 * dialog, because the dialog also wrote a link for `klient_id`, and a guest (0) and a customer who is gone
 * (99) behind such a link were taken for other people. The same answer, the same rows.
 */
describe('her e-mail in orders of a guest and of a customer who is gone', () => {
  const DDL = `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, email text, kwota int);
    INSERT INTO zamowienia VALUES (1,1,'ola@sklep.test',1),(2,NULL,'ola@sklep.test',2),(3,0,'ola@sklep.test',3),(4,99,'ola@sklep.test',4),(5,2,'jan@sklep.test',5);`;
  const left = async (args: string[], answers?: string[]): Promise<unknown[]> => {
    const url = await harness.newDatabase();
    await sql(url, DDL);
    writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n');
    let out = '';
    const io: Io = {
      stdout: (t) => (out += t),
      stderr: (t) => (out += t),
      cwd: dir,
      env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
      ...(answers === undefined
        ? {}
        : {
            ask: (q: string) =>
              Promise.resolve(/^Zapisać je\?|Wykona/.test(q) ? 'tak' : (answers.shift() ?? '1')),
          }),
    };
    const all = ['delete', ...args, '--subject-env', 'KTO', '--connector', file];
    await main(answers === undefined ? all : [...all, '--apply'], io);
    const seen = /--apply --plan (\S+)/.exec(out)?.[1];
    if (answers === undefined) await main([...all, '--apply', '--plan', seen ?? ''], io);
    expect(out).not.toMatch(/błąd bazy|\[DATABASE\]/);
    return sql(url, 'SELECT id FROM zamowienia ORDER BY id');
  };

  it('"hers" in the dialog and --place leave the same rows: only the order of the other customer', async () => {
    expect(await left([], ['2', '2', '2'])).toEqual([{ id: 5 }]);
    expect(await left(['--place', 'zamowienia.email=hers'])).toEqual([{ id: 5 }]);
  }, 120_000);
});
