/**
 * A copy that holds a row which also points at a row of another customer says so before it is given out
 * (`alsoOthers`). The rows of the plan did; a row a person called hers in an answer did not.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { TWO, shop } from './shop-run.js';

const s = shop('note');
/** An item of nobody below her order, in a parcel of Jan's; nobody declared `paczka_id` as a key. */
const PARCEL = `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), kwota int); INSERT INTO zamowienia VALUES (1,1,10),(9,2,90);
  CREATE TABLE paczki (id int PRIMARY KEY, klient_id int REFERENCES klienci (id)); INSERT INTO paczki VALUES (1,2);
  CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), klient_id int, paczka_id int, opis text); INSERT INTO pozycje VALUES (1,1,NULL,1,'rzecz w paczce Jana');`;
const NOTE =
  /UWAGA: w kopii są też wiersze, które wskazują inne osoby: pozycje: 1 wiersz \(paczka_id\)/;

describe('an item of nobody that a person called hers, in the parcel of another customer', () => {
  it.each([
    ['in the dialog', [], ['2']],
    ['with --place', ['--place', 'pozycje.zamowienie_id=hers'], undefined],
  ] as const)(
    '%s: the copy holds it and names it',
    async (_, args, answers) => {
      const url = await s.start(PARCEL);
      const zip = join(s.dir, 'kopia.zip');
      rmSync(zip, { force: true });
      const r = await s.run(url, ['export', '-o', zip, ...args], answers);
      expect(existsSync(zip)).toBe(true);
      const files = unzipSync(readFileSync(zip));
      const data = Object.entries(files)
        .filter(([name]) => name.startsWith('data/'))
        .map(([, f]) => strFromU8(f))
        .join('\n');
      expect(data).toContain('rzecz w paczce Jana');
      expect(r.out).toMatch(NOTE);
      const manifest = JSON.parse(strFromU8(files['manifest.json'] ?? new Uint8Array())) as {
        alsoOthers?: unknown;
      };
      expect(manifest.alsoOthers).toEqual([{ table: 'pozycje', rows: 1, columns: ['paczka_id'] }]);
      expect(r.code).toBe(0);
    },
    240_000,
  );
});
