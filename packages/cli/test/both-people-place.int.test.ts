/**
 * Her order that also names another customer (who recommended her), under a link only a person or the config
 * declares. No answer takes such a row: once a line of the config gave away the row of another customer that way.
 * It stays, the output says why, and the line it prints works as it is printed.
 */
import { describe, expect, it } from 'vitest';
import { sql } from '../../core/test/integration/harness.js';
import { ORDERS, printed, shop } from './shop-run.js';

const s = shop('both');
const BOTH = `${ORDERS} ALTER TABLE zamowienia ADD COLUMN polecil_id int REFERENCES klienci (id); UPDATE zamowienia SET polecil_id = 2 WHERE id = 1;`;
const DELETE = ['delete', '--require-closable'];
const PLACE = ['--place', 'zamowienia.klient_id=hers'];
const orders = (url: string): Promise<unknown[]> =>
  sql(url, 'SELECT id, klient_id, polecil_id FROM zamowienia ORDER BY id');

/** As every row of two people that is kept: it stays, and only her number goes out of it. */
const STAYS = [
  { id: 1, klient_id: null, polecil_id: 2 },
  { id: 3, klient_id: 2, polecil_id: null },
];

describe('a row of hers that names another customer too, answered with --place', () => {
  it('stays, and the output says that no answer takes it, with the line for the config', async () => {
    const url = await s.start(BOTH);
    const held = await s.run(url, [...DELETE, ...PLACE]);
    expect(held.code).toBe(4);
    const said = held.out.replace(/\s+/g, ' ');
    expect(said).toMatch(/Zostają, cokolwiek odpowiesz/);
    expect(said).not.toMatch(/action: delete/);
    // The row is hers and concerns him too. It is no "row of other people".
    expect(said).toMatch(
      /zamowienia: 1 wiersz tej osoby \(jej numer jest w kolumnie klient_id\) dotyczy też innych osób\./,
    );
    expect(said).not.toMatch(/zamowienia: 1 wiersz należy do innych osób/);
    const done = await s.run(url, [...DELETE, ...PLACE, ...printed(held.out)]);
    expect(done.out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
    // Her other order went, the one that names him stayed as it was.
    expect(await orders(url)).toEqual([
      { id: 1, klient_id: 1, polecil_id: 2 },
      { id: 3, klient_id: 2, polecil_id: null },
    ]);
  }, 240_000);

  it('the printed line, pasted into the config, lets her other rows go without a question', async () => {
    const url = await s.start(BOTH);
    const held = await s.run(url, [...DELETE, ...PLACE]);
    const line = /(tables: \{ zamowienia: \{.*sharedRows: \{ action: keep.*\} \} \})$/m.exec(
      held.out,
    )?.[1];
    s.addConfig(`${(line ?? '').replace("'dlaczego'", "'dotyczy też polecającego'")}\n`);
    const plan = await s.run(url, DELETE);
    expect(plan.out).not.toMatch(/ktoś musi to rozstrzygnąć/);
    const done = await s.run(url, [...DELETE, ...printed(plan.out)]);
    expect(done.out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
    expect(await orders(url)).toEqual(STAYS);
    expect(await sql(url, 'SELECT id FROM klienci')).toEqual([{ id: 2 }]);
    expect(done.code).toBe(4);
  }, 240_000);

  it('the dialog asks no second question that would change nothing, and the row stays', async () => {
    const url = await s.start(BOTH);
    const r = await s.run(url, [...DELETE, '--apply'], ['2', '2']);
    expect(r.out).not.toMatch(/zamowienia: 1 wiersz tej osoby dotyczy też innych osób/);
    expect(r.out).toMatch(/1 z 2 wierszy wskazuje w kolumnie polecil_id inną osobę/);
    expect(await orders(url)).toEqual(STAYS);
    expect(r.code).toBe(4);
  }, 240_000);
});
