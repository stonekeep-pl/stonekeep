/**
 * Her order that also names another customer (who recommended her). A dialog asks about the column, and
 * then about the row of both people. `--place` cannot give that second answer: the row stays, and the
 * output has to name the way on, with a line that works as it is printed.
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

describe('a row of hers that names another customer too, answered with --place', () => {
  it('stays, and the output names the dialog and the lines for the config', async () => {
    const url = await s.start(BOTH);
    const held = await s.run(url, [...DELETE, ...PLACE]);
    expect(held.code).toBe(4);
    const said = held.out.replace(/\s+/g, ' ');
    expect(said).toMatch(/bez --place/);
    // The row is hers and concerns him too. It is no "row of other people".
    expect(said).toMatch(
      /zamowienia: 1 wiersz tej osoby \(jej numer jest w kolumnie klient_id\) dotyczy też innych osób\./,
    );
    expect(said).not.toMatch(/zamowienia: 1 wiersz należy do innych osób/);
    const line = /(tables: \{ zamowienia: \{.*sharedRows: \{ action: delete.*\} \} \})$/m.exec(
      held.out,
    )?.[1];
    expect(line).toBeDefined();
    const done = await s.run(url, [...DELETE, ...PLACE, ...printed(held.out)]);
    expect(done.out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
    // Her other order went, the one that names him stayed as it was.
    expect(await orders(url)).toEqual([
      { id: 1, klient_id: 1, polecil_id: 2 },
      { id: 3, klient_id: 2, polecil_id: null },
    ]);
  }, 240_000);

  it('the printed lines, pasted into the config, let her rows go without a question', async () => {
    const url = await s.start(BOTH);
    const held = await s.run(url, [...DELETE, ...PLACE]);
    const line = /(tables: \{ zamowienia: \{.*sharedRows: \{ action: delete.*\} \} \})$/m.exec(
      held.out,
    )?.[1];
    s.addConfig(`${(line ?? '').replace("'dlaczego wolno'", "'polecający wie'")}\n`);
    const plan = await s.run(url, DELETE);
    expect(plan.out).not.toMatch(/ktoś musi to rozstrzygnąć/);
    const done = await s.run(url, [...DELETE, ...printed(plan.out)]);
    expect(done.out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
    expect(await orders(url)).toEqual([{ id: 3, klient_id: 2, polecil_id: null }]);
    expect(await sql(url, 'SELECT id FROM klienci')).toEqual([{ id: 2 }]);
    expect(done.code).toBe(0);
  }, 240_000);

  it('the dialog asks the second question, and "delete" there takes the row', async () => {
    const url = await s.start(BOTH);
    const r = await s.run(url, [...DELETE, '--apply'], ['2', '2']);
    expect(r.out).toMatch(/zamowienia: 1 wiersz tej osoby dotyczy też innych osób \(polecil_id\)/);
    expect(await orders(url)).toEqual([{ id: 3, klient_id: 2, polecil_id: null }]);
    expect(r.code).toBe(0);
  }, 240_000);
});
