/**
 * A row below a place that a person called hers holds her row because a column without a key and without
 * the name of a customer (`autor_id`) has the number of another customer in it. That may be the number of
 * an employee. A dialog offers "this column never names a customer"; a script has to get the same line.
 */
import { describe, expect, it } from 'vitest';
import { sql } from '../../core/test/integration/harness.js';
import { ORDERS, printed, shop } from './shop-run.js';

const s = shop('guess');
const NOTES = `${ORDERS} CREATE TABLE notatki (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), autor_id int, sztuk int); INSERT INTO notatki VALUES (1,1,2,3);`;
const DELETE = ['delete', '--require-closable', '--place', 'zamowienia.klient_id=hers'];
const LINE =
  /tables: \{ notatki: \{ notPerson: \[\{ column: autor_id, reason: 'dlaczego' \}\] \} \}/;

describe('her order is held by a note with a number in autor_id, without a terminal', () => {
  it('the run prints the line for the config, and with that line the order goes', async () => {
    const url = await s.start(NOTES);
    const held = await s.run(url, DELETE);
    expect(held.code).toBe(4);
    expect(held.out).toMatch(/zamowienia \(klient_id\): 1 wiersz zostaje mimo odpowiedzi/);
    expect(held.out).toMatch(LINE);
    expect(held.out.replace(/\s+/g, ' ')).toMatch(
      /w kolumnie notatki\.autor_id numer innego klienta/,
    );

    s.addConfig(
      "tables: { notatki: { notPerson: [{ column: autor_id, reason: 'numer pracownika' }] } }\n",
    );
    const free = await s.run(url, DELETE);
    expect(free.out).not.toMatch(LINE);
    const done = await s.run(url, [...DELETE, ...printed(free.out)]);
    expect(done.out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
    expect(await sql(url, 'SELECT id FROM zamowienia ORDER BY id')).toEqual([{ id: 3 }]);
    expect(await sql(url, 'SELECT id FROM notatki')).toEqual([]);
    expect(await sql(url, 'SELECT id FROM klienci')).toEqual([{ id: 2 }]);
    expect(done.code).toBe(0);
  }, 240_000);

  it('a note of another customer by a declared key gets no such line', async () => {
    const url = await s.start(
      NOTES.replace('autor_id int,', 'autor_id int REFERENCES klienci (id),'),
    );
    const held = await s.run(url, DELETE);
    expect(held.code).toBe(4);
    expect(held.out).toMatch(/zamowienia \(klient_id\): 1 wiersz zostaje mimo odpowiedzi/);
    expect(held.out).not.toMatch(/notPerson/);
  }, 240_000);
});
