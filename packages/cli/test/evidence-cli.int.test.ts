import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConsentLedger } from '@stonekeep/core/consent';
import {
  CONNECTOR_YAML,
  FIXTURE_DIR,
  loadFixture,
  startHarness,
  type PgHarness,
} from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { notCarriedOut } from './carried-out.js';
import { needsPlan, planned } from './planned.js';

// SQLite comes with the core; the CLI has none of its own.
const Database = createRequire(new URL('../../core/package.json', import.meta.url))(
  'better-sqlite3',
) as new (path: string) => { exec: (sql: string) => void; close: () => void };

const SECRET = 'cli-evidence-test-ledger-secret-0123456789';
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-evidence-cli-'));
const yamlPath = join(dir, 'stonekeep.connector.yaml');
let ledgerPath: string;
let harness: PgHarness;
let url: string;
let n = 0;

beforeAll(async () => {
  harness = await startHarness();
});
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
  await loadFixture(url);
  ledgerPath = join(dir, `ledger-${++n}.db`);
  writeFileSync(
    yamlPath,
    readFileSync(CONNECTOR_YAML, 'utf8')
      .replace(
        'datamap: stonekeep-datamap.json',
        `datamap: ${JSON.stringify(join(FIXTURE_DIR, 'stonekeep-datamap.json'))}`,
      )
      .concat(
        `\nconsent:\n  ledger: ${JSON.stringify(ledgerPath)}\n  secretEnv: STONEKEEP_LEDGER_SECRET\n`,
      ),
  );
  const ledger = ConsentLedger.open(ledgerPath, { secret: SECRET });
  ledger.record({
    subject: '1',
    purpose: 'analytics',
    action: 'granted',
    policyVersion: 'v3',
    source: 'banner',
  });
  ledger.record({ subject: '2', purpose: 'marketing', action: 'granted', source: 'banner' });
  ledger.record({ subject: '1', purpose: 'marketing', action: 'withdrawn', source: 'settings' });
  ledger.close();
});

async function run(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  if (needsPlan(argv)) return run(await planned(argv, run));
  let stdout = '';
  let stderr = '';
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, STONEKEEP_LEDGER_SECRET: SECRET },
  };
  const code = await main([...argv, '--connector', yamlPath], io);
  expect(notCarriedOut(argv, code, stdout)).toBeUndefined();
  return { code, stdout, stderr };
}

describe('stonekeep evidence', () => {
  it('exports a verifiable chain segment and detects edits to it', async () => {
    const exp = await run(['evidence', 'export', '1', '--out', 'alice.json']);
    expect(exp.code).toBe(0);
    expect(exp.stdout).toMatch(
      /Wrote alice\.json: 2 of the subject's entries, 1 hidden, head seq 3/,
    );
    const file = join(dir, 'alice.json');
    expect(readFileSync(file, 'utf8')).not.toMatch(/"subject":\s*"1"/);

    expect((await run(['evidence', 'verify', 'alice.json'])).stdout).toMatch(/^VALID/);

    const tampered = JSON.parse(readFileSync(file, 'utf8')) as {
      entries: { content?: { action: string } }[];
    };
    const withdrawal = tampered.entries.find((e) => e.content?.action === 'withdrawn');
    if (withdrawal?.content) withdrawal.content.action = 'granted';
    writeFileSync(file, JSON.stringify(tampered));
    const bad = await run(['evidence', 'verify', 'alice.json']);
    expect(bad.code).toBe(1);
    expect(bad.stdout).toMatch(/^INVALID/);
  });

  it('verify-ledger passes on an intact ledger', async () => {
    const r = await run(['evidence', 'verify-ledger']);
    expect(r).toMatchObject({ code: 0 });
    expect(r.stdout).toMatch(/VALID {2}consent ledger: 3 entries, signed head at seq 3/);
  });

  it('verify-ledger and export leave the file as it was, also one of 0.9.0 that may only be read', async () => {
    // Back to the tables of 0.9.0. The entries have no event, so their hashes are the same there.
    const db = new Database(ledgerPath);
    db.exec(`DROP TRIGGER consent_entries_append_only_update; DROP INDEX consent_entries_event;
      ALTER TABLE consent_entries DROP COLUMN occurred_at; ALTER TABLE consent_entries DROP COLUMN sequence;
      ALTER TABLE consent_entries DROP COLUMN event_ref;`);
    db.close();
    const sum = () => createHash('sha256').update(readFileSync(ledgerPath)).digest('hex');
    const before = sum();
    const files = readdirSync(dir).filter((f) => f.startsWith('ledger-'));
    chmodSync(ledgerPath, 0o444);
    const checked = await run(['evidence', 'verify-ledger']);
    expect(checked.stdout).toMatch(/^VALID {2}consent ledger: 3 entries/);
    expect((await run(['evidence', 'export', '1'])).code).toBe(0);
    chmodSync(ledgerPath, 0o644);
    expect(sum()).toBe(before);
    expect(readdirSync(dir).filter((f) => f.startsWith('ledger-'))).toEqual(files);

    const del = await run(['delete', '--subject', '1', '--apply']);
    expect(del.code).toBe(0);
    expect(del.stderr).toContain('Rejestr zgód z wersji 0.9.0');
    expect(del.stderr).toContain(`${ledgerPath}.kopia-0.9.0`);
    expect((await run(['evidence', 'verify-ledger'])).stdout).toMatch(/^VALID/);
  });

  it('verifying a ledger that is not there does not make one', async () => {
    rmSync(ledgerPath);
    const r = await run(['evidence', 'verify-ledger']);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('no consent ledger');
    expect(existsSync(ledgerPath)).toBe(false);
  });

  it('stonekeep delete records the erasure in the ledger (erasure hook)', async () => {
    const del = await run(['delete', '--subject', '1', '--apply']);
    expect(del.code).toBe(0);
    expect(del.stdout).toMatch(
      /\[consent-ledger\] gotowe[\s\S]*record\s+erasure_event\s+1[\s\S]*redact\s+consent_entry\s+2/,
    );
    const ledger = ConsentLedger.open(ledgerPath, { secret: SECRET });
    expect(ledger.status('1')).toMatchObject({ erased: true, purposes: {} });
    expect(ledger.verify().valid).toBe(true);
    ledger.close();
    expect((await run(['evidence', 'verify-ledger'])).code).toBe(0);
  });

  it('reports a missing ledger secret by variable name', async () => {
    let stderr = '';
    const io: Io = { stdout: () => undefined, stderr: (t) => (stderr += t), cwd: dir, env: {} };
    expect(await main(['evidence', 'verify-ledger', '--connector', yamlPath], io)).toBe(2);
    expect(stderr).toContain('STONEKEEP_LEDGER_SECRET');
  });
});
