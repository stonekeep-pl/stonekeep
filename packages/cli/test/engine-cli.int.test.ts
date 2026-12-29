import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CONNECTOR_YAML,
  findPii,
  loadFixture,
  loadSchema,
  sql,
  startHarness,
  type PgHarness,
} from '../../core/test/integration/harness.js';
import { EXIT_ERROR, EXIT_OK, type Io } from '../src/index.js';
import { main } from './agreed.js';
import { notCarriedOut } from './carried-out.js';
import { needsPlan, planned } from './planned.js';

let harness: PgHarness;
let prod: string;
let staging: string;
const tmp = mkdtempSync(join(tmpdir(), 'stonekeep-cli-engine-'));
const transcript: string[] = [];

async function run(
  argv: string[],
  env: Record<string, string> = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  if (needsPlan(argv)) return run(await planned(argv, (a) => run(a, env)), env);
  let stdout = '';
  let stderr = '';
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd: tmp,
    env: {
      STONEKEEP_DATABASE_URL: prod,
      STONEKEEP_SOURCE_DATABASE_URL: prod,
      STONEKEEP_TARGET_DATABASE_URL: staging,
      STONEKEEP_MASK_SECRET: 'cli-test-mask-secret-0123456789',
      ...env,
    },
  };
  const code = await main([...argv, '--connector', CONNECTOR_YAML], io);
  expect(notCarriedOut(argv, code, stdout)).toBeUndefined();
  transcript.push(stdout, stderr);
  return { code, stdout, stderr };
}

beforeAll(async () => {
  harness = await startHarness();
});
afterAll(async () => {
  await harness.stop();
  rmSync(tmp, { recursive: true, force: true });
  // Nothing the CLI printed in any test may contain personal data.
  expect(findPii(transcript)).toEqual([]);
});
beforeEach(async () => {
  prod = await harness.newDatabase();
  staging = await harness.newDatabase();
  await loadFixture(prod);
  await loadSchema(staging);
});

describe('stonekeep discover / export / delete / mask', () => {
  it('discover lists roles and PII columns', async () => {
    const { code, stdout } = await run(['discover']);
    expect(code).toBe(EXIT_OK);
    expect(stdout).toMatch(/invoices\s+zostaje \(retain\)/);
    expect(stdout).toMatch(/users\s+osoba\s+.*email \(dane kontaktowe\)/);
    expect(stdout).not.toMatch(/\bPII\b|subject-data|Schema "/);
  });

  it('delete is a dry run unless --apply is given', async () => {
    const dry = await run(['delete', '--subject-env', 'SUBJECT'], { SUBJECT: '1' });
    expect(dry.code).toBe(EXIT_OK);
    expect(dry.stdout).toContain('PRÓBA: w bazie niczego nie zmieniono');
    expect(dry.stdout).toMatch(
      /zachowaj\s+invoices\s+1 wiersz, wyczyść w nim: .*\(Invoices must be kept/,
    );
    expect(await sql(prod, 'SELECT id FROM users WHERE id = 1')).toHaveLength(1);

    expect(dry.stdout).toContain('Plan usunięcia');

    // a key that matches nobody: that is said before anything else about the database, and no plan of
    // zero rows or list of duties stands in front of it
    const nobody = await run(['delete', '--subject', '424242']);
    expect(nobody.code).toBe(5);
    expect(nobody.stdout).toContain(
      'Nie ma osoby o tym kluczu: niczego nie próbowano zmienić. Sprawdź klucz: to wartość kolumny subject.key',
    );
    expect(nobody.stdout).not.toMatch(/Plan usunięcia|0 wierszy|Miejsca, których nic nie łączy/);
    expect(nobody.stdout).not.toContain('pokazuje próba bez --apply');

    const applied = await run(['delete', '--subject', '1', '--apply']);
    expect(applied.code).toBe(EXIT_OK);
    expect(applied.stdout).toMatch(/Gotowe: w jednej transakcji zmieniono \d+ wiersz/);
    expect(await sql(prod, 'SELECT id FROM users WHERE id = 1')).toHaveLength(0);

    const again = await run(['delete', '--subject', '1', '--apply']);
    // "COMPLETED … 0 rows" read like a second success; now a key that names nobody is a stop.
    expect(again.code).toBe(5);
    expect(again.stdout).toMatch(/^ZATRZYMANO/);
    expect(again.stdout).toContain('Nie ma osoby o tym kluczu: niczego nie próbowano zmienić');
  });

  it('delete --mode anonymize keeps the row', async () => {
    const { code } = await run(['delete', '--subject', '1', '--mode', 'anonymize', '--apply']);
    expect(code).toBe(EXIT_OK);
    expect(
      (await sql<{ email: string }>(prod, 'SELECT email FROM users WHERE id = 1'))[0]?.email,
    ).toMatch(/^anon_/);
  });

  it('export writes the ZIP and prints its hash', async () => {
    const { code, stdout } = await run(['export', '--subject', '1', '--out', 'alice.zip']);
    expect(code).toBe(EXIT_OK);
    expect(stdout).toMatch(/Zapisano alice\.zip \(\d+ B, sha256 [0-9a-f]{64}\)/);
    expect(existsSync(join(tmp, 'alice.zip'))).toBe(true);
  });

  it('mask plans by default and copies with --apply', async () => {
    const dry = await run(['mask']);
    expect(dry.stdout).toMatch(/users\s+3 wiersze\s+maskuj .*email=email/);
    expect(dry.stdout).toContain('PRÓBA: w bazie niczego nie zmieniono');
    expect(await sql(staging, 'SELECT 1 FROM users')).toHaveLength(0);

    const applied = await run(['mask', '--apply']);
    expect(applied.code).toBe(EXIT_OK);
    const rows = await sql(staging, 'SELECT row_to_json(u)::text AS j FROM users u');
    expect(rows).toHaveLength(3);
    expect(findPii(rows)).toEqual([]);
  });

  it('reports configuration problems with exit code 2 and no secrets', async () => {
    const missing = await run(['delete', '--subject', '1'], { STONEKEEP_DATABASE_URL: '' });
    expect(missing.code).toBe(EXIT_ERROR);
    expect(missing.stderr).toContain('STONEKEEP_DATABASE_URL');

    const both = await run(['delete', '--subject', '1', '--subject-env', 'X']);
    expect(both.code).toBe(EXIT_ERROR);

    const sameDb = await run(['mask', '--apply'], { STONEKEEP_TARGET_DATABASE_URL: prod });
    expect(sameDb.code).toBe(EXIT_ERROR);
    expect(sameDb.stderr).toMatch(/same database/);
    expect(sameDb.stderr).not.toContain(prod);
  });
});

describe('stonekeep breach', () => {
  it('prints the impact and a Polish Art. 33 draft without data values', async () => {
    const { code, stdout, stderr } = await run([
      'breach',
      '--tables',
      'users,addresses',
      '--tables',
      'login_events',
      '--aware',
      '2026-11-08T10:30',
      '--lang',
      'pl',
    ]);
    expect(code).toBe(EXIT_OK);
    expect(stdout).toContain('# Naruszenie ochrony danych osobowych: ocena skutków');
    // Local Polish time is printed with its zone and UTC next to it.
    expect(stdout).toContain('2026-11-11 10:30 Europe/Warsaw (UTC+01:00), 2026-11-11 09:30 UTC');
    expect(stderr).not.toMatch(/--aware|--discovered/);
    expect(stdout).toContain('Przybliżona liczba osób, których dane dotyczą:** 3');
    expect(stdout).toContain('Projekt zgłoszenia do organu nadzorczego');
    expect(stdout).not.toMatch(/Należy zgłosić|IOD musi/);
  });

  it('writes JSON to a file and validates input', async () => {
    const out = join(tmp, 'breach.json');
    const aware = ['--aware', '2026-11-08T09:30:00Z'];
    const res = await run(['breach', '--tables', 'orders', '--json', '-o', out, ...aware]);
    expect(res.code).toBe(EXIT_OK);
    expect(res.stdout).toMatch(/Zapisano .*breach\.json: \d+ wiersz[ey]?, osoby: 2,/);
    expect(res.stdout).toContain('72 godziny kończą się 2026-11-11 10:30');
    expect(existsSync(out)).toBe(true);

    expect((await run(['breach'])).stderr).toMatch(/Podaj tabele.*--tables/);
    expect((await run(['breach', '--tables', 'nope'])).stderr).toMatch(/Unknown table/);
    expect((await run(['breach', '--tables', 'users', '--aware', 'yesterday'])).code).toBe(
      EXIT_ERROR,
    );
  });

  it('does not take the current time for the moment the controller became aware', async () => {
    const { code, stdout, stderr } = await run(['breach', '--tables', 'orders', '--json']);
    expect(code).toBe(EXIT_OK);
    expect(JSON.parse(stdout)).toMatchObject({ awareAt: null, discoveredAt: null, notifyBy: null });
    expect(stderr).toMatch(/bez --aware nie policzono 72 godzin/);

    const md = await run(['breach', '--tables', 'orders', '--lang', 'pl']);
    expect(md.stdout).toContain('nie wyliczono, bo nie podano, kiedy administrator stwierdził');
  });

  it('accepts --discovered as the older name, with a warning', async () => {
    const at = '2026-11-08T09:30:00Z';
    const old = await run(['breach', '--tables', 'orders', '--json', '--discovered', at]);
    expect(old.code).toBe(EXIT_OK);
    expect(old.stderr).toMatch(/--discovered to dawna nazwa --aware/);
    expect(JSON.parse(old.stdout)).toMatchObject({
      awareAt: '2026-11-08T09:30:00.000Z',
      discoveredAt: '2026-11-08T09:30:00.000Z',
      notifyBy: '2026-11-11T09:30:00.000Z',
    });
    const both = await run(['breach', '--tables', 'orders', '--discovered', at, '--aware', at]);
    expect(both.code).toBe(EXIT_ERROR);
  });
});
