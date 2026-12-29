/**
 * One value of a statement may be needed in two types: the key of the request as a text (to compare with a
 * text column) and as the type of the key (to compare with the key). The server types a mark once, so
 * `$1::text ... AND "id" = $1` is "operator does not exist: integer = text" (42883) for every key that is no
 * text. This walks whatever the engine sends for a delete, a copy and a dialog over the types a key has,
 * with and without a second number of hers in a text column, with and without a declared key that is empty.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-keys-'));
const file = join(dir, 'stonekeep.connector.yaml');
let harness: PgHarness;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

const KEYS: Record<string, [her: string, his: string]> = {
  int: ['1', '2'],
  bigint: ['1', '2'],
  numeric: ['1', '2'],
  text: ['k1', 'k2'],
  uuid: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'],
};
/** Whole codes only: the number of a report and the code of a plan are random and hold `42882` now and then. */
const REFUSED = /błąd bazy|\[DATABASE\]|\b(?:4288\d|42P18|42804)\b/;
const lit = (type: string, v: string): string => `'${v}'::${type}`;

describe.each(Object.keys(KEYS))('a key of type %s', (type) => {
  const [her = '', his = ''] = KEYS[type] ?? [];
  describe.each([
    ['a second number of hers in a text column', true],
    ['no second number', false],
  ])('%s', (_, second) => {
    it.each([
      ['a declared key that is empty in a row', true, false],
      ['no declared key', false, false],
      ['a key of two columns', false, true],
    ])(
      '%s: delete, copy and dialog end without an error of the database',
      async (__, declared, two) => {
        const people = two
          ? `CREATE TABLE klienci (sklep int, id ${type}, email text${second ? ', external_id text UNIQUE' : ''}, PRIMARY KEY (sklep, id), UNIQUE (id));`
          : `CREATE TABLE klienci (id ${type} PRIMARY KEY, email text${second ? ', external_id text UNIQUE' : ''});`;
        const row = (id: string, n: number): string =>
          `(${two ? '1, ' : ''}${lit(type, id)}, 'k${n}@sklep.test'${second ? `, 'EXT-00${n}'` : ''})`;
        const ddl = `${people} INSERT INTO klienci VALUES ${row(her, 1)}, ${row(his, 2)};
          CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id ${type}${declared ? ' REFERENCES klienci (id)' : ''}, obsluzyl_id ${type}, numer text);
          INSERT INTO zamowienia VALUES (10, NULL, ${lit(type, her)}, 'EXT-001'), (11, ${lit(type, her)}, NULL, 'x'), (12, ${lit(type, his)}, ${lit(type, her)}, 'EXT-002');`;
        for (const args of [
          ['delete'],
          ['export', '-o', join(dir, 'k.zip')],
          ['delete', '--apply'],
        ]) {
          const url = await harness.newDatabase();
          await sql(url, ddl);
          writeFileSync(
            file,
            'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
          );
          let out = '';
          const io: Io = {
            stdout: (t) => (out += t),
            stderr: (t) => (out += t),
            cwd: dir,
            env: { STONEKEEP_DATABASE_URL: url, KTO: her },
            // The dialog: the second answer to every question, so that every later look runs too.
            ...(args.includes('--apply')
              ? { ask: (q: string) => Promise.resolve(/^Zapisać|^Wykona/.test(q) ? 'tak' : '2') }
              : {}),
          };
          const code = await main([...args, '--subject-env', 'KTO', '--connector', file], io);
          const where = args.join(' ');
          expect([where, REFUSED.exec(out)?.[0]]).toEqual([where, undefined]);
          expect([where, [0, 4, 5].includes(code)]).toEqual([where, true]);
          // The other customer keeps his order whatever was answered.
          expect([where, await sql(url, 'SELECT id FROM zamowienia WHERE id = 12')]).toEqual([
            where,
            [{ id: 12 }],
          ]);
        }
      },
      240_000,
    );
  });
});
