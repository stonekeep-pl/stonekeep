/**
 * A value of hers that another customer has too is not looked for elsewhere. A person has to look at her rows,
 * so neither the copy nor the deletion may say that the case can be closed until somebody did.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { notCarriedOut } from './carried-out.js';

let harness: PgHarness;
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-shared-'));
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

it.each(['email', 'telefon'])(
  'her %s that another customer has: exit 4, and the column is named',
  async (column) => {
    const url = await harness.newDatabase();
    const theirs =
      column === 'email'
        ? "'anna@example.pl', '+48 500 100 200'"
        : "'jan@example.pl', '600-700-800'";
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
     INSERT INTO klienci VALUES (1, 'anna@example.pl', '+48 600 700 800'), (2, ${theirs});
     CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id)); INSERT INTO zamowienia VALUES (1, 1);`,
    );
    const file = join(dir, 'stonekeep.connector.yaml');
    writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n');
    const run = async (args: string[]): Promise<{ code: number; out: string }> => {
      let out = '';
      const io: Io = {
        stdout: (t) => (out += t),
        stderr: (t) => (out += t),
        cwd: dir,
        env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
        ask: (q) => Promise.resolve(q.includes('Wykona') ? 'tak' : ''),
      };
      const code = await main([...args, '--subject-env', 'KTO', '--connector', file], io);
      expect(notCarriedOut(args, code, out)).toBeUndefined();
      return { code, out };
    };
    const copy = await run(['export', '-o', join(dir, 'kopia.zip')]);
    expect([column, copy.code]).toEqual([column, 4]);
    expect(copy.out).toContain(`klienci.${column}`);
    const done = await run(['delete', '--apply', '--require-closable']);
    expect([column, done.code]).toEqual([column, 4]);
    expect(done.out).not.toContain('Wniosek można zamknąć');
  },
);
