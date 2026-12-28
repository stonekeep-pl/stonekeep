import { dateInZone } from '@stonekeep/core';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CONNECTOR_YAML,
  FIXTURE_DIR,
  findPii,
  loadFixture,
  startHarness,
  type PgHarness,
} from '../../core/test/integration/harness.js';
import { ConsentLedger } from '@stonekeep/core/consent';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { needsPlan, planned } from './planned.js';
import { EXIT_NOT_CLOSABLE, EXIT_PARTIAL } from '../src/engine-commands.js';
import { notCarriedOut } from './carried-out.js';

/** The program is done, with texts beside it that nobody read: the fixture has notes (`last-word`). */
const CLOSES =
  /Wniosek: Program nie ma już nic do zrobienia\. Zanim zamkniesz wniosek, sprawdź jeszcze to, co niżej\n {2}Zanim zamkniesz, przejrzyj teksty/;

// Przelewy24 is a local fake: it says nothing about how the real provider behaves.
const server = setupServer(
  http.get('https://sandbox.przelewy24.pl/api/v1/testAccess', () =>
    HttpResponse.json({ data: true }),
  ),
);
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-request-status-'));
const SECRET = 'test-ledger-secret-0123456789abcdef';
const APPROVAL = `
retentionApprovals:
  - connector: postgres
    resource: invoices
    reference: "ROPA: faktury"
    approvedBy: właściciel sklepu
    approvedOn: "2020-01-01"
`;
const P24 = `
saas:
  - type: przelewy24
    posId: "123456"
    apiKey: env:P24_API_KEY
    identity: { email: { column: email } }
`;
let harness: PgHarness;
let url: string;
let base: string;
let seq = 0;

beforeAll(async () => {
  harness = await startHarness();
  server.listen({ onUnhandledRequest: 'error' });
  base = readFileSync(CONNECTOR_YAML, 'utf8').replace(
    'datamap: stonekeep-datamap.json',
    `datamap: ${JSON.stringify(join(FIXTURE_DIR, 'stonekeep-datamap.json'))}`,
  );
});
afterAll(async () => {
  server.close();
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
  await loadFixture(url, { accounts: false });
});

async function run(
  yamlExtra: string,
  argv: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  if (needsPlan(argv)) return run(yamlExtra, await planned(argv, (a) => run(yamlExtra, a)));
  const yamlPath = join(dir, `c${++seq}.connector.yaml`);
  writeFileSync(yamlPath, base + yamlExtra);
  let stdout = '';
  let stderr = '';
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd: dir,
    env: {
      STONEKEEP_DATABASE_URL: url,
      P24_API_KEY: 'p24-test-key',
      STONEKEEP_LEDGER_SECRET: SECRET,
    },
  };
  const code = await main([...argv, '--connector', yamlPath], io);
  expect(notCarriedOut(argv, code, stdout)).toBeUndefined();
  return { code, stdout, stderr };
}

describe('stonekeep delete: request status', () => {
  it('keeps the old exit codes by default and prints the Polish block', async () => {
    const dry = await run('', ['delete', '--subject', '1']);
    expect(dry.code).toBe(0);
    expect(dry.stdout).toMatch(/^ZAKOŃCZONO {2}usuwanie, 1 system /);
    expect(dry.stdout).toContain('Stan techniczny:');
    expect(dry.stdout).toContain('Wniosek: Symulacja');
    expect(dry.stdout).toContain('Następny krok: Sprawdź plan i uruchom go z --apply');
  });

  it('--require-closable: a dry run exits 4', async () => {
    const r = await run(APPROVAL, ['delete', '--subject', '1', '--require-closable']);
    expect(r.code).toBe(EXIT_NOT_CLOSABLE);
  });

  it('retained records without an approval keep the request open; an approval closes it', async () => {
    const open = await run('', ['delete', '--subject', '1', '--apply']);
    expect(open.code).toBe(0);
    expect(open.stdout).toContain('Wniosku nie można jeszcze zamknąć');
    expect(open.stdout).toContain('Uzyskaj zatwierdzenie podstawy');
    // The first run erased the subject: start from fresh data.
    url = await harness.newDatabase();
    await loadFixture(url, { accounts: false });
    const strict = await run('', ['delete', '--subject', '1', '--apply', '--require-closable']);
    expect(strict.code).toBe(EXIT_NOT_CLOSABLE);

    url = await harness.newDatabase();
    await loadFixture(url, { accounts: false });
    const closed = await run(APPROVAL, [
      'delete',
      '--subject',
      '1',
      '--apply',
      '--require-closable',
    ]);
    expect(closed.stdout).toMatch(CLOSES);
    expect(closed.stdout).toContain('ROPA: faktury');
    expect(closed.code).toBe(0);
  });

  it('with MongoDB configured beside the database the same run never reads as closable', async () => {
    const mongoYaml = join(dir, 'stonekeep.mongo.yaml');
    writeFileSync(mongoYaml, 'version: 1\n');
    try {
      const argv = [
        'delete',
        '--subject',
        '1',
        '--apply',
        '--require-closable',
        '-o',
        'z-mongo.json',
      ];
      const r = await run(APPROVAL, argv);
      expect(r.code).toBe(EXIT_NOT_CLOSABLE);
      expect(r.stdout).not.toMatch(/Wniosek można zamknąć|Program nie ma już nic/);
      expect(r.stdout).toContain('Wniosek: Wniosku nie można jeszcze zamknąć');
      expect(r.stdout).toContain('MongoDB: w tym folderze jest stonekeep.mongo.yaml');
      // not closable by decision: the reading was checked on a server, and there is no deletion
      expect(r.stdout).toContain(
        'Stonekeep niczego w niej nie usuwa. To decyzja, a nie brak testu: odczyt sprawdzono na prawdziwym serwerze MongoDB 8.3.18 (27.12.2026), a usuwania z MongoDB program nie ma. Program nie uzna więc wniosku za zamknięty:',
      );
      expect(r.stdout).not.toContain('nie sprawdzono na prawdziwym serwerze');
      // The saved report, judged again: the same, in words and as JSON.
      const again = await main(['request-status', 'z-mongo.json'], {
        stdout: () => undefined,
        stderr: () => undefined,
        cwd: dir,
        env: {},
      });
      expect(again).toBe(4);
      let out = '';
      await main(['request-status', 'z-mongo.json', '--json'], {
        stdout: (t) => (out += t),
        stderr: () => undefined,
        cwd: dir,
        env: {},
      });
      expect(JSON.parse(out)).toMatchObject({
        canConfirm: false,
        decision: 'open',
        mongodb: {
          covered: false,
          deletion: 'by_administrator',
          checked: 'odczyt sprawdzono na prawdziwym serwerze MongoDB 8.3.18 (27.12.2026)',
        },
      });
      // Without the file the saved report closes, as it did before.
      rmSync(mongoYaml);
      const plain = await main(['request-status', 'z-mongo.json'], {
        stdout: () => undefined,
        stderr: () => undefined,
        cwd: dir,
        env: {},
      });
      expect(plain).toBe(0);
    } finally {
      rmSync(mongoYaml, { force: true });
    }
  });

  it('database OK + Przelewy24: 0 by default, 4 with the flag', async () => {
    const args = ['delete', '--subject', '1', '--apply'];
    const plain = await run(APPROVAL + P24, args);
    expect(plain.code).toBe(0);
    expect(plain.stdout).toContain('Wniosku nie można jeszcze zamknąć');
    expect(plain.stdout).toContain('przelewy24');
    // The first run erased the person, and a key that names nobody is another exit code.
    url = await harness.newDatabase();
    await loadFixture(url, { accounts: false });
    const strict = await run(APPROVAL + P24, [...args, '--require-closable']);
    expect(strict.code).toBe(EXIT_NOT_CLOSABLE);
  });

  it('a technical failure wins over 4', async () => {
    const bad = await run(P24.replace('env:P24_API_KEY', 'env:MISSING_KEY'), [
      'delete',
      '--subject',
      '1',
      '--apply',
      '--require-closable',
    ]);
    expect(bad.code).not.toBe(0);
    expect(bad.code).not.toBe(EXIT_NOT_CLOSABLE);
    expect(EXIT_PARTIAL).toBe(3);
  });

  it('a dry run creates no ledger file and says so', async () => {
    const ledger = join(dir, 'dry', 'ledger.sqlite');
    const consent = `\nconsent:\n  ledger: ${JSON.stringify(ledger)}\n  secretEnv: STONEKEEP_LEDGER_SECRET\n`;
    const before = readdirSync(dir).sort();
    const r = await run(consent, ['delete', '--subject', '1', '--json']);
    expect(r.code).toBe(0);
    expect(existsSync(ledger)).toBe(false);
    expect(readdirSync(dir).filter((f) => !f.endsWith('.connector.yaml'))).toEqual(
      before.filter((f) => !f.endsWith('.connector.yaml')),
    );
    const report = JSON.parse(r.stdout) as {
      request: {
        resources: { connector: string; resource: string; state: string; count: unknown }[];
      };
    };
    expect(report.request.resources).toContainEqual(
      expect.objectContaining({
        connector: 'consent-ledger',
        resource: 'consent_entry',
        state: 'planned',
        count: null,
      }),
    );
    const text = await run(consent, ['delete', '--subject', '1']);
    expect(text.stdout).toContain('nie policzono');
    expect(existsSync(ledger)).toBe(false);
  });

  it('a dry run leaves an existing ledger file unchanged', async () => {
    const ledger = join(dir, 'existing.sqlite');
    const l = ConsentLedger.open(ledger, { secret: SECRET });
    l.close();
    const before = readFileSync(ledger);
    const consent = `\nconsent:\n  ledger: ${JSON.stringify(ledger)}\n  secretEnv: STONEKEEP_LEDGER_SECRET\n`;
    const r = await run(consent, ['delete', '--subject', '1']);
    expect(r.code).toBe(0);
    expect(readFileSync(ledger).equals(before)).toBe(true);
  });

  it('never prints the subject key or an e-mail address', async () => {
    const r = await run(APPROVAL + P24, ['delete', '--subject', '1', '--apply']);
    // A run that refused would print nothing to look at.
    expect(r.code).toBe(0);
    expect(findPii(r.stdout)).toEqual([]);
    expect(r.stdout).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
    expect(r.stdout).not.toContain('p24-test-key');
  });
});

describe('stonekeep request-status: a saved report judged again', () => {
  const decisions = (text: string): string => {
    const file = join(dir, `decisions-${++seq}.yaml`);
    writeFileSync(file, `version: 1\n${text}`);
    return file;
  };
  const p24Done = (report: string, on = '2099-01-01') => `
confirmations:
  - report: "${report}"
    connector: przelewy24
    resource: transaction
    confirmedBy: administrator
    confirmedOn: "${on}"
    evidence: "korespondencja DSR-1"
  - report: "${report}"
    connector: przelewy24
    resource: blik_alias
    confirmedBy: administrator
    confirmedOn: "${on}"
    evidence: "korespondencja DSR-1"
`;

  it('closes after a person approved the basis and finished the manual step', async () => {
    const file = join(dir, `report-${++seq}.json`);
    const run1 = await run(P24, ['delete', '--subject', '1', '--apply', '-o', file]);
    expect(run1.code).toBe(0);
    expect(findPii(readFileSync(file, 'utf8'))).toEqual([]);

    const status = async (...args: string[]) => {
      let stdout = '';
      let stderr = '';
      const io: Io = {
        stdout: (t) => (stdout += t),
        stderr: (t) => (stderr += t),
        cwd: dir,
        env: {},
      };
      return { code: await main(['request-status', file, ...args], io), stdout, stderr };
    };
    const { id } = JSON.parse(readFileSync(file, 'utf8')) as { id: string };
    expect(run1.stdout).toContain(`Numer raportu: ${id}`);
    expect((await status()).code).toBe(4);
    expect((await status('--decisions', decisions(APPROVAL))).code).toBe(4);
    // The Polish day, as in the report: after midnight in Poland UTC still has yesterday.
    const today = dateInZone(new Date().toISOString());
    const done = await status('--decisions', decisions(APPROVAL + p24Done(id, today)));
    expect(done.code).toBe(0);
    expect(done.stdout).toMatch(CLOSES);
    expect(done.stdout).toContain(`potwierdzono: korespondencja DSR-1 (administrator, ${today})`);

    // A confirmation of another request, or from before this run, closes nothing.
    for (const useless of [
      p24Done('00000000-0000-4000-8000-000000000000', today),
      p24Done(id, '2020-02-01'),
      p24Done(id, '1.02.2020'),
    ]) {
      const r = await status('--decisions', decisions(useless));
      expect(r.code).toBe(4);
      expect(r.stderr).toContain('żadna decyzja z pliku nie pasuje');
    }
    expect(done.stderr).toBe('');
    // One good decision does not hide a confirmation written for another report.
    const other = p24Done('00000000-0000-4000-8000-000000000000', today);
    const mixed = await status('--decisions', decisions(APPROVAL + other));
    expect(mixed.code).toBe(4);
    expect(mixed.stderr).toContain(
      'te wpisy z pliku decyzji nie wpływają na ocenę: confirmations[0], confirmations[1].',
    );
    expect((await status('--decisions', decisions('zgoda: tak'))).code).toBe(2);
  });

  it('never overwrites a report, and says so before deleting anything', async () => {
    const file = join(dir, `report-${++seq}.json`);
    writeFileSync(file, '{}');
    const r = await run('', ['delete', '--subject', '1', '--apply', '-o', file]);
    expect(r.code).toBe(2);
    expect(readFileSync(file, 'utf8')).toBe('{}');
    const dry = await run('', ['delete', '--subject', '1', '--json']);
    const report = JSON.parse(dry.stdout) as {
      connectors: { database: { subjectFound: boolean } }[];
    };
    expect(report.connectors[0]?.database.subjectFound).toBe(true); // still there
  });

  it('a report that cannot be created stops the run before the deletion', async () => {
    const r = await run('', [
      'delete',
      '--subject',
      '1',
      '--apply',
      '-o',
      join(dir, 'no-such-folder', 'report.json'),
    ]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('Niczego nie zmieniono');
    const dry = await run('', ['delete', '--subject', '1', '--json']);
    expect(dry.stdout).toContain('"subjectFound": true');
  });

  it('approvals from the connector config need not be repeated', async () => {
    const file = join(dir, `report-${++seq}.json`);
    expect((await run(APPROVAL, ['delete', '--subject', '1', '--apply', '-o', file])).code).toBe(0);
    const io: Io = { stdout: () => undefined, stderr: () => undefined, cwd: dir, env: {} };
    expect(await main(['request-status', file], io)).toBe(0);
  });

  it('--require-closable belongs to delete only', async () => {
    expect((await run('', ['discover', '--require-closable'])).code).toBe(2);
  });
});
