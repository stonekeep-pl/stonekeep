/**
 * Two things a role with few rights runs into. The engine refuses both, and the output has to say in
 * Polish what is the matter and what to grant: an error code of the server alone helps nobody.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asRole, sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { someCode } from './planned.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-rights-'));
const file = join(dir, 'stonekeep.connector.yaml');
let harness: PgHarness;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

const BASE = `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1,'ola@sklep.test'),(2,'jan@sklep.test');
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), kwota int, uwagi text); INSERT INTO zamowienia VALUES (1,1,10,'x'),(3,2,30,'y');`;
const ALL =
  'SELECT (SELECT count(*)::int FROM klienci) AS k, (SELECT count(*)::int FROM zamowienia) AS z';

const run = async (
  ddl: string,
  grants: (role: string) => string,
  args: string[],
  then?: 'apply',
): Promise<{ code: number; out: string; left: unknown[]; admin: string }> => {
  const admin = await harness.newDatabase();
  await sql(admin, `${BASE} ${ddl}`);
  writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n');
  let out = '';
  const code = await asRole(harness, admin, grants, async (url) => {
    const io: Io = {
      stdout: (t) => (out += t),
      stderr: (t) => (out += t),
      cwd: dir,
      env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
    };
    const first = await main([...args, '--connector', file], io);
    // `then`: the real run with the plan that the dry run printed, as the same role.
    const plan = /--apply --plan (\S+)/.exec(out)?.[1];
    if (then === undefined) return first;
    return main([...args, '--apply', '--plan', plan ?? someCode(), '--connector', file], io);
  });
  return { code, out: out.replace(/\s+/g, ' '), left: await sql(admin, ALL), admin };
};

describe('a role with rights to single columns of a table', () => {
  const grants = (role: string): string =>
    `GRANT USAGE ON SCHEMA public TO ${role}; GRANT SELECT, UPDATE, DELETE ON klienci TO ${role}; GRANT SELECT (id, klient_id, kwota) ON zamowienia TO ${role};`;
  it.each([
    ['delete', ['delete', '--subject-env', 'KTO']],
    ['export', ['export', '--subject-env', 'KTO', '--dry-run']],
  ])(
    '%s: the error says which right is missing and what to grant',
    async (_, args) => {
      const r = await run('', grants, args);
      expect(r.out).toMatch(/42501/);
      expect(r.code).toBe(2);
      expect(r.left).toEqual([{ k: 2, z: 2 }]);
      expect(r.out).toMatch(/ta rola nie może czytać całych wierszy tabeli zamowienia/);
      expect(r.out).toMatch(/zamowienia/);
      expect(r.out).toMatch(/GRANT SELECT ON/);
      expect(r.out).toMatch(/albo odbierz jej prawa do pojedynczych kolumn/);
      expect(r.out).not.toMatch(/całej jednej z tabel/);
    },
    240_000,
  );

  it.each(['SELECT', 'UPDATE'])(
    'without %s the real run stops at the lock, and the hint names both rights it needs',
    async (missing) => {
      const rest = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'].filter((x) => x !== missing).join(', ');
      const all = (role: string): string =>
        `GRANT USAGE ON SCHEMA public TO ${role}; GRANT SELECT, INSERT, UPDATE, DELETE ON zamowienia TO ${role}; GRANT ${rest} ON klienci TO ${role};`;
      const r = await run('', all, ['delete', '--subject-env', 'KTO'], 'apply');
      expect(r.out).toMatch(
        /Baza zgłosiła błąd 42501 \(insufficient_privilege\) przy blokowaniu wiersza osoby\./,
      );
      expect(r.code).toBe(2);
      expect(r.left).toEqual([{ k: 2, z: 2 }]);
      expect(r.out).toMatch(/wymaga praw SELECT i UPDATE do tabeli klienci/);
      expect(r.out).toMatch(/GRANT SELECT, UPDATE ON klienci TO/);
    },
    240_000,
  );

  // It reads the catalog and no row here. Where a command does read rows, the same sentence stands
  // beside the error: it is added where every command ends with an error of the database.
  it('discover reads no row and works', async () => {
    const r = await run('', grants, ['discover']);
    expect(r.out).not.toMatch(/42501/);
    expect(r.code).toBe(0);
  }, 240_000);
});

describe('ON DELETE CASCADE from a table this role may not read', () => {
  const FAR = `CREATE SCHEMA obce; CREATE TABLE obce.opinie (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES public.zamowienia (id) ON DELETE CASCADE); INSERT INTO obce.opinie VALUES (1,1);`;
  const grants = (role: string): string =>
    `GRANT USAGE ON SCHEMA public TO ${role}; GRANT SELECT, UPDATE, DELETE ON klienci, zamowienia TO ${role};`;
  it('the dry run refuses and says that the role may not read it, and what to do', async () => {
    const r = await run(FAR, grants, ['delete', '--subject-env', 'KTO']);
    expect(r.code).toBe(5);
    expect(r.out).toMatch(/obce\.opinie/);
    expect(r.left).toEqual([{ k: 2, z: 2 }]);
    expect(await sql(r.admin, 'SELECT id FROM obce.opinie')).toEqual([{ id: 1 }]);
    expect(r.out).toMatch(/obce\.opinie: [^.]*tej tabeli ta rola nie może czytać/);
    expect(r.out).toMatch(/Uruchom polecenie rolą, która może ją czytać/);
    // The sentence that says why the run stopped has it too, not only the line of the plan.
    expect(r.out).toMatch(/Zatrzymano: obce\.opinie: [^.]*\. Tej tabeli ta rola nie może czytać/);
  }, 240_000);

  it('the real run refuses with the same sentence', async () => {
    const r = await run(FAR, grants, ['delete', '--subject-env', 'KTO'], 'apply');
    expect(r.code).toBe(5);
    expect(r.left).toEqual([{ k: 2, z: 2 }]);
    const real = r.out.slice(r.out.lastIndexOf('ZATRZYMANO'));
    expect(real).toMatch(/Zatrzymano: obce\.opinie: [^.]*\. Tej tabeli ta rola nie może czytać/);
  }, 240_000);
});
