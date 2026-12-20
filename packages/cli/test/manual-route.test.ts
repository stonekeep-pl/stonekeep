/** Manual steps of one request: instruction, person, day, confirmation. Files only, no provider. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, dateInZone, parseRequestDecisions, responseDeadline } from '@stonekeep/core';
import { assessRequest, type AssessableReport } from '@stonekeep/connectors';
import { main } from '../src/index.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-manual-'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
const today = dateInZone(new Date().toISOString());
const ID = '0b8f7c1e-1111-4222-8333-444455556666';
const DECISIONS = join(dir, 'decyzje.yaml');

/** A run in which everything automatic is done and two things wait for people. */
function report(): AssessableReport {
  const startedAt = new Date().toISOString();
  const base: AssessableReport = {
    id: ID,
    startedAt,
    dryRun: false,
    connectors: [
      {
        connector: 'przelewy24',
        type: 'przelewy24',
        status: 'skipped',
        coverage: [
          {
            resource: 'transaction',
            state: 'manual_required',
            reason: 'no_erase_api',
            count: null,
          },
          { resource: 'blik_alias', state: 'manual_required', reason: 'no_erase_api', count: null },
        ],
      },
      {
        connector: 'poczta',
        type: 'own-plugin',
        status: 'succeeded',
        coverage: [
          { resource: 'mail', state: 'no_match', reason: 'not_found_by_exact_id', count: 0 },
        ],
      },
    ],
  };
  return {
    ...base,
    operation: 'delete',
    finishedAt: startedAt,
    planned: ['przelewy24', 'poczta'],
    request: assessRequest(base),
  };
}
beforeEach(() => {
  rmSync(DECISIONS, { force: true });
  writeFileSync(join(dir, 'raport.json'), JSON.stringify(report()));
});

async function status(...args: string[]) {
  const io = { stdout: '', stderr: '' };
  const code = await main(['request-status', 'raport.json', ...args], {
    stdout: (t) => (io.stdout += t),
    stderr: (t) => (io.stderr += t),
    cwd: dir,
    env: {},
  });
  return { code, ...io };
}
const FILE = ['--decisions', 'decyzje.yaml'];
const ASSIGN = [...FILE, '--assign-to', 'kierownik sklepu', '--received', today];
const confirm = (step: string) => [
  ...FILE,
  '--confirm',
  step,
  '--role',
  'kierownik sklepu',
  '--evidence',
  'P24-2026-14',
];
const steps = async (...args: string[]) =>
  (
    JSON.parse((await status(...FILE, '--json', ...args)).stdout) as {
      manualSteps: Record<string, unknown>[];
    }
  ).manualSteps;

describe('manual steps of a request', () => {
  it('shows what to do and that nobody does it yet', async () => {
    const r = await status();
    expect(r.code).toBe(4);
    expect(r.stdout).toContain('przelewy24:transaction (nikt nie jest wyznaczony)');
    expect(r.stdout).toContain('przekaż wniosek do Przelewy24');
    expect(r.stdout).toContain('--assign-to');
    expect(r.stdout).not.toContain('poczta:');
  });

  it('the whole way: person and day, one confirmation missing, all confirmed', async () => {
    const given = await status(...ASSIGN);
    expect(given.code).toBe(4);
    expect(given.stdout).toMatch(
      /przelewy24:blik_alias \(przydzielone, robi: kierownik sklepu, do \d{4}-\d{2}-\d{2}\)/,
    );
    const [task] = parseRequestDecisions(readFileSync(DECISIONS, 'utf8')).tasks;
    expect(task).toMatchObject({ report: ID, assignedOn: today });
    expect(String(task?.dueOn) > today && String(task?.dueOn) <= addDays(today, 31)).toBe(true);

    const one = await status(...confirm('przelewy24:transaction'));
    expect(one.code).toBe(4);
    expect(one.stdout).toContain('przelewy24:transaction (potwierdzone');
    expect(one.stdout).toContain('Wniosku nie można jeszcze zamknąć');
    const all = await status(...confirm('przelewy24:blik_alias'));
    expect(all.code).toBe(0);
    expect(all.stdout).toContain('Wniosek można zamknąć');
    expect(all.stdout).toContain('P24-2026-14');
    expect(all.stderr).not.toContain('Uwaga');
  });

  it('assigning settles nothing, and a day that has passed is named', async () => {
    const past = { report: ID, assignedTo: 'sklep', assignedOn: '2026-01-01', dueOn: '2026-01-02' };
    const tasks = ['transaction', 'blik_alias'].map((resource) => ({
      ...past,
      connector: 'przelewy24',
      resource,
    }));
    writeFileSync(DECISIONS, JSON.stringify({ version: 1, tasks }));
    const r = await status(...FILE);
    expect(r.code).toBe(4);
    expect(r.stdout).toContain('PO TERMINIE, robi: sklep, do 2026-01-02');
  });

  it('a task of another request does not count and is named', async () => {
    await status(...ASSIGN);
    writeFileSync(DECISIONS, readFileSync(DECISIONS, 'utf8').replaceAll(ID, 'inny-raport'));
    expect((await steps()).map((s) => s.state)).toEqual(['unassigned', 'unassigned']);
    expect((await status(...FILE)).stderr).toContain('żadna decyzja z pliku nie pasuje');
  });

  it('a damaged report is judged, not a crash', async () => {
    const r = report();
    writeFileSync(
      join(dir, 'raport.json'),
      JSON.stringify({ ...r, connectors: [null, ...r.connectors] }),
    );
    expect((await status()).code).toBe(4);
  });

  it('one step for another person; comments of the file stay', async () => {
    writeFileSync(DECISIONS, '# moja uwaga\nversion: 1\nconfirmations: []\n');
    await status(...ASSIGN, '--step', 'przelewy24:blik_alias', '--due', addDays(today, 3));
    expect(await steps()).toMatchObject([
      { resource: 'transaction', state: 'unassigned' },
      { resource: 'blik_alias', state: 'assigned', dueOn: addDays(today, 3) },
    ]);
    await status(...ASSIGN);
    expect((await steps()).map((s) => s.state)).toEqual(['assigned', 'assigned']);
    expect(readFileSync(DECISIONS, 'utf8')).toContain('# moja uwaga');
    expect((await status(...ASSIGN)).stderr).toContain('Nothing to assign');
  });

  it.each([
    ['a step that is not there', confirm('przelewy24:nic'), 'not an open manual step'],
    [
      'a confirmation with an address in it',
      [...confirm('przelewy24:transaction').slice(0, -1), 'mail od anna@example.test'],
      '--evidence needs',
    ],
    ['a confirmation without a role', [...FILE, '--confirm', 'przelewy24:transaction'], '--role'],
    ['no day of receipt', [...FILE, '--assign-to', 'sklep'], '--received'],
    ['a day in the past', [...ASSIGN, '--due', '2026-01-01'], 'has passed'],
    ['no decisions file', ['--assign-to', 'sklep', '--received', today], '--decisions'],
  ])('%s is refused and nothing is written', async (_n, args, message) => {
    const r = await status(...args);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(message);
    expect(r.stderr).not.toContain('anna@');
    expect(() => readFileSync(DECISIONS)).toThrow();
  });

  it('a day after the month of the answer is allowed, with a warning', async () => {
    const r = await status(...ASSIGN, '--due', addDays(today, 50));
    expect(r.code).toBe(4);
    expect(r.stderr).toContain('art. 12 ust. 3 RODO');
  });

  it('three months after the request are the end: a later day is refused, and nothing is written', async () => {
    const last = responseDeadline(`${today}T12:00:00Z`, { extended: true }).deadline;
    const late = await status(...ASSIGN, '--due', addDays(last, 1));
    expect([late.code, late.stderr.includes(`czyli do ${last}`)]).toEqual([2, true]);
    const within = await status(...ASSIGN, '--due', last);
    expect(within.stderr).toContain(`najwyżej o dwa miesiące, czyli do ${last}`);
  });
});
