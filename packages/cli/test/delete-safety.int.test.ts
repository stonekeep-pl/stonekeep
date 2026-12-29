/** Exit codes, headlines and saved reports of `stonekeep delete` when it has to stop. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CONNECTOR_YAML,
  FIXTURE_DIR,
  findPii,
  loadFixture,
  sql,
  startHarness,
  type PgHarness,
} from '../../core/test/integration/harness.js';
import { EXIT_STOPPED } from '../src/engine-commands.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { notCarriedOut } from './carried-out.js';
import { needsPlan, planned } from './planned.js';

const APPROVAL = `
retentionApprovals:
  - { connector: postgres, resource: invoices, reference: 'ROPA: faktury', approvedBy: właściciel sklepu, approvedOn: '2026-01-01' }
`;
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-safety-'));
const base = readFileSync(CONNECTOR_YAML, 'utf8').replace(
  'datamap: stonekeep-datamap.json',
  `datamap: ${JSON.stringify(join(FIXTURE_DIR, 'stonekeep-datamap.json'))}`,
);
let harness: PgHarness;
let url: string;
let seq = 0;

beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
  await loadFixture(url, { accounts: false });
});

async function run(
  argv: string[],
  yaml = base + APPROVAL,
): Promise<{ code: number; stdout: string; stderr: string }> {
  if (needsPlan(argv)) return run(await planned(argv, (a) => run(a, yaml)), yaml);
  const file = join(dir, `${++seq}.connector.yaml`);
  writeFileSync(file, yaml);
  let stdout = '';
  let stderr = '';
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, NOBODY: '999999' },
  };
  const args = argv[0] === 'request-status' ? argv : [...argv, '--connector', file];
  const code = await main(args, io);
  expect(notCarriedOut(args, code, stdout)).toBeUndefined();
  return { code, stdout, stderr };
}

describe('stonekeep delete stops', () => {
  it.each([[[] as string[]], [['--apply']]])(
    'nobody has this key: exit 5, not ZAKOŃCZONO (%j)',
    async (more) => {
      const r = await run(['delete', '--subject-env', 'NOBODY', ...more]);
      expect(EXIT_STOPPED).toBe(5);
      expect(r.code).toBe(EXIT_STOPPED);
      expect(r.stdout).toMatch(/^ZATRZYMANO/);
      expect(r.stdout).not.toContain('ZAKOŃCZONO');
      expect(r.stdout).not.toContain('bez błędów technicznych');
      expect(r.stdout).toContain('Zatrzymano: Nie znaleziono osoby o tym kluczu');
      expect(r.stdout).toContain('Nie ma osoby o tym kluczu');
      expect(r.stdout + r.stderr).not.toContain('999999');
    },
  );

  it('two people have this key: exit 5 and nobody is touched', async () => {
    await sql(url, "UPDATE users SET phone = 'firma-1' WHERE id IN (1, 2)");
    const yaml = base.replace('key: id', 'key: phone');
    for (const more of [[], ['--apply'], ['--apply', '--require-closable']]) {
      const r = await run(['delete', '--subject', 'firma-1', ...more], yaml);
      expect(r.code).toBe(EXIT_STOPPED);
      expect(r.stdout).toMatch(/^ZATRZYMANO/);
      expect(r.stdout).toContain('więcej niż jedna osoba');
      expect(r.stdout + r.stderr).not.toContain('firma-1');
    }
    expect((await sql(url, 'SELECT 1 FROM users')).length).toBe(3);
  });

  it('a cascade outside the plan: exit 5, also in the dry run, and the table is named', async () => {
    await sql(
      url,
      `CREATE SCHEMA k;
       CREATE TABLE k.faktury (user_id int REFERENCES public.users (id) ON DELETE CASCADE);
       INSERT INTO k.faktury VALUES (1)`,
    );
    for (const more of [[], ['--apply']]) {
      const r = await run(['delete', '--subject', '1', ...more]);
      expect(r.code).toBe(EXIT_STOPPED);
      expect(r.stdout).toMatch(/^ZATRZYMANO/);
      expect(r.stdout).toContain('k.faktury');
    }
    expect((await sql(url, 'SELECT 1 FROM k.faktury')).length).toBe(1);
  });

  it('a dry run names what it cannot see through', async () => {
    await sql(
      url,
      `CREATE FUNCTION q() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN OLD; END $$;
       CREATE TRIGGER kopia AFTER DELETE ON users FOR EACH ROW EXECUTE FUNCTION q()`,
    );
    const dry = await run(['delete', '--subject', '1']);
    expect(dry.code).toBe(0);
    expect(dry.stdout).toContain('trigger:users.kopia');
    const real = await run(['delete', '--subject', '1', '--apply', '--require-closable']);
    expect(real.code).toBe(4);
    expect(real.stdout).toContain('Sprawdź, co robi wyzwalacz');
    expect(await sql(url, 'SELECT 1 FROM users WHERE id = 1')).toEqual([]);
  });
});

describe('stonekeep request-status', () => {
  const status = async (report: unknown, ...more: string[]) => {
    const file = join(dir, `r-${++seq}.json`);
    writeFileSync(file, JSON.stringify(report));
    return run(['request-status', file, ...more]);
  };
  const saved = async () => {
    const file = join(dir, `run-${++seq}.json`);
    expect((await run(['delete', '--subject', '1', '--apply', '-o', file])).code).toBe(0);
    return JSON.parse(readFileSync(file, 'utf8')) as {
      planned: string[];
      connectors: { connector: string; database: { steps: { table: string }[] } }[];
      request: object;
    };
  };

  it('an untouched report keeps its exit code and says that it is not protected', async () => {
    const report = await saved();
    const r = await status(report);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('nie jest chroniony przed zmianą');
    const json = JSON.parse((await status(report, '--json')).stdout) as object;
    expect(json).toMatchObject({ decision: 'closable', integrity: 'not_protected' });
  });

  it('a step or a planned system that was cut out: exit 4 and the reason', async () => {
    const report = await saved();
    const cut = structuredClone(report);
    const first = cut.connectors[0];
    if (first) first.database.steps = first.database.steps.filter((s) => s.table !== 'orders');
    const r = await status(cut);
    expect(r.code).toBe(4);
    expect(r.stdout).toContain('Raport jest niespójny');

    const system = structuredClone(report);
    system.planned.push('stripe');
    const missing = await status(system);
    expect(missing.code).toBe(4);
    expect(missing.stdout).toContain('stripe');
    expect(findPii(missing.stdout)).toEqual([]);
  });

  it('a report of 0.9.0 stays readable, with exit code 4 as before', async () => {
    const r = await status({
      operation: 'delete',
      mode: 'delete',
      dryRun: false,
      status: 'completed',
      startedAt: '2026-11-16T10:00:00.000Z',
      connectors: [
        {
          connector: 'postgres',
          type: 'postgres',
          status: 'succeeded',
          database: {
            dryRun: false,
            steps: [{ table: 'users', action: 'delete', rows: 1 }],
            skipped: [],
          },
        },
      ],
      hints: [],
    });
    expect(r.code).toBe(4);
    expect(r.stdout).not.toContain('niespójny');
    expect(r.stdout).toContain('starszy format');
  });
});
