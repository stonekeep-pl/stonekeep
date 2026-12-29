/**
 * The database ends a statement of the deletion that takes longer than `connection.statementTimeoutMs`
 * (57014). Nothing is changed then, and a person has to read why and what to set: the limit, by its name.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-time-'));
const file = join(dir, 'stonekeep.connector.yaml');
let harness: PgHarness;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

it('a deletion that the time limit of a statement ended says so, and what to set', async (t) => {
  // PGlite runs one statement at a time and ends none of them for its time: nothing to see there.
  if (harness.backend === 'pglite') return t.skip();
  const url = await harness.newDatabase();
  // A dry run starts no trigger, so only the real run is slow: as with many rows below hers.
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1,'ola@sklep.test'),(2,'jan@sklep.test');
     CREATE FUNCTION wolno() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(20); RETURN OLD; END $$;
     CREATE TRIGGER wolno BEFORE DELETE ON klienci FOR EACH ROW EXECUTE FUNCTION wolno();`,
  );
  writeFileSync(
    file,
    'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\nconnection: { statementTimeoutMs: 4000 }\n',
  );
  let out = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
  };
  const cmd = ['delete', '--subject-env', 'KTO', '--connector', file];
  expect(await main(cmd, io)).toBe(0);
  const plan = /--apply --plan (\S+)/.exec(out)?.[1] ?? '';
  out = '';
  const code = await main([...cmd, '--apply', '--plan', plan], io);
  expect(out).toMatch(/57014/);
  expect(code).toBe(2);
  expect(await sql(url, 'SELECT id FROM klienci ORDER BY id')).toEqual([{ id: 1 }, { id: 2 }]);
  const said = out.replace(/\s+/g, ' ');
  expect(said).toMatch(/Zabrakło czasu/);
  expect(said).toMatch(/żaden wiersz nie został zmieniony/);
  expect(said).toMatch(/limit czasu jednego zapytania/);
  expect(said).toMatch(/connection: \{[^}]*statementTimeoutMs: \d+/);
}, 120_000);
