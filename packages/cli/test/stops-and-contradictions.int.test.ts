/**
 * Two things a run must not keep to itself: answers of one dialog that contradict each other about a row,
 * and what a run that stopped at questions did not reach.
 */
import { expect, it } from 'vitest';
import { sql } from '../../core/test/integration/harness.js';
import { notCarriedOut } from './carried-out.js';
import { shop, TWO } from './shop-run.js';

const s = shop('stops');

// B of the cloud (39 of 500 shops): "the rows stay" about the transfers, then "hers, delete" about their
// other column. The first answer won, and nothing said so.
it('answers that contradict each other about a row are named; the row stays and the request stays open', async () => {
  const url = await s.start(
    `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1,'ola@sklep.test');
     CREATE TABLE kategorie (id int PRIMARY KEY, name text, owner_id int REFERENCES klienci); INSERT INTO kategorie VALUES (1,'kat0',1);
     CREATE TABLE przelewy (id int PRIMARY KEY, od_klienta_id int NOT NULL REFERENCES klienci ON DELETE CASCADE, do_klienta_id int NOT NULL, kwota int); INSERT INTO przelewy VALUES (3,1,1,30);`,
  );
  const args = ['delete', '--apply', '--require-closable'];
  const r = await s.run(url, args, ['1', '2']);
  const said = r.out.replace(/\s+/g, ' ');
  expect(said).toContain(
    'przelewy: te dwie odpowiedzi przeczą sobie. O wierszach tej tabeli padło przed chwilą „wiersze zostają”, a teraz o kolumnie do_klienta_id „to jej dane: usuń”. Wiersze zostają, a sprawa zostanie otwarta.',
  );
  expect(notCarriedOut(args, r.code, r.out, 'none')).toBeUndefined();
  expect(r.code).not.toBe(0);
  expect(await sql(url, 'SELECT id FROM przelewy')).toEqual([{ id: 3 }]);
  expect(await sql(url, 'SELECT id FROM klienci')).toEqual([{ id: 1 }]);
}, 240_000);

// P4 of the cloud: the run stopped at the question about the transfers, and her order in the archive
// schema was in no line of it.
it('a run that stops at questions names the table of another schema that points at her rows', async () => {
  const url = await s.start(
    `${TWO} CREATE TABLE przelewy (id int PRIMARY KEY, od_klienta_id int NOT NULL REFERENCES klienci, do_klienta_id int NOT NULL REFERENCES klienci); INSERT INTO przelewy VALUES (1,1,2);
     CREATE SCHEMA archiwum; CREATE TABLE archiwum.zamowienia_stare (id int PRIMARY KEY, klient_id int REFERENCES public.klienci, kwota int); INSERT INTO archiwum.zamowienia_stare VALUES (1,1,10);`,
  );
  const r = await s.run(url, ['delete']);
  const said = r.out.replace(/\s+/g, ' ');
  expect(said).toMatch(/Zatrzymano: Ktoś musi najpierw rozstrzygnąć/);
  expect(said).toContain(
    'archiwum.zamowienia_stare (klient_id): tabela w innym schemacie ma klucz obcy do tabeli z tej sprawy, więc może wskazywać wiersze tej osoby. Ten przebieg czeka na odpowiedzi i tam nie zajrzał: po odpowiedziach plan to sprawdzi',
  );
  expect(await sql(url, 'SELECT id FROM archiwum.zamowienia_stare')).toEqual([{ id: 1 }]);
}, 240_000);

// The table of another schema is named for its key, not for its rows: nobody has looked at them.
it('such a table is named also when it is empty or holds only the order of another customer, and never as pointing at her', async () => {
  const QUESTION = `${TWO} CREATE TABLE przelewy (id int PRIMARY KEY, od_klienta_id int NOT NULL REFERENCES klienci, do_klienta_id int NOT NULL REFERENCES klienci); INSERT INTO przelewy VALUES (1,1,2);
     CREATE SCHEMA archiwum; CREATE TABLE archiwum.zamowienia_stare (id int PRIMARY KEY, klient_id int REFERENCES public.klienci, kwota int);`;
  for (const rows of ['', 'INSERT INTO archiwum.zamowienia_stare VALUES (2,2,20);']) {
    const url = await s.start(`${QUESTION} ${rows}`);
    const said = (await s.run(url, ['delete'])).out.replace(/\s+/g, ' ');
    expect(said).toMatch(/Zatrzymano: Ktoś musi najpierw rozstrzygnąć/);
    expect(said).toMatch(
      /archiwum\.zamowienia_stare \(klient_id\): [^.]*może wskazywać wiersze tej osoby/,
    );
    expect(said).not.toMatch(
      /archiwum\.zamowienia_stare \(klient_id\): [^.]*innym schemacie wskazuje wiersze/,
    );
  }
}, 240_000);

it('a table of another schema with a key to the table a question is about is named too', async () => {
  // Her orders are a question (no key gives them to her), and the note in the archive hangs on one.
  const url = await s.start(
    `${TWO} CREATE TABLE przelewy (id int PRIMARY KEY, od_klienta_id int NOT NULL REFERENCES klienci, do_klienta_id int NOT NULL REFERENCES klienci); INSERT INTO przelewy VALUES (1,1,2);
     CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, kwota int); INSERT INTO zamowienia VALUES (1,1,10),(3,2,30);
     CREATE SCHEMA archiwum; CREATE TABLE archiwum.notatki (id int PRIMARY KEY, zamowienie_id int REFERENCES public.zamowienia (id), ile int); INSERT INTO archiwum.notatki VALUES (1,1,5);`,
  );
  const said = (await s.run(url, ['delete'])).out.replace(/\s+/g, ' ');
  expect(said).toMatch(/zamowienia: w 1 wierszu jest wartość tej osoby \(klient_id\)/);
  expect(said).toMatch(
    /archiwum\.notatki \(zamowienie_id\): [^.]*może wskazywać wiersze tej osoby/,
  );
  expect(await sql(url, 'SELECT id FROM archiwum.notatki')).toEqual([{ id: 1 }]);
}, 240_000);
