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
    says: /zamowienia: 3 wiersze tej osoby/,
  },
};
/** Answers by which a person says that rows are not hers or stay for somebody else: then they may stay. */
const NOT_HERS =
  /To nie są jej dane|nie ma wśród nich jej wierszy|potrzebny w sprawie innej osoby|Nie dotyczą tej osoby/;

describe.each(Object.entries(SHOP))('%s', (_, shop) => {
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
        const said = { notHers: false };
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
            return Promise.resolve(choice);
          },
        };
        const args =
          what === 'export' ? ['export', '-o', zip] : ['delete', '--apply', '--require-closable'];
        const code = await main([...args, '--subject-env', 'KTO', '--connector', file], io);
        const where = `${what}, answer "${choice}"`;
        expect([where, [0, 4, 5].includes(code)]).toEqual([where, true]);
        expect(out).not.toMatch(/błąd bazy|\[DATABASE\]/);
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
        expect([where, JSON.stringify(await sql(url, shop.his))]).toEqual([where, before]);
        const left = await sql(url, shop.hers);
        if (left.length > 0 && !said.notHers) expect([where, code]).not.toEqual([where, 0]);
      }
    },
    120_000,
  );
});
