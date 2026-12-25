/**
 * The question about her row that rows of others point at says, before the answer, in which rows of
 * others "delete" empties a column. A link from another schema that the database itself empties
 * (ON DELETE SET NULL) is such a row too.
 */
import { describe, expect, it } from 'vitest';
import { sql } from '../../core/test/integration/harness.js';
import { TWO, shop } from './shop-run.js';

const s = shop('far');
const LIST = `${TWO} CREATE TABLE jezyki (id int PRIMARY KEY, nazwa text, created_by int REFERENCES klienci (id)); INSERT INTO jezyki VALUES (1,'pl',2),(2,'ua',1);
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), jezyk_id int REFERENCES jezyki (id)); INSERT INTO zamowienia VALUES (1,2,2);
  CREATE SCHEMA crm; CREATE TABLE crm.oferty (id int PRIMARY KEY, jezyk_id int REFERENCES public.jezyki (id) ON DELETE SET NULL); INSERT INTO crm.oferty VALUES (1,2),(2,1);`;
const CONSEQUENCE =
  /jezyki: 1 wiersz tej osoby dotyczy też innych osób.* Jeśli go usuniesz, zmienią się wiersze innych osób: crm\.oferty: w 1 wierszu kolumna jezyk_id zostanie pusta; zamowienia: w 1 wierszu kolumna jezyk_id zostanie pusta\./;
const DELETE = ['delete', '--apply', '--require-closable'];
const offers = (url: string): Promise<unknown[]> =>
  sql(url, 'SELECT id, jezyk_id FROM crm.oferty ORDER BY id');

describe('her entry of a list that a row in another schema points at', () => {
  it('the question names that row before the answer, and the first answer changes nothing there', async () => {
    const url = await s.start(LIST);
    const r = await s.run(url, DELETE, ['2', '1']);
    expect(r.out.replace(/\n/g, ' ')).toMatch(CONSEQUENCE);
    expect(await offers(url)).toEqual([
      { id: 1, jezyk_id: 2 },
      { id: 2, jezyk_id: 1 },
    ]);
  }, 240_000);

  it('"delete" does what the question said', async () => {
    const url = await s.start(LIST);
    const r = await s.run(url, DELETE, ['2', '2']);
    expect(r.lastAsked).toBeGreaterThan(0);
    expect(r.out.slice(0, r.lastAsked).replace(/\n/g, ' ')).toMatch(CONSEQUENCE);
    expect(r.out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
    expect(await sql(url, 'SELECT id FROM jezyki ORDER BY id')).toEqual([{ id: 1 }]);
    expect(await offers(url)).toEqual([
      { id: 1, jezyk_id: null },
      { id: 2, jezyk_id: 1 },
    ]);
  }, 240_000);
});
