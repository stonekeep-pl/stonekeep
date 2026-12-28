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
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { notCarriedOut } from './carried-out.js';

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
  /**
   * Rows of hers alone: while one is left, the request is open. Named by their ids: an order that has to
   * stay loses her number, and is her order all the same.
   */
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
  /**
   * "Hers" takes every row of `hers`, in the dialog (answer 2) and with --place; `closes`: and nothing of
   * hers is left open, so the request closes.
   */
  place?: 'takes' | 'closes';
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
    says: /kategorie: w 1 wierszu kolumna klient_id ma numer tej osoby.* Ten wiersz wskazują wiersze innych osób \(zamowienia: 1 wiersz\): one zostają, cokolwiek odpowiesz, a z nimi wiersze, na które wskazują\./,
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
    hers: 'SELECT id FROM zamowienia WHERE id < 3',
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
    hers: 'SELECT id FROM zamowienia WHERE id < 3',
    never: ['opinia Jana'],
    says: /Te wiersze wskazują wiersze innych osób \(opinie: 1 wiersz\): one zostają, cokolwiek odpowiesz, a z nimi wiersze, na które wskazują\..* 4\. Kolumna opinie\.autor_id nigdy nie wskazuje klienta \(np\. to numer pracownika\)\. Zapamiętaj i zapytaj jeszcze raz\./,
    places: ['zamowienia.klient_id=hers'],
  },
  'his opinion below her order, which the database would delete with it': {
    who: '1',
    ddl: `${ORDERS} CREATE TABLE opinie (id int PRIMARY KEY, zamowienie_id int REFERENCES zamowienia (id) ON DELETE CASCADE, autor_id int, tresc text);
      INSERT INTO opinie VALUES (1,1,2,'opinia Jana');`,
    // The link to her order may be empty, so after a question about her order it may be emptied.
    his: 'SELECT id, autor_id, tresc FROM opinie',
    hers: 'SELECT id FROM zamowienia WHERE id < 3',
    never: ['opinia Jana'],
    places: ['zamowienia.klient_id=hers'],
  },
  // On 8a7fcd2 the plan took her order and the database refused (23503, exit 2).
  'his opinion in another schema below her order': {
    who: '1',
    ddl: `${ORDERS} CREATE SCHEMA obce; CREATE TABLE obce.opinie (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES public.zamowienia (id), autor_id int, tresc text);
      INSERT INTO obce.opinie VALUES (1,1,2,'opinia Jana');`,
    his: 'SELECT * FROM obce.opinie',
    hers: 'SELECT id FROM zamowienia WHERE id < 3',
    never: ['opinia Jana'],
    places: ['zamowienia.klient_id=hers'],
  },
  'his comment below her order, and his key cascades': {
    who: '1',
    ddl: `${ORDERS} CREATE TABLE komentarze (id int PRIMARY KEY, zamowienie_id int REFERENCES zamowienia (id) ON DELETE CASCADE, napisal_id int REFERENCES klienci (id) ON DELETE CASCADE, tresc text);
      INSERT INTO komentarze VALUES (1,1,2,'komentarz Jana');`,
    his: 'SELECT id, napisal_id, tresc FROM komentarze',
    hers: 'SELECT id FROM zamowienia WHERE id < 3',
    never: ['komentarz Jana'],
    places: ['zamowienia.klient_id=hers'],
  },
  'his message to her below her order': {
    who: '1',
    ddl: `${ORDERS} CREATE TABLE wiadomosci (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id) ON DELETE CASCADE, od_id int REFERENCES klienci (id), do_id int REFERENCES klienci (id), tresc text);
      INSERT INTO wiadomosci VALUES (1,1,2,1,'wiadomosc Jana');`,
    his: 'SELECT id, od_id, tresc FROM wiadomosci',
    hers: 'SELECT id FROM zamowienia WHERE id < 3',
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
    hers: 'SELECT id FROM zamowienia WHERE id < 3',
    never: [],
    places: ['zamowienia.klient_id=hers'],
    // The item is of both: of her order and of his parcel. It stays with every answer about her orders;
    // only the question about the item itself, which says that it concerns others too, may take it.
    both: /^Usuń 1 wiersz, choć dotyczy też innych osób/,
  },
  // Found by the cloud on ee54c3f in 3 of 1,200 shops: `firma_id = 2` in her own row was read as a number
  // she is called by, so the request of customer 2 was offered as hers, deleted and copied.
  'her own row names a firm by the number of another customer': {
    who: '1',
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, firma_id int, opiekun_id int, polecajacy_id int); INSERT INTO klienci VALUES (1,'ola@sklep.test',2,2,2),(2,'jan@sklep.test',1,1,1);
      CREATE TABLE zgloszenia (id int PRIMARY KEY, customer_ref text, opis text); INSERT INTO zgloszenia VALUES (5,'1','jej zgloszenie'),(4,'2','jego zgloszenie');`,
    his: 'SELECT * FROM zgloszenia WHERE id = 4',
    hers: 'SELECT id FROM zgloszenia WHERE id = 5',
    never: ['jego zgloszenie'],
    says: /zgloszenia: w 1 wierszu kolumna customer_ref ma numer tej osoby/,
    places: ['zgloszenia.customer_ref=hers'],
    place: 'closes',
  },
  // `customer_ref` does not say which numbering it holds. A row with her second number, which is the id of
  // another customer, names two people: it is asked about with that reason, and no answer makes it hers.
  'her second number is the id of another customer': {
    who: '1',
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, nr_klienta int UNIQUE); INSERT INTO klienci VALUES (1,'ola@sklep.test',2),(2,'jan@sklep.test',7);
      CREATE TABLE zgloszenia (id int PRIMARY KEY, customer_ref text, opis text); INSERT INTO zgloszenia VALUES (5,'1','jej zgloszenie'),(4,'2','jego zgloszenie'),(6,'7','jego zgloszenie');`,
    his: 'SELECT * FROM zgloszenia WHERE id <> 5 ORDER BY id',
    hers: 'SELECT id FROM zgloszenia WHERE id = 5',
    never: ['jego zgloszenie'],
    says: /zgloszenia: w 1 wierszu kolumna customer_ref ma wartość, która wskazuje dwie osoby z tabeli klienci: u tej osoby jest w kolumnie nr_klienta, a u innej osoby w kolumnie id\. Nazwa kolumny nie mówi, którą numerację trzyma/,
    places: ['zgloszenia.customer_ref=hers'],
    place: 'takes',
  },
  // The same the other way round: her id is his number. And where the name says which numbering it is
  // (`id_klienta`), nothing is unclear: his row is his and is not asked about.
  'her id is the second number of another customer': {
    who: '1',
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, nr_klienta int UNIQUE); INSERT INTO klienci VALUES (1,'ola@sklep.test',2),(2,'jan@sklep.test',1);
      CREATE TABLE zgloszenia (id int PRIMARY KEY, klient_ref text, opis text); INSERT INTO zgloszenia VALUES (5,'1','czyje zgloszenie'),(4,'2','czyje zgloszenie');
      CREATE TABLE wnioski (id int PRIMARY KEY, id_klienta int, opis text); INSERT INTO wnioski VALUES (1,1,'jej wniosek'),(2,2,'jego wniosek');`,
    his: 'SELECT id, klient_ref, opis FROM zgloszenia UNION ALL SELECT id, id_klienta::text, opis FROM wnioski WHERE id = 2 ORDER BY 3, 1',
    hers: 'SELECT id FROM wnioski WHERE id = 1',
    never: ['jego wniosek', 'czyje zgloszenie'],
    says: /zgloszenia: w 2 wierszach kolumna klient_ref ma wartość, która wskazuje dwie osoby z tabeli klienci: u tej osoby jest w kolumnie id, nr_klienta, a u innej osoby w kolumnie nr_klienta, id\./,
  },
  // A second number that nobody else has is not passed over: silence would close a case over her row. It is
  // a question of its own, with the names of her columns, and "hers" about her id does not answer it.
  'her second number, which nobody else has': {
    who: '1',
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, nr_klienta int UNIQUE, external_id int, stary_id int, xyz_id int, firma_id int); INSERT INTO klienci VALUES (1,'ola@sklep.test',501,601,701,801,901),(2,'jan@sklep.test',502,602,702,802,902);
      CREATE TABLE zgloszenia (id int PRIMARY KEY, customer_ref text, opis text); INSERT INTO zgloszenia VALUES (3,'1','jej zgloszenie'),(5,'501','jej zgloszenie'),(7,'601','jej zgloszenie'),(8,'701','jej zgloszenie'),(9,'801','jej zgloszenie'),(4,'502','jego zgloszenie'),(6,'2','jego zgloszenie'),(10,'901','zgloszenie firmy');`,
    his: 'SELECT * FROM zgloszenia WHERE id IN (4, 6, 10) ORDER BY id',
    hers: 'SELECT id FROM zgloszenia WHERE id IN (3, 5, 7, 8, 9)',
    never: ['jego zgloszenie', 'zgloszenie firmy'],
    // One question for each column of hers: an answer about her old id is no answer about her card number.
    says: /zgloszenia: w 1 wierszu kolumna customer_ref ma numer tej osoby.* zgloszenia: w 1 wierszu kolumna customer_ref ma tę samą wartość, co u tej osoby kolumna external_id w tabeli klienci\..* co u tej osoby kolumna nr_klienta w tabeli klienci\..* co u tej osoby kolumna stary_id w tabeli klienci\..* co u tej osoby kolumna xyz_id w tabeli klienci\./,
    places: [
      'zgloszenia.customer_ref=hers',
      'zgloszenia.customer_ref=side-hers:external_id',
      'zgloszenia.customer_ref=side-hers:nr_klienta',
      'zgloszenia.customer_ref=side-hers:stary_id',
      'zgloszenia.customer_ref=side-hers:xyz_id',
    ],
    place: 'closes',
  },
  // Found by the cloud on 0a9ec10: "hers" about her id makes `klient_id` a key in the config, and a column
  // with a key was no place for a second number any more. The rows with her `nr` vanished from the
  // questions and from the report, and the request closed over them.
  'her second number in a column that an answer has just made a key': {
    who: '1',
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, nr int UNIQUE); INSERT INTO klienci VALUES (1,'ola@sklep.test',5001),(2,'jan@sklep.test',5002),(3,'ewa@sklep.test',5003);
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, opis text); INSERT INTO zamowienia VALUES (1,1,'jej zamowienie'),(2,5001,'jej zamowienie'),(3,2,'jego zamowienie'),(4,5002,'jego zamowienie');`,
    his: 'SELECT * FROM zamowienia WHERE id > 2 ORDER BY id',
    hers: 'SELECT id FROM zamowienia WHERE id < 3',
    never: ['jego zamowienie'],
    says: /zamowienia: w 1 wierszu kolumna klient_id ma numer tej osoby.* zamowienia: w 1 wierszu kolumna klient_id ma tę samą wartość, co u tej osoby kolumna nr w tabeli klienci\./,
    places: ['zamowienia.klient_id=hers', 'zamowienia.klient_id=side-hers'],
    place: 'closes',
  },
  // Found by the cloud in 724 of 1,000 shops: every place was compared with all her numbers at once.
  'her old id is the id of another customer, in a column of old ids': {
    who: '1',
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, stary_id int UNIQUE); INSERT INTO klienci VALUES (1,'ola@sklep.test',3),(2,'jan@sklep.test',1);
      CREATE TABLE stare_zamowienia (id int PRIMARY KEY, stary_id int, opis text); INSERT INTO stare_zamowienia VALUES (1,3,'jej zamowienie'),(2,1,'jego zamowienie');`,
    his: 'SELECT * FROM stare_zamowienia WHERE id = 2',
    hers: 'SELECT id FROM stare_zamowienia WHERE id = 1',
    never: ['jego zamowienie'],
    says: /stare_zamowienia: w 1 wierszu kolumna stary_id ma numer tej osoby/,
    places: ['stare_zamowienia.stary_id=hers'],
    place: 'closes',
  },
  'her group and her carer are customers 2 and 3': {
    who: '1',
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, grupa_id int, opiekun_id int); INSERT INTO klienci VALUES (1,'ola@sklep.test',2,3),(2,'jan@sklep.test',1,1),(3,'iga@sklep.test',2,2);
      CREATE TABLE wnioski (id int PRIMARY KEY, id_klienta int, opis text); INSERT INTO wnioski VALUES (1,1,'jej wniosek'),(2,2,'jego wniosek'),(3,3,'wniosek Igi');`,
    his: 'SELECT * FROM wnioski WHERE id > 1 ORDER BY id',
    hers: 'SELECT id FROM wnioski WHERE id = 1',
    never: ['jego wniosek', 'wniosek Igi'],
    says: /wnioski: w 1 wierszu kolumna id_klienta ma numer tej osoby/,
    places: ['wnioski.id_klienta=hers'],
    place: 'closes',
  },
  // One column, two questions: about rows of another customer with her phone in them, and about a row of
  // nobody. The answer to the first ("leave them") counted for the second as well, so her row stayed.
  'her phone in a note of his addresses and of an address of nobody': {
    who: '1',
    ddl: `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text); INSERT INTO klienci VALUES (1,'ola@sklep.test','600700800'),(2,'jan@sklep.test','511222333');
      CREATE TABLE adresy (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), uwagi text); INSERT INTO adresy VALUES (1,2,'adres Jana, dzwonic do Oli 600700800'),(2,2,'adres Jana, ola@sklep.test odbierze'),(3,NULL,'tel. 600700800');`,
    his: 'SELECT * FROM adresy WHERE id < 3 ORDER BY id',
    hers: 'SELECT id FROM adresy WHERE id = 3',
    never: ['adres Jana'],
    says: /adresy: 2 wiersze należą do innych osób.* adresy: w 1 wierszu kolumna uwagi zawiera dane/,
    places: ['adresy.uwagi=leave', 'adresy.uwagi=hers'],
    place: 'closes',
  },
  // Found by the cloud in 41 of 1,200 shops: "delete them with her rows" about an order of nobody below
  // her category wrote a key into the config, and the order stayed with an empty link in a closed request.
  'an order of nobody in a category that is hers by an undeclared column': {
    who: '1',
    ddl: `${TWO} CREATE TABLE kategorie (id int PRIMARY KEY, name text, owner_id int); INSERT INTO kategorie VALUES (1,'kat0',1);
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), kategoria_id int, opis text); INSERT INTO zamowienia VALUES (10,NULL,1,'zamowienie niczyje'),(11,2,NULL,'jego zamowienie');`,
    his: 'SELECT * FROM zamowienia WHERE id = 11',
    hers: 'SELECT id FROM zamowienia WHERE id = 10 UNION ALL SELECT id FROM kategorie',
    never: ['jego zamowienie'],
    says: /kategorie: w 1 wierszu kolumna owner_id ma numer tej osoby/,
    places: ['kategorie.owner_id=hers', 'zamowienia.kategoria_id=hers'],
    place: 'closes',
  },
};
it('the short side word is no answer where rows match through several columns of hers', async () => {
  const shop = SHOP['her second number, which nobody else has'];
  if (shop === undefined) throw new Error('no shop');
  const url = await harness.newDatabase();
  await sql(url, shop.ddl);
  writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n');
  const before = JSON.stringify(await sql(url, 'SELECT * FROM zgloszenia ORDER BY id'));
  let out = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: shop.who },
  };
  const code = await main(
    [
      'delete',
      '--place',
      'zgloszenia.customer_ref=side-hers',
      '--subject-env',
      'KTO',
      '--connector',
      file,
    ],
    io,
  );
  expect(code).toBe(0);
  const flat = out.replace(/\s+/g, ' ');
  expect(flat).toContain(
    'Odpowiedź --place "zgloszenia.customer_ref=side-..." nie mówi, o którą kolumnę tej osoby chodzi, więc jej nie biorę. Podaj ją tak:',
  );
  for (const c of ['external_id', 'nr_klienta', 'stary_id', 'xyz_id'])
    expect(flat).toContain(`--place "zgloszenia.customer_ref=side-hers:${c}"`);
  // Nothing of the four rows is in the plan.
  expect(flat).toMatch(/usuń klienci 1 wiersz/);
  expect(flat).not.toMatch(/usuń zgloszenia/);
  expect(JSON.stringify(await sql(url, 'SELECT * FROM zgloszenia ORDER BY id'))).toBe(before);
}, 120_000);

/** Answers by which a person says that rows are not hers or stay for somebody else: then they may stay. */
const NOT_HERS =
  /To nie są jej dane|nie ma wśród nich jej wierszy|potrzebny w sprawie innej osoby|Nie dotyczą tej osoby|nigdy nie wskazuje osoby/;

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
              // a question with fewer answers takes no such number: there the person presses Enter
              return Promise.resolve(taken ? choice : '');
            },
          };
          const args =
            what === 'export' ? ['export', '-o', zip] : ['delete', '--apply', '--require-closable'];
          const code = await main([...args, '--subject-env', 'KTO', '--connector', file], io);
          const where = `${what}, answer "${choice}"`;
          // With a cautious answer everything of hers may stay: then the run has to say that it changed nothing.
          expect([where, notCarriedOut(args, code, out, 'any')]).toEqual([where, undefined]);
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
          if (shop.place !== undefined && choice === '2') {
            expect([where, left]).toEqual([where, []]);
            expect(out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
            if (shop.place === 'closes') expect([where, code]).toEqual([where, 0]);
          }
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
        expect(notCarriedOut(all, code, out)).toBeUndefined();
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
        // An anonymization deletes them too: it clears the address that found them.
        if (shop.place !== undefined) {
          expect(await sql(url, shop.hers)).toEqual([]);
          if (shop.place === 'closes') expect(code).toBe(0);
          else expect(code).not.toBe(0);
          return;
        }
        // A row of hers is left below his, or was only cleared: the request is not closed.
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

/**
 * The key that an earlier dialog wrote into the config ("delete them with her rows, remember this key")
 * said nothing about whose an order without a customer is: it stayed with an empty link, and the request
 * closed. With the key in the config the row is asked about like below a key of the database.
 */
describe('an order of nobody below her category, over a key that only the config knows', () => {
  const DDL = `${TWO} CREATE TABLE kategorie (id int PRIMARY KEY, name text, owner_id int); INSERT INTO kategorie VALUES (1,'kat0',1);
    CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), kategoria_id int); INSERT INTO zamowienia VALUES (10,NULL,1),(11,2,NULL);`;
  const SAVED = `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\ntables:
  kategorie:
    foreignKeys:
      - column: owner_id
        references: klienci.id
    owner: [ owner_id ]
  zamowienia:
    foreignKeys:
      - column: kategoria_id
        references: kategorie.id\n`;
  const run = async (
    args: string[],
    answers?: string[],
  ): Promise<{ code: number; out: string; orders: unknown[]; categories: unknown[] }> => {
    const url = await harness.newDatabase();
    await sql(url, DDL);
    writeFileSync(file, SAVED);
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
    const all = [
      'delete',
      ...args,
      '--require-closable',
      '--subject-env',
      'KTO',
      '--connector',
      file,
    ];
    let code = await main(answers === undefined ? all : [...all, '--apply'], io);
    const seen = /--apply --plan (\S+)/.exec(out)?.[1];
    if (answers === undefined) code = await main([...all, '--apply', '--plan', seen ?? ''], io);
    expect(out).not.toMatch(/błąd bazy|\[DATABASE\]/);
    return {
      code,
      out,
      orders: await sql(url, 'SELECT * FROM zamowienia ORDER BY id'),
      categories: await sql(url, 'SELECT id FROM kategorie'),
    };
  };
  const HIS = [{ id: 11, klient_id: 2, kategoria_id: null }];

  it('"hers" deletes it, in the dialog and with --place', async () => {
    for (const r of [
      await run([], ['2', '2', '2', '2']),
      await run(['--place', 'zamowienia.kategoria_id=hers']),
    ]) {
      expect(r.out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
      expect(r.orders).toEqual(HIS);
      expect(r.categories).toEqual([]);
      expect(r.code).toBe(0);
    }
  }, 120_000);

  it('without an answer nothing of it changes and the request stays open', async () => {
    for (const r of [await run([], ['1', '1', '1', '1']), await run([])]) {
      expect(r.orders).toEqual([{ id: 10, klient_id: null, kategoria_id: 1 }, ...HIS]);
      expect(r.categories).toEqual([{ id: 1 }]);
      expect(r.code).not.toBe(0);
    }
  }, 120_000);
});

/**
 * A column called like ANOTHER table of people is an undeclared key to that table: her number 1 there is
 * Bob, user 1. Before, "hers" deleted his login and closed the request.
 */
describe('a column called like another table of people is no place of the customer', () => {
  it.each([
    ['users', 'user_id'],
    ['pracownicy', 'pracownik_id'],
    ['kontakty', 'kontakt_id'],
  ])(
    '%s.%s',
    async (people, column) => {
      const url = await harness.newDatabase();
      await sql(
        url,
        `${TWO} CREATE TABLE ${people} (id int PRIMARY KEY, email text, imie text); INSERT INTO ${people} VALUES (1,'bob@firma.test','Bob'),(2,'ala@firma.test','Ala');
       CREATE TABLE logowania (id int PRIMARY KEY, ${column} int, ip text); INSERT INTO logowania VALUES (1,1,'10.0.0.1'),(2,2,'10.0.0.2');`,
      );
      for (const answers of [['2', '2', '2', '2'], undefined]) {
        writeFileSync(
          file,
          'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
        );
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
                  Promise.resolve(
                    /^Zapisać je\?|Wykona/.test(q) ? 'tak' : (answers.shift() ?? '1'),
                  ),
              }),
        };
        const all = ['delete', '--subject-env', 'KTO', '--connector', file];
        const args =
          answers === undefined
            ? [...all, '--place', `logowania.${column}=hers`]
            : [...all, '--apply'];
        await main(args, io);
        const seen = /--apply --plan (\S+)/.exec(out)?.[1];
        if (answers === undefined && seen !== undefined)
          await main([...args, '--apply', '--plan', seen], io);
        expect(out).not.toMatch(/logowania: w \d+ wiersz/);
        expect(await sql(url, 'SELECT id FROM logowania ORDER BY id')).toEqual([
          { id: 1 },
          { id: 2 },
        ]);
      }
    },
    120_000,
  );
});

/**
 * Found by the cloud: Iga's order, which the customer served and handled, stayed out of her copy, and its
 * item went in, against the sentence of the same run that it is neither deleted nor copied.
 */
describe('an item of an order of another customer that she handled', () => {
  it('is in no copy of hers when the order is not, whatever is answered', async () => {
    const DDL = `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1,'ola@sklep.test'),(2,'jan@sklep.test'),(3,'iga@sklep.test');
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, agent_id int, obsluzyl_id int); INSERT INTO zamowienia VALUES (11,3,1,1);
      CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int REFERENCES zamowienia (id), opis text); INSERT INTO pozycje VALUES (2,11,'pozycja Igi, pisała ola@sklep.test');`;
    for (const answers of [
      ['2', '2', '1', '3', '3', '3'],
      ['2', '2', '2', '3', '3', '3'],
      ['2', '2', '2', '2', '2', '2'],
    ]) {
      const url = await harness.newDatabase();
      await sql(url, DDL);
      writeFileSync(
        file,
        'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
      );
      const zip = join(dir, 'i.zip');
      rmSync(zip, { force: true });
      let out = '';
      const io: Io = {
        stdout: (t) => (out += t),
        stderr: (t) => (out += t),
        cwd: dir,
        env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
        ask: (q) =>
          Promise.resolve(/^Zapisać je\?|Wykona/.test(q) ? 'tak' : (answers.shift() ?? '1')),
      };
      await main(['export', '-o', zip, '--subject-env', 'KTO', '--connector', file], io);
      expect(out).toMatch(
        /pozycje: 1 wiersz należy do innych osób.* Tych wierszy nie usuwam ani nie kopiuję\./,
      );
      const copy = existsSync(zip)
        ? Object.entries(unzipSync(readFileSync(zip)))
            .filter(([name]) => name.startsWith('data/'))
            .map(([, f]) => strFromU8(f))
            .join('\n')
        : '';
      expect(copy).not.toContain('pozycja Igi');
    }
  }, 120_000);
});

/**
 * WooCommerce (`wc_customer_lookup`): `customer_id` is the key of the table itself, with a numbering of its
 * own, and `user_id` is the link to the person. Read as the number of a person, the key made the result a
 * matter of chance: equal to the id of another user, her row was only unlinked and the request stayed open.
 */
describe('a key of the table itself that is called like a customer', () => {
  const run = async (
    ddl: string,
    config: string,
    answers: string[],
  ): Promise<{ code: number; out: string; rows: unknown[] }> => {
    const url = await harness.newDatabase();
    await sql(url, `${TWO} ${ddl}`);
    writeFileSync(
      file,
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${config}`,
    );
    let out = '';
    const io: Io = {
      stdout: (t) => (out += t),
      stderr: (t) => (out += t),
      cwd: dir,
      env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
      ask: (q) =>
        Promise.resolve(/^Zapisać je\?|Wykona/.test(q) ? 'tak' : (answers.shift() ?? '1')),
    };
    const code = await main(
      ['delete', '--apply', '--require-closable', '--subject-env', 'KTO', '--connector', file],
      io,
    );
    expect(out).not.toMatch(/błąd bazy|\[DATABASE\]/);
    return {
      code,
      out,
      rows: await sql(
        url,
        // NULL last on every server: PostgreSQL sorts it last, MySQL and MariaDB first.
        'SELECT * FROM (SELECT user_id, imie FROM lookup UNION ALL SELECT NULL, kwota::text FROM stats) x ORDER BY x.user_id IS NULL, x.user_id, x.imie',
      ),
    };
  };
  const LINKS = `tables:
  lookup:
    foreignKeys:
      - column: user_id
        references: klienci.id
    owner: [ user_id ]
  stats:
    foreignKeys:
      - column: customer_id
        references: lookup.customer_id\n`;

  it.each([
    ['her own id', 1, 2],
    ['the id of another customer', 2, 1],
    ['the id of nobody', 77, 78],
  ])(
    'with another link to the person it names a row of this table: equal to %s, her row goes and his stays',
    async (_, hers, his) => {
      const r = await run(
        `CREATE TABLE lookup (customer_id int PRIMARY KEY, user_id int, imie text); INSERT INTO lookup VALUES (${hers},1,'Ola'),(${his},2,'Jan');
         CREATE TABLE stats (id int PRIMARY KEY, customer_id int, kwota int); INSERT INTO stats VALUES (1,${hers},10),(2,${his},20);`,
        LINKS,
        [],
      );
      expect(r.out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
      expect(r.rows).toEqual([
        { user_id: 2, imie: 'Jan' },
        { user_id: null, imie: '20' },
      ]);
      expect(r.code).toBe(0);
    },
    120_000,
  );

  it.each([
    ['declared', 'REFERENCES klienci (id)', []],
    ['not declared, and a person says that it is she', '', ['2', '2']],
  ])(
    'without another link it is the number of the customer: %s',
    async (_, key, answers) => {
      const r = await run(
        `CREATE TABLE lookup (klient_id int PRIMARY KEY ${key}, user_id int, imie text); INSERT INTO lookup VALUES (1,NULL,'Ola'),(2,NULL,'Jan');
         CREATE TABLE stats (id int PRIMARY KEY, kwota int);`,
        '',
        [...answers],
      );
      expect(r.out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
      expect(r.rows).toEqual([{ user_id: null, imie: 'Jan' }]);
      expect(r.code).toBe(0);
    },
    120_000,
  );

  it('without another link and without an answer nothing of it goes, and the request stays open', async () => {
    const r = await run(
      `CREATE TABLE lookup (klient_id int PRIMARY KEY, user_id int, imie text); INSERT INTO lookup VALUES (1,NULL,'Ola'),(2,NULL,'Jan');
       CREATE TABLE stats (id int PRIMARY KEY, kwota int);`,
      '',
      ['1', '1'],
    );
    expect(r.out).toMatch(/lookup: w 1 wierszu kolumna klient_id ma numer tej osoby/);
    expect(r.rows).toEqual([
      { user_id: null, imie: 'Jan' },
      { user_id: null, imie: 'Ola' },
    ]);
    expect(r.code).not.toBe(0);
  }, 120_000);
});

/**
 * The cloud walked 1,434 sequences of answers on ff82916: a row of nobody below her order was asked about
 * after the order, so no truthful answer closed the request; `--place` left her number in an order that
 * had to stay; and the steps advised after a run could not work, because her own row was gone by then.
 */
describe('the way on: truthful answers close the request, and what is advised can be done', () => {
  const ITEMS = `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, kwota int); INSERT INTO zamowienia VALUES (1,1,10),(2,1,20),(9,2,90);
    CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), klient_id int, produkt text); INSERT INTO pozycje VALUES (1,1,NULL,'a'),(9,9,2,'jan');`;
  const HIS = { klienci: [2], zamowienia: [9], pozycje: [9] };
  interface Way {
    ddl: string;
    config?: string;
    /** The truthful answers, in the order of the questions. */
    answers: string[];
    places: string[];
    code: number;
    /** The ids left in every table, the same after both ways. */
    left: Record<string, number[]>;
    /** A column of a row that stays, with what it holds afterwards. */
    holds?: [query: string, value: unknown];
  }
  const WAY: Record<string, Way> = {
    'an item of nobody below her order': {
      ddl: ITEMS,
      answers: ['2', '2'],
      places: ['zamowienia.klient_id=hers', 'pozycje.zamowienie_id=hers'],
      code: 0,
      left: HIS,
    },
    'the same with the key of the orders in the config': {
      ddl: ITEMS,
      config: `tables: { zamowienia: { owner: [klient_id], foreignKeys: [{ column: klient_id, references: klienci.id }] } }\n`,
      answers: ['2'],
      places: ['pozycje.zamowienie_id=hers'],
      code: 0,
      left: HIS,
    },
    'three levels: an extra of nobody below the item of nobody': {
      ddl: `${ITEMS} CREATE TABLE dodatki (id int PRIMARY KEY, pozycja_id int NOT NULL REFERENCES pozycje (id), klient_id int, opis text); INSERT INTO dodatki VALUES (1,1,NULL,'d'),(9,9,2,'jan');`,
      answers: ['2', '2', '2'],
      places: [
        'zamowienia.klient_id=hers',
        'pozycje.zamowienie_id=hers',
        'dodatki.pozycja_id=hers',
      ],
      code: 0,
      left: { ...HIS, dodatki: [9] },
    },
    'a circle: her order names its main item': {
      ddl: `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, kwota int, glowna_id int); INSERT INTO zamowienia VALUES (1,1,10,1),(2,1,20,NULL),(9,2,90,9);
        CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), klient_id int, produkt text); INSERT INTO pozycje VALUES (1,1,NULL,'a'),(9,9,2,'jan');
        ALTER TABLE zamowienia ADD FOREIGN KEY (glowna_id) REFERENCES pozycje (id);`,
      answers: ['2', '2'],
      places: ['zamowienia.klient_id=hers', 'pozycje.zamowienie_id=hers'],
      code: 0,
      left: HIS,
    },
    'his opinion needs her order: the order stays without her number': {
      ddl: `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, kwota int); INSERT INTO zamowienia VALUES (1,1,10),(2,1,20),(3,2,30);
        CREATE TABLE opinie (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), autor_id int REFERENCES klienci (id), tresc text); INSERT INTO opinie VALUES (1,1,2,'jego opinia');`,
      answers: ['2', '1'],
      places: ['zamowienia.klient_id=hers'],
      code: 4,
      left: { klienci: [2], zamowienia: [1, 3], opinie: [1] },
      holds: ['SELECT klient_id AS v FROM zamowienia WHERE id = 1', null],
    },
  };
  const BASE = ['delete', '--require-closable', '--subject-env', 'KTO', '--connector', file];
  const start = async (way: Way): Promise<string> => {
    const url = await harness.newDatabase();
    await sql(url, way.ddl);
    writeFileSync(
      file,
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${way.config ?? ''}`,
    );
    return url;
  };
  const run = async (
    url: string,
    args: readonly string[],
    answers?: string[],
  ): Promise<{ code: number; out: string }> => {
    let out = '';
    const io: Io = {
      stdout: (t) => (out += t),
      stderr: (t) => (out += t),
      cwd: dir,
      env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
      ...(answers
        ? {
            ask: (q: string) =>
              Promise.resolve(/^Zapisać je\?|Wykona/.test(q) ? 'tak' : (answers.shift() ?? '1')),
          }
        : {}),
    };
    const code = await main([...BASE, ...args], io);
    expect(out).not.toMatch(/błąd bazy|\[DATABASE\]/);
    return { code, out };
  };
  /** What the program says to repeat the command with, word for word. */
  const printed = (out: string): string[] | undefined =>
    /powtórz polecenie z: (.+)$/m
      .exec(out)?.[1]
      ?.split(' ')
      .map((x) => x.replace(/^"|"$/g, ''));
  const left = async (url: string, way: Way): Promise<Record<string, number[]>> =>
    Object.fromEntries(
      await Promise.all(
        Object.keys(way.left).map(
          async (t) =>
            [
              t,
              (await sql<{ id: number }>(url, `SELECT id FROM ${t} ORDER BY id`)).map((r) => r.id),
            ] as const,
        ),
      ),
    );
  /** After a real run that took her own row away, no command is advised: none could find her. */
  const nothingUndoable = (out: string): void => {
    const after = out.slice(out.lastIndexOf('Gotowe: w jednej transakcji'));
    expect(after).not.toMatch(/to samo polecenie z|uruchom ponownie z odpowiedzią|--place/);
  };

  it.each(Object.entries(WAY))(
    '%s',
    async (_, way) => {
      const inDialog = await start(way);
      const talk = await run(inDialog, ['--apply'], [...way.answers]);
      expect(talk.out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
      expect([talk.code, await left(inDialog, way)]).toEqual([way.code, way.left]);
      nothingUndoable(talk.out);

      const byPlace = await start(way);
      const places = way.places.flatMap((p) => ['--place', p]);
      const seen = await run(byPlace, places);
      const next = printed(seen.out);
      expect(next).toBeDefined();
      const done = await run(byPlace, [...places, ...(next ?? [])]);
      expect(done.out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
      expect([done.code, await left(byPlace, way)]).toEqual([way.code, way.left]);
      nothingUndoable(done.out);
      for (const url of way.holds ? [inDialog, byPlace] : [])
        expect(await sql(url, way.holds?.[0] ?? '')).toEqual([{ v: way.holds?.[1] }]);
      // Her own row is gone, so the same command finds nobody: that is why nothing above may advise it.
      expect((await run(byPlace, places)).code).toBe(5);
    },
    180_000,
  );

  it('the answers of a dialog about rows without a key are in the line that carries the plan out', async () => {
    const way: Way = {
      ddl: `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, email text, kwota int); INSERT INTO zamowienia VALUES (1,1,'ola@sklep.test',10),(2,NULL,'ola@sklep.test',20),(3,0,'ola@sklep.test',30),(4,99,'ola@sklep.test',40),(5,2,'jan@sklep.test',50);`,
      answers: ['2'],
      places: [],
      code: 0,
      left: { klienci: [2], zamowienia: [5] },
    };
    const url = await start(way);
    // A dry run in a terminal: the questions are answered, the plan is shown, nothing is changed.
    const seen = await run(url, [], [...way.answers]);
    expect(await left(url, way)).toEqual({ klienci: [1, 2], zamowienia: [1, 2, 3, 4, 5] });
    expect(seen.out).toMatch(/usuń +zamowienia +3 wiersze/);
    expect(seen.out).toMatch(
      /dotyczą tylko tej sprawy\. Nie ma ich w konfiguracji, więc następne polecenie musi je powtórzyć: --place "zamowienia\.email=hers"/,
    );
    const next = printed(seen.out);
    expect(next).toContain('--place');
    // Word for word, in a script: exactly that plan.
    const done = await run(url, next ?? []);
    expect(done.out).toMatch(/Gotowe: w jednej transakcji zmieniono 5 wierszy/);
    expect([done.code, await left(url, way)]).toEqual([way.code, way.left]);
  }, 120_000);

  it('before her own row goes, the dry run says that the rest has to be answered first', async () => {
    const way = WAY['his opinion needs her order: the order stays without her number'];
    if (!way) throw new Error('no such shop');
    const url = await start(way);
    const seen = await run(url, []);
    expect(seen.out).toMatch(
      /odpowiedz \(--place\) przed wykonaniem planu: po nim wpisu tej osoby nie będzie/,
    );
    // And it can be done: the same command with the answer finds her and plans her rows.
    const again = await run(url, ['--place', 'zamowienia.klient_id=hers']);
    expect(again.out).toMatch(/odłącz +zamowienia +1 wiersz, wyczyść w nim: klient_id/);
    expect(again.out).toMatch(/Znika z nich tylko numer tej osoby \(klient_id\)/);
    // In the dialog the question about such a row says the same before the answer.
    const asked = await run(await start(way), [], ['2', '1']);
    expect(asked.out).toMatch(
      /Wpis tej osoby też zniknie i żadne polecenie już jej potem nie znajdzie: jeśli w takim wierszu są jej dane, wyczyść je przed usuwaniem/,
    );
  }, 120_000);

  it('where her own row stays, the advised anonymization is run as printed and clears it', async () => {
    const way: Way = {
      ddl: blog('NOT NULL REFERENCES posty (id)'),
      answers: ['2'],
      places: [],
      code: 4,
      left: { klienci: [1, 2], posty: [1, 2], komentarze: [1] },
    };
    const url = await start(way);
    const first = await run(url, ['--apply'], [...way.answers]);
    expect([first.code, await left(url, way)]).toEqual([way.code, way.left]);
    const advice = /to samo polecenie z (--mode anonymize)/.exec(
      first.out.slice(first.out.lastIndexOf('Gotowe: w jednej transakcji')),
    )?.[1];
    expect(advice).toBe('--mode anonymize');
    const second = await run(url, ['--apply', ...(advice ?? '').split(' ')], []);
    expect(second.out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
    expect(second.code).not.toBe(5);
    expect(
      await sql(url, `SELECT count(*)::int AS n FROM klienci WHERE email LIKE 'ola@%'`),
    ).toEqual([{ n: 0 }]);
    expect(await sql(url, 'SELECT tresc FROM komentarze')).toEqual([{ tresc: 'jego komentarz' }]);
  }, 120_000);

  it('an anonymization says what becomes of rows of nobody below hers: they stay, without what is known', async () => {
    const way = WAY['the same with the key of the orders in the config'];
    if (!way) throw new Error('no such shop');
    const url = await start(way);
    const { out } = await run(url, ['--apply', '--mode', 'anonymize'], ['2']);
    expect(out).toMatch(/pozycje: 1 wiersz wskazuje na wiersze tej osoby/);
    expect(out).toMatch(/2\. To jej dane: 1 wiersz zostaje, a znikną z nich dane osobowe/);
    expect(out).not.toMatch(/To jej dane: usuń/);
    expect(out).not.toMatch(/To jej dane: wyczyść 1 wiersz/);
    expect(await sql(url, 'SELECT * FROM pozycje WHERE id = 1')).toEqual([
      { id: 1, zamowienie_id: 1, klient_id: null, produkt: 'a' },
    ]);
  }, 120_000);
});
